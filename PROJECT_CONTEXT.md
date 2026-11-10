# Project context

Read this first in a new work session. Keep it current.

**Product:** Ardiground turns a natural-language electronics idea into one consistent project: hardware, code, circuit, simulation and enclosure, all generated from one canonical specification.

**UI redesign (2026-11-09):** the new design system and six-tab workspace are built. See [docs/UI_REDESIGN.md](docs/UI_REDESIGN.md) for what works and what is still an unavailable state.

**Status (2026-11-09):** Phase 1 is complete. The first AI milestone (prompt to saved project) is built and tested against scripted AI responses; it has not yet run against a real model. Code generation, circuits, simulation and enclosures have not started.

**Stack:** Angular 22 (zoneless, signals) in `frontend/angular-app`. Python 3.12, FastAPI, SQLAlchemy 2, Alembic and PostgreSQL in `backend`. Contracts in `shared/project-schemas`.

**Rules that matter most**

- All modules read and write the canonical spec (`backend/app/schemas/project_spec.py`). Never generate code, wiring or CAD independently.
- Never invent hardware values. Every catalogue value needs a source; if a source doesn't state it, leave it blank.
- Never fake a simulation or claim a generated enclosure is manufacturing-ready.
- Provider tokens never reach the browser.
- Runtime AI uses a server-side API key only. Never route app requests through a personal Claude subscription, Claude.ai login or Claude Code.
- A language model recommends hardware; deterministic code decides whether it is compatible (`backend/app/services/hardware/compatibility.py`).
- The wiring is checked against each part's datasheet limits (`backend/app/circuit/services/electrical_rules.py`): signal levels per wire, current drawn from a GPIO pin, analog signals on ADC pins, rails shorted together or to ground, and rail current. A check is `unknown`, never a pass, when the catalogue lacks the value.
- A feature is done when its user journey has run, not when its page exists.

**Development environment:** Docker, Redis, arduino-cli and OpenSCAD were not installed on the original development machine. `backend/scripts/dev_local.py` runs real PostgreSQL through the `pgserver` package instead.

**Before Phase 4:** Wokwi's terms need resolving. See [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md).

- Hardware catalogue: products from licensed sources, searched in PostgreSQL. Only products with verified pins can be wired. See docs/HARDWARE_CATALOGUE.md.
- Realistic 3D models: built by script in Blender. Sources and how to rebuild are in ardiground-assets/README.md.
- Project files: `.ardg` is a versioned ZIP package for export, import and the desktop app. See docs/PROJECT_FILE_FORMAT.md before changing it.
- Backoffice: a separate web app, `frontend/angular-app/projects/backoffice` (`npx ng serve backoffice`, port 4400), deployed as its own Vercel project. It shares the main app's design system, API client and translations. It signs in with a username and password (`POST /api/v1/auth/password`, scrypt hashes in `users.password_hash`, locked for 15 minutes after five wrong passwords), and only admins can sign in that way; the server also checks admin on every `/api/v1/admin` route. Accounts are created with `backend/scripts/admin.sh create`. Admins see usage, list every account and project, grant or remove admin access, disable accounts and end sessions; each change goes in `admin_actions`. `BACKOFFICE_BASE_URL` makes the API trust the backoffice's writes.
- Accounts: Individual or Enterprise. Everyone chooses once at /welcome on their first sign-in, including accounts from before migration 0011. Enterprise means belonging to one organization (owner, admin or member), joined by creating it or with an invite link (/join/:token, valid 7 days). Plans (`plans` table) set limits only, with no prices: members per organization and AI tokens per person per day. Starting plans: Individual, Team, Business and Enterprise Custom, whose limits an admin sets per organization in the backoffice. Admins edit and add plans on the backoffice's Plans tab. Projects are still personal; shared organization projects are the next step. Rules are in `backend/app/services/organizations.py`.
- Compiling: `compiler/` is a separate service (FastAPI plus arduino-cli with the AVR core, in a Docker image) deployed as its own Vercel project with no secrets. The API sends builds there when `COMPILER_URL` and `COMPILER_TOKEN` are set; otherwise it compiles locally with `ARDUINO_CLI_PATH`. See compiler/README.md. The desktop app compiles with its own bundled arduino-cli instead (desktop/README.md, "Compiling").
- Desktop app: `desktop/` is an Electron window onto an Ardiground server, which opens and saves `.ardg` files natively. It has no project logic of its own. See desktop/README.md.
