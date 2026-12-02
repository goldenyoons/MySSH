# MySSH

**English** | [한국어](README.ko.md)

An SSH client for Windows with profile management, tabbed sessions and an
anti-idle keepalive, aiming for a SecureCRT-style layout. Built with Electron
and plain JavaScript.

## Features

- **Session manager** — organise profiles in a folder tree. Right-click to add folders and sessions, rename, duplicate or delete.
- **Quick Connect** — connect straight to `user@host:port` without creating a profile.
- **Tabbed sessions** — open many servers as tabs. A dropped tab keeps its scrollback and can be reconnected.
- **Authentication** — private key (including passphrase-protected keys), password, or the OpenSSH agent.
- **Command window** — send a line to the current tab, or to every connected session at once.
- **Button bar** — save frequently used commands as buttons (multi-line commands supported).
- **Command history** — per-profile record of typed commands, with recall. Input that is not echoed on screen (passwords) is never saved.
- **Anti-idle** — writes a byte into the shell only when you have really been idle, to beat `TMOUT` and idle-session firewalls.
- **Host key verification** — confirm the fingerprint on first connect and get a warning when a key changes.
- **Appearance** — theme presets and custom colours, font, cursor, and per-profile themes.

The full manual is in the app under **Help > User Guide** (currently in Korean).

## Download

Get the latest build from [Releases](../../releases).

- `MySSH-Setup-x.y.z.exe` — installer
- `MySSH-x.y.z-portable.exe` — portable, no installation

The executables are not code-signed, so Windows SmartScreen may warn on first
launch. Choose "More info > Run anyway".

## Run from source

Requires [Node.js](https://nodejs.org/) 20 or later.

```bash
npm install
npm start        # run in development mode
npm run dist     # build the installer and portable exe into dist/
```

## Where data is stored

Profiles and settings are JSON files under `%APPDATA%\MySSH` (the portable
build uses the same location).

| File | Contents |
|---|---|
| `profiles.json` | connection profiles (no secrets) |
| `secrets.json` | saved passwords / key passphrases, encrypted with Windows DPAPI — readable only by the same Windows user |
| `known_hosts.json` | verified host keys |
| `folders.json` | folders created in the session manager |
| `settings.json` | appearance, window layout, button bar |
| `history.json` | per-profile command history |

## Security model

All SSH connections and secret handling live in the Electron main process. The
UI (renderer) runs with `contextIsolation`, `sandbox` and a strict CSP, and
never sees a decrypted secret.

## Not yet implemented

SFTP / file transfer, port forwarding, session logging, split panes, and
importing PuTTY / OpenSSH config.

## License

[MIT](LICENSE) © 2026 Martin Yoon
