'use strict';
// Validation for the appearance settings before they are written to disk and
// handed back to the renderer. The theme presets themselves live in the
// renderer (src/renderer/themes.js); this side only cares that whatever comes
// back is a safe, well-formed shape.

const crypto = require('node:crypto');

const CURSOR_STYLES = new Set(['block', 'bar', 'underline']);

const THEME_SLOTS = [
  'background',
  'foreground',
  'cursor',
  'cursorAccent',
  'selectionBackground',
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
  'brightBlack',
  'brightRed',
  'brightGreen',
  'brightYellow',
  'brightBlue',
  'brightMagenta',
  'brightCyan',
  'brightWhite',
];

const DEFAULTS = {
  themeName: 'midnight',
  fontFamily: 'Cascadia Mono',
  fontSize: 13,
  cursorStyle: 'block',
  cursorBlink: true,
  // PuTTY's mouse convention: dragging a selection copies it, right-click pastes.
  copyOnSelect: true,
  rightClickPaste: true,
  // Recording what gets typed on a server is useful but also a privacy choice,
  // so it is a setting rather than always-on.
  saveCommandHistory: true,
  customTheme: null,
  // Which pieces of window chrome are shown; toggled from the View menu.
  view: {
    sessionManager: true,
    toolbar: true,
    statusBar: true,
    commandWindow: true,
    buttonBar: true,
  },
  // User-defined button bar along the bottom of the window.
  buttons: [],
};

const MAX_BUTTONS = 60;
const MAX_BUTTON_LABEL = 32;
const MAX_BUTTON_COMMAND = 4000;

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function colorOrNull(value) {
  return typeof value === 'string' && HEX.test(value.trim()) ? value.trim().toLowerCase() : null;
}

function normalizeTheme(input) {
  if (!input || typeof input !== 'object') return null;
  const out = {};
  for (const slot of THEME_SLOTS) {
    const color = colorOrNull(input[slot]);
    if (color) out[slot] = color;
  }
  // A theme without at least a background and a foreground is not usable.
  return out.background && out.foreground ? out : null;
}

function normalizeView(input) {
  const v = input && typeof input === 'object' ? input : {};
  const out = {};
  for (const [key, fallback] of Object.entries(DEFAULTS.view)) {
    out[key] = v[key] === undefined ? fallback : Boolean(v[key]);
  }
  return out;
}

// A button types `command` into the active session; `enter` appends Enter.
// The command is free text by design (it is what the user wants sent), so it
// is only bounded, not filtered.
function normalizeButtons(input) {
  if (!Array.isArray(input)) return [];
  const out = [];
  for (const b of input) {
    if (!b || typeof b !== 'object') continue;
    const label = typeof b.label === 'string' ? b.label.trim().slice(0, MAX_BUTTON_LABEL) : '';
    const command = typeof b.command === 'string' ? b.command.slice(0, MAX_BUTTON_COMMAND) : '';
    if (!label || !command) continue;
    out.push({
      id: typeof b.id === 'string' && /^[\w-]{1,64}$/.test(b.id) ? b.id : crypto.randomUUID(),
      label,
      command,
      enter: b.enter === undefined ? true : Boolean(b.enter),
    });
    if (out.length >= MAX_BUTTONS) break;
  }
  return out;
}

function normalize(input) {
  const s = input && typeof input === 'object' ? input : {};
  const size = Number.parseInt(s.fontSize, 10);

  return {
    themeName:
      typeof s.themeName === 'string' && /^[a-z0-9-]{1,32}$/i.test(s.themeName)
        ? s.themeName
        : DEFAULTS.themeName,
    fontFamily:
      typeof s.fontFamily === 'string' && s.fontFamily.trim()
        ? s.fontFamily.trim().slice(0, 64)
        : DEFAULTS.fontFamily,
    fontSize: Number.isInteger(size) ? Math.min(32, Math.max(8, size)) : DEFAULTS.fontSize,
    cursorStyle: CURSOR_STYLES.has(s.cursorStyle) ? s.cursorStyle : DEFAULTS.cursorStyle,
    cursorBlink: s.cursorBlink === undefined ? DEFAULTS.cursorBlink : Boolean(s.cursorBlink),
    copyOnSelect: s.copyOnSelect === undefined ? DEFAULTS.copyOnSelect : Boolean(s.copyOnSelect),
    rightClickPaste:
      s.rightClickPaste === undefined ? DEFAULTS.rightClickPaste : Boolean(s.rightClickPaste),
    saveCommandHistory:
      s.saveCommandHistory === undefined
        ? DEFAULTS.saveCommandHistory
        : Boolean(s.saveCommandHistory),
    customTheme: normalizeTheme(s.customTheme),
    view: normalizeView(s.view),
    buttons: normalizeButtons(s.buttons),
  };
}

module.exports = { DEFAULTS, THEME_SLOTS, normalize, normalizeTheme };
