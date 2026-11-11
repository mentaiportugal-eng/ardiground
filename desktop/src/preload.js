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
  /** Keeps a project in the file it was opened from (by the id that came with the file). */
  linkFile: (fileId, projectId) => ipcRenderer.invoke('ardiground:link-file', fileId, projectId),
  /** The names of the files a project is kept in. */
  linkedFiles: (projectId) => ipcRenderer.invoke('ardiground:linked-files', projectId),
  /** Writes the project's .ardg bytes into its linked files. Resolves to [{ name, status }]. */
  writeLinked: (projectId, bytes) => ipcRenderer.invoke('ardiground:write-linked', projectId, bytes),
  /** Whether the server answers, and how many projects have offline changes waiting to sync. */
  offlineState: () => ipcRenderer.invoke('ardiground:offline-state'),
  onOfflineState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('ardiground:offline-state', listener);
    return () => ipcRenderer.removeListener('ardiground:offline-state', listener);
  },
  /** Calls back when the window is about to close, so work can be saved first; then call closeReady(). */
  onBeforeClose: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('ardiground:before-close', listener);
    // Only a page that listens is waited for when the window closes.
    void ipcRenderer.invoke('ardiground:wants-close-notice');
    return () => ipcRenderer.removeListener('ardiground:before-close', listener);
  },
  closeReady: () => ipcRenderer.invoke('ardiground:close-ready'),
  /** Calls back with each command chosen in the app menu, such as 'export'. Returns a function that stops listening. */
  onMenuCommand: (callback) => {
    const listener = (_event, command) => callback(command);
    ipcRenderer.on('ardiground:menu-command', listener);
    return () => ipcRenderer.removeListener('ardiground:menu-command', listener);
  },
  /** Tells the app menu whether a project is open and which keys run its commands. */
  setMenuState: (state) => ipcRenderer.invoke('ardiground:menu-state', state),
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
