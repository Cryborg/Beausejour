// Grille d'un étage : seule source de vérité pour les collisions, le chemin
// des monstres, la propagation du son et la hauteur du sol dans l'escalier. Les cases
// viennent de la carte ; les empreintes au sol du décor (`obstacles`) s'y ajoutent à la
// construction de l'étage.
import { CELL, STAIRS, WALKER_RADIUS } from './config.js';

/** Cases qui occupent toute la hauteur : elles bloquent le passage, la vue et le son. */
export const FULL_HEIGHT = new Set(['#', 'W']);

/** Cage d'escalier : palier, volée montante, volée descendante, palier intermédiaire. */
export const STAIR_CHARS = new Set(['L', 'A', 'B', 'M']);

/**
 * Le passage d'une volée montante (A) au palier intermédiaire (M) change d'étage : sur la
 * carte, le M est celui du dessous. Aucun personnage ne le franchit à pied (voir stairs.js).
 */
export const isStairPortal = (from, to) => (from === 'A' && to === 'M') || (from === 'M' && to === 'A');

/**
 * Portes : ouverte (D), fermée (F) ou verrouillée (X) au départ. Fermée, une porte arrête
 * le passage, la vue et le son comme un mur ; ouverte, elle laisse tout passer.
 */
export const DOOR_CHARS = new Set(['D', 'F', 'X']);

/** Cases qui ferment une pièce : murs, fenêtres, rideau, portes. */
export const WALL_LIKE = new Set(['#', 'W', 'R', ...DOOR_CHARS]);

/**
 * Demi-épaisseur (m) de ce qui arrête le passage dans une porte fermée : son battant, au
 * milieu de l'embrasure. Le reste de la case (l'embrasure de part et d'autre) reste libre.
 */
const LEAF_HALF_THICKNESS = 0.05;

export const toCell = (v) => Math.floor(v / CELL);
export const cellCenter = (cx, cz) => ({ x: cx * CELL + CELL / 2, z: cz * CELL + CELL / 2 });

/**
 * Position et orientation d'un objet plaqué sur une face d'une case mur.
 * `along` décale l'objet le long du mur.
 */
export function wallFace(cx, cz, face, along = 0) {
  const c = cellCenter(cx, cz);
  const gap = 0.02;
  switch (face) {
    case 'S': return { x: c.x + along, z: (cz + 1) * CELL + gap, rotY: 0 };
    case 'N': return { x: c.x - along, z: cz * CELL - gap, rotY: Math.PI };
    case 'E': return { x: (cx + 1) * CELL + gap, z: c.z - along, rotY: Math.PI / 2 };
    case 'W': return { x: cx * CELL - gap, z: c.z + along, rotY: -Math.PI / 2 };
    default: throw new Error(`Face murale inconnue : ${face}`);
  }
}

export const NEIGHBORS = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

export class Grid {
  constructor(rows) {
    const width = rows[0].length;
    rows.forEach((row, z) => {
      if (row.length !== width) throw new Error(`Ligne ${z} de largeur ${row.length}, attendu ${width}`);
    });
    this.rows = rows;
    this.w = width;
    this.h = rows.length;
    this.closed = new Set([...this.cellsOf('F'), ...this.cellsOf('X')].map(([x, z]) => this.key(x, z)));
    this.locked = new Set(this.cellsOf('X').map(([x, z]) => this.key(x, z)));
    /** Empreintes au sol du décor : boîtes alignées sur les axes `{ minX, maxX, minZ, maxZ, top }`. */
    this.obstacles = [];
    /** Le rideau métallique du parking (cases R) : fermé, il compte comme un mur. */
    this.shutterOpen = false;
    this.stairs = this.#locateStairs();
  }

  /**
   * Géométrie de la cage d'escalier : sens de la montée (axe et signe, du palier vers le
   * palier intermédiaire), bord du palier et longueur des volées (m). Null sans escalier.
   */
  #locateStairs() {
    const landing = this.cellsOf('L');
    const middle = [...this.cellsOf('M'), ...this.cellsOf('A')];
    if (landing.length === 0 || middle.length === 0) return null;
    const [lx, lz] = landing[0];
    const [mx, mz] = middle[0];
    const axis = lz === mz ? 'x' : 'z';
    const sign = Math.sign(axis === 'x' ? mx - lx : mz - lz);
    const laneCells = Math.max(this.cellsOf('A').length, this.cellsOf('B').length);
    const l = axis === 'x' ? lx : lz;
    return { axis, sign, edge: (sign > 0 ? l + 1 : l) * CELL, length: laneCells * CELL };
  }

  /**
   * Hauteur du sol (m) au point donné : nulle partout sauf dans l'escalier, où la volée
   * montante va de 0 à +½ étage, la descendante de 0 à -½ étage, le palier intermédiaire à -½.
   */
  heightAt(x, z) {
    const ch = this.char(toCell(x), toCell(z));
    if (ch === 'M') return -STAIRS.halfRise;
    if (ch !== 'A' && ch !== 'B') return 0;
    const { axis, sign, edge, length } = this.stairs;
    const t = Math.min(1, Math.max(0, ((axis === 'x' ? x : z) - edge) * sign / length));
    return (ch === 'A' ? 1 : -1) * t * STAIRS.halfRise;
  }

  isStairPortal(ax, az, bx, bz) { return isStairPortal(this.char(ax, az), this.char(bx, bz)); }

  /** Le décor bloque le joueur, les personnages et les tasses, jamais le son ni la vue. */
  addObstacle(box) { this.obstacles.push(box); }

  key(cx, cz) { return cz * this.w + cx; }

  char(cx, cz) {
    if (cx < 0 || cz < 0 || cx >= this.w || cz >= this.h) return '#';
    return this.rows[cz][cx];
  }

  cellsOf(ch) {
    const cells = [];
    this.rows.forEach((row, z) => {
      for (let x = 0; x < row.length; x++) if (row[x] === ch) cells.push([x, z]);
    });
    return cells;
  }

  isDoor(cx, cz) { return DOOR_CHARS.has(this.char(cx, cz)); }

  doorCells() { return [...DOOR_CHARS].flatMap((ch) => this.cellsOf(ch)); }

  /**
   * Vrai si le mur de cette case court le long de l'axe x (voisins gauche et droite pleins) :
   * le battant d'une porte s'y étend en x, et on la franchit en z.
   */
  runsAlongX(cx, cz) { return WALL_LIKE.has(this.char(cx - 1, cz)) && WALL_LIKE.has(this.char(cx + 1, cz)); }

  /**
   * Distance signée (m) du point au plan du battant de la porte (cx, cz), qui passe par le
   * centre de la case : son signe dit de quel côté de la porte est le point.
   */
  leafOffset(cx, cz, x, z) {
    const c = cellCenter(cx, cz);
    return this.runsAlongX(cx, cz) ? z - c.z : x - c.x;
  }

  isClosedDoor(cx, cz) { return this.closed.has(this.key(cx, cz)); }

  isLockedDoor(cx, cz) { return this.locked.has(this.key(cx, cz)); }

  /** Ouvre ou ferme une porte (une porte verrouillée reste fermée : `unlock` d'abord). */
  setDoorClosed(cx, cz, closed) {
    if (closed) this.closed.add(this.key(cx, cz));
    else if (!this.isLockedDoor(cx, cz)) this.closed.delete(this.key(cx, cz));
  }

  unlock(cx, cz) { this.locked.delete(this.key(cx, cz)); }

  /** Vrai si la case est infranchissable (mur, vitre, porte fermée, rideau baissé). */
  isBlocked(cx, cz) { return this.blocksSound(cx, cz); }

  /** Vrai si la case arrête le son et la vue (le décor, lui, les laisse passer). */
  blocksSound(cx, cz) {
    if (this.isDoor(cx, cz)) return this.isClosedDoor(cx, cz);
    const ch = this.char(cx, cz);
    if (ch === 'R') return !this.shutterOpen;
    return FULL_HEIGHT.has(ch);
  }

  /**
   * Vrai si un personnage peut se tenir au centre de la case (ni meuble, ni décor). Une porte
   * fermée ne l'arrête pas, il la défonce (game.js) ; une porte verrouillée, si.
   */
  walkable(cx, cz) {
    if (this.isDoor(cx, cz) ? this.isLockedDoor(cx, cz) : this.isBlocked(cx, cz)) return false;
    const c = cellCenter(cx, cz);
    return this.#clearBetween(c, c);
  }

  /** Vrai si un personnage peut aller d'un point à l'autre en ligne droite sans frôler le décor. */
  #clearBetween(a, b) {
    return this.obstacles.every((box) => segmentBoxDistance(a, b, box) > WALKER_RADIUS);
  }

  /** Boîte pleine (case ou décor) qui contient le point, ou null. */
  boxAt({ x, y, z }) {
    const inside = (box) => x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ && y < box.top;
    const cell = this.solidBox(toCell(x), toCell(z));
    if (cell && inside(cell)) return cell;
    return this.obstacles.find(inside) ?? null;
  }

  /**
   * Boîte de collision d'une case, ou null si elle est libre. Celle d'une porte fermée n'est
   * que son battant : on peut se tenir dans l'embrasure, d'un côté ou de l'autre.
   */
  solidBox(cx, cz) {
    if (!this.isBlocked(cx, cz)) return null;
    const box = { minX: cx * CELL, maxX: (cx + 1) * CELL, minZ: cz * CELL, maxZ: (cz + 1) * CELL, top: Infinity };
    if (!this.isDoor(cx, cz)) return box;
    const c = cellCenter(cx, cz);
    return this.runsAlongX(cx, cz)
      ? { ...box, minZ: c.z - LEAF_HALF_THICKNESS, maxZ: c.z + LEAF_HALF_THICKNESS }
      : { ...box, minX: c.x - LEAF_HALF_THICKNESS, maxX: c.x + LEAF_HALF_THICKNESS };
  }

  /**
   * Nombre de murs traversés par le segment A→B (échantillonné tous les 25 cm). Une porte
   * fermée compte quand on passe d'un côté de son battant à l'autre : un point dans son
   * embrasure s'entend sans mur de son côté.
   */
  wallsBetween(ax, az, bx, bz) {
    const length = Math.hypot(bx - ax, bz - az);
    const steps = Math.ceil(length / 0.25);
    let walls = 0;
    let inside = false;
    /** Porte fermée où se trouve l'échantillon et dernier côté de son battant vu (0 : sur le plan). */
    let door = null;
    for (let i = 0; i <= steps; i++) {
      const t = steps === 0 ? 0 : i / steps;
      const x = ax + (bx - ax) * t;
      const z = az + (bz - az) * t;
      const [cx, cz] = [toCell(x), toCell(z)];
      if (this.isDoor(cx, cz) && this.isClosedDoor(cx, cz)) {
        inside = false;
        const key = this.key(cx, cz);
        const side = Math.sign(this.leafOffset(cx, cz, x, z));
        if (door?.key !== key) door = { key, side };
        else if (side !== 0) {
          if (door.side !== 0 && side !== door.side) walls++;
          door.side = side;
        }
        continue;
      }
      door = null;
      // Les extrémités ne comptent pas : une source plaquée contre un mur n'est pas dedans.
      if (i === 0 || i === steps) continue;
      const blocked = this.blocksSound(cx, cz);
      if (blocked && !inside) walls++;
      inside = blocked;
    }
    return walls;
  }

  /** Case franchissable la plus proche (utile quand un bruit naît sur un meuble). */
  nearestPassable(cx, cz, passable) {
    if (passable(cx, cz)) return [cx, cz];
    for (const [dx, dz] of NEIGHBORS) {
      if (passable(cx + dx, cz + dz)) return [cx + dx, cz + dz];
    }
    return null;
  }

  /**
   * Vrai si un personnage peut passer de la case (cx, cz) à sa voisine (cx + dx, cz + dz) en
   * ligne droite : case libre, sans couper un angle, sans frôler le décor, sans changer d'étage.
   */
  canStep(cx, cz, dx, dz, passable) {
    const nx = cx + dx;
    const nz = cz + dz;
    if (!passable(nx, nz) || this.isStairPortal(cx, cz, nx, nz)) return false;
    if (dx !== 0 && dz !== 0 && (!passable(cx + dx, cz) || !passable(cx, cz + dz))) return false;
    return this.#clearBetween(cellCenter(cx, cz), cellCenter(nx, nz));
  }

  /**
   * A* sur 8 voisins, sans couper les angles ni frôler le décor (les personnages vont
   * en ligne droite de centre en centre). Renvoie la liste des cases à parcourir
   * (case de départ exclue) ou null si l'arrivée est inaccessible.
   */
  findPath([sx, sz], [gx, gz], passable) {
    if (!passable(gx, gz)) return null;
    const start = this.key(sx, sz);
    const goal = this.key(gx, gz);
    const heuristic = (x, z) => {
      const dx = Math.abs(x - gx);
      const dz = Math.abs(z - gz);
      return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz);
    };
    const cost = new Map([[start, 0]]);
    const score = new Map([[start, heuristic(sx, sz)]]);
    const cameFrom = new Map();
    const open = new Set([start]);
    const closed = new Set();

    while (open.size > 0) {
      let current = -1;
      let best = Infinity;
      for (const k of open) {
        const s = score.get(k);
        if (s < best) { best = s; current = k; }
      }
      if (current === goal) return this.#reconstruct(cameFrom, current, start);
      open.delete(current);
      closed.add(current);
      const cx = current % this.w;
      const cz = Math.floor(current / this.w);
      for (const [dx, dz] of NEIGHBORS) {
        const nx = cx + dx;
        const nz = cz + dz;
        const next = this.key(nx, nz);
        if (closed.has(next) || !this.canStep(cx, cz, dx, dz, passable)) continue;
        const diagonal = dx !== 0 && dz !== 0;
        const tentative = cost.get(current) + (diagonal ? Math.SQRT2 : 1);
        if (tentative >= (cost.get(next) ?? Infinity)) continue;
        cameFrom.set(next, current);
        cost.set(next, tentative);
        score.set(next, tentative + heuristic(nx, nz));
        open.add(next);
      }
    }
    return null;
  }

  #reconstruct(cameFrom, end, start) {
    const path = [];
    for (let k = end; k !== start; k = cameFrom.get(k)) path.push([k % this.w, Math.floor(k / this.w)]);
    return path.reverse();
  }

  /** Repousse un cercle (x, z, rayon) hors des cases pleines, du décor et des boîtes données. */
  resolveCircle(pos, radius, extraBoxes = []) {
    for (let pass = 0; pass < 3; pass++) {
      for (let cz = toCell(pos.z - radius); cz <= toCell(pos.z + radius); cz++) {
        for (let cx = toCell(pos.x - radius); cx <= toCell(pos.x + radius); cx++) {
          const box = this.solidBox(cx, cz);
          if (box) pushOut(pos, radius, box);
        }
      }
      for (const box of this.obstacles) pushOut(pos, radius, box);
      for (const box of extraBoxes) pushOut(pos, radius, box);
    }
  }
}

/**
 * Distance (plan xz) entre le segment a→b et une boîte. Hors contact, deux formes convexes
 * sont au plus près en un sommet de l'une : extrémités du segment ou coins de la boîte.
 */
function segmentBoxDistance(a, b, box) {
  if (segmentHitsBox(a, b, box)) return 0;
  const toBox = ({ x, z }) => Math.hypot(Math.max(box.minX - x, 0, x - box.maxX), Math.max(box.minZ - z, 0, z - box.maxZ));
  const corners = [[box.minX, box.minZ], [box.minX, box.maxZ], [box.maxX, box.minZ], [box.maxX, box.maxZ]];
  return Math.min(toBox(a), toBox(b), ...corners.map(([x, z]) => pointSegmentDistance({ x, z }, a, b)));
}

function pointSegmentDistance(p, a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.z - a.z) * dz) / lengthSq)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.z - (a.z + t * dz));
}

/** Vrai si le segment a→b (plan xz) touche la boîte (méthode des tranches). */
function segmentHitsBox(a, b, box) {
  let enter = 0;
  let leave = 1;
  for (const [from, delta, min, max] of [
    [a.x, b.x - a.x, box.minX, box.maxX],
    [a.z, b.z - a.z, box.minZ, box.maxZ],
  ]) {
    if (Math.abs(delta) < 1e-9) {
      if (from < min || from > max) return false;
      continue;
    }
    const t1 = (min - from) / delta;
    const t2 = (max - from) / delta;
    enter = Math.max(enter, Math.min(t1, t2));
    leave = Math.min(leave, Math.max(t1, t2));
    if (enter > leave) return false;
  }
  return true;
}

function pushOut(pos, radius, box) {
  const nearestX = Math.min(Math.max(pos.x, box.minX), box.maxX);
  const nearestZ = Math.min(Math.max(pos.z, box.minZ), box.maxZ);
  const dx = pos.x - nearestX;
  const dz = pos.z - nearestZ;
  const distSq = dx * dx + dz * dz;
  if (distSq >= radius * radius) return;
  if (distSq > 1e-9) {
    const dist = Math.sqrt(distSq);
    pos.x = nearestX + (dx / dist) * radius;
    pos.z = nearestZ + (dz / dist) * radius;
    return;
  }
  // Centre à l'intérieur de la boîte : sortie par le côté le plus proche.
  const exits = [
    [box.minX - radius - pos.x, 0], [box.maxX + radius - pos.x, 0],
    [0, box.minZ - radius - pos.z], [0, box.maxZ + radius - pos.z],
  ];
  const [ox, oz] = exits.reduce((a, b) => (Math.hypot(...a) <= Math.hypot(...b) ? a : b));
  pos.x += ox;
  pos.z += oz;
}
