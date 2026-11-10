#!/usr/bin/env bash
# Creates or updates the tables in a database, then loads the hardware catalogue.
# Vercel doesn't run migrations, so run this from a computer, once at setup and again
# before deploying any change that adds a migration.
#
#   bash scripts/migrate.sh             asks for the database URL (input is hidden)
#   DATABASE_URL=... bash scripts/migrate.sh
#
# Use the database's *external* URL (on Render: External Database URL).
# Nothing is written to disk, and the URL is never printed.
set -euo pipefail

cd "$(dirname "$0")/.."

if [ -x .venv/Scripts/python.exe ]; then
  PY=.venv/Scripts/python.exe
elif [ -x .venv/bin/python ]; then
  PY=.venv/bin/python
else
  PY=$(command -v python3 || command -v python)
fi

if [ -z "${DATABASE_URL:-}" ]; then
  printf 'Database URL (hidden): '
  read -rs DATABASE_URL
  echo
fi
if [ -z "$DATABASE_URL" ]; then
  echo "No database URL given; nothing done." >&2
  exit 1
fi

# Show only the host and database name, so the right target can be confirmed without
# exposing the password.
target=$(printf '%s' "$DATABASE_URL" | sed -E 's#^[a-z+]+://([^@]*@)?##; s#\?.*$##')
read -rp "Migrate and seed ${target}? [y/N] " answer
case "$answer" in
  y | Y | yes) ;;
  *) echo "Cancelled."; exit 1 ;;
esac

# The settings require these keys, but migrations and the seed never use them, so
# throwaway values are enough. Set here, they also override anything in backend/.env.
export DATABASE_URL
export ENVIRONMENT=development
export SECRET_KEY=$("$PY" -c "import secrets; print(secrets.token_hex(32))")
export TOKEN_ENCRYPTION_KEY=$("$PY" -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())")

echo "Running migrations..."
"$PY" -m alembic upgrade head
echo "Loading the hardware catalogue..."
"$PY" -m app.services.hardware.seed
echo "Done."
