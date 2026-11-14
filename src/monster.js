// Client ou employé de l'hôtel devenu monstre : aveugle, il ne réagit qu'au bruit.
//
// États : patrol (erre, fait sa ronde ou monte la garde), investigate (va voir un
// bruit lointain), chase (fonce sur un bruit proche), listen (s'arrête et sonde la pièce).
// Il ne connaît jamais la position du joueur, seulement celle du dernier bruit.
import { CELL, MONSTER, MONSTER_GAITS, PASSING, WALKER_RADIUS, WALL_DAMPING } from './config.js';
import { STAIR_CHARS, cellCenter, toCell } from './grid.js';
import { PathWalker } from './walker.js';
import { buildCharacter, animateCharacter, headHeight } from './characters.js';

const rand = (a, b) => a + Math.random() * (b - a);
/** Cases essayées, au plus, pour trouver où battre en retraite (A* à chaque essai). */
const RETREAT_TRIES = 12;

/**
 * `walker` va droit sur `other`, qui vient en face ou ne bouge pas : il doit serrer sa droite
 * pour le croiser. Le couloir est mesuré assez large pour tenir compte de l'écart déjà pris par
 * les deux, sinon ils regagneraient l'axe avant de s'être croisés.
 */
function mustPass(walker, other) {
  const heading = walker.heading;
  if (!heading) return false;
  const facing = other.heading;
  if (facing && facing.x * heading.x + facing.z * heading.z > 0.5) return false;
  const dx = other.pos.x - walker.pos.x;
  const dz = other.pos.z - walker.pos.z;
  const ahead = dx * heading.x + dz * heading.z;
  const aside = Math.abs(dx * heading.z - dz * heading.x);
  return ahead > 0 && ahead < PASSING.lookahead && aside < 2 * (WALKER_RADIUS + PASSING.offset);
}

/**
 * Les monstres d'un étage ont un corps : deux qui se chevauchent se repoussent à parts égales,
 * puis chacun est remis hors des murs et du décor. Leur rayon est celui de leurs chemins
 * (WALKER_RADIUS), qui les tiennent déjà à cette distance du décor. Leurs chemins suivent
 * l'axe des couloirs : deux qui se font face serrent chacun leur droite (`mustPass`), sans
 * quoi ils se repousseraient dans l'axe sans jamais se croiser. Quand l'un fait demi-tour
 * parce que le passage est trop étroit (`yielded`), ses voisins repartent de zéro pour juger
 * s'ils avancent : ils profitent du passage libéré au lieu de céder à leur tour.
 */
export function keepApart(monsters, grid) {
  for (const monster of monsters.filter((m) => m.yielded)) {
    monster.yielded = false;
    for (const other of monsters) if (other !== monster && other.walker.distanceTo(monster.position) < PASSING.lookahead) other.resetProgress();
  }
  for (const { walker } of monsters) walker.passing = monsters.some((m) => m.walker !== walker && mustPass(walker, m.walker));
  const pushed = new Set();
  for (let i = 0; i < monsters.length; i++) {
    for (let j = i + 1; j < monsters.length; j++) {
      const a = monsters[i].walker.pos;
      const b = monsters[j].walker.pos;
      const distance = Math.hypot(b.x - a.x, b.z - a.z);
      if (distance >= 2 * WALKER_RADIUS) continue;
      // Exactement au même point : on les sépare dans une direction quelconque.
      const angle = distance < 1e-4 ? Math.random() * Math.PI * 2 : Math.atan2(b.z - a.z, b.x - a.x);
      const push = (2 * WALKER_RADIUS - distance) / 2;
      a.x -= Math.cos(angle) * push;
      a.z -= Math.sin(angle) * push;
      b.x += Math.cos(angle) * push;
      b.z += Math.sin(angle) * push;
      pushed.add(monsters[i]).add(monsters[j]);
    }
  }
  for (const monster of pushed) {
    grid.resolveCircle(monster.walker.pos, WALKER_RADIUS);
    // Repoussé tout près de sa dernière case (un autre l'occupe) : il est arrivé, il écoute
    // de là, au lieu de piétiner contre l'autre.
    const { walker } = monster;
    if (walker.path.length === 1 && walker.distanceTo(cellCenter(...walker.path[0])) < 3 * WALKER_RADIUS) walker.stop();
  }
}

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
   * `gait` : sa démarche (MONSTER_GAITS).
   */
  constructor({ look, name, cell, gait = 'walk', sensitivity = 1, route = null, guard = null, grid, passable, audio, group }) {
    this.name = name;
    this.gait = MONSTER_GAITS[gait];
    if (!this.gait) throw new Error(`${name} : démarche inconnue (${gait})`);
    this.grid = grid;
    this.audio = audio;
    this.sensitivity = sensitivity;
    this.spawnCell = cell;
    this.route = route;
    this.guardYaw = guard ? GUARD_YAW[guard] : null;
    this.walker = new PathWalker(grid, passable);
    /** En ronde, il ne passe que par les portes ouvertes : il ne défonce que pour rejoindre un bruit. */
    this.roamable = (x, z) => passable(x, z) && !grid.isClosedDoor(x, z);
    this.body = buildCharacter(look, this.gait);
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

  get soundPosition() { return { x: this.position.x, y: this.#ground + headHeight(this.body), z: this.position.z }; }

  get #ground() { return this.grid.heightAt(this.position.x, this.position.z); }

  get #sfx() { return this.audible ? this.audio : SILENT; }

  reset() {
    const spawn = cellCenter(...this.spawnCell);
    this.walker.placeAt(spawn.x, spawn.z);
    this.walker.yaw = this.guardYaw ?? 0;
    this.routeIndex = 0;
    this.routeStep = 1;
    this.resetProgress();
    this.yielded = false;
    this.state = 'patrol';
    this.timer = rand(1, 3);
    this.phase = 0;
    this.frozen = false;
    this.joltIn = 0;
    /** Secondes qu'il reste sur place à se cabrer avant de foncer (`windup` de sa démarche). */
    this.windup = 0;
    this.stride = 0;
    this.mouth = 0;
    this.growlIn = rand(6, 12);
    this.clickIn = 0;
  }

  #setState(next) {
    if (next === this.state) return;
    const previous = this.state;
    this.state = next;
    if (next === 'chase') {
      this.#sfx.screech(this.soundPosition);
      this.windup = this.gait.windup ?? 0;
    }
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
    // En ronde, une porte qu'on vient de fermer devant lui l'arrête : il repartira ailleurs.
    const next = this.walker.path[0];
    if (!this.hunting && next && this.grid.isClosedDoor(...next)) this.walker.stop();
    this.#checkProgress(dt);
    if (this.walker.arrived) this.#think(dt);
    if (this.#atPost) this.walker.turnTowards(this.guardYaw, dt);
    const pace = this.state === 'chase' ? this.gait.chaseSpeed : this.gait.speed;
    this.windup = Math.max(0, this.windup - dt);
    const rearing = this.windup > 0;
    const moved = rearing ? 0 : this.walker.step(dt, SPEED[this.state] * pace * this.#jolt(dt));

    // Un appui (pied ou main) à chaque fois que la phase passe un multiple de π.
    const before = Math.floor(this.phase / Math.PI);
    this.phase += (moved * Math.PI) / this.gait.stride;
    const step = Math.floor(this.phase / Math.PI);
    if (step !== before) this.#sfx.monsterStep(this.soundPosition, this.gait.steps[step % this.gait.steps.length]);
    // Figé par un à-coup, il garde la pose au milieu de son pas.
    if (!this.frozen) this.stride += (Number(moved > 0) - this.stride) * (1 - Math.exp(-8 * dt));

    const listening = this.state === 'listen';
    this.mouth += (MOUTH[this.state] - this.mouth) * (1 - Math.exp(-6 * dt));
    animateCharacter(this.body, {
      phase: this.phase,
      stride: this.stride,
      time,
      lean: this.state === 'chase' ? 0.2 : 0,
      twitch: listening || this.frozen || rearing ? Math.sin(time * 11) * Math.sin(time * 2.3) * 0.5 : 0,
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

  /**
   * Facteur de vitesse d'une démarche par à-coups (`jolt`) : 0 tant qu'il est figé, puis
   * `jolt.speed` le temps d'un bond. Sans à-coups, 1.
   */
  #jolt(dt) {
    const { jolt } = this.gait;
    if (!jolt) return 1;
    this.joltIn -= dt;
    if (this.joltIn <= 0) {
      this.frozen = !this.frozen && !this.walker.arrived;
      this.joltIn = rand(...(this.frozen ? jolt.freeze : jolt.lurch));
    }
    return this.frozen ? 0 : jolt.speed;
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
      // Une case qu'une porte fermée isole est simplement abandonnée : il en visera une autre.
      this.walker.goTo(...this.#nextPatrolCell(), this.roamable);
      this.timer = rand(1, 4);
    }
  }

  /** Repart de zéro pour juger s'il avance (MONSTER.stuck). */
  resetProgress() {
    const { after, spread } = MONSTER.stuck;
    this.progress = { x: this.position.x, z: this.position.z, timer: rand(after - spread, after + spread) };
  }

  /**
   * Un chemin devant lui, mais il piétine (un autre monstre en face dans un passage trop
   * étroit, un meuble) : il fait demi-tour. Celui qui cède le premier libère l'autre, qui
   * repart de zéro pour juger s'il avance (keepApart) : sans quoi, bloqué depuis aussi
   * longtemps, il ferait demi-tour lui aussi.
   */
  #checkProgress(dt) {
    // Cabré avant de bondir, il ne piétine pas : il attend exprès.
    if (this.walker.arrived || this.windup > 0) {
      this.resetProgress();
      return;
    }
    this.progress.timer -= dt;
    if (this.progress.timer > 0) return;
    const moved = this.walker.distanceTo(this.progress);
    this.resetProgress();
    if (moved < MONSTER.stuck.distance) this.#turnBack();
  }

  /**
   * Demi-tour : sur une ronde, il la reprend en sens inverse ; sinon (il errait, ou accourait
   * vers un bruit, qu'il abandonne), il part vers une case derrière lui. Il doit vraiment
   * s'éloigner : resté planté dans le passage, il bloquerait l'autre, qui céderait à son
   * tour. Un gardien attend avant de regagner son poste.
   */
  #turnBack() {
    const heading = this.walker.heading;
    this.walker.stop();
    this.yielded = true;
    this.#setState('patrol');
    this.timer = rand(1, 3);
    if (this.guardYaw !== null || !heading) return;
    if (this.route) {
      // La case visée était route[index - pas] : on repart vers celle d'avant, à rebours.
      const n = this.route.length;
      this.routeIndex = (((this.routeIndex - 2 * this.routeStep) % n) + n) % n;
      this.routeStep = -this.routeStep;
      if (this.walker.goTo(...this.#nextPatrolCell(), this.roamable)) return;
    }
    // Les cases derrière lui, dans le désordre : la première qu'il peut atteindre (beaucoup
    // sont dans des chambres fermées).
    const behind = this.patrolCells.filter(([x, z]) => {
      const c = cellCenter(x, z);
      return (c.x - this.position.x) * heading.x + (c.z - this.position.z) * heading.z < -CELL;
    });
    for (let tries = 0; tries < RETREAT_TRIES && behind.length; tries++) {
      const [cell] = behind.splice(Math.floor(Math.random() * behind.length), 1);
      if (this.walker.goTo(...cell, this.roamable)) return;
    }
  }

  /** Vrai quand il accourt vers un bruit : seul cas où il défonce une porte fermée sur son chemin. */
  get hunting() { return this.state === 'investigate' || this.state === 'chase'; }

  /** Vrai quand un gardien est revenu à son poste et n'a rien entendu depuis. */
  get #atPost() {
    if (this.guardYaw === null || this.state !== 'patrol' || !this.walker.arrived) return false;
    const [x, z] = this.walker.cell;
    return x === this.spawnCell[0] && z === this.spawnCell[1];
  }

  #nextPatrolCell() {
    if (this.guardYaw !== null) return this.spawnCell;
    if (this.route) {
      const n = this.route.length;
      const cell = this.route[this.routeIndex];
      this.routeIndex = (this.routeIndex + this.routeStep + n) % n;
      return cell;
    }
    return this.patrolCells[Math.floor(Math.random() * this.patrolCells.length)];
  }
}
