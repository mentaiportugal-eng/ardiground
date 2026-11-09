# Deploying to Vercel

Written for whoever sets up and maintains the Vercel deployment.

Ardiground runs as two Vercel projects built from this repository:

| Project | Root Directory | What it is |
| --- | --- | --- |
| `ardiground-fe` | `frontend/angular-app` | The Angular workspace, served as static files |
| `ardiground-be` | `backend` | The FastAPI API, as one Python function (`app/main.py`) |

The browser only ever talks to `ardiground-fe`. Its `vercel.json` forwards `/api/*` to `https://ardiground-api.vercel.app`, so the API is on the same origin as the page. That keeps the session cookie first-party, and the GitHub sign-in callback works through the frontend's address.

## One-time setup

1. **Root Directory.** In each project, go to Settings → Build and Deployment → Root Directory, and set the path from the table above.
2. **Backend address.** Check `ardiground-be`'s production domain under Settings → Domains. If it isn't `ardiground-api.vercel.app`, change the `/api` destination in `frontend/angular-app/vercel.json` to match.
3. **Database.** Add Postgres to `ardiground-be` from the Vercel Marketplace (Neon). Vercel then sets `DATABASE_URL`. Any PostgreSQL 16+ reachable over TLS also works.
4. **Backend environment variables** (`ardiground-be` → Settings → Environment Variables, Production):

   | Name | Value |
   | --- | --- |
   | `ENVIRONMENT` | `production` |
   | `DATABASE_URL` | Set by the Marketplace database |
   | `SECRET_KEY` | `python -c "import secrets; print(secrets.token_hex(32))"` |
   | `TOKEN_ENCRYPTION_KEY` | `python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"` |
   | `PUBLIC_BASE_URL` | `https://ardiground-jade.vercel.app` (the frontend's address) |
   | `ALLOWED_ORIGINS` | `https://ardiground-jade.vercel.app` |
   | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | From a GitHub OAuth App (next step) |
   | `ANTHROPIC_API_KEY` | A server-side API key. Without it, AI features say they are not configured |

   Keep `TOKEN_ENCRYPTION_KEY` safe. Changing it makes stored GitHub tokens unreadable.
5. **GitHub OAuth App.** In GitHub, go to Settings → Developer settings → OAuth Apps. Set the Homepage URL to the frontend's address, and the callback URL to `https://ardiground-jade.vercel.app/auth/github/callback`.
6. **Create the tables and load the catalogue.** Vercel doesn't run migrations. Run them from a computer, from `backend/`, with the production values of the variables in step 4 set in the shell:

   ```
   python -m alembic upgrade head
   python -m app.services.hardware.seed
   ```

   Run the same two commands after any change that adds a migration, **before** that deploy goes live.
7. Redeploy both projects. To check: `https://ardiground-jade.vercel.app/api/v1/auth/me` should return `401` (reached the API, not signed in), not `404`.

## What doesn't work on Vercel yet

- **Compile.** Vercel functions have no `arduino-cli`, so Compile reports that the toolchain is unavailable. It needs the isolated compile worker in TODO.md.
- **Rate limiting** is per instance and keys on the connecting address. Behind Vercel's proxy, that may be Vercel's address rather than the person's. Move it to Redis before relying on it (TODO.md).
- **Preview deployments** of the frontend still call the production backend, and Deployment Protection blocks forwarding to a protected backend preview. To test backend changes, use a local stack.
- **Long AI steps** run inside one request. `backend/vercel.json` allows 800 seconds (Pro plan), but background jobs would be better (TODO.md).
