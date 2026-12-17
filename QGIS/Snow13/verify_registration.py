"""Проверка совпадения деталей на стабильном участке. Python QGIS, только GDAL + NumPy.

Положить рядом с input/ со сценами Велеты либо передать путь к input первым аргументом.
Не изменяет файлы. Для исходных GeoTIFF из обеих версий проекта.
"""
import sys
from pathlib import Path
import numpy as np
from osgeo import gdal


def read(file, cell):
    dataset = gdal.Open(str(file))
    if dataset is None:
        raise RuntimeError(f"Не прочитан {file}")
    if (dataset.GetSpatialRef().GetAuthorityCode(None) != "32630"
            or dataset.GetGeoTransform() != (461220, cell, 0, 4106620, 0, -cell)
            or (dataset.RasterXSize * cell, dataset.RasterYSize * cell) != (6540, 6700)):
        raise ValueError(f"Ожидалась стандартная вырезка Велеты, проверьте {file}")
    return dataset.ReadAsArray()


def details(array):
    """Локальный контраст — разность с окрестностью 5 × 5."""
    return array - np.lib.stride_tricks.sliding_window_view(
        np.pad(array.astype(float), 2, mode="edge"), (5, 5)
    ).mean(axis=(-1, -2))


def compare(left, right, region, limit, label):
    row, col = np.where(region)
    x = details(left)[row, col]
    second = details(right)
    scores = []
    for dy in range(-limit, limit + 1):
        for dx in range(-limit, limit + 1):
            y = second[row + dy, col + dx]
            r = float(np.corrcoef(x, y)[0, 1])
            scores.append((r, dx, dy))
    r, dx, dy = max(scores)
    print(f"{label}   dx={dx}, dy={dy}, r={r:.4f}")


def main(input_dir):
    gdal.UseExceptions()
    scenes = sorted((p for p in input_dir.iterdir() if (p / 'scene.json').exists()), key=lambda p:p.name[10:18])
    if len(scenes) < 2:
        raise ValueError("Нужно хотя бы две вырезки")
    green = [read(p / 'B03.tif', 10) for p in scenes]
    swir = [read(p / 'B11.tif', 20) for p in scenes]
    stable = np.logical_and.reduce([np.isin(read(p / 'SCL.tif', 20), [4, 5]) for p in scenes])
    # Для каждой ячейки в окне 5 × 5 во все даты SCL показывает растительность или грунт.
    region = np.lib.stride_tricks.sliding_window_view(np.pad(stable, 2), (5, 5)).all(axis=(-1, -2))
    region[:2,:]=region[-2:,:]=False
    region[:,:2]=region[:,-2:]=False
    if region.sum() < 100:
        raise ValueError("Недостаточно общих участков со стабильным классом")
    fine_region = region.repeat(2, 0).repeat(2, 1)
    print(f"Участки для проверки, ячеек по 20 м: {region.sum()}")
    height, width = region.shape
    for i, scene in enumerate(scenes):
        date = scene.name[10:18]
        mean_green = green[i].reshape(height, 2, width, 2).mean(axis=(1, 3))
        compare(mean_green, swir[i], region, 2, f'{date}   B03 / B11, 20 м')
        for j in range(i + 1, len(scenes)):
            pair = f"{date} / {scenes[j].name[10:18]}"
            compare(green[i], green[j], fine_region, 3, f'{pair}   B03, 10 м')
            compare(swir[i], swir[j], region, 2, f'{pair}   B11, 20 м')
    print('Сдвиг в ячейках с наибольшей корреляцией локального контраста. '
          'Не определяет субпиксельное смещение и локальные искажения.')


if __name__ == "__main__":
    path = Path(sys.argv[1]) if len(sys.argv) > 1 and Path(sys.argv[1]).is_dir() else Path(__file__).resolve().parent / 'input'
    main(path)
