"""Сравнение на одних и тех же точках. Метки не участвуют в расчёте масок."""
import csv
import json
from pathlib import Path
import numpy as np
from osgeo import osr
from snow import reference,require

def table(path, header, rows):
    with path.open("w", encoding="utf-8-sig", newline="") as file:
        writer = csv.writer(file, delimiter=";")
        writer.writerow(header)
        for row in rows:
            # Десятичная запятая нужна для русскоязычных таблиц.
            formatted = [
                str(value).replace(".", ",") if isinstance(value, (float, np.floating)) else value
                for value in row
            ]
            writer.writerow(formatted)

def labels(base):
    result=[]
    for fn in ["labels.csv","extra.csv"]:
        with (base/"reference"/fn).open(encoding="utf-8-sig") as f:
            result.extend(dict(t,source="blind") for t in csv.DictReader(f))
    with (base/"reference"/"previous.csv").open(encoding="utf-8-sig") as f:
        for t in csv.DictReader(f,delimiter=";"):
            result.append(dict(date=t["date"],row=t["row0"],col=t["col0"],
                     label={"snow":"1","ground":"0","water":"0"}.get(t["visual_label"],"?"),
                     note=t["visual_label"]+" "+t["note"],source=t["sample"]))
    before={(p["date"],p["row"],p["col"]) for p in result if p["source"]!="blind"}
    for t in result:
        if t["source"]=="blind" and (t["date"],t["row"],t["col"]) in before:
            t["source"]="overlap"
    with (base/"reference"/"change_sample.csv").open(encoding="utf-8-sig") as f:
        groups={(p["date"],p["row"],p["col"]):p["group"] for p in csv.DictReader(f)}
    with (base/"reference"/"diagnostic.csv").open(encoding="utf-8-sig") as f:
        for t in csv.DictReader(f):
            t["source"]="delta_"+groups[t["date"],t["row"],t["col"]]
            result.append(t)
    return result

def points(folder,data,example_points):
    out=[]
    transform=osr.CoordinateTransformation(reference(data["epsg"]),reference(4326))
    for t in example_points:
        if t["date"]!=folder.name:continue
        r,c=int(t["row"]),int(t["col"])
        x=data["bounds"][0]+c*20+10
        y=data["bounds"][3]-r*20-10
        lon,lat,_=transform.TransformPoint(x,y)
        vals=dict(t,x=x,y=y,zone=next((k for k,a in data["zones"].items() if a[r,c]),""))
        for k in ("scl","ndsi","green","swir","raw","v1","v2","v3","reason","v1_saved","v2_saved"):
            if k in data:
                val=data[k][r,c].item()
                vals[k]=round(val,6) if isinstance(val,float) else val
        out.append(dict(type="Feature",properties=vals,geometry=dict(type="Point",coordinates=[lon,lat])))
    if out:
        (folder/"control.geojson").write_text(json.dumps({"type":"FeatureCollection","features":out},ensure_ascii=False),encoding="utf8")
    return [v["properties"] for v in out]

def metrics(data,ver):
    tp,fp,fn,tn=[sum(p["label"]==str(a) and p[ver]==b for p in data) for a,b in [(1,1),(0,1),(1,0),(0,0)]]
    def score(n,d):return round(n/d,5) if d else None
    return [len(data),sum(p["label"]=="1" for p in data),tp+tn+fp+fn,sum(p[ver]==2 for p in data),sum(p[ver]==3 for p in data),
            tp,fp,fn,tn,score(tp,tp+fp),score(tp,tp+fn),score(2*tp,2*tp+fp+fn),score(tp,tp+fp+fn)]

def report(folder,all_points):
    fields="source date row col x y zone label note scl ndsi green swir raw v1 v2 v3 reason v1_saved v2_saved".split()
    table(folder/"points.csv",fields,[[p.get(k,"") for k in fields] for p in all_points])
    delta=[]
    for source in sorted({p["source"] for p in all_points if p["source"].startswith("delta_")}):
        for label in ["0","1","?"]:
            subset=[p for p in all_points if p["source"]==source and p["label"]==label]
            if not subset:continue
            for v in ("v1","v2","v3"):
                delta.append([source,label,v,len(subset)]+[sum(p[v]==c for p in subset) for c in range(4)])
    table(folder/"diagnostics.csv","group rgb version n no_snow snow excluded review".split(),delta)
    answers=[]
    for name,pp in [("main_RGB",[p for p in all_points if p["source"]=="blind" and p["date"] in ("2025-05-12","2025-05-19","2025-06-06")]),
                    ("all_RGB",[p for p in all_points if p["source"]=="blind"]),
                    ("previous_control",[p for p in all_points if p["source"]=="control"])]+[
                    (d,[p for p in all_points if p["source"]=="blind" and p["date"]==d]) for d in sorted(set(p["date"] for p in all_points))]:
        if not pp:continue
        clear=[p for p in pp if p["label"]!="?"]
        versions=["v1","v2","v3"]
        common=[p for p in clear if all(p[v]<2 for v in versions)]
        for kind,sample in (("all_clear",clear),("shared",common)):
            for ver in versions:
                answers.append([name,kind,ver,len(pp),len(pp)-len(clear)]+metrics(sample,ver))
        if name=="2026-02-03":
            for ver in ("v1_saved","v2_saved"):
                answers.append([name,"all_clear",ver,len(pp),len(pp)-len(clear)]+metrics(clear,ver))
    table(folder/"metrics.csv","group mode version total ambiguous clear_in_set snow_in_set predicted excluded review TP FP FN TN precision recall F1 IoU".split(),answers)

