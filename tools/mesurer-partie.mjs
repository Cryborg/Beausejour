// Mesure ce que vit le joueur, dans la vraie boucle du jeu : une partie lancée par l'écran
// titre, un joueur qui marche d'une case à l'autre, les monstres vivants (inoffensifs), le son
// réel, sur la vraie carte graphique. Ce que mesurer-rendu.mjs ne voit pas sur une vue
// immobile : les images en retard, ce qui se prépare en pleine partie, le coût de la logique et
// du son, le régulateur de résolution qui cherche son cran.
//
// usage : node tools/mesurer-partie.mjs [--parcours <a,b,…>] [--secondes <n>] [--cran <n>]
//           [--profil] [--retard <pourcent>] [--taille <L>x<H>] [--densite <n>] [--nvidia]
//           [--json <fichier>] [--url <adresse>] [--dossier-jeu <dossier>]
//   --parcours : parmi ceux de ROUTES (tous par défaut), joués dans l'ordre de ROUTES quel que
//   soit celui de l'option : le secours ne revient pas une fois le courant rétabli.
//   --secondes : durée de la promenade de chaque parcours (20 par défaut).
//   --cran : fige le cran du régulateur de résolution (sinon il le choisit, comme en jeu).
//   --profil : profil du fil principal pendant chaque parcours, dépouillé.
//   --retard : sortie 1 si, sur un parcours, la part des images en retard depuis le dernier
//   changement de cran dépasse ce pourcentage.
//   --taille : la fenêtre, en pixels CSS (1920x1080 par défaut) ; --densite : pixels de l'écran
//   par pixel CSS (1 par défaut). --nvidia : la carte NVIDIA plutôt que la puce intégrée.
//   --json : écrit les résultats dans ce fichier, pour comparer deux exécutions.
//   --url : un serveur du jeu déjà lancé ; --dossier-jeu : servir ce dossier plutôt que le
//   dépôt (l'export d'une autre révision, pour mesurer deux versions dos à dos).
//
// Le joueur marche (touche avancer tenue, cap tourné vers la case suivante d'un chemin de l'A*
// du jeu, portes fermées ouvertes en chemin par `hotel.toggleDoor`) d'une case atteignable à une
// autre, tirées au hasard à graine fixe : les mêmes trajets d'une exécution à l'autre, au temps
// près. Les monstres vivent, entendent et accourent, mais n'attrapent personne.
//
// L'outil enveloppe ce que le jeu appelle une fois par image : `hotel.clock.getDelta` (début
// d'image), `hotel.post.render` (rendu), `hotel.gpuTimer.read` (temps de la carte, que le
// régulateur lit dans `#regulate`), `hotel.regulator.update` ou `idle` (fin d'image).
//
// Sortie 1 : rendu logiciel, erreur de console, partie qui ne démarre pas ou quitte l'état
// `play`, aucune image relevée, programme compilé ou texture envoyée en pleine partie,
// `--retard` dépassé.
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  Chrome, ROOT, SOFTWARE_REFUSAL, SOFTWARE_RENDERER, consoleErrors, decimal, gameServer, optionNumber, parseSize, reportLoad, sleep,
} from './chrome.mjs';
import { GO_TO_FLOOR, SET_LIGHTS, startLiveGame, summarize } from './partie.mjs';

/** Les parcours : un étage (rang dans LEVELS), le courant et la lampe torche. */
const ROUTES = {
  secours: { label: 'le 3e sans courant, torche allumée', floor: 4, powered: false, torch: true },
  hall: { label: 'le rez-de-chaussée sous courant, torche éteinte', floor: 1, powered: true, torch: false },
  etage: { label: 'le 2e sous courant, torche éteinte', floor: 3, powered: true, torch: false },
};

/** Attente après l'arrivée sur l'étage, avant de compter (ms) : le fondu, les monstres qui reprennent leur poste. */
const SETTLE_MS = 1000;
/** Une image est en retard au-delà de ce multiple du temps d'une image à la cadence visée. */
const LATE_FACTOR = 1.05;
/** Relevé du fil audio (ms). */
const AUDIO_POLL_MS = 200;
/** Échantillonnage du profil (µs). */
const PROFILE_INTERVAL_US = 200;
/** Une tâche du profil plus longue que ceci (ms) est détaillée. */
const LONG_RUN_MS = 28;
/** Pires images détaillées par parcours. */
const WORST = 5;

const { values } = parseArgs({
  options: {
    parcours: { type: 'string' },
    secondes: { type: 'string', default: '20' },
    cran: { type: 'string' },
    profil: { type: 'boolean', default: false },
    retard: { type: 'string' },
    taille: { type: 'string', default: '1920x1080' },
    densite: { type: 'string', default: '1' },
    nvidia: { type: 'boolean', default: false },
    json: { type: 'string' },
    url: { type: 'string' },
    'dossier-jeu': { type: 'string' },
  },
});
const [width, height] = parseSize(values.taille);
const scale = optionNumber('densite', values.densite, (n) => n > 0);
const seconds = optionNumber('secondes', values.secondes, (n) => n > 0);
const pinnedStep = values.cran === undefined ? null : optionNumber('cran', values.cran, (n) => Number.isInteger(n) && n >= 0);
const lateLimit = values.retard === undefined ? null : optionNumber('retard', values.retard);
const wanted = values.parcours?.split(',') ?? Object.keys(ROUTES);
for (const name of wanted) if (!ROUTES[name]) throw new Error(`parcours inconnu « ${name} » (${Object.keys(ROUTES).join(', ')})`);
const routes = Object.keys(ROUTES).filter((name) => wanted.includes(name));

/**
 * Dans la page, la partie lancée : enveloppe ce que le jeu appelle à chaque image pour relever,
 * image par image, `[début, calcul, dont rendu, état, temps de la carte]` (ms), et installe le
 * promeneur (`probe.wander`). Rien ne crée de requête de temps sur la carte : le chronomètre du
 * jeu (gpu-timer.js) lui céderait la place, et le régulateur jouerait à l'aveugle.
 */
const INSTRUMENT = `
  const { toCell } = await import('/src/grid.js');
  const { clock, post, regulator, renderer, gpuTimer } = hotel;
  const wrapped = { 'hotel.clock.getDelta': clock?.getDelta, 'hotel.post.render': post?.render,
    'hotel.regulator.update': regulator?.update, 'hotel.regulator.idle': regulator?.idle };
  for (const [name, fn] of Object.entries(wrapped)) {
    if (typeof fn !== 'function') throw new Error(name + ' n\\'existe pas : le jeu a changé, mesurer-partie.mjs est à revoir');
  }
  const probe = window.probe = { frames: [], marks: [], long: [], steps: [], prepared: [] };
  probe.gpu = !gpuTimer ? 'pas de hotel.gpuTimer dans cette version du jeu'
    : !gpuTimer.ext ? 'extension EXT_disjoint_timer_query_webgl2 absente' : null;
  probe.mark = (text) => probe.marks.push([performance.now(), text]);

  let start = 0;
  let renderMs = 0;
  let gpuMs = null;
  const getDelta = clock.getDelta.bind(clock);
  clock.getDelta = () => {
    start = performance.now();
    renderMs = 0;
    gpuMs = null;
    return getDelta();
  };
  const render = post.render.bind(post);
  post.render = (...args) => {
    const from = performance.now();
    try { return render(...args); } finally { renderMs += performance.now() - from; }
  };
  if (gpuTimer) {
    const read = gpuTimer.read.bind(gpuTimer);
    gpuTimer.read = () => {
      const result = read();
      if (result !== null) gpuMs = result * 1000;
      return result;
    };
  }

  // Ce qui se prépare en pleine partie, par rapport à l'état relevé par probe.reset.
  let knownPrograms = null;
  let textures = 0;
  const checkPrepared = (at, cpu) => {
    if (!knownPrograms) return;
    const { programs, memory } = renderer.info;
    const fresh = programs.filter((p) => !knownPrograms.has(p.id));
    for (const p of fresh) knownPrograms.add(p.id);
    // Comparé image à image : un changement de cran libère puis recrée les cibles du rendu
    // entre deux relevés, sans que leur nombre change.
    const sent = memory.textures - textures;
    textures = memory.textures;
    if (fresh.length === 0 && sent <= 0) return;
    const text = (fresh.length ? fresh.length + ' programme(s) compilé(s) (' + fresh.map((p) => p.name || 'sans nom').join(', ') + ')' : '')
      + (fresh.length && sent > 0 ? ', ' : '') + (sent > 0 ? sent + ' texture(s) envoyée(s)' : '');
    probe.prepared.push({ at, text, cpu });
    probe.marks.push([at, text]);
  };

  for (const name of ['update', 'idle']) {
    const original = regulator[name].bind(regulator);
    regulator[name] = (...args) => {
      const end = performance.now();
      probe.frames.push([start, end - start, renderMs, hotel.state, gpuMs]);
      checkPrepared(end, end - start);
      const before = regulator.step;
      const result = original(...args);
      if (${pinnedStep === null} && regulator.step !== before) {
        probe.steps.push([end, before, regulator.step]);
        probe.marks.push([end, 'cran ' + before + ' → ' + regulator.step]);
      }
      return result;
    };
  }

  /** Repart de zéro : relevés vidés, programmes et textures déjà là tenus pour connus. */
  probe.reset = () => {
    for (const list of [probe.frames, probe.marks, probe.long, probe.steps, probe.prepared]) list.length = 0;
    knownPrograms = new Set(renderer.info.programs.map((p) => p.id));
    textures = renderer.info.memory.textures;
  };

  // Tâches longues du fil principal (ramasse-miettes, compilation...), vues par le navigateur.
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) probe.long.push([entry.startTime, entry.duration]);
  }).observe({ entryTypes: ['longtask'] });

  const nextFrame = () => new Promise((r) => requestAnimationFrame(r));
  // Hasard à graine fixe, à part de Math.random : les mêmes trajets d'une exécution à l'autre.
  let seed = 12345;
  const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  /** Délai pour atteindre la case suivante d'un chemin (ms) : au-delà, le joueur est bloqué. */
  const CELL_DEADLINE = 4000;
  /** Rotation la plus forte par image (rad), à peu près celle d'une souris. */
  const MAX_TURN = 0.07;
  /** Cases de la cage d'escalier, où l'on changerait d'étage. */
  const STAIRS = 'LABM';

  /** Marche jusqu'à la case (cx, cz) par l'A* du jeu, en ouvrant les portes ; faux si bloqué. */
  probe.walkTo = async (cx, cz, until, counts) => {
    const { player, input } = hotel;
    const { grid, passable, doors } = hotel.floor;
    const path = grid.findPath([toCell(player.position.x), toCell(player.position.z)], [cx, cz], passable);
    if (!path) return false;
    input.down.add('KeyW');
    try {
      for (const [px, pz] of path) {
        const [tx, tz] = [px * 2 + 1, pz * 2 + 1];
        const deadline = performance.now() + CELL_DEADLINE;
        for (;;) {
          if (hotel.state !== 'play') return false;
          const dx = tx - player.position.x;
          const dz = tz - player.position.z;
          const distance = Math.hypot(dx, dz);
          if (distance < 0.4) break;
          if (grid.isDoor(px, pz) && grid.isClosedDoor(px, pz) && distance < 1.9) {
            const door = doors.find((d) => d.cell[0] === px && d.cell[1] === pz);
            if (door.locked) return false;
            hotel.toggleDoor(door);
            counts.doors++;
            probe.mark('porte ouverte en ' + px + ', ' + pz);
          }
          let turn = Math.atan2(-dx, -dz) - player.yaw;
          turn = Math.atan2(Math.sin(turn), Math.cos(turn));
          player.yaw += Math.max(-MAX_TURN, Math.min(MAX_TURN, turn));
          if (performance.now() > Math.min(deadline, until)) return false;
          await nextFrame();
        }
      }
      return true;
    } finally {
      input.down.delete('KeyW');
    }
  };

  /** Se promène \`seconds\` s sur l'étage, d'une case atteignable à une autre (cinq cases au moins). */
  probe.wander = async (seconds) => {
    const until = performance.now() + seconds * 1000;
    const { grid, passable } = hotel.floor;
    const cells = [];
    for (let cz = 0; cz < grid.rows.length; cz++) {
      for (let cx = 0; cx < grid.rows[cz].length; cx++) {
        if (passable(cx, cz) && !STAIRS.includes(grid.char(cx, cz))) cells.push([cx, cz]);
      }
    }
    const counts = { legs: 0, failed: 0, doors: 0 };
    while (performance.now() < until && hotel.state === 'play') {
      const [cx, cz] = cells[Math.floor(random() * cells.length)];
      const from = [toCell(hotel.player.position.x), toCell(hotel.player.position.z)];
      const path = grid.findPath(from, [cx, cz], passable);
      if (!path || path.length < 5 || path.some(([px, pz]) => STAIRS.includes(grid.char(px, pz)) || grid.isLockedDoor(px, pz))) {
        await nextFrame();
        continue;
      }
      probe.mark('départ vers ' + cx + ', ' + cz + ' (' + path.length + ' cases)');
      if (await probe.walkTo(cx, cz, until, counts)) counts.legs++;
      else if (performance.now() < until) counts.failed++;
    }
    return { ...counts, state: hotel.state };
  };
`;

/** Dans la page, après un parcours : les relevés. */
const COLLECT = `
  return {
    frames: probe.frames, marks: probe.marks, long: probe.long, steps: probe.steps, prepared: probe.prepared,
    step: hotel.regulator.step, scale: hotel.regulator.scale,
    canvas: [hotel.renderer.domElement.width, hotel.renderer.domElement.height],
    state: hotel.state, baseLatency: hotel.audio.ctx?.baseLatency ?? null, gpu: probe.gpu,
  };
`;

// --- Dépouillement -------------------------------------------------------------------

/** Les relevés d'un parcours, image par image, en chiffres. `target` : cadence visée (null si inconnue). */
function analyze(data, target) {
  const frames = data.frames.filter(([, , , state]) => state === 'play');
  const origin = frames[0]?.[0] ?? 0;
  const at = (time) => (time - origin) / 1000;
  const intervals = [];
  for (let i = 1; i < frames.length; i++) intervals.push({ time: frames[i][0], ms: frames[i][0] - frames[i - 1][0], previous: frames[i - 1] });
  const limit = target === null ? null : LATE_FACTOR * 1000 / target;
  const lateShare = (list) => (limit === null || list.length === 0 ? null : 100 * list.filter(({ ms }) => ms > limit).length / list.length);
  const lastChange = data.steps.at(-1)?.[0] ?? -Infinity;
  const settled = intervals.filter(({ time }) => time > lastChange);
  const interval = summarize(intervals.map(({ ms }) => ms));
  const worst = intervals.toSorted((a, b) => b.ms - a.ms).slice(0, WORST).map(({ time, ms, previous }) => {
    const mark = data.marks.findLast(([t]) => t <= time);
    return { at: at(time), ms, previousCpu: previous[1], mark: mark && { text: mark[1], ago: (time - mark[0]) / 1000 } };
  });
  return {
    frames: frames.length,
    fps: 1000 / interval.mean,
    interval,
    lateLimit: limit,
    late: lateShare(intervals),
    lateSettled: lateShare(settled),
    settledFrames: settled.length,
    settledSince: Number.isFinite(lastChange) ? at(lastChange) : null,
    cpu: summarize(frames.map(([, cpu]) => cpu)),
    render: summarize(frames.map(([, , renderMs]) => renderMs)),
    logic: summarize(frames.map(([, cpu, renderMs]) => cpu - renderMs)),
    gpu: summarize(frames.map(([, , , , gpu]) => gpu).filter((gpu) => gpu !== null)),
    steps: data.steps.map(([time, from, to]) => ({ at: at(time), from, to })),
    prepared: data.prepared.map(({ at: time, text, cpu }) => ({ at: at(time), text, cpu })),
    worst,
    long: data.long.map(([time, duration]) => ({ at: at(time), duration })),
  };
}

/**
 * Dépouille un profil du processeur (échantillons) : la part du temps occupée, le temps propre
 * et le temps cumulé de chaque fonction, et les tâches (échantillons occupés de suite).
 */
function digest(profile) {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const parent = new Map();
  for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
  const name = (node) => {
    const { functionName, url, lineNumber } = node.callFrame;
    const file = /\/src\//.test(url) ? url.replace(/^.*\/src\//, 'src/') : url.replace(/^.*\//, '');
    return `${functionName || '(anonyme)'} ${file}:${lineNumber + 1}`;
  };
  const add = (map, key, ms) => map.set(key, (map.get(key) ?? 0) + ms);
  const self = new Map();
  const inclusive = new Map();
  const runs = [];
  let run = null;
  let busy = 0;
  profile.samples.forEach((id, i) => {
    const ms = profile.timeDeltas[i] / 1000;
    const node = byId.get(id);
    if (node.callFrame.functionName === '(idle)') {
      if (run) runs.push(run);
      run = null;
      return;
    }
    busy += ms;
    add(self, name(node), ms);
    const seen = new Set();
    for (let at = id; at !== undefined; at = parent.get(at)) seen.add(name(byId.get(at)));
    for (const key of seen) add(inclusive, key, ms);
    run ??= { ms: 0, self: new Map(), inclusive: new Map() };
    run.ms += ms;
    add(run.self, name(node), ms);
    for (const key of seen) add(run.inclusive, key, ms);
  });
  if (run) runs.push(run);
  return { busy, self, inclusive, runs };
}

const isGame = (key) => / src\//.test(key);
const top = (map, n, filter = () => true) => [...map].filter(([key]) => filter(key)).toSorted((a, b) => b[1] - a[1]).slice(0, n);

function printProfile(profile, wallSeconds, fps) {
  const { busy, self, inclusive, runs } = digest(profile);
  const share = (ms) => `${decimal(100 * ms / busy).padStart(5)} %`;
  console.log(`\n  Profil : fil principal occupé ${decimal(busy / 10 / wallSeconds, 0)} % du temps (${decimal(busy / wallSeconds / fps)} ms par image).`);
  console.log('  temps propre :');
  for (const [key, ms] of top(self, 20)) console.log(`    ${share(ms)}  ${key}`);
  console.log('  temps cumulé, fonctions du jeu :');
  for (const [key, ms] of top(inclusive, 25, isGame)) console.log(`    ${share(ms)}  ${key}`);
  const long = runs.filter((r) => r.ms >= LONG_RUN_MS).toSorted((a, b) => b.ms - a.ms);
  const list = (map, n, filter) => top(map, n, filter).map(([key, ms]) => `${key} ${decimal(ms, 0)}`).join(' | ');
  for (const r of long) {
    console.log(`  tâche de ${decimal(r.ms, 0)} ms : propre ${list(r.self, 4)}`);
    console.log(`      cumulé (jeu) ${list(r.inclusive, 7, isGame)}`);
  }
}

const row = (label, s) => `${label.padEnd(24)}${[s.mean, s.p50, s.p95, s.p99, s.max].map((n) => decimal(n).padStart(8)).join('')}`;
const percent = (n) => (n === null ? 'non compté' : `${decimal(n)} %`);

function printRoute(name, route, result, data, walk, audio) {
  console.log(`\n== ${name} : ${route.label} ==`);
  const changes = result.steps.map(({ at, from, to }) => `${from} → ${to} à ${decimal(at)} s`).join(', ');
  const stepText = pinnedStep === null ? `cran ${data.step} à la fin${changes ? ` (${changes})` : ', sans changement'}` : `cran figé à ${pinnedStep}`;
  console.log(`${result.frames} images, ${decimal(result.fps)} images/s ; ${stepText} ; canvas ${data.canvas.join(' × ')}`);
  console.log(`Trajets menés au bout : ${walk.legs} ; interrompus (bloqué, porte verrouillée) : ${walk.failed} ; portes ouvertes : ${walk.doors}.`);
  console.log(`${''.padEnd(24)}${['moy', 'méd', 'p95', 'p99', 'pire'].map((h) => h.padStart(8)).join('')}`);
  console.log(row('intervalle (ms)', result.interval));
  console.log(row('calcul (ms)', result.cpu));
  console.log(row('  dont rendu (ms)', result.render));
  console.log(row('  dont logique (ms)', result.logic));
  if (data.gpu) console.log(`${'carte (ms)'.padEnd(24)}non mesurée : ${data.gpu}`);
  else console.log(row('carte (ms)', result.gpu));
  console.log(row('fil audio (% budget)', audio.capacity));
  if (result.lateLimit === null) {
    console.log('Images en retard : non comptées, la cadence visée (RENDER.resolution.target) manque à cette version du jeu.');
  } else {
    const settled = result.settledSince === null ? 'pas de changement de cran'
      : `${percent(result.lateSettled)} depuis le dernier changement de cran, à ${decimal(result.settledSince)} s (${result.settledFrames} images)`;
    console.log(`Images en retard (plus de ${decimal(result.lateLimit)} ms) : ${percent(result.late)} sur tout le parcours ; ${settled}.`);
  }
  const callback = audio.callback === null ? 'non relevés' : `toutes les ${decimal(audio.callback.mean, 2)} ms, écart-type ${decimal(audio.callback.deviation, 2)} ms`;
  console.log(`Rappels du fil audio : ${callback} ; tampon du contexte ${data.baseLatency === null ? 'inconnu' : `${decimal(data.baseLatency * 1000)} ms`}.`);
  if (result.prepared.length === 0) console.log('Préparé en pleine partie : rien.');
  for (const { at, text, cpu } of result.prepared) console.log(`PRÉPARÉ EN PLEINE PARTIE à ${decimal(at)} s : ${text} (image de ${decimal(cpu)} ms de calcul)`);
  console.log('Pires images :');
  for (const { at, ms, previousCpu, mark } of result.worst) {
    const after = mark ? `, ${decimal(mark.ago)} s après « ${mark.text} »` : '';
    console.log(`  ${decimal(ms).padStart(6)} ms à ${decimal(at)} s (calcul de l'image d'avant ${decimal(previousCpu)} ms${after})`);
  }
  const long = result.long.map(({ duration }) => decimal(duration, 0)).join(', ');
  console.log(`Tâches longues : ${result.long.length === 0 ? 'aucune' : `${result.long.length} (${long} ms)`}.`);
}

// --- Mesure ----------------------------------------------------------------------------

/** Relève la part du budget du fil audio et l'intervalle de ses rappels, toutes les AUDIO_POLL_MS ms, jusqu'à `stop()`. */
function pollAudio(chrome, contextId) {
  const capacity = [];
  const means = [];
  const variances = [];
  let running = true;
  const done = (async () => {
    while (running && contextId !== null) {
      const { realtimeData: d } = await chrome.send('WebAudio.getRealtimeData', { contextId });
      capacity.push(d.renderCapacity * 100);
      means.push(d.callbackIntervalMean * 1000);
      variances.push(d.callbackIntervalVariance * 1e6);
      await sleep(AUDIO_POLL_MS);
    }
  })();
  return async () => {
    running = false;
    await done;
    const average = (list) => list.reduce((a, b) => a + b, 0) / list.length;
    return {
      capacity: summarize(capacity),
      callback: means.length ? { mean: average(means), deviation: Math.sqrt(average(variances)) } : null,
    };
  };
}

const failures = [];
const report = { date: new Date().toISOString(), window: { width, height, scale }, seconds, pinnedStep, routes: {} };

async function measure(chrome, origin) {
  let audioContext = null;
  chrome.listen(({ method, params }) => {
    if (method === 'WebAudio.contextCreated' && params.context.contextType === 'realtime') audioContext = params.context.contextId;
  });
  await chrome.send('WebAudio.enable');
  const game = await startLiveGame(chrome, origin, { step: pinnedStep });
  console.log(`Carte graphique : ${game.renderer}`);
  if (SOFTWARE_RENDERER.test(game.renderer)) {
    failures.push(SOFTWARE_REFUSAL);
    return;
  }
  await chrome.run(INSTRUMENT);
  const timer = await chrome.run('return probe.gpu;');
  console.log(`Fenêtre ${width} × ${height} (densité ${scale}), canvas ${game.canvas.join(' × ')} au départ ; cadence visée ${game.target ?? 'inconnue'} ; temps de la carte ${timer ? `non mesuré (${timer})` : 'mesuré par le jeu (gpu-timer.js)'}.`);
  report.renderer = game.renderer;
  report.target = game.target;
  report.load = reportLoad();
  if (audioContext === null) console.warn('Pas de contexte audio relevé : le fil audio ne sera pas mesuré.');
  if (lateLimit !== null && game.target === null) failures.push('--retard demandé, mais la cadence visée (RENDER.resolution.target) manque à cette version du jeu');

  for (const name of routes) {
    const route = ROUTES[name];
    await chrome.run(`
      ${SET_LIGHTS(route)}
      ${GO_TO_FLOOR(route.floor)}
      await new Promise((r) => setTimeout(r, ${SETTLE_MS}));
      probe.reset();
    `);
    if (values.profil) {
      await chrome.send('Profiler.enable');
      await chrome.send('Profiler.setSamplingInterval', { interval: PROFILE_INTERVAL_US });
      await chrome.send('Profiler.start');
    }
    const stopAudio = pollAudio(chrome, audioContext);
    const began = Date.now();
    const walk = await chrome.run(`return await probe.wander(${seconds});`);
    const wallSeconds = (Date.now() - began) / 1000;
    const audio = await stopAudio();
    const profile = values.profil ? (await chrome.send('Profiler.stop')).profile : null;
    const data = await chrome.run(COLLECT);

    if (data.frames.length === 0) {
      failures.push(`${name} : aucune image relevée. Le jeu n'appelle plus ce que l'outil enveloppe (hotel.clock.getDelta, hotel.post.render, hotel.regulator.update ou idle) : mesurer-partie.mjs est à revoir`);
      continue;
    }
    const result = analyze(data, game.target);
    printRoute(name, route, result, data, walk, audio);
    if (profile) printProfile(profile, wallSeconds, result.fps);
    report.routes[name] = { ...result, walk, audio, step: data.step, canvas: data.canvas, gpuMissing: data.gpu };

    if (walk.state !== 'play') failures.push(`${name} : la partie a quitté l'état play (état ${walk.state})`);
    if (result.prepared.length > 0) failures.push(`${name} : ${result.prepared.length} préparation(s) en pleine partie (programmes compilés ou textures envoyées), contre la norme « Rien ne se prépare en pleine partie »`);
    if (lateLimit !== null && result.lateSettled !== null && result.lateSettled > lateLimit) {
      failures.push(`${name} : ${decimal(result.lateSettled)} % d'images en retard depuis le dernier changement de cran, au-delà de --retard ${values.retard} %`);
    }
    if (walk.state !== 'play') break;
  }
  for (const { text } of consoleErrors(chrome)) failures.push(`console : ${text}`);
  if (values.json) {
    writeFileSync(values.json, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`\nRésultats écrits dans ${values.json}`);
  }
}

const server = await gameServer({ url: values.url, dir: values['dossier-jeu'] ?? ROOT });
// Pas de graine (`seed`) : le Math.random à graine fixe du socle remonte la pile d'appels à
// chaque tirage pour savoir qui tire, ce qui coûte et fausserait les temps mesurés.
const chrome = await Chrome.launch({ width, height, scale, graphics: values.nvidia ? 'nvidia' : 'hardware' });
try {
  await measure(chrome, server.origin);
} finally {
  await chrome.close();
  await server.close();
}
if (failures.length > 0) {
  console.error(`\nÉchec :\n${failures.map((f) => `- ${f}`).join('\n')}`);
  process.exit(1);
}
console.log('\nRien à redire.');
