# AI Project Creator: design

First milestone: prompt → requirement analysis → board recommendation → component recommendation → compatibility validation → user confirmation → saved project → existing workspace.

## Current state before this change

- Projects are created through a manual form (`/projects/new`), and hardware is picked by hand in the workspace.
- `ProjectSpec` (v1) already holds requirements, board and components. The workspace autosaves it.
- The catalogue has 8 parts, each value linked to a source, but it can't support this flow as it stands:
  - It has no buttons, buzzers, LEDs or colour displays.
  - The SSD1306 entry is a bare controller IC that can't be wired up directly.
  - Pin data doesn't say what a pin does electrically.
  - There are no product images.

## Changes

**Catalogue.** Add a real OLED module, a colour TFT module, a push button, a piezo buzzer and an LED, all from primary documents. Pins gain `kind` and `optional`. Boards gain machine-readable rails, buses and radios. Components gain `buildable` and licensed image fields.

**Deterministic validation** (`app/services/hardware/compatibility.py`). No language model is involved. It checks capabilities, GPIO budget, bus availability, I2C address conflicts, supply voltage against board rails, logic levels and power. When the catalogue lacks the data, the check says *unknown* rather than passing.

**AI layer** (`app/ai/`). A provider interface with Anthropic and OpenAI implementations and structured Pydantic outputs. Separate services handle requirement analysis, board recommendation, component recommendation, orchestration and spec generation.

**Persistence.** `ai_project_drafts` holds in-progress work, so a refresh loses nothing. `ai_usage_events` records tokens per call for quotas.

**API.** `/api/v1/ai/*`. Each model step is its own request, so the UI shows real progress and can retry the failed step alone.

**UI.** `/create` replaces the manual form and becomes the main entry point. The workspace's Overview tab shows the generated details.

## Rules that govern the flow

- The model can only choose slugs from the catalogue it is given. Anything else is rejected.
- A model proposal is shown only after it passes validation. On errors, the issues go back to the model for a bounded number of attempts. If it still fails, the user sees the issues and can retry. Nothing is presented as a valid proposal.
- The user keeps final say. Edits are re-validated without calling the model. Saving a selection that has errors requires explicit acknowledgement, and the errors are recorded in the project's warnings.
- If a need has no catalogue part, it is reported as a gap rather than filled with an invented one.

## Credentials and cost

Runtime AI uses a server-side API key only (`ANTHROPIC_API_KEY`, or `OPENAI_API_KEY` with `AI_PROVIDER=openai`). The client is built only from that configured key, so the SDK can't fall back to a local `ant auth login` profile or any Claude.ai or Claude Code session. Without a key, the feature reports that it isn't configured.

| Setting | Default | Purpose |
|---|---|---|
| `AI_PROVIDER` | `anthropic` | `anthropic` or `openai` |
| `AI_MODEL` | `claude-opus-5-5` (Anthropic); required for OpenAI | Model ID |
| `AI_EFFORT` | `medium` | Anthropic effort level |
| `AI_REFUSAL_FALLBACKS` | `true` | Anthropic server-side fallback when a model declines |
| `AI_MAX_OUTPUT_TOKENS` | `16000` | Per-call ceiling |
| `AI_TIMEOUT_SECONDS` | `120` | Per-call timeout |
| `AI_MAX_RETRIES` | `2` | Transport retries |
| `AI_MAX_VALIDATION_ATTEMPTS` | `3` | Model attempts to reach a valid proposal |
| `AI_DAILY_TOKENS_PER_USER` | `400000` | Rolling 24-hour limit per user |
| `AI_DAILY_TOKENS_GLOBAL` | `4000000` | Rolling 24-hour limit across users |

Claude Code is used to build and test this feature. It is not part of the running application.

## Testing without a key

Automated tests replace the provider, or the HTTP transport beneath the real SDK. Browser tests use a labelled local stand-in (`scripts/fake_anthropic.py`), enabled only by `ARDIGROUND_FAKE_AI=1`. Normal local runs never use it, and production settings refuse a non-default API URL. **Prompt quality against the real model is unverified until a key is configured.**
