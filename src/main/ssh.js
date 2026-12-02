'use strict';
// Owns the live SSH connections. One session == one ssh2 Client plus the
// interactive shell stream that backs a single terminal tab.
//
// The renderer never touches ssh2 or the filesystem: it sends keystrokes and
// receives bytes over IPC, and answers prompts the manager asks for.

const fs = require('node:fs');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { Client, utils } = require('ssh2');
const antiIdle = require('./anti-idle');

const WINDOWS_AGENT_PIPE = '\\\\.\\pipe\\openssh-ssh-agent';

// A host key arrives as an SSH wire-format blob: a 4-byte big-endian length
// followed by the algorithm name ("ssh-ed25519", "ecdsa-sha2-nistp256", ...).
function readKeyType(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return 'unknown';
  const len = buf.readUInt32BE(0);
  if (len === 0 || len > 64 || buf.length < 4 + len) return 'unknown';
  return buf.subarray(4, 4 + len).toString('ascii');
}

// The same digest OpenSSH prints for `ssh-keygen -lf`: base64 SHA-256 of the blob.
function fingerprint(buf) {
  const b64 = crypto.createHash('sha256').update(buf).digest('base64').replace(/=+$/, '');
  return `SHA256:${b64}`;
}

function needsPassphrase(err) {
  return /encrypt|passphrase|bad pass|decrypt/i.test(err.message || '');
}

class SessionManager extends EventEmitter {
  /**
   * @param {object} opts
   * @param {import('./store')} opts.store
   * @param {(info: object) => Promise<boolean>} opts.onHostKey confirm an unknown or changed host key
   * @param {(info: object) => Promise<string[]|null>} opts.onPrompt ask the user for secrets
   */
  constructor({ store, onHostKey, onPrompt }) {
    super();
    this.store = store;
    this.onHostKey = onHostKey;
    this.onPrompt = onPrompt;
    this.sessions = new Map();
  }

  // `clientId` is the tab id the renderer made up front. Every event we emit
  // carries it, so the renderer can route output even before the session id has
  // travelled back from this call.
  async open({ profile, clientId, cols = 80, rows = 24 }) {
    const id = crypto.randomUUID();
    const port = profile.port || 22;
    const config = {
      host: profile.host,
      port,
      username: profile.username,
      readyTimeout: 20000,
      keepaliveInterval: 20000,
      keepaliveCountMax: 3,
      hostVerifier: (keyBuf, cb) => {
        this.verifyHost(profile, port, keyBuf).then(cb, () => cb(false));
      },
    };

    // Resolve credentials before dialling, so a missing key or passphrase shows
    // a clear message instead of an opaque "all authentication methods failed".
    let storedPassword = null;
    if (profile.authType === 'key') {
      await this.configureKeyAuth(profile, config);
    } else if (profile.authType === 'agent') {
      config.agent = process.env.SSH_AUTH_SOCK || WINDOWS_AGENT_PIPE;
    } else {
      storedPassword = await this.resolvePassword(profile);
      config.password = storedPassword;
      config.tryKeyboard = true;
    }

    const conn = new Client();
    const entry = {
      conn,
      stream: null,
      profile,
      clientId,
      closed: false,
      lastActivity: Date.now(),
      antiIdle: antiIdle.normalize(profile.antiIdle),
      antiIdleTimer: null,
      antiIdleSent: 0,
    };
    this.sessions.set(id, entry);

    conn.on('keyboard-interactive', (name, instructions, lang, prompts, finish) => {
      // Many servers wrap plain password auth in keyboard-interactive; answer
      // that single hidden prompt with the password we already have.
      if (prompts.length === 1 && !prompts[0].echo && storedPassword) {
        finish([storedPassword]);
        return;
      }
      this.onPrompt({
        type: 'keyboard-interactive',
        title: name || 'Server authentication',
        instructions,
        prompts: prompts.map((p) => ({ prompt: p.prompt, echo: !!p.echo })),
        profileName: profile.name,
      }).then(
        (values) => finish(Array.isArray(values) ? values : []),
        () => finish([])
      );
    });

    conn.on('ready', () => {
      this.emitStatus(clientId, 'connected', `Connected to ${profile.username}@${profile.host}:${port}`);
      conn.shell({ term: 'xterm-256color', cols, rows }, (err, stream) => {
        if (err) {
          this.emitStatus(clientId, 'error', `Shell request failed: ${err.message}`);
          this.close(id);
          return;
        }
        entry.stream = stream;
        this.setAntiIdle(id, entry.antiIdle);
        // Forward raw bytes so multi-byte UTF-8 split across chunks is decoded
        // by xterm rather than being mangled on the way out.
        stream.on('data', (chunk) => this.emit('data', clientId, chunk));
        stream.stderr.on('data', (chunk) => this.emit('data', clientId, chunk));
        stream.on('close', () => {
          this.emitStatus(clientId, 'closed', 'Session closed');
          this.close(id);
        });
        if (profile.initialCommand) stream.write(`${profile.initialCommand}\n`);
      });
    });

    conn.on('error', (err) => {
      this.emitStatus(clientId, 'error', err.message || String(err));
    });

    // The transport can drop before the shell stream reports close, in which
    // case close(id) never runs; the anti-idle interval must still be stopped.
    conn.on('close', () => {
      if (!entry.closed) {
        entry.closed = true;
        this.emitStatus(clientId, 'closed', 'Disconnected');
      }
      if (entry.antiIdleTimer) {
        clearInterval(entry.antiIdleTimer);
        entry.antiIdleTimer = null;
      }
      this.sessions.delete(id);
    });

    this.emitStatus(clientId, 'connecting', `Connecting to ${profile.host}:${port} ...`);
    conn.connect(config);
    return id;
  }

  write(id, data) {
    const entry = this.sessions.get(id);
    if (!entry || !entry.stream) return;
    // Real typing counts as activity, so anti-idle stays out of the way.
    entry.lastActivity = Date.now();
    entry.stream.write(data);
  }

  resize(id, cols, rows) {
    const entry = this.sessions.get(id);
    if (entry && entry.stream) entry.stream.setWindow(rows, cols, 0, 0);
  }

  close(id) {
    const entry = this.sessions.get(id);
    if (!entry) return;
    entry.closed = true;
    if (entry.antiIdleTimer) clearInterval(entry.antiIdleTimer);
    this.sessions.delete(id);
    try {
      if (entry.stream) entry.stream.end();
      entry.conn.end();
    } catch {
      // already torn down
    }
  }

  closeAll() {
    for (const id of [...this.sessions.keys()]) this.close(id);
  }

  // --- anti-idle ---------------------------------------------------------
  // Writes a harmless byte into the shell while the user is genuinely idle, so
  // input-based idle timers (bash TMOUT, idle-session appliances) keep getting
  // reset. SSH keepalives cannot do this: they never reach the pty.
  //
  // The timer lives in the main process on purpose. Chromium throttles timers in
  // a hidden or minimised renderer, which is exactly when this has to keep
  // firing.

  setAntiIdle(id, config) {
    const entry = this.sessions.get(id);
    if (!entry) return null;

    if (entry.antiIdleTimer) {
      clearInterval(entry.antiIdleTimer);
      entry.antiIdleTimer = null;
    }

    const cfg = antiIdle.normalize(config);
    entry.antiIdle = cfg;

    if (cfg.enabled) {
      const intervalMs = cfg.intervalSec * 1000;
      const payload = antiIdle.resolvePayload(cfg);
      // Poll faster than the interval itself: a keystroke landing just before a
      // tick would otherwise push the next write out to twice the interval.
      const tickMs = Math.max(1000, Math.min(5000, Math.floor(intervalMs / 4)));

      entry.antiIdleTimer = setInterval(() => {
        if (entry.closed || !entry.stream) return;
        if (Date.now() - entry.lastActivity < intervalMs) return;
        entry.stream.write(payload);
        entry.lastActivity = Date.now();
        entry.antiIdleSent += 1;
        this.emitAntiIdle(entry);
      }, tickMs);
    }

    this.emitAntiIdle(entry);
    return cfg;
  }

  emitAntiIdle(entry) {
    this.emit('antiidle', entry.clientId, {
      enabled: entry.antiIdle.enabled,
      intervalSec: entry.antiIdle.intervalSec,
      payload: entry.antiIdle.payload,
      sent: entry.antiIdleSent,
      lastSentAt: entry.antiIdleSent > 0 ? entry.lastActivity : null,
    });
  }

  // --- internals ---------------------------------------------------------

  emitStatus(clientId, status, message) {
    this.emit('status', clientId, status, message);
  }

  async verifyHost(profile, port, keyBuf) {
    const hostId = `${profile.host}:${port}`;
    const fp = fingerprint(keyBuf);
    const keyType = readKeyType(keyBuf);
    const known = this.store.getKnownHost(hostId);

    if (known && known.fingerprint === fp) return true;

    const accepted = await this.onHostKey({
      hostId,
      host: profile.host,
      port,
      keyType,
      fingerprint: fp,
      reason: known ? 'changed' : 'unknown',
      knownFingerprint: known ? known.fingerprint : null,
      knownKeyType: known ? known.keyType : null,
    });

    if (!accepted) return false;
    this.store.setKnownHost(hostId, { keyType, fingerprint: fp });
    return true;
  }

  async configureKeyAuth(profile, config) {
    if (!profile.keyPath) throw new Error('No private key file selected for this profile');

    let keyData;
    try {
      keyData = fs.readFileSync(profile.keyPath);
    } catch (err) {
      throw new Error(`Cannot read private key ${profile.keyPath}: ${err.message}`);
    }

    let passphrase = (await this.store.getSecret(`${profile.id}:passphrase`)) || undefined;
    let parsed = utils.parseKey(keyData, passphrase);

    if (parsed instanceof Error && needsPassphrase(parsed)) {
      const answers = await this.onPrompt({
        type: 'passphrase',
        title: 'Private key passphrase',
        instructions: `The key ${profile.keyPath} is encrypted.`,
        prompts: [{ prompt: 'Passphrase:', echo: false }],
        // A quick-connect profile is never persisted, so there is nothing to
        // file a remembered secret under.
        offerSave: !profile.adhoc,
        profileId: profile.id,
        secretKey: profile.adhoc ? null : `${profile.id}:passphrase`,
        profileName: profile.name,
      });
      const entered = answers && answers[0];
      if (!entered) throw new Error('Passphrase required to unlock the private key');
      passphrase = entered;
      parsed = utils.parseKey(keyData, passphrase);
    }

    if (parsed instanceof Error) throw new Error(`Private key rejected: ${parsed.message}`);

    config.privateKey = keyData;
    if (passphrase) config.passphrase = passphrase;
  }

  async resolvePassword(profile) {
    const stored = await this.store.getSecret(`${profile.id}:password`);
    if (stored) return stored;

    const answers = await this.onPrompt({
      type: 'password',
      title: 'Password',
      instructions: `${profile.username}@${profile.host}`,
      prompts: [{ prompt: 'Password:', echo: false }],
      offerSave: !profile.adhoc,
      profileId: profile.id,
      secretKey: profile.adhoc ? null : `${profile.id}:password`,
      profileName: profile.name,
    });
    const entered = answers && answers[0];
    if (!entered) throw new Error('Password required');
    return entered;
  }
}

module.exports = SessionManager;
