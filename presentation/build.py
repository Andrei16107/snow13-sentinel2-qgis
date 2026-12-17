"""Собирает автономную презентацию без сторонних пакетов."""
import re
import sys
from pathlib import Path

SOURCE = Path(__file__).resolve().parent
INCLUDE = re.compile(r"/\*@@FILE:([\w./-]+)@@\*/|@@FILE:([\w./-]+)@@")


def read_source(name):
    path = (SOURCE / name).resolve()
    if not path.is_relative_to(SOURCE):
        raise ValueError(f"Файл находится вне исходников: {name}")
    return path.read_text(encoding="utf-8")


def expand(text):
    return INCLUDE.sub(lambda match: expand(read_source(match[1] or match[2])), text)


if __name__ == "__main__":
    output = Path(sys.argv[1]) if len(sys.argv) > 1 else SOURCE.parent / "Snow13_Refactored.html"
    output.write_text(expand(read_source("slides.html")), encoding="utf-8")
    print(output)
