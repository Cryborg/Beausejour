// Un robot qui joue la partie, du réveil à la sortie du parking, sans humain, et dit si elle se
// termine. Il pilote le jeu par `window.hotel` (exposé par `?debug`) dans un Chrome sans
// interface, mais agit comme un joueur : il se place devant un objet, le vise, lit l'invite à
// l'écran, appuie sur E, tape les codes au clavier. Il lit les codes là où un joueur les lit
// (messages à l'écran : Nina au téléphone, radio-réveil), descend et monte l'escalier en
// marchant, prend l'ascenseur par son panneau et sort en passant sous le rideau.
//
// usage : node tools/jouer-partie.mjs [--mortel] [--graine <n>] [--langue <code>] [--logiciel] [--url <adresse>] [--dossier-jeu <dossier>]
//   --mortel : les monstres peuvent tuer le robot (sinon leur portée de contact est mise à
//   -1 dans la page, `MONSTER.catchDistance` : ils vivent, entendent, accourent, défoncent les
//   portes, mais n'attrapent personne). Une mort fait alors échouer l'étape.
//   --graine : graine de Math.random, pour rejouer les mêmes codes et les mêmes tirages ; sans
//   elle, une graine tirée au hasard, affichée. Les monstres, eux, avancent au temps réel : leurs
//   rondes ne se rejouent pas à l'identique.
//   --langue : la langue de la partie (`fr` par défaut, `en` ; LANGUAGES de src/i18n.js). Le
//   robot lit les invites, les messages et les boutons dans cette langue, par leurs textes
//   (`t` d'i18n.js, dans la page) : une traduction qui casse la partie le fait échouer.
//   --logiciel : WebGL en logiciel (machine sans carte graphique ; plus lent).
//   --url : viser un serveur déjà lancé ; --dossier-jeu : servir ce dossier plutôt que le dépôt
//   (un export d'une autre révision, par exemple).
//
// À chaque étape : l'objectif affiché avance quand il le doit, la console ne relève aucune
// erreur, le robot n'est ni mort ni bloqué en pause. Il affiche le fil des étapes avec ce que
// le joueur voit et entend (messages, sous-titres, notes) et s'arrête à la première qui ne
// passe pas, en disant laquelle et pourquoi. Sortie 0 si la partie est gagnée (état `won`).
//
// Ce que le robot ne vérifie pas : qu'on arrive à pied d'un objet à l'autre (il se téléporte
// devant chaque objet, après avoir ouvert les portes fermées du chemin que trouve l'A* du jeu ;
// la marche, c'est tools/verifier-niveaux.mjs), ni que la partie est jouable avec les monstres
// (sauf --mortel, et encore : il ne s'en cache pas).
import { parseArgs } from 'node:util';
import { Chrome, GAME_RENDERER, ROOT, START_GAME, WAIT_FOR_GAME, consoleErrors, gamePage, gameServer, sleep } from './chrome.mjs';

const { values } = parseArgs({
  options: {
    mortel: { type: 'boolean', default: false },
    graine: { type: 'string' },
    langue: { type: 'string', default: 'fr' },
    logiciel: { type: 'boolean', default: false },
    url: { type: 'string' },
    'dossier-jeu': { type: 'string' },
  },
});
const seed = values.graine ?? String(Math.floor(Math.random() * 2 ** 31));

/** Une étape qui ne passe pas : le robot s'arrête et dit pourquoi. */
class StepFailure extends Error {}
const fail = (message) => { throw new StepFailure(message); };

/**
 * Aides installées dans la page (`window.robot`). Elles lisent l'écran comme le joueur
 * (objectif, invite, messages, sous-titres, notes) et placent le joueur ; elles n'appellent
 * jamais une action du scénario : le robot agit par le clavier.
 */
const INSTALL_HELPERS = `
  ${WAIT_FOR_GAME}
  const THREE = await import('three');
  const [{ toCell }, { PLAYER, MONSTER }] = await Promise.all([import('/src/grid.js'), import('/src/config.js')]);
  if (${!values.mortel}) MONSTER.catchDistance = -1;
  const $ = (id) => document.getElementById(id);
  const text = (id) => $(id).textContent.trim();
  /** Ce que le joueur a vu passer à l'écran depuis la dernière lecture (messages, sous-titres). */
  const seen = [];
  const watch = (id, kind) => new MutationObserver(() => {
    const value = text(id);
    if (value) seen.push(kind + value);
  }).observe($(id), { childList: true, characterData: true, subtree: true });
  watch('toast', 'message : ');
  watch('subtitle', 'voix : ');
  const nextFrame = () => new Promise((r) => requestAnimationFrame(r));
  const ORTHOGONAL = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  window.robot = {
    seen,
    async frames(n = 2) { for (let i = 0; i < n; i++) await nextFrame(); },
    objective: () => [...$('objective').children].map((row) => row.textContent).join(' | '),
    prompt: () => text('prompt'),
    note: () => $('note').hidden ? null : text('note-title') + ' : ' + $('note-body').textContent,
    keypad: () => $('keypad').hidden ? null : { label: text('keypad-label'), display: text('keypad-display') },
    choice: () => $('choice').hidden ? null : [...$('choice-options').children].map((li) => ({
      text: li.firstChild.textContent, selected: li.classList.contains('selected'), disabled: li.classList.contains('disabled'),
    })),
    wonStats: () => text('won-stats'),
    status() {
      return { state: hotel.state, floor: hotel.floor.level.label, x: hotel.player.position.x, z: hotel.player.position.z };
    },

    /** Le monstre le plus proche du joueur (celui qui l'a tué, après une mort) : nom et distance. */
    nearestMonster() {
      const { position } = hotel.player;
      const [monster] = hotel.floor.monsters.toSorted((a, b) => a.walker.distanceTo(position) - b.walker.distanceTo(position));
      return monster ? monster.name + ' à ' + monster.walker.distanceTo(position).toFixed(1) + ' m' : 'aucun monstre';
    },

    /** Place le joueur debout en (x, z) de l'étage affiché, regard yaw. */
    place(x, z, yaw = hotel.player.yaw) {
      hotel.player.teleport(x, z, yaw, hotel.floor.grid.heightAt(x, z));
    },

    /** Tourne le regard vers le point p (yeux du joueur compris). */
    aim(p) {
      const { player, camera } = hotel;
      const dx = p.x - player.position.x;
      const dz = p.z - player.position.z;
      player.yaw = Math.atan2(-dx, -dz);
      player.pitch = Math.atan2(p.y - camera.position.y, Math.hypot(dx, dz));
      player.syncCamera();
    },

    /**
     * Les objets interactifs de l'étage affiché dont le libellé est « label » maintenant (celui
     * qu'afficherait l'invite), ou, si « object » est donné, l'objet interactif qu'est cet objet.
     */
    entries(label, object) {
      const all = hotel.floor.interactables;
      if (object) return all.filter((entry) => entry.object === object);
      return all.filter((entry) => entry.label() === label);
    },

    /**
     * Chemin (cases, celle du joueur en tête) de la case du joueur à la case (cx, cz) par l'A*
     * du jeu, sur les cases qu'un personnage franchit (une porte fermée l'est, une porte
     * verrouillée non). Null si la case est hors d'atteinte.
     */
    path(cx, cz) {
      const { grid, passable } = hotel.floor;
      const start = [toCell(hotel.player.position.x), toCell(hotel.player.position.z)];
      if (start[0] === cx && start[1] === cz) return [start];
      const path = grid.findPath(start, [cx, cz], passable);
      return path && [start, ...path];
    },

    /**
     * Endroits d'où viser le point p : à portée de main, debout sur une case franchissable,
     * sans toucher un meuble ; triés par longueur de chemin depuis le joueur, puis par
     * distance à 1,2 m de l'objet. Chacun avec son chemin.
     */
    standPoints(p) {
      const { grid, passable, elevator } = hotel.floor;
      const [tx, tz] = [toCell(p.x), toCell(p.z)];
      const points = [];
      for (let cz = tz - 2; cz <= tz + 2; cz++) {
        for (let cx = tx - 2; cx <= tx + 2; cx++) {
          if (!passable(cx, cz)) continue;
          const path = this.path(cx, cz);
          if (!path) continue;
          for (const ox of [-0.6, -0.3, 0, 0.3, 0.6]) {
            for (const oz of [-0.6, -0.3, 0, 0.3, 0.6]) {
              const x = cx * 2 + 1 + ox;
              const z = cz * 2 + 1 + oz;
              const reach = Math.hypot(x - p.x, z - p.z);
              if (reach > PLAYER.reach - 0.4 || reach < 0.35) continue;
              const pushed = { x, z };
              grid.resolveCircle(pushed, PLAYER.radius, elevator.blockers());
              if (Math.hypot(pushed.x - x, pushed.z - z) > 0.005) continue;
              points.push({ x, z, path, rank: path.length * 10 + Math.abs(reach - 1.2) });
            }
          }
        }
      }
      return points.sort((a, b) => a.rank - b.rank);
    },

    /** Centre de l'objet (sa boîte englobante, dans le monde). */
    center(object) {
      object.updateWorldMatrix(true, true);
      const c = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3());
      return { x: c.x, y: c.y, z: c.z };
    },

    /** La prise de courant de l'étage affiché la plus proche du joueur. */
    nearestSocket() {
      const { x, z } = hotel.player.position;
      const distance = (socket) => Math.hypot(socket.position.x - x, socket.position.z - z);
      return hotel.floor.sockets.toSorted((a, b) => distance(a) - distance(b))[0];
    },

    /** Portes fermées du chemin (voir path), chacune avec la case d'où l'ouvrir. */
    closedDoors(cells) {
      const { grid, doors } = hotel.floor;
      const found = [];
      for (let i = 1; i < cells.length; i++) {
        const [cx, cz] = cells[i];
        if (!grid.isDoor(cx, cz) || !grid.isClosedDoor(cx, cz)) continue;
        const door = doors.find((d) => d.cell[0] === cx && d.cell[1] === cz);
        found.push({ from: cells[i - 1], door: this.center(door.object) });
      }
      return found;
    },

    /**
     * Deux cases voisines de la cage d'escalier, A (volée montante) et M (palier
     * intermédiaire) : on monte de A vers M, on descend de M vers A (game.js, #takeStairs).
     */
    stairPortal(up) {
      const { grid } = hotel.floor;
      for (const [mx, mz] of grid.cellsOf('M')) {
        for (const [dx, dz] of ORTHOGONAL) {
          if (grid.char(mx + dx, mz + dz) !== 'A') continue;
          const [from, to] = up ? [[mx + dx, mz + dz], [mx, mz]] : [[mx, mz], [mx + dx, mz + dz]];
          return { from, to };
        }
      }
      return null;
    },
  };
`;

// --- Pilotage depuis Node ----------------------------------------------------------

const server = await gameServer({ url: values.url, dir: values['dossier-jeu'] ?? ROOT });
const chrome = await Chrome.launch({ width: 960, height: 540, graphics: values.logiciel ? 'software' : 'hardware', seed });
const page = (code) => chrome.run(code);
const frames = (n = 2) => page(`await robot.frames(${n});`);

/** Touches, comme un joueur au clavier (par le protocole de débogage, pas par le jeu). */
const KEYS = {
  KeyE: { key: 'e', vk: 69 }, KeyW: { key: 'z', vk: 90 }, Enter: { key: 'Enter', vk: 13 },
  ArrowUp: { key: 'ArrowUp', vk: 38 }, ArrowDown: { key: 'ArrowDown', vk: 40 },
  ...Object.fromEntries([...'0123456789'].map((d) => [`Digit${d}`, { key: d, vk: 48 + Number(d) }])),
};
const keyEvent = (type, code) => chrome.send('Input.dispatchKeyEvent', {
  type, code, key: KEYS[code].key, windowsVirtualKeyCode: KEYS[code].vk, nativeVirtualKeyCode: KEYS[code].vk,
});
async function press(code) {
  await keyEvent('rawKeyDown', code);
  await keyEvent('keyUp', code);
  await frames(2);
}
async function type(digits) {
  for (const digit of digits) await press(`Digit${digit}`);
  await press('Enter');
}

/** Le texte `key` (src/i18n/<langue>.json) dans la langue de la partie, tel que le jeu l'affiche. */
const text = (key, params = {}) => page(`return (await import('/src/i18n.js')).t(${JSON.stringify(key)}, ${JSON.stringify(params)});`);

/**
 * Expression régulière qui reconnaît le texte `key` à l'écran : chaque valeur de `groups`
 * (« { code: '(\\d{4})' } ») y prend la place de ce qu'insère le texte.
 */
async function textPattern(key, groups) {
  const marker = (i) => `\u0000${i}\u0000`;
  const names = Object.keys(groups);
  let source = (await text(key, Object.fromEntries(names.map((name, i) => [name, marker(i)]))))
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  names.forEach((name, i) => { source = source.replace(marker(i), groups[name]); });
  return new RegExp(source);
}

/** Échoue si le joueur vient de mourir : la vraie cause de ce qui suit. */
async function assertAlive() {
  if (await page('return hotel.state;') === 'dead') fail(`le robot a été tué (monstre le plus proche : ${await page('return robot.nearestMonster();')})`);
}

/** Attend que `condition` (expression évaluée dans la page) soit vraie, `seconds` s au plus. */
async function waitFor(condition, seconds, what) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    await assertAlive();
    const value = await page(`return ${condition};`);
    if (value) return value;
    if (Date.now() > end) fail(`au bout de ${seconds} s, toujours pas : ${what}`);
    await sleep(100);
  }
}

/**
 * Ce que le joueur a vu passer depuis la dernière lecture : affiché sous l'étape, et gardé
 * pour y lire les codes (`heard`).
 */
const heard = [];
async function drainScreen() {
  const lines = await page('return robot.seen.splice(0);');
  for (const line of lines) {
    heard.push(line);
    console.log(`      ${line}`);
  }
}

/**
 * Se place devant l'objet interactif au libellé `label` (ou l'objet désigné par l'expression
 * `object`, évaluée dans la page), le vise jusqu'à ce que l'invite à l'écran le propose, puis
 * appuie sur E. Les portes fermées du chemin sont d'abord ouvertes, comme le ferait le joueur.
 * `wait` : secondes à attendre que l'objet propose ce libellé (un téléphone qui va sonner).
 * `label` peut être une promesse (`text`).
 */
async function use(pendingLabel, { object = null, wait = 0 } = {}) {
  const label = await pendingLabel;
  const found = await waitFor(`robot.entries(${JSON.stringify(label)}, ${object ?? 'null'}).length`, wait,
    `aucun objet « ${label} » sur l'étage ${await page('return hotel.floor.level.label;')}`);
  if (found > 1) fail(`${found} objets « ${label} » sur l'étage : lequel ?`);
  const target = `robot.center(robot.entries(${JSON.stringify(label)}, ${object ?? 'null'})[0].object)`;
  const points = await page(`return robot.standPoints(${target});`);
  if (points.length === 0) fail(`« ${label} » : aucun endroit à portée de main où se tenir, ou hors d'atteinte (porte verrouillée ?)`);
  const prompts = new Set();
  for (const point of points) {
    await openDoorsOn(point.path);
    await page(`robot.place(${point.x}, ${point.z}); robot.aim(${target});`);
    await frames(2);
    await assertAlive();
    const prompt = await page('return robot.prompt();');
    prompts.add(prompt || '(aucune invite)');
    if (prompt.endsWith(`] ${label}`)) {
      await press('KeyE');
      return;
    }
  }
  fail(`impossible de viser « ${label} » : de ${points.length} endroits, l'invite disait ${[...prompts].map((p) => `« ${p} »`).join(', ')}`);
}

/** Ouvre, dans l'ordre, les portes fermées du chemin, chacune depuis la case qui la précède. */
async function openDoorsOn(path) {
  const doors = await page(`return robot.closedDoors(${JSON.stringify(path)});`);
  if (doors.length === 0) return;
  const opens = [new RegExp(`\\] ${(await text('door.open')).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
    new RegExp(`\\] ${(await textPattern('door.openNumber', { number: '\\d+' })).source}$`)];
  for (const { from, door } of doors) {
    await page(`robot.place(${from[0] * 2 + 1}, ${from[1] * 2 + 1}); robot.aim(${JSON.stringify(door)});`);
    await frames(2);
    await assertAlive();
    const prompt = await page('return robot.prompt();');
    if (!opens.some((open) => open.test(prompt))) fail(`une porte fermée barre le chemin, et son invite dit « ${prompt} »`);
    await press('KeyE');
    console.log(`      (ouvre la porte en ${from.join(', ')})`);
  }
}

/** Lit la note ouverte, l'affiche, puis la referme (E). */
async function readNote() {
  const note = await waitFor('robot.note()', 2, 'la note ne s\'ouvre pas');
  console.log(`      note : ${note.split('\n')[0]}…`);
  await press('KeyE');
  await waitFor('robot.note() === null && hotel.state === "play"', 2, 'la note ne se referme pas');
}

/** Tape `code` au clavier ouvert et le valide ; le clavier doit se refermer (code accepté). */
async function typeCode(code) {
  await waitFor('robot.keypad()', 2, 'le clavier ne s\'ouvre pas');
  await type(code);
  await waitFor('robot.keypad() === null && hotel.state === "play"', 3, `le code ${code} n'est pas accepté`);
}

/** Change d'étage par l'escalier, en marchant d'un palier à l'autre (`up` : vers le haut). */
async function takeStairs(up) {
  const before = await page('return hotel.floor.index;');
  const portal = await page(`return robot.stairPortal(${up});`);
  if (!portal) fail('pas d\'escalier sur cet étage');
  const path = await page(`return robot.path(${portal.from[0]}, ${portal.from[1]});`);
  if (!path) fail(`le palier de l'escalier (${portal.from.join(', ')}) est hors d'atteinte`);
  await openDoorsOn(path);
  const [x, z] = portal.from.map((c) => c * 2 + 1);
  const yaw = Math.atan2(-(portal.to[0] - portal.from[0]), -(portal.to[1] - portal.from[1]));
  await page(`robot.place(${x}, ${z}, ${yaw});`);
  await frames(2);
  await keyEvent('rawKeyDown', 'KeyW');
  try {
    await waitFor(`hotel.floor.index === ${before + (up ? 1 : -1)}`, 6, `passer à l'étage ${up ? 'du dessus' : 'du dessous'} en marchant`);
  } finally {
    await keyEvent('keyUp', 'KeyW');
  }
  await frames(10);
}

/** Choisit le bouton `pendingText` (un texte ou sa promesse) dans le panneau ouvert (haut et bas, puis Entrée). */
async function choose(pendingText) {
  const text = await pendingText;
  const options = await waitFor('robot.choice()', 2, 'le panneau ne s\'ouvre pas');
  const wanted = options.findIndex((o) => o.text === text);
  if (wanted < 0) fail(`pas de bouton « ${text} » : ${options.map((o) => o.text).join(', ')}`);
  if (options[wanted].disabled) fail(`le bouton « ${text} » est éteint`);
  for (let i = 0; i < options.length; i++) {
    const current = (await page('return robot.choice();')).findIndex((o) => o.selected);
    if (current === wanted) {
      await press('Enter');
      return;
    }
    await press(current < wanted ? 'ArrowDown' : 'ArrowUp');
  }
  fail(`impossible de choisir « ${text} »`);
}

/**
 * Après une cinématique, le jeu se met en pause si la souris n'est pas capturée (Game.#resumePlay) :
 * le robot fait comme un joueur au clavier, il clique sur l'écran de pause, qui la recapture.
 */
async function resumeIfPaused() {
  if (await page('return hotel.state;') !== 'paused') return;
  console.log('      (pause à la sortie de la cinématique : clic sur l\'écran de pause)');
  const [x, y] = await page('return [innerWidth / 2, innerHeight / 2];');
  for (const type of ['mousePressed', 'mouseReleased']) {
    await chrome.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  }
  await waitFor('hotel.state === "play"', 3, 'la partie reprend après le clic sur l\'écran de pause');
}

/** Le dernier message vu qui correspond à `pattern` ; échoue s'il n'y en a pas. */
function lastHeard(pattern, what) {
  const match = heard.map((line) => pattern.exec(line)).findLast(Boolean);
  if (!match) fail(`${what} : rien de tel à l'écran`);
  return match;
}

const codes = {};
/**
 * La partie, étape par étape. `advances` : l'objectif affiché doit avoir changé après l'étape.
 */
const STEPS = [
  ['Entrer dans l\'hôtel (nouveau joueur)', false, async () => {
    await page(START_GAME).catch((error) => fail(error.message));
  }],
  ['Décrocher le téléphone de la 304', false, () => use(text('phone.answer'), { wait: 10 })],
  ['Prendre la lampe de poche', true, () => use(text('take.flashlight'))],
  ['Descendre au 2e', false, () => takeStairs(false)],
  ['Descendre au 1er', false, () => takeStairs(false)],
  ['Descendre au rez-de-chaussée', true, () => takeStairs(false)],
  ['Lire le mot de Nina', true, async () => { await use(text('lobby.readNote')); await readNote(); }],
  ['Lire le registre', true, async () => { await use(text('lobby.readLedger')); await readNote(); }],
  ['Prendre la clé 307 au tableau', false, () => use(text('take.key', { number: '307' }))],
  ['Prendre le sac à dos de la bagagerie', false, () => use(text('take.backpack'))],
  ['Appeler Nina (508) depuis la réception', true, async () => {
    await use(text('phone.callFromReception'));
    await typeCode('508');
    // Le code (4 chiffres) paraît dans l'objectif, où rien d'autre n'en a quatre.
    await waitFor('/\\b\\d{4}\\b/.test(robot.objective())', 25, 'Nina décroche et dicte le code');
    await drainScreen();
    codes.tech = lastHeard(await textPattern('tip.techCode', { code: '(\\d{4})' }), 'code du local technique')[1];
    console.log(`      code du local technique lu à l'écran : ${codes.tech}`);
  }],
  ['Monter au 1er', false, () => takeStairs(true)],
  ['Monter au 2e', false, () => takeStairs(true)],
  ['Lire le post-it de la 208', false, async () => { await use(text('safeFloor.readPostit')); await readNote(); }],
  ['Regarder le radio-réveil de la 208', false, async () => {
    await use(text('safeFloor.lookAlarm'));
    await frames(2);
    await drainScreen();
    const [, hours, minutes] = lastHeard(await textPattern('safeFloor.alarmShows', { time: '(\\d\\d):(\\d\\d)' }), 'heure du radio-réveil');
    codes.safe = hours + minutes;
    console.log(`      code du coffre lu sur le radio-réveil : ${codes.safe}`);
  }],
  ['Redresser le tableau de travers', false, async () => { await use(text('safeFloor.straighten')); await sleep(1500); }],
  ['Ouvrir le coffre', false, async () => {
    await use(text('safeFloor.safe'));
    await typeCode(codes.safe);
    await sleep(1500);
  }],
  ['Prendre la clé 105 dans le coffre', false, () => use(text('take.key', { number: '105' }))],
  ['Descendre au 1er', false, () => takeStairs(false)],
  ['Ouvrir la 105 avec sa clé', false, () => use(text('door.unlockWithKey', { number: '105' }))],
  ['Prendre le bip du parking', true, () => use(text('take.remote'))],
  ['Monter au 2e', false, () => takeStairs(true)],
  ['Monter au 3e', false, () => takeStairs(true)],
  ['Ouvrir la 307 avec sa clé', false, () => use(text('door.unlockWithKey', { number: '307' }))],
  ['Prendre le fusible', true, () => use(text('take.fuse'))],
  ['Recharger la lampe sur la prise la plus proche', false, async () => {
    // La lampe est allumée depuis qu'on l'a prise : sa batterie a baissé.
    const before = await page('robot.socket = robot.nearestSocket(); return hotel.player.battery;');
    if (!(before < 1)) fail(`la batterie de la lampe n'a pas baissé depuis qu'on l'a prise (${before})`);
    await use(text('socket.charge'), { object: 'robot.socket' });
    await waitFor('hotel.charging !== null && !hotel.player.flashlightOn', 1, 'la lampe se branche et s\'éteint');
    console.log(`      batterie à ${Math.round(before * 100)} % : en charge`);
    // Débranchée, elle se rallume et s'use déjà : pleine à un rien près.
    await waitFor('hotel.charging === null && hotel.player.battery > 0.98', 25, 'la lampe finit de charger et se débranche');
    if (!await page('return hotel.player.flashlightOn;')) fail('la lampe ne s\'est pas rallumée une fois chargée');
  }],
  ['Monter au 4e', false, () => takeStairs(true)],
  ['Prendre la clé 410 à la lingerie', false, () => use(text('take.key', { number: '410' }))],
  ['Ouvrir la 410 avec sa clé', false, () => use(text('door.unlockWithKey', { number: '410' }))],
  ['Prendre la clé de manœuvre', true, () => use(text('take.liftKey'))],
  ['Monter au 5e', false, () => takeStairs(true)],
  ['Ouvrir le local technique au digicode', true, async () => {
    await use(text('topFloor.keypad'));
    await typeCode(codes.tech);
  }],
  ['Remettre le fusible', false, () => use(text('topFloor.putFuse'))],
  ['Relever le levier général', true, async () => {
    await use(text('topFloor.lever'));
    await waitFor('hotel.powered', 2, 'le courant revient');
  }],
  ['Appeler l\'ascenseur', false, async () => {
    await use(text('lift.call'));
    await waitFor('hotel.floor.elevator.isOpen', 8, 'l\'ascenseur arrive et s\'ouvre');
  }],
  ['Descendre au parking en ascenseur', true, async () => {
    await use(text('lift.panel'), { object: 'hotel.floor.elevator.insidePanel' });
    await choose(text('floor.-1'));
    await waitFor('hotel.floor.level.label === "-1" && hotel.state !== "cutscene"', 30, 'la cabine arrive au parking');
    await resumeIfPaused();
  }],
  ['Ouvrir le rideau avec le bip', true, async () => {
    await use(text('parking.openShutter'));
    await waitFor('hotel.floor.grid.shutterOpen', 20, 'le rideau se lève assez pour passer');
  }],
  ['Passer sous le rideau', false, async () => {
    // Devant la case du milieu du rideau, côté parking, face à la rue (+z, comme le veut story.js).
    await page(`
      const shutter = hotel.floor.grid.cellsOf('R');
      const [cx, cz] = shutter[Math.floor(shutter.length / 2)];
      robot.place(cx * 2 + 1, (cz - 1) * 2 + 1, Math.PI);
    `);
    await keyEvent('rawKeyDown', 'KeyW');
    try {
      await waitFor('hotel.state !== "play"', 8, 'le robot sort sous le rideau');
    } finally {
      await keyEvent('keyUp', 'KeyW');
    }
    await waitFor('hotel.state === "won"', 10, 'l\'écran de victoire (état won)');
    console.log(`      ${await page('return robot.wonStats();')}`);
  }],
];

let errorsSeen = 0;
/** Après une étape : ni mort, ni pause, ni erreur dans la console. */
async function checkHealth() {
  await assertAlive();
  if (await page('return hotel.state;') === 'paused') fail('le jeu s\'est mis en pause');
  const errors = consoleErrors(chrome).slice(errorsSeen);
  errorsSeen += errors.length;
  if (errors.length > 0) fail(`erreur dans la console : ${errors.map((e) => e.text).join(' / ')}`);
}

let failure = null;
const started = Date.now();
try {
  // La page garde le focus : une perte de focus mettrait le jeu en pause (game.js).
  await chrome.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await chrome.navigate(gamePage(server.origin, values.langue));
  await page(INSTALL_HELPERS);
  console.log(`Graine ${seed} · langue ${values.langue} · ${await page(`return ${GAME_RENDERER};`)}`);
  console.log(values.mortel ? 'Monstres mortels.' : 'Monstres inoffensifs (MONSTER.catchDistance à -1 dans la page).');
  let objective = '';
  for (const [index, [name, advances, run]] of STEPS.entries()) {
    console.log(`${String(index + 1).padStart(2)}. ${name}`);
    try {
      await run();
      await frames(3);
      await drainScreen();
      await checkHealth();
      const now = await page('return robot.objective();');
      if (advances && now === objective) fail(`l'objectif n'a pas avancé : « ${now} »`);
      if (now !== objective) console.log(`      objectif : ${now}`);
      objective = now;
    } catch (error) {
      await drainScreen().catch(() => {});
      const where = await page('return robot.status();').catch(() => null);
      failure = { step: `${index + 1}. ${name}`, error, where };
      break;
    }
  }
  for (const { level, text } of chrome.console) if (level === 'warning') console.log(`console (avertissement) : ${text}`);
} finally {
  await chrome.close();
  await server.close();
}

const seconds = Math.round((Date.now() - started) / 1000);
if (failure) {
  const { step, error, where } = failure;
  console.error(`\nÉCHEC à l'étape ${step} : ${error.message}`);
  if (!(error instanceof StepFailure)) console.error(error.stack);
  if (where) console.error(`État : ${where.state}, étage ${where.floor}, joueur en (${where.x.toFixed(1)}, ${where.z.toFixed(1)}).`);
  console.error(`Pour rejouer avec les mêmes codes : node tools/jouer-partie.mjs --graine ${seed} --langue ${values.langue}${values.mortel ? ' --mortel' : ''}`);
  process.exit(1);
}
console.log(`\nPartie gagnée en ${seconds} s (graine ${seed}).`);
