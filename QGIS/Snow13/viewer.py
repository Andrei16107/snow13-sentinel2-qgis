"""Сборка локального HTML для пяти учебных вырезок. Внешние службы не нужны."""
import base64
import csv
import gzip
import json
from pathlib import Path
from osgeo import gdal
import numpy as np
from snow import QA
from layers import SCL

def make(folder):
    def encode(arr):
        return base64.b64encode(gzip.compress(arr.tobytes(),compresslevel=5,mtime=0)).decode()
    def load(f):return gdal.Open(str(f)).ReadAsArray()
    scenes={}
    for path in sorted(folder.glob("*/*/state.tif")):
        p=path.parent
        t=json.loads((p/"method.json").read_text(encoding="utf8"))
        state=load(path)
        rgb=load(p/"rgb.tif")
        cols={}
        for layer in ("raw", "v1", "v2", "state", "scl", "reason", "v1_saved", "v2_saved"):
            raster = p / f"{layer}.tif"
            if raster.exists():
                cols[layer] = encode(load(raster))
        if (p.parent/"zones.tif").exists():
            cols["zone"]=encode(load(p.parent/"zones.tif"))
            if (p.parent/"common.tif").exists():cols["common"]=encode(load(p.parent/"common.tif"))
        if p.parent.name=="Veleta":cols["change"]=encode(load(p.parent/"change.tif"))
        # Отображаем индекс с точностью 0,0001. Сам GeoTIFF хранит Float32.
        idx=load(p/"ndsi.tif")
        cols["ndsi"]=encode(np.where(idx<-1,-32768,np.rint(idx*10000)).astype("<i2"))
        scenes[p.name]=dict(h=state.shape[0],w=state.shape[1],bounds=t["bounds"],epsg=t["epsg"],
                           rgb=encode(rgb),images=cols,product=t["product"])
    with (folder/"Veleta/snow_by_zone.csv").open(encoding="utf-8-sig") as f:
        data=list(csv.DictReader(f,delimiter=";"))
    ratios=[[r["Дата"],r["Зона"],r["Общие"],r["Снег_общие"],round(float(r["Снег_общие_%"].replace(",",".")),2)] for r in data]
    template=Path(__file__).with_name("viewer_template.html").read_text(encoding="utf8")
    payload=dict(scenes=scenes,qa=QA,scl=SCL,ratios=ratios)
    (folder/"Map.html").write_text(template.replace("/*DATA*/",json.dumps(payload,ensure_ascii=False,separators=(",",":"))),encoding="utf8")

