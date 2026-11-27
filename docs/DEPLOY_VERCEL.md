# Deploying to Vercel

Written for whoever sets up and maintains the Vercel deployment.

Ardiground runs as five Vercel projects built from this repository:

| Project | Root Directory | What it is |
| --- | --- | --- |
| `ardiground-fe` | `frontend/angular-app` | The web app, served as static files |
| `ardiground-backoffice` | `frontend/angular-app/projects/backoffice` | The backoffice for admins, a separate Angular app in the same workspace |
| `ardiground-be` | `backend` | The FastAPI API, as one Python function (`app/main.py`) |
| `ardiground-compiler` | `compiler` | The compile service: arduino-cli in a Docker image, with no secrets. See [compiler/README.md](../compiler/README.md) |
| `ardiground-docs` | `docs-site` | The documentation site (Docusaurus): the user guide. See [docs-site/README.md](../docs-site/README.md) |

The browser never talks to `ardiground-be` directly. Each web app's `vercel.json` forwards `/api/*` to `https://ardiground-api.vercel.app`, so the API is on the same origin as the page. That keeps the session cookie first-party. Each app has its own session: signing in to one doesn't sign you in to the other. The web app signs in with GitHub; the backoffice signs in with a username and password.

The backoffice's `vercel.json` installs and builds from the workspace two folders up (`npm ci`, then `ng build backoffice`). In `ardiground-backoffice` → Settings → Build and Deployment, keep **Include files outside the Root Directory** on, and leave the framework preset on **Other**.

`ardiground-docs` uses the **Docusaurus** framework preset.

## One-time setup

1. **Root Directory.** In each project, go to Settings → Build and Deployment → Root Directory, and set the path from the table above.
2. **Backend address.** Check `ardiground-be`'s production domain under Settings → Domains. If it isn't `ardiground-api.vercel.app`, change the `/api` destination in both `frontend/angular-app/vercel.json` and `frontend/angular-app/projects/backoffice/vercel.json` to match.
3. **Database.** Add Postgres to `ardiground-be` from the Vercel Marketplace (Neon). Vercel then sets `DATABASE_URL`. Any PostgreSQL 16+ reachable over TLS also works.
4. **Backend environment variables** (`ardiground-be` → Settings → Environment Variables, Production):

   | Name | Value |
   | --- | --- |
   | `ENVIRONMENT` | `production` |
   | `DATABASE_URL` | Set by the Marketplace database |
   | `SECRET_KEY` | `python -c "import secrets; print(secrets.token_hex(32))"` |
   | `TOKEN_ENCRYPTION_KEY` | `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"` |
   | `PUBLIC_BASE_URL` | `https://ardiground-jade.vercel.app` (the frontend's address) |
   | `BACKOFFICE_BASE_URL` | The backoffice's address, for example `https://ardiground-backoffice.vercel.app`. Without it, the API refuses the backoffice's changes (as from an unknown site) |
   | `ALLOWED_ORIGINS` | Optional. Other sites allowed to send writes. The two addresses above are always allowed |
   | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | From a GitHub OAuth App (next step) |
   | `ANTHROPIC_API_KEY` | A server-side API key. Without it, AI features say they are not configured |
   | `AI_PROVIDER`, `GEMINI_API_KEY`, `AI_MODEL` | Optional. `AI_PROVIDER=gemini` with a Gemini API key (Google AI Studio) uses Gemini instead of Claude. `AI_MODEL` defaults to `gemini-4-argon`; `AI_EFFORT` sets its thinking level |
   | `COMPILER_URL`, `COMPILER_TOKEN` | The compile service's address and token (compiler/README.md). Without them, Compile and the Playground say compiling isn't available |

   Keep `TOKEN_ENCRYPTION_KEY` safe. Changing it makes stored GitHub tokens unreadable.
5. **GitHub App.** In GitHub, go to Settings → Developer settings → GitHub Apps → the app. Set the Homepage URL to the web app's address and the callback URL to `https://ardiground-jade.vercel.app/auth/github/callback`.
6. **Create the tables and load the catalogue.** Vercel doesn't run migrations. Run them from a computer, from `backend/`, with the production values of the variables in step 4 set in the shell:

   ```
   bash scripts/migrate.sh
   ```

   It asks for the database URL (use the provider's external URL), then runs `alembic upgrade head` and loads the hardware catalogue. Run it again after any change that adds a migration, **before** that deploy goes live: the new code expects the new columns.
7. **Backoffice accounts.** Create each backoffice account from `backend/`:

   ```
   bash scripts/admin.sh create <username>
   ```

   It asks for the database URL and a password (at least 12 characters, typed twice, never shown). Only a salted scrypt hash is stored. Then sign in to the backoffice with that username and password. Five wrong passwords in a row lock the account for 15 minutes.

   To replace a forgotten password (this also unlocks the account): `bash scripts/admin.sh set-password <username>`. `bash scripts/admin.sh list` lists the admins. Admins can also make existing web-app accounts admins on the Users tab, but those accounts sign in to the backoffice only after they're given a password with `set-password`. Every change is listed under Activity.
8. Redeploy all three projects. To check: `https://ardiground-jade.vercel.app/api/v1/auth/me` should return `401` (reached the API, not signed in), not `404`.

## What doesn't work on Vercel yet

- **Compiling for the Raspberry Pi Pico.** The compile service has the AVR and ESP32 toolchains (Uno, Nano, Mega, ESP32-DevKitC). The Pico says compiling isn't available yet.
- **Simulating ESP32 boards.** ESP32 projects compile, but only ATmega328 boards run in the Playground.
- **Rate limiting** is per instance and keys on the connecting address. Behind Vercel's proxy, that may be Vercel's address rather than the person's. Move it to Redis before relying on it (TODO.md).
- **Preview deployments** of the frontend still call the production backend, and Deployment Protection blocks forwarding to a protected backend preview. To test backend changes, use a local stack.
- **Long AI steps** run inside one request. `backend/vercel.json` allows 800 seconds (Pro plan), but background jobs would be better (TODO.md).
