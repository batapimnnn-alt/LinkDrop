'use strict';
// LinkDrop desktop app (Electron). Runs the server, shows the UI in a real window, lives in the tray.
const { app, BrowserWindow, Tray, Menu, shell, session, desktopCapturer, nativeImage, dialog } = require('electron');
const path = require('path'), fs = require('fs'), crypto = require('crypto');
const { createLinkDrop } = require('../core/server');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

let win = null, tray = null, ld = null, cfg = {}, quitting = false;
const ICON = path.join(__dirname, 'icon.png'); // copy of build/icon.png, always packaged with desktop/**
const cfgPath = () => path.join(app.getPath('userData'), 'config.json');
const saveCfg = () => { try { fs.mkdirSync(path.dirname(cfgPath()), { recursive: true }); fs.writeFileSync(cfgPath(), JSON.stringify(cfg, null, 2)); } catch (e) {} };

function loadCfg() {
  try { cfg = JSON.parse(fs.readFileSync(cfgPath(), 'utf8')); } catch (e) { cfg = {}; }
  // PIN and token are saved so your phone stays connected after restarts
  cfg.pin = cfg.pin || String(crypto.randomInt(100000, 1000000));
  cfg.token = cfg.token || crypto.randomBytes(24).toString('hex');
  cfg.dir = cfg.dir || path.join(app.getPath('downloads'), 'LinkDrop');
  cfg.control = !!cfg.control;
  saveCfg();
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1000, height: 780, minWidth: 380, minHeight: 500, title: 'LinkDrop',
    backgroundColor: '#0f1115', icon: nativeImage.createFromPath(ICON),
    show: !process.argv.includes('--hidden'),
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  win.loadURL('http://127.0.0.1:' + ld.port + '/?pin=' + ld.pin);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('http://127.0.0.1:' + ld.port)) { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url); } });
  win.on('close', e => { if (!quitting) { e.preventDefault(); win.hide(); } });
}

async function toggleControl(on) {
  if (on) {
    if (!ld.controlSupported()) { dialog.showMessageBox({ type: 'info', message: 'Remote control works on Windows and Linux only.' }); return buildMenus(); }
    const r = await dialog.showMessageBox(win && win.isVisible() ? win : undefined, {
      type: 'warning', buttons: ['Allow', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Remote control',
      message: 'Let your phone control this PC?',
      detail: 'Anyone on your Wi-Fi who has your PIN could move the mouse and type on this PC. Turn this off when you are done.'
    });
    if (r.response !== 0) return buildMenus();
  }
  cfg.control = ld.setControl(on);
  saveCfg(); buildMenus();
}

function setAutoStart(on) {
  cfg.autostart = on; saveCfg();
  try { app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] }); } catch (e) {}
  buildMenus();
}

function menuTemplate() {
  return [
    { label: 'Open LinkDrop', click: showWindow },
    { label: 'Open files folder', click: () => shell.openPath(ld.dir) },
    { type: 'separator' },
    { label: 'Let phone control this PC', type: 'checkbox', checked: !!ld.control, click: m => toggleControl(m.checked) },
    { label: 'Start with Windows', type: 'checkbox', checked: !!cfg.autostart, click: m => setAutoStart(m.checked) },
    { type: 'separator' },
    { label: 'Quit LinkDrop', click: () => { quitting = true; app.quit(); } }
  ];
}
function buildMenus() {
  if (tray) tray.setContextMenu(Menu.buildFromTemplate(menuTemplate()));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'LinkDrop', submenu: menuTemplate() },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'togglefullscreen' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' }] }
  ]));
}

app.on('second-instance', showWindow);
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => {});
app.on('will-quit', () => { try { ld && ld.stop(); } catch (e) {} });

app.whenReady().then(async () => {
  if (!gotLock) return;
  loadCfg();
  ld = createLinkDrop({ port: 8080, pin: cfg.pin, token: cfg.token, dir: cfg.dir, uiDir: path.join(__dirname, '..', 'ui'), control: cfg.control });
  try { await ld.start(); } catch (e) { dialog.showErrorBox('LinkDrop', 'Could not start the server: ' + e.message); return app.quit(); }

  // Screen sharing starts straight away: no picker, captures the main screen
  session.defaultSession.setDisplayMediaRequestHandler((req, cb) => {
    desktopCapturer.getSources({ types: ['screen'] }).then(src => cb(src[0] ? { video: src[0] } : {}), () => cb({}));
  });

  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip('LinkDrop');
  tray.on('click', showWindow);
  buildMenus();
  createWindow();
});
