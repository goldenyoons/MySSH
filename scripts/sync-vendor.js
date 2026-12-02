'use strict';
// Copies the xterm.js browser bundles into src/renderer/vendor so the renderer
// can load them with stable relative paths, both in dev and inside the packaged
// app.asar. Run automatically before `npm start` / `npm run dist`.
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const outDir = path.join(root, 'src', 'renderer', 'vendor');

const assets = [
  ['@xterm/xterm/lib/xterm.js', 'xterm.js'],
  ['@xterm/xterm/css/xterm.css', 'xterm.css'],
  ['@xterm/addon-fit/lib/addon-fit.js', 'addon-fit.js'],
  ['@xterm/addon-web-links/lib/addon-web-links.js', 'addon-web-links.js'],
];

fs.mkdirSync(outDir, { recursive: true });
for (const [from, to] of assets) {
  const src = path.join(root, 'node_modules', from);
  if (!fs.existsSync(src)) {
    console.error(`sync-vendor: missing ${from} - run npm install first`);
    process.exit(1);
  }
  fs.copyFileSync(src, path.join(outDir, to));
  console.log(`sync-vendor: ${to}`);
}
