// Cage d'escalier et gaine d'ascenseur : ce qui, dans leur géométrie, arrête le passage.
// Calculs purs, partagés par leur dessin (stairs.js, elevator.js) et le monde sans rendu des
// outils (tools/monde.mjs).
import { CELL } from './config.js';

/** Épaisseur du mur de refend entre les deux volées. */
export const SPINE = 0.2;
/** Ses bouts s'arrêtent à tant de mètres des paliers (voir spineBox). */
export const SPINE_SETBACK = 0.01;

/**
 * Baie des portes de l'ascenseur (m), centrée sur la cabine. Assez large pour qu'un
 * personnage passe de centre de case à centre de case sans frôler les piédroits
 * (grid.canStep, WALKER_RADIUS).
 */
export const OPENING = 2.8;
/** Faces des portes : la façade côté palier, les vantaux juste derrière, côté cabine. */
export const FACADE = { back: -0.04, front: 0.02 };

/** Rectangle (m) qui englobe des cases. */
export function cellBounds(cells) {
  const xs = cells.map(([x]) => x);
  const zs = cells.map(([, z]) => z);
  return {
    minX: Math.min(...xs) * CELL, maxX: (Math.max(...xs) + 1) * CELL,
    minZ: Math.min(...zs) * CELL, maxZ: (Math.max(...zs) + 1) * CELL,
  };
}

/**
 * Mur de refend entre les volées A et B : sur la frontière entre leurs deux rangées, le
 * long des volées seulement (paliers et palier intermédiaire relient les deux côtés). Calculé
 * sur tous les étages (`grids`) : là où une volée manque (parking, toit), il ne bouge pas
 * d'un pouce. Ses bouts s'arrêtent à SPINE_SETBACK des paliers : au parking, où la volée
 * descendante est murée, ils tomberaient sur la face du mur (scintillement). `stairs` : la
 * géométrie de la cage (`Grid.stairs`). Null sans volée.
 */
export function spineBox(grids, stairs) {
  const lanes = grids.flatMap((g) => [...g.cellsOf('A'), ...g.cellsOf('B')]);
  if (lanes.length === 0) return null;
  const all = cellBounds(lanes);
  const { axis } = stairs;
  // Les deux rangées se touchent au milieu de l'emprise des volées.
  if (axis === 'x') {
    const middle = (all.minZ + all.maxZ) / 2;
    return { minX: all.minX + SPINE_SETBACK, maxX: all.maxX - SPINE_SETBACK, minZ: middle - SPINE / 2, maxZ: middle + SPINE / 2 };
  }
  const middle = (all.minX + all.maxX) / 2;
  return { minX: middle - SPINE / 2, maxX: middle + SPINE / 2, minZ: all.minZ + SPINE_SETBACK, maxZ: all.maxZ - SPINE_SETBACK };
}

/**
 * La cabine d'ascenseur (cases « E », sur une rangée, portes côté nord) : ses cases, son
 * emprise (m) et son centre.
 */
export function cabinOf(grid) {
  const cells = grid.cellsOf('E');
  const xs = cells.map(([x]) => x);
  const cellMinX = Math.min(...xs);
  const cellMaxX = Math.max(...xs);
  const cellZ = cells[0][1];
  const minX = cellMinX * CELL;
  const maxX = (cellMaxX + 1) * CELL;
  const minZ = cellZ * CELL;
  return {
    cellMinX,
    cellMaxX,
    cellZ,
    bounds: { minX, maxX, minZ, maxZ: minZ + CELL },
    center: { x: (minX + maxX) / 2, z: minZ + CELL / 2 },
  };
}

/** Vrai si la case est dans la cabine. */
export const inCabin = (cabin, cx, cz) => cz === cabin.cellZ && cx >= cabin.cellMinX && cx <= cabin.cellMaxX;

/** Largeur (m) de chacun des deux piédroits pleins qui encadrent la baie. */
export const jambWidth = ({ bounds }) => (bounds.maxX - bounds.minX - OPENING) / 2;

/** Empreintes au sol des deux piédroits : ils arrêtent tout le monde, portes ouvertes ou non. */
export function jambBoxes(cabin) {
  const { minX, maxX, minZ } = cabin.bounds;
  const width = jambWidth(cabin);
  return [minX, maxX - width].map((x) => ({ minX: x, maxX: x + width, minZ: minZ + FACADE.back, maxZ: minZ + FACADE.front, top: Infinity }));
}
