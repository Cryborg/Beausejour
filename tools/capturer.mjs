// Captures du jeu dans Chrome sans interface, WebGL en logiciel (SwiftShader) : de quoi voir
// un rendu quand l'extension Chrome n'est pas joignable (le navigateur intégré de l'app
// Claude n'a pas WebGL). Le jeu doit tourner (`./jouer.sh`, ou PORT=8765 par défaut).
//
// usage : node tools/capturer.mjs <dossier> <nom>=<étage>,<cx>,<cz>,<cap>[,<inclinaison>[,<option>...]] ...
//   <étage> : rang dans LEVELS (0 : parking) ; (cx, cz) : la case où se tient l'œil ;
//   <cap> en degrés (0 : vers -z, 90 : vers -x, -90 : vers +x) ; <inclinaison> : -10 par défaut ;
//   options : `torche` allume la lampe torche, `secours` laisse l'hôtel sur le secours électrique
//   (sinon le courant est rétabli : lumières franches).
//
// L'écran titre est masqué ; la partie n'est pas lancée, rien ne bouge, sauf la poussière en
// suspension, mise à jour pour la vue. Une capture <dossier>/<nom>.png par vue.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [outDir, ...views] = process.argv.slice(2);
if (!outDir || views.length === 0) {
  console.error('usage : node tools/capturer.mjs <dossier> <nom>=<étage>,<cx>,<cz>,<cap>[,<inclinaison>[,torche][,secours]] ...');
  process.exit(1);
}
const GAME_URL = `http://localhost:${process.env.PORT ?? 8765}/?debug`;
const DEBUG_PORT = 9333;
const [WIDTH, HEIGHT] = [1280, 720];
mkdirSync(outDir, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'beausejour-chrome-'));
const chrome = spawn('google-chrome', [
  '--headless=new', `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${profile}`,
  '--use-angle=swiftshader', '--enable-unsafe-swiftshader', `--window-size=${WIDTH},${HEIGHT}`,
  '--no-first-run', '--no-default-browser-check', 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function pageSocket() {
  for (let i = 0; i < 50; i++) {
    try {
      const page = (await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json()).find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* Chrome démarre encore */ }
    await sleep(200);
  }
  throw new Error('Chrome ne répond pas');
}

// Dans la page : attend le jeu, tire l'énigme et l'affiche sur le radio-réveil (comme
// Game.#begin, sans entrer dans l'hôtel), masque l'écran titre et le fondu.
const PREPARE = `
  for (let i = 0; i < 100 && !window.hotel; i++) await new Promise((r) => setTimeout(r, 300));
  if (!window.hotel) throw new Error(document.querySelector('#screen-title .warn')?.textContent || 'jeu non démarré');
  const [{ drawPuzzle }, { drawAlarmDial }] = await Promise.all([import('/src/puzzle.js'), import('/src/world.js')]);
  drawPuzzle(null);
  drawAlarmDial();
  document.getElementById('screen-title').style.display = 'none';
  document.getElementById('fade').style.display = 'none';
`;
// Dans la page : courant, torche, étage (le jeu l'éclaire de lui-même à chaque image), œil,
// puis la poussière.
const VIEW = (floor, cx, cz, yaw, pitch, options) => `
  const powered = ${!options.includes('secours')};
  for (const f of hotel.floors) for (const light of f.lights) light.setPower(powered);
  hotel.player.setFlashlight(${options.includes('torche')});
  const floor = hotel.floors[${floor}];
  for (const f of hotel.floors) f.group.visible = f === floor;
  hotel.floor = floor;
  // Les monstres ne prennent leur poste qu'à leur première mise à jour, qui demande le son
  // (pas démarré ici) : on y pose leur corps, debout, sans pose de marche.
  for (const monster of floor.monsters) {
    const { x, z } = monster.position;
    monster.body.root.position.set(x, floor.grid.heightAt(x, z), z);
  }
  const [x, z] = [${cx} * 2 + 1, ${cz} * 2 + 1];
  hotel.camera.rotation.order = 'YXZ';
  hotel.camera.position.set(x, floor.grid.heightAt(x, z) + 1.6, z);
  hotel.camera.rotation.set(${pitch} * Math.PI / 180, ${yaw} * Math.PI / 180, 0);
  hotel.camera.updateMatrixWorld(true);
  hotel.dust.update(0.016, hotel.camera, floor, hotel.player.flashlight, hotel.renderer.domElement.height);
`;

const socket = new WebSocket(await pageSocket());
await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }));
let nextId = 0;
const pending = new Map();
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.method === 'Runtime.exceptionThrown') console.error('exception :', message.params.exceptionDetails.exception?.description);
  const call = pending.get(message.id);
  if (!call) return;
  pending.delete(message.id);
  if (message.error) call.reject(new Error(message.error.message));
  else call.resolve(message.result);
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++nextId;
  pending.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params }));
});
async function run(code) {
  const { exceptionDetails } = await send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
}

try {
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: GAME_URL });
  await sleep(1500);
  await run(PREPARE);
  for (const view of views) {
    const [name, spec] = view.split('=');
    const [floor, cx, cz, yaw, pitch = -10] = spec.split(',').slice(0, 5).map(Number);
    await run(VIEW(floor, cx, cz, yaw, pitch, spec.split(',').slice(5)));
    await sleep(700);
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    const out = join(outDir, `${name}.png`);
    writeFileSync(out, Buffer.from(data, 'base64'));
    console.log(out);
  }
} finally {
  socket.close();
  chrome.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
