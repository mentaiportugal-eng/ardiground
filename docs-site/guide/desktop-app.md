---
title: Desktop app
description: Ardiground for Windows, with .ardg files and its own compiler.
---

# Desktop app

The desktop app is Ardiground in its own window on Windows, with a few things the browser can't do.

- **Project files.** `.ardg` files get the Ardiground icon. Double-click one to open it, and **Export** saves through the normal Windows Save dialog. A file you open stays in step with your work; see [Working on a project file](#working-on-a-project-file).
- **Its own compiler.** The app compiles on your computer instead of on the server. The first compile downloads the Arduino toolchain and the [ready-to-use libraries](./code.md#libraries) once (about 100 MB). The first ESP32 build downloads the ESP32 toolchain too, about 2 GB more. Both need an internet connection, and the ESP32 download can take a long while.
- **Your own shortcuts.** Change any keyboard shortcut in Settings; see [Keyboard shortcuts](./keyboard-shortcuts.md).
- **Menus in your language.** The menu follows the language you choose in Ardiground.

## Working on a project file

When you open a `.ardg` file, Ardiground keeps the project in that file:

- Every time your work is saved, it's also written into the file. The project's header says **Kept in** and the file's name.
- Closing the app finishes saving first, so the last change reaches the file too.
- Open the file again later and you're back in the same project, with everything you did.

If the file was changed by something else in the meantime, such as a copy from someone else, Ardiground doesn't overwrite it. Opening that file starts a new project from its contents. If the file was moved or deleted, your work is still saved in Ardiground; use **Export** to save a new copy.

## The menu

| Menu | What's in it |
| --- | --- |
| File | New project (<kbd>Ctrl</kbd>+<kbd>N</kbd>), Open project file (<kbd>Ctrl</kbd>+<kbd>O</kbd>), Open recent, Export project (<kbd>Ctrl</kbd>+<kbd>E</kbd>), Settings (<kbd>Ctrl</kbd>+<kbd>,</kbd>), Change server, Sign out |
| Edit | Undo, Redo, Cut, Copy, Paste, Delete, Select all |
| View | Back (<kbd>Alt</kbd>+<kbd>←</kbd>) and Forward (<kbd>Alt</kbd>+<kbd>→</kbd>), the main pages, show or hide the side menu (<kbd>Ctrl</kbd>+<kbd>B</kbd>), zoom and full screen |
| Project | The project's tabs, Compile (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>B</kbd>) and Run. Available while a project is open |
| Help | Documentation (<kbd>F1</kbd>), Keyboard shortcuts, Report a problem, About |

The Project menu shows your own shortcuts for the tabs and Run, if you've changed them.

## Installing

Run the Ardiground installer. It installs for your user only, so it doesn't need administrator rights. The first time it starts, it asks for the server address; use your organization's address, or the public Ardiground address.

:::note
The installer isn't code-signed yet, so Windows SmartScreen may warn about it. Choose **More info → Run anyway** if you trust where it came from.
:::

The app needs the server to be reachable: your projects, the hardware library and AI stay on the server.
