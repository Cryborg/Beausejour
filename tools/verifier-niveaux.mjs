// Vérifie les étages de levels.js sans navigateur. À lancer après toute modification des
// cartes, des chambres ou des accessoires :
//   node tools/verifier-niveaux.mjs
//
// - La cage d'escalier et la gaine d'ascenseur occupent les mêmes cases à tous les étages,
//   et chaque volée montante débouche sur le palier intermédiaire de l'étage du dessus.
// - Les meubles existent, leurs fichiers aussi, et aucun n'est posé dans un mur.
// - Tout ce que le joueur doit atteindre (téléphones, objets du scénario, objets à lancer)
//   l'est à pied depuis l'escalier ou l'ascenseur, une fois toutes les portes ouvertes,
//   sauf derrière la porte de la 508, qui ne s'ouvre jamais.
// - Chaque chambre a au moins une case où se tenir, les monstres atteignent leurs rondes, et
//   un monstre qui accourt vers un téléphone qui sonne trouve un chemin jusqu'à lui.
// Les empreintes des meubles viennent de leurs fichiers GLB, comme en jeu ; celles des
// accessoires faits maison sont approchées par leurs cotes.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { glbBounds } from './glb.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const { LEVELS, FURNITURE, ROOM_LAYOUTS } = await import(`${root}/src/levels.js`);
const { Grid, cellCenter, toCell, wallFace } = await import(`${root}/src/grid.js`);
const { findRooms } = await import(`${root}/src/rooms.js`);
const { CELL, PLAYER } = await import(`${root}/src/config.js`);

const deg = (d) => (d * Math.PI) / 180;
/** Emprise au sol (largeur, profondeur) des accessoires faits maison qui bloquent le passage. */
const HOMEMADE = { pillar: [0.72, 0.72], column: [0.7, 0.7], luggageCart: [1.3, 0.65], shelves: [1.25, 0.45], cart: [1.65, 0.5], monitor: [1.6, 0.75] };
const NEVER_OPENED = new Set(['508']);

let problems = 0;
const report = (level, message) => { problems++; console.log(`${level.name} : ${message}`); };
const boundsCache = new Map();
function modelBounds(slug) {
  if (!boundsCache.has(slug)) boundsCache.set(slug, glbBounds(`${root}/assets/modeles/${slug}.glb`));
  return boundsCache.get(slug);
}

/** Boîte au sol, alignée sur les axes, d'un rectangle local [x0, x1] × [z0, z1] tourné de `yaw` et posé en (px, pz). */
function footprint([x0, x1], [z0, z1], scale, yaw, px, pz) {
  const corners = [[x0, z0], [x0, z1], [x1, z0], [x1, z1]].map(([x, z]) => [
    px + scale * (x * Math.cos(yaw) + z * Math.sin(yaw)),
    pz + scale * (-x * Math.sin(yaw) + z * Math.cos(yaw)),
  ]);
  const xs = corners.map(([x]) => x);
  const zs = corners.map(([, z]) => z);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs), top: Infinity };
}

/** Pose un meuble (`f` ou modèle nommé) : vérifie son fichier, renvoie son empreinte (ou null s'il ne bloque rien). */
function placeFurniture(level, def, x, z, yaw) {
  const preset = def.f ? FURNITURE[def.f] : { model: def.model, scale: 1, turn: 0 };
  if (!preset) { report(level, `meuble inconnu : ${def.f}`); return null; }
  if (!existsSync(`${root}/assets/modeles/${preset.model}.glb`)) { report(level, `assets/modeles/${preset.model}.glb introuvable`); return null; }
  if (preset.solid === false || def.solid === false) return null;
  const { min, max } = modelBounds(preset.model);
  return footprint([min[0], max[0]], [min[2], max[2]], preset.scale * (def.scale ?? 1), yaw + deg(preset.turn), x, z);
}

const square = (w, d, yaw, x, z) => footprint([-w / 2, w / 2], [-d / 2, d / 2], 1, yaw, x, z);

const grids = LEVELS.map((level) => new Grid(level.map));
checkShafts();

LEVELS.forEach((level, index) => {
  const grid = grids[index];
  const rooms = findRooms(grid, level.rooms);
  const targets = [];
  const add = (what, x, z) => targets.push({ what, x, z });

  for (const room of rooms) {
    const layout = ROOM_LAYOUTS[room.layout];
    if (!layout) { report(level, `aménagement inconnu : ${room.layout}`); continue; }
    const sealed = NEVER_OPENED.has(room.number);
    for (const item of layout.items) {
      const { x, z } = room.toWorld(item.u, item.v);
      const yaw = room.yaw + deg(item.angle ?? 0);
      if (grid.isBlocked(toCell(x), toCell(z))) report(level, `${item.f ?? item.type} de la ${room.number ?? room.name} dans un mur`);
      const homemade = HOMEMADE[item.type];
      const box = item.f ? placeFurniture(level, item, x, z, yaw) : homemade ? square(...homemade, yaw, x, z) : null;
      if (box) grid.addObstacle(box);
      if (item.type === 'phone' && layout.phone !== false && room.number && !sealed) add(`téléphone de la ${room.number}`, x, z);
    }
  }

  for (const def of level.props) {
    const c = cellCenter(...(def.cell ?? [0, 0]));
    const [dx, dz] = def.offset ?? [0, 0];
    let x = c.x + dx;
    let z = c.z + dz;
    if (def.face) {
      const f = wallFace(...def.cell, def.face, def.along ?? 0);
      x = f.x + Math.sin(f.rotY) * 0.3;
      z = f.z + Math.cos(f.rotY) * 0.3;
    }
    if (def.f || def.type === 'model' || def.type === 'safe') {
      if (grid.isBlocked(toCell(x), toCell(z))) report(level, `${def.f ?? def.model ?? def.type} en [${def.cell}] dans un mur`);
      const box = placeFurniture(level, def.type === 'safe' ? { ...def, f: 'safe' } : def, x, z, deg(def.angle ?? 0));
      if (box) grid.addObstacle(box);
    } else if (HOMEMADE[def.type]) {
      const yaw = def.type === 'monitor' ? { N: Math.PI, S: 0, E: Math.PI / 2, W: -Math.PI / 2 }[def.facing] : deg(def.angle ?? 0);
      grid.addObstacle(square(...HOMEMADE[def.type], yaw, x, z));
    }
    if (def.id) add(def.id, x, z);
  }
  for (const def of level.throwables) {
    const c = cellCenter(...def.cell);
    add(`objet à lancer (${def.type}) en [${def.cell}]`, c.x + (def.offset?.[0] ?? 0), c.z + (def.offset?.[1] ?? 0));
  }

  // Toutes les portes s'ouvrent (à la main, par une clé, par un code), sauf celle de la 508.
  const sealedDoors = rooms.filter((r) => NEVER_OPENED.has(r.number)).map((r) => grid.key(...r.door));
  for (const [x, z] of grid.doorCells()) {
    if (sealedDoors.includes(grid.key(x, z))) continue;
    grid.unlock(x, z);
    grid.setDoorClosed(x, z, false);
  }
  const passable = (x, z) => grid.walkable(x, z);
  const sources = [...grid.cellsOf('L'), ...grid.cellsOf('S'), ...grid.cellsOf('E').map(([x, z]) => [x, z - 1])];
  const reached = flood(grid, sources.filter(([x, z]) => passable(x, z)), passable);
  const reachedCells = [...reached].map((k) => [k % grid.w, Math.floor(k / grid.w)]);

  for (const t of targets) {
    const near = reachedCells.some(([cx, cz]) => {
      const c = cellCenter(cx, cz);
      return Math.hypot(c.x - t.x, c.z - t.z) <= PLAYER.reach + CELL / 2 && grid.wallsBetween(c.x, c.z, t.x, t.z) === 0;
    });
    if (!near) report(level, `${t.what} inaccessible`);
  }
  for (const room of rooms) {
    if (NEVER_OPENED.has(room.number)) continue;
    if (!room.cells.some(([x, z]) => reached.has(grid.key(x, z)))) report(level, `chambre ${room.number ?? room.name} : aucune case où se tenir`);
  }
  // Un monstre qui accourt vers un téléphone doit pouvoir s'en approcher.
  for (const t of targets.filter((target) => target.what.startsWith('téléphone'))) {
    const goal = grid.nearestPassable(toCell(t.x), toCell(t.z), passable);
    if (!goal || !reached.has(grid.key(...goal))) report(level, `${t.what} : aucun monstre ne peut s'en approcher`);
  }
  for (const monster of level.monsters) {
    for (const cell of [monster.cell, ...(monster.route ?? [])]) {
      if (!reached.has(grid.key(...cell))) report(level, `${monster.name} : case [${cell}] hors d'atteinte`);
    }
  }
});

/** La cage d'escalier et la gaine d'ascenseur sont empilées : mêmes cases à chaque étage. */
function checkShafts() {
  const cells = (grid, ch) => grid.cellsOf(ch).map(([x, z]) => `${x},${z}`).sort().join(' ');
  LEVELS.forEach((level, i) => {
    const grid = grids[i];
    const above = grids[i + 1];
    if (cells(grid, 'E') !== cells(grids[0], 'E')) report(level, 'cabine d\'ascenseur ailleurs qu\'aux autres étages');
    if (cells(grid, 'L') !== cells(grids[0], 'L')) report(level, 'palier d\'escalier ailleurs qu\'aux autres étages');
    if (grid.cellsOf('A').length && !above) report(level, 'volée montante sans étage au-dessus');
    if (grid.cellsOf('A').length && above && !above.cellsOf('M').length) report(level, 'la volée montante ne débouche sur aucun palier intermédiaire');
  });
}

/** Cases atteignables depuis `sources` en suivant les règles de pas des personnages. */
function flood(grid, sources, passable) {
  const seen = new Set(sources.map(([x, z]) => grid.key(x, z)));
  const queue = [...sources];
  while (queue.length) {
    const [x, z] = queue.shift();
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const k = grid.key(x + dx, z + dz);
      if (seen.has(k) || !grid.canStep(x, z, dx, dz, passable)) continue;
      seen.add(k);
      queue.push([x + dx, z + dz]);
    }
  }
  return seen;
}

console.log(problems ? `${problems} problème(s)` : 'Tout est accessible.');
process.exit(problems ? 1 : 0);
