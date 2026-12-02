'use strict';
/* global Terminal, FitAddon, WebLinksAddon */

// Renderer: profile list, tab/terminal lifecycle and the modal dialogs the main
// process asks for. Everything privileged goes through window.api (preload).
//
// A tab outlives its SSH session: when the connection drops the tab keeps the
// scrollback on screen so the output stays readable. Tabs are keyed by an id the
// renderer mints, which the main process echoes back on every session event.

// contextBridge installs window.api as a non-configurable global, so a
// top-level `const api` would be a redeclaration. Alias it under another name.
const bridge = window.api;

const els = {
  app: document.getElementById('app'),
  toolbar: document.getElementById('toolbar'),
  qcForm: document.getElementById('qc-form'),
  qcHost: document.getElementById('qc-host'),
  qcPort: document.getElementById('qc-port'),
  qcUser: document.getElementById('qc-user'),
  qcAuth: document.getElementById('qc-auth'),

  profileList: document.getElementById('profile-list'),
  filter: document.getElementById('filter'),
  btnNew: document.getElementById('btn-new'),
  appVersion: document.getElementById('app-version'),

  tabbar: document.getElementById('tabbar'),
  terminals: document.getElementById('terminals'),
  welcome: document.getElementById('welcome'),
  statusbar: document.getElementById('statusbar'),
  statusText: document.getElementById('status-text'),
  btnAntiIdle: document.getElementById('btn-antiidle'),
  antiIdleInfo: document.getElementById('antiidle-info'),

  editorBackdrop: document.getElementById('editor-backdrop'),
  editorForm: document.getElementById('editor-form'),
  editorTitle: document.getElementById('editor-title'),
  editorError: document.getElementById('editor-error'),
  editorSecrets: document.getElementById('editor-secrets'),
  btnBrowseKey: document.getElementById('btn-browse-key'),
  btnEditorCancel: document.getElementById('btn-editor-cancel'),
  btnEditorDelete: document.getElementById('btn-editor-delete'),

  promptBackdrop: document.getElementById('prompt-backdrop'),
  promptForm: document.getElementById('prompt-form'),
  promptTitle: document.getElementById('prompt-title'),
  promptInstructions: document.getElementById('prompt-instructions'),
  promptFields: document.getElementById('prompt-fields'),
  promptSaveRow: document.getElementById('prompt-save-row'),
  promptSave: document.getElementById('prompt-save'),
  btnPromptCancel: document.getElementById('btn-prompt-cancel'),

  hostkeyBackdrop: document.getElementById('hostkey-backdrop'),
  hostkeyTitle: document.getElementById('hostkey-title'),
  hostkeyBody: document.getElementById('hostkey-body'),
  hostkeyHost: document.getElementById('hostkey-host'),
  hostkeyType: document.getElementById('hostkey-type'),
  hostkeyFp: document.getElementById('hostkey-fp'),
  hostkeyKnown: document.getElementById('hostkey-known'),
  hostkeyPrev: document.getElementById('hostkey-prev'),
  btnHostkeyAccept: document.getElementById('btn-hostkey-accept'),
  btnHostkeyReject: document.getElementById('btn-hostkey-reject'),

  hostsBackdrop: document.getElementById('hosts-backdrop'),
  hostsList: document.getElementById('hosts-list'),
  btnHostsClose: document.getElementById('btn-hosts-close'),

  apBackdrop: document.getElementById('appearance-backdrop'),
  apTheme: document.getElementById('ap-theme'),
  apFont: document.getElementById('ap-font'),
  apSize: document.getElementById('ap-size'),
  apCursor: document.getElementById('ap-cursor'),
  apBlink: document.getElementById('ap-blink'),
  apCopySel: document.getElementById('ap-copysel'),
  apRclick: document.getElementById('ap-rclick'),
  apPreview: document.getElementById('ap-preview'),
  apColorsWrap: document.getElementById('ap-colors-wrap'),
  apColors: document.getElementById('ap-colors'),
  apHistory: document.getElementById('ap-history'),
  apReset: document.getElementById('ap-reset'),

  histBackdrop: document.getElementById('history-backdrop'),
  histSub: document.getElementById('hist-sub'),
  histFilter: document.getElementById('hist-filter'),
  histList: document.getElementById('hist-list'),
  histClear: document.getElementById('hist-clear'),
  histClose: document.getElementById('hist-close'),
  apCancel: document.getElementById('ap-cancel'),
  apSave: document.getElementById('ap-save'),

  cmdForm: document.getElementById('cmd-form'),
  cmdTarget: document.getElementById('cmd-target'),
  cmdInput: document.getElementById('cmd-input'),

  buttonbarList: document.getElementById('buttonbar-list'),
  btnAddButton: document.getElementById('btn-add-button'),
  buttonBackdrop: document.getElementById('button-backdrop'),
  buttonForm: document.getElementById('button-form'),
  buttonTitle: document.getElementById('button-title'),
  buttonError: document.getElementById('button-error'),
  btnButtonDelete: document.getElementById('btn-button-delete'),
  btnButtonCancel: document.getElementById('btn-button-cancel'),

  helpBackdrop: document.getElementById('help-backdrop'),
  helpNav: document.getElementById('help-nav'),
  helpBody: document.getElementById('help-body'),
  helpClose: document.getElementById('help-close'),

  nameBackdrop: document.getElementById('name-backdrop'),
  nameForm: document.getElementById('name-form'),
  nameTitle: document.getElementById('name-title'),
  nameLabel: document.getElementById('name-label'),
  nameInput: document.getElementById('name-input'),
  nameError: document.getElementById('name-error'),
  btnNameCancel: document.getElementById('btn-name-cancel'),
};

const { THEMES, THEME_SLOTS, FONT_CANDIDATES, themeById } = window.MySSHThemes;

/** @type {Map<string, object>} tabs keyed by tab id; the main process echoes
 *  this id back on every data and status event for the session. */
const tabs = new Map();
let activeKey = null;
let profiles = [];
// Folders the user created explicitly; profile folders are added on top.
let folders = [];
let encryptionAvailable = true;
/** Appearance settings, loaded from the main process at startup. */
let settings = null;

// ---------------------------------------------------------------- utilities

function setStatus(message, kind = '') {
  els.statusText.textContent = message;
  els.statusbar.className = `statusbar ${kind}`.trim();
}

function show(el, visible) {
  el.classList.toggle('hidden', !visible);
}

// --------------------------------------------------------------- profiles UI

async function loadProfiles() {
  [profiles, folders] = await Promise.all([bridge.profiles.list(), bridge.folders.list()]);
  refreshFolderList();
  renderProfiles();
}

// Folders are a label on each profile, so the tree is derived here rather than
// stored. Collapse state is a local UI preference and stays in localStorage.
const COLLAPSED_KEY = 'myssh.collapsedFolders';

function loadCollapsed() {
  try {
    const raw = window.localStorage.getItem(COLLAPSED_KEY);
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

function saveCollapsed() {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsedFolders]));
  } catch {
    // private mode or blocked storage: collapse state just will not persist
  }
}

const collapsedFolders = loadCollapsed();

function buildTree(list, extraFolders = []) {
  const root = { name: '', path: '', folders: new Map(), profiles: [] };
  const walk = (path) => {
    let node = root;
    for (const part of path ? path.split('/') : []) {
      if (!node.folders.has(part)) {
        node.folders.set(part, {
          name: part,
          path: node.path ? `${node.path}/${part}` : part,
          folders: new Map(),
          profiles: [],
        });
      }
      node = node.folders.get(part);
    }
    return node;
  };
  for (const path of extraFolders) walk(path);
  for (const profile of list) walk(profile.folder).profiles.push(profile);
  return root;
}

function countProfiles(node) {
  let total = node.profiles.length;
  for (const child of node.folders.values()) total += countProfiles(child);
  return total;
}

function folderRow(folder, depth) {
  const li = document.createElement('li');
  li.className = 'folder';
  li.style.paddingLeft = `${8 + depth * 12}px`;

  const caret = document.createElement('span');
  caret.className = 'caret';
  caret.textContent = collapsedFolders.has(folder.path) ? '▸' : '▾';

  const name = document.createElement('span');
  name.className = 'folder-name';
  name.textContent = folder.name;

  const count = document.createElement('span');
  count.className = 'folder-count';
  count.textContent = String(countProfiles(folder));

  li.append(caret, name, count);
  li.addEventListener('contextmenu', (event) => folderMenu(event, li, folder.path));
  li.addEventListener('click', () => {
    if (collapsedFolders.has(folder.path)) collapsedFolders.delete(folder.path);
    else collapsedFolders.add(folder.path);
    saveCollapsed();
    renderProfiles();
  });
  return li;
}

function profileRow(profile, depth, { showFolder = false } = {}) {
  const li = document.createElement('li');
  li.className = 'profile';
  li.style.paddingLeft = `${8 + depth * 12}px`;

  const main = document.createElement('div');
  main.className = 'profile-main';

  const name = document.createElement('div');
  name.className = 'profile-name';
  name.textContent = profile.name;

  const sub = document.createElement('div');
  sub.className = 'profile-sub';
  const authLabel =
    profile.authType === 'key' ? 'key' : profile.authType === 'agent' ? 'agent' : 'password';
  const where = showFolder && profile.folder ? `${profile.folder} · ` : '';
  sub.textContent = `${where}${profile.username}@${profile.host}:${profile.port} · ${authLabel}`;

  main.append(name, sub);

  const actions = document.createElement('div');
  actions.className = 'profile-actions';

  const connect = document.createElement('button');
  connect.type = 'button';
  connect.className = 'btn btn-primary btn-sm';
  connect.textContent = 'Connect';
  connect.addEventListener('click', () => openSession(profile));

  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'btn btn-ghost btn-sm';
  edit.textContent = 'Edit';
  edit.addEventListener('click', () => openEditor(profile));

  actions.append(connect, edit);
  li.append(main, actions);
  li.addEventListener('dblclick', () => openSession(profile));
  li.addEventListener('contextmenu', (event) => profileMenu(event, li, profile));
  return li;
}

function renderNode(node, depth, into) {
  const folders = [...node.folders.values()].sort((a, b) => a.name.localeCompare(b.name));
  for (const folder of folders) {
    into.append(folderRow(folder, depth));
    if (!collapsedFolders.has(folder.path)) renderNode(folder, depth + 1, into);
  }
  for (const profile of node.profiles) into.append(profileRow(profile, depth));
}

function renderProfiles() {
  const needle = els.filter.value.trim().toLowerCase();
  els.profileList.replaceChildren();

  if (profiles.length === 0 && folders.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty small';
    li.textContent = 'No profiles yet';
    els.profileList.append(li);
    return;
  }

  // While filtering, folders only get in the way: show a flat list of hits and
  // name each one's folder in its subtitle instead.
  if (needle) {
    const hits = profiles.filter((p) =>
      `${p.name} ${p.folder} ${p.username}@${p.host}`.toLowerCase().includes(needle)
    );
    if (hits.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty small';
      li.textContent = 'No match';
      els.profileList.append(li);
      return;
    }
    for (const profile of hits) {
      els.profileList.append(profileRow(profile, 0, { showFolder: true }));
    }
    return;
  }

  renderNode(buildTree(profiles, folders), 0, els.profileList);
}

function refreshFolderList() {
  const paths = new Set();
  for (const folder of [...folders, ...profiles.map((p) => p.folder)]) {
    const parts = folder ? folder.split('/') : [];
    for (let i = 1; i <= parts.length; i += 1) paths.add(parts.slice(0, i).join('/'));
  }
  const list = document.getElementById('folder-list');
  list.replaceChildren();
  for (const path of [...paths].sort()) {
    const opt = document.createElement('option');
    opt.value = path;
    list.append(opt);
  }
}

els.filter.addEventListener('input', renderProfiles);

// ------------------------------------------------------- sidebar context menu
// Right-click on a session, a folder or the empty part of the list. The menu
// itself is native (menu:popup); the row stays highlighted while it is open.

async function popupMenu(event, row, items) {
  event.preventDefault();
  event.stopPropagation();
  if (row) row.classList.add('context-target');
  try {
    return await bridge.menu.popup(items);
  } finally {
    if (row) row.classList.remove('context-target');
  }
}

async function profileMenu(event, row, profile) {
  const choice = await popupMenu(event, row, [
    { id: 'connect', label: 'Connect' },
    { id: 'edit', label: 'Edit...' },
    { id: 'rename', label: 'Rename...' },
    { id: 'duplicate', label: 'Duplicate' },
    { type: 'separator' },
    { id: 'delete', label: 'Delete' },
  ]);
  if (choice === 'connect') openSession(profile);
  else if (choice === 'edit') openEditor(profile);
  else if (choice === 'rename') promptRenameProfile(profile);
  else if (choice === 'duplicate') duplicateProfile(profile);
  else if (choice === 'delete') confirmDeleteProfile(profile);
}

async function folderMenu(event, row, path) {
  const choice = await popupMenu(event, row, [
    { id: 'new-session', label: 'New Session...' },
    { id: 'new-folder', label: 'New Folder...' },
    { type: 'separator' },
    { id: 'rename', label: 'Rename...' },
    { id: 'delete', label: 'Delete' },
  ]);
  if (choice === 'new-session') openEditor(null, { folder: path });
  else if (choice === 'new-folder') promptNewFolder(path);
  else if (choice === 'rename') promptRenameFolder(path);
  else if (choice === 'delete') confirmDeleteFolder(path);
}

els.profileList.addEventListener('contextmenu', async (event) => {
  const choice = await popupMenu(event, null, [
    { id: 'new-session', label: 'New Session...' },
    { id: 'new-folder', label: 'New Folder...' },
  ]);
  if (choice === 'new-session') openEditor(null);
  else if (choice === 'new-folder') promptNewFolder('');
});

// Open tabs hold their own copy of the profile; pick up a rename or a moved
// folder without reconnecting. Quick-connect tabs have no stored profile.
function refreshOpenTabs() {
  for (const tab of tabs.values()) {
    const fresh = profiles.find((p) => p.id === tab.profile.id);
    if (!fresh) continue;
    tab.profile = fresh;
    tab.tabEl.querySelector('.tab-title').textContent = fresh.name;
  }
}

function isUnderFolder(folder, root) {
  return folder === root || folder.startsWith(`${root}/`);
}

// Collapse state is keyed by path, so it has to follow a renamed folder.
function moveCollapsed(from, to) {
  for (const key of [...collapsedFolders]) {
    if (!isUnderFolder(key, from)) continue;
    collapsedFolders.delete(key);
    if (to !== null) collapsedFolders.add(to + key.slice(from.length));
  }
  saveCollapsed();
}

function promptNewFolder(parent) {
  askName({
    title: 'New folder',
    label: parent ? `Folder name (inside ${parent})` : 'Folder name',
    submit: async (name) => {
      if (!name || name.includes('/')) return 'Enter a name without "/"';
      const result = await bridge.folders.add(parent ? `${parent}/${name}` : name);
      if (!result.ok) return result.error;
      if (parent) moveCollapsed(parent, null);
      await loadProfiles();
      setStatus(`Created folder "${result.folder}"`, 'ok');
      return null;
    },
  });
}

function promptRenameFolder(path) {
  const current = path.split('/').pop();
  askName({
    title: 'Rename folder',
    label: 'Folder name',
    value: current,
    submit: async (name) => {
      if (name === current) return null;
      const result = await bridge.folders.rename(path, name);
      if (!result.ok) return result.error;
      moveCollapsed(path, result.folder);
      await loadProfiles();
      refreshOpenTabs();
      setStatus(`Renamed folder to "${result.folder}"`, 'ok');
      return null;
    },
  });
}

async function confirmDeleteFolder(path) {
  const count = profiles.filter((p) => isUnderFolder(p.folder, path)).length;
  const message = count
    ? `Delete folder "${path}" and the ${count} session(s) in it, together with their stored secrets and command history?`
    : `Delete folder "${path}"?`;
  if (!window.confirm(message)) return;
  const result = await bridge.folders.remove(path);
  moveCollapsed(path, null);
  await loadProfiles();
  setStatus(
    result.removed ? `Deleted folder "${path}" and ${result.removed} session(s)` : `Deleted folder "${path}"`
  );
}

function promptRenameProfile(profile) {
  askName({
    title: 'Rename session',
    label: 'Session name',
    value: profile.name,
    submit: async (name) => {
      if (!name) return 'Enter a name';
      if (name === profile.name) return null;
      const result = await bridge.profiles.save({ ...profile, name });
      if (!result.ok) return result.error;
      await loadProfiles();
      refreshOpenTabs();
      setStatus(`Renamed session to "${result.profile.name}"`, 'ok');
      return null;
    },
  });
}

// Copies the settings only. Stored secrets are keyed by profile id and stay
// with the original, so the copy asks for its password on first connect.
async function duplicateProfile(profile) {
  const result = await bridge.profiles.save({
    ...profile,
    id: undefined,
    name: `${profile.name} (copy)`,
  });
  if (!result.ok) {
    setStatus(result.error, 'error');
    return;
  }
  await loadProfiles();
  setStatus(`Duplicated as "${result.profile.name}" (stored secrets are not copied)`, 'ok');
}

async function confirmDeleteProfile(profile) {
  if (!window.confirm(`Delete profile "${profile.name}" and any stored secrets?`)) return false;
  await bridge.profiles.remove(profile.id);
  await loadProfiles();
  setStatus('Profile deleted');
  return true;
}

// ---------------------------------------------------------- name prompt
// A one-line dialog for folder and session names. `submit` returns an error
// message to keep the dialog open, or null to close it.

let nameSubmit = null;
let nameBusy = false;

function askName({ title, label, value = '', submit }) {
  els.nameTitle.textContent = title;
  els.nameLabel.textContent = label;
  els.nameInput.value = value;
  show(els.nameError, false);
  nameSubmit = submit;
  show(els.nameBackdrop, true);
  els.nameInput.focus();
  els.nameInput.select();
}

function closeNamePrompt() {
  show(els.nameBackdrop, false);
  nameSubmit = null;
}

els.nameForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!nameSubmit || nameBusy) return;
  nameBusy = true;
  try {
    const error = await nameSubmit(els.nameInput.value.trim());
    if (error) {
      els.nameError.textContent = error;
      show(els.nameError, true);
    } else {
      closeNamePrompt();
    }
  } finally {
    nameBusy = false;
  }
});

els.btnNameCancel.addEventListener('click', closeNamePrompt);

// ------------------------------------------------------------ profile editor

let editingId = null;

function openEditor(profile, { folder = '' } = {}) {
  editingId = profile ? profile.id : null;
  els.editorTitle.textContent = profile ? 'Edit profile' : 'New profile';
  show(els.editorError, false);
  show(els.btnEditorDelete, Boolean(profile));

  const f = els.editorForm;
  f.name.value = profile ? profile.name : '';
  f.folder.value = profile ? profile.folder : folder;
  f.host.value = profile ? profile.host : '';
  f.port.value = profile ? profile.port : 22;
  f.username.value = profile ? profile.username : '';
  f.authType.value = profile ? profile.authType : 'key';
  f.keyPath.value = profile ? profile.keyPath : '';
  f.initialCommand.value = profile ? profile.initialCommand : '';

  fillThemeSelect(f.themeName, { includeInherit: true, includeCustom: true });
  f.themeName.value = (profile && profile.themeName) || '';

  const idle = (profile && profile.antiIdle) || {};
  f.antiIdleEnabled.checked = Boolean(idle.enabled);
  f.antiIdleInterval.value = idle.intervalSec || 120;
  f.antiIdlePayload.value = idle.payload || 'null';
  f.antiIdleCustom.value = idle.custom || '';

  const stored = [];
  if (profile && profile.hasStoredPassword) stored.push('password');
  if (profile && profile.hasStoredPassphrase) stored.push('key passphrase');
  if (stored.length > 0) {
    els.editorSecrets.textContent = `A stored ${stored.join(' and ')} exists for this profile. Use Delete to remove the profile together with its secrets.`;
  } else if (!encryptionAvailable) {
    els.editorSecrets.textContent =
      'OS credential encryption is unavailable, so secrets cannot be remembered on this machine.';
  }
  show(els.editorSecrets, stored.length > 0 || !encryptionAvailable);

  syncAuthFields();
  syncAntiIdleFields();
  show(els.editorBackdrop, true);
  f.host.focus();
}

function closeEditor() {
  show(els.editorBackdrop, false);
  editingId = null;
}

function syncAuthFields() {
  const type = els.editorForm.authType.value;
  for (const el of els.editorForm.querySelectorAll('[data-when]')) {
    show(el, el.dataset.when === type);
  }
}

function syncAntiIdleFields() {
  const f = els.editorForm;
  const on = f.antiIdleEnabled.checked;
  for (const el of f.querySelectorAll('[data-anti]')) {
    const custom = el.hasAttribute('data-anti-custom');
    show(el, on && (!custom || f.antiIdlePayload.value === 'custom'));
  }
}

els.editorForm.authType.addEventListener('change', syncAuthFields);
els.editorForm.antiIdleEnabled.addEventListener('change', syncAntiIdleFields);
els.editorForm.antiIdlePayload.addEventListener('change', syncAntiIdleFields);
els.btnNew.addEventListener('click', () => openEditor(null));
els.btnEditorCancel.addEventListener('click', closeEditor);

els.btnBrowseKey.addEventListener('click', async () => {
  const picked = await bridge.dialog.pickPrivateKey();
  if (picked) els.editorForm.keyPath.value = picked;
});

els.editorForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const f = els.editorForm;
  const payload = {
    id: editingId || undefined,
    name: f.name.value,
    folder: f.folder.value,
    host: f.host.value,
    port: f.port.value,
    username: f.username.value,
    authType: f.authType.value,
    keyPath: f.keyPath.value,
    initialCommand: f.initialCommand.value,
    themeName: f.themeName.value,
    antiIdle: {
      enabled: f.antiIdleEnabled.checked,
      intervalSec: f.antiIdleInterval.value,
      payload: f.antiIdlePayload.value,
      custom: f.antiIdleCustom.value,
    },
  };

  if (payload.authType === 'key' && !payload.keyPath.trim()) {
    els.editorError.textContent = 'Select a private key file, or switch the authentication method.';
    show(els.editorError, true);
    return;
  }

  const result = await bridge.profiles.save(payload);
  if (!result.ok) {
    els.editorError.textContent = result.error;
    show(els.editorError, true);
    return;
  }
  closeEditor();
  await loadProfiles();

  // Open tabs hold their own copy of the profile; refresh them so a changed
  // theme or anti-idle setting is visible without reconnecting.
  for (const tab of tabs.values()) {
    if (tab.profile.id === result.profile.id) tab.profile = result.profile;
  }
  applyAppearance();

  setStatus(`Saved profile "${result.profile.name}"`, 'ok');
});

els.btnEditorDelete.addEventListener('click', async () => {
  const profile = profiles.find((p) => p.id === editingId);
  if (profile && (await confirmDeleteProfile(profile))) closeEditor();
});

// -------------------------------------------------------------- modal queue
// Several sessions can ask for something at once; show one dialog at a time.

const modalQueue = [];
let modalBusy = false;

function enqueueModal(task) {
  modalQueue.push(task);
  drainModals();
}

function drainModals() {
  if (modalBusy) return;
  const next = modalQueue.shift();
  if (!next) return;
  modalBusy = true;
  next(() => {
    modalBusy = false;
    drainModals();
  });
}

// ------------------------------------------------------------ host key modal

bridge.ui.onHostKeyRequest((info) => {
  enqueueModal((done) => {
    const changed = info.reason === 'changed';
    els.hostkeyTitle.textContent = changed ? 'Host key CHANGED' : 'Unknown host key';
    els.hostkeyBody.textContent = changed
      ? 'The key this server presents differs from the one stored earlier. That happens after a server rebuild, but it is also what a man-in-the-middle attack looks like. Only continue if you know why it changed.'
      : 'This host has not been seen before. Verify the fingerprint through a trusted channel before accepting it.';
    els.hostkeyHost.textContent = `${info.host}:${info.port}`;
    els.hostkeyType.textContent = info.keyType;
    els.hostkeyFp.textContent = info.fingerprint;
    els.hostkeyPrev.textContent = info.knownFingerprint
      ? `${info.knownFingerprint} (${info.knownKeyType})`
      : '';
    show(els.hostkeyKnown, changed);
    show(els.hostkeyBackdrop, true);
    els.btnHostkeyReject.focus();

    const finish = (accepted) => {
      show(els.hostkeyBackdrop, false);
      els.btnHostkeyAccept.removeEventListener('click', accept);
      els.btnHostkeyReject.removeEventListener('click', reject);
      bridge.ui.answer(info.requestId, accepted);
      done();
    };
    const accept = () => finish(true);
    const reject = () => finish(false);

    els.btnHostkeyAccept.addEventListener('click', accept);
    els.btnHostkeyReject.addEventListener('click', reject);
  });
});

// ----------------------------------------------------------- credential modal

bridge.ui.onPromptRequest((info) => {
  enqueueModal((done) => {
    els.promptTitle.textContent = info.profileName
      ? `${info.title} — ${info.profileName}`
      : info.title;
    els.promptInstructions.textContent = info.instructions || '';
    show(els.promptInstructions, Boolean(info.instructions));

    els.promptFields.replaceChildren();
    const inputs = [];
    for (const [i, p] of info.prompts.entries()) {
      const label = document.createElement('label');
      label.className = 'prompt-field';
      const caption = document.createElement('span');
      caption.textContent = p.prompt;
      const input = document.createElement('input');
      input.type = p.echo ? 'text' : 'password';
      input.autocomplete = 'off';
      label.append(caption, input);
      els.promptFields.append(label);
      inputs.push(input);
      if (i === 0) setTimeout(() => input.focus(), 0);
    }

    els.promptSave.checked = false;
    show(els.promptSaveRow, Boolean(info.offerSave) && encryptionAvailable);
    show(els.promptBackdrop, true);

    const finish = (value) => {
      show(els.promptBackdrop, false);
      els.promptForm.removeEventListener('submit', onSubmit);
      els.btnPromptCancel.removeEventListener('click', onCancel);
      els.promptFields.replaceChildren();
      bridge.ui.answer(info.requestId, value);
      done();
    };

    const onSubmit = (event) => {
      event.preventDefault();
      finish({ values: inputs.map((el) => el.value), save: els.promptSave.checked });
    };
    const onCancel = () => finish(null);

    els.promptForm.addEventListener('submit', onSubmit);
    els.btnPromptCancel.addEventListener('click', onCancel);
  });
});

// -------------------------------------------------------- known hosts manager

async function openKnownHosts() {
  const hosts = await bridge.hostKeys.list();
  els.hostsList.replaceChildren();

  if (hosts.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty small';
    empty.textContent = 'No host keys trusted yet';
    els.hostsList.append(empty);
  }

  for (const host of hosts) {
    const row = document.createElement('div');
    row.className = 'host-row';

    const main = document.createElement('div');
    main.className = 'host-main';
    const title = document.createElement('div');
    title.textContent = host.hostId;
    const fp = document.createElement('div');
    fp.className = 'mono muted';
    fp.textContent = `${host.keyType} ${host.fingerprint}`;
    main.append(title, fp);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn btn-danger btn-sm';
    remove.textContent = 'Forget';
    remove.addEventListener('click', async () => {
      await bridge.hostKeys.remove(host.hostId);
      await openKnownHosts();
    });

    row.append(main, remove);
    els.hostsList.append(row);
  }

  show(els.hostsBackdrop, true);
}

els.btnHostsClose.addEventListener('click', () => show(els.hostsBackdrop, false));

// ----------------------------------------------------------------- appearance

function fontStack(family) {
  return `"${family}", Consolas, "Courier New", monospace`;
}

// A profile may pin its own theme; otherwise the global setting wins.
function themeForProfile(profile) {
  const name = (profile && profile.themeName) || settings.themeName;
  if (name === 'custom') return settings.customTheme || themeById('midnight').theme;
  return themeById(name).theme;
}

function terminalOptions(profile) {
  return {
    theme: themeForProfile(profile),
    fontFamily: fontStack(settings.fontFamily),
    fontSize: settings.fontSize,
    cursorStyle: settings.cursorStyle,
    cursorBlink: settings.cursorBlink,
  };
}

function applyAppearance() {
  for (const tab of tabs.values()) {
    Object.assign(tab.term.options, terminalOptions(tab.profile));
    if (!tab.pane.classList.contains('hidden')) safeFit(tab);
  }
  paintPaneBackground();
}

// Keeps the padding around the terminal grid the same colour as the terminal.
function paintPaneBackground() {
  const tab = tabs.get(activeKey);
  const theme = themeForProfile(tab ? tab.profile : null);
  document.documentElement.style.setProperty('--term-bg', theme.background);
  els.terminals.style.background = theme.background;
}

function availableFonts() {
  const found = FONT_CANDIDATES.filter((name) => {
    try {
      return document.fonts.check(`12px "${name}"`);
    } catch {
      return false;
    }
  });
  // Always keep whatever is configured, even if the check says it is missing.
  if (settings && settings.fontFamily && !found.includes(settings.fontFamily)) {
    found.unshift(settings.fontFamily);
  }
  return found.length > 0 ? found : ['Consolas'];
}

function fillThemeSelect(select, { includeInherit, includeCustom }) {
  select.replaceChildren();
  if (includeInherit) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'Use global setting';
    select.append(opt);
  }
  for (const t of THEMES) {
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = t.name;
    select.append(opt);
  }
  if (includeCustom) {
    const opt = document.createElement('option');
    opt.value = 'custom';
    opt.textContent = 'Custom colours';
    select.append(opt);
  }
}

// --- appearance dialog -----------------------------------------------------

// Edited in place and only committed to the main process on Save.
let draft = null;

function openAppearance() {
  draft = {
    ...settings,
    customTheme: { ...(settings.customTheme || themeById(settings.themeName).theme) },
  };

  fillThemeSelect(els.apTheme, { includeInherit: false, includeCustom: true });
  els.apTheme.value = draft.themeName;

  els.apFont.replaceChildren();
  for (const name of availableFonts()) {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    els.apFont.append(opt);
  }
  els.apFont.value = draft.fontFamily;

  els.apSize.value = draft.fontSize;
  els.apCursor.value = draft.cursorStyle;
  els.apBlink.checked = draft.cursorBlink;
  els.apCopySel.checked = draft.copyOnSelect;
  els.apRclick.checked = draft.rightClickPaste;
  els.apHistory.checked = draft.saveCommandHistory;

  renderSwatches();
  renderPreview();
  show(els.apBackdrop, true);
}

function draftTheme() {
  return draft.themeName === 'custom' ? draft.customTheme : themeById(draft.themeName).theme;
}

function renderSwatches() {
  show(els.apColorsWrap, draft.themeName === 'custom');
  if (draft.themeName !== 'custom') return;

  els.apColors.replaceChildren();
  for (const slot of THEME_SLOTS) {
    const label = document.createElement('label');
    label.className = 'swatch';
    const input = document.createElement('input');
    input.type = 'color';
    input.value = draft.customTheme[slot.key] || '#000000';
    input.addEventListener('input', () => {
      draft.customTheme[slot.key] = input.value;
      renderPreview();
    });
    const caption = document.createElement('span');
    caption.textContent = slot.label;
    label.append(input, caption);
    els.apColors.append(label);
  }
}

function renderPreview() {
  const theme = draftTheme();
  const box = els.apPreview;
  box.replaceChildren();
  box.style.background = theme.background;
  box.style.color = theme.foreground;
  box.style.fontFamily = fontStack(els.apFont.value || draft.fontFamily);
  box.style.fontSize = `${els.apSize.value || draft.fontSize}px`;

  const line = (parts) => {
    const div = document.createElement('div');
    for (const [text, color, bold] of parts) {
      const span = document.createElement('span');
      span.textContent = text;
      if (color) span.style.color = theme[color] || color;
      if (bold) span.style.fontWeight = '700';
      div.append(span);
    }
    box.append(div);
  };

  line([
    ['deploy@prod', 'brightGreen', true],
    [':', 'foreground'],
    ['~/srv', 'brightBlue', true],
    ['$ ', 'foreground'],
    ['git status', 'foreground'],
  ]);
  line([['On branch ', 'foreground'], ['main', 'brightCyan']]);
  line([['  modified:   ', 'foreground'], ['src/server.js', 'red']]);
  line([['  new file:   ', 'foreground'], ['src/routes.js', 'green']]);
  line([
    ['warning: ', 'yellow'],
    ['2 commits behind origin/main', 'foreground'],
  ]);
  line([
    ['한글 표시 확인 ', 'foreground'],
    ['█', 'cursor'],
  ]);
}

els.apCancel.addEventListener('click', () => show(els.apBackdrop, false));

els.apTheme.addEventListener('change', () => {
  const previous = draft.themeName;
  draft.themeName = els.apTheme.value;
  // Switching into Custom seeds the pickers from the preset just left behind,
  // so tweaking an existing theme does not start from black.
  if (draft.themeName === 'custom' && previous !== 'custom') {
    draft.customTheme = { ...themeById(previous).theme };
  }
  renderSwatches();
  renderPreview();
});

for (const el of [els.apFont, els.apSize]) {
  el.addEventListener('input', renderPreview);
}

els.apReset.addEventListener('click', () => {
  draft = {
    themeName: 'midnight',
    fontFamily: availableFonts()[0],
    fontSize: 13,
    cursorStyle: 'block',
    cursorBlink: true,
    copyOnSelect: true,
    rightClickPaste: true,
    saveCommandHistory: true,
    customTheme: { ...themeById('midnight').theme },
  };
  els.apTheme.value = draft.themeName;
  els.apFont.value = draft.fontFamily;
  els.apSize.value = draft.fontSize;
  els.apCursor.value = draft.cursorStyle;
  els.apBlink.checked = draft.cursorBlink;
  els.apCopySel.checked = draft.copyOnSelect;
  els.apRclick.checked = draft.rightClickPaste;
  els.apHistory.checked = draft.saveCommandHistory;
  renderSwatches();
  renderPreview();
});

els.apSave.addEventListener('click', async () => {
  settings = await bridge.settings.save({
    // Keep settings this dialog does not edit (view toggles), or saving
    // appearance would reset them to their defaults.
    ...settings,
    themeName: els.apTheme.value,
    fontFamily: els.apFont.value,
    fontSize: els.apSize.value,
    cursorStyle: els.apCursor.value,
    cursorBlink: els.apBlink.checked,
    copyOnSelect: els.apCopySel.checked,
    rightClickPaste: els.apRclick.checked,
    saveCommandHistory: els.apHistory.checked,
    customTheme: draft.customTheme,
  });
  show(els.apBackdrop, false);
  applyAppearance();
  setStatus('Appearance saved', 'ok');
});

// ------------------------------------------------------------ command history
//
// We only ever see raw keystrokes, so the "command" is reconstructed from what
// the user types and committed on Enter. Three guards keep the result honest:
//
//   * an escape sequence or Tab means the shell rewrote the line (arrow-key
//     recall, completion) and our copy no longer matches what will run;
//   * the alternate screen buffer means a full-screen app (vim, htop) has the
//     keyboard, not a shell prompt;
//   * the tail of the line must actually be echoed on screen. A hidden prompt
//     such as `sudo` asking for a password echoes nothing, so it is dropped
//     instead of being written to disk.

function trackTyping(tab, data) {
  if (!settings.saveCommandHistory) return;

  // Arrow keys, history recall, completion: stop trusting the buffer.
  if (data.includes('')) {
    tab.typedUnreliable = true;
    return;
  }

  for (const ch of data) {
    const code = ch.codePointAt(0);
    if (ch === '\r' || ch === '\n') {
      commitTypedLine(tab);
    } else if (ch === '' || ch === '\b') {
      tab.typed = tab.typed.slice(0, -1);
    } else if (code === 0x15 || code === 0x03 || code === 0x04) {
      // Ctrl+U, Ctrl+C, Ctrl+D all abandon the line.
      tab.typed = '';
      tab.typedUnreliable = false;
    } else if (ch === '\t') {
      tab.typedUnreliable = true;
    } else if (code >= 0x20) {
      tab.typed += ch;
    }
  }
}

function isEchoedOnScreen(tab, typed) {
  const buffer = tab.term.buffer.active;
  const line = buffer.getLine(buffer.baseY + buffer.cursorY);
  if (!line) return false;
  // A long command wraps, and the cursor sits on the last visual row, so match
  // on the tail rather than the whole string.
  const tail = typed.slice(-20);
  return line.translateToString(true).includes(tail);
}

function commitTypedLine(tab) {
  const typed = tab.typed.trim();
  const unreliable = tab.typedUnreliable;
  tab.typed = '';
  tab.typedUnreliable = false;

  if (unreliable || typed.length < 2) return;
  // A quick-connect profile is gone once the tab closes; history filed under
  // its throwaway id could never be shown again.
  if (tab.profile.adhoc) return;
  if (tab.term.buffer.active.type !== 'normal') return;
  if (!isEchoedOnScreen(tab, typed)) return;

  bridge.history.add(tab.profile.id, typed);
}

// --- history palette -------------------------------------------------------

let histEntries = [];
let histTab = null;
let histIndex = 0;

async function openHistory() {
  const tab = tabs.get(activeKey);
  if (!tab) {
    setStatus('Open a session first to see its history');
    return;
  }
  if (tab.profile.adhoc) {
    setStatus('Quick-connect sessions keep no history; save the host as a profile for that');
    return;
  }
  histTab = tab;
  histEntries = await bridge.history.list(tab.profile.id);
  els.histSub.textContent = `${tab.profile.name} · ${histEntries.length} commands`;
  els.histFilter.value = '';
  histIndex = 0;
  renderHistory();
  show(els.histBackdrop, true);
  els.histFilter.focus();
}

function visibleHistory() {
  const needle = els.histFilter.value.trim().toLowerCase();
  return needle ? histEntries.filter((c) => c.toLowerCase().includes(needle)) : histEntries;
}

function renderHistory() {
  const rows = visibleHistory();
  els.histList.replaceChildren();

  if (rows.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty small';
    empty.textContent = histEntries.length === 0 ? 'Nothing recorded yet' : 'No match';
    els.histList.append(empty);
    return;
  }

  rows.forEach((command, i) => {
    const row = document.createElement('div');
    row.className = i === histIndex ? 'hist-row active' : 'hist-row';

    const idx = document.createElement('span');
    idx.className = 'idx';
    idx.textContent = String(i + 1);

    const cmd = document.createElement('span');
    cmd.className = 'cmd';
    cmd.textContent = command;

    row.append(idx, cmd);
    row.addEventListener('click', () => insertHistory(command));
    els.histList.append(row);
  });
}

function insertHistory(command) {
  show(els.histBackdrop, false);
  if (!histTab || !histTab.sessionId) return;
  bridge.session.write(histTab.sessionId, command);
  // The text bypassed onData, so seed the tracker by hand: that keeps editing
  // and re-running the recalled command recorded correctly.
  histTab.typed = command;
  histTab.typedUnreliable = false;
  histTab.term.focus();
}

els.histFilter.addEventListener('input', () => {
  histIndex = 0;
  renderHistory();
});

els.histFilter.addEventListener('keydown', (event) => {
  const rows = visibleHistory();
  if (event.key === 'ArrowDown') {
    histIndex = Math.min(rows.length - 1, histIndex + 1);
    renderHistory();
    event.preventDefault();
  } else if (event.key === 'ArrowUp') {
    histIndex = Math.max(0, histIndex - 1);
    renderHistory();
    event.preventDefault();
  } else if (event.key === 'Enter') {
    if (rows[histIndex]) insertHistory(rows[histIndex]);
    event.preventDefault();
  }
});

els.histClose.addEventListener('click', () => show(els.histBackdrop, false));

els.histClear.addEventListener('click', async () => {
  if (!histTab) return;
  if (!window.confirm(`Clear the recorded commands for "${histTab.profile.name}"?`)) return;
  await bridge.history.clear(histTab.profile.id);
  histEntries = [];
  renderHistory();
  els.histSub.textContent = `${histTab.profile.name} · 0 commands`;
});

// ------------------------------------------------------------------ terminals

function createTab(profile) {
  const pane = document.createElement('div');
  pane.className = 'term-pane hidden';
  const mount = document.createElement('div');
  pane.append(mount);
  els.terminals.append(pane);

  const term = new Terminal({
    ...terminalOptions(profile),
    scrollback: 5000,
    allowProposedApi: true,
  });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  term.loadAddon(new WebLinksAddon.WebLinksAddon());
  term.open(mount);

  const tabEl = document.createElement('div');
  tabEl.className = 'tab';
  const dot = document.createElement('span');
  dot.className = 'tab-dot connecting';
  const title = document.createElement('span');
  title.className = 'tab-title';
  title.textContent = profile.name;
  const idleMark = document.createElement('span');
  idleMark.className = 'tab-idle hidden';
  idleMark.textContent = '●';
  idleMark.title = 'Anti-idle is running for this session';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'tab-close';
  close.textContent = '×';
  close.title = 'Close tab (Ctrl+Shift+W)';
  tabEl.append(dot, title, idleMark, close);
  els.tabbar.append(tabEl);

  const tab = {
    key: crypto.randomUUID(),
    sessionId: null,
    profile,
    term,
    fit,
    pane,
    tabEl,
    dot,
    idleMark,
    status: 'connecting',
    lastMessage: '',
    antiIdle: null,
    observer: null,
    // Reconstructed command line, for the history feature.
    typed: '',
    typedUnreliable: false,
  };

  tabs.set(tab.key, tab);

  tabEl.addEventListener('click', (event) => {
    if (event.target === close) return;
    activateTab(tab.key);
  });
  close.addEventListener('click', () => closeTab(tab));

  term.onData((data) => {
    if (tab.sessionId) bridge.session.write(tab.sessionId, data);
    trackTyping(tab, data);
  });

  term.onResize(({ cols, rows }) => {
    if (tab.sessionId) bridge.session.resize(tab.sessionId, cols, rows);
  });

  term.attachCustomKeyEventHandler(handleTerminalKey);

  // PuTTY mouse habits: finishing a drag copies the selection, right-click
  // pastes. Both are settings, since neither is what a browser normally does.
  pane.addEventListener('mouseup', (event) => {
    if (event.button !== 0 || !settings.copyOnSelect) return;
    const selection = term.getSelection();
    if (selection) bridge.clipboard.write(selection);
  });

  pane.addEventListener('contextmenu', (event) => {
    if (!settings.rightClickPaste) return;
    event.preventDefault();
    pasteInto(tab);
  });

  // Keep the terminal grid in sync with its pane. Only a visible pane has a
  // usable size, so hidden panes are refitted when they become active.
  tab.observer = new ResizeObserver(() => {
    if (!tab.pane.classList.contains('hidden')) safeFit(tab);
  });
  tab.observer.observe(pane);

  return tab;
}

function safeFit(tab) {
  try {
    tab.fit.fit();
  } catch {
    // pane is not laid out yet
  }
}

async function pasteInto(tab) {
  if (!tab.sessionId) return;
  const text = await bridge.clipboard.read();
  if (text) bridge.session.write(tab.sessionId, text);
}

// Returning false only tells xterm to keep its hands off the key: it leaves the
// DOM event alone, so without this the key would still bubble to the
// window-level listener and any shortcut both of them know would fire twice.
function claimKey(event) {
  event.preventDefault();
  event.stopPropagation();
  return false;
}

// Ctrl+Shift+<key> shortcuts, by action name. The native menu shows these
// same keys but leaves the handling to us, so this table is the only place a
// shortcut is bound.
const SHORTCUTS = {
  q: 'quick-connect',
  n: 'new-profile',
  c: 'copy',
  v: 'paste',
  w: 'close-tab',
  r: 'reconnect',
  h: 'history',
  k: 'command-window',
};

// The subset that must also work when the terminal does not have focus (the
// sidebar, an empty window). The rest act on a terminal and only make sense
// from inside one.
const GLOBAL_SHORTCUTS = new Set([
  'quick-connect',
  'new-profile',
  'command-window',
  'next-tab',
  'prev-tab',
]);

function shortcutFor(event) {
  if (event.ctrlKey && event.key === 'Tab') return event.shiftKey ? 'prev-tab' : 'next-tab';
  if (!event.ctrlKey || !event.shiftKey || event.altKey) return null;
  return SHORTCUTS[event.key.toLowerCase()] || null;
}

function handleTerminalKey(event) {
  if (event.type !== 'keydown') return true;
  const action = shortcutFor(event);
  if (!action) return true;
  runAction(action);
  return claimKey(event);
}

function activateTab(key) {
  if (!tabs.has(key)) return;
  activeKey = key;
  for (const tab of tabs.values()) {
    const active = tab.key === key;
    tab.pane.classList.toggle('hidden', !active);
    tab.tabEl.classList.toggle('active', active);
    if (active) {
      safeFit(tab);
      tab.term.focus();
      setStatus(tab.lastMessage || tab.profile.name, tab.status === 'error' ? 'error' : '');
      renderAntiIdle(tab);
    }
  }
  paintPaneBackground();
  show(els.welcome, tabs.size === 0);
  syncToolbar();
}

// --- anti-idle -------------------------------------------------------------

function renderAntiIdle(tab) {
  const state = tab.antiIdle;
  show(tab.idleMark, Boolean(state && state.enabled));

  if (tab.key !== activeKey) return;

  const connected = Boolean(tab.sessionId);
  show(els.btnAntiIdle, connected);

  if (!connected || !state) {
    els.btnAntiIdle.textContent = 'Anti-idle: off';
    els.antiIdleInfo.textContent = '';
    return;
  }

  els.btnAntiIdle.textContent = state.enabled
    ? `Anti-idle: on (${state.intervalSec}s)`
    : 'Anti-idle: off';

  if (state.enabled && state.sent > 0) {
    const at = new Date(state.lastSentAt).toLocaleTimeString();
    els.antiIdleInfo.textContent = `sent ${state.sent}× · last ${at}`;
  } else if (state.enabled) {
    els.antiIdleInfo.textContent = 'armed';
  } else {
    els.antiIdleInfo.textContent = '';
  }
}

function clearAntiIdleBar() {
  show(els.btnAntiIdle, false);
  els.antiIdleInfo.textContent = '';
}

els.btnAntiIdle.addEventListener('click', async () => {
  const tab = tabs.get(activeKey);
  if (!tab || !tab.sessionId) return;

  // Fall back to the profile's settings (or the defaults it was normalized to)
  // so toggling on mid-session uses the interval the user configured.
  const base = tab.antiIdle || tab.profile.antiIdle || {};
  const state = await bridge.session.setAntiIdle(tab.sessionId, {
    enabled: !(tab.antiIdle && tab.antiIdle.enabled),
    intervalSec: base.intervalSec,
    payload: base.payload,
    custom: base.custom,
  });
  if (state) {
    tab.antiIdle = { ...tab.antiIdle, ...state };
    renderAntiIdle(tab);
  }
});

bridge.session.onAntiIdle(({ clientId, ...state }) => {
  const tab = tabs.get(clientId);
  if (!tab) return;
  tab.antiIdle = state;
  renderAntiIdle(tab);
});

function cycleTab(step) {
  const keys = [...tabs.keys()];
  if (keys.length < 2) return;
  const current = keys.indexOf(activeKey);
  const next = (current + step + keys.length) % keys.length;
  activateTab(keys[next]);
}

function closeTab(tab) {
  if (tab.sessionId) {
    bridge.session.close(tab.sessionId);
    tab.sessionId = null;
  }
  tabs.delete(tab.key);
  if (tab.observer) tab.observer.disconnect();
  tab.term.dispose();
  tab.pane.remove();
  tab.tabEl.remove();

  if (activeKey === tab.key) {
    activeKey = null;
    const first = tabs.keys().next();
    if (!first.done) activateTab(first.value);
  }
  show(els.welcome, tabs.size === 0);
  if (tabs.size === 0) {
    setStatus('Ready');
    clearAntiIdleBar();
  }
  syncToolbar();
}

function setTabStatus(tab, status, message) {
  tab.status = status;
  tab.lastMessage = message;
  tab.dot.className = `tab-dot ${status}`;
  tab.tabEl.title = `${tab.profile.name}\n${message}`;
  if (tab.key === activeKey) {
    setStatus(message, status === 'error' ? 'error' : status === 'connected' ? 'ok' : '');
  }
  syncToolbar();
}

async function openSession(profile) {
  const tab = createTab(profile);
  activateTab(tab.key);
  tab.term.writeln(
    `\x1b[90mConnecting to ${profile.username}@${profile.host}:${profile.port} ...\x1b[0m`
  );

  const size = { clientId: tab.key, cols: tab.term.cols, rows: tab.term.rows };
  // A saved profile is named by id and looked up by the main process. A
  // quick-connect one has no id to name, so its fields travel instead and are
  // validated on the other side.
  const result = profile.adhoc
    ? await bridge.session.openAdhoc({
        ...size,
        target: {
          host: profile.host,
          port: profile.port,
          username: profile.username,
          authType: profile.authType,
        },
      })
    : await bridge.session.open({ ...size, profileId: profile.id });

  // The tab may have been closed while we were waiting for credentials.
  if (!tabs.has(tab.key)) {
    if (result.ok) bridge.session.close(result.id);
    return;
  }

  if (!result.ok) {
    setTabStatus(tab, 'error', result.error);
    tab.term.writeln(`\x1b[31m${result.error}\x1b[0m`);
    tab.term.writeln('\x1b[90m[Ctrl+Shift+R to retry · Ctrl+Shift+W to close]\x1b[0m');
    return;
  }

  tab.sessionId = result.id;
  // The main process's normalized copy is the one to reconnect with.
  if (result.profile) tab.profile = result.profile;
  renderAntiIdle(tab);
  syncToolbar();
}

function reconnectTab(tab) {
  if (tab.status === 'connecting' || tab.status === 'connected') return;
  const profile = profiles.find((p) => p.id === tab.profile.id) || tab.profile;
  closeTab(tab);
  openSession(profile);
}

// ------------------------------------------------------------- main -> render

bridge.session.onData(({ clientId, data }) => {
  const tab = tabs.get(clientId);
  if (tab) tab.term.write(data);
});

bridge.session.onStatus(({ clientId, status, message }) => {
  if (!clientId) {
    setStatus(message, 'error');
    return;
  }
  const tab = tabs.get(clientId);
  if (!tab) return;

  setTabStatus(tab, status, message);

  if (status === 'connected') {
    if (tab.sessionId) bridge.session.resize(tab.sessionId, tab.term.cols, tab.term.rows);
  } else if (status === 'error') {
    tab.term.writeln(`\r\n\x1b[31m${message}\x1b[0m`);
  } else if (status === 'closed') {
    tab.term.writeln(
      '\r\n\x1b[90m[session closed · Ctrl+Shift+R to reconnect · Ctrl+Shift+W to close]\x1b[0m'
    );
    tab.sessionId = null;
    tab.dot.className = 'tab-dot closed';
    tab.antiIdle = null;
    renderAntiIdle(tab);
    syncToolbar();
  }
});

// ------------------------------------------------- command window, button bar
// Both type text into sessions without going through the terminal, so the
// command-history tracker never sees it. A line that ends in Enter has run
// whatever was on the prompt, so the tracker starts clean; anything else
// leaves the prompt in a state we did not watch being built.

function injectText(tab, text) {
  bridge.session.write(tab.sessionId, text);
  if (text.endsWith('\r')) {
    tab.typed = '';
    tab.typedUnreliable = false;
  } else {
    tab.typedUnreliable = true;
  }
}

// Newlines in stored text become Enter (CR), which is what a keyboard sends.
function toKeystrokes(text, pressEnter) {
  const body = text.split(/\r?\n/).join('\r');
  return pressEnter ? `${body}\r` : body;
}

// --- command window --------------------------------------------------------

const cmdHistory = [];
let cmdHistoryIndex = -1;

function cmdTargets() {
  if (els.cmdTarget.value === 'all') {
    return [...tabs.values()].filter((t) => t.sessionId);
  }
  const tab = activeTab();
  return tab && tab.sessionId ? [tab] : [];
}

async function focusCommandWindow() {
  if (!settings.view.commandWindow) await toggleView('commandWindow');
  els.cmdInput.focus();
}

els.cmdTarget.addEventListener('change', () => {
  els.cmdForm.classList.toggle('broadcast', els.cmdTarget.value === 'all');
});

els.cmdForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const line = els.cmdInput.value;
  const targets = cmdTargets();
  if (targets.length === 0) {
    setStatus(
      els.cmdTarget.value === 'all' ? 'No connected sessions' : 'The active tab is not connected',
      'error'
    );
    return;
  }

  const keys = toKeystrokes(line, true);
  for (const tab of targets) injectText(tab, keys);

  if (line && cmdHistory[0] !== line) cmdHistory.unshift(line);
  cmdHistory.length = Math.min(cmdHistory.length, 100);
  cmdHistoryIndex = -1;
  els.cmdInput.value = '';
  if (els.cmdTarget.value === 'all') {
    setStatus(`Sent to ${targets.length} session${targets.length === 1 ? '' : 's'}`, 'ok');
  }
});

els.cmdInput.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    const step = event.key === 'ArrowUp' ? 1 : -1;
    cmdHistoryIndex = Math.max(-1, Math.min(cmdHistory.length - 1, cmdHistoryIndex + step));
    els.cmdInput.value = cmdHistoryIndex >= 0 ? cmdHistory[cmdHistoryIndex] : '';
    event.preventDefault();
  } else if (event.key === 'Escape') {
    const tab = activeTab();
    if (tab) tab.term.focus();
    event.preventDefault();
  }
});

// --- button bar ------------------------------------------------------------

function renderButtons() {
  els.buttonbarList.replaceChildren();
  if (settings.buttons.length === 0) {
    const hint = document.createElement('span');
    hint.className = 'buttonbar-empty';
    hint.textContent = 'Button bar — press + to add a command button';
    els.buttonbarList.append(hint);
    return;
  }
  for (const def of settings.buttons) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-sm';
    button.textContent = def.label;
    button.title = `${def.command}\n\nClick to send to the active tab · right-click to edit`;
    // Keep focus in the terminal so typing can carry on after a click.
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => runButton(def));
    button.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      if (!modalOpen()) openButtonEditor(def);
    });
    els.buttonbarList.append(button);
  }
}

function runButton(def) {
  const tab = activeTab();
  if (!tab || !tab.sessionId) {
    setStatus('The active tab is not connected', 'error');
    return;
  }
  injectText(tab, toKeystrokes(def.command, def.enter));
  tab.term.focus();
}

let editingButtonId = null;

function openButtonEditor(def) {
  editingButtonId = def ? def.id : null;
  els.buttonTitle.textContent = def ? 'Edit button' : 'New button';
  const f = els.buttonForm;
  f.label.value = def ? def.label : '';
  f.command.value = def ? def.command : '';
  f.enter.checked = def ? def.enter : true;
  show(els.buttonError, false);
  show(els.btnButtonDelete, Boolean(def));
  show(els.buttonBackdrop, true);
  f.label.focus();
}

function closeButtonEditor() {
  show(els.buttonBackdrop, false);
  editingButtonId = null;
}

async function saveButtons(buttons) {
  settings = await bridge.settings.save({ ...settings, buttons });
  renderButtons();
}

els.buttonForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const f = els.buttonForm;
  const def = {
    id: editingButtonId || undefined,
    label: f.label.value.trim(),
    command: f.command.value,
    enter: f.enter.checked,
  };
  if (!def.label || !def.command.trim()) {
    els.buttonError.textContent = 'A button needs a label and a command.';
    show(els.buttonError, true);
    return;
  }
  const buttons = editingButtonId
    ? settings.buttons.map((b) => (b.id === editingButtonId ? def : b))
    : [...settings.buttons, def];
  closeButtonEditor();
  await saveButtons(buttons);
});

els.btnButtonDelete.addEventListener('click', async () => {
  if (!editingButtonId) return;
  const id = editingButtonId;
  closeButtonEditor();
  await saveButtons(settings.buttons.filter((b) => b.id !== id));
});

els.btnButtonCancel.addEventListener('click', closeButtonEditor);
els.btnAddButton.addEventListener('click', () => runAction('add-button'));

// ----------------------------------------------------------------- user guide
// Content lives in help.js. Built with textContent only, never innerHTML.

const HELP_SECTIONS = window.MySSHHelp.SECTIONS;

function renderKeys(text) {
  const cell = document.createElement('td');
  text.split('+').forEach((part, i) => {
    if (i > 0) cell.append('+');
    const kbd = document.createElement('kbd');
    kbd.textContent = part;
    cell.append(kbd);
  });
  return cell;
}

function renderHelpBlock([type, content]) {
  if (type === 'ul') {
    const ul = document.createElement('ul');
    for (const item of content) {
      const li = document.createElement('li');
      li.textContent = item;
      ul.append(li);
    }
    return ul;
  }
  if (type === 'keys') {
    const table = document.createElement('table');
    table.className = 'help-keys';
    for (const [keys, action] of content) {
      const row = document.createElement('tr');
      // Mouse gestures are written out in words rather than as key caps.
      const keyCell = /^[\w+]+$/.test(keys) ? renderKeys(keys) : document.createElement('td');
      if (!keyCell.firstChild) keyCell.textContent = keys;
      const actionCell = document.createElement('td');
      actionCell.textContent = action;
      row.append(keyCell, actionCell);
      table.append(row);
    }
    return table;
  }
  const p = document.createElement('p');
  if (type === 'note') p.className = 'help-note';
  p.textContent = content;
  return p;
}

function showHelpSection(id) {
  const section = HELP_SECTIONS.find((s) => s.id === id) || HELP_SECTIONS[0];
  for (const button of els.helpNav.children) {
    button.classList.toggle('active', button.dataset.id === section.id);
  }
  const heading = document.createElement('h3');
  heading.textContent = section.title;
  els.helpBody.replaceChildren(heading, ...section.blocks.map(renderHelpBlock));
  els.helpBody.scrollTop = 0;
}

function openHelp(sectionId) {
  if (els.helpNav.children.length === 0) {
    for (const section of HELP_SECTIONS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.id = section.id;
      button.textContent = section.title;
      button.addEventListener('click', () => showHelpSection(section.id));
      els.helpNav.append(button);
    }
  }
  showHelpSection(sectionId);
  show(els.helpBackdrop, true);
  els.helpClose.focus();
}

function closeHelp() {
  show(els.helpBackdrop, false);
  const tab = activeTab();
  if (tab) tab.term.focus();
}

els.helpClose.addEventListener('click', closeHelp);

// -------------------------------------------------------------------- actions
// One name per command, shared by the native menu (menu:action), the toolbar
// (data-action) and the keyboard (SHORTCUTS), so all three always agree.

function activeTab() {
  return tabs.get(activeKey) || null;
}

function modalOpen() {
  return Boolean(document.querySelector('.backdrop:not(.hidden)'));
}

const ACTIONS = {
  'quick-connect': focusQuickConnect,
  'new-profile': () => openEditor(null),
  copy: () => {
    const tab = activeTab();
    const selection = tab && tab.term.getSelection();
    if (selection) bridge.clipboard.write(selection);
  },
  paste: () => {
    const tab = activeTab();
    if (tab) pasteInto(tab);
  },
  'close-tab': () => {
    const tab = activeTab();
    if (tab) closeTab(tab);
  },
  reconnect: () => {
    const tab = activeTab();
    if (tab) reconnectTab(tab);
  },
  history: openHistory,
  'next-tab': () => cycleTab(1),
  'prev-tab': () => cycleTab(-1),
  appearance: openAppearance,
  'known-hosts': openKnownHosts,
  'command-window': focusCommandWindow,
  'add-button': async () => {
    if (!settings.view.buttonBar) await toggleView('buttonBar');
    openButtonEditor(null);
  },
  help: () => openHelp('start'),
  'help:shortcuts': () => openHelp('shortcuts'),
  'view:sessionManager': () => toggleView('sessionManager'),
  'view:toolbar': () => toggleView('toolbar'),
  'view:statusBar': () => toggleView('statusBar'),
  'view:commandWindow': () => toggleView('commandWindow'),
  'view:buttonBar': () => toggleView('buttonBar'),
};

function runAction(name) {
  if (!Object.prototype.hasOwnProperty.call(ACTIONS, name)) return;
  // The menu and toolbar sit outside the dialogs, so without this they could
  // stack a second dialog on top of one the user is still answering. Showing
  // or hiding chrome is harmless either way.
  if (modalOpen() && !name.startsWith('view:')) return;
  ACTIONS[name]();
}

bridge.menu.onAction(runAction);

// --- view toggles ----------------------------------------------------------

function applyView() {
  const view = settings.view;
  els.app.classList.toggle('hide-sidebar', !view.sessionManager);
  els.app.classList.toggle('hide-toolbar', !view.toolbar);
  els.app.classList.toggle('hide-statusbar', !view.statusBar);
  els.app.classList.toggle('hide-cmdwin', !view.commandWindow);
  els.app.classList.toggle('hide-buttonbar', !view.buttonBar);
  // Each pane's ResizeObserver refits its terminal to the new space.
}

async function toggleView(key) {
  settings = await bridge.settings.save({
    ...settings,
    view: { ...settings.view, [key]: !settings.view[key] },
  });
  applyView();
}

// --- toolbar ---------------------------------------------------------------

function syncToolbar() {
  const tab = activeTab();
  const enabled = {
    reconnect: Boolean(tab) && tab.status !== 'connecting' && tab.status !== 'connected',
    'close-tab': Boolean(tab),
    copy: Boolean(tab),
    paste: Boolean(tab && tab.sessionId),
    history: Boolean(tab) && !tab.profile.adhoc,
  };
  for (const button of els.toolbar.querySelectorAll('.tool')) {
    const action = button.dataset.action;
    if (action in enabled) button.disabled = !enabled[action];
  }
}

// A tool click should not pull focus out of the terminal, or paste-then-type
// would type into nothing.
els.toolbar.addEventListener('mousedown', (event) => {
  if (event.target.closest('.tool')) event.preventDefault();
});

els.toolbar.addEventListener('click', (event) => {
  const button = event.target.closest('.tool');
  if (button && !button.disabled) runAction(button.dataset.action);
});

// --- quick connect ---------------------------------------------------------
// Connects without saving a profile. The last target is remembered locally as
// a convenience; it is not part of the store.

const QUICK_CONNECT_KEY = 'myssh.quickConnect';

function restoreQuickConnect() {
  try {
    const last = JSON.parse(window.localStorage.getItem(QUICK_CONNECT_KEY) || 'null');
    if (!last) return;
    els.qcHost.value = last.host || '';
    els.qcPort.value = last.port || 22;
    els.qcUser.value = last.username || '';
    els.qcAuth.value = last.authType === 'agent' ? 'agent' : 'password';
  } catch {
    // blocked or corrupt storage: start empty
  }
}

function rememberQuickConnect(target) {
  try {
    window.localStorage.setItem(QUICK_CONNECT_KEY, JSON.stringify(target));
  } catch {
    // private mode or blocked storage: just not remembered
  }
}

async function focusQuickConnect() {
  if (!settings.view.toolbar) await toggleView('toolbar');
  els.qcHost.focus();
  els.qcHost.select();
}

els.qcForm.addEventListener('submit', (event) => {
  event.preventDefault();
  let host = els.qcHost.value.trim();
  let port = els.qcPort.value;
  let username = els.qcUser.value.trim();

  // Accept the familiar user@host:port in the host box. Anything else, an
  // IPv6 literal included, is taken as a bare host.
  const match = /^(?:([^@\s]+)@)?([^@:\s]+)(?::(\d{1,5}))?$/.exec(host);
  if (match) {
    if (match[1]) username = match[1];
    host = match[2];
    if (match[3]) port = match[3];
    els.qcHost.value = host;
    els.qcUser.value = username;
    els.qcPort.value = port;
  }

  if (!host || !username) {
    setStatus('Quick Connect needs a host and a username', 'error');
    (host ? els.qcUser : els.qcHost).focus();
    return;
  }

  const target = {
    host,
    port: Number.parseInt(port, 10) || 22,
    username,
    authType: els.qcAuth.value,
  };
  rememberQuickConnect(target);
  openSession({ ...target, id: `adhoc-${crypto.randomUUID()}`, name: `${username}@${host}`, adhoc: true });
});

els.qcForm.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  const tab = activeTab();
  if (tab) tab.term.focus();
  else document.activeElement.blur();
});

// --------------------------------------------------------------- global keys

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (!els.nameBackdrop.classList.contains('hidden')) {
      closeNamePrompt();
      event.preventDefault();
    } else if (!els.editorBackdrop.classList.contains('hidden')) {
      closeEditor();
      event.preventDefault();
    } else if (!els.hostsBackdrop.classList.contains('hidden')) {
      show(els.hostsBackdrop, false);
      event.preventDefault();
    } else if (!els.histBackdrop.classList.contains('hidden')) {
      show(els.histBackdrop, false);
      event.preventDefault();
    } else if (!els.apBackdrop.classList.contains('hidden')) {
      show(els.apBackdrop, false);
      event.preventDefault();
    } else if (!els.buttonBackdrop.classList.contains('hidden')) {
      closeButtonEditor();
      event.preventDefault();
    } else if (!els.helpBackdrop.classList.contains('hidden')) {
      closeHelp();
      event.preventDefault();
    }
  }
  // A key the terminal handled never gets here (claimKey stops it), so this
  // only sees keys pressed outside the terminal.
  const action = shortcutFor(event);
  if (action && GLOBAL_SHORTCUTS.has(action)) {
    runAction(action);
    event.preventDefault();
  }
});

window.addEventListener('resize', () => {
  const tab = tabs.get(activeKey);
  if (tab) safeFit(tab);
});

// ------------------------------------------------------------------- startup

(async function init() {
  const [info, loaded] = await Promise.all([bridge.app.info(), bridge.settings.get()]);
  settings = loaded;
  encryptionAvailable = info.encryptionAvailable;
  applyView();
  renderButtons();
  syncToolbar();
  restoreQuickConnect();
  paintPaneBackground();
  els.appVersion.textContent = `v${info.version}`;
  els.appVersion.title = `Electron ${info.electron} · Node ${info.node}\nSettings: ${info.userData}`;
  await loadProfiles();
  if (profiles.length === 0) setStatus('No profiles yet — press "+ New" to add one');
})();
