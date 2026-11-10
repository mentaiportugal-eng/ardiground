---
title: Desktop app
description: Ardiground for Windows, with .ardg files and its own compiler.
---

# Desktop app

The desktop app is Ardiground in its own window on Windows, with a few things the browser can't do.

- **Project files.** `.ardg` files get the Ardiground icon. Double-click one to open it, and **Export** saves through the normal Windows Save dialog.
- **Its own compiler.** The app compiles on your computer instead of on the server. The first compile downloads the Arduino toolchain once (about 100 MB), so it needs an internet connection and takes a few minutes.
- **Your own shortcuts.** Change any keyboard shortcut in Settings; see [Keyboard shortcuts](./keyboard-shortcuts.md).
- **Menus in your language.** The menu follows the language you choose in Ardiground.

## Installing

Run the Ardiground installer. It installs for your user only, so it doesn't need administrator rights. The first time it starts, it asks for the server address; use your organization's address, or the public Ardiground address.

:::note
The installer isn't code-signed yet, so Windows SmartScreen may warn about it. Choose **More info → Run anyway** if you trust where it came from.
:::

The app needs the server to be reachable: your projects, the hardware library and AI stay on the server.
