"""Copies the KiCad symbols and footprints custom boards use into app/custom_board/kicad/parts/.

Run after adding a block or a loose part. Everything comes from KiCad's libraries at
LIBRARY_TAG. Derived symbols ("extends") are flattened, as KiCad does when it embeds a
symbol in a schematic. The libraries are CC BY-SA 4.0 with an exception for designs made
with them; their licence is copied alongside.

Usage: python scripts/fetch_kicad_parts.py
"""

import hashlib
import json
import shutil
import sys
import urllib.parse
import urllib.request
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

from app.custom_board.kicad import LIBRARY_TAG  # noqa: E402
from app.custom_board.kicad.parts import (  # noqa: E402
    EXTRA_SYMBOLS,
    LOOSE_FOOTPRINTS,
    LOOSE_SYMBOLS,
    MOUNTING_HOLES,
    PARTS,
    footprint_path,
    symbol_path,
)
from app.custom_board.kicad.sexpr import Expr, Sym, children, dump, head, parse  # noqa: E402
from app.custom_board.library import library  # noqa: E402

RAW = "https://gitlab.com/kicad/libraries/{repo}/-/raw/{tag}/{path}"


def fetch(repo: str, path: str) -> bytes:
    url = RAW.format(repo=repo, tag=LIBRARY_TAG, path=urllib.parse.quote(path))
    with urllib.request.urlopen(url) as response:  # noqa: S310  # fixed https URL
        data: bytes = response.read()
    return data


def _symbols_by_name(library_text: str) -> dict[str, list[Expr]]:
    tree = parse(library_text)
    return {str(s[1]): s for s in children(tree, "symbol")}


def flatten(name: str, symbols: dict[str, list[Expr]]) -> list[Expr]:
    """The symbol with any parent's drawing and pins merged in, under its own name."""
    own = symbols[name]
    extends = next((e for e in own if head(e) == "extends"), None)
    if extends is None:
        return own
    parent = flatten(str(extends[1]), symbols)
    parent_name = str(parent[1])
    overrides = {str(p[1]): p for p in children(own, "property")}
    flat: list[Expr] = [Sym("symbol"), name]
    for item in parent[2:]:
        if head(item) == "property" and isinstance(item, list):
            flat.append(overrides.pop(str(item[1]), item))
        elif head(item) == "symbol" and isinstance(item, list):
            unit = str(item[1])
            flat.append([Sym("symbol"), name + unit[len(parent_name) :], *item[2:]])
        else:
            flat.append(item)
    flat.extend(overrides.values())
    return flat


def needed() -> tuple[set[str], set[str]]:
    symbols, footprints = set(LOOSE_SYMBOLS | EXTRA_SYMBOLS), set(LOOSE_FOOTPRINTS)
    footprints |= set(MOUNTING_HOLES.values())
    for block in library().values():
        for part in block.parts:
            symbols.add(part.symbol)
            footprints.add(part.footprint)
    return symbols, footprints


def main() -> None:
    symbols, footprints = needed()
    if PARTS.exists():
        shutil.rmtree(PARTS)
    files: dict[str, str] = {}
    by_library: dict[str, set[str]] = {}
    for lib_id in symbols:
        lib, name = lib_id.split(":", 1)
        by_library.setdefault(lib, set()).add(name)
    for lib, names in sorted(by_library.items()):
        text = fetch("kicad-symbols", f"{lib}.kicad_sym").decode("utf-8")
        found = _symbols_by_name(text)
        for name in sorted(names):
            if name not in found:
                raise SystemExit(f"{lib}:{name} isn't in KiCad {LIBRARY_TAG}")
            path = symbol_path(f"{lib}:{name}")
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(dump(flatten(name, found)) + "\n", encoding="utf-8", newline="\n")
            files[str(path.relative_to(PARTS).as_posix())] = ""
    for lib_id in sorted(footprints):
        lib, name = lib_id.split(":", 1)
        data = fetch("kicad-footprints", f"{lib}.pretty/{name}.kicad_mod")
        path = footprint_path(lib_id)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        files[str(path.relative_to(PARTS).as_posix())] = ""
    (PARTS / "LICENSE.md").write_bytes(fetch("kicad-symbols", "LICENSE.md"))
    for name in files:
        files[name] = hashlib.sha256((PARTS / name).read_bytes()).hexdigest()
    manifest = {
        "source": "https://gitlab.com/kicad/libraries",
        "tag": LIBRARY_TAG,
        "licence": "CC BY-SA 4.0 with the KiCad libraries' design exception; see LICENSE.md",
        "files": dict(sorted(files.items())),
    }
    (PARTS / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"wrote {len(files)} parts from KiCad {LIBRARY_TAG} to {PARTS}")  # noqa: T201


if __name__ == "__main__":
    main()
