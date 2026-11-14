// Déplacement case par case le long d'un chemin A*, des monstres.
import { PASSING, WALKER_RADIUS } from './config.js';
import { STAIR_CHARS, cellCenter, toCell } from './grid.js';

const TURN_RATE = 8;

function angleDelta(from, to) {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export class PathWalker {
  constructor(grid, passable) {
    this.grid = grid;
    this.passable = passable;
    this.pos = { x: 0, z: 0 };
    this.path = [];
    this.yaw = 0;
    /** Écart (m) à droite de l'axe du chemin ; `passing` : quelqu'un arrive en face (keepApart). */
    this.lane = 0;
    this.passing = false;
  }

  /** Direction (unitaire) vers la prochaine case du chemin, ou null à l'arrêt. */
  get heading() {
    if (this.path.length === 0) return null;
    const target = cellCenter(...this.path[0]);
    const dx = target.x - this.pos.x;
    const dz = target.z - this.pos.z;
    const length = Math.hypot(dx, dz);
    return length > 1e-4 ? { x: dx / length, z: dz / length } : null;
  }

  get cell() { return [toCell(this.pos.x), toCell(this.pos.z)]; }

  get arrived() { return this.path.length === 0; }

  placeAt(x, z) {
    this.pos.x = x;
    this.pos.z = z;
    this.path = [];
  }

  /**
   * Calcule un chemin vers la case (ou sa voisine libre), par les cases que `passable` laisse
   * passer (celles du marcheur par défaut). Renvoie false si elle est inaccessible.
   */
  goTo(cx, cz, passable = this.passable) {
    const goal = this.grid.nearestPassable(cx, cz, passable);
    const path = goal && this.grid.findPath(this.cell, goal, passable);
    this.path = path ?? [];
    return Boolean(path);
  }

  stop() { this.path = []; }

  /** Avance de `speed * dt` mètres sur le chemin ; renvoie la distance parcourue. */
  step(dt, speed) {
    const wanted = this.passing && this.#roomy() ? PASSING.offset : 0;
    const shift = PASSING.shift * dt;
    this.lane += Math.max(-shift, Math.min(shift, wanted - this.lane));
    let budget = speed * dt;
    let moved = 0;
    while (budget > 0 && this.path.length > 0) {
      const target = this.#aim();
      const dx = target.x - this.pos.x;
      const dz = target.z - this.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 1e-4) this.turnTowards(Math.atan2(dx, dz), dt);
      if (dist <= budget) {
        this.pos.x = target.x;
        this.pos.z = target.z;
        this.path.shift();
        budget -= dist;
        moved += dist;
      } else {
        this.pos.x += (dx / dist) * budget;
        this.pos.z += (dz / dist) * budget;
        moved += budget;
        budget = 0;
      }
    }
    // Hors de l'axe, rien ne garantit plus le passage : on se tient hors des murs et du décor.
    if (this.lane !== 0) this.grid.resolveCircle(this.pos, WALKER_RADIUS);
    return moved;
  }

  /**
   * Point visé dans la prochaine case : son centre, décalé de `lane` à droite du trajet
   * (depuis la case où l'on est, ou vers la suivante si l'on est déjà dans celle-ci).
   */
  #aim() {
    const [nx, nz] = this.path[0];
    const center = cellCenter(nx, nz);
    if (this.lane === 0) return center;
    const [cx, cz] = this.cell;
    let [dx, dz] = [nx - cx, nz - cz];
    if (dx === 0 && dz === 0 && this.path.length > 1) [dx, dz] = [this.path[1][0] - cx, this.path[1][1] - cz];
    const length = Math.hypot(dx, dz);
    if (length === 0) return center;
    // À droite du sens de marche (convention de PathWalker : yaw 0 regarde vers +z).
    return { x: center.x - (dz / length) * this.lane, z: center.z + (dx / length) * this.lane };
  }

  /**
   * On ne s'écarte pas de l'axe dans une porte ni dans l'escalier, trop étroits ; on le
   * regagne dès la case d'avant, le temps de revenir au milieu.
   */
  #roomy() {
    const narrow = ([x, z]) => this.grid.isDoor(x, z) || STAIR_CHARS.has(this.grid.char(x, z));
    return this.path.length > 0 && ![this.cell, ...this.path.slice(0, 2)].some(narrow);
  }

  turnTowards(targetYaw, dt) {
    this.yaw += angleDelta(this.yaw, targetYaw) * (1 - Math.exp(-TURN_RATE * dt));
  }

  distanceTo({ x, z }) { return Math.hypot(x - this.pos.x, z - this.pos.z); }
}
