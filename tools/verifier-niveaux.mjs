// Vérifie les étages de levels.js sans navigateur. À lancer après toute modification des
// cartes, des chambres ou des accessoires :
//   node tools/verifier-niveaux.mjs
//
// - La cage d'escalier et la gaine d'ascenseur occupent les mêmes cases à tous les étages,
//   et chaque volée montante débouche sur le palier intermédiaire de l'étage du dessus.
// - Les meubles existent, leurs fichiers aussi, et aucun n'est posé dans un mur.
// - Un objet posé en hauteur (sur une table, un comptoir) a bien un meuble dessous.
// - Tout ce que le joueur doit atteindre (téléphones, prises de courant, objets du scénario,
//   objets à lancer) l'est à pied depuis l'escalier ou l'ascenseur, une fois toutes les portes ouvertes,
//   sauf derrière la porte de la 508, qui ne s'ouvre jamais.
// - Chaque chambre a au moins une case où se tenir, les monstres atteignent leurs rondes, et
//   un monstre qui accourt vers un téléphone qui sonne trouve un chemin jusqu'à lui.
// Les empreintes des meubles viennent de leurs fichiers GLB, comme en jeu ; celles des
// accessoires faits maison sont approchées par leurs cotes (empreintes.mjs).
import { fileURLToPath } from 'node:url';
import { furnishings } from './empreintes.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const { LEVELS, ROOM_LAYOUTS } = await import(`${root}/src/levels.js`);
const { FULL_HEIGHT, Grid, cellCenter, toCell } = await import(`${root}/src/grid.js`);
const { findRooms } = await import(`${root}/src/rooms.js`);
const { CELL, DOOR_HEIGHT, MONSTER_GAITS, PLAYER, THROW } = await import(`${root}/src/config.js`);

const NEVER_OPENED = new Set(['508']);

let problems = 0;
const report = (level, message) => { problems++; console.log(`étage ${level.label} : ${message}`); };

/** Marge (m) tolérée entre l'empreinte d'un meuble et un mur, contre lequel on le plaque. */
const WALL_SLACK = 0.05;

/** Première case pleine (mur, fenêtre) que recouvre l'empreinte d'un meuble, ou null. */
function wallUnder(grid, box) {
  const [x0, x1] = [toCell(box.minX + WALL_SLACK), toCell(box.maxX - WALL_SLACK)];
  const [z0, z1] = [toCell(box.minZ + WALL_SLACK), toCell(box.maxZ - WALL_SLACK)];
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) if (FULL_HEIGHT.has(grid.char(x, z))) return [x, z];
  }
  return null;
}

/** Plateaux des meubles de l'étage en cours : leur empreinte et la hauteur de leur sommet. */
let surfaces = [];
/** Objets posés en hauteur (`y`), à vérifier une fois tous les meubles placés. */
let raised = [];
/** Hauteurs où un objet sans `face` ne peut que reposer sur un meuble (au-dessus, il est accroché). */
const TABLETOP = { min: 0.3, max: 1.3, slack: 0.06 };
const raise = (what, x, z, y) => { if (y >= TABLETOP.min && y <= TABLETOP.max) raised.push({ what, x, z, y }); };
/** Objets de chambre fixés au mur à ces hauteurs (un gabarit ne dit pas `face`) : rien dessous. */
const WALL_MOUNTED = new Set(['socket']);

const grids = LEVELS.map((level) => new Grid(level.map));
checkShafts();

LEVELS.forEach((level, index) => {
  const grid = grids[index];
  const rooms = findRooms(grid, level.rooms);
  const targets = [];
  const add = (what, x, z) => targets.push({ what, x, z });
  surfaces = [];
  raised = [];
  const grounded = [];

  for (const room of rooms) {
    const layout = ROOM_LAYOUTS[room.layout];
    if (!layout) { report(level, `aménagement inconnu : ${room.layout}`); continue; }
    // Le gabarit est dessiné pour une pièce de `size` cases (le long de u, le long de v).
    const along = (e) => Math.round(Math.abs(e.x) * (room.rect.maxX - room.rect.minX + 1) + Math.abs(e.z) * (room.rect.maxZ - room.rect.minZ + 1));
    const size = [along({ x: Math.cos(room.yaw), z: -Math.sin(room.yaw) }), along({ x: Math.sin(room.yaw), z: Math.cos(room.yaw) })];
    if (size.join() !== layout.size.join()) report(level, `${room.number ?? room.name} : pièce de ${size.join(' × ')} cases, aménagement « ${room.layout} » prévu pour ${layout.size.join(' × ')}`);
  }

  for (const { def, room, x, z, wall, box, top, solid, problem } of furnishings(level, rooms)) {
    const where = room ? `de la ${room.number ?? room.name}` : `en [${def.cell}]`;
    if (problem) { report(level, problem); continue; }
    if (wall) {
      // Un objet mural s'accroche à un mur, une fenêtre ou le linteau d'une porte (au-dessus de
      // DOOR_HEIGHT), jamais en travers d'un passage, et sa face donne sur une case libre.
      const what = `${def.type}${def.text ?? def.sign ? ` « ${def.text ?? def.sign} »` : ''} ${where}`;
      const onLintel = grid.isDoor(...def.cell) && def.y >= DOOR_HEIGHT;
      const onWall = FULL_HEIGHT.has(grid.char(...def.cell));
      if (!onLintel && !onWall) report(level, `${what} accroché ailleurs que sur un mur`);
      if (FULL_HEIGHT.has(grid.char(toCell(x), toCell(z)))) report(level, `${what} tourné vers un mur`);
    }
    const furniture = def.f || (!room && def.type === 'model');
    if ((room || furniture) && grid.isBlocked(toCell(x), toCell(z))) report(level, `${def.f ?? def.model ?? def.type} ${where} dans un mur`);
    if (box) surfaces.push({ ...box, top, name: def.f ?? def.model ?? def.type });
    if (furniture && solid) {
      const under = wallUnder(grid, box);
      if (under) report(level, `${def.f ?? def.model} en [${def.cell ?? `u ${def.u}, v ${def.v}`}] mord sur le mur [${under}]`);
    }
    if (solid) grid.addObstacle(box);
    if (!wall && def.y !== undefined && !WALL_MOUNTED.has(def.type)) raise(`${def.f ?? def.type} ${where}`, x, z, def.y);
    const sealed = room && NEVER_OPENED.has(room.number);
    if (room && def.type === 'phone' && ROOM_LAYOUTS[room.layout].phone !== false && room.number && !sealed) {
      add(`téléphone de la ${room.number}`, x, z);
    }
    if (def.type === 'socket' && !sealed) add(`prise ${where}`, x, z);
    if (!room && def.id) add(def.id, x, z);
  }
  for (const def of level.throwables) {
    const c = cellCenter(...def.cell);
    const what = `objet à lancer (${def.type}) en [${def.cell}]`;
    const [x, z] = [c.x + (def.offset?.[0] ?? 0), c.z + (def.offset?.[1] ?? 0)];
    add(what, x, z);
    if (def.y !== undefined) raise(what, x, z, def.y);
    else grounded.push({ what, x, z, scatter: def.offset ? 0 : THROW.scatter });
  }
  // Au sol, un objet à lancer ne tombe ni dans un meuble ni juste dessous, où il aurait l'air
  // d'avoir glissé de son plateau : marge de 10 cm autour, sur toute sa zone d'éparpillement.
  for (const g of grounded) {
    const m = g.scatter + 0.1;
    const inside = surfaces.find((s) => s.top > TABLETOP.min && g.x + m > s.minX && g.x - m < s.maxX && g.z + m > s.minZ && g.z - m < s.maxZ);
    if (inside) report(level, `${g.what} posé au sol contre un meuble (${inside.name} de x ${inside.minX.toFixed(2)} à ${inside.maxX.toFixed(2)}, z ${inside.minZ.toFixed(2)} à ${inside.maxZ.toFixed(2)}, plateau à ${inside.top.toFixed(2)} m)`);
  }
  // Un objet posé en hauteur repose sur un meuble : dans son empreinte, pas plus haut que lui.
  for (const r of raised) {
    const under = surfaces.some((s) => r.x > s.minX && r.x < s.maxX && r.z > s.minZ && r.z < s.maxZ && r.y <= s.top + TABLETOP.slack);
    if (!under) report(level, `${r.what} flotte à ${r.y} m, sans meuble dessous`);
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
  // L'étage est d'un seul tenant : un meuble qui coupe un couloir laisserait le joueur passer
  // par l'ascenseur, mais isolerait les monstres d'un côté (leurs rondes, leurs accourues).
  const [first] = sources.filter(([x, z]) => passable(x, z));
  const part = flood(grid, [first], passable);
  if (part.size !== reached.size) {
    const cut = reachedCells.find(([x, z]) => !part.has(grid.key(x, z)));
    report(level, `étage coupé en deux : depuis [${first}], ${reached.size - part.size} case(s) hors d'atteinte, dont [${cut}] (un meuble barre-t-il un passage ?)`);
  }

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
    if (!MONSTER_GAITS[monster.gait ?? 'walk']) report(level, `${monster.name} : démarche inconnue (${monster.gait})`);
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
    // Les panneaux de l'ascenseur (elevator.js) sont sur le mur à l'ouest de la cabine :
    // face est dans la cabine, face nord sur le palier, qui doit donc être une case libre.
    const [cabinX, cabinZ] = grid.cellsOf('E').reduce((a, b) => (b[0] < a[0] ? b : a));
    if (!grid.isBlocked(cabinX - 1, cabinZ)) report(level, 'pas de mur pour les panneaux de l\'ascenseur');
    if (grid.isBlocked(cabinX - 1, cabinZ - 1)) report(level, 'le bouton d\'appel de l\'ascenseur donne dans un mur');
    // Ouverts, les vantaux s'enfoncent dans les murs pleins de part et d'autre de la cabine.
    const cabinEnd = Math.max(...grid.cellsOf('E').map(([x]) => x));
    for (const x of [cabinX - 1, cabinEnd + 1]) {
      if (!FULL_HEIGHT.has(grid.char(x, cabinZ))) report(level, `pas de mur plein en [${x},${cabinZ}] pour loger une porte de l'ascenseur`);
    }
    const below = grids[i - 1];
    if (grid.cellsOf('A').length && !above && !level.props.some((p) => p.type === 'roofGate')) {
      report(level, 'volée montante vers le toit sans grille (roofGate)');
    }
    if (grid.cellsOf('A').length && above && !above.cellsOf('M').length) report(level, 'la volée montante ne débouche sur aucun palier intermédiaire');
    // On redescend du palier intermédiaire par les cases A de la carte : ce sont celles du dessous.
    if (grid.cellsOf('M').length && below && cells(grid, 'A') !== cells(below, 'A')) {
      report(level, 'son palier intermédiaire ne mène pas à la volée montante de l\'étage du dessous');
    }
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
