'use strict';
// Electron main process: owns the window, the profile store and every SSH
// session. All privileged work happens here.

const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  Menu,
  clipboard,
  safeStorage,
} = require('electron');

const Store = require('./store');
const SessionManager = require('./ssh');

let win = null;
let store = null;
let sessions = null;

// --- renderer round-trips ------------------------------------------------
// The main process sometimes needs an answer from the user (host key
// confirmation, a password). Each question gets an id; the renderer replies on
// that id and the matching promise resolves.
const pending = new Map();

function ask(channel, payload) {
  if (!win || win.isDestroyed()) return Promise.resolve(null);
  const requestId = crypto.randomUUID();
  return new Promise((resolve) => {
    pending.set(requestId, resolve);
    win.webContents.send(channel, { ...payload, requestId });
  });
}

function settleAll(value) {
  for (const resolve of pending.values()) resolve(value);
  pending.clear();
}

ipcMain.on('ui:answer', (_event, { requestId, value }) => {
  const resolve = pending.get(requestId);
  if (!resolve) return;
  pending.delete(requestId);
  resolve(value);
});

// --- application menu ----------------------------------------------------
// Native, so Windows users get Alt navigation for free. Every item just names
// an action and the renderer carries it out, the same way a toolbar button
// does.
//
// Shortcut keys are shown but not registered here (registerAccelerator:
// false): the renderer already handles them, at the layer that decides whether
// a key reaches the remote shell. Registering them as well would fire each one
// twice, and a plain-key accelerator would be stolen from the terminal.

function sendMenuAction(action) {
  if (win && !win.isDestroyed()) win.webContents.send('menu:action', action);
}

function refreshMenu(view) {
  const item = (label, action, accelerator) => ({
    label,
    accelerator,
    registerAccelerator: false,
    click: () => sendMenuAction(action),
  });
  const toggle = (label, action, checked) => ({
    label,
    type: 'checkbox',
    checked,
    click: () => sendMenuAction(action),
  });

  const template = [
    {
      label: '&File',
      submenu: [
        item('&Quick Connect...', 'quick-connect', 'Ctrl+Shift+Q'),
        item('&New Profile...', 'new-profile', 'Ctrl+Shift+N'),
        { type: 'separator' },
        item('&Reconnect', 'reconnect', 'Ctrl+Shift+R'),
        item('&Close Tab', 'close-tab', 'Ctrl+Shift+W'),
        { type: 'separator' },
        { label: 'E&xit', click: () => app.quit() },
      ],
    },
    {
      label: '&Edit',
      submenu: [
        item('&Copy', 'copy', 'Ctrl+Shift+C'),
        item('&Paste', 'paste', 'Ctrl+Shift+V'),
        { type: 'separator' },
        item('Command &History...', 'history', 'Ctrl+Shift+H'),
        { type: 'separator' },
        item('Go to &Command Window', 'command-window', 'Ctrl+Shift+K'),
        item('Add &Button...', 'add-button'),
      ],
    },
    {
      label: '&View',
      submenu: [
        toggle('&Session Manager', 'view:sessionManager', view.sessionManager),
        toggle('&Toolbar', 'view:toolbar', view.toolbar),
        toggle('Status &Bar', 'view:statusBar', view.statusBar),
        toggle('&Command Window', 'view:commandWindow', view.commandWindow),
        toggle('B&utton Bar', 'view:buttonBar', view.buttonBar),
        { type: 'separator' },
        item('Ne&xt Tab', 'next-tab', 'Ctrl+Tab'),
        item('Pre&vious Tab', 'prev-tab', 'Ctrl+Shift+Tab'),
        { type: 'separator' },
        {
          label: '&Developer Tools',
          accelerator: 'F12',
          registerAccelerator: false,
          click: () => win && !win.isDestroyed() && win.webContents.toggleDevTools(),
        },
      ],
    },
    {
      label: '&Options',
      submenu: [item('&Appearance...', 'appearance'), item('&Known Hosts...', 'known-hosts')],
    },
    {
      label: '&Help',
      submenu: [
        item('&User Guide', 'help'),
        item('&Keyboard Shortcuts', 'help:shortcuts'),
        { type: 'separator' },
        {
          label: '&About MySSH',
          click: () =>
            dialog.showMessageBox(win, {
              type: 'info',
              title: 'About MySSH',
              message: `MySSH ${app.getVersion()}`,
              detail: [
                'Copyright © 2026 Martin Yoon <golden.yoons@gmail.com>',
                'MIT License',
                '',
                `Electron ${process.versions.electron} · Node ${process.versions.node}`,
              ].join('\n'),
            }),
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// --- window --------------------------------------------------------------

function createWindow() {
  win = new BrowserWindow({
    width: 1240,
    height: 800,
    minWidth: 860,
    minHeight: 540,
    backgroundColor: '#161a21',
    title: 'MySSH',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  // Terminal output can contain links; open them in the real browser and only
  // if they are plain web URLs.
  const openIfWeb = (url) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') shell.openExternal(url);
    } catch {
      // ignore unparseable urls
    }
  };

  win.webContents.setWindowOpenHandler(({ url }) => {
    openIfWeb(url);
    return { action: 'deny' };
  });

  // The window only ever shows index.html. Without this a dropped file or a
  // stray link would replace the app page (and its CSP) in place.
  win.webContents.on('will-navigate', (event, url) => {
    event.preventDefault();
    openIfWeb(url);
  });

  // F12 is caught here rather than as a menu accelerator, which would also
  // fire while the terminal has focus.
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  win.on('closed', () => {
    settleAll(null);
    win = null;
  });
}

// --- startup -------------------------------------------------------------

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    store = new Store(app.getPath('userData'));
    refreshMenu(store.getSettings().view);

    sessions = new SessionManager({
      store,
      onHostKey: (info) => ask('ui:hostkey', info).then((v) => v === true),
      onPrompt: async (info) => {
        const answer = await ask('ui:prompt', info);
        if (!answer || !Array.isArray(answer.values)) return null;
        // Persisting the secret is the renderer's suggestion; the key to store
        // it under comes from the request we issued, never from the renderer.
        if (answer.save && info.secretKey && answer.values[0]) {
          try {
            await store.setSecret(info.secretKey, answer.values[0]);
          } catch (err) {
            sendStatusToast(`Could not save secret: ${err.message}`);
          }
        }
        return answer.values;
      },
    });

    sessions.on('data', (clientId, chunk) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send('session:data', { clientId, data: chunk });
      }
    });

    sessions.on('status', (clientId, status, message) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send('session:status', { clientId, status, message });
      }
    });

    sessions.on('antiidle', (clientId, state) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send('session:antiIdle', { clientId, ...state });
      }
    });

    registerIpc();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (sessions) sessions.closeAll();
    app.quit();
  });

  app.on('before-quit', () => {
    if (sessions) sessions.closeAll();
  });
}

function sendStatusToast(message) {
  if (win && !win.isDestroyed()) {
    win.webContents.send('session:status', { clientId: null, status: 'notice', message });
  }
}

// --- ipc -----------------------------------------------------------------

function registerIpc() {
  ipcMain.handle('app:info', async () => ({
    version: app.getVersion(),
    electron: process.versions.electron,
    node: process.versions.node,
    userData: app.getPath('userData'),
    encryptionAvailable: await safeStorage.isAsyncEncryptionAvailable(),
  }));

  ipcMain.on('app:toggleDevTools', () => {
    if (win && !win.isDestroyed()) win.webContents.toggleDevTools();
  });

  // Going through the main process avoids the renderer needing clipboard
  // permissions for navigator.clipboard.
  ipcMain.handle('clipboard:read', () => clipboard.readText());
  ipcMain.on('clipboard:write', (_e, text) => clipboard.writeText(String(text)));

  ipcMain.handle('settings:get', () => store.getSettings());
  ipcMain.handle('settings:save', (_e, settings) => {
    const clean = store.saveSettings(settings);
    // Keep the View menu's check marks in step with what was actually saved.
    refreshMenu(clean.view);
    return clean;
  });

  ipcMain.handle('profiles:list', () => store.listProfiles());

  ipcMain.handle('profiles:save', (_e, profile) => {
    try {
      return { ok: true, profile: store.saveProfile(profile) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('profiles:delete', (_e, id) => {
    store.deleteProfile(id);
    return { ok: true };
  });

  // Context menus are native so they match the menu bar. The renderer only
  // supplies labels and ids; nothing it sends becomes a role or an accelerator.
  ipcMain.handle('menu:popup', (event, items) => {
    const template = (Array.isArray(items) ? items : []).slice(0, 30).map((it) =>
      it && it.type === 'separator'
        ? { type: 'separator' }
        : {
            label: String((it && it.label) || '').slice(0, 64),
            enabled: !(it && it.enabled === false),
            id: String((it && it.id) || ''),
          }
    );
    return new Promise((resolve) => {
      const menu = Menu.buildFromTemplate(
        template.map((it) => (it.type ? it : { ...it, click: () => resolve(it.id) }))
      );
      // On Windows the close callback can run before the click handler, so
      // give a click the chance to resolve first.
      menu.popup({
        window: BrowserWindow.fromWebContents(event.sender),
        callback: () => setTimeout(() => resolve(null), 100),
      });
    });
  });

  ipcMain.handle('folders:list', () => store.listFolders());

  ipcMain.handle('folders:add', (_e, folder) => {
    try {
      return { ok: true, folder: store.addFolder(folder) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // Renames in place: the new name is one path segment, never a new parent.
  ipcMain.handle('folders:rename', (_e, { path: folder, name }) => {
    try {
      const segment = String(name || '').trim();
      if (!segment || segment.includes('/')) throw new Error('Enter a name without "/"');
      const parent = String(folder || '').split('/').slice(0, -1).join('/');
      const to = parent ? `${parent}/${segment}` : segment;
      return { ok: true, folder: store.renameFolder(folder, to) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('folders:delete', (_e, folder) => ({
    ok: true,
    removed: store.deleteFolder(folder),
  }));

  ipcMain.handle('profiles:clearSecrets', (_e, id) => {
    store.deleteSecret(`${id}:password`);
    store.deleteSecret(`${id}:passphrase`);
    return { ok: true };
  });

  ipcMain.handle('history:list', (_e, profileId) => store.listHistory(profileId));
  ipcMain.handle('history:add', (_e, { profileId, command }) =>
    store.addHistory(profileId, command)
  );
  ipcMain.handle('history:clear', (_e, profileId) => {
    store.clearHistory(profileId);
    return { ok: true };
  });

  ipcMain.handle('hostkeys:list', () => store.listKnownHosts());

  ipcMain.handle('hostkeys:remove', (_e, hostId) => {
    store.removeKnownHost(hostId);
    return { ok: true };
  });

  ipcMain.handle('dialog:pickPrivateKey', async () => {
    const result = await dialog.showOpenDialog(win, {
      title: 'Select private key',
      defaultPath: path.join(os.homedir(), '.ssh'),
      properties: ['openFile', 'showHiddenFiles'],
      // OpenSSH keys usually have no extension, so "all files" has to come first.
      filters: [
        { name: 'All files', extensions: ['*'] },
        { name: 'PEM / key files', extensions: ['pem', 'key'] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('session:open', async (_e, { profileId, clientId, cols, rows }) => {
    const profile = store.getProfile(profileId);
    if (!profile) return { ok: false, error: 'Profile not found' };
    if (typeof clientId !== 'string' || !clientId) return { ok: false, error: 'Missing client id' };
    try {
      const id = await sessions.open({ profile, clientId, cols, rows });
      return { ok: true, id };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // Quick connect is the one deliberate exception to "the renderer names a
  // profile by id": the user types the host, so it comes from the renderer.
  // It still goes through the same Store.normalize() a saved profile does, is
  // never persisted, and is flagged adhoc so no secret gets remembered for it.
  ipcMain.handle('session:openAdhoc', async (_e, { target, clientId, cols, rows }) => {
    if (typeof clientId !== 'string' || !clientId) return { ok: false, error: 'Missing client id' };
    const t = target && typeof target === 'object' ? target : {};
    let profile;
    try {
      profile = {
        ...Store.normalize({
          host: t.host,
          port: t.port,
          username: t.username,
          authType: t.authType === 'agent' ? 'agent' : 'password',
        }),
        adhoc: true,
      };
    } catch (err) {
      return { ok: false, error: err.message };
    }
    try {
      const id = await sessions.open({ profile, clientId, cols, rows });
      return { ok: true, id, profile };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // Toggling anti-idle for a session that is already open, without touching the
  // saved profile.
  ipcMain.handle('session:antiIdle', (_e, { id, config }) => sessions.setAntiIdle(id, config));

  ipcMain.on('session:write', (_e, { id, data }) => sessions.write(id, data));
  ipcMain.on('session:resize', (_e, { id, cols, rows }) => sessions.resize(id, cols, rows));
  ipcMain.on('session:close', (_e, { id }) => sessions.close(id));
}
