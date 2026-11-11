# Ardiground desktop

Written for developers working on the desktop app.

The desktop app shows the Ardiground workspace from an Ardiground server in its own window, and makes `.ardg` project files behave like documents: double-click one in Explorer to open it, and **Export** saves through a native Save dialog. It is Electron with no project logic of its own. The canonical spec, catalogue and AI stay on the server, so the app needs the server to be reachable and doesn't work offline. The one exception is compiling, which the app does itself (below).

## Run it

```
npm install
npm start                                    # asks for a server address the first time
set ARDIGROUND_SERVER=http://localhost:4200 && npm start
npm start -- C:\path\to\project.ardg         # as if the file was double-clicked
```

For a local server, start the backend (`backend/scripts/dev_local.py`) and the frontend (`npm start` in `frontend/angular-app`) first. The chosen server is saved in `%APPDATA%\ardiground-desktop\settings.json`. `ARDIGROUND_SERVER` overrides it.

## Build the installer

```
npm run dist                                 # dist/Ardiground Setup <version>.exe
```

The installer is per-user (no administrator rights needed). It registers the `.ardg` extension, its icon, "Open with Ardiground" and the media type `application/vnd.ardiground.project+zip` (the media type is in `build/installer.nsh`). The installer is **unsigned**, so Windows SmartScreen warns about it. Signing needs a code-signing certificate, set through electron-builder's `CSC_LINK` and `CSC_KEY_PASSWORD`.

Icons are rendered from SVG by `node scripts/make-icons.js`. It uses the frontend's Playwright, so run `npm install` in `frontend/angular-app` first.

## How files reach the workspace

1. A file arrives on the command line (at start, or forwarded to the running window through Electron's single-instance lock), or through macOS `open-file`.
2. `main.js` checks the extension and the 10 MB limit, reads the bytes and holds them until the page asks for them.
3. The workspace's `DesktopFiles` service (`frontend/angular-app/src/app/core/desktop.ts`) starts once someone is signed in. It takes the held files, then listens for new ones, and sends each to `POST /projects/open-file`. The server validates the file, as it does for the web app's **Open project file**. The service then opens the new project. A refused file shows the server's reason in a banner.

A new page (a reload, or a return from sign-in) has no listener yet, so `main.js` holds files from the start of each main-frame navigation until that page asks again.

Opened project files stay in step with their project (`src/linked-files.js`). Opening a `.ardg` file links that path to the project it becomes, saved in `settings.json` under `links` with the file's SHA-256. After each save the workspace fetches the project's `.ardg` and asks the app to write it back (`writeLinked`); the app writes only files it opened itself, through a temporary file, and leaves a file alone if its hash no longer matches (it was changed elsewhere). Reopening an unchanged linked file goes back to its project instead of importing a copy. Before the window closes, a workspace that asked for it (`onBeforeClose`) finishes saving and writing, then calls `closeReady`; the app waits at most 8 seconds.

Working offline (`src/offline-mode.js`): every request to the server passes through the main process (`protocol.handle` for http and https). Online, it goes to the server with `net.request` (so redirects such as GitHub sign-in reach the page unchanged), and successful answers are kept in `%APPDATA%\ardiground-desktop\offline\cache`: the app's own files and the API's answers. Offline, those answer instead. A project edit (`PATCH /projects/{id}`) is applied to the local copy and queued in `offline/outbox.json`; compile jobs are made from the local copy, and builds are kept locally, so the desktop compiler and the AVR simulator keep working. Anything else that needs the server answers 503 with code `offline`. Every 20 seconds, and as soon as the server answers again, the outbox is sent: a project the server still has at the revision it had offline gets the changes; one changed online meanwhile keeps that version, and the offline one is saved as a new project, "(offline copy)". Signing out clears the saved API answers. In the background, the app's code chunks are fetched once so pages not yet opened also open offline. For tests, setting `globalThis.ardigroundTestOffline` in the main process makes the server unreachable.

The menu and the app's own dialogs follow the workspace's language: the workspace's `I18n` service calls the bridge's `setLanguage`. The words are in `src/menu-text.js`, and the last language is saved in `settings.json`. Before the workspace has reported one, the Windows language decides. The setup and offline pages are still English only.

Saving goes the other way: `saveBlob` in `core/files.ts` calls the bridge's `saveFile` when it exists, and does an ordinary download otherwise. That covers Export and the other downloads (code, documentation, models).

## Compiling

The desktop app compiles with its own arduino-cli, never the server's compile service:

1. The workspace asks the server for a compile job (`POST /projects/{id}/firmware/compile-job`). The server checks the code the same way it does for its own builds, and answers with the board's FQBN and the files.
2. `src/compiler.js` checks the job again (file names, forbidden includes, sizes) and runs `arduino-cli compile` in a temporary folder, with only `PATH` and its own folders in the environment.
3. The workspace sends the result to `POST /projects/{id}/firmware/builds`. The server keeps it only if the code hasn't changed since the job, so the Playground and build status see the same build as in the browser.

The installer ships arduino-cli 1.5.1 (`npm run fetch-arduino-cli` downloads it into `vendor/` and checks its SHA-256; `npm start` and `npm run dist` run it). The AVR core (Uno, Nano, Mega) is installed the first time something is compiled, into `%APPDATA%\ardiground-desktop\arduino`: a one-time download of about 100 MB, so the first build takes a few minutes and needs internet. The ESP32 core (arduino-esp32 3.3.12) is installed the first time an ESP32 project is compiled: about 2 GB to download and several GB on disk, so that first build can take a long while. The Code tab says so while it runs. Other boards say compiling isn't available in the desktop app yet.

For development, `ARDIGROUND_ARDUINO_CLI` and `ARDIGROUND_ARDUINO_DATA` point the app at a toolchain already on disk, such as `backend/.tools/arduino`, instead of the bundled one.

## Security

- The page runs sandboxed with context isolation and no Node.js. `preload.js` exposes only `saveFile`, `takePendingFiles`, `onOpenFile`, `info`, `setLanguage` and `compile`. `compile` answers only the app's window while it shows the configured server. Changing the server is available only to the app's own `file:` pages.
- The window shows only the server's origin and GitHub sign-in (and, for a localhost server, the simulated GitHub on port 8100). Every other link opens in the person's browser, and only `http`/`https` links are passed on.
- Server addresses must be `https`, or `http` on this computer. Addresses with credentials are refused.
- All permission requests are refused except clipboard writes (for **Copy link**).
- Provider tokens never reach the app; it signs in through the server like the browser does.

Policy decisions are in `src/policy.js`, which has no Electron dependency, so it can be unit tested.

## Tests

```
npm test                                     # policy unit tests
```

The end-to-end test is `frontend/angular-app/e2e/desktop.spec.ts`. It drives the real Electron app against the local stack. It covers opening a file at start, sign-in, Export through the Save dialog, a file forwarded to the running window, a refused file, external links, the bridge surface, server setup and the offline page. To test the packaged build instead of the source:

```
cd ../frontend/angular-app
set ARDIGROUND_DESKTOP_EXE=..\..\desktop\dist\win-unpacked\Ardiground.exe
npx playwright test e2e/desktop.spec.ts
```

## Not done

- No auto-update. A new version means running a new installer.
- Not built or tested on macOS or Linux. The code handles macOS `open-file`, but `package.json` has only a Windows target.
- The installer has not been run on a clean machine. The registry entries were checked in the generated NSIS script, not in Explorer.
