"""KiCad symbols and footprints for custom boards, and how to find and read them.

Three places, tried in order:
1. `parts/`: copies of the parts blocks use, in the repository (scripts/fetch_kicad_parts.py).
2. A cache on this computer, of parts fetched before.
3. KiCad's libraries on GitLab at LIBRARY_TAG, fetched the first time a board uses a part.

`index/` lists every symbol and footprint at that tag (scripts/build_kicad_index.py), so a
part can be searched and checked without fetching anything.
"""

import gzip
import json
import os
import re
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from functools import cache
from pathlib import Path

from app.custom_board.kicad import LIBRARY_TAG
from app.custom_board.kicad.sexpr import Expr, Sym, child, children, dump, head, parse

PARTS = Path(__file__).with_name("parts")
# Footprints Ardiground makes itself, for parts KiCad's library doesn't have (a development
# board's socket). The export ships them with the project, in a project library.
OWN = Path(__file__).with_name("own")
OWN_LIBRARY = "Ardiground"
INDEX = Path(__file__).with_name("index")
RAW = "https://gitlab.com/kicad/libraries/{repo}/-/raw/{tag}/{path}"

# Connectors offered in the builder's quick list.
LOOSE_SYMBOLS = frozenset(
    [f"Connector:Screw_Terminal_01x0{n}" for n in range(2, 5)]
    + [f"Connector_Generic:Conn_01x0{n}" for n in range(2, 7)]
)
LOOSE_FOOTPRINTS = frozenset(
    [
        f"TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-{n}_1x0{n}_P5.00mm_Horizontal"
        for n in range(2, 5)
    ]
    + [f"TerminalBlock:TerminalBlock_bornier-{n}_P5.08mm" for n in range(2, 5)]
    + [f"Connector_PinHeader_2.54mm:PinHeader_1x0{n}_P2.54mm_Vertical" for n in range(2, 7)]
)
# Hole diameter in mm to the library's mounting hole for that screw size.
MOUNTING_HOLES = {
    2.2: "MountingHole:MountingHole_2.2mm_M2",
    2.7: "MountingHole:MountingHole_2.7mm_M2.5",
    3.2: "MountingHole:MountingHole_3.2mm_M3",
    4.3: "MountingHole:MountingHole_4.3mm_M4",
}
# PWR_FLAG for the KiCad schematic; R_US draws resistors US-style in the schematic view.
EXTRA_SYMBOLS = frozenset(["power:PWR_FLAG", "Device:R_US"])


class PartUnavailable(LookupError):
    """A symbol or footprint that isn't in KiCad's library, or couldn't be fetched."""


def cache_dir() -> Path:
    configured = os.environ.get("ARDIGROUND_KICAD_CACHE")
    return (
        Path(configured) if configured else Path(tempfile.gettempdir()) / "ardiground-kicad-parts"
    )


def _split(lib_id: str) -> tuple[str, str]:
    library, name = lib_id.split(":", 1)
    if not re.fullmatch(r"[A-Za-z0-9_.+-]{1,80}", library) or "/" in name or "\\" in name:
        raise PartUnavailable(f"{lib_id} isn't a KiCad library id.")
    return library, name


def symbol_path(lib_id: str) -> Path:
    library, name = _split(lib_id)
    return PARTS / "symbols" / library / f"{name}.kicad_sym"


def footprint_path(lib_id: str) -> Path:
    library, name = _split(lib_id)
    if library == OWN_LIBRARY:
        return OWN / f"{library}.pretty" / f"{name}.kicad_mod"
    return PARTS / "footprints" / f"{library}.pretty" / f"{name}.kicad_mod"


def _cached(path: Path) -> Path:
    return cache_dir() / LIBRARY_TAG / path.relative_to(PARTS)


def _fetch(repo: str, path: str) -> bytes:
    url = RAW.format(repo=repo, tag=LIBRARY_TAG, path=urllib.parse.quote(path))
    try:
        with urllib.request.urlopen(url, timeout=60) as response:  # noqa: S310  # fixed https host
            data: bytes = response.read()
    except (urllib.error.URLError, TimeoutError) as exc:
        raise PartUnavailable(f"KiCad's library couldn't be reached for {path}.") from exc
    return data


def flatten(name: str, symbols: dict[str, list[Expr]]) -> list[Expr]:
    """The symbol with any parent's drawing and pins merged in, under its own name, as KiCad
    does when it embeds a symbol in a schematic."""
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


def _symbol_text(lib_id: str) -> str:
    path = symbol_path(lib_id)
    if path.is_file():
        return path.read_text(encoding="utf-8")
    cached = _cached(path)
    if cached.is_file():
        return cached.read_text(encoding="utf-8")
    if lib_id not in symbol_index():
        raise PartUnavailable(f"{lib_id} isn't in KiCad's symbol library.")
    library, name = _split(lib_id)
    tree = parse(_fetch("kicad-symbols", f"{library}.kicad_sym").decode("utf-8"))
    found = {str(s[1]): s for s in children(tree, "symbol")}
    if name not in found:
        raise PartUnavailable(f"{lib_id} isn't in KiCad's symbol library.")
    text = dump(flatten(name, found)) + "\n"
    cached.parent.mkdir(parents=True, exist_ok=True)
    cached.write_text(text, encoding="utf-8", newline="\n")
    return text


def _footprint_text(lib_id: str) -> str:
    path = footprint_path(lib_id)
    if path.is_file():
        return path.read_text(encoding="utf-8")
    if lib_id.startswith(f"{OWN_LIBRARY}:"):
        raise PartUnavailable(f"{lib_id} isn't one of Ardiground's footprints.")
    cached = _cached(path)
    if cached.is_file():
        return cached.read_text(encoding="utf-8")
    if lib_id not in footprint_index():
        raise PartUnavailable(f"{lib_id} isn't in KiCad's footprint library.")
    library, name = _split(lib_id)
    data = _fetch("kicad-footprints", f"{library}.pretty/{name}.kicad_mod")
    cached.parent.mkdir(parents=True, exist_ok=True)
    cached.write_bytes(data)
    return data.decode("utf-8")


@cache
def symbol(lib_id: str) -> list[Expr]:
    """The symbol, already flattened, named by its bare name as in the library."""
    return parse(_symbol_text(lib_id))


@cache
def footprint(lib_id: str) -> list[Expr]:
    return parse(_footprint_text(lib_id))


def has_symbol(lib_id: str) -> bool:
    """Whether the symbol exists, without fetching it."""
    try:
        return symbol_path(lib_id).is_file() or lib_id in symbol_index()
    except PartUnavailable:
        return False


def has_footprint(lib_id: str) -> bool:
    try:
        return footprint_path(lib_id).is_file() or lib_id in footprint_index()
    except PartUnavailable:
        return False


def manifest() -> dict[str, object]:
    loaded: dict[str, object] = json.loads((PARTS / "manifest.json").read_text("utf-8"))
    return loaded


# ---- The index


@dataclass(frozen=True)
class SymbolEntry:
    lib_id: str
    description: str
    keywords: str
    footprint: str
    footprint_filters: str
    pins: int
    units: int
    reference: str
    datasheet: str


@dataclass(frozen=True)
class FootprintEntry:
    lib_id: str
    description: str
    tags: str
    pads: int
    mounting: str  # "smd" or "tht"


def _rows(name: str) -> list[list[object]]:
    data = json.loads(gzip.decompress((INDEX / f"{name}.json.gz").read_bytes()))
    rows: list[list[object]] = data["rows"]
    return rows


@cache
def symbol_index() -> dict[str, SymbolEntry]:
    return {str(r[0]): SymbolEntry(*r) for r in _rows("symbols")}  # type: ignore[arg-type]


@cache
def footprint_index() -> dict[str, FootprintEntry]:
    return {str(r[0]): FootprintEntry(*r) for r in _rows("footprints")}  # type: ignore[arg-type]


# A component value ("10k", "100nF", "4.7uH", "3.3V"): the library names parts, not values,
# so such words help ranking but aren't required.
_VALUE = re.compile(r"^\d+([.,]\d+)?[pnuµmkKMG]?[a-zA-ZΩ]*$")


def _score(words: list[str], name: str, text: str, skip_values: bool = True) -> int:
    """Higher is better; 0 when a word is missing. Matches in the name count most. Symbol
    search skips component values; footprint search keeps them ("0603", "2.54mm")."""
    score = 0
    for word in words:
        if skip_values and _VALUE.match(word):
            continue
        library, part = name.split(":", 1)
        if word in part:
            score += 10 if part.startswith(word) else 5
        elif word in text or word in library:
            score += 1
        else:
            return 0
    return score


# Everyday words KiCad's descriptions use differently.
SYNONYMS = {
    "electrolytic": "polarized",
    "elco": "polarized",
    "pot": "potentiometer",
    "cap": "capacitor",
}


def search_symbols(query: str, limit: int = 40) -> list[SymbolEntry]:
    words = [SYNONYMS.get(w, w) for w in query.lower().split() if w][:8]
    if not words:
        return []
    scored = []
    for entry in symbol_index().values():
        text = f"{entry.description} {entry.keywords}".lower()
        score = _score(words, entry.lib_id.lower(), text)
        if score:
            scored.append((-score, len(entry.lib_id), entry.lib_id, entry))
    return [s[3] for s in sorted(scored)[:limit]]


def _filter_pattern(filters: str) -> re.Pattern[str] | None:
    """KiCad's footprint filters ("R_*", "SOIC*3.9x4.9mm*P1.27mm*") as one regex on names."""
    parts = [re.escape(f).replace(r"\*", ".*").replace(r"\?", ".") for f in filters.split() if f]
    return re.compile("|".join(f"^(?:{p})$" for p in parts), re.IGNORECASE) if parts else None


def search_footprints(
    query: str, filters: str = "", pads: int | None = None, limit: int = 40
) -> list[FootprintEntry]:
    """Footprints matching the words, the symbol's filters and its pin count, when given."""
    words = [w for w in query.lower().split() if w][:8]
    pattern = _filter_pattern(filters)
    scored = []
    for entry in footprint_index().values():
        name = entry.lib_id.split(":", 1)[1]
        if pattern is not None and not pattern.match(name):
            continue
        if pads is not None and entry.pads != pads:
            continue
        score = (
            _score(
                words,
                entry.lib_id.lower(),
                f"{entry.description} {entry.tags}".lower(),
                skip_values=False,
            )
            if words
            else 1
        )
        if score:
            scored.append((-score, len(entry.lib_id), entry.lib_id, entry))
    return [s[3] for s in sorted(scored)[:limit]]


@dataclass(frozen=True)
class SymbolPin:
    number: str
    name: str
    kind: str  # KiCad's electrical type: input, output, power_in, passive…
    unit: int


def symbol_pin_list(lib_id: str) -> list[SymbolPin]:
    """Every pin once, from body style 1, with the unit it's drawn on (0: every unit)."""
    found: dict[str, SymbolPin] = {}
    base = str(symbol(lib_id)[1])
    for unit in children(symbol(lib_id), "symbol"):
        match = re.fullmatch(re.escape(base) + r"_(\d+)_(\d+)", str(unit[1]))
        if not match or match.group(2) not in ("0", "1"):
            continue
        for pin in children(unit, "pin"):
            number, name = child(pin, "number"), child(pin, "name")
            if number is not None and str(number[1]) not in found:
                found[str(number[1])] = SymbolPin(
                    number=str(number[1]),
                    name=str(name[1]) if name is not None else "",
                    kind=str(pin[1]),
                    unit=int(match.group(1)),
                )
    return sorted(found.values(), key=lambda p: (len(p.number), p.number))
