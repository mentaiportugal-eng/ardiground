# Architecture

A modular monolith. Expensive work (AI, compilation, CAD) will move to Celery workers behind service interfaces when those phases arrive; no microservices until measurements justify them.

```
browser ── Angular 22 ──> /api/v1 ── FastAPI ── services ── SQLAlchemy ── PostgreSQL
                                        │
                                        └── GitHub OAuth (server side only)
```

In development the Angular dev server proxies `/api` to port 8000, and in Compose nginx does the same. The browser only ever sees one origin, so session cookies stay first-party and no CORS is needed.

## Repository layout

```
backend/app/
  core/       settings, database, security primitives, errors, middleware
  api/v1/     routers: auth, projects, hardware
  models/     SQLAlchemy models
  schemas/    project_spec.py (canonical spec), api.py (request and response contracts)
  services/   auth, projects, github/, hardware/
backend/migrations/    Alembic
backend/scripts/       dev_local.py, fake_github.py, export_contracts.py
backend/tests/         pytest on real PostgreSQL
frontend/angular-app/  src/app/{core,shell,shared,pages}, e2e/
shared/project-schemas/  exported OpenAPI and canonical JSON Schema
```

The spec suggested a top-level `workers/`. It will be added with the first real worker in Phase 2; an empty placeholder has no value.

## Canonical project specification

`ProjectSpec` in `backend/app/schemas/project_spec.py` is stored as JSONB on `projects.spec`. Version 1 holds requirements, board, extra boards, components, connections, firmware, documentation, circuit layout, enclosure and, for a board designed for the project, `custom_board` (see [CUSTOM_BOARDS.md](CUSTOM_BOARDS.md)).

- Unknown fields are rejected (`extra="forbid"`).
- Cross-field rules are enforced: unique instance IDs, connections must reference existing instances, firmware paths cannot traverse directories.
- Every hardware slug must exist in the catalogue when saved, and a board must have category `board`.
- A new optional section with a default stays in version 1, since every stored document is still valid; circuit layout, enclosure, extra boards and `custom_board` were added that way. A change that would make stored documents invalid or mean something else needs a new version: add it, register a function in `MIGRATIONS`, and stored documents are upgraded on read by `upgrade_spec`.

**Contract flow:** Pydantic models → `scripts/export_contracts.py` → `shared/project-schemas/openapi.json` → `npm run gen:api` → `frontend/.../core/schema.d.ts`. A test fails when the exports are stale.

## Data model (Phase 1)

| Table | Purpose |
|---|---|
| `users` | Account, independent of any provider |
| `external_accounts` | Provider identity (keyed on GitHub's numeric ID) and encrypted token |
| `user_sessions` | Server-side sessions; stores only a SHA-256 of the cookie |
| `projects` | Metadata, spec JSONB, `revision`, denormalised `board_id` and `component_count` |
| `project_versions` | Immutable snapshot per revision |
| `components` | Catalogue entries, including boards; verification and simulator status |
| `component_sources` | Documents a component's data came from |
| `component_specifications` | One value per row, each linked to its source |
| `component_pins` | Pin definitions with electrical kind, each linked to a source |
| `ai_project_drafts` | In-progress AI creation: prompt, analysis, proposal, selection |
| `ai_usage_events` | Tokens per model call, for quotas |

## AI project creation

`backend/app/ai/` holds the provider boundary (`providers/`), structured outputs (`schemas/`) and the flow's services (`services/`). Only `providers/` imports vendor SDKs. Validation lives outside it, in `services/hardware/compatibility.py`, and uses no model. See [AI_PROJECT_CREATOR.md](AI_PROJECT_CREATOR.md).

## Languages

The interface runs in English, Brazilian Portuguese or European Portuguese, switched at runtime from the sign-in page or Settings. A choice someone makes is stored in the browser; until then nothing is stored, and a Portuguese browser starts in the matching variant (Portugal, Angola and Mozambique get European Portuguese).

- English text is the key. Templates mark text with the `t` pipe (`{{ 'Sign out' | t }}`); code uses `I18n.t()`. Text with no translation stays in English.
- A key with placeholders, such as `'{name} could not be built.'`, also translates sentences that have values in them.
- Dates use the `localDate` pipe.
- Translations live in `frontend/angular-app/scripts/i18n_pt_br.py`, and `i18n_pt_pt.py` holds only the European Portuguese entries that differ from it. After adding interface text, run `python scripts/i18n_check.py` from `frontend/angular-app`: it regenerates `src/app/core/i18n-pt-br.ts` and `i18n-pt-pt.ts` and fails if any marked text has no translation.
- Not translated: anything the server sends, such as validation messages, catalogue specifications and AI replies, and names, models and part data.

## Key flows

**Sign-in:** `/auth/github/login` creates `state` and a PKCE verifier, stores them in a signed HttpOnly cookie and redirects to GitHub. The callback checks `state`, exchanges the code server-side, reads the profile, stores the token encrypted, creates a session and sets the cookie.

**Saving:** the workspace debounces edits for 700 ms and sends the full editable state with `expected_revision`. The server locks the row, compares revisions, validates the spec against the catalogue, increments the revision and writes a snapshot. A stale revision returns 409, and the UI offers a reload rather than overwriting newer work. Identical saves don't create revisions.

**Authorization:** private projects return 404 to non-owners, so their existence isn't revealed. Public projects are readable by signed-in users but only the owner can change them.
