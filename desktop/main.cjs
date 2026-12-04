// Pulsedrop for macOS (Electron main process).
// The renderer is the same single-file web build (dist/index.html); this process adds what a
// browser can't do: system audio without a picker (CoreAudio tap, macOS 14.2+), Apple Music /
// Spotify "now playing" + transport control (JXA), and native file dialogs for the playlist.
const {
  app, BrowserWindow, protocol, net, session, desktopCapturer, ipcMain, dialog, shell, systemPreferences, Menu,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs/promises');
const { pathToFileURL } = require('node:url');
const { execFile } = require('node:child_process');

const DIST = path.join(__dirname, '..', 'dist');
const AUDIO_EXT = /\.(mp3|m4a|aac|wav|aiff?|flac|ogg|oga|opus|webm|alac|caf)$/i;
const PLAYLIST_EXT = /\.m3u8?$/i;
const MAX_FILES = 20000;

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } },
]);

let win = null;
let captureMode = 'audio-only';

// ---------------------------------------------------------------- files
async function expand(paths) {
  const out = [];
  const walk = async (p, depth) => {
    if (out.length >= MAX_FILES || depth > 12) return;
    let st;
    try {
      st = await fs.stat(p);
    } catch {
      return;
    }
    if (st.isDirectory()) {
      let names = [];
      try {
        names = await fs.readdir(p);
      } catch {
        return;
      }
      names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      for (const n of names) if (!n.startsWith('.')) await walk(path.join(p, n), depth + 1);
    } else if (st.isFile() && AUDIO_EXT.test(p)) out.push(p);
  };
  for (const p of paths || []) if (typeof p === 'string' && p) await walk(p, 0);
  return out;
}

// ---------------------------------------------------------------- Apple Music / Spotify via JXA
function jxa(script, args = []) {
  return new Promise((resolve) => {
    execFile('osascript', ['-l', 'JavaScript', '-e', script, ...args.map(String)], { timeout: 4000 }, (err, stdout) => {
      resolve(err ? '' : String(stdout).trim());
    });
  });
}

// running() never launches an app, so nothing opens by itself
const NOW_PLAYING = `
function run(argv) {
  const withQueue = argv[0] === '1';
  const out = [];
  for (const name of ['Spotify', 'Music']) {
    let a;
    try { a = Application(name); if (!a.running()) continue; } catch (e) { continue; }
    try {
      const state = String(a.playerState());
      if (state === 'stopped') continue;
      const t = a.currentTrack();
      const info = {
        app: name, state,
        title: String(t.name() || ''), artist: String(t.artist() || ''), album: String(t.album() || ''),
        duration: Number(t.duration() || 0) / (name === 'Spotify' ? 1000 : 1),
        position: Number(a.playerPosition() || 0),
      };
      if (withQueue && name === 'Music') {
        try {
          const pl = a.currentPlaylist();
          const idx = t.index();
          const names = pl.tracks.name(), artists = pl.tracks.artist(), durs = pl.tracks.duration();
          const q = [];
          for (let i = idx - 1; i < Math.min(names.length, idx + 49); i++) q.push({ i: i + 1, title: names[i], artist: artists[i], duration: durs[i] });
          info.queue = q;
        } catch (e) {}
      }
      out.push(info);
    } catch (e) {}
  }
  return JSON.stringify(out);
}`;

const CONTROL = `
function run(argv) {
  const a = Application(argv[0]);
  if (!a.running()) return 'not running';
  const cmd = argv[1];
  if (cmd === 'playpause') a.playpause();
  else if (cmd === 'next') a.nextTrack();
  else if (cmd === 'previous') a.previousTrack();
  else if (cmd === 'play') a.play();
  else if (cmd === 'stop') { if (argv[0] === 'Music') a.stop(); else a.pause(); }
  else if (cmd === 'playIndex') a.play(a.currentPlaylist().tracks[parseInt(argv[2], 10) - 1]);
  return 'ok';
}`;

const APPS = new Set(['Music', 'Spotify']);
const CMDS = new Set(['playpause', 'next', 'previous', 'stop', 'play']);

// ---------------------------------------------------------------- IPC
function registerIpc() {
  ipcMain.handle('pick-audio', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: '플레이리스트에 추가',
      properties: ['openFile', 'openDirectory', 'multiSelections'],
      filters: [{ name: 'Audio', extensions: ['mp3', 'm4a', 'aac', 'wav', 'aif', 'aiff', 'flac', 'ogg', 'opus', 'caf'] }],
    });
    return r.canceled ? [] : expand(r.filePaths);
  });
  ipcMain.handle('expand-paths', (_e, paths) => expand(paths));
  ipcMain.handle('read-file', async (_e, p) => {
    // the renderer may only read audio files
    if (typeof p !== 'string' || !path.isAbsolute(p) || !AUDIO_EXT.test(p)) throw new Error('not an audio file');
    return new Uint8Array(await fs.readFile(p));
  });
  ipcMain.handle('save-text', async (_e, name, text) => {
    const r = await dialog.showSaveDialog(win, { defaultPath: name, filters: [{ name: 'Playlist', extensions: ['m3u', 'm3u8'] }] });
    if (r.canceled || !r.filePath) return null;
    const out = PLAYLIST_EXT.test(r.filePath) ? r.filePath : r.filePath + '.m3u';
    await fs.writeFile(out, String(text), 'utf8');
    return out;
  });
  ipcMain.handle('open-text', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Playlist', extensions: ['m3u', 'm3u8'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const st = await fs.stat(r.filePaths[0]);
    if (st.size > 5 * 1024 * 1024) throw new Error('playlist too large');
    return { path: r.filePaths[0], text: await fs.readFile(r.filePaths[0], 'utf8') };
  });
  ipcMain.handle('set-capture-mode', (_e, mode) => {
    captureMode = mode === 'with-video' ? 'with-video' : 'audio-only';
  });
  ipcMain.handle('capture-status', () => ({
    screen: process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('screen') : 'granted',
    mic: process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('microphone') : 'granted',
  }));
  ipcMain.handle('open-privacy', (_e, pane) => {
    const anchor = { screen: 'Privacy_ScreenCapture', microphone: 'Privacy_Microphone', automation: 'Privacy_Automation' }[pane];
    if (anchor && process.platform === 'darwin') shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${anchor}`);
  });
  ipcMain.handle('now-playing', async (_e, withQueue) => {
    if (process.platform !== 'darwin') return [];
    const s = await jxa(NOW_PLAYING, [withQueue ? '1' : '0']);
    try {
      return JSON.parse(s || '[]');
    } catch {
      return [];
    }
  });
  ipcMain.handle('control', async (_e, appName, cmd) => {
    if (process.platform !== 'darwin' || !APPS.has(appName) || !CMDS.has(cmd)) return;
    await jxa(CONTROL, [appName, cmd]);
  });
  ipcMain.handle('play-queue-item', async (_e, appName, index) => {
    if (process.platform !== 'darwin' || appName !== 'Music' || !Number.isInteger(index) || index < 1) return;
    await jxa(CONTROL, ['Music', 'playIndex', index]);
  });
}

// ---------------------------------------------------------------- window
function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 640,
    minHeight: 400,
    backgroundColor: '#000000',
    title: 'Pulsedrop',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 12, y: 10 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false, // keep the visuals running on a second display
    },
  });
  win.loadURL('app://pulsedrop/index.html');
  win.once('ready-to-show', () => win.show());
  // links open in the real browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://')) e.preventDefault();
  });
  win.on('closed', () => (win = null));
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'togglefullscreen' },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
      ],
    },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: [{ label: 'Pulsedrop on GitHub', click: () => shell.openExternal('https://github.com/junnnnnw00/pulsedrop') }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  protocol.handle('app', (req) => {
    const u = new URL(req.url);
    let p = decodeURIComponent(u.pathname);
    if (!p || p === '/') p = '/index.html';
    const file = path.normalize(path.join(DIST, p));
    if (!file.startsWith(DIST + path.sep)) return new Response('forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });

  // getDisplayMedia() from the page → system audio, no picker.
  // macOS 14.2+: Chromium uses a CoreAudio process tap ("System Audio Recording" permission).
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      if (captureMode === 'audio-only') return callback({ audio: 'loopback' });
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      callback({ video: sources[0], audio: 'loopback' });
    } catch {
      callback(null);
    }
  });
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(['media', 'display-capture', 'fullscreen', 'clipboard-sanitized-write', 'fileSystem'].includes(permission));
  });

  registerIpc();
  buildMenu();
  createWindow();
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) createWindow();
  });
});

app.on('window-all-closed', () => app.quit());
