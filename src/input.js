// Clavier, souris et manette. Les touches sont lues par position physique (`code`) :
// ZQSD sur AZERTY et WASD sur QWERTY donnent les mêmes codes. Les boutons de la manette
// prennent des codes du même genre (`PadA`, `PadStart`…), lus avec les mêmes méthodes.
import { PAD, PLAYER } from './config.js';
import { t } from './i18n.js';

const DIGIT_CODES = new Map();
for (let d = 0; d <= 9; d++) {
  DIGIT_CODES.set(`Digit${d}`, String(d));
  DIGIT_CODES.set(`Numpad${d}`, String(d));
}

/** Touches dont le comportement par défaut du navigateur gênerait le jeu. */
const BLOCKED_DEFAULTS = new Set(['Space', 'Tab', 'Quote', 'Slash', 'Backspace']);

/**
 * Boutons de la manette, dans l'ordre de la disposition standard de la Gamepad API (noms
 * Xbox : A est la croix d'une manette PlayStation, B le rond, X le carré, Y le triangle).
 */
const PAD_BUTTONS = [
  'PadA', 'PadB', 'PadX', 'PadY', 'PadLB', 'PadRB', 'PadLT', 'PadRT',
  'PadBack', 'PadStart', 'PadLS', 'PadRS', 'PadUp', 'PadDown', 'PadLeft', 'PadRight',
];
const LEFT_TRIGGER = PAD_BUTTONS.indexOf('PadLT');
const RIGHT_TRIGGER = PAD_BUTTONS.indexOf('PadRT');

/**
 * Familles de manettes : l'ordre de leurs boutons dans la Gamepad API et les noms imprimés
 * dessus. Un code suit l'étiquette, pas la position : sur une manette Nintendo, le bouton du
 * bas s'appelle B et celui de droite A (X et Y sont inversés de même), donc `PadA` y est le
 * bouton de droite, comme le veut l'habitude de la Switch (A pour agir, B pour reculer).
 */
const PAD_FAMILIES = {
  xbox: {
    buttons: PAD_BUTTONS,
    names: { PadA: 'A', PadB: 'B', PadX: 'X', PadY: 'Y', PadLB: 'LB', PadRB: 'RB', PadLT: 'LT', PadRT: 'RT', PadBack: 'Back', PadStart: 'Start' },
  },
  nintendo: {
    buttons: ['PadB', 'PadA', 'PadY', 'PadX', ...PAD_BUTTONS.slice(4)],
    names: { PadA: 'A', PadB: 'B', PadX: 'X', PadY: 'Y', PadLB: 'L', PadRB: 'R', PadLT: 'ZL', PadRT: 'ZR', PadBack: '−', PadStart: '+' },
  },
};
/** Une manette Nintendo se reconnaît à son nom ou à l'identifiant de fabricant 057e. */
const NINTENDO = /nintendo|057e/i;

/**
 * Commande de chaque action citée à l'écran : au clavier, puis à la manette (selon ses noms).
 * Lues à chaque fois : les touches nommées en toutes lettres sont dans la langue du jeu.
 */
const LABELS = {
  interact: [() => 'E', (n) => n.PadA],
  flashlight: [() => 'F', (n) => n.PadX],
  throw: [() => t('keys.throw'), (n) => n.PadRT],
  browse: [() => t('keys.browse'), (n) => t('keys.browsePad', { previous: n.PadLB, next: n.PadRB })],
};

const STILL = Object.freeze({ x: 0, y: 0 });

/** Position d'un stick, zone morte retirée : de 0 au repos à 1 poussé à fond. */
function stick(x = 0, y = 0) {
  const length = Math.hypot(x, y);
  if (length <= PAD.deadzone) return STILL;
  const scale = Math.min(1, (length - PAD.deadzone) / (1 - PAD.deadzone)) / length;
  return { x: x * scale, y: y * scale };
}

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.down = new Set();
    this.pressed = new Set();
    this.typed = [];
    this.dx = 0;
    this.dy = 0;
    this.wheel = 0;
    /** Manette lue à la dernière image (null sans manette), ses sticks et ses gâchettes (0 à 1). */
    this.gamepad = null;
    this.sticks = { left: STILL, right: STILL };
    this.triggers = { left: 0, right: 0 };
    /** Famille de la manette en main (PAD_FAMILIES) : ordre de ses boutons et leurs noms. */
    this.padFamily = PAD_FAMILIES.xbox;
    /** Vrai quand la dernière commande venait de la manette : l'écran cite alors ses boutons. */
    this.usingPad = false;
    /** Appelés quand on passe du clavier à la manette ou l'inverse, et quand une manette arrive ou part. */
    this.onDeviceChange = () => {};
    this.onPadChange = () => {};
    window.addEventListener('keydown', (e) => {
      // Dans un champ de saisie (nom du joueur), ces touches écrivent : on les laisse faire.
      if (BLOCKED_DEFAULTS.has(e.code) && !(e.target instanceof HTMLInputElement)) e.preventDefault();
      if (e.repeat) return;
      this.#use(false);
      this.down.add(e.code);
      this.pressed.add(e.code);
      // Un Set perdrait les chiffres répétés ou tapés dans la même image.
      if (DIGIT_CODES.has(e.code)) this.typed.push(DIGIT_CODES.get(e.code));
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.#use(false);
      this.dx += e.movementX;
      this.dy += e.movementY;
    });
    document.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      this.#use(false);
      this.pressed.add(`Mouse${e.button}`);
    });
    document.addEventListener('wheel', (e) => {
      // En pixels quel que soit le périphérique (une ligne de molette vaut environ 33 px).
      if (this.locked) this.wheel += e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 33 : 1);
    }, { passive: true });
    document.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  get locked() { return document.pointerLockElement === this.canvas; }

  lock() {
    // Un refus du navigateur laisse simplement l'écran de pause affiché ; à la manette, on
    // joue sans capturer la souris.
    this.canvas.requestPointerLock()?.catch?.(() => {});
  }

  /** Vrai si le joueur peut jouer sans la souris capturée : il tient la manette. */
  get playable() { return this.locked || (this.usingPad && this.gamepad !== null); }

  /** La commande de l'action `action` (voir LABELS) sur l'appareil en main. */
  label(action) {
    const [keyboard, pad] = LABELS[action];
    return this.usingPad ? pad(this.padNames) : keyboard();
  }

  /** Noms imprimés sur les boutons de la manette en main, par code `Pad…`. */
  get padNames() { return this.padFamily.names; }

  /**
   * Lit la manette, à chaque image avant le reste : la Gamepad API n'a pas d'événements de
   * boutons. Un bouton qui s'enfonce devient un appui (`pressed`), comme une touche.
   */
  pollPad() {
    const pad = [...(navigator.getGamepads?.() ?? [])].find((p) => p?.connected) ?? null;
    const changed = (pad?.id ?? null) !== (this.gamepad?.id ?? null);
    this.gamepad = pad;
    if (changed) {
      this.padFamily = pad && NINTENDO.test(pad.id) ? PAD_FAMILIES.nintendo : PAD_FAMILIES.xbox;
      this.onPadChange(pad);
    }
    if (!pad) {
      if (this.usingPad) this.#use(false);
      PAD_BUTTONS.forEach((code) => this.down.delete(code));
      this.sticks = { left: STILL, right: STILL };
      this.triggers = { left: 0, right: 0 };
      return;
    }
    this.padFamily.buttons.forEach((code, i) => {
      const held = (pad.buttons[i]?.value ?? 0) >= PAD.trigger;
      if (held && !this.down.has(code)) {
        this.pressed.add(code);
        this.#use(true);
      }
      if (held) this.down.add(code);
      else this.down.delete(code);
    });
    this.sticks = { left: stick(pad.axes[0], pad.axes[1]), right: stick(pad.axes[2], pad.axes[3]) };
    this.triggers = { left: pad.buttons[LEFT_TRIGGER]?.value ?? 0, right: pad.buttons[RIGHT_TRIGGER]?.value ?? 0 };
    if (this.sticks.left !== STILL || this.sticks.right !== STILL) this.#use(true);
  }

  /** Fait vibrer la manette (si elle sait le faire) : un monstre vient d'attraper le joueur. */
  rumble() {
    const actuator = this.gamepad?.vibrationActuator;
    if (!actuator) return;
    const { duration, strong, weak } = PAD.rumble;
    actuator.playEffect('dual-rumble', { duration, strongMagnitude: strong, weakMagnitude: weak })
      .catch((error) => console.warn('Vibration de la manette impossible :', error));
  }

  #use(pad) {
    if (this.usingPad === pad) return;
    this.usingPad = pad;
    this.onDeviceChange(pad);
  }

  isDown(code) { return this.down.has(code); }

  consumePressed(...codes) {
    let hit = false;
    for (const code of codes) hit = this.pressed.delete(code) || hit;
    return hit;
  }

  /** Chiffres tapés depuis la dernière image, dans l'ordre (rangée du haut ou pavé numérique). */
  consumeDigits() {
    const digits = this.typed.join('');
    this.typed.length = 0;
    return digits;
  }

  /**
   * Déplacement voulu : `forward` et `side` entre -1 et 1. Les touches priment ; sinon le
   * stick gauche, dont une petite poussée fait avancer lentement.
   */
  move() {
    const forward = Number(this.isDown('KeyW')) - Number(this.isDown('KeyS'));
    const side = Number(this.isDown('KeyD')) - Number(this.isDown('KeyA'));
    if (forward !== 0 || side !== 0) return { forward, side };
    return { forward: -this.sticks.left.y, side: this.sticks.left.x };
  }

  /**
   * Rotation du regard depuis la dernière lecture (rad), souris et stick droit réunis :
   * `x` vers la droite, `y` vers le bas. `dt` : durée de l'image, pour le stick.
   */
  consumeLook(dt) {
    const { x, y } = this.sticks.right;
    const push = Math.hypot(x, y);
    const speed = push > 0 ? push ** (PAD.lookCurve - 1) * PAD.look * dt : 0;
    const look = { x: this.dx * PLAYER.mouseSensitivity + x * speed, y: this.dy * PLAYER.mouseSensitivity + y * speed };
    this.dx = 0;
    this.dy = 0;
    return look;
  }

  /** Défilement de la molette depuis la dernière lecture (px, positif vers le bas). */
  consumeWheel() {
    const wheel = this.wheel;
    this.wheel = 0;
    return wheel;
  }

  endFrame() {
    this.pressed.clear();
    this.typed.length = 0;
    this.wheel = 0; // hors vue caméra, personne ne la lit : elle ne doit pas s'accumuler
  }
}
