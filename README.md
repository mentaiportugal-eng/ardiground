# Ardiground

A place to test electronics before building them: describe or draw a circuit or an industrial board, run its code in a simulator, and see what would damage real hardware, so a mistake costs a click and not a board. Individuals and companies work in private by default; a company can switch off public sharing and AI help and keep an activity log.

**Current state:** GitHub sign-in, a sourced hardware catalogue and AI-first project creation work end to end. Code generation, circuit design, simulation and enclosures are not built yet. See [TODO.md](TODO.md).

## Run locally (no Docker needed)

Requires Python 3.12+ and Node 22+.

```sh
# Terminal 1: API on :8000, with embedded PostgreSQL, migrations and seed data
cd backend
python -m venv .venv
.venv/Scripts/pip install -e ".[dev]"     # macOS/Linux: .venv/bin/pip
.venv/Scripts/python scripts/dev_local.py

# Terminal 2: web app on :4200
cd frontend/angular-app
npm ci
npm start
```

Open <http://localhost:4200>. Data persists in `backend/.devdata/`.

Without GitHub credentials, sign-in goes through a clearly labelled **simulated GitHub** on port 8100, so the whole OAuth code path still runs. To use real GitHub:

1. Create an OAuth App at <https://github.com/settings/developers>.
2. Set **Homepage URL** to `http://localhost:4200` and **Authorization callback URL** to `http://localhost:4200/auth/github/callback`.
3. Copy `backend/.env.example` to `backend/.env` and set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.
4. Restart `dev_local.py`.

The app requests only the `read:user` scope.

### Turn on the AI Project Creator

Runtime AI needs an API key from <https://console.anthropic.com>, which is billed separately from any Claude subscription. Add it to `backend/.env` and restart `dev_local.py`:

```sh
ANTHROPIC_API_KEY=sk-ant-...
```

Without a key, the page says AI isn't configured. Model, effort and spending limits are listed in [docs/AI_PROJECT_CREATOR.md](docs/AI_PROJECT_CREATOR.md).

## Run with Docker Compose

Copy `.env.example` to `.env`, fill it in, then run `docker compose up --build` and open <http://localhost:8080>. The GitHub OAuth callback for this setup is `http://localhost:8080/auth/github/callback`.

> The Compose and Docker files have not been run yet: Docker was not available on the machine where they were written.

## Tests

```sh
# backend/
.venv/Scripts/ruff format --check . && .venv/Scripts/ruff check . && .venv/Scripts/mypy
.venv/Scripts/python -m pytest                # real PostgreSQL, real migrations

# frontend/angular-app/
npx ng build
npx ng test --watch=false
npx playwright test                           # full journey; starts its own servers
```

After changing API or spec models, run `python scripts/export_contracts.py` in `backend/`, then `npm run gen:api` in the frontend. A backend test fails if the exported contracts are stale.

## Documentation

| | |
|---|---|
| [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) | Start here: where things stand |
| [TODO.md](TODO.md) | Known gaps and next tasks |
| [docs/PRD.md](docs/PRD.md) | Product scope |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System design, data model, canonical spec |
| [docs/IMPLEMENTATION_ROADMAP.md](docs/IMPLEMENTATION_ROADMAP.md) | Phases and acceptance status |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Decisions and trade-offs |
| [docs/AI_PROJECT_CREATOR.md](docs/AI_PROJECT_CREATOR.md) | How AI project creation works, and its settings |
| [docs/CIRCUIT_FIRMWARE_PIPELINE.md](docs/CIRCUIT_FIRMWARE_PIPELINE.md) | How circuits and firmware are generated, checked, compiled and simulated |
| [docs/CUSTOM_BOARDS.md](docs/CUSTOM_BOARDS.md) | Plan for custom PCBs: bare microcontrollers, building blocks, KiCad export |
| [docs/3D_MODEL_EDITOR.md](docs/3D_MODEL_EDITOR.md) | How the parametric 3D editor stores, builds and checks models |
| [docs/HARDWARE_CATALOGUE.md](docs/HARDWARE_CATALOGUE.md) | Hardware data model, licensed sources, imports, search and compatibility |
| [docs/UI_REDESIGN.md](docs/UI_REDESIGN.md) | Design system, workspace structure, what each feature depends on |
| [docs/PROJECT_FILE_FORMAT.md](docs/PROJECT_FILE_FORMAT.md) | The `.ardg` project file, for tools and the desktop app |
| [docs/DEPLOY_VERCEL.md](docs/DEPLOY_VERCEL.md) | Deploying the frontend and API as two Vercel projects |
| [desktop/README.md](desktop/README.md) | The Windows desktop app: running, building the installer, how files reach the workspace |
| [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) | GitHub, Wokwi, Arduino CLI, OpenSCAD findings |
| [docs/SECURITY.md](docs/SECURITY.md) | Threat notes and controls |
