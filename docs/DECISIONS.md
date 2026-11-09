# Decisions

Newest last. Add an entry when a choice would otherwise be puzzling later.

**D1. Boards share the `components` table.** The spec listed separate board and component tables. They have the same shape (specs, sources, pins, verification), so one table with `category = 'board'` avoids duplicating every query and child table. A board-specific table can be added if boards gain truly distinct columns.

**D2. One row per spec value, each with a source.** Provenance is per value rather than per component, because one component's values often come from different documents.

**D3. Sync SQLAlchemy and sync endpoints.** FastAPI runs them in a threadpool. There's no async-only requirement yet, and sync code is simpler to test and debug. WebSockets and long jobs in later phases don't depend on this.

**D4. Services without a repository layer.** The queries are simple and each has one caller. The spec says repositories "where useful", and they aren't yet.

**D5. No auth bypass for development.** Rather than a dev-login route that could leak into production, `fake_github.py` impersonates GitHub's endpoints, so development and E2E tests run the real OAuth code. Production settings refuse overridden GitHub URLs.

**D6. Embedded PostgreSQL via `pgserver` for local runs and tests.** Docker wasn't available, and testing on SQLite would have hidden real behaviour (JSONB, row locks, `ILIKE`).

**D7. Server-side sessions, not JWTs.** They can be revoked immediately on sign-out, and only a hash is stored.

**D8. Same-origin deployment.** A proxy serves the app and API from one origin, which removes CORS and keeps cookies first-party. Unsafe requests with a foreign `Origin` are also rejected.

**D9. Optimistic concurrency on `revision`.** A second tab gets a clear conflict instead of silently overwriting newer work.

**D10. Autosave sends the whole editable state.** This is simpler than diffing and is safe because of D9. The server ignores identical saves.

**D11. Catalogue seeded only from documents read directly.** Values that appear only in drawings stay blank. SG90, MPU-6050 and DHT11 were left out because their datasheets could not be retrieved. Hence most entries are `partial`, by design.

**D12. Simulator support starts as `not_evaluated` for everything.** Nothing has been tested against a simulator, so nothing claims to be supported.

**D13. Redis, Celery and WebSockets deferred to Phase 2.** Phase 1 has no background work. Adding them now would be unexercised infrastructure.

**D14. GitHub scope is only `read:user`.** Repository scopes will be requested separately when a user connects a repository in Phase 6. `repo` grants full access to private repositories, which sign-in doesn't need.

**D15. State and PKCE both used.** GitHub's documentation marks both as strongly recommended.

**D16. Navigation shows unbuilt areas as inactive.** The product shape stays visible, but no empty or mock pages are shipped.

**D17. Runtime AI uses API keys only.** A Claude subscription or Claude Code session is not a credential for application users' requests. The provider is built only from a configured key, because the SDK would otherwise look for other credentials on the machine, including a developer's `ant auth login` profile.

**D18. Separate draft table for AI creation.** A draft holds the prompt, analysis, the model's proposal and the user's selection, kept apart so an edit never overwrites what the model recommended. Nothing enters `projects` until the user confirms. This replaces the generic `AIConversations` tables from the original plan, since this flow is a state machine rather than a chat.

**D19. Model output is validated in code, and only catalogue slugs count.** Boards are shortlisted deterministically before the model sees them. Rejected proposals return to the model for a bounded number of attempts and are never shown as valid.

**D20. Sequential HTTP steps instead of background jobs for now.** Each step is one request, which gives real progress and per-step retry without Redis and Celery. Background jobs arrive with compilation, the first work that needs a sandbox worker.

**D21. Spec fields added without a version bump.** `original_prompt`, `functional`, `rationale` and `purpose` are optional and default empty, so every stored v1 document stays valid. A bump is reserved for changes that need a migration.

**D22. Unknown is a distinct validation result.** Where the catalogue lacks data, such as power-rail limits, the check reports `unknown` instead of passing.

**D23. Default model is `claude-opus-5-5` at `medium` effort with server-side refusal fallback.** `AI_MODEL` and `AI_EFFORT` change this. Cheaper models are worth measuring once real prompts can be evaluated.

**D24. Users may keep incompatible hardware after explicit acknowledgement.** The user has final say. The errors are saved in the project's warnings.

**D25. Board pins come only from manufacturer documents.** A bus role is recorded only where the document's pin table labels it. Otherwise the validator says `unknown`, even where a common default is widely known.

**D26. One proposal mechanism for all AI edits.** Ask Ardiground, code generation and enclosure requests all produce a stored proposal that is validated, reviewed, then applied as a new revision. The model never writes to a project.

**D27. A proposal applies only to the revision it was made from.** If the project changed since, applying is refused and the user asks again, rather than merging over newer work.

**D28. Enclosures are built in the browser for now.** Three.js with CSG produces real solid geometry, and STL is written from the same meshes. OpenSCAD remains the plan for parametric CAD and for 3MF and STEP, once a sandboxed worker exists.

**D29. Each physical unit is wired separately.** A quantity of 3 draws three parts, addressed by an optional `unit` on each pin reference. This and the layout and enclosure fields are additive, so stored v1 documents stay valid (see D21).

**D30. Pins are allocated by code, not by the model.** Allocation has hard rules that are easy to state and easy to get subtly wrong. The model chooses parts and writes firmware; wiring stays deterministic and works without an API key. This narrows D25: a bus pin is now also confirmed by the Arduino core's own `pins_arduino.h`.

**D31. Pin numbers exist in one generated header.** Firmware may only use its constant names, which makes "does the code match the circuit" a strict check instead of a guess at parsing C++.

**D32. Only real compiler verdicts count.** A server without a toolchain reports compile as unavailable, and such a project is never marked ready.

**D33. Simulation uses avr8js for ATmega328 boards.** It is MIT licensed and runs real compiled firmware in the browser, so it needs no third-party service. Wokwi is still blocked on permission (see INTEGRATIONS.md), and other boards stay unsimulated.

**D34. Regenerate and Sync go through proposal review.** They can overwrite a user's work, so they follow the same rule as AI changes even when no model is involved.

**D35. The enclosure is stored as parameters plus an ordered feature list.** A mesh can't be edited further, and a pure parameter set can't express a hand-made cut. Replaying operations gives both. See 3D_MODEL_EDITOR.md.

**D36. Solids are built in the browser with three-bvh-csg, not a CAD kernel.** It gives immediate feedback with no server dependency, and produces watertight meshes for STL and 3MF. It can't produce STEP or true curved surfaces; OpenCascade remains the route to those.

**D37. Unknown hardware geometry stays unconfirmed.** Connector positions and mounting holes aren't in the catalogue, so a fit is never reported as passed on estimates.

**D38. Catalogue data comes only from sources whose licence has been checked.** Arduino's documentation repository and PlatformIO's board files are structured and openly licensed. Store pages and unreviewed APIs are left out, even where they would add products. See HARDWARE_CATALOGUE.md.

**D39. Being listed and being usable are different states.** `engineering_ready` needs verified pins. A large catalogue can then be searchable without a product lacking pin data ever reaching the wiring tools or the AI.

**D40. Imports never overwrite hand-checked data.** Each import replaces only its own source's rows, and merged records keep their identity and status.

**D41. AI recommendations use server-driven retrieval.** The server searches the catalogue and sends a capped shortlist, which keeps prompts bounded and means no recommendation starts from model memory. The tool registry exists for a later model-run loop.

**D42. Board geometry lives on the product record and is checked before use.** A footprint's outline must match the manufacturer's published size before it can be drawn as the real board, so a community footprint can't quietly misrepresent one.
