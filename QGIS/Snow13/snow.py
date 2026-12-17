"""Картирование снега. Для запуска достаточно Python из QGIS, GDAL и NumPy."""
from pathlib import Path
import hashlib
import json
import math
import re
from datetime import datetime
from xml.etree import ElementTree as ET
import numpy as np
from osgeo import gdal, ogr, osr

BANDS = ("B03", "B11", "SCL", "TCI")
VELETA = (461220, 4099920, 467760, 4106620)
ROSTOV = (545000, 5224800, 562600, 5238000)
PRESETS = {"30SVG": VELETA, "37TEN": ROSTOV}
NIL = -9999.0
QA = {0:"Видимая поверхность без снега",1:"NDSI ≥ 0,40",2:"Поддержка SCL 11 у порога",
      3:"Одиночная метка воды внутри снежного поля",4:"Тёмный сигнал при высоком индексе",
      5:"Порог или неоднородная граница",6:"Соседство облака или его тени",
      7:"Нет измерения или дефект",8:"Тёмная область / тень рельефа (SCL 2)",
      9:"Облачная тень (SCL 3)",10:"Облако (SCL 8/9/10)",11:"Вода (SCL 6)",
      12:"Неопределённый класс SCL 7",13:"Конфликт воды и высокого NDSI"}
def require(ok,what):
    if not ok:
        raise ValueError(what)

def read_json(p):
    return json.loads(p.read_text(encoding="utf-8-sig"))

def scene_id(product):
    m = re.fullmatch(r"(S2[A-Z])_MSIL2A_(\d{8})T\d{6}_N(\d{4})_R\d{3}_T(\d{2}[A-Z]{3})_\d{8}T\d{6}",product)
    require(m, "Ожидается идентификатор Sentinel-2 L2A. Получено "+product)
    return m[1], datetime.strptime(m[2],"%Y%m%d").date().isoformat(), m[4], int(m[3])

def safe(folder):
    """Один распакованный стандартный продукт SAFE, одна гранула."""
    xml=folder/"MTD_MSIL2A.xml"
    require(xml.is_file(), "Выберите корень .SAFE с MTD_MSIL2A.xml.")
    offsets, nodes={},{}
    for e in ET.parse(xml).iter():
        k=e.tag.rsplit("}",1)[-1]
        if k=="BOA_ADD_OFFSET":
            offsets[e.get("band_id")]=float(e.text)
        if k in ("PRODUCT_URI","PROCESSING_BASELINE","BOA_QUANTIFICATION_VALUE"):
            nodes.setdefault(k,e.text.strip())
    product=nodes.get("PRODUCT_URI",folder.name).removesuffix(".SAFE")
    sat,date,tile,base=scene_id(product)
    require(math.isclose(float(nodes["PROCESSING_BASELINE"]),base/100), "Версия обработки в имени не совпала с XML.")
    if base>=400 or offsets:
        require({"2","11"}<=offsets.keys(),"В XML отсутствуют BOA_ADD_OFFSET для B03 или B11.")
    q=float(nodes["BOA_QUANTIFICATION_VALUE"])
    require(math.isfinite(q) and q>0,"Неверный BOA_QUANTIFICATION_VALUE.")
    paths={}
    for k in BANDS:
        size=10 if k in ("TCI","B03") else 20
        matches=list((folder/"GRANULE").glob(f"*/IMG_DATA/R{size}m/T{tile}_*_{k}_{size}m.jp2"))
        require(len(matches)==1,f"Нужен ровно один {k} в R{size}m для тайла T{tile}. Найдено {len(matches)}.")
        paths[k]=matches[0]
    require(len({p.parents[2] for p in paths.values()})==1,"Смешаны гранулы.")
    require(len({p.name.rsplit("_",2)[0] for p in paths.values()})==1,
            "Метки времени гранул в путях JP2 различаются.")
    return dict(product=product,scale={k:1/q for k in BANDS[:2]},
                offset={"B03":offsets.get("2",0)/q,"B11":offsets.get("11",0)/q},
                source="Copernicus L2A SAFE, поправки из XML",paths=paths)

def load_meta(folder):
    folder=Path(folder)
    if (folder/"MTD_MSIL2A.xml").is_file():
        m=safe(folder)
    else:
        require((folder/"scene.json").exists(),"Выберите папку с scene.json или MTD_MSIL2A.xml.")
        m=read_json(folder/"scene.json")
        m["paths"]={k:folder/(k+".tif") for k in BANDS}
        require(isinstance(m.get("earthsearch_boa_offset_applied"), bool),
                "В scene.json нужен явный флаг earthsearch_boa_offset_applied.")
        if m["earthsearch_boa_offset_applied"]:
            require(all(m["offset"][k]==0 for k in BANDS[:2]),"Поправка уже учтена поставщиком. Повторное смещение запрещено.")
        sat,date,tile,base=scene_id(m["product"])
        if not m["earthsearch_boa_offset_applied"] and base>=400:
            require(all(m["offset"][k]<0 for k in BANDS[:2]),"Проверьте смещения нового продукта без коррекции.")
        m["id"]=m["catalog"].rstrip("/").rsplit("/",1)[-1]
        require(re.fullmatch(sat+"_"+tile+"_"+date.replace("-","")+r"_\d+_L2A",m["id"]), "ID каталога и продукт не совпали.")
    sat,m["date"],m["tile"],_=scene_id(m["product"])
    m["epsg"]=(32600 if m["tile"][2]>="N" else 32700)+int(m["tile"][:2])
    for k in BANDS[:2]:
        require(math.isfinite(m["scale"][k]) and 0<m["scale"][k]<=1 and math.isfinite(m["offset"][k]),
                "Неверная радиометрия "+k)
    return m

def reference(epsg):
    r=osr.SpatialReference()
    r.ImportFromEPSG(epsg)
    r.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    return r

def read_band(m,k,bounds):
    p=m["paths"][k]
    require(p.is_file(),"Нет файла "+str(p))
    ds=gdal.Open(str(p))
    require(ds is not None,"GDAL не читает "+str(p))
    x0,dx,rx,y0,ry,dy=ds.GetGeoTransform()
    size=10 if k in ("B03","TCI") else 20
    require(ds.GetSpatialRef() and ds.GetSpatialRef().IsSame(reference(m["epsg"])) and
            (dx,rx,ry,dy)==(size,0,0,-size),f"Неверная сетка {k}. Требуется EPSG:{m['epsg']} и шаг {size} м.")
    require(ds.RasterCount==(3 if k=="TCI" else 1), "Число каналов отличается в "+k)
    band=ds.GetRasterBand(1)
    require(band.DataType==(gdal.GDT_UInt16 if k in BANDS[:2] else gdal.GDT_Byte),"Проверьте тип данных "+k)
    if "id" in m:
        require(ds.GetMetadataItem("SCENE_ID")==m["id"] and ds.GetMetadataItem("SOURCE_URL")==m["asset_urls"][k]
                and m["asset_urls"][k].endswith("/"+m["id"]+"/"+k+".tif"),"Канал или источник не совпал с манифестом "+k)
        if k in BANDS[:2]:
            require(band.GetScale() is not None and band.GetOffset() is not None and
                    math.isclose(band.GetScale(),m["scale"][k],abs_tol=1e-10) and
                    math.isclose(band.GetOffset(),m["offset"][k],abs_tol=1e-10),
                    "Масштаб или поправка TIFF расходятся с scene.json для "+k)
    xmin,ymin,xmax,ymax=bounds
    w=((xmin-x0)/dx,(y0-ymax)/dx,(xmax-xmin)/dx,(ymax-ymin)/dx)
    require(all(abs(i-round(i))<1e-6 for i in w), "Сдвиг относительно сетки B11 в "+k)
    c,r,nx,ny=map(round,w)
    require(c>=0 and r>=0 and nx>0 and ny>0 and c+nx<=ds.RasterXSize and r+ny<=ds.RasterYSize,
            "Окно выходит за охват "+k)
    arr=ds.ReadAsArray(c,r,nx,ny)
    if k!="TCI":
        # Учитываем явную маску GDAL и код пропуска продукта до калибровки.
        arr[band.GetMaskBand().ReadAsArray(c,r,nx,ny)==0]=0
        nodata = band.GetNoDataValue()
        if nodata is not None:
            arr[arr == nodata] = 0
    return arr

def get_arrays(m,bounds):
    data={k:read_band(m,k,bounds) for k in BANDS}
    require(np.max(data["SCL"])<=11, "Недопустимый код SCL.")
    require(np.any(data["SCL"]>1),"В вырезке нет данных. Проверьте продукт и координаты.")
    return data

def spectral(data,m):
    green_dn,swir_dn=data["B03"],data["B11"]
    h,w=swir_dn.shape
    # Четыре пикселя 10 м на одну ячейку 20 м.
    green_tiles = green_dn.reshape(h,2,w,2)
    good=(green_tiles>0).all((1,3)) & (swir_dn>0)
    fine=green_tiles.astype(float)*m["scale"]["B03"]+m["offset"]["B03"]
    green=green_tiles.mean((1,3))*m["scale"]["B03"]+m["offset"]["B03"]
    swir=swir_dn.astype(float)*m["scale"]["B11"]+m["offset"]["B11"]
    channel_sum=green+swir
    good &= (green>=0)&(swir>=0)&(channel_sum>0)&np.isfinite(channel_sum)
    index=np.full(swir_dn.shape,NIL,dtype=np.float32)
    np.divide(green-swir,channel_sum,out=index,where=good)
    return index,green,swir,good,fine

def neighbours(f,diagonals=True):
    h,w=f.shape
    a=np.pad(f.astype(np.uint8),1)
    return sum(a[i:i+h,j:j+w] for i in range(3) for j in range(3)
               if (abs(i-1)+abs(j-1)==1 or (diagonals and i!=1 and j!=1)))

def classify(idx,g,s,good,fine):
    """Отдельно храним класс и причину. 2 и 3 не включаются в знаменатель."""
    out=np.full(s.shape,2,np.uint8)
    why=np.full(s.shape,7,np.uint8)
    def put(test,value,code):
        out[test]=value
        why[test]=code
    for values,code in [((2,),8),((3,),9),((8,9,10),10),((6,),11),((7,),12)]:
        put(np.isin(s,values),2,code)
    land=good & np.isin(s,(4,5,11))
    put(land,0,0)
    # Снежное пятно ярче в зелёной полосе. Поддержка от SCL не считается эталоном.
    put(land&(idx>=.40)&(g>=.12),1,1)
    put(land&(idx>=.40)&(g<.12),3,4)
    put(land&(idx>=.30)&(idx<.40)&((s==11)|(g>=.15)),3,5)
    bright=(fine>.25).sum((1,3))
    put(land&(s==11)&(idx>=.35)&(idx<.40)&(g>=.15)&(bright>=2),1,2)
    # Яркий угол на контрастной границе не гарантирует снег во всей ячейке.
    spread=fine.max((1,3))-fine.min((1,3))
    put((out==1)&(idx<.50)&(bright<2)&(spread>=.15),3,5)
    # Любая соседняя с облаком или его тенью измеренная суша требует проверки.
    near=neighbours(np.isin(s,(3,8,9,10)))>0
    put(land&near,3,6)
    conflict=good&(s==6)&(idx>=.40)
    put(conflict,3,13)
    # Не заполняем водоёмы и разрывы сплошным фильтром. Исключение выделено кодом 3.
    inside=conflict&(idx>=.60)&(g>=.30)&(neighbours(out==1)==8)
    put(inside,1,3)
    return out,why

def clean(state):
    # Опыт 5.3. Четырёхсвязная компонента в одну клетку меньше 800 м².
    single=(state==1)&(neighbours(state==1,False)==0)
    return np.where(single,0,state).astype("uint8")

def binary(state):
    return np.where(state<2,state,255).astype("uint8")

def pct(n,d):
    return None if not d else round(100*int(n)/int(d),5)

