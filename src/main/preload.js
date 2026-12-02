'use strict';
// The only bridge between the renderer and Node. The renderer gets this narrow,
// explicit API and nothing else: no require, no fs, no ssh2.

const { contextBridge, ipcRenderer } = require('electron');

function on(channel, handler) {
  const listener = (_event, payload) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('api', {
  profiles: {
    list: () => ipcRenderer.invoke('profiles:list'),
    save: (profile) => ipcRenderer.invoke('profiles:save', profile),
    remove: (id) => ipcRenderer.invoke('profiles:delete', id),
    clearSecrets: (id) => ipcRenderer.invoke('profiles:clearSecrets', id),
  },

  // Folders created explicitly, so an empty one still shows in the tree.
  folders: {
    list: () => ipcRenderer.invoke('folders:list'),
    add: (path) => ipcRenderer.invoke('folders:add', path),
    rename: (path, name) => ipcRenderer.invoke('folders:rename', { path, name }),
    remove: (path) => ipcRenderer.invoke('folders:delete', path),
  },

  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (settings) => ipcRenderer.invoke('settings:save', settings),
  },

  history: {
    list: (profileId) => ipcRenderer.invoke('history:list', profileId),
    add: (profileId, command) => ipcRenderer.invoke('history:add', { profileId, command }),
    clear: (profileId) => ipcRenderer.invoke('history:clear', profileId),
  },

  hostKeys: {
    list: () => ipcRenderer.invoke('hostkeys:list'),
    remove: (hostId) => ipcRenderer.invoke('hostkeys:remove', hostId),
  },

  session: {
    open: (args) => ipcRenderer.invoke('session:open', args),
    openAdhoc: (args) => ipcRenderer.invoke('session:openAdhoc', args),
    write: (id, data) => ipcRenderer.send('session:write', { id, data }),
    resize: (id, cols, rows) => ipcRenderer.send('session:resize', { id, cols, rows }),
    close: (id) => ipcRenderer.send('session:close', { id }),
    setAntiIdle: (id, config) => ipcRenderer.invoke('session:antiIdle', { id, config }),
    onData: (handler) => on('session:data', handler),
    onStatus: (handler) => on('session:status', handler),
    onAntiIdle: (handler) => on('session:antiIdle', handler),
  },

  // Request/response pairs driven by the main process: it pushes a question
  // carrying a requestId, the renderer answers on the same id.
  ui: {
    onHostKeyRequest: (handler) => on('ui:hostkey', handler),
    onPromptRequest: (handler) => on('ui:prompt', handler),
    answer: (requestId, value) => ipcRenderer.send('ui:answer', { requestId, value }),
  },

  // The native menu lives in the main process; clicking an item sends its
  // action name here.
  menu: {
    onAction: (handler) => on('menu:action', handler),
    // Shows a native context menu and resolves with the chosen item's id, or
    // null when it was dismissed.
    popup: (items) => ipcRenderer.invoke('menu:popup', items),
  },

  clipboard: {
    read: () => ipcRenderer.invoke('clipboard:read'),
    write: (text) => ipcRenderer.send('clipboard:write', text),
  },

  dialog: {
    pickPrivateKey: () => ipcRenderer.invoke('dialog:pickPrivateKey'),
  },

  app: {
    info: () => ipcRenderer.invoke('app:info'),
    toggleDevTools: () => ipcRenderer.send('app:toggleDevTools'),
  },
});
