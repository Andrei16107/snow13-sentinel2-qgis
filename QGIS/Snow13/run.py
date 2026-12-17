"""Запуск внутри Python QGIS. Без аргументов пересчитывает пять сцен."""
import csv
import hashlib
import json
import os
from pathlib import Path
import runpy
import shutil
import sys
import tempfile
from datetime import datetime
import numpy as np
from osgeo import gdal,osr,ogr

ROOT=Path(__file__).resolve().parent
if str(ROOT) not in sys.path:sys.path.insert(0,str(ROOT))
from snow import (PRESETS,QA,VELETA,ROSTOV,NIL,require,load_meta,get_arrays,spectral,
                  binary,clean,pct,classify,read_json,reference)
from layers import raster,zones,vectorize,project
from evaluate import table,labels,points,report

def verify_inputs():
    for p,folder in [(ROOT/"sources/checksums.txt",ROOT),(ROOT/"reference/initial.txt",ROOT/"reference"),
                     (ROOT/"reference/extra_initial.txt",ROOT/"reference")]:
        for row in p.read_text(encoding="utf-8-sig").splitlines():
            key,path=row.split(maxsplit=1)
            require(hashlib.sha256((folder/path).read_bytes()).hexdigest()==key,
                    "Изменён исходный файл "+path+". Для своего снимка используйте New_scene.cmd.")
    for d in [*(ROOT/"input").iterdir(),*(ROOT/"extra").iterdir()]:
        if not d.is_dir():continue
        m=load_meta(d)
        item=read_json(ROOT/"sources"/(d.name+".json"))
        props=item["properties"]
        require(props["s2:product_uri"]==m["product"]+".SAFE" and item["id"]==m["id"] and props["proj:epsg"]==m["epsg"],
                "STAC не совпадает с вырезкой")
        applied=props["earthsearch:boa_offset_applied"]
        require(applied==m["earthsearch_boa_offset_applied"],"Изменено значение флага поправки")
        for asset,k in (("green","B03"),("swir16","B11"),("visual","TCI"),("scl","SCL")):
            a=item["assets"][asset]
            require(a["href"]==m["asset_urls"][k],"Не совпадает URL канала")
            if k in ["B03","B11"]:
                rb=a["raster:bands"][0]
                require(m["scale"][k]==rb["scale"] and m["offset"][k]==(0 if applied else rb["offset"]),
                        "Неверная итоговая калибровка")

def legacy(m,bounds):
    """Вызов исходных функций на общей вырезке. Для Ростова меняются только геометрия и CRS."""
    result=[]
    with tempfile.TemporaryDirectory() as td:
        for v in ["v1","v2"]:
            code=runpy.run_path(str(ROOT/"archive"/(v+".py")))
            fn=code["calculate_scene"]
            w=(bounds[2]-bounds[0])//20
            h=(bounds[3]-bounds[1])//20
            fn.__globals__.update(EPSG=m["epsg"],BOUNDS=bounds,WIDTH=w,HEIGHT=h,SHAPE=(h,w))
            args=[dict(m,bands=m["paths"]),Path(td)]
            if v=="v2":args.append(code["settings_at"](ROOT/"archive"))
            values=fn(*args)
            if v=="v2":require(np.array_equal(result[0],values[3]),"Не совпали v1 и контроль из v2")
            result.append(values[0])
    return result

def rostov_check(folder,m,d,data):
    v1,v2=d["v1"],d["v2"]
    a,b=[gdal.Open(str(ROOT/"archive"/fn)).ReadAsArray() for fn in
         ("Rostov_snow_mask_2026-02-03.tif","Rostov_snow_mask_v2_2026-02-03.tif")]
    # Только диагностический опыт. Артефакт с двойной поправкой не попадает в расчёт.
    wrong=dict(m,offset={"B03":-.1,"B11":-.1})
    i,g,w,ok,_=spectral(data,wrong)
    old=runpy.run_path(str(ROOT/"archive"/"v2.py"))
    test=old["classify"](i,g,d["scl"],ok,old["DEFAULT_SETTINGS"])[0]
    replay1=np.where(d["scl"]==6,2,v1)
    require(np.array_equal(test,b) and np.array_equal(a,replay1),"Архив Ростова не воспроизвёлся")
    d.update(v1_saved=a,v2_saved=b)
    diag={"cells":int(a.size),"archive_v1_diff_with_SCL_4_5_11":int(np.sum(replay1!=a)),
          "archive_v1_diff_with_SCL_4_5_6_11":int(np.sum(v1!=a)),
          "archive_v2_diff_with_wrong_offset":int(np.sum(test!=b)),
          "archive_v2_diff_with_correct_offset":int(np.sum(b!=v2)),
          "swir_negative_if_wrong":int(np.sum(w<0)),
          "from_saved_excluded_to_v2_snow":int(np.sum((b==2)&(v2==1))),
          "matrix_saved_v2_rows_corrected_v2_cols":np.bincount((b*4+v2).ravel(),minlength=16).reshape(4,4).tolist()}
    (folder/"offset_check.json").write_text(json.dumps(diag,indent=2),encoding="utf8")

def process(root,m,bounds,zz,demo):
    folder=root/m["date"]
    folder.mkdir()
    a=get_arrays(m,bounds)
    idx,g,w,good,fine=spectral(a,m)
    s=a["SCL"]
    state,why=classify(idx,g,s,good,fine)
    require(np.all(state[np.isin(s,(0,1,2,3,7,8,9,10))]==2),"Сбой фильтра SCL")
    require(np.all(state[~good]==2),"Пропуск попал в пригодные")
    raw=np.where(good,idx>=.4,2).astype("uint8")
    d=dict(bounds=bounds,epsg=m["epsg"],date=m["date"],product=m["product"],zones=zz,
           v3=state,reason=why,scl=s,raw=raw,ndsi=idx,green=g,swir=w,clean=clean(state))
    if demo:
        d["v1"],d["v2"]=legacy(m,bounds)
        if m["tile"]=="37TEN":rostov_check(folder,m,d,a)
    def save(fn,x,nd=None,step=20):
        raster(folder/(fn+".tif"),x,bounds,m["epsg"],m["product"],step,nd)
    for k in ["v1","v2","v1_saved","v2_saved","scl","raw","reason"]:
        if k in d:save(k,d[k])
    save("rgb",a["TCI"],step=10)
    save("ndsi",idx,NIL)
    save("state",state)
    save("snow_mask",binary(state),255)
    save("clean",binary(d["clean"]),255)
    provenance={k:v for k,v in m.items() if k!="paths"}
    provenance.update(bounds=bounds,grid_m=20,nodata=255,QA=QA,
        state={"0":"без снега","1":"снег","2":"исключено","3":"проверить"},
        state_counts=np.bincount(state.ravel(),minlength=4).tolist(),
        no_measurement=int(np.sum(~good)),ndsi="(B03 - B11) / (B03 + B11)",
        method="v3 • параметры в функции classify файла snow.py",
        code_sha256=hashlib.sha256((ROOT/"snow.py").read_bytes()).hexdigest())
    (folder/"method.json").write_text(json.dumps(provenance,ensure_ascii=False,indent=2),encoding="utf8")
    return d

def stats(root,rows,common):
    result=[]; compare=[]; tests=[]; counts=[]; freq=[]
    for d in rows:
        v,s,raw=d["v3"],d["scl"],d["raw"]
        date=d["date"]
        for k,z in d["zones"].items():
            n,ok,snow,both,short,after,one_day_after,excluded,review=[
                int((z&mask).sum()) for mask in (z,v<2,v==1,common,common&(v==1),common&(d["clean"]==1),d["clean"]==1,v==2,v==3)]
            require(short<=both<=ok<=n and ok+excluded+review==n,"Баланс зоны")
            result.append([date,k,n,ok,pct(ok,n),excluded,review,snow,400*ok,400*snow,pct(snow,ok),
                           both,pct(both,n),short,400*both,400*short,pct(short,both),d["product"]])
            tests.append([date,k,snow*400,one_day_after*400,400*(snow-one_day_after),pct(one_day_after-snow,snow),
                          short*400,after*400,pct(after,both)])
        versions = [name for name in ("raw", "v1", "v2", "v3", "v1_saved", "v2_saved") if name in d]
        visible = np.logical_and.reduce([d[name] < 2 for name in ("v1", "v2", "v3") if name in d])
        for k, z in {"ALL": np.ones(s.shape, bool), **d["zones"]}.items():
            same = z & visible
            for name in versions:
                p=d[name]
                c=np.bincount(p[z],minlength=4).tolist()
                n=int((same&(p<2)).sum());snow=int((same&(p==1)).sum())
                compare.append([date,k,name,*c,pct(c[1],c[0]+c[1]),n,snow,pct(snow,n)])
            for tag,mask in [("cloud",np.isin(s,[8,9,10])),("shadow_3",s==3),("dark_2",s==2),
                             ("water",s==6),("unclassified",s==7),("invalid_band",d["ndsi"]==NIL)]:
                sub=mask&z
                counts.append([date,k,tag,int(sub.sum()),int((sub&(raw==1)).sum()),*[int((sub&(v==c)).sum()) for c in range(4)]])
            if k!="ALL":
                # Для всех порогов берём один набор видимых ячеек.
                shared = common & z
                n = int(shared.sum())
                for t in (.30, .35, .40, .45, .50):
                    snow = int((shared & (d["ndsi"] >= t)).sum())
                    freq.append([date,k,t,n,snow,pct(snow,n)])
    table(root/"snow_by_zone.csv","Дата Зона Всего Пригодно Пригодно_% Исключены Проверить Снег Пригодно_м2 Снег_м2 Снег_% Общие Общие_% Снег_общие Общие_м2 Снег_общие_м2 Снег_общие_% Продукт".split(),result)
    table(root/"cleaning.csv","Дата Зона До_м2 После_м2 Убрано_м2 Изменение_% Общие_до_м2 Общие_после_м2 Доля_после_общие_%".split(),tests)
    table(root/"versions.csv","date zone version bare snow excluded review snow_pct shared_answers shared_snow shared_snow_pct".split(),compare)
    table(root/"interference.csv","date zone reason count raw_snow v3_bare v3_snow excluded review".split(),counts)
    table(root/"thresholds.csv","date zone threshold common snow share_pct".split(),freq)

def batch(root,scenes,bounds,zonefile=None,demo=False,title="Снежный покров",main=None):
    root.mkdir(parents=True,exist_ok=True)
    require(len(scenes)>0,"Нет сцен")
    scenes=sorted(scenes,key=lambda x:x["date"])
    epsg=scenes[0]["epsg"]
    require(len({m["date"] for m in scenes})==len(scenes),"Две сцены на одну дату")
    require(len({m["tile"] for m in scenes})==1,"Для сравнения нужен один тайл")
    zz={}
    if zonefile:
        shutil.copyfile(zonefile,root/"zones.geojson")
        zz,geoms=zones(zonefile,bounds,epsg)
        grid=np.zeros_like(next(iter(zz.values())),dtype="uint8")
        for j,z in enumerate(zz.values(),1):grid[z]=j
        raster(root/"zones.tif",grid,bounds,epsg,"; ".join(f"{i}={k}" for i,k in enumerate(zz,1)),nodata=0)
    rows=[process(root,m,bounds,zz,demo) for m in scenes]
    common=np.logical_and.reduce([d["v3"]<2 for d in rows])
    if len(rows)>1:
        raster(root/"common.tif",common.astype("uint8"),bounds,epsg,"Intersection of valid cells")
        a,b=rows[0]["v3"]==1,rows[-1]["v3"]==1
        change=np.select([~common,a&b,a&~b,b&~a],[255,1,2,3],default=0).astype("uint8")
        raster(root/"change.tif",change,bounds,epsg,rows[0]["date"]+" / "+rows[-1]["date"])
        table(root/"change.csv",["zone","bare","snow_both","lost","gained","outside_common"],
              [[k]+[int((z&(change==i)).sum()) for i in [0,1,2,3,255]] for k,z in zz.items()])
    stats(root,rows,common)
    if zz:
        summary=vectorize(root/"snow.gpkg",[(d["date"],root/d["date"],d["v3"],d["clean"]) for d in rows],geoms,epsg)
        table(root/"vectors.csv",["date","stage","polygons","raster_m2","vector_m2"],summary)
    if not zz:
        for n in ["snow_by_zone","cleaning","thresholds"]:(root/(n+".csv")).unlink()
    checks=[]
    if demo:
        control=labels(ROOT)
        for d in rows:checks+=points(root/d["date"],d,control)
    project(root,[root/d["date"] for d in rows],bounds,epsg,main or rows[0]["date"],title)
    return checks

def demo(out):
    verify_inputs()
    z=ROOT/"zones.geojson"
    p=[load_meta(d) for d in (ROOT/"input").iterdir() if d.is_dir()]
    extra={m["tile"]:m for m in [load_meta(d) for d in (ROOT/"extra").iterdir() if d.is_dir()]}
    checks=batch(out/"Veleta",p,VELETA,z,True,"Велета • три даты","2025-05-19")
    checks+=batch(out/"Clouds",[extra["30SVG"]],VELETA,z,True,"Велета • облака и тени")
    checks+=batch(out/"Rostov",[extra["37TEN"]],ROSTOV,None,True,"Ростов-на-Дону • проверка поправки")
    report(out,checks)
    from viewer import make
    make(out)
    print("Откройте",out/"Veleta"/"Snow.qgz",flush=True)

def single(out,src,center=None):
    m=load_meta(src)
    bounds=PRESETS.get(m["tile"])
    if center:
        ds=gdal.Open(str(m["paths"]["B11"]))
        tr=osr.CoordinateTransformation(reference(4326),reference(m["epsg"]))
        lon,lat=center
        require(-180<=lon<=180 and -90<=lat<=90,"Проверьте долготу и широту.")
        x,y,_=tr.TransformPoint(lon,lat)
        left,_,_,top,_,_=ds.GetGeoTransform()
        x=left+20*round((x-left)/20)
        y=top+20*round((y-top)/20)
        bounds=tuple(map(int,(x-4000,y-4000,x+4000,y+4000)))
    require(bounds is not None,"Для другого тайла укажите центр вырезки 8 × 8 км в градусах.")
    z=ROOT/"zones.geojson" if bounds==VELETA and m["tile"]=="30SVG" else None
    batch(out,[m],bounds,z)
    print("Откройте",out/"Snow.qgz",flush=True)

def main():
    from qgis.core import QgsApplication,Qgis
    owned=QgsApplication.instance() is None
    if owned:
        if os.environ.get("QGIS_PREFIX_PATH"):QgsApplication.setPrefixPath(os.environ["QGIS_PREFIX_PATH"],True)
        elif sys.platform.startswith("linux"):QgsApplication.setPrefixPath("/usr",True)
        app=QgsApplication([],False)
        app.initQgis()
    try:
        gdal.UseExceptions()
        osr.UseExceptions()
        ogr.UseExceptions()
        args=sys.argv[1:] if owned else []
        base=ROOT/"results"
        base.mkdir(exist_ok=True)
        out=Path(tempfile.mkdtemp(prefix=datetime.now().strftime("run_%Y%m%d_%H%M%S_"),dir=base))
        print("QGIS",Qgis.QGIS_VERSION,"GDAL",gdal.VersionInfo("RELEASE_NAME"),"NumPy",np.__version__)
        if not args:
            demo(out)
        elif args==["--new"]:
            from qgis.PyQt.QtWidgets import QFileDialog,QInputDialog
            p=QFileDialog.getExistingDirectory(None,"Папка .SAFE или вырезка с scene.json",str(ROOT))
            if not p:return
            m=load_meta(p)
            center=None
            if m["tile"] not in PRESETS:
                t,ok=QInputDialog.getText(None,"Центр окна 8 × 8 км","Долгота и широта через пробел, точка в дробях")
                if not ok:return
                center=list(map(float,t.replace(",",".").split()))
            single(out,p,center)
        elif args[0]=="--scene" and len(args) in (2,4):
            single(out,args[1],list(map(float,args[2:])) or None)
        else:raise ValueError('Используйте run.py, run.py --new или run.py --scene "папка" [долгота широта]')
        if os.name=="nt" and owned:
            os.startfile(str(out))
    finally:
        if owned:app.exitQgis()

if __name__=="__main__":
    main()
