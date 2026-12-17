"""Проверяет расчёт из ready и сравнивает с последним полным прогоном из results."""
import csv
import json
import os
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
import shutil
import numpy as np
from osgeo import ogr,gdal
from qgis.core import QgsApplication,QgsProject,Qgis
from snow import require,spectral,clean,neighbours,pct,load_meta,read_band,VELETA,classify
from run import ROOT, verify_inputs
def read(p):
    ds=gdal.Open(str(p))
    return ds.ReadAsArray(),ds.GetGeoTransform(),ds.GetSpatialRef().GetAuthorityCode(None),ds.GetRasterBand(1).GetNoDataValue()
def tests():
    x=np.full((4,4),6000,dtype="uint16")
    y=np.full((2,2),2000,dtype="uint16")
    x[0,0]=0
    m={"scale":{"B03":1e-4,"B11":1e-4},"offset":{"B03":0,"B11":0}}
    i,g,w,ok,f=spectral({"B03":x,"B11":y},m)
    require(i[0,0]==-9999 and abs(i[1,1]-.5)<1e-6 and ok.sum()==3,"Расчёт индекса и нули")
    require(pct(0,0) is None and pct(0,10)==0,"Нулевой знаменатель")
    a=np.zeros((9,9),bool)
    a[0,0]=True
    require(neighbours(a).sum()==3 and neighbours(a)[-1,0]==0,"Перенос по границе")
    a[4,3:5]=True
    require(clean(a.astype("uint8")).sum()==2,"Очистка")
    s=np.full((9,9),11)
    i=np.full(s.shape,.7)
    g=np.full(s.shape,.4)
    q=np.ones(s.shape,bool)
    f=np.full((9,2,9,2),.4)
    def predict():return classify(i,g,s,q,f)[0]
    for c in (0,1,2,3,7,8,9,10):
        s[4,4]=c
        require(predict()[4,4]==2,"Маска SCL")
    require(predict()[3,4]==3 and predict()[2,4]==1,"Буфер")
    s[4,4]=6
    require(predict()[4,4]==1,"Одиночная метка")
    s[4,5]=6
    require(predict()[4,4]==3,"Не заполнять водоём")
    q[4,4]=False
    require(predict()[4,4]==2,"Пропуск")
    s[:]=11
    i[3,3]=.375
    f[3,:,3,:]=.1
    require(predict()[3,3]==3,"Кромка")
    with TemporaryDirectory() as t:
        d=Path(t)
        src=next((ROOT/"input").iterdir())
        if not src.is_dir():src=next(p for p in (ROOT/"input").iterdir() if p.is_dir())
        doc=json.loads((src/"scene.json").read_text(encoding="utf8"))
        doc["offset"]["B11"]=-.1
        (d/"scene.json").write_text(json.dumps(doc),encoding="utf8")
        try:load_meta(d)
        except ValueError:pass
        else:raise ValueError("Принята двойная поправка")
        m=load_meta(src)
        try:read_band(m,"B11",tuple(x+1 for x in VELETA))
        except ValueError:pass
        else:raise ValueError("Принят сдвиг сетки")
    print("OK • фильтры качества, пороги, границы, калибровка, сетка и NoData")
def check(folder):
    require((folder/"Map.html").stat().st_size>100000,"Нет карты")
    for fn in ["Veleta","Rostov","Clouds"]:
        path=folder/fn/"Snow.qgz"
        p=QgsProject()
        require(p.read(str(path)) and len(p.mapLayers())>=10 and all(l.isValid() for l in p.mapLayers().values()),
                "Проверьте слои "+str(path))
        print(fn,len(p.mapLayers()),"слоёв")
        p.clear()
    for file in folder.glob("*/*.gpkg"):
        ds=ogr.Open(str(file))
        require(ds.GetLayerCount()==(7 if file.parent.name=="Veleta" else 3),"Слои GeoPackage")
        for l in ds:
            for feat in l:
                require(feat.geometry() is not None and feat.geometry().IsValid(),"Геометрия")
        ds=None
    main=folder/"Veleta"
    common=read(main/"common.tif")[0]==1
    zones=read(main/"zones.tif")[0]
    with (main/"snow_by_zone.csv").open(encoding="utf-8-sig") as f:rows=list(csv.reader(f,delimiter=";"))[1:]
    require(len(rows)==9,"Нужно 9 строк")
    for row in rows:
        snow,gt,epsg,nd=read(main/row[0]/"snow_mask.tif")
        z=zones==int(row[1][1:])
        require(gt==(461220,20,0,4106620,0,-20) and epsg=="32630" and nd==255,"Геопривязка")
        require(np.isin(snow,[0,1,255]).all() and (snow[common]<2).all(),"Коды")
        total=(z&common).sum()
        n=((snow==1)&z&common).sum()
        require(total==int(row[11]) and n==int(row[13]) and pct(n,total)==float(row[16].replace(",",".")),"Статистика")
    with (folder/"points.csv").open(encoding="utf-8-sig") as f:points=list(csv.DictReader(f,delimiter=";"))
    require(sum(t["source"]=="blind" for t in points)==500 and len(points)==753,"Проверочные точки")
    print("OK • 9 строк по сетке, геометрии и 753 точки")
def compare(ready,new):
    rasters=list(ready.rglob("*.tif"))
    for f in rasters:
        x,*gx=read(f)
        y,*gy=read(new/f.relative_to(ready))
        require(np.array_equal(x,y) and gx==gy,"Проверьте выход "+f.name)
    files=list(ready.rglob("*.csv"))
    for f in files:
        require(f.read_bytes()==(new/f.relative_to(ready)).read_bytes(),"Таблицы различаются "+str(f))
    print("OK • повторены все растры и таблицы",len(rasters),len(files))
if __name__=="__main__":
    gdal.UseExceptions()
    ogr.UseExceptions()
    if os.environ.get("QGIS_PREFIX_PATH"):QgsApplication.setPrefixPath(os.environ["QGIS_PREFIX_PATH"],True)
    elif sys.platform.startswith("linux"):QgsApplication.setPrefixPath("/usr",True)
    app=QgsApplication([],False)
    app.initQgis()
    try:
        print(Qgis.QGIS_VERSION)
        verify_inputs()
        tests()
        check(ROOT/"ready")
        runs=sorted(f.parent for f in (ROOT/"results").glob("*/Map.html"))
        if runs:
            check(runs[-1])
            compare(ROOT/"ready",runs[-1])
        else:print("Проверен готовый комплект. Для проверки повтора сначала запустите Run.cmd.")
    finally:
        app.exitQgis()

