// Le monde des monstres sans rendu, pour Node : la grille d'un étage, son décor au sol, ses
// monstres, qu'on fait vivre à pas de temps fixe et à qui l'on fait entendre des bruits. Ni
// three.js, ni canvas, ni son : les mêmes modules que le jeu (monster.js, grid.js,
// walker.js), le décor lu dans les fichiers GLB comme le fait le vérificateur de niveaux
// (empreintes.mjs). Sert aux tests (tests/) ; voir docs/outils.md.
//
// Ce qu'il ne fait pas : le joueur (seule la règle du contact, catcherOf, lit sa position),
// le scénario (story.js), les portes qu'un joueur ouvre ou ferme (à l'appelant de le faire
// dans la grille), l'ascenseur (fermé à tous les étages : personne n'entre dans la cabine).
import { fileURLToPath } from 'node:url';
import { furnishings } from './empreintes.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const { LEVELS, ROOM_LAYOUTS } = await import(`${root}/src/levels.js`);
const { Grid } = await import(`${root}/src/grid.js`);
const { findRooms } = await import(`${root}/src/rooms.js`);
const { Monster, emitNoise, updateMonsters } = await import(`${root}/src/monster.js`);
const { cabinOf, inCabin, jambBoxes, spineBox } = await import(`${root}/src/shafts.js`);

/**
 * Remplace Math.random, dont tirent les monstres (délais, cases d'errance, retraites), par un
 * tirage à graine fixe (mulberry32) : une simulation se rejoue alors à l'identique.
 */
export function seedRandom(seed) {
  let state = seed >>> 0;
  Math.random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Des monstres sur une grille : ils vivent (`step`) et entendent (`noise`). */
export class MonsterWorld {
  /**
   * `grid` : une grille (grid.js), son décor déjà posé. `passable` : où un monstre peut se
   * tenir, toutes les cases praticables par défaut. `beds`, `seats` : les lits des dormeurs et
   * les sièges des clients assis (restingPlace de world.js, `seat` de empreintes.mjs).
   * `monsters` : leurs déclarations, comme dans levels.js.
   */
  constructor({ grid, passable = (cx, cz) => grid.walkable(cx, cz), beds = [], seats = [], monsters = [] }) {
    this.grid = grid;
    this.passable = passable;
    this.beds = beds;
    this.seats = seats;
    this.monsters = [];
    /** Temps simulé (s). */
    this.time = 0;
    monsters.forEach((def) => this.add(def));
  }

  /** Ajoute un monstre déclaré comme dans levels.js (`name`, `cell`, `route`, `guard`, `asleep`…). */
  add(def) {
    const monster = new Monster({ ...def, grid: this.grid, passable: this.passable, beds: this.beds, seats: this.seats });
    this.monsters.push(monster);
    return monster;
  }

  /** Un bruit en `{ x, z }`, de portée `radius` (m) ; `options` : `alarming`, `throughWalls`. */
  noise({ x, z }, radius, options = {}) {
    emitNoise(this.monsters, { x, z, radius, ...options });
  }

  /** Avance de `dt` s, comme une image du jeu ; renvoie les cases des portes défoncées. */
  step(dt) {
    this.time += dt;
    return updateMonsters(this.monsters, this.grid, dt);
  }

  /** Avance de `seconds` s par pas de `dt` ; `each(world)` est appelé après chaque pas. */
  run(seconds, { dt = 1 / 60, each = null } = {}) {
    const steps = Math.round(seconds / dt);
    for (let i = 0; i < steps; i++) {
      this.step(dt);
      each?.(this);
    }
  }
}

/**
 * L'étage de rang `index` dans LEVELS (0 : parking), tel que le jeu le construit pour ses
 * monstres : sa grille, l'empreinte de ses meubles et accessoires, les piédroits de
 * l'ascenseur et le mur de refend de l'escalier, ses lits, ses sièges et ses monstres. Renvoie le monde,
 * avec `level`, `rooms` (findRooms) et `cabin` (cabinOf) en plus.
 */
export function floorWorld(index) {
  const level = LEVELS[index];
  if (!level) throw new Error(`Pas d'étage de rang ${index}`);
  const grids = LEVELS.map((l) => new Grid(l.map));
  const grid = grids[index];
  const rooms = findRooms(grid, level.rooms);
  for (const room of rooms) if (!ROOM_LAYOUTS[room.layout]) throw new Error(`étage ${level.label} : aménagement inconnu ${room.layout}`);
  const beds = [];
  const seats = [];
  for (const placed of furnishings(level, rooms)) {
    if (placed.problem) throw new Error(`étage ${level.label} : ${placed.problem}`);
    if (placed.solid) grid.addObstacle(placed.box);
    if (placed.bed) beds.push(placed.bed);
    if (placed.seat) seats.push(placed.seat);
  }
  const cabin = cabinOf(grid);
  for (const box of jambBoxes(cabin)) grid.addObstacle(box);
  const spine = grid.stairs && spineBox(grids, grid.stairs);
  if (spine) grid.addObstacle({ ...spine, top: Infinity });
  const passable = (cx, cz) => grid.walkable(cx, cz) && !inCabin(cabin, cx, cz);
  return Object.assign(new MonsterWorld({ grid, passable, beds, seats, monsters: level.monsters }), { level, rooms, cabin });
}

/** Nombre d'étages de LEVELS. */
export const FLOOR_COUNT = LEVELS.length;
