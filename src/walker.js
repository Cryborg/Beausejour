// Déplacement case par case le long d'un chemin A*, des monstres.
import { cellCenter, toCell } from './grid.js';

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
  }

  get cell() { return [toCell(this.pos.x), toCell(this.pos.z)]; }

  get arrived() { return this.path.length === 0; }

  placeAt(x, z) {
    this.pos.x = x;
    this.pos.z = z;
    this.path = [];
  }

  /** Calcule un chemin vers la case (ou sa voisine libre). Renvoie false si elle est inaccessible. */
  goTo(cx, cz) {
    const goal = this.grid.nearestPassable(cx, cz, this.passable);
    const path = goal && this.grid.findPath(this.cell, goal, this.passable);
    this.path = path ?? [];
    return Boolean(path);
  }

  stop() { this.path = []; }

  /** Avance de `speed * dt` mètres sur le chemin ; renvoie la distance parcourue. */
  step(dt, speed) {
    let budget = speed * dt;
    let moved = 0;
    while (budget > 0 && this.path.length > 0) {
      const target = cellCenter(...this.path[0]);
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
    return moved;
  }

  turnTowards(targetYaw, dt) {
    this.yaw += angleDelta(this.yaw, targetYaw) * (1 - Math.exp(-TURN_RATE * dt));
  }

  distanceTo({ x, z }) { return Math.hypot(x - this.pos.x, z - this.pos.z); }
}
