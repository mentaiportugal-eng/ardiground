"""Builds the search index of KiCad's symbol and footprint libraries for the board builder.

Streams the libraries at LIBRARY_TAG straight from GitLab and keeps only what search needs,
so nothing but the index is written to disk:

  app/custom_board/kicad/index/symbols.json.gz     every symbol: id, description, keywords,
                                                   default footprint, footprint filters,
                                                   pins, units, reference prefix, datasheet
  app/custom_board/kicad/index/footprints.json.gz  every footprint: id, description, tags,
                                                   pad count, mounting (smd or through-hole)

Parts' own files are fetched and cached when a board first uses them (kicad/parts.py).
Usage: python scripts/build_kicad_index.py
"""

import gzip
import json
import re
import sys
import tarfile
import urllib.request
from pathlib import Path
from typing import Any

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

from app.custom_board.kicad import LIBRARY_TAG  # noqa: E402
from app.custom_board.kicad.sexpr import Expr, child, children, head, parse  # noqa: E402

ARCHIVE = "https://gitlab.com/kicad/libraries/{repo}/-/archive/{tag}/{repo}-{tag}.tar.gz"
OUT = BACKEND / "app" / "custom_board" / "kicad" / "index"
# Symbols that draw nets rather than parts.
SKIP_LIBRARIES = {"power"}


def stream(repo: str) -> tarfile.TarFile:
    url = ARCHIVE.format(repo=repo, tag=LIBRARY_TAG)
    response = urllib.request.urlopen(url)  # noqa: S310  # fixed https URL
    return tarfile.open(fileobj=response, mode="r|gz")


def _properties(symbol: list[Expr]) -> dict[str, str]:
    return {str(p[1]): str(p[2]) for p in children(symbol, "property")}


def _pins(symbol: list[Expr]) -> tuple[int, int]:
    """Pin count of body style 1, and the number of units."""
    numbers: set[str] = set()
    units: set[int] = set()
    name = str(symbol[1])
    for unit in children(symbol, "symbol"):
        match = re.fullmatch(re.escape(name) + r"_(\d+)_(\d+)", str(unit[1]))
        if not match or match.group(2) not in ("0", "1"):
            continue
        if match.group(1) != "0":
            units.add(int(match.group(1)))
        for pin in children(unit, "pin"):
            number = child(pin, "number")
            if number is not None:
                numbers.add(str(number[1]))
    return len(numbers), max(len(units), 1)


def symbols() -> list[list[Any]]:
    rows: list[list[Any]] = []
    with stream("kicad-symbols") as archive:
        for member in archive:
            if not member.isfile() or not member.name.endswith(".kicad_sym"):
                continue
            library = Path(member.name).stem
            if library in SKIP_LIBRARIES:
                continue
            handle = archive.extractfile(member)
            if handle is None:
                continue
            tree = parse(handle.read().decode("utf-8"))
            by_name = {str(s[1]): s for s in children(tree, "symbol")}
            for name, symbol in by_name.items():
                if any(head(e) == "power" for e in symbol):
                    continue
                props = _properties(symbol)
                base = symbol
                extends = child(symbol, "extends")
                seen = {name}
                while (
                    extends is not None
                    and str(extends[1]) in by_name
                    and str(extends[1]) not in seen
                ):
                    seen.add(str(extends[1]))
                    base = by_name[str(extends[1])]
                    props = {**_properties(base), **props}
                    extends = child(base, "extends")
                pins, units = _pins(base)
                if not pins:
                    continue
                rows.append(
                    [
                        f"{library}:{name}",
                        props.get("Description", props.get("ki_description", "")),
                        props.get("ki_keywords", ""),
                        props.get("Footprint", ""),
                        props.get("ki_fp_filters", ""),
                        pins,
                        units,
                        props.get("Reference", "U"),
                        props.get("Datasheet", "") if props.get("Datasheet", "~") != "~" else "",
                    ]
                )
            print(f"{library}: {len(by_name)} symbols", flush=True)  # noqa: T201
    return sorted(rows)


_DESCR = re.compile(r'\(descr "((?:[^"\\]|\\.)*)"\)')
_TAGS = re.compile(r'\(tags "((?:[^"\\]|\\.)*)"\)')
_PAD = re.compile(r'\(pad "([^"]*)" (\w+)')


def footprints() -> list[list[Any]]:
    rows: list[list[Any]] = []
    with stream("kicad-footprints") as archive:
        for member in archive:
            path = Path(member.name)
            if (
                not member.isfile()
                or path.suffix != ".kicad_mod"
                or path.parent.suffix != ".pretty"
            ):
                continue
            handle = archive.extractfile(member)
            if handle is None:
                continue
            text = handle.read().decode("utf-8", errors="replace")
            descr, tags = _DESCR.search(text), _TAGS.search(text)
            pads = {n for n, kind in _PAD.findall(text) if n and kind != "np_thru_hole"}
            through = any(kind == "thru_hole" for _, kind in _PAD.findall(text))
            rows.append(
                [
                    f"{path.parent.stem}:{path.stem}",
                    descr.group(1) if descr else "",
                    tags.group(1) if tags else "",
                    len(pads),
                    "tht" if through else "smd",
                ]
            )
    print(f"{len(rows)} footprints", flush=True)  # noqa: T201
    return sorted(rows)


def write(name: str, rows: list[list[Any]]) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    data = json.dumps({"tag": LIBRARY_TAG, "rows": rows}, separators=(",", ":"), ensure_ascii=False)
    (OUT / f"{name}.json.gz").write_bytes(gzip.compress(data.encode("utf-8"), mtime=0))
    print(
        f"wrote {name}: {len(rows)} entries, {(OUT / f'{name}.json.gz').stat().st_size // 1024} KB"
    )  # noqa: T201


if __name__ == "__main__":
    write("symbols", symbols())
    write("footprints", footprints())
