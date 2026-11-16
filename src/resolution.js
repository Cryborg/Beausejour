// Résolution du rendu adaptée à la machine. Le rendu compte au plus un budget de pixels
// (`RENDER.resolution.pixels`), et un régulateur baisse ou remonte sa résolution d'un cran
// pour tenir la cadence visée sur une puce graphique modeste sans brouiller l'image d'un
// ordinateur qui en a les moyens. Il juge la cadence par fenêtres de temps de jeu, vérifie
// qu'une descente rapporte des images (sinon la résolution n'y est pour rien), et ne remonte
// que si la carte graphique a de la marge, quand le navigateur sait la mesurer (gpu-timer.js).
// Réglages : RENDER.resolution de config.js. Logique pure : elle se teste dans Node.
import { MAX_PIXEL_RATIO, RENDER } from './config.js';

const { pixels, steps, target, window: windowSeconds, lower, raise, retryAfter, ignoreAbove } = RENDER.resolution;

/**
 * Poids d'une nouvelle mesure de la carte dans sa moyenne lissée : environ les dix dernières
 * images, assez pour qu'une image isolée ne décide pas d'une remontée.
 */
const GPU_SMOOTHING = 0.1;

/**
 * Rapport pixels du rendu / pixels CSS permis pour une fenêtre de `width` × `height` pixels
 * CSS sur un écran de densité `deviceRatio` : ni plus que MAX_PIXEL_RATIO, ni plus que
 * l'écran, ni plus que le budget de pixels.
 */
export function allowedPixelRatio(width, height, deviceRatio) {
  return Math.min(MAX_PIXEL_RATIO, deviceRatio, Math.sqrt(pixels / Math.max(1, width * height)));
}

/** Un mouvement qui n'a pas rapporté : quand (temps de jeu, s) et combien de fois. */
const noFailure = () => ({ at: 0, count: 0 });

/**
 * Régulateur : pendant que le monde vit, il compte les images par fenêtres de `window` s et
 * choisit un cran de `steps`, la fraction du rapport permis à rendre (`scale`). Trop lent
 * `lower.windows` fenêtres de suite : il descend d'un cran, et la première fenêtre jugée
 * ensuite dit si la descente a rapporté. Assez rapide `raise.windows` fenêtres de suite : il
 * remonte, si la carte a de la marge. Un mouvement qui a échoué (cran trop lourd, descente
 * inutile) n'est retenté qu'après `retryAfter` s de jeu, délai qui double à chaque échec et
 * repart de zéro pour un cran qui, retenté, tient la cadence.
 * Le temps compté est celui des images mesurées : menus et pauses n'y entrent pas.
 */
export class ResolutionRegulator {
  constructor() {
    /** Rang du cran en cours dans `steps` (0 : pleine résolution permise). Les outils de mesure l'écrivent. */
    this.step = 0;
    /** Temps de jeu mesuré (s) : la durée cumulée des images comptées, horloge des délais. */
    this.time = 0;
    /** Fenêtre en cours : images comptées et leur durée (s). */
    this.frames = 0;
    this.span = 0;
    /** Fenêtres lentes, et rapides, de suite. */
    this.slow = 0;
    this.fast = 0;
    /** Vrai tant que la fenêtre en cours suit un changement de cran : ses premières images sont lentes, elle est jetée. */
    this.settling = false;
    /** Descente à juger : `{ from, fps }`, le cran quitté et la cadence d'avant ; null sinon. */
    this.trial = null;
    /** Par cran, les fois où il s'est montré trop lourd (descendre de lui a rapporté) depuis qu'il n'a plus tenu la cadence. */
    this.heavy = steps.map(noFailure);
    /** Par cran, les fois où descendre de lui n'a rien rapporté. */
    this.futile = steps.map(noFailure);
    /**
     * Cadence que la machine atteint quand la résolution n'y est pour rien, apprise d'une
     * descente inutile : `{ fps, until }`, valable jusqu'au temps de jeu `until` (quand cette
     * descente pourra être retentée) ; null sinon. Elle plafonne la cadence visée : derrière un
     * écran à 50 Hz, le jeu se règle autour de 50 images par seconde, pas de 60.
     */
    this.ceiling = null;
    /** Temps de la carte graphique par image (s), lissé depuis le dernier changement de cran ; null sans mesure. */
    this.gpu = null;
  }

  /** Fraction du rapport de pixels permis à rendre. */
  get scale() { return steps[this.step]; }

  /**
   * Compte une image de `seconds` s (le temps réel écoulé depuis la précédente) pendant que le
   * monde vit ; `gpuSeconds` : le temps que la carte a passé sur une image récente, s'il vient
   * d'arriver (gpu-timer.js), null sinon. Renvoie vrai si le cran change : le rendu est alors à
   * redimensionner.
   */
  update(seconds, gpuSeconds = null) {
    // Onglet en arrière-plan, compilation, chargement (plus de `ignoreAbove` s) : ce n'est pas la cadence du jeu.
    if (seconds > ignoreAbove) return false;
    this.time += seconds;
    if (gpuSeconds !== null) this.gpu = this.gpu === null ? gpuSeconds : this.gpu + (gpuSeconds - this.gpu) * GPU_SMOOTHING;
    this.frames++;
    this.span += seconds;
    if (this.span < windowSeconds) return false;
    const fps = this.frames / this.span;
    this.#newWindow();
    if (this.settling) {
      this.settling = false;
      return false;
    }
    return this.#judge(fps);
  }

  /** Le monde ne vit pas (menus, pause, cinématique) : la fenêtre en cours repart de zéro, les échecs restent. */
  idle() { this.#newWindow(); }

  /** Juge une fenêtre complète, à `fps` images par seconde. */
  #judge(fps) {
    if (this.trial) {
      const { from, fps: before } = this.trial;
      this.trial = null;
      // Pas assez d'images en plus : la résolution n'y est pour rien (écran à 50 Hz, navigateur
      // bridé, processeur). On remonte, ce cran n'est pas jugé trop lourd pour autant, et la
      // cadence atteinte devient le plafond de la machine jusqu'au prochain essai.
      if (fps < before * lower.gain) {
        this.#fail(this.futile[from]);
        this.ceiling = { fps: Math.max(before, fps), until: this.time + this.#delay(this.futile[from]) };
        return this.#moveTo(from);
      }
      this.#fail(this.heavy[from]);
    }
    const aim = this.#aim(fps);
    this.slow = fps < aim * lower.below ? this.slow + 1 : 0;
    this.fast = fps >= aim * raise.above ? this.fast + 1 : 0;
    // Un cran qui tient la cadence n'est plus tenu pour trop lourd : son dernier échec venait
    // d'ailleurs (une autre application sur la carte, un passage chargé), et le prochain ne
    // doit pas coûter un délai doublé.
    if (this.fast >= raise.windows) this.heavy[this.step].count = 0;
    if (this.slow >= lower.windows && this.step < steps.length - 1 && this.#mayRetry(this.futile[this.step])) {
      this.trial = { from: this.step, fps };
      return this.#moveTo(this.step + 1);
    }
    if (this.fast >= raise.windows && this.step > 0 && this.#mayRetry(this.heavy[this.step - 1]) && this.#hasHeadroom()) {
      return this.#moveTo(this.step - 1);
    }
    return false;
  }

  /**
   * Vrai si la carte tiendrait le cran du dessus : son temps par image, rapporté aux pixels de
   * ce cran, reste dans `raise.headroom` fois le temps d'une image. Sans mesure, on le suppose.
   */
  #hasHeadroom() {
    if (this.gpu === null) return true;
    const pixelRatio = (steps[this.step - 1] / steps[this.step]) ** 2;
    return this.gpu * pixelRatio <= raise.headroom / target;
  }

  /**
   * Cadence visée pour juger une fenêtre à `fps` images par seconde : `target`, ou le plafond
   * de la machine tant qu'il vaut (une fenêtre plus rapide que lui le relève). Sans lui, une
   * machine bridée sous `target` ne serait jamais « assez rapide » : descendue d'un cran sur
   * un verdict faussé par une saccade, elle n'en remonterait plus.
   */
  #aim(fps) {
    if (this.ceiling && this.time >= this.ceiling.until) this.ceiling = null;
    if (!this.ceiling) return target;
    this.ceiling.fps = Math.max(this.ceiling.fps, fps);
    return Math.min(target, this.ceiling.fps);
  }

  /** Secondes de jeu avant de retenter le mouvement qui a échoué comme `failure` : le délai double à chaque échec. */
  #delay({ count }) {
    return retryAfter * 2 ** (count - 1);
  }

  /** Vrai si le mouvement qui a échoué comme `failure` peut être retenté. */
  #mayRetry(failure) {
    return failure.count === 0 || this.time - failure.at >= this.#delay(failure);
  }

  #fail(failure) {
    failure.at = this.time;
    failure.count++;
  }

  #moveTo(step) {
    this.step = step;
    this.slow = 0;
    this.fast = 0;
    this.settling = true;
    this.gpu = null;
    this.#newWindow();
    return true;
  }

  #newWindow() {
    this.frames = 0;
    this.span = 0;
  }
}
