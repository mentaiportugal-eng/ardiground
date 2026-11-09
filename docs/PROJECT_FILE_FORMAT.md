# The `.ardg` project file

Written for developers building tools that read or write Ardiground projects, including the desktop app (`desktop/`).

A `.ardg` file holds one complete project: hardware, wiring, code, circuit layout, enclosure and notes. The web app saves one from **Export** in a project, and opens one from **Open project file** on My Projects. The reference reader and writer are in `backend/app/project/project_file.py`, and `backend/tests/test_project_file.py` shows what must be accepted and refused.

## Identification

| | |
| --- | --- |
| Extension | `.ardg` |
| Media type | `application/vnd.ardiground.project+zip` |
| Container | ZIP |
| Current format version | 1 |

The first entry is `mimetype`, stored uncompressed and with no extra field, containing exactly the media type in ASCII. A reader can identify the file from its first bytes without unpacking it, the same way ODF and EPUB files work. Operating systems should associate the extension and media type with Ardiground.

## Layout

```
mimetype                  application/vnd.ardiground.project+zip
ardiground.json           the manifest
project/spec.json         the canonical project specification
hardware/<slug>.json      one catalogue record per board or part the project uses
```

Entries are UTF-8 JSON. Writers should compress everything except `mimetype`.

### `ardiground.json`

```json
{
  "format": "ardiground-project",
  "format_version": 1,
  "created_at": "2026-11-09T19:50:12+00:00",
  "generator": { "name": "Ardiground", "version": "0.1.0" },
  "project": { "name": "Quiet doorbell", "description": "…", "source_revision": 4 },
  "spec": { "path": "project/spec.json", "schema_version": 1, "sha256": "…" },
  "hardware": [
    { "slug": "arduino-uno-r3", "name": "Arduino UNO R3", "model": "A000066", "path": "hardware/arduino-uno-r3.json", "sha256": "…" }
  ],
  "notes": "Hardware snapshots copy catalogue records, each under the licence its sources state."
}
```

`shared/project-schemas/ardiground-file.v1.schema.json` is the JSON Schema for the manifest.

### `project/spec.json`

This is the project. It follows the canonical specification, `shared/project-schemas/project-spec.v1.schema.json`, the same document the server stores. Its own `schema_version` says which revision of the specification it uses, separately from the file's `format_version`.

### `hardware/<slug>.json`

These are copies of the catalogue records the project uses: name, maker, pins with their functions, specifications with sources, footprint and dimensions. They let a reader that has no catalogue, such as a desktop app working offline, show and wire the parts. They are a convenience, not part of the project:

- The specification refers to hardware only by slug.
- When the web app opens a file, its own catalogue is authoritative and the snapshots are ignored. A file whose hardware is missing from that catalogue is refused, never filled in with guesses.

Catalogue data comes from sources with their own licences, for example CC BY-SA for Arduino's documentation. Each record lists its sources.

## Reading rules

A reader must:

1. Check that `mimetype` is present and matches, and that `format` is `ardiground-project`.
2. Refuse a `format_version` higher than it supports, saying a newer Ardiground made the file. Versions are whole numbers; a reader handles every version up to its own.
3. Check each entry's `sha256` where the manifest gives one, and refuse the file on a mismatch.
4. Validate `project/spec.json` against the specification, upgrading older `schema_version`s with the same migrations the server uses (`upgrade_spec`).
5. Read only the entries it needs, by name. Never extract the archive to disk, so paths inside it can't escape.
6. Limit sizes: the reference reader refuses files over 10 MB, more than 2,000 entries, entries over 20 MB unpacked, 60 MB unpacked in total, or a compression ratio above 200.
7. Ignore entries it doesn't recognise, so later versions can add optional content without breaking older readers.

Opening a file always creates a new project. It never overwrites an existing one.

## Writing rules

- Write `mimetype` first, uncompressed.
- Write the specification exactly as the canonical model serialises it, and give its `sha256` in the manifest.
- Include a snapshot for the board and every part the specification references.
- Raise `format_version` only for changes an older reader would get wrong. New optional entries or manifest fields don't need it.

## Not in the file

- Revision history, sharing settings and ownership. A file is a copy of one moment of the project, and opening it gives a private project with revision 1.
- Compiled firmware and simulation results, which are rebuilt from the code.
- 3D model files (GLB). The catalogue record's `model_url` points to them instead.
