# Security notes

## Implemented in Phase 1

| Risk | Control |
|---|---|
| OAuth CSRF or code injection | Random `state` and PKCE in a signed, HttpOnly, 10-minute cookie; constant-time comparison |
| Provider token theft | Fernet-encrypted at rest, never returned by the API, never in browser storage |
| Session theft | HttpOnly, SameSite=Lax, Secure over HTTPS; only a SHA-256 of the token is stored; revoked server-side on sign-out |
| Cross-site writes | SameSite cookies, plus rejection of unsafe requests with a foreign `Origin` |
| Unauthorized access | Owner checks in the service layer; private projects return 404 to others |
| Lost updates | Row lock and revision check |
| Malformed or hostile specs | Strict Pydantic validation, unknown fields rejected, path traversal rejected, size caps, catalogue references checked |
| SQL injection | Parameterised queries; `LIKE` wildcards escaped |
| Abuse | Per-client rate limit, stricter on auth routes (in-process for now) |
| AI credentials | API keys are server-side settings, never returned by the API or written to logs; SDK request logging is suppressed |
| AI cost abuse | Per-user and global rolling token limits checked before each model call; prompt length capped |
| Prompt injection | User text is delimited and declared as data; model output must match a schema and catalogue slugs; deterministic validation decides compatibility; the model has no tools |
| Unsafe configuration | Secrets have no defaults; production requires HTTPS and real GitHub endpoints |
| Information leakage | Uniform error envelope, generic 500s, API docs disabled in production |

## Required before later phases

- **Future AI work.** Model output and retrieved datasheets are untrusted data. Validate before persisting, never treat retrieved text as instructions, and keep tool permissions narrow.
- **Compilation and CAD.** Run in containers with CPU, memory, filesystem, time and network limits, never on the API host. Arduino builds can execute arbitrary code at compile time, through library build scripts and tool hooks.
- **Uploads and ZIP import.** Enforce type and size limits and guard against path traversal and decompression bombs.

## Before production

- Set `ENVIRONMENT=production` behind HTTPS.
- Store secrets in a secret manager. Rotating `TOKEN_ENCRYPTION_KEY` makes stored tokens unreadable, so users would need to sign in again.
- Move rate limiting to shared storage. When behind a proxy, derive the client address from a trusted forwarded header, otherwise every user shares one limit.
- Add a content security policy at the web tier, audit logging, backups and a tested restore procedure.
