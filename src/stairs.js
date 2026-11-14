// Cage d'escalier à deux volées par étage, empilée sur tout l'hôtel.
//
// Elle occupe les mêmes cases à tous les étages (L, A, B, M de la carte). Du palier (L), la
// volée A monte d'un demi-étage jusqu'au palier intermédiaire ; la volée B en descend d'un
// demi-étage jusqu'au palier intermédiaire du dessous (M, sur la carte de cet étage). Le
// palier intermédiaire du dessus appartient donc à l'étage supérieur : en arrivant en haut de
// la volée A, le joueur change d'étage (game.js), à la même hauteur absolue. Comme chaque étage
// dessine la cage entière à la même place (ses voisins du dessus et du dessous compris),
// l'image ne bouge pas d'un pixel : on monte sans coupure.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CELL, DOOR_HEIGHT, STAIRS, WALL_HEIGHT } from './config.js';
import { DOOR_CHARS } from './grid.js';
import * as T from './textures.js';

/** Étages voisins dessinés de part et d'autre (au-delà, le brouillard les cache). */
const REACH = 2;
const SLAB = 0.3;
const SPINE = 0.2;
const SPINE_SETBACK = 0.01;
const LINING_GAP = 0.005;

const materials = () => ({
  lining: new THREE.MeshLambertMaterial({ map: T.stairwellTexture() }),
  step: new THREE.MeshLambertMaterial({ map: T.stepTexture() }),
  slab: new THREE.MeshLambertMaterial({ color: 0x55544f }),
  door: new THREE.MeshLambertMaterial({ map: T.doorTexture('fire') }),
});

/** Boîte (géométrie seule) de coins (x0, y0, z0) – (x1, y1, z1). */
function box(x0, y0, z0, x1, y1, z1) {
  const geometry = new THREE.BoxGeometry(Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0));
  return geometry.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
}

/** Rectangle (m) qui englobe des cases. */
function bounds(cells) {
  const xs = cells.map(([x]) => x);
  const zs = cells.map(([, z]) => z);
  return {
    minX: Math.min(...xs) * CELL, maxX: (Math.max(...xs) + 1) * CELL,
    minZ: Math.min(...zs) * CELL, maxZ: (Math.max(...zs) + 1) * CELL,
  };
}

/**
 * Dessine la cage vue depuis l'étage `index` (les étages voisins à leur hauteur relative)
 * et pose dans sa grille le mur de refend entre les deux volées. `grids` : la grille de
 * chaque étage, `labels` : leur nom court (« 3 », « -1 »), peint au pochoir sur les paliers.
 */
export function buildStairTower(grids, labels, index) {
  const grid = grids[index];
  const stairs = grid.stairs;
  if (!stairs) return null;
  const cage = bounds(['L', 'A', 'B', 'M'].flatMap((ch) => grids.flatMap((g) => g.cellsOf(ch))));
  const mat = materials();
  const parts = { lining: [], step: [], slab: [], door: [] };
  const group = new THREE.Group();
  const lowest = Math.max(-REACH, -index);
  const highest = Math.min(REACH, grids.length - 1 - index);
  const isWall = ([x, z]) => grid.char(x, z) === '#';

  for (let k = lowest; k <= highest; k++) {
    const g = grids[index + k];
    const base = k * WALL_HEIGHT;
    // Le palier intermédiaire et la volée descendante de l'étage du dessus (k = 1) traversent
    // celui-ci. Là où il a des murs à leur place (le parking, sous le rez-de-chaussée), ils y
    // sont noyés : dessinés, leurs faces se confondraient avec celles du mur (scintillement).
    const buried = (cells) => k === 1 && cells.every(isWall);
    addSlabs(parts, g.cellsOf('L'), base, k !== 0);
    addSlabs(parts, g.cellsOf('M').filter((cell) => !buried([cell])), base - STAIRS.halfRise, true);
    addFlight(parts, g.cellsOf('A'), stairs, base, 1);
    const descending = g.cellsOf('B');
    if (!buried(descending)) addFlight(parts, descending, stairs, base, -1);
    addLining(parts, g, cage, base, k !== 0);
    group.add(stencil(labels[index + k], g, base));
  }
  // Toit de la cage au-dessus du dernier étage, fond sous le premier.
  const top = (highest + 1) * WALL_HEIGHT;
  if (index + highest === grids.length - 1) parts.slab.push(box(cage.minX, top, cage.minZ, cage.maxX, top + SLAB, cage.maxZ));
  const bottom = lowest * WALL_HEIGHT - WALL_HEIGHT;
  parts.slab.push(box(cage.minX, bottom - SLAB, cage.minZ, cage.maxX, bottom, cage.maxZ));

  // Mur de refend entre les deux volées, sur toute la hauteur dessinée.
  const spine = spineBox(grids, stairs);
  if (spine) {
    // Un pan par étage, pour que la peinture se répète comme sur les murs de la cage.
    for (let y = bottom; y < top - 1e-6; y += WALL_HEIGHT) {
      parts.lining.push(box(spine.minX, y, spine.minZ, spine.maxX, Math.min(top, y + WALL_HEIGHT), spine.maxZ));
    }
    grid.addObstacle({ ...spine, top: Infinity });
  }

  for (const [name, geometries] of Object.entries(parts)) {
    if (geometries.length === 0) continue;
    const mesh = new THREE.Mesh(mergeGeometries(geometries.map((g) => g.index ? g.toNonIndexed() : g)), mat[name]);
    mesh.castShadow = name !== 'lining';
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

/** Dalles de palier : leur dessus à `top` ; `withTop` faux, seulement leur sous-face (le sol de l'étage la recouvre). */
function addSlabs(parts, cells, top, withTop) {
  for (const [x, z] of cells) {
    const y1 = withTop ? top : top - 0.01;
    parts.slab.push(box(x * CELL, top - SLAB, z * CELL, (x + 1) * CELL, y1, (z + 1) * CELL));
  }
}

/**
 * Volée d'un demi-étage sur les cases données, du palier (bord `stairs.edge`) vers le palier
 * intermédiaire : `dir` +1 monte, -1 descend. Chaque marche est un bloc plein jusqu'à la
 * sous-face, pour qu'on voie l'escalier d'en dessous.
 */
function addFlight(parts, cells, stairs, base, dir) {
  if (cells.length === 0) return;
  const lane = bounds(cells);
  const { axis, sign, edge, length } = stairs;
  const tread = length / STAIRS.steps;
  const rise = STAIRS.halfRise / STAIRS.steps;
  for (let s = 0; s < STAIRS.steps; s++) {
    const top = base + dir * ((s + 0.5) / STAIRS.steps) * STAIRS.halfRise;
    const a = edge + sign * s * tread;
    const b = edge + sign * (s + 1) * tread;
    const [r0, r1] = [Math.min(a, b), Math.max(a, b)];
    const bottom = top - rise - 0.45;
    parts.step.push(axis === 'x'
      ? box(r0, bottom, lane.minZ, r1, top, lane.maxZ)
      : box(lane.minX, bottom, r0, lane.maxX, top, r1));
  }
}

/**
 * Mur de refend entre les volées A et B : sur la frontière entre leurs deux rangées, le
 * long des volées seulement (paliers et palier intermédiaire relient les deux côtés). Calculé
 * sur tous les étages : là où une volée manque (parking, toit), il ne bouge pas d'un pouce.
 * Ses bouts s'arrêtent à SPINE_SETBACK des paliers : au parking, où la volée descendante est
 * murée, ils tomberaient sur la face du mur (scintillement).
 */
function spineBox(grids, stairs) {
  const lanes = grids.flatMap((g) => [...g.cellsOf('A'), ...g.cellsOf('B')]);
  if (lanes.length === 0) return null;
  const all = bounds(lanes);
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
 * Habillage peint des murs de la cage pour un étage (de `base` à `base` + hauteur d'étage),
 * percé de sa porte palière ; aux autres étages, la porte coupe-feu est dessinée fermée.
 */
function addLining(parts, grid, cage, base, drawDoor) {
  const doors = doorEdges(grid);
  const sides = [
    { axis: 'z', at: cage.minZ + LINING_GAP, from: cage.minX, to: cage.maxX, inward: 1 },
    { axis: 'z', at: cage.maxZ - LINING_GAP, from: cage.minX, to: cage.maxX, inward: -1 },
    { axis: 'x', at: cage.minX + LINING_GAP, from: cage.minZ, to: cage.maxZ, inward: 1 },
    { axis: 'x', at: cage.maxX - LINING_GAP, from: cage.minZ, to: cage.maxZ, inward: -1 },
  ];
  for (const side of sides) {
    for (let p = side.from; p < side.to - 1e-6; p += CELL) {
      const door = doors.find((d) => d.axis === side.axis && Math.abs(d.at - side.at) < 0.1 && Math.abs(d.from - p) < 0.01);
      const y0 = door ? base + DOOR_HEIGHT : base;
      const panel = side.axis === 'z'
        ? box(p, y0, side.at - side.inward * 0.05, p + CELL, base + WALL_HEIGHT, side.at)
        : box(side.at - side.inward * 0.05, y0, p, side.at, base + WALL_HEIGHT, p + CELL);
      parts.lining.push(panel);
      if (door && drawDoor) {
        const inset = 0.08;
        parts.door.push(side.axis === 'z'
          ? box(p + inset, base, side.at - side.inward * 0.04, p + CELL - inset, base + DOOR_HEIGHT - 0.02, side.at)
          : box(side.at - side.inward * 0.04, base, p + inset, side.at, base + DOOR_HEIGHT - 0.02, p + CELL - inset));
      }
    }
  }
}

/** Bords de la cage percés d'une porte palière (entre une case L et une porte voisine). */
function doorEdges(grid) {
  const edges = [];
  for (const [x, z] of grid.cellsOf('L')) {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (!DOOR_CHARS.has(grid.char(x + dx, z + dz))) continue;
      if (dx !== 0) edges.push({ axis: 'x', at: (dx > 0 ? x + 1 : x) * CELL, from: z * CELL });
      else edges.push({ axis: 'z', at: (dz > 0 ? z + 1 : z) * CELL, from: x * CELL });
    }
  }
  return edges;
}

/**
 * Numéro de l'étage peint au pochoir sur le mur du palier, face à qui arrive par
 * l'escalier : sur le mur au-delà du palier, côté opposé aux volées.
 */
function stencil(label, grid, base) {
  const landing = grid.cellsOf('L');
  const [x, z] = landing[0];
  const { axis, sign } = grid.stairs;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(1.1, 1.1),
    new THREE.MeshLambertMaterial({ map: T.stencilTexture(label), transparent: true, depthWrite: false }),
  );
  const span = bounds(landing);
  if (axis === 'x') {
    // Le palier est une colonne : le pochoir se peint sur le mur nord de sa première case.
    mesh.position.set((x + 0.5) * CELL, base + 1.75, span.minZ + LINING_GAP + 0.01);
  } else {
    mesh.position.set(span.minX + LINING_GAP + 0.01, base + 1.75, (z + 0.5) * CELL);
    mesh.rotation.y = Math.PI / 2;
  }
  mesh.userData.sign = sign;
  return mesh;
}
