// Boots the desktop app (Linux/xvfb in CI-like conditions) and checks the renderer + native bridge.
const { _electron: electron } = require('playwright');
(async () => {
  const app = await electron.launch({ executablePath: require('electron'), args: ['.', '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'], cwd: __dirname + '/..' });
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', (e) => errors.push(String(e)));
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await win.waitForFunction(() => window.__pulsedrop && window.__pulsedrop.director.current >= 0, null, { timeout: 60000 });
  const info = await win.evaluate(async () => {
    const n = window.pulsedropNative;
    const files = await n.expandPaths(['/home/claude/testdata']);
    const bytes = await n.readFile(files[0]);
    let refused = '';
    try { await n.readFile('/etc/passwd'); } catch (e) { refused = 'refused'; }
    return { url: location.href, mac: document.body.classList.contains('mac-app'), files: files.length, firstBytes: bytes.length, refused, np: await n.nowPlaying(false), status: await n.captureStatus() };
  });
  console.log(JSON.stringify(info));
  // play from a path through the playlist
  await win.evaluate(async (f) => {
    document.getElementById('start').hidden = true;
  });
  await win.keyboard.press('p');
  const added = await win.evaluate(async () => {
    const P = window.__pulsedrop;
    return document.querySelectorAll('#tracks li').length;
  });
  await win.screenshot({ path: '/home/claude/shots/electron.png' });
  console.log('tracks rows', added, 'errors', JSON.stringify(errors.slice(0, 5)));
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
