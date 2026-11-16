// Aides des tests : des arènes dessinées en ASCII, comme les cartes de levels.js, où l'on
// place des monstres pour éprouver une règle à la fois, et le monde sans rendu des étages.
import { fileURLToPath } from 'node:url';
import { MonsterWorld, floorWorld, seedRandom, FLOOR_COUNT } from '../tools/monde.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
export const config = await import(`${root}/src/config.js`);
export const grid = await import(`${root}/src/grid.js`);
export const monster = await import(`${root}/src/monster.js`);
export const shafts = await import(`${root}/src/shafts.js`);
export { MonsterWorld, floorWorld, seedRandom, FLOOR_COUNT };
const { LEVELS } = await import(`${root}/src/levels.js`);

/** Rang dans LEVELS de l'étage au nom court `label` (« -1 », « 0 »… « 5 »). */
export function rank(label) {
  const index = LEVELS.findIndex((level) => level.label === label);
  if (index < 0) throw new Error(`Pas d'étage « ${label} »`);
  return index;
}

/** Centre de la case (cx, cz), en mètres. */
export const at = (cx, cz) => grid.cellCenter(cx, cz);

/**
 * Une arène : la carte `rows` (mêmes caractères que levels.js : `#` mur, `.` sol, `D` porte
 * ouverte, `F` fermée, `X` verrouillée), sans décor, avec les monstres déclarés `monsters`.
 * Le hasard est à graine fixe (`seed`).
 */
export function arena(rows, monsters = [], { seed = 1 } = {}) {
  seedRandom(seed);
  return new MonsterWorld({ grid: new grid.Grid(rows), monsters });
}

/** La case où se trouve un monstre. */
export const cellOf = (m) => m.walker.cell;

/** La dernière case du chemin d'un monstre (là où il va), ou null à l'arrêt. */
export const goalOf = (m) => m.walker.path.at(-1) ?? null;
