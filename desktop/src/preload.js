'use strict';
// The only things the web page can ask of the desktop app. The page gets no Node.js access.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ardigroundDesktop', {
  /** Asks where to save, with a native dialog. Resolves to the saved file's name, or null if cancelled. */
  saveFile: (name, bytes) => ipcRenderer.invoke('ardiground:save-file', name, bytes),
  /** Project files opened before the workspace was ready, such as the one double-clicked to start the app. */
  takePendingFiles: () => ipcRenderer.invoke('ardiground:take-pending'),
  /** Calls back with each project file opened from now on. Returns a function that stops listening. */
  onOpenFile: (callback) => {
    const listener = (_event, file) => callback(file);
    ipcRenderer.on('ardiground:open-file', listener);
    return () => ipcRenderer.removeListener('ardiground:open-file', listener);
  },
  info: () => ipcRenderer.invoke('ardiground:info'),
  /** Tells the app the workspace's language ('en', 'pt-BR' or 'pt-PT'), so its menu matches. */
  setLanguage: (language) => ipcRenderer.invoke('ardiground:set-language', language),
  /** Compiles a job from the server with the app's own toolchain. The first build installs it. */
  compile: (job) => ipcRenderer.invoke('ardiground:compile', job),
});

// Only the app's own setup and offline pages may change the server.
if (location.protocol === 'file:') {
  contextBridge.exposeInMainWorld('ardigroundSetup', {
    setServer: (value) => ipcRenderer.invoke('ardiground:set-server', value),
    retry: () => ipcRenderer.invoke('ardiground:retry'),
  });
}
