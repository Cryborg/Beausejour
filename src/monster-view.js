// Ce qu'on voit et entend d'un monstre (monster.js) : son corps, son animation, son souffle et
// ses bruits, posés à chaque image d'après son état. La vue ne décide rien : elle lit le
// monstre, qui ne sait rien d'elle sinon le rappel par lequel il fait du bruit (`onSound`).
import { animateCharacter, headHeight, poseAtRest } from './characters.js';

/** Rythme (Hz) et volume de la respiration selon l'état. */
const BREATH = {
  patrol: [0.3, 0.05],
  investigate: [0.5, 0.08],
  chase: [1.3, 0.14],
  listen: [0.18, 0.03],
  rest: [0.2, 0.05],
  stir: [0.32, 0.07],
  rise: [0.35, 0.07],
  settle: [0.3, 0.06],
};

/** Ouverture de la mâchoire selon l'état : il hurle en chassant, halète en écoutant. */
const MOUTH = { patrol: 0, investigate: 0.15, chase: 1, listen: 0.35, rest: 0.12, stir: 0.25, rise: 0.15, settle: 0 };

export class MonsterView {
  /**
   * `body` : son corps (buildCharacter de characters.js, d'après sa silhouette et sa démarche),
   * posé dans `group`, le groupe de son étage. `audio` : le moteur de son du jeu.
   */
  constructor(monster, body, { group, audio }) {
    this.monster = monster;
    this.body = body;
    this.audio = audio;
    group.add(body.root);
    /** Faux quand son étage n'est pas celui du joueur : il vit, mais ne s'entend pas. */
    this.audible = true;
    this.breath = null;
    monster.onSound = (sound, arg) => {
      if (this.audible) this.audio[sound](this.soundPosition, arg);
    };
    this.#relax();
  }

  /** D'où viennent son souffle et ses cris : la base de son cou, debout ou au ras du sol. */
  get soundPosition() {
    const { x, z } = this.monster.position;
    return { x, y: this.monster.grid.heightAt(x, z) + headHeight(this.body), z };
  }

  /** Le monstre retourne à son poste (Monster.reset), sa vue reprend de zéro. */
  reset() {
    this.monster.reset();
    this.#relax();
  }

  #relax() {
    /** Amplitude de la démarche, de la bouche, et de ce qu'il remue au repos (0 à 1), lissées. */
    this.stride = 0;
    this.mouth = 0;
    this.stirring = 0;
  }

  /** Pose le corps d'après l'état du monstre, après sa mise à jour (Monster.update). */
  update(dt, time) {
    const monster = this.monster;
    const { state, frozen } = monster;
    if (monster.atRest) this.stirring += (Number(state === 'stir') - this.stirring) * (1 - Math.exp(-3 * dt));
    // Figé par un à-coup, il garde la pose au milieu de son pas.
    if (!frozen) this.stride += (Number(monster.moved > 0) - this.stride) * (1 - Math.exp(-8 * dt));
    this.mouth += (MOUTH[state] - this.mouth) * (1 - Math.exp(-6 * dt));
    animateCharacter(this.body, {
      phase: monster.phase,
      stride: this.stride,
      time,
      lean: state === 'chase' ? 0.2 : 0,
      twitch: state === 'listen' || frozen || monster.rearing ? Math.sin(time * 11) * Math.sin(time * 2.3) * 0.5 : 0,
      mouth: this.mouth,
    });
    if (monster.rest > 0) poseAtRest(this.body, monster.rest, monster.perch, { stir: this.stirring, time });
    else {
      const { x, z } = monster.position;
      this.body.root.position.set(x, monster.grid.heightAt(x, z), z);
      this.body.root.rotation.y = monster.walker.yaw;
    }

    this.#breathe(state);
  }

  /**
   * Un souffle coûte au fil audio même muet : seul un monstre qu'on entend en a un. Les autres
   * le perdent, et le retrouvent quand le joueur arrive sur leur étage.
   */
  #breathe(state) {
    if (!this.audible) {
      this.breath?.stop();
      this.breath = null;
      return;
    }
    this.breath ??= this.audio.createBreath();
    const [rate, level] = BREATH[state];
    this.breath.update(this.soundPosition, rate, level);
  }
}
