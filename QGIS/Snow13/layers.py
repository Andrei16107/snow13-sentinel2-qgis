"""Файлы GDAL, векторизация в GeoPackage и проект с относительными путями."""
from pathlib import Path
import numpy as np
from osgeo import gdal,ogr,osr
from snow import QA,reference,require

STATE=[(0,(49,58,69,0),"Без снега"),(1,(16,183,238,195),"Снег"),
       (2,(103,100,121,210),"Нет наблюдения / исключено"),(3,(255,157,50,215),"Проверить")]
SCL=[(i,c+(255,),n) for i,c,n in [
 (0,(0,0,0),"Нет данных"),(1,(190,0,0),"Дефект"),(2,(72,58,82),"Тень рельефа / темно"),
 (3,(84,56,136),"Облачная тень"),(4,(72,131,82),"Растительность"),(5,(180,150,119),"Грунт и застройка"),
 (6,(18,77,137),"Вода"),(7,(170,164,170),"Неопределённо"),(8,(249,155,57),"Облако • средняя вероятность"),
 (9,(223,78,58),"Облако • высокая вероятность"),(10,(250,188,217),"Перистые облака"),(11,(173,231,249),"Снег или лёд")]]
COLORS=[(0,0,0,0),(0,151,205,170),(31,214,214,240),(78,242,150,255),(139,66,84,255),
        (253,161,47,240),(246,111,53,245),(0,0,0,240),(71,58,82,230),(84,56,136,230),
        (210,66,64,220),(18,77,137,245),(177,172,154,230),(212,40,130,245)]
CHANGE=[(0,(73,79,77,60),"Без снега в начале и конце"),(1,(27,128,188,230),"Снег в начале и конце"),
        (2,(252,138,49,235),"Снег исчез"),(3,(38,184,152,245),"Снег появился"),(255,(77,57,100,215),"Не сравнивается")]

def raster(path,a,bounds,epsg,product,step=20,nodata=None):
    v=a if a.ndim==3 else a[None,:,:]
    band_count, height, width = v.shape
    require((width*step,height*step)==(bounds[2]-bounds[0],bounds[3]-bounds[1]), "Размер массива не соответствует окну")
    typ=gdal.GDT_Float32 if a.dtype.kind=="f" else gdal.GDT_Byte
    ds=gdal.GetDriverByName("GTiff").Create(str(path),width,height,band_count,typ,options=["COMPRESS=DEFLATE","TILED=YES"])
    ds.SetGeoTransform((bounds[0],step,0,bounds[3],0,-step))
    ds.SetSpatialRef(reference(epsg))
    ds.SetMetadataItem("PRODUCT",product)
    ds.SetMetadataItem("TIFFTAG_IMAGEDESCRIPTION","Contains modified Copernicus Sentinel data.")
    for j,ar in enumerate(v,1):
        b=ds.GetRasterBand(j)
        if nodata is not None:
            b.SetNoDataValue(nodata)
        if path.name=="snow_mask.tif":
            b.SetDescription("0 no snow; 1 snow; 255 excluded")
            ct=gdal.ColorTable()
            ct.SetColorEntry(0,(62,70,74,255))
            ct.SetColorEntry(1,(27,181,235,255))
            ct.SetColorEntry(255,(0,0,0,0))
            b.SetRasterColorTable(ct)
        b.WriteArray(ar)
    ds.FlushCache()
    ds=None

def zones(path,bounds,epsg):
    source=ogr.Open(str(path))
    layer=source.GetLayer()
    original=layer.GetSpatialRef().Clone()
    original.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    target=reference(epsg)
    project=osr.CoordinateTransformation(original,target)
    left,bottom,right,top=bounds
    out={}
    geoms={}
    v=ogr.GetDriverByName("Memory").CreateDataSource("")
    into=v.CreateLayer("zones",srs=target,geom_type=ogr.wkbPolygon)
    w,h=(right-left)//20,(top-bottom)//20
    a=gdal.GetDriverByName("MEM").Create("",w,h,1,gdal.GDT_Byte)
    a.SetGeoTransform((left,20,0,top,0,-20))
    a.SetSpatialRef(target)
    for f in layer:
        name=f["zone"]
        require(name not in out and name,"Пустая метка или дубликат зоны")
        geom=f.GetGeometryRef().Clone()
        geom.Transform(project)
        x1,x2,y1,y2=geom.GetEnvelope()
        require(geom.IsValid() and left<=x1<x2<=right and bottom<=y1<y2<=top, "Граница невалидна или вне окна "+name)
        require(not any(geom.Intersects(t) and not geom.Touches(t) for t in geoms.values()),"Пересечение зон "+name)
        geoms[name]=geom.Clone()
        q=ogr.Feature(into.GetLayerDefn())
        q.SetGeometry(geom)
        into.CreateFeature(q)
        a.GetRasterBand(1).Fill(0)
        gdal.RasterizeLayer(a,[1],into,burn_values=[1])
        mask=a.ReadAsArray()==1
        require(mask.any() and not any(np.any(mask&t) for t in out.values()), "Пустая зона или двойной учёт "+name)
        out[name]=mask
        into.DeleteFeature(q.GetFID())
    require(0<len(out)<255,"Нужно от 1 до 254 зон.")
    return out,geoms

def vectorize(path,dates,geoms,epsg):
    """Контуры до и после опыта по всей вырезке. Упрощение отключено."""
    ds=ogr.GetDriverByName("GPKG").CreateDataSource(str(path))
    sref=reference(epsg)
    zl=ds.CreateLayer("zones",srs=sref,geom_type=ogr.wkbPolygon)
    zl.CreateField(ogr.FieldDefn("zone",ogr.OFTString))
    for k,g in geoms.items():
        f=ogr.Feature(zl.GetLayerDefn())
        f.SetField("zone",k)
        f.SetGeometry(g)
        zl.CreateFeature(f)
    summary=[]
    for date,folder,arr,after in dates:
        for prefix,fn,mask in [("before","snow_mask.tif",arr),("after","clean.tif",after)]:
            src=gdal.Open(str(folder/fn))
            b=src.GetRasterBand(1)
            tmp=gdal.GetDriverByName("MEM").Create("",src.RasterXSize,src.RasterYSize,1,gdal.GDT_Byte)
            tmp.GetRasterBand(1).WriteArray((mask==1).astype("uint8"))
            mem=ogr.GetDriverByName("Memory").CreateDataSource("")
            lay=mem.CreateLayer("tmp",srs=sref,geom_type=ogr.wkbPolygon)
            gdal.Polygonize(b,tmp.GetRasterBand(1),lay,-1,[])
            tgt=ds.CreateLayer(prefix+"_"+date.replace("-",""),srs=sref,geom_type=ogr.wkbMultiPolygon)
            tgt.CreateField(ogr.FieldDefn("area_m2",ogr.OFTReal))
            area=0
            tgt.StartTransaction()
            for p in lay:
                g=p.GetGeometryRef().Clone()
                # Соприкасающиеся кольца GDAL могут потребовать исправления.
                g=g.MakeValid()
                g=ogr.ForceToMultiPolygon(ogr.RemoveLowerDimensionSubGeoms(g) if hasattr(ogr,"RemoveLowerDimensionSubGeoms") else g)
                require(g.GetGeometryName()=="MULTIPOLYGON" and g.IsValid(), "Ошибка геометрии")
                f=ogr.Feature(tgt.GetLayerDefn())
                f.SetGeometry(g)
                f.SetField("area_m2",g.Area())
                tgt.CreateFeature(f)
                area+=g.Area()
            tgt.CommitTransaction()
            expected=int((mask==1).sum())*400
            require(abs(area-expected)<.01,"Площадь вектора и растра различается")
            summary.append([date,prefix,tgt.GetFeatureCount(),expected,round(area,2)])
    ds=None
    return summary

def project(root,folders,bounds,epsg,main,title):
    from qgis.PyQt.QtGui import QColor
    from qgis.core import (Qgis,QgsProject,QgsCoordinateReferenceSystem,QgsVectorLayer,
            QgsRasterLayer,QgsPalettedRasterRenderer,QgsFillSymbol,QgsPalLayerSettings,
            QgsTextFormat,QgsTextBufferSettings,QgsVectorLayerSimpleLabeling,QgsReferencedRectangle,
            QgsRectangle,QgsMarkerSymbol)
    p=QgsProject()
    p.setFilePathStorage(Qgis.FilePathType.Relative)
    p.setFileName(str(root/"Snow.qgz"))
    crs=QgsCoordinateReferenceSystem.fromEpsgId(epsg)
    p.setCrs(crs)
    p.setTitle(title)
    tree=p.layerTreeRoot()
    def add(group,layer,visible):
        require(layer.isValid(),"Не открылся слой "+layer.name())
        p.addMapLayer(layer,False)
        node=group.addLayer(layer)
        node.setItemVisibilityChecked(visible)
        node.setExpanded(False)
    def rast(group,path,name,colors=None,visible=False):
        layer=QgsRasterLayer(str(path),name)
        if colors and layer.isValid():
            cls=[QgsPalettedRasterRenderer.Class(k,QColor(*rgba),label) for k,rgba,label in colors]
            layer.setRenderer(QgsPalettedRasterRenderer(layer.dataProvider(),1,cls))
        add(group,layer,visible)
    if (root/"zones.geojson").exists():
        v=QgsVectorLayer(str((root/"snow.gpkg").resolve())+"|layername=zones","Границы площадок","ogr")
        v.renderer().setSymbol(QgsFillSymbol.createSimple({"style":"no","outline_color":"255,209,82,255","outline_width":"0.68"}))
        label=QgsPalLayerSettings()
        label.fieldName="zone"
        fmt=QgsTextFormat()
        fmt.setSize(12)
        fmt.setColor(QColor("#ffffff"))
        buf=QgsTextBufferSettings()
        buf.setEnabled(True)
        buf.setSize(1.0)
        buf.setColor(QColor("#162938"))
        fmt.setBuffer(buf)
        label.setFormat(fmt)
        v.setLabeling(QgsVectorLayerSimpleLabeling(label))
        v.setLabelsEnabled(True)
        add(tree,v,True)
    if (root/"change.tif").exists():
        rast(tree,root/"change.tif","Изменения между первой и последней датами",CHANGE)
        rast(tree,root/"common.tif","Общая область сравнения",[(0,(135,86,125,210),"Не входит"),(1,(34,171,128,120),"Входит")])
    for folder in folders:
        group=tree.addGroup(folder.name)
        if (folder/"control.geojson").is_file():
            v=QgsVectorLayer(str(folder/"control.geojson"),"Контроль по RGB","ogr")
            v.renderer().setSymbol(QgsMarkerSymbol.createSimple({"name":"circle","size":"2.4","color":"230,85,86,250","outline_color":"255,255,255,255"}))
            add(group,v,False)
        for fn,nm,ct,on in [
            ("state.tif","v3 • снег и ограничения",STATE,True),
            ("reason.tif","Причина решения",[(i,COLORS[i],v) for i,v in QA.items()],False),
            ("v2_saved.tif","v2 • сохранённая с ошибочной поправкой",STATE,False),
            ("v1_saved.tif","v1 • сохранённая для Ростова",STATE,False),
            ("v2.tif","v2 • единые входы",STATE,False),
            ("v1.tif","v1 • единые входы",STATE,False),
            ("raw.tif","Порог 0,40 без SCL",STATE,False),
            ("snow_mask.tif","Бинарная маска для расчёта",None,False),
            ("clean.tif","Опыт • без одиночных ячеек",STATE[:2],False),
            ("ndsi.tif","NDSI до фильтра SCL",None,False),
            ("scl.tif","Классы SCL",SCL,False),
            ("rgb.tif","Исходный снимок • TCI",None,True)]:
            if (folder/fn).is_file():rast(group,folder/fn,nm,ct,on)
        group.setItemVisibilityChecked(folder.name==main)
        group.setExpanded(folder.name==main)
    p.viewSettings().setDefaultViewExtent(QgsReferencedRectangle(QgsRectangle(*bounds),crs))
    require(p.write(),"Не удалось сохранить Snow.qgz.")
    p.clear()

