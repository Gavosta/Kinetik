const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  if (typeof callback !== 'function') {
    return () => {};
  }
  const listener = (_event, payload) => {
    callback(payload);
  };
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

contextBridge.exposeInMainWorld('kinetikDesktop', {
  isDesktop: true,
  platform: process.platform,
  getVersion: () => ipcRenderer.invoke('kinetik:get-version'),
  getPreferences: () => ipcRenderer.invoke('kinetik:get-preferences'),
  setPreferences: (partial) => ipcRenderer.invoke('kinetik:set-preferences', partial),
  getUpdateState: () => ipcRenderer.invoke('kinetik:get-update-state'),
  checkForUpdates: () => ipcRenderer.invoke('kinetik:check-for-updates'),
  downloadUpdate: () => ipcRenderer.invoke('kinetik:download-update'),
  installUpdate: () => ipcRenderer.invoke('kinetik:install-update'),
  onUpdateState: (callback) => subscribe('kinetik:update-state', callback),
  onPreferencesChange: (callback) => subscribe('kinetik:preferences-changed', callback),
  quitApp: () => ipcRenderer.invoke('kinetik:quit-app'),
  openExternal: (url) => ipcRenderer.invoke('kinetik:open-external', url),
  toggleMaximize: () => ipcRenderer.invoke('kinetik:toggle-maximize'),
});
