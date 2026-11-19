// Socle des outils qui font tourner le jeu dans Chrome : un serveur statique, un Chrome piloté
// par son protocole de débogage (sans interface, en WebGL logiciel ou matériel), les vues de
// référence et ce qu'il faut exécuter dans la page pour en montrer une.
// Servi à capturer.mjs, comparer-rendu.mjs, mesurer-rendu.mjs, mesurer-partie.mjs,
// chiffrer-rendu.mjs, jouer-partie.mjs et son.mjs.
import { spawn } from 'node:child_process';
import { createReadStream, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { cpus, loadavg, tmpdir } from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Racine du dépôt : le dossier que les outils servent par défaut. */
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// --- Options et chiffres des outils de mesure ----------------------------------------

/** `--taille` : `<largeur>x<hauteur>` en pixels CSS. */
export function parseSize(text) {
  const size = /^(\d+)x(\d+)$/.exec(text);
  if (!size) throw new Error(`--taille : attendu <largeur>x<hauteur>, pas « ${text} »`);
  return [Number(size[1]), Number(size[2])];
}

/** La valeur numérique de l'option `--name`, vérifiée par `check`. */
export function optionNumber(name, value, check = (n) => n >= 0) {
  const n = Number(value);
  if (!Number.isFinite(n) || !check(n)) throw new Error(`--${name} : valeur impossible « ${value} »`);
  return n;
}

/** Un nombre à la française (virgule), `digits` décimales ; un tiret s'il manque. */
export const decimal = (n, digits = 1) => (Number.isFinite(n) ? n.toFixed(digits).replace('.', ',') : '-');

// --- Serveur statique ------------------------------------------------------------

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream',
};

/**
 * Sert le dossier `dir` sur un port libre de 127.0.0.1, sans cache. Renvoie `{ origin, close }`.
 * Un fichier absent répond 404 (le navigateur le signale dans sa console).
 */
export async function serve(dir) {
  const root = resolve(dir);
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url, 'http://x').pathname);
    let file = normalize(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) {
      response.writeHead(403).end();
      return;
    }
    try {
      if (statSync(file).isDirectory()) file = join(file, 'index.html');
      const { size } = statSync(file);
      response.writeHead(200, {
        'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
        'Content-Length': size,
        'Cache-Control': 'no-store',
      });
      createReadStream(file).pipe(response);
    } catch {
      // Le navigateur demande /favicon.ico de lui-même ; la page n'en cite pas. Tout autre
      // fichier absent est une vraie erreur, que la console de la page relève.
      response.writeHead(path === '/favicon.ico' ? 204 : 404).end();
    }
  });
  await new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', done);
  });
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((done) => server.close(done)),
  };
}

/**
 * Le jeu à ouvrir : un serveur déjà lancé (`url`, ou la variable PORT, comme du temps où il
 * fallait `./jouer.sh`), sinon le dossier `dir` servi par l'outil. Renvoie `{ origin, close }`.
 */
export async function gameServer({ url = null, dir = ROOT } = {}) {
  const target = url ?? (process.env.PORT ? `http://localhost:${process.env.PORT}` : null);
  if (target) return { origin: new URL(target).origin, close: async () => {} };
  return serve(dir);
}

// --- Chrome ------------------------------------------------------------------------

/**
 * Rendu WebGL de Chrome, par drapeaux et variables d'environnement (essayés sous Ubuntu, Chrome
 * 157, puce Intel et carte NVIDIA) :
 * - `software` : SwiftShader, images fidèles et reproductibles, vitesse sans valeur ;
 * - `hardware` : ANGLE sur OpenGL ES par EGL, sans interface, sur la carte que donne le système
 *   (la puce Intel intégrée, comme le Chrome ordinaire de cette machine : la cible du jeu).
 *   ANGLE sur Vulkan, sans interface, n'a pas de WebGL 2 ici ;
 * - `nvidia` : le même, sur la carte NVIDIA (déchargement PRIME du pilote propriétaire).
 */
const GRAPHICS = {
  software: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'], env: {} },
  hardware: { args: ['--use-angle=gl-egl', '--ignore-gpu-blocklist'], env: {} },
  nvidia: {
    args: ['--use-angle=gl-egl', '--ignore-gpu-blocklist'],
    env: {
      __NV_PRIME_RENDER_OFFLOAD: '1',
      __GLX_VENDOR_LIBRARY_NAME: 'nvidia',
      __EGL_VENDOR_LIBRARY_FILENAMES: '/usr/share/glvnd/egl_vendor.d/10_nvidia.json',
    },
  },
};
/** Renderer WebGL d'un rendu logiciel : une mesure de vitesse y est sans valeur. */
export const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|software|basic render/i;

/** Ce que dit un outil de mesure qui n'a obtenu qu'un rendu logiciel, avant de sortir en erreur. */
export const SOFTWARE_REFUSAL = 'Rendu LOGICIEL : Chrome n\'a pas obtenu la carte graphique. Aucune mesure ne vaut sur ce rendu, rien n\'est mesuré.';

/** Charge moyenne (sur une minute) au-delà de laquelle la machine ne mesure pas au calme. */
const BUSY_LOAD = 2;

/**
 * Affiche la charge moyenne de la machine et prévient si elle dépasse BUSY_LOAD. La carte se
 * partage avec tout ce qui dessine (un onglet de Chrome qui fait tourner le jeu, une autre
 * fenêtre 3D) : rien ne le dit ici, mais une machine occupée se voit. Renvoie la charge.
 */
export function reportLoad() {
  const [load] = loadavg();
  console.log(`Charge moyenne de la machine : ${load.toFixed(1).replace('.', ',')} (${cpus().length} cœurs).`);
  if (load > BUSY_LOAD) console.warn(`ATTENTION : la machine fait autre chose (charge au-dessus de ${BUSY_LOAD}) : chiffres à reprendre au calme, sans autre onglet ni calcul en cours.`);
  return load;
}

/** Nom de la carte qui rend la page (`WEBGL_debug_renderer_info`), à évaluer dans la page. */
export const RENDERER_NAME = `(() => {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return 'pas de WebGL 2';
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
})()`;

/**
 * Un Chrome sans interface piloté par le protocole de débogage, sur un profil temporaire effacé à
 * la fermeture. `graphics` : rendu WebGL (voir GRAPHICS). `seed` : `Math.random` à graine fixe
 * dans la page (voir SEEDED_RANDOM), null pour le vrai hasard. La page mesure `width` × `height`
 * pixels CSS, à la densité `scale`. `flags` : drapeaux de Chrome en plus (une cadence sans
 * plafond, par exemple). La console de la page est relevée dans `console`.
 */
export class Chrome {
  static async launch({ width = 1280, height = 720, scale = 1, graphics = 'software', seed = null, flags = [] } = {}) {
    if (!GRAPHICS[graphics]) throw new Error(`rendu inconnu : ${graphics} (${Object.keys(GRAPHICS).join(', ')})`);
    const { args: graphicsArgs, env } = GRAPHICS[graphics];
    const profile = mkdtempSync(join(tmpdir(), 'beausejour-chrome-'));
    const args = [
      '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
      ...graphicsArgs, ...flags,
      `--window-size=${width},${height}`,
      // Le son du jeu démarre sans geste du joueur ; il ne sort sur aucun haut-parleur.
      '--autoplay-policy=no-user-gesture-required', '--mute-audio',
      '--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
      'about:blank',
    ];
    const process_ = spawn('google-chrome', args, { stdio: 'ignore', env: { ...process.env, ...env } });
    const chrome = new Chrome(process_, profile, { width, height });
    try {
      await chrome.#connect();
      await chrome.send('Runtime.enable');
      await chrome.send('Log.enable');
      await chrome.send('Page.enable');
      await chrome.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
      if (seed !== null) await chrome.send('Page.addScriptToEvaluateOnNewDocument', { source: SEEDED_RANDOM(seed) });
    } catch (error) {
      await chrome.close().catch((cleanup) => console.error(`profil temporaire de Chrome non effacé : ${cleanup.message}`));
      throw error;
    }
    return chrome;
  }

  #process;
  #profile;
  #socket = null;
  #nextId = 0;
  #pending = new Map();
  #listeners = new Set();

  constructor(process_, profile, size) {
    this.#process = process_;
    this.#profile = profile;
    this.size = size;
    /** Messages de la console de la page, dans l'ordre : `{ level, text }` (level : error, warning, log…). */
    this.console = [];
  }

  /** Le port de débogage est choisi par Chrome (port 0) et écrit dans le profil. */
  async #connect() {
    let port = null;
    for (let i = 0; i < 100 && port === null; i++) {
      if (this.#process.exitCode !== null) throw new Error(`Chrome s'est arrêté au démarrage (code ${this.#process.exitCode})`);
      try {
        port = readFileSync(join(this.#profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
      } catch {
        await sleep(100);
      }
    }
    if (port === null) throw new Error('Chrome ne répond pas (pas de port de débogage)');
    let page = null;
    for (let i = 0; i < 50 && !page; i++) {
      try {
        page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
      } catch { /* Chrome démarre encore */ }
      if (!page) await sleep(100);
    }
    if (!page) throw new Error('Chrome n\'a pas ouvert de page');
    this.#socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((done, fail) => {
      this.#socket.addEventListener('open', done, { once: true });
      this.#socket.addEventListener('error', () => fail(new Error('connexion au protocole de débogage refusée')), { once: true });
    });
    this.#socket.addEventListener('message', (event) => this.#receive(JSON.parse(event.data)));
  }

  #receive(message) {
    if (message.id === undefined) {
      this.#record(message);
      for (const listener of this.#listeners) listener(message);
      return;
    }
    const call = this.#pending.get(message.id);
    if (!call) return;
    this.#pending.delete(message.id);
    if (message.error) call.reject(new Error(`${call.method} : ${message.error.message}`));
    else call.resolve(message.result);
  }

  /** Relève la console : exceptions non rattrapées, console.*, erreurs du navigateur (réseau…). */
  #record({ method, params }) {
    if (method === 'Runtime.exceptionThrown') {
      const { exceptionDetails: d } = params;
      this.console.push({ level: 'error', text: `exception : ${d.exception?.description ?? d.text}` });
    } else if (method === 'Runtime.consoleAPICalled') {
      const text = params.args.map((a) => a.value ?? a.description ?? a.unserializableValue ?? '').join(' ');
      this.console.push({ level: params.type === 'warning' ? 'warning' : params.type, text });
    } else if (method === 'Log.entryAdded') {
      const { level, text, url } = params.entry;
      this.console.push({ level, text: url ? `${text} (${url})` : text });
    }
  }

  /** Appelle `listener(message)` pour chaque événement du protocole ; renvoie de quoi l'arrêter. */
  listen(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  send(method, params = {}) {
    return new Promise((resolve_, reject) => {
      const id = ++this.#nextId;
      this.#pending.set(id, { resolve: resolve_, reject, method });
      this.#socket.send(JSON.stringify({ id, method, params }));
    });
  }

  /**
   * Exécute `code`, corps d'une fonction asynchrone, dans la page ; renvoie sa valeur de retour
   * (sérialisée en JSON). Une exception dans la page lève une erreur ici.
   */
  async run(code) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
      expression: `(async () => { ${code} })()`,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  /** Charge `url` et attend la fin du chargement de la page. */
  async navigate(url) {
    const loaded = new Promise((done) => {
      const stop = this.listen(({ method }) => {
        if (method !== 'Page.loadEventFired') return;
        stop();
        done();
      });
    });
    const { errorText } = await this.send('Page.navigate', { url });
    if (errorText) throw new Error(`${url} : ${errorText}`);
    await loaded;
  }

  /** Capture de la page, en PNG. */
  async screenshot() {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    return Buffer.from(data, 'base64');
  }

  /** Ferme Chrome et efface son profil (ses sous-processus y écrivent encore un instant). */
  async close() {
    if (this.#process.exitCode === null && this.#process.signalCode === null) {
      const exited = new Promise((done) => this.#process.once('exit', done));
      // Fermeture propre (Chrome range son profil), sinon de force.
      await Promise.race([this.send('Browser.close').catch(() => this.#process.kill()), sleep(3000)]);
      if (await Promise.race([exited.then(() => true), sleep(5000).then(() => false)]) === false) this.#process.kill('SIGKILL');
    }
    this.#socket?.close();
    await rm(this.#profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}

/**
 * Remplace `Math.random` par trois générateurs à graine fixe (mulberry32), avant tout script de
 * la page. three.js tire sur un flux à part (un identifiant à chaque objet créé), ses modules
 * d'exemple de `vendor/addons/` sur un troisième (le bruit de l'occlusion ambiante) : le jeu
 * garde ainsi les mêmes tirages, et l'occlusion le même bruit, d'une version à l'autre même si
 * l'une crée plus d'objets que l'autre. C'est l'appelant direct de Math.random qui décide.
 */
export const SEEDED_RANDOM = (seed) => `(() => {
  const generator = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const game = generator(${Number(seed) | 0});
  const vendor = generator(${(Number(seed) | 0) ^ 0x5bd1e995});
  const addons = generator(${(Number(seed) | 0) ^ 0x27d4eb2f});
  Math.random = () => {
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 2;
    const stack = new Error().stack;
    Error.stackTraceLimit = limit;
    const caller = stack.split('\\n')[2] ?? '';
    return caller.includes('/vendor/addons/') ? addons() : caller.includes('/vendor/') ? vendor() : game();
  };
})();`;

// --- Vues ----------------------------------------------------------------------------

/** Vues de référence nommées (tools/vues.json), dans la syntaxe de `parseView`. */
export const REFERENCE_VIEWS = JSON.parse(readFileSync(join(ROOT, 'tools', 'vues.json'), 'utf8'));

const VIEW_OPTIONS = new Set(['torche', 'secours']);

/**
 * Une vue : `<nom>=<étage>,<cx>,<cz>,<cap>[,<inclinaison>[,torche][,secours]]`, ou le nom seul
 * d'une vue de référence. <étage> : rang dans LEVELS (0 : parking) ; (cx, cz) : la case où se
 * tient l'œil ; <cap> en degrés (0 : vers -z, 90 : vers -x, -90 : vers +x) ; <inclinaison> :
 * -10 par défaut ; `torche` allume la lampe torche, `secours` laisse l'hôtel sur le secours
 * électrique (sinon le courant est rétabli : lumières franches).
 */
export function parseView(argument) {
  const [name, spec = REFERENCE_VIEWS[argument]] = argument.split('=');
  if (spec === undefined) {
    throw new Error(`vue inconnue « ${argument} » (vues de référence : ${Object.keys(REFERENCE_VIEWS).join(', ')})`);
  }
  const parts = spec.split(',');
  const numbers = parts.slice(0, 5).filter((part) => !VIEW_OPTIONS.has(part)).map(Number);
  const options = parts.filter((part) => VIEW_OPTIONS.has(part));
  if (numbers.length < 4 || numbers.some((n) => !Number.isFinite(n)) || parts.length !== numbers.length + options.length) {
    throw new Error(`vue « ${argument} » illisible : attendu <nom>=<étage>,<cx>,<cz>,<cap>[,<inclinaison>][,torche][,secours]`);
  }
  const [floor, cx, cz, yaw, pitch = -10] = numbers;
  return { name, floor, cx, cz, yaw, pitch, torch: options.includes('torche'), backup: options.includes('secours') };
}

/** Les vues demandées en arguments, ou toutes les vues de référence. */
export const viewsFrom = (args) => (args.length > 0 ? args : Object.keys(REFERENCE_VIEWS)).map(parseView);

// --- Le jeu dans la page ----------------------------------------------------------------

/** Attend une image de plus du jeu (`frames` images). */
export const WAIT_FRAMES = (frames = 1) =>
  `for (let i = 0; i < ${frames}; i++) await new Promise((r) => requestAnimationFrame(r));`;

/**
 * Attend que le jeu soit prêt (`window.hotel`, exposé par `?debug`) ; un démarrage raté (main.js
 * masque alors le choix des profils) lève l'erreur affichée à l'écran titre.
 */
export const WAIT_FOR_GAME = `
  for (let i = 0; i < 600 && !window.hotel; i++) {
    if (document.getElementById('profiles')?.hidden) throw new Error(document.querySelector('#screen-title .warn').textContent);
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!window.hotel) throw new Error('jeu non démarré au bout d\\'une minute');
`;

/** Nom de la carte qui rend le jeu, lu sur son propre contexte WebGL (expression, jeu prêt). */
export const GAME_RENDERER = `(() => {
  const gl = hotel.renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
})()`;

/**
 * Adresse du jeu servi à `origin`, exposé dans la console (`?debug`), dans la langue `language`
 * (i18n.js) : le français par défaut, quelle que soit celle de Chrome. Une révision d'avant les
 * langues ignore le paramètre : elle n'existait qu'en français.
 */
export const gamePage = (origin, language = 'fr') => `${origin}/?debug&lang=${language}`;

/**
 * Lance la partie comme un joueur, jeu prêt : dans un profil de Chrome tout neuf, le premier
 * bouton de l'écran titre accueille un nouveau joueur (« Nouveau joueur »), et le premier de
 * la vue suivante entre dans l'hôtel (« Sortir de la chambre 304 »), dans toutes les langues.
 * Attend ensuite l'état `play` (quinze secondes au plus, sinon une erreur qui dit l'état).
 */
export const START_GAME = `
  const first = () => document.querySelector('#profiles form button');
  for (let i = 0; i < 100 && !first(); i++) await new Promise((r) => setTimeout(r, 100));
  if (!first()) throw new Error('pas de bouton « Nouveau joueur » à l\\'écran titre');
  first().click();
  document.querySelector('#profiles form button[type="submit"]').click();
  for (let i = 0; i < 150 && hotel.state !== 'play'; i++) await new Promise((r) => setTimeout(r, 100));
  if (hotel.state !== 'play') throw new Error('la partie ne commence pas (état ' + hotel.state + ')');
`;

/**
 * Prépare le jeu pour montrer des vues sans lancer la partie : tire l'énigme et l'affiche sur
 * le radio-réveil (comme Game.#begin, sans entrer dans l'hôtel), masque l'écran titre et le fondu.
 */
const PREPARE_VIEWS = `
  ${WAIT_FOR_GAME}
  const [{ drawPuzzle }, { drawAlarmDial }] = await Promise.all([import('/src/puzzle.js'), import('/src/world.js')]);
  drawPuzzle(null);
  drawAlarmDial();
  document.getElementById('screen-title').style.display = 'none';
  document.getElementById('fade').style.display = 'none';
`;

/**
 * Place l'œil pour la vue `view` : courant, torche, étage (le jeu l'éclaire de lui-même à chaque
 * image), œil, puis la poussière. Rien ne bouge : la partie n'est pas lancée.
 */
export const SHOW_VIEW = ({ floor, cx, cz, yaw, pitch, torch, backup }) => `
  for (const f of hotel.floors) for (const light of f.lights) light.setPower(${!backup});
  hotel.player.setFlashlight(${torch});
  const floor = hotel.floors[${floor}];
  if (!floor) throw new Error('pas d\\'étage de rang ${floor}');
  for (const f of hotel.floors) f.group.visible = f === floor;
  hotel.floor = floor;
  // Les monstres ne prennent leur poste qu'à leur première mise à jour, qui demande le son
  // (pas démarré ici) : on y pose leur corps, debout, sans pose de marche ; couché ou assis
  // pour ceux qui se reposent (dormeur, client assis). Le corps est à leur vue (MonsterView) ;
  // une révision d'avant la séparation (comparer-rendu --ref) le portait sur le monstre.
  const { poseAtRest } = await import('/src/characters.js');
  const bodies = floor.monsterViews?.map((view) => [view.monster, view.body]) ?? floor.monsters.map((m) => [m, m.body]);
  for (const [monster, body] of bodies) {
    if (monster.perch) {
      poseAtRest(body, 1, monster.perch, { time: 0 });
      continue;
    }
    const { x, z } = monster.position;
    body.root.position.set(x, floor.grid.heightAt(x, z), z);
  }
  const [x, z] = [${cx} * 2 + 1, ${cz} * 2 + 1];
  hotel.camera.rotation.order = 'YXZ';
  hotel.camera.position.set(x, floor.grid.heightAt(x, z) + 1.6, z);
  hotel.camera.rotation.set(${pitch} * Math.PI / 180, ${yaw} * Math.PI / 180, 0);
  hotel.camera.updateMatrixWorld(true);
  hotel.dust.update(0.016, hotel.camera, floor, hotel.player.flashlight, hotel.renderer.domElement.height);
`;

/** Ouvre le jeu servi à `origin`, dans la langue `language`, et le prépare à montrer des vues (voir SHOW_VIEW). */
export async function openForViews(chrome, origin, language = 'fr') {
  await chrome.navigate(gamePage(origin, language));
  await chrome.run(PREPARE_VIEWS);
}

/** Montre la vue et la capture (PNG), une fois que le jeu l'a dessinée. */
export async function captureView(chrome, view) {
  await chrome.run(SHOW_VIEW(view) + WAIT_FRAMES(3));
  return chrome.screenshot();
}

/** Les erreurs relevées dans la console (exceptions, console.error, erreurs du navigateur). */
export const consoleErrors = (chrome) => chrome.console.filter(({ level }) => level === 'error');
