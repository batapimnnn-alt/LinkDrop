'use strict';
// LinkDrop core: the local server that powers file/text sharing, screen sharing and remote control.
// Used by the desktop app (desktop/main.js) and by core/cli.js for headless use.
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');
const { spawn, execFile, execFileSync } = require('child_process');

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8' };

// ---------- remote control (phone moves this PC's mouse / types) ----------
const KEYS = {
  enter: ['{ENTER}', 'Return'], backspace: ['{BACKSPACE}', 'BackSpace'], esc: ['{ESC}', 'Escape'], tab: ['{TAB}', 'Tab'],
  up: ['{UP}', 'Up'], down: ['{DOWN}', 'Down'], left: ['{LEFT}', 'Left'], right: ['{RIGHT}', 'Right'],
  del: ['{DELETE}', 'Delete'], home: ['{HOME}', 'Home'], end: ['{END}', 'End'],
  alttab: ['%{TAB}', 'alt+Tab'], copy: ['^c', 'ctrl+c'], paste: ['^v', 'ctrl+v'], all: ['^a', 'ctrl+a']
};
const skEscape = t => [...t].map(c => '+^%~(){}[]'.includes(c) ? '{' + c + '}' : c === '\n' ? '{ENTER}' : c === '\t' ? '{TAB}' : c === '\r' ? '' : c).join('');

const PS = `Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class LD {
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, int d, UIntPtr e);
}
"@
Add-Type -AssemblyName System.Windows.Forms
while (($line = [Console]::In.ReadLine()) -ne $null) {
  $p = $line.Split(' ')
  try {
    switch ($p[0]) {
      'm' { $c = [System.Windows.Forms.Cursor]::Position; [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(($c.X + [int]$p[1]), ($c.Y + [int]$p[2])) }
      'c' { if ($p[1] -eq 'r') { [LD]::mouse_event(8,0,0,0,[UIntPtr]::Zero); [LD]::mouse_event(16,0,0,0,[UIntPtr]::Zero) } else { [LD]::mouse_event(2,0,0,0,[UIntPtr]::Zero); [LD]::mouse_event(4,0,0,0,[UIntPtr]::Zero) } }
      'w' { [LD]::mouse_event(2048,0,0,([int]$p[1] * 120),[UIntPtr]::Zero) }
      't' { [System.Windows.Forms.SendKeys]::SendWait([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p[1]))) }
    }
  } catch {}
}
`;

function makeController() {
  const b64 = s => Buffer.from(s, 'utf8').toString('base64');
  if (process.platform === 'win32') {
    const f = path.join(os.tmpdir(), 'linkdrop-ctl.ps1');
    fs.writeFileSync(f, PS);
    const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', f], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true });
    p.on('error', () => {}); p.stdin.on('error', () => {});
    const w = l => { try { p.stdin.write(l + '\n'); } catch (e) {} };
    return { move: (x, y) => w('m ' + x + ' ' + y), click: b => w('c ' + b), scroll: n => w('w ' + n), type: t => w('t ' + b64(skEscape(t))), key: k => w('t ' + b64(KEYS[k][0])), close: () => { try { p.kill(); } catch (e) {} } };
  }
  if (process.platform === 'linux') {
    try { execFileSync('which', ['xdotool'], { stdio: 'ignore' }); } catch (e) { return null; }
    const x = (...a) => execFile('xdotool', a.map(String), () => {});
    return { move: (dx, dy) => x('mousemove_relative', '--', dx, dy), click: b => x('click', b === 'r' ? 3 : 1), scroll: n => x('click', '--repeat', Math.abs(n), n > 0 ? 4 : 5), type: t => x('type', '--delay', 0, '--', t), key: k => x('key', KEYS[k][1]), close: () => {} };
  }
  return null;
}

function lanIps() {
  const o = [];
  for (const l of Object.values(os.networkInterfaces())) for (const a of l || []) if ((a.family === 'IPv4' || a.family === 4) && !a.internal) o.push(a.address);
  return o;
}

// ---------- the server ----------
// opts: { port, pin, token, dir, uiDir, control }
function createLinkDrop(opts) {
  const o = Object.assign({ port: 8080, host: '0.0.0.0', control: false }, opts);
  const PIN = String(o.pin || crypto.randomInt(100000, 1000000));
  const TOKEN = o.token || crypto.randomBytes(24).toString('hex');
  const DIR = path.resolve(o.dir);
  fs.mkdirSync(DIR, { recursive: true });
  const APP = fs.readFileSync(path.join(o.uiDir, 'index.html'), 'utf8');

  let actualPort = o.port, ctl = null, control = false;
  const clients = new Set(), mjpeg = new Set();
  let texts = [];
  const screen = { sharing: false, last: null, t: 0 };
  let lastCpu = os.cpus();
  let stats = { cpu: 0, memUsed: os.totalmem() - os.freemem(), memTotal: os.totalmem(), host: os.hostname(), cores: os.cpus().length };

  const urls = () => lanIps().map(ip => 'http://' + ip + ':' + actualPort);
  const broadcast = (type, data) => { const line = 'data: ' + JSON.stringify({ type, ...data }) + '\n\n'; for (const r of clients) r.write(line); };

  function setControl(on) {
    if (on && !ctl) ctl = makeController();
    if (!on && ctl) { ctl.close(); ctl = null; }
    control = !!ctl;
    broadcast('control', { control });
    return control;
  }

  const timers = [];
  timers.push(setInterval(() => {
    const now = os.cpus(); let idle = 0, tot = 0;
    now.forEach((c, i) => { const p = lastCpu[i] || c; for (const k in c.times) tot += c.times[k] - p.times[k]; idle += c.times.idle - p.times.idle; });
    lastCpu = now;
    stats = { ...stats, cpu: tot ? Math.round(100 * (1 - idle / tot)) : 0, memUsed: os.totalmem() - os.freemem(), memTotal: os.totalmem() };
    if (clients.size) broadcast('stats', { stats });
  }, 2000));

  function listFiles() {
    try {
      return fs.readdirSync(DIR, { withFileTypes: true }).filter(d => d.isFile() && !d.name.startsWith('.')).map(d => {
        try { const s = fs.statSync(path.join(DIR, d.name)); return { name: d.name, size: s.size, mtime: s.mtimeMs }; } catch (e) { return null; }
      }).filter(Boolean).sort((a, b) => b.mtime - a.mtime);
    } catch (e) { return []; }
  }
  let wt, watcher;
  try { watcher = fs.watch(DIR, () => { clearTimeout(wt); wt = setTimeout(() => broadcast('files', { files: listFiles() }), 300); }); } catch (e) {}

  const safeName = n => path.basename(String(n).replace(/\\/g, '/')).replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(0, 200) || 'file';
  function uniqueName(n) {
    const ext = path.extname(n), base = path.basename(n, ext); let r = n, i = 1;
    while (fs.existsSync(path.join(DIR, r))) r = base + ' (' + (i++) + ')' + ext;
    return r;
  }

  // ---- auth ----
  const fails = new Map();
  const authed = req => { const c = (req.headers.cookie || '').split(/;\s*/).find(s => s.startsWith('ld=')); return !!c && c.slice(3) === TOKEN; };
  function tryPin(req, pin) {
    const ip = req.socket.remoteAddress; let f = fails.get(ip) || { n: 0, t: 0 };
    if (f.n >= 8 && Date.now() - f.t > 600000) f = { n: 0, t: 0 };
    if (f.n >= 8) return 'locked';
    const pb = Buffer.from(pin), kb = Buffer.from(PIN);
    if (pb.length === kb.length && crypto.timingSafeEqual(pb, kb)) { fails.delete(ip); return 'ok'; }
    fails.set(ip, { n: f.n + 1, t: Date.now() });
    return 'bad';
  }
  const loginPage = msg => '<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>LinkDrop</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0f1115;color:#e8eaf0;font:16px system-ui,sans-serif"><form method=get action=/ style="text-align:center;padding:24px"><h2 style="margin:0 0 6px">LinkDrop</h2><p style="color:#8b91a1;margin:0 0 16px">Enter the PIN shown on your PC</p><input name=pin inputmode=numeric autocomplete=off autofocus style="font:inherit;font-size:24px;letter-spacing:6px;text-align:center;width:11em;padding:10px;border-radius:12px;border:1px solid #262a33;background:#181b22;color:inherit"><p style="color:#ff6b6b;min-height:1.4em">' + msg + '</p><button style="font:inherit;padding:10px 28px;border-radius:12px;border:0;background:#6ea8ff;color:#08111f;font-weight:600">Connect</button></form>';

  // ---- helpers ----
  const send = (res, code, body, type = 'application/json', extra = {}) => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  const readBody = (req, max = 1e6) => new Promise((ok, no) => {
    const c = []; let n = 0;
    req.on('data', d => { n += d.length; if (n > max) { no(new Error('too big')); req.destroy(); } else c.push(d); });
    req.on('end', () => ok(Buffer.concat(c))); req.on('error', no);
  });
  const readJson = async (req, max) => { try { return JSON.parse((await readBody(req, max)).toString() || '{}'); } catch (e) { return {}; } };
  const has = (x, k) => Object.prototype.hasOwnProperty.call(x, k);

  function pushFrame(buf) {
    const head = Buffer.from('--ldframe\r\nContent-Type: image/jpeg\r\nContent-Length: ' + buf.length + '\r\n\r\n');
    for (const r of mjpeg) { if (r.writableLength > 2e6) continue; r.write(head); r.write(buf); r.write('\r\n'); }
  }
  function stopScreen() {
    if (!screen.sharing) return;
    screen.sharing = false; screen.last = null;
    for (const r of mjpeg) r.end();
    mjpeg.clear();
    broadcast('screen', { sharing: false });
  }
  timers.push(setInterval(() => { if (screen.sharing && Date.now() - screen.t > 6000) stopScreen(); }, 2000));

  // ---- routes ----
  async function handle(req, res) {
    const u = new URL(req.url, 'http://x'), p = u.pathname, m = req.method;

    // unauthenticated: lets the phone app check that a LinkDrop PC is at an address
    // (with ?pin=... it also says whether the PIN is right, so the app can tell you before connecting)
    if (p === '/ping') {
      const body = { app: 'linkdrop', name: os.hostname() }, pn = u.searchParams.get('pin');
      if (pn !== null) body.pin = tryPin(req, pn);
      return send(res, 200, body, 'application/json', { 'Access-Control-Allow-Origin': '*' });
    }

    if (p === '/' || p === '/login') {
      const pin = u.searchParams.get('pin');
      if (pin !== null) {
        const r = tryPin(req, pin);
        if (r === 'ok') { res.writeHead(302, { 'Set-Cookie': 'ld=' + TOKEN + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000', Location: '/' }); return res.end(); }
        return send(res, r === 'locked' ? 429 : 401, loginPage(r === 'locked' ? 'Too many tries. Wait 10 minutes.' : 'Wrong PIN'), 'text/html; charset=utf-8');
      }
      return send(res, 200, authed(req) ? APP : loginPage(''), 'text/html; charset=utf-8');
    }
    if (!authed(req)) return send(res, 401, { error: 'auth' });

    if (p === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write('retry: 2000\n\n');
      clients.add(res);
      const hb = setInterval(() => res.write(': hb\n\n'), 20000);
      req.on('close', () => { clearInterval(hb); clients.delete(res); });
      res.write('data: ' + JSON.stringify({ type: 'state', texts, files: listFiles(), sharing: screen.sharing, control, urls: urls(), pin: PIN, stats }) + '\n\n');
      return;
    }

    if (p === '/api/text' && m === 'POST') {
      const b = await readJson(req, 1e6);
      const text = String(b.text || '').slice(0, 100000);
      if (!text.trim()) return send(res, 400, { error: 'empty' });
      texts.unshift({ id: crypto.randomBytes(5).toString('hex'), text, from: String(b.from || 'Device').slice(0, 20), t: Date.now() });
      texts = texts.slice(0, 30);
      broadcast('texts', { texts });
      return send(res, 200, { ok: true });
    }
    if (p === '/api/text/delete' && m === 'POST') {
      const b = await readJson(req, 1e4);
      texts = texts.filter(t => t.id !== b.id);
      broadcast('texts', { texts });
      return send(res, 200, { ok: true });
    }

    if (p === '/api/upload' && m === 'POST') {
      let name; try { name = safeName(decodeURIComponent(req.headers['x-filename'] || 'file')); } catch (e) { name = 'file'; }
      const tmp = path.join(DIR, '.part-' + crypto.randomBytes(6).toString('hex'));
      try {
        await new Promise((ok, no) => {
          const ws = fs.createWriteStream(tmp);
          req.pipe(ws);
          ws.on('finish', ok); ws.on('error', no);
          req.on('aborted', () => { ws.destroy(); no(new Error('aborted')); });
        });
        const final = uniqueName(name);
        fs.renameSync(tmp, path.join(DIR, final));
        broadcast('files', { files: listFiles() });
        return send(res, 200, { ok: true, name: final });
      } catch (e) {
        try { fs.unlinkSync(tmp); } catch (e2) {}
        return send(res, 500, { error: 'upload failed' });
      }
    }
    if (p === '/api/file/delete' && m === 'POST') {
      const b = await readJson(req, 1e4);
      const name = String(b.name || '');
      if (name && name === path.basename(name) && !name.startsWith('.')) { try { fs.unlinkSync(path.join(DIR, name)); } catch (e) {} }
      broadcast('files', { files: listFiles() });
      return send(res, 200, { ok: true });
    }
    if (p.startsWith('/f/') && m === 'GET') {
      let name; try { name = decodeURIComponent(p.slice(3)); } catch (e) { return send(res, 400, { error: 'bad name' }); }
      if (!name || name !== path.basename(name) || name.startsWith('.')) return send(res, 400, { error: 'bad name' });
      const fp = path.join(DIR, name);
      let st; try { st = fs.statSync(fp); if (!st.isFile()) throw 0; } catch (e) { return send(res, 404, { error: 'not found' }); }
      const type = MIME[path.extname(name).toLowerCase()] || 'application/octet-stream';
      const inline = u.searchParams.has('inline') && /^(image|video|audio)\//.test(type);
      res.writeHead(200, {
        'Content-Type': type, 'Content-Length': st.size,
        'Content-Disposition': (inline ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(name),
        'Content-Security-Policy': 'sandbox', 'X-Content-Type-Options': 'nosniff'
      });
      return fs.createReadStream(fp).pipe(res);
    }

    if (p === '/api/frame' && m === 'POST') {
      const buf = await readBody(req, 8e6);
      if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return send(res, 400, { error: 'not jpeg' });
      screen.last = buf; screen.t = Date.now();
      if (!screen.sharing) { screen.sharing = true; broadcast('screen', { sharing: true }); }
      pushFrame(buf);
      return send(res, 204, '', 'text/plain');
    }
    if (p === '/api/screen/stop' && m === 'POST') { stopScreen(); return send(res, 204, '', 'text/plain'); }
    if (p === '/screen.mjpg' && m === 'GET') {
      res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=ldframe', 'Cache-Control': 'no-store', Connection: 'close' });
      mjpeg.add(res);
      req.on('close', () => mjpeg.delete(res));
      if (screen.last) pushFrame(screen.last);
      return;
    }

    if (p === '/api/control' && m === 'POST') {
      if (!ctl) return send(res, 403, { error: 'control is off' });
      const b = await readJson(req, 5e4);
      const n = v => Math.max(-3000, Math.min(3000, Math.round(+v || 0)));
      if (b.cmd === 'm') ctl.move(n(b.dx), n(b.dy));
      else if (b.cmd === 'click') ctl.click(b.btn === 'r' ? 'r' : 'l');
      else if (b.cmd === 'scroll') ctl.scroll(Math.max(-50, Math.min(50, Math.round(+b.n || 0))));
      else if (b.cmd === 'type') ctl.type(String(b.text || '').slice(0, 2000));
      else if (b.cmd === 'key' && has(KEYS, b.key)) ctl.key(b.key);
      return send(res, 204, '', 'text/plain');
    }

    send(res, 404, { error: 'not found' });
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => { try { if (!res.headersSent) res.writeHead(500); res.end(); } catch (e) {} });
  });

  if (o.control) setControl(true);

  return {
    pin: PIN, token: TOKEN, dir: DIR,
    get port() { return actualPort; },
    get control() { return control; },
    urls, setControl,
    controlSupported: () => process.platform === 'win32' || process.platform === 'linux',
    start() {
      return new Promise((resolve, reject) => {
        let tries = 0;
        const onErr = e => { if (e.code === 'EADDRINUSE' && tries++ < 20) { actualPort++; attempt(); } else reject(e); };
        const attempt = () => {
          server.once('error', onErr);
          server.listen(actualPort, o.host, () => { server.removeListener('error', onErr); resolve(actualPort); });
        };
        attempt();
      });
    },
    stop() {
      timers.forEach(clearInterval);
      if (watcher) try { watcher.close(); } catch (e) {}
      setControl(false);
      for (const r of clients) try { r.end(); } catch (e) {}
      for (const r of mjpeg) try { r.end(); } catch (e) {}
      server.close();
    }
  };
}

module.exports = { createLinkDrop, lanIps };
