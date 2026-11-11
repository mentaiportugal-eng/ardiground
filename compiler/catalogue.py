"""A compact, searchable copy of the Arduino Library Manager's index.

The index (library_index.json) is about 60 MB, one entry per release. This keeps what the
library search needs, one entry per library, so a search is a quick scan in memory.
`arduino-cli lib search` isn't used because it re-downloads the whole index first whenever
the copy is more than a minute old.

    python catalogue.py <library_index.json> <catalogue.json>

backend/app/firmware/services/library_catalogue.py has the same code for local development.
"""

import json
import re
import sys
from pathlib import Path
from typing import Any

NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _.+-]{0,79}$")
VERSION = re.compile(r"^\d{1,6}(\.\d{1,6}){0,3}(-[0-9A-Za-z.-]{1,20})?$")
INCLUDE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_./-]{0,99}$")
MAX_VERSIONS = 40
MAX_RESULTS = 30


def version_key(version: str) -> tuple[tuple[int, ...], bool, str]:
    """Orders versions like 1.10.0 above 1.9.0, and a release above its pre-releases."""
    main, _, pre = version.partition("-")
    numbers = tuple(int(part) for part in main.split("."))
    return numbers + (0,) * (4 - len(numbers)), pre == "", pre


def _includes(release: dict[str, Any]) -> list[str]:
    values = release.get("providesIncludes") or []
    return [v for v in values if isinstance(v, str) and INCLUDE.fullmatch(v)][:50]


def build(index: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """One entry per library: its latest release's details, its versions, and their headers."""
    releases: dict[str, list[dict[str, Any]]] = {}
    for release in index.get("libraries") or []:
        name, version = release.get("name"), release.get("version")
        named = isinstance(name, str) and NAME.fullmatch(name)
        if named and isinstance(version, str) and VERSION.fullmatch(version):
            releases.setdefault(str(name), []).append(release)
    catalogue: dict[str, dict[str, Any]] = {}
    for name, found in releases.items():
        found.sort(key=lambda r: version_key(r["version"]), reverse=True)
        # Offer the newest proper release first; a beta only when there's nothing else.
        latest = next((r for r in found if "-" not in r["version"]), found[0])
        catalogue[name] = {
            "version": latest["version"],
            "versions": [r["version"] for r in found[:MAX_VERSIONS]],
            "author": str(latest.get("author") or "")[:200],
            "sentence": str(latest.get("sentence") or "")[:500],
            "website": str(latest.get("website") or "")[:300] or None,
            "category": str(latest.get("category") or "")[:80] or None,
            "architectures": [a for a in latest.get("architectures") or [] if isinstance(a, str)][
                :30
            ],
            "dependencies": [
                d["name"]
                for d in latest.get("dependencies") or []
                if isinstance(d, dict) and isinstance(d.get("name"), str)
            ][:30],
            "includes": {r["version"]: _includes(r) for r in found[:MAX_VERSIONS]},
            "official": "Arduino" in (latest.get("types") or []),
        }
    return catalogue


def _has_phrase(name_words: list[str], words: list[str]) -> bool:
    """Whether the query's words appear in the name as whole words, in order and side by side."""
    size = len(words)
    return any(name_words[i : i + size] == words for i in range(len(name_words) - size + 1))


def search(
    catalogue: dict[str, dict[str, Any]], query: str, provided: set[str]
) -> list[dict[str, Any]]:
    """Libraries matching every word.

    Exact names first, then names with the query as a whole word ("Adafruit NeoPixel" for
    "neopixel"), then names starting with it, containing it, and the rest. Within each, the
    Arduino team's own libraries come first.
    """
    wanted = query.casefold().strip()
    words = wanted.split()
    if len(wanted) < 2:
        return []
    scored: list[tuple[int, int, str, str]] = []
    for name, entry in catalogue.items():
        lowered = name.casefold()
        latest_includes = entry["includes"].get(entry["version"], [])
        haystack = " ".join(
            [lowered, entry["sentence"].casefold(), entry["author"].casefold(), *latest_includes]
        ).casefold()
        if not all(word in haystack for word in words):
            continue
        name_words = re.split(r"[\s_.+-]+", lowered)
        if lowered == wanted:
            rank = 0
        elif _has_phrase(name_words, words):
            rank = 1
        elif lowered.startswith(wanted):
            rank = 2
        elif wanted in lowered:
            rank = 3
        else:
            rank = 4
        scored.append((rank, 0 if entry.get("official") else 1, lowered, name))
    scored.sort()
    results = []
    for *_, name in scored[:MAX_RESULTS]:
        entry = catalogue[name]
        results.append(
            {
                "name": name,
                "version": entry["version"],
                "versions": entry["versions"],
                "author": entry["author"],
                "sentence": entry["sentence"],
                "website": entry["website"],
                "category": entry["category"],
                "architectures": entry["architectures"],
                "includes": entry["includes"].get(entry["version"], []),
                "dependencies": entry["dependencies"],
                "provided": name in provided,
            }
        )
    return results


def includes_of(catalogue: dict[str, dict[str, Any]], name: str, version: str) -> list[str]:
    entry = catalogue.get(name)
    return list(entry["includes"].get(version, [])) if entry else []


def main() -> None:
    source, target = Path(sys.argv[1]), Path(sys.argv[2])
    catalogue = build(json.loads(source.read_text(encoding="utf-8")))
    target.write_text(json.dumps(catalogue, separators=(",", ":")), encoding="utf-8")
    print(f"{len(catalogue)} libraries -> {target} ({target.stat().st_size // 1024} kB)")  # noqa: T201


if __name__ == "__main__":
    main()
