"""Разметка снега для зон S1–S3. Запускается в консоли Python программы QGIS."""

import csv
import json
import math
import re
import shutil
import tempfile
from datetime import datetime
from pathlib import Path
from xml.etree import ElementTree

import numpy as np
from osgeo import gdal, osr
from qgis.PyQt.QtGui import QColor
from qgis.core import (
    Qgis,
    QgsCoordinateReferenceSystem,
    QgsFillSymbol,
    QgsMarkerSymbol,
    QgsPalettedRasterRenderer,
    QgsPalLayerSettings,
    QgsProject,
    QgsRasterLayer,
    QgsRectangle,
    QgsReferencedRectangle,
    QgsTextBufferSettings,
    QgsTextFormat,
    QgsVectorLayer,
    QgsVectorLayerSimpleLabeling,
)


# Настройки можно менять в ndsi_settings.json без редактирования Python.
DEFAULT_SETTINGS = {
    "ndsi_snow": 0.40, "ndsi_supported": 0.35, "ndsi_review": 0.30,
    "green_snow_min": 0.12, "green_supported_min": 0.15,
}
LEGACY_THRESHOLD = 0.40
VALID_SCL = (4, 5, 6, 11)
ZONE_IDS = ("S1", "S2", "S3")
TILE = "T30SVG"
START_DATE = "2025-05-19"
EPSG = 32630
BOUNDS = (461220, 4099920, 467760, 4106620)
CELL = 20
WIDTH = (BOUNDS[2] - BOUNDS[0]) // CELL
HEIGHT = (BOUNDS[3] - BOUNDS[1]) // CELL
SHAPE = (HEIGHT, WIDTH)
NO_INDEX = -9999.0
UNOBSERVED = 2
REVIEW = 3
QA_LABELS = {
    0: "Без изменения", 1: "Удалено из снега: тёмный сигнал",
    2: "Удалено из снега: вода по SCL", 3: "Добавлено: NDSI + яркость + SCL 11",
    4: "Проверить: SCL 11 не подтверждён спектром",
    5: "Проверить: NDSI вблизи порога",
    6: "Проверить: SCL 7 с высоким NDSI",
    7: "Проверить: снег у границы маски облака или его тени",
}

ATTRIBUTION = "Contains modified Copernicus Sentinel data"
BAND_NAMES = ("B03", "B11", "SCL", "TCI")


def read_safe(folder):
    """Находит 20-метровые каналы и читает параметры из метаданных продукта."""
    metadata = folder / "MTD_MSIL2A.xml"
    if not metadata.is_file():
        raise ValueError(f"В {folder.name} нет MTD_MSIL2A.xml. Проверь распаковку снимка.")
    root = ElementTree.parse(metadata).getroot()
    nodes = {}
    offsets = {}
    for element in root.iter():
        name = element.tag.rsplit("}", 1)[-1]
        if name == "BOA_ADD_OFFSET":
            offsets[element.get("band_id")] = float(element.text)
        if name in ("BOA_QUANTIFICATION_VALUE", "PROCESSING_BASELINE", "PRODUCT_URI"):
            nodes.setdefault(name, element.text.strip())

    product = nodes.get("PRODUCT_URI", folder.name).removesuffix(".SAFE")
    if f"_{TILE}_" not in product:
        raise ValueError(f"Сцена {product} относится к другому тайлу. Для Велеты нужен {TILE}.")
    scale = 1 / float(nodes["BOA_QUANTIFICATION_VALUE"])
    baseline = float(nodes["PROCESSING_BASELINE"])
    if baseline >= 4 and not {"2", "11"} <= offsets.keys():
        raise ValueError(f"В {metadata.name} не найдены смещения для B03 и B11.")
    bands = {}
    for band in BAND_NAMES:
        paths = list((folder / "GRANULE").glob(f"*/IMG_DATA/R20m/*_{band}_20m.jp2"))
        if len(paths) != 1:
            raise ValueError(f"В {folder.name} нужен один файл {band}_20m.jp2 в IMG_DATA/R20m.")
        bands[band] = paths[0]
    return {
        "product": product,
        "bands": bands,
        "scale": {"B03": scale, "B11": scale},
        "offset": {"B03": offsets.get("2", 0) * scale, "B11": offsets.get("11", 0) * scale},
        "source": "Copernicus Data Space Ecosystem (.SAFE)",
        "catalog": "https://stac.dataspace.copernicus.eu/v1/collections/sentinel-2-l2a/items/" + product,
    }


def read_input(input_folder):
    scenes = {}
    for folder in sorted(input_folder.iterdir()):
        manifest = folder / "scene.json"
        if manifest.is_file():
            scene = json.loads(manifest.read_text(encoding="utf-8"))
            scene["bands"] = {band: folder / f"{band}.tif" for band in BAND_NAMES}
            scenes.setdefault(scene["product"], scene)
        elif folder.is_dir() and folder.suffix.upper() == ".SAFE":
            scene = read_safe(folder)
            scenes[scene["product"]] = scene
    if not scenes:
        raise ValueError("В папке input нет снимков. Проверь распаковку комплекта и папок .SAFE.")
    for product, scene in scenes.items():
        match = re.fullmatch(r"S2[A-Z]_MSIL2A_(\d{8})T\d{6}_N\d{4}_R\d{3}_T30SVG_\d{8}T\d{6}", product)
        if not match:
            raise ValueError(f"Ожидался продукт Sentinel‑2 L2A для тайла {TILE}. Получено {product}.")
        scene["date"] = datetime.strptime(match[1], "%Y%m%d").date().isoformat()
    return sorted(scenes.values(), key=lambda scene: (scene["date"], scene["product"]))


def read_crop(path, band_count, allowed_sizes):
    """Читает одинаковый участок, сохраняя привязку к исходной сетке Sentinel‑2."""
    dataset = gdal.Open(str(path))
    left, dx, rx, top, ry, dy = dataset.GetGeoTransform()
    reference = dataset.GetSpatialRef()
    expected = osr.SpatialReference()
    expected.ImportFromEPSG(EPSG)
    if reference is None or not reference.IsSame(expected) or dx not in allowed_sizes or dx != -dy or rx or ry:
        raise ValueError(f"У {path.name} неожиданная сетка. Ожидается Sentinel‑2 в EPSG:{EPSG}.")
    col = (BOUNDS[0] - left) / dx
    row = (top - BOUNDS[3]) / dx
    if not math.isclose(col, round(col), abs_tol=1e-7) or not math.isclose(row, round(row), abs_tol=1e-7):
        raise ValueError(f"Ячейки {path.name} смещены относительно общей сетки.")
    col, row = round(col), round(row)
    width, height = WIDTH * CELL // int(dx), HEIGHT * CELL // int(dx)
    if col < 0 or row < 0 or col + width > dataset.RasterXSize or row + height > dataset.RasterYSize:
        raise ValueError(f"Снимок {path.name} не покрывает участок Велеты.")
    if dataset.RasterCount != band_count:
        raise ValueError(f"Неверное число каналов в {path.name}. Ожидается {band_count}.")
    return dataset.ReadAsArray(col, row, width, height), int(dx)


def write_raster(path, array, size=CELL, nodata=None):
    bands = array[np.newaxis, :, :] if array.ndim == 2 else array
    count, height, width = bands.shape
    data_type = gdal.GDT_Float32 if array.dtype == np.float32 else gdal.GDT_Byte
    dataset = gdal.GetDriverByName("GTiff").Create(
        str(path), width, height, count, data_type, options=["COMPRESS=DEFLATE", "TILED=YES"]
    )
    dataset.SetGeoTransform((BOUNDS[0], size, 0, BOUNDS[3], 0, -size))
    reference = osr.SpatialReference()
    reference.ImportFromEPSG(EPSG)
    dataset.SetSpatialRef(reference)
    for index, band in enumerate(bands, 1):
        output = dataset.GetRasterBand(index)
        output.WriteArray(band)
        if nodata is not None:
            output.SetNoDataValue(nodata)
    dataset.FlushCache()


def settings_at(base):
    path = base / "ndsi_settings.json"
    values = DEFAULT_SETTINGS.copy()
    if path.is_file():
        cfg = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(cfg, dict) or set(cfg) - values.keys():
            raise ValueError("Проверь названия параметров в ndsi_settings.json.")
        if any(type(x) not in (int, float) or not math.isfinite(x) or not 0 <= x <= 1 for x in cfg.values()):
            raise ValueError("Параметры ndsi_settings.json должны быть числами от 0 до 1.")
        values.update(cfg)
    if not values["ndsi_review"] <= values["ndsi_supported"] <= values["ndsi_snow"]:
        raise ValueError("Пороги должны идти по возрастанию: ndsi_review, ndsi_supported, ndsi_snow.")
    if values["green_snow_min"] > values["green_supported_min"]:
        raise ValueError("green_supported_min должен быть не меньше green_snow_min.")
    return values


def classify(index, green, scl, measured, settings):
    """0=без снега, 1=снег, 2=нет наблюдения, 3=проверить вручную."""
    high = index >= settings["ndsi_snow"]
    supported = index >= settings["ndsi_supported"]
    bright = green >= settings["green_snow_min"]
    very_bright = green >= settings["green_supported_min"]
    land = measured & np.isin(scl, (4, 5, 11))
    water = measured & (scl == 6)
    legacy = np.full(scl.shape, UNOBSERVED, dtype=np.uint8)
    legacy_ok = measured & np.isin(scl, VALID_SCL)
    legacy[legacy_ok] = (index[legacy_ok] >= LEGACY_THRESHOLD).astype(np.uint8)

    mask = np.full(scl.shape, UNOBSERVED, dtype=np.uint8)
    mask[land | water] = 0
    reason = np.zeros(scl.shape, dtype=np.uint8)
    mask[land & high & bright] = 1
    rejected_dark = land & high & ~bright
    rejected_water = water & high
    recovered = land & (scl == 11) & supported & ~high & very_bright
    mask[recovered] = 1
    reason[recovered] = 3
    ambiguous_scl = land & (scl == 11) & (index >= settings["ndsi_review"]) & ~high & ~recovered
    ambiguous_threshold = land & (scl != 11) & (index >= settings["ndsi_review"]) & ~high & very_bright
    ambiguous_unclassified = measured & (scl == 7) & high & bright
    for candidate, code in (
        (rejected_dark, 1), (rejected_water, 2), (ambiguous_scl, 4),
        (ambiguous_threshold, 5), (ambiguous_unclassified, 6),
    ):
        mask[candidate] = REVIEW
        reason[candidate] = code

    # Одна 20-метровая клетка вокруг облака/его тени: только пограничный
    # снежный результат, не широкая дилатация по всей сцене.
    cloud = np.isin(scl, (3, 8, 9, 10))
    padded = np.pad(cloud, 1)
    h, w = cloud.shape
    near_cloud = np.logical_or.reduce([padded[r:r+h, c:c+w] for r in range(3) for c in range(3)])
    cloud_fringe = near_cloud & (mask == 1) & (index < settings["ndsi_snow"] + 0.05)
    mask[cloud_fringe] = REVIEW
    reason[cloud_fringe] = 7
    return mask, legacy, reason


def calculate_scene(scene, output, settings):
    print(f"Снимок {scene['date']} · {scene['product'][:3]}", flush=True)
    green, green_size = read_crop(scene["bands"]["B03"], 1, (10, 20))
    swir, _ = read_crop(scene["bands"]["B11"], 1, (20,))
    scl, _ = read_crop(scene["bands"]["SCL"], 1, (20,))
    rgb, rgb_size = read_crop(scene["bands"]["TCI"], 3, (10, 20))

    if green_size == 10:
        # Среднее 2 × 2. Ноль обозначает пропуск в исходных каналах.
        blocks = green.reshape(HEIGHT, 2, WIDTH, 2)
        green = np.where((blocks > 0).all(axis=(1, 3)), blocks.mean(axis=(1, 3)), 0)
    measured = (green > 0) & (swir > 0)
    green = green.astype(np.float64) * scene["scale"]["B03"] + scene["offset"]["B03"]
    swir = swir.astype(np.float64) * scene["scale"]["B11"] + scene["offset"]["B11"]

    denominator = green + swir
    measured &= (green >= 0) & (swir >= 0) & (denominator > 0)
    index = np.full(SHAPE, NO_INDEX, dtype=np.float32)
    np.divide(green - swir, denominator, out=index, where=measured)
    unfiltered = np.full(SHAPE, UNOBSERVED, dtype=np.uint8)
    unfiltered[measured] = (index[measured] >= settings["ndsi_snow"]).astype(np.uint8)
    mask, legacy, reason = classify(index, green, scl, measured, settings)

    write_raster(output / "ndsi.tif", index, nodata=NO_INDEX)
    write_raster(output / "snow_mask.tif", mask)
    write_raster(output / "snow_without_scl.tif", unfiltered)
    write_raster(output / "scl.tif", scl)
    write_raster(output / "rgb.tif", rgb, size=rgb_size)
    write_raster(output / "snow_mask_v1.tif", legacy)
    write_raster(output / "qa_reason.tif", reason)
    return mask, index, scl, legacy, reason, green


def rasterize_zones(zone_path):
    projected = gdal.VectorTranslate("", str(zone_path), format="Memory", dstSRS=f"EPSG:{EPSG}")
    masks = {}
    for zone in ZONE_IDS:
        raster = gdal.Rasterize(
            "", projected, format="MEM", outputBounds=BOUNDS, outputSRS=f"EPSG:{EPSG}",
            xRes=CELL, yRes=CELL, outputType=gdal.GDT_Byte, burnValues=[1], where=f"zone = '{zone}'",
        )
        masks[zone] = raster.ReadAsArray() == 1
        if not masks[zone].any():
            raise ValueError(f"Граница {zone} не попала на расчётную сетку.")
    return masks


def percent(part, total):
    if total == 0:
        return ""
    return f"{100 * part / total:.2f}".replace(".", ",")


def write_statistics(output, zone_masks, processed):
    common = np.logical_and.reduce([row[2] < UNOBSERVED for row in processed])
    write_raster(output / "common_observations.tif", common.astype(np.uint8))
    headers = [
        "Дата", "Зона", "Всего ячеек", "Пригодно ячеек", "Пригодно, %", "Со снегом ячеек",
        "Доля снега, %", "Общие пригодные ячейки", "Общие пригодные, %",
        "Со снегом среди общих ячеек", "Доля снега среди общих, %", "Сцена",
        "Нет наблюдения", "Проверить вручную", "Проверить вручную, % от зоны",
    ]
    with (output / "snow_by_zone.csv").open("w", encoding="utf-8-sig", newline="") as file:
        writer = csv.writer(file, delimiter=";")
        writer.writerow(headers)
        for scene, _, mask in processed:
            for zone, inside in zone_masks.items():
                count = int(inside.sum())
                valid = int(np.count_nonzero(inside & (mask < UNOBSERVED)))
                snow = mask == 1
                snow_count = int(np.count_nonzero(inside & snow))
                shared = int(np.count_nonzero(inside & common))
                shared_snow = int(np.count_nonzero(inside & common & snow))
                writer.writerow([
                    scene["date"], zone, count, valid, percent(valid, count), snow_count,
                    percent(snow_count, valid), shared, percent(shared, count), shared_snow,
                    percent(shared_snow, shared), scene["product"],
                    int(np.count_nonzero(inside & (mask == UNOBSERVED))),
                    int(np.count_nonzero(inside & (mask == REVIEW))),
                    percent(int(np.count_nonzero(inside & (mask == REVIEW))), count),
                ])


def quality_points(output, index, scl, zone_masks, legacy, mask, reason, green, settings):
    """Выбирает точки по причинам, сначала внутри исследуемых зон."""
    source = osr.SpatialReference()
    source.ImportFromEPSG(EPSG)
    target = osr.SpatialReference()
    target.ImportFromEPSG(4326)
    target.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    to_lonlat = osr.CoordinateTransformation(source, target)
    inside = np.logical_or.reduce(list(zone_masks.values()))
    features = []
    categories = [(label, reason == value) for value, label in QA_LABELS.items() if value]
    categories.extend([
        ("Облако", np.isin(scl, (8, 9, 10)) & (index != NO_INDEX)),
        ("Тень", np.isin(scl, (2, 3)) & (index != NO_INDEX)),
    ])
    for name, possible in categories:
        selected = np.where(possible, inside.astype(float)*2 + index, -np.inf)
        if not possible.any():
            continue
        row, col = np.unravel_index(selected.argmax(), SHAPE)
        x = BOUNDS[0] + (col + 0.5) * CELL
        y = BOUNDS[3] - (row + 0.5) * CELL
        lon, lat, _ = to_lonlat.TransformPoint(x, y)
        features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [lon, lat]},
            "properties": {
                "тип": name, "SCL": int(scl[row, col]), "NDSI": round(float(index[row, col]), 4),
                "B03": round(float(green[row, col]), 4), "v1": int(legacy[row, col]), "v2": int(mask[row, col]),
                "зона": next((zone for zone, cells in zone_masks.items() if cells[row, col]), "Вне зон"),
            },
        })
    if features:
        path = output / "check_points.geojson"
        path.write_text(json.dumps({"type": "FeatureCollection", "features": features}, ensure_ascii=False), encoding="utf-8")


def write_comparison(output, zones, audits):
    """Сравнивает v1 и v2 на одних и тех же ячейках, отдельно считает исключения."""
    with (output / "compare_v1_v2.csv").open("w", encoding="utf-8-sig", newline="") as file:
        writer = csv.writer(file, delimiter=";")
        writer.writerow(["Дата", "Зона", "Ячеек", "Снег v1", "Снег v2", "Добавлено в снег",
                         "Убрано из снега", "Общих пригодных v1/v2", "Снег v1 на общих, %",
                         "Снег v2 на общих, %", "Проверить вручную", "Нет наблюдения"] +
                        [QA_LABELS[code] for code in range(1, 8)])
        for scene, old, new, reasons in audits:
            for zone, inside in {**zones, "Весь кадр": np.ones(old.shape, dtype=bool)}.items():
                shared = inside & (old < UNOBSERVED) & (new < UNOBSERVED)
                old_snow, new_snow = old == 1, new == 1
                def count(cells):
                    return int(np.count_nonzero(inside & cells))
                writer.writerow([
                    scene["date"], zone, int(inside.sum()), count(old_snow), count(new_snow),
                    count(~old_snow & new_snow), count(old_snow & ~new_snow), int(shared.sum()),
                    percent(count(shared & old_snow), int(shared.sum())),
                    percent(count(shared & new_snow), int(shared.sum())),
                    count(new == REVIEW), count(new == UNOBSERVED),
                ] + [count(reasons == code) for code in range(1, 8)])


def raster_layer(path, name, colors=None):
    layer = QgsRasterLayer(str(path), name)
    if not layer.isValid():
        raise ValueError(f"QGIS не открыл слой {path.name}.")
    if colors is not None:
        classes = [QgsPalettedRasterRenderer.Class(value, QColor(*color), label) for value, color, label in colors]
        layer.setRenderer(QgsPalettedRasterRenderer(layer.dataProvider(), 1, classes))
    return layer


def save_project(output, processed):
    project = QgsProject()
    project.setFilePathStorage(Qgis.FilePathType.Relative)
    result = output / "Veleta_NDSI.qgz"
    project.setFileName(str(result))
    crs = QgsCoordinateReferenceSystem.fromEpsgId(EPSG)
    project.setCrs(crs)
    project.setTitle("Велета · снежный покров по данным Sentinel‑2")
    tree = project.layerTreeRoot()

    zones = QgsVectorLayer(str(output / "zones.geojson"), "Границы S1–S3", "ogr")
    if not zones.isValid():
        raise ValueError("QGIS не открыл границы зон.")
    zones.renderer().setSymbol(QgsFillSymbol.createSimple({
        "style": "no", "outline_color": "255,220,80,255", "outline_width": "0.65",
    }))
    labels = QgsPalLayerSettings()
    labels.fieldName = "zone"
    label_format = QgsTextFormat()
    label_format.setColor(QColor("#fff3bd"))
    label_format.setSize(11)
    label_buffer = QgsTextBufferSettings()
    label_buffer.setEnabled(True)
    label_buffer.setSize(0.8)
    label_buffer.setColor(QColor("#15242f"))
    label_format.setBuffer(label_buffer)
    labels.setFormat(label_format)
    zones.setLabeling(QgsVectorLayerSimpleLabeling(labels))
    zones.setLabelsEnabled(True)
    project.addMapLayer(zones)

    snow_colors = [
        (0, (67, 82, 90, 0), "Без снега"),
        (1, (62, 195, 233, 195), "Снег"),
        (2, (220, 158, 62, 120), "Нет наблюдения: облако, тень или нет данных"),
        (3, (208, 71, 154, 210), "Проверить вручную"),
    ]
    quality_colors = [
        (0, (55, 55, 55, 255), "Нет данных"),
        (1, (195, 28, 83, 255), "Дефектный сигнал"),
        (2, (54, 47, 76, 255), "Тень от рельефа"),
        (3, (88, 55, 109, 255), "Тень облака"),
        (4, (59, 134, 86, 255), "Растительность"),
        (5, (164, 136, 99, 255), "Открытая поверхность"),
        (6, (38, 98, 142, 255), "Вода"),
        (7, (187, 154, 131, 255), "Неопределённый класс"),
        (8, (214, 183, 189, 255), "Облако, средняя вероятность"),
        (9, (252, 210, 215, 255), "Облако, высокая вероятность"),
        (10, (176, 140, 202, 255), "Перистое облако"),
        (11, (199, 231, 246, 255), "Снег или лёд по SCL"),
    ]
    main_scene = next((scene for scene, _, _ in processed if scene["date"] == START_DATE), processed[0][0])
    for scene, folder, _ in processed:
        title = f"{scene['date']} · {scene['product'][:3]}"
        group = tree.addGroup(title)
        points = folder / "check_points.geojson"
        if points.is_file():
            check_layer = QgsVectorLayer(str(points), "Точки визуальной проверки", "ogr")
            if not check_layer.isValid():
                raise ValueError(f"QGIS не открыл точки проверки за {scene['date']}.")
            check_layer.renderer().setSymbol(QgsMarkerSymbol.createSimple({
                "name": "circle", "color": "246,122,100,255", "outline_color": "255,255,255,255", "size": "3.5",
            }))
            project.addMapLayer(check_layer, False)
            group.addLayer(check_layer).setItemVisibilityChecked(False)
        for filename, layer_name, colors, enabled in (
            ("snow_mask.tif", "Маска снега", snow_colors, True),
            ("snow_mask_v1.tif", "Старая маска v1 (для сравнения)", snow_colors, False),
            ("qa_reason.tif", "Причины сомнений и изменений", [
                (0, (0, 0, 0, 0), QA_LABELS[0]),
                *((i, (210, 80 + i * 18, 185 - i * 18, 200), QA_LABELS[i]) for i in range(1, 8)),
            ], False),
            ("snow_without_scl.tif", "Маска только по NDSI", snow_colors, False),
            ("ndsi.tif", "Индекс NDSI", None, False),
            ("scl.tif", "Классы качества SCL", quality_colors, False),
            ("rgb.tif", "Спутниковый снимок в естественных цветах", None, True),
        ):
            layer = raster_layer(folder / filename, layer_name, colors)
            project.addMapLayer(layer, False)
            group.addLayer(layer).setItemVisibilityChecked(enabled)
        is_main = scene is main_scene
        group.setItemVisibilityChecked(is_main)
        group.setExpanded(is_main)

    coverage = raster_layer(output / "common_observations.tif", "Ячейки, видимые на всех датах", [
        (0, (234, 153, 59, 185), "Исключено"), (1, (49, 181, 124, 180), "Общая видимая площадь"),
    ])
    project.addMapLayer(coverage, False)
    tree.addLayer(coverage).setItemVisibilityChecked(False)
    project.viewSettings().setDefaultViewExtent(QgsReferencedRectangle(QgsRectangle(*BOUNDS), crs))
    if not project.write():
        raise RuntimeError(f"Не удалось сохранить {result}.")
    project.clear()
    return result


def main():
    base = Path(__file__).resolve().parent
    zone_path = base / "zones.geojson"
    scene_list = read_input(base / "input")
    settings = settings_at(base)

    results = base / "results"
    results.mkdir(exist_ok=True)
    # У каждого запуска своя папка. Открытие проекта возможно после сохранения всех слоёв.
    output = Path(tempfile.mkdtemp(prefix=datetime.now().strftime("run_%Y%m%d_%H%M%S_"), dir=results))
    try:
        shutil.copyfile(zone_path, output / "zones.geojson")
        zone_masks = rasterize_zones(output / "zones.geojson")
        processed = []
        provenance = []
        audits = []
        for counter, scene in enumerate(scene_list, 1):
            folder = output / f"{scene['date']}_{counter:02d}"
            folder.mkdir()
            mask, index, scl, old, reason, green = calculate_scene(scene, folder, settings)
            quality_points(folder, index, scl, zone_masks, old, mask, reason, green, settings)
            audits.append((scene, old, mask, reason,))
            processed.append((scene, folder, mask))
            provenance.append({key: scene[key] for key in ("date", "product", "source", "catalog", "scale", "offset")})
        write_statistics(output, zone_masks, processed)
        write_comparison(output, zone_masks, audits)
        (output / "method.json").write_text(json.dumps({
            "version": 2, "settings": settings, "legacy_ndsi_threshold": LEGACY_THRESHOLD,
            "scl_direct_surface": [4, 5, 6, 11], "qa_codes": QA_LABELS,
            "cloud_border_cells": 1, "cloud_border_ndsi_margin": 0.05,
            "comparison": "Классы 2 и 3 исключаются; динамика по одним и тем же клеткам, пригодным на всех датах",
            "grid_epsg": EPSG, "grid_cell_m": CELL, "cell_area_m2": CELL ** 2,
            "pixel_in_zone": "Центр ячейки внутри границы зоны",
            "mask_values": {"0": "без снега", "1": "снег", "2": "нет наблюдения", "3": "сомнительно; проверить вручную"},
            "ndsi_validity": "Два измерения с неотрицательной отражательной способностью и положительной суммой",
            "attribution": f"{ATTRIBUTION} {', '.join(sorted({scene['date'][:4] for scene in scene_list}))}.",
            "scenes": provenance,
        }, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        result = save_project(output, processed)
    except Exception:
        shutil.rmtree(output, ignore_errors=True)
        raise
    print(f"\nГотово. Открой проект в QGIS:\n{result}\nТаблицы:\n{output / 'snow_by_zone.csv'}\n{output / 'compare_v1_v2.csv'}", flush=True)


if __name__ == "__main__":
    try:
        with gdal.ExceptionMgr(), osr.ExceptionMgr():
            main()
    except Exception as error:
        print(f"\nРасчёт прерван. {error}", flush=True)
        raise
