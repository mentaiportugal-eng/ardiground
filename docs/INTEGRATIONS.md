# Integration findings

Researched 2026-11-09 from the vendors' own pages. These are engineering notes, not legal advice.

## GitHub OAuth: ready

- Authorization code flow, with `state` and PKCE (`S256`) both marked "strongly recommended". Implemented.
- Implicit grant is not supported. Codes expire after 10 minutes.
- Expiring tokens are opt-in: 8-hour access tokens, 6-month refresh tokens. Phase 6 must handle both cases.
- `read:user` grants read access to profile data. `repo` grants full access to public and private repositories; `public_repo` is limited to public ones.

Sources: [authorizing OAuth apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps), [scopes](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps).

## Wokwi: blocked pending written permission

**Wokwi does not publicly state that a third-party commercial SaaS may embed or automate its simulator for its end users.** Embedding, reselling and white-labelling are not addressed at all. What the [terms](https://wokwi.com/legal/terms) (updated October 1, 2026) do say:

- Use of the service is for "personal non-commercial purposes only" unless otherwise agreed, and the licence is non-sub-licensable.
- Commercial use directs you to contact them.
- "Only a single User may use the Service for each registered User Account."
- You may not use the service "to develop or create a similar or competitive product or service". Ardiground's playground could be read as overlapping, so raise this explicitly.
- Software may not be commercially used or sublicensed "without prior written authorization".

Technical capabilities, from the [CI docs](https://docs.wokwi.com/wokwi-ci/getting-started) and [wokwi-cli](https://github.com/wokwi/wokwi-cli) (MIT):

- Cloud simulation driven by the CLI, authenticated with `WOKWI_CLI_TOKEN`, using `wokwi.toml` and `diagram.json`.
- Firmware is deleted from the cloud server after the simulation.
- Pro is €20 per seat per month (annual billing) with 2,000 CI minutes per rolling 30 days and 50-minute sessions, per the [pricing page](https://wokwi.com/pricing). One seat's token serving all Ardiground users appears inconsistent with the single-user clause.

**Action:** ask Wokwi for written terms covering multi-tenant automation or embedding in a commercial product. Until then, Phase 4 builds only the provider interface and shows simulation as unavailable.

## Arduino CLI: technically ready, legal review before commercial launch

[GPL-3.0](https://github.com/arduino/arduino-cli). The README adds that a commercial licence is "mandatory if you want to modify or otherwise use the software for commercial activities involving the Arduino software without disclosing the source code of your own applications". Running it as an unmodified separate tool may not trigger that, but the wording is broad. Confirm with counsel or license@arduino.cc. Not installed on the development machine.

## OpenSCAD: technically ready, licence of output unconfirmed

[GPL-2.0](https://openscad.org/about.html), and packaging notes a CGAL-related exception. Neither the project's about page nor its FAQ addresses the licence of designs or exports. Run it as a separate sandboxed process and don't bundle GPL libraries into generated files without review. Not installed on the development machine.

## KiCad libraries and kicad-cli: in use

The custom-board export (docs/CUSTOM_BOARDS.md) embeds symbols and footprints from the [KiCad libraries](https://gitlab.com/kicad/libraries), copied at tag 8.0.9 into `backend/app/custom_board/kicad/parts/` with their LICENSE.md. They are CC BY-SA 4.0 with an exception: designs and files generated with them are not bound by the licence. The copied files themselves are redistributed under CC BY-SA, so keep the licence and attribution with them and share changes to them alike.

KiCad itself (`kicad-cli`, GPL-3.0) is meant to run as a separate program for ERC, DRC and Gerber output, as Arduino CLI is. KiCad 10.0.8 is installed on the development machine and checks the export in the tests.

## Freerouting: in use for custom-board fabrication

[Freerouting](https://github.com/freerouting/freerouting) 2.5.0 (GPL-3.0) autoroutes custom boards. It runs as a separate Java program (`java -jar`), exchanging Specctra DSN and SES files with KiCad, and is never linked into Ardiground, the same arrangement as Arduino CLI and kicad-cli. `scripts/setup_fabrication.py` installs the jar into `backend/.tools` and checks its SHA-256. Include it in the legal review before a commercial launch.

