// Client ou employé de l'hôtel devenu monstre : aveugle, il ne réagit qu'au bruit.
//
// États : patrol (erre, fait sa ronde ou monte la garde), investigate (va voir un
// bruit lointain), chase (fonce sur un bruit proche), listen (s'arrête et sonde la pièce).
// Il ne connaît jamais la position du joueur, seulement celle du dernier bruit.
import { MONSTER, WALL_DAMPING } from './config.js';
import { STAIR_CHARS, cellCenter, toCell } from './grid.js';
import { PathWalker } from './walker.js';
import { buildCharacter, animateCharacter } from './characters.js';

const rand = (a, b) => a + Math.random() * (b - a);

/** Ce qu'un monstre d'un autre étage fait entendre au joueur : rien. */
const SILENT = { monsterStep() {}, growl() {}, echoClicks() {}, screech() {} };

/** Orientation d'un gardien à son poste (convention de PathWalker : 0 regarde vers +z). */
const GUARD_YAW = { N: Math.PI, S: 0, E: Math.PI / 2, W: -Math.PI / 2 };

const SPEED = {
  patrol: MONSTER.patrolSpeed,
  investigate: MONSTER.investigateSpeed,
  chase: MONSTER.chaseSpeed,
  listen: 0,
};

/** Rythme (Hz) et volume de la respiration selon l'état. */
const BREATH = {
  patrol: [0.3, 0.05],
  investigate: [0.5, 0.08],
  chase: [1.3, 0.14],
  listen: [0.18, 0.03],
};

/** Ouverture de la mâchoire selon l'état : il hurle en chassant, halète en écoutant. */
const MOUTH = { patrol: 0, investigate: 0.15, chase: 1, listen: 0.35 };

export class Monster {
  /**
   * `route` : cases entre lesquelles il fait sa ronde. `guard` : direction (N, S, E, W)
   * vers laquelle il monte la garde à sa case de départ. Sans l'un ni l'autre, il erre.
   */
  constructor({ look, name, cell, sensitivity = 1, route = null, guard = null, grid, passable, audio, group }) {
    this.name = name;
    this.grid = grid;
    this.audio = audio;
    this.sensitivity = sensitivity;
    this.spawnCell = cell;
    this.route = route;
    this.guardYaw = guard ? GUARD_YAW[guard] : null;
    this.walker = new PathWalker(grid, passable);
    this.body = buildCharacter(look);
    group.add(this.body.root);
    // Cibles de patrouille : tout le sol de l'étage, sauf la cabine d'ascenseur, l'escalier et les portes.
    this.patrolCells = [];
    grid.rows.forEach((row, z) => [...row].forEach((ch, x) => {
      if (ch !== 'E' && !STAIR_CHARS.has(ch) && !grid.isDoor(x, z) && grid.walkable(x, z)) this.patrolCells.push([x, z]);
    }));
    this.breath = null;
    /** Faux quand son étage n'est pas celui du joueur : il vit, mais ne s'entend pas. */
    this.audible = true;
    /** Rappel (état, état précédent) pour le scénario. */
    this.onStateChange = null;
    this.reset();
  }

  get position() { return this.walker.pos; }

  get soundPosition() { return { x: this.position.x, y: this.#ground + 1.7, z: this.position.z }; }

  get #ground() { return this.grid.heightAt(this.position.x, this.position.z); }

  get #sfx() { return this.audible ? this.audio : SILENT; }

  reset() {
    const spawn = cellCenter(...this.spawnCell);
    this.walker.placeAt(spawn.x, spawn.z);
    this.walker.yaw = this.guardYaw ?? 0;
    this.routeIndex = 0;
    this.state = 'patrol';
    this.timer = rand(1, 3);
    this.stepLeft = MONSTER.stride;
    this.phase = 0;
    this.stride = 0;
    this.mouth = 0;
    this.growlIn = rand(6, 12);
    this.clickIn = 0;
  }

  #setState(next) {
    if (next === this.state) return;
    const previous = this.state;
    this.state = next;
    if (next === 'chase') this.#sfx.screech(this.soundPosition);
    else if (next === 'investigate') this.#sfx.growl(this.soundPosition, 0.7);
    this.onStateChange?.(next, previous);
  }

  /**
   * Reçoit un bruit `{ x, z, radius, alarming }`. Renvoie vrai s'il l'a entendu.
   * Un bruit alarmant le fait foncer, d'aussi loin qu'il l'entende.
   */
  hear({ x, z, radius, alarming = false, throughWalls = false }) {
    const distance = this.walker.distanceTo({ x, z });
    const walls = throughWalls ? 0 : this.grid.wallsBetween(this.position.x, this.position.z, x, z);
    const reach = radius * this.sensitivity * WALL_DAMPING ** walls;
    if (distance > reach) return false;
    const chasing = alarming || this.state === 'chase' || distance < MONSTER.chaseTriggerDistance;
    this.#setState(chasing ? 'chase' : 'investigate');
    this.walker.goTo(toCell(x), toCell(z));
    return true;
  }

  update(dt, time) {
    if (this.walker.arrived) this.#think(dt);
    if (this.#atPost) this.walker.turnTowards(this.guardYaw, dt);
    const moved = this.walker.step(dt, SPEED[this.state]);

    this.stepLeft -= moved;
    if (this.stepLeft <= 0) {
      this.#sfx.monsterStep(this.soundPosition);
      this.stepLeft = MONSTER.stride;
    }
    this.phase += moved * 2.6;
    this.stride += (Number(moved > 0) - this.stride) * (1 - Math.exp(-8 * dt));

    const listening = this.state === 'listen';
    this.mouth += (MOUTH[this.state] - this.mouth) * (1 - Math.exp(-6 * dt));
    animateCharacter(this.body, {
      phase: this.phase,
      stride: this.stride,
      time,
      lean: this.state === 'chase' ? 0.2 : 0,
      twitch: listening ? Math.sin(time * 11) * Math.sin(time * 2.3) * 0.5 : 0,
      mouth: this.mouth,
    });
    this.body.root.position.set(this.position.x, this.#ground, this.position.z);
    this.body.root.rotation.y = this.walker.yaw;

    this.breath ??= this.audio.createBreath();
    const [rate, level] = BREATH[this.state];
    this.breath.update(this.soundPosition, rate, this.audible ? level : 0);

    if (this.state === 'patrol') {
      this.growlIn -= dt;
      if (this.growlIn <= 0) {
        this.#sfx.growl(this.soundPosition, 0.45);
        this.growlIn = rand(8, 16);
      }
    }
  }

  /** Décide de la suite quand le chemin courant est terminé. */
  #think(dt) {
    if (this.state === 'investigate' || this.state === 'chase') {
      this.#setState('listen');
      this.timer = MONSTER.listenTime;
      this.clickIn = 0.3;
      return;
    }
    this.timer -= dt;
    if (this.state === 'listen') {
      this.clickIn -= dt;
      if (this.clickIn <= 0) {
        this.#sfx.echoClicks(this.soundPosition);
        this.clickIn = rand(0.8, 1.4);
      }
      if (this.timer <= 0) {
        this.#setState('patrol');
        this.timer = rand(0.5, 2);
      }
      return;
    }
    if (this.timer <= 0 && !this.#atPost) {
      this.walker.goTo(...this.#nextPatrolCell());
      this.timer = rand(1, 4);
    }
  }

  /** Vrai quand un gardien est revenu à son poste et n'a rien entendu depuis. */
  get #atPost() {
    if (this.guardYaw === null || this.state !== 'patrol' || !this.walker.arrived) return false;
    const [x, z] = this.walker.cell;
    return x === this.spawnCell[0] && z === this.spawnCell[1];
  }

  #nextPatrolCell() {
    if (this.guardYaw !== null) return this.spawnCell;
    if (this.route) {
      const cell = this.route[this.routeIndex];
      this.routeIndex = (this.routeIndex + 1) % this.route.length;
      return cell;
    }
    return this.patrolCells[Math.floor(Math.random() * this.patrolCells.length)];
  }

  /** Libère ses sons quand son étage est reconstruit. */
  dispose() { this.breath?.stop(); }
}
