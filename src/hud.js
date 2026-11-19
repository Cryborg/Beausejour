// Interface en surimpression (DOM). Le texte n'est réécrit que s'il change.
import { formatNumber, t } from './i18n.js';
import { itemName } from './inventory.js';

const $ = (id) => document.getElementById(id);

/** Icônes des objets de l'inventaire (`icon` des objets d'inventory.js), en SVG 16 × 16. */
const ICONS = {
  flashlight: '<rect x="2" y="6" width="9" height="4" fill="#1e2024"/><polygon points="11,5 15,3 15,13 11,11" fill="#e0c020"/><rect x="4" y="7" width="2" height="2" fill="#7d838c"/>',
  key: '<circle cx="4" cy="8" r="2.6" fill="none" stroke="#c9a64a" stroke-width="1.6"/><rect x="6" y="7.2" width="8" height="1.6" fill="#c9a64a"/><rect x="11" y="8.8" width="1.4" height="2.4" fill="#c9a64a"/><rect x="13" y="8.8" width="1.4" height="1.8" fill="#c9a64a"/>',
  fuse: '<rect x="2" y="5" width="12" height="6" rx="1" fill="#e8e2d0"/><rect x="1" y="5" width="2.5" height="6" fill="#c9a64a"/><rect x="12.5" y="5" width="2.5" height="6" fill="#c9a64a"/><rect x="6" y="7" width="4" height="2" fill="#b01810"/>',
  liftKey: '<rect x="7" y="2" width="2" height="10" fill="#b8bec6"/><rect x="3" y="2" width="10" height="2" fill="#b8bec6"/><polygon points="6,12 10,12 8,15" fill="#b8bec6"/><rect x="10" y="5" width="4" height="3" fill="#e0c020"/>',
  remote: '<rect x="5" y="2" width="6" height="12" rx="1.5" fill="#141414"/><circle cx="8" cy="6" r="1.8" fill="#b01810"/><rect x="6.5" y="9" width="3" height="1" fill="#555"/><rect x="6.5" y="11" width="3" height="1" fill="#555"/>',
  bottle: '<rect x="6" y="1" width="4" height="2" fill="#c9a64a"/><rect x="6.5" y="3" width="3" height="3" fill="#2f5a32"/><rect x="5" y="6" width="6" height="9" rx="1" fill="#2f5a32"/><rect x="5" y="9" width="6" height="3" fill="#d8cfae"/>',
  mug: '<rect x="3" y="4" width="8" height="10" rx="1" fill="#e2dccd"/><rect x="11" y="6" width="3" height="5" rx="1" fill="none" stroke="#e2dccd" stroke-width="1.4"/><rect x="4" y="4" width="6" height="1.5" fill="#1e120a"/>',
  vase: '<path d="M6 2 h4 v2 q3 2 3 6 q0 4 -3 5 h-4 q-3 -1 -3 -5 q0 -4 3 -6 z" fill="#2c4a7a"/><rect x="3.5" y="8" width="9" height="1.2" fill="#b89a4a"/>',
};

export class Hud {
  constructor() {
    this.el = {
      hud: $('hud'),
      objective: $('objective'),
      prompt: $('prompt'),
      subtitle: $('subtitle'),
      toast: $('toast'),
      hotbar: $('hotbar'),
      hotbarQuest: $('hotbar-quest'),
      hotbarSlots: $('hotbar-slots'),
      hotbarName: $('hotbar-name'),
      noiseFill: $('noise-fill'),
      battery: $('battery'),
      batteryFill: $('battery-fill'),
      note: $('note'),
      noteTitle: $('note-title'),
      noteBody: $('note-body'),
      keypad: $('keypad'),
      keypadDisplay: $('keypad-display'),
      keypadLabel: $('keypad-label'),
      choice: $('choice'),
      choiceLabel: $('choice-label'),
      choiceOptions: $('choice-options'),
      fade: $('fade'),
      flash: $('flash'),
      wonStats: $('won-stats'),
      help: $('help'),
      cameraView: $('camera-view'),
      camLabel: $('cam-label'),
      camClock: $('cam-clock'),
      camZoom: $('cam-zoom'),
      camSwitch: $('cam-switch'),
      padInfo: $('pad-info'),
      frameRate: $('fps'),
    };
    // Une seule liste de commandes par appareil : celles de l'écran titre, recopiées dans le
    // panneau d'aide ; style.css montre celle de l'appareil en main.
    this.el.help.append(...[...document.querySelectorAll('#screen-title .controls')].map((list) => list.cloneNode(true)));
    this.screens = {
      title: $('screen-title'),
      pause: $('screen-pause'),
      dead: $('screen-dead'),
      won: $('screen-won'),
    };
    this.cache = new Map();
    this.timers = new Map();
    this.grain = $('grain');
    this.grainTimer = null;
  }

  #setText(key, text) {
    if (this.cache.get(key) === text) return;
    this.cache.set(key, text);
    this.el[key].textContent = text;
  }

  #later(key, seconds, fn) {
    clearTimeout(this.timers.get(key));
    this.timers.set(key, setTimeout(fn, seconds * 1000));
  }

  /**
   * Objectif : une ligne par entrée, un texte, ou une étape `{ text, done }` d'une liste,
   * à puce tant qu'elle reste à faire, cochée et en vert une fois faite. Redessiné seulement
   * quand il change.
   */
  setObjective(lines) {
    const signature = JSON.stringify(lines);
    if (this.cache.get('objective') === signature) return;
    this.cache.set('objective', signature);
    this.el.objective.replaceChildren(...lines.map((line) => {
      const row = document.createElement('div');
      if (typeof line === 'string') row.textContent = line;
      else {
        row.textContent = `${line.done ? '✓' : '•'} ${line.text}`;
        row.classList.toggle('done', line.done);
      }
      return row;
    }));
  }

  setPrompt(text) { this.#setText('prompt', text); }

  /**
   * Barre d'inventaire : à gauche, les objets du scénario, à part et jamais choisis ; puis une
   * case par objet à lancer, la case choisie en relief et son nom au-dessus. Redessinée
   * seulement quand l'inventaire change.
   */
  setInventory({ slots, quest, throwables, selected }) {
    const ids = (items) => items.map((item) => item.id).join(',');
    const signature = `${slots}|${selected}|${ids(quest)}|${ids(throwables)}`;
    if (this.cache.get('hotbar') === signature) return;
    this.cache.set('hotbar', signature);
    this.el.hotbarQuest.replaceChildren(...quest.map((item) => this.#slot(item, 'slot quest')));
    this.el.hotbarSlots.replaceChildren(...Array.from({ length: slots }, (_, i) => {
      const slot = this.#slot(throwables[i], i === selected ? 'slot selected' : 'slot');
      slot.dataset.key = String((i + 1) % 10);
      return slot;
    }));
    this.el.hotbarName.textContent = throwables[selected] ? itemName(throwables[selected]) : '';
  }

  /** Une case de la barre, avec l'icône de son objet (et le numéro d'une clé) s'il y en a un. */
  #slot(item, className) {
    const slot = document.createElement('div');
    slot.className = className;
    if (!item) return slot;
    if (!ICONS[item.icon]) throw new Error(`Icône d'inventaire inconnue : ${item.icon}`);
    slot.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true">${ICONS[item.icon]}</svg>`;
    if (item.tag) slot.append(Object.assign(document.createElement('span'), { className: 'tag', textContent: item.tag }));
    slot.title = itemName(item);
    return slot;
  }

  /** Affiche une réplique jusqu'à `hideSubtitle` : sa durée est celle de la voix. */
  subtitle(speaker, text) {
    const { subtitle } = this.el;
    subtitle.replaceChildren(Object.assign(document.createElement('b'), { textContent: t('hud.speaker', { name: speaker }) }), text);
    subtitle.classList.add('visible');
  }

  hideSubtitle() { this.el.subtitle.classList.remove('visible'); }

  toast(text, seconds = 2.8) {
    const { toast } = this.el;
    toast.textContent = text;
    toast.classList.add('visible');
    this.#later('toast', seconds, () => toast.classList.remove('visible'));
  }

  /** `level` de 0 à 1 : bruit fait par le joueur. */
  setNoise(level) {
    const width = `${Math.round(level * 100)}%`;
    if (this.cache.get('noise') === width) return;
    this.cache.set('noise', width);
    this.el.noiseFill.style.width = width;
    this.el.noiseFill.classList.toggle('loud', level > 0.6);
  }

  /**
   * Jauge de la lampe : `level` de 0 à 1, la charge de sa batterie, ou null tant que le joueur
   * n'a pas la lampe (jauge masquée) ; rouge quand elle faiblit (sous `low`), verte et
   * battante quand elle est en charge (`charging`).
   */
  setBattery(level, charging, low) {
    const signature = level === null ? '' : `${Math.round(level * 100)}|${charging}`;
    if (this.cache.get('battery') === signature) return;
    this.cache.set('battery', signature);
    const { battery, batteryFill } = this.el;
    battery.hidden = level === null;
    if (level === null) return;
    batteryFill.style.width = `${Math.round(level * 100)}%`;
    batteryFill.classList.toggle('charging', charging);
    batteryFill.classList.toggle('low', !charging && level < low);
  }

  /** `fear` de 0 à 1 : resserre le vignettage quand un monstre approche. */
  setFear(fear) { document.documentElement.style.setProperty('--fear', fear.toFixed(2)); }

  showNote(title, body) {
    this.el.noteTitle.textContent = title;
    this.el.noteBody.textContent = body;
    this.el.note.hidden = false;
  }

  /**
   * Clavier : son titre (`label`), la saisie (`code`) et ses `length` cases ; `pick`, le
   * chiffre proposé à la manette dans la case suivante (null au clavier) ; `error` le fait
   * clignoter. Redessiné seulement quand il change.
   */
  showKeypad({ label, code, length, pick }, error = false) {
    this.#setText('keypadLabel', label);
    const signature = `${code}|${length}|${pick}|${error}`;
    if (this.cache.get('keypad') !== signature) {
      this.cache.set('keypad', signature);
      const { keypadDisplay } = this.el;
      const proposed = pick !== null && code.length < length && !error;
      keypadDisplay.replaceChildren(code);
      if (proposed) keypadDisplay.append(Object.assign(document.createElement('span'), { className: 'pick', textContent: pick }));
      keypadDisplay.append('_'.repeat(length - code.length - Number(proposed)));
      keypadDisplay.classList.toggle('error', error);
    }
    this.el.keypad.hidden = false;
  }

  /**
   * Rangée de boutons (Game.openChoice) : `pick` en surbrillance, les boutons éteints grisés
   * avec leur `note`. Redessinée seulement quand le bouton choisi change.
   */
  showChoice({ label, options, pick }) {
    this.#setText('choiceLabel', label);
    if (this.cache.get('choice') !== pick) {
      this.cache.set('choice', pick);
      this.el.choiceOptions.replaceChildren(...options.map(({ text, note, disabled }, i) => {
        const row = Object.assign(document.createElement('li'), { textContent: text });
        row.classList.toggle('selected', i === pick);
        row.classList.toggle('disabled', Boolean(disabled));
        if (note) row.append(Object.assign(document.createElement('small'), { textContent: note }));
        return row;
      }));
    }
    this.el.choice.hidden = false;
  }

  hideOverlays() {
    this.el.note.hidden = true;
    this.el.keypad.hidden = true;
    this.el.choice.hidden = true;
    this.cache.delete('keypad');
    this.cache.delete('choice');
  }

  /** Manette en main ou non : l'écran cite ses boutons ou les touches du clavier (style.css). */
  setPadMode(on) { document.body.classList.toggle('using-pad', on); }

  /**
   * Écrit le nom de chaque bouton de manette cité dans la page (`data-pad-button`, aide
   * comprise) d'après `names` : ceux imprimés sur la manette en main (Input.padNames).
   */
  setPadNames(names) {
    for (const el of document.querySelectorAll('[data-pad-button]')) {
      const name = names[el.dataset.padButton];
      if (!name) throw new Error(`Bouton de manette sans nom : ${el.dataset.padButton}`);
      el.textContent = name;
    }
  }

  /** Ligne d'état de la manette sur l'écran titre (vide sans manette). */
  setPadStatus(text) { this.#setText('padInfo', text); }

  /** Boutons de l'écran plein cadre affiché, dans l'ordre de la page. */
  #screenButtons() {
    const screen = Object.values(this.screens).find((s) => !s.hidden);
    return screen ? [...screen.querySelectorAll('button')].filter((b) => !b.hidden && !b.disabled) : [];
  }

  /** Passe au bouton suivant (`step` 1) ou précédent (-1) de l'écran affiché, en boucle. */
  moveFocus(step) {
    const buttons = this.#screenButtons();
    if (buttons.length === 0) return;
    const current = buttons.indexOf(document.activeElement);
    const next = current < 0 ? (step > 0 ? 0 : buttons.length - 1) : (current + step + buttons.length) % buttons.length;
    buttons[next].focus();
  }

  /** Presse le bouton choisi de l'écran affiché, ou son premier bouton si aucun ne l'est. */
  pressFocused() {
    const buttons = this.#screenButtons();
    (buttons.find((b) => b === document.activeElement) ?? buttons[0])?.click();
  }

  /** Fondu au noir (`opacity` 1) ou retour à l'image (0). */
  fade(opacity, ms) {
    const { fade } = this.el;
    fade.style.transitionDuration = `${ms}ms`;
    fade.style.opacity = String(opacity);
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  flash() {
    const { flash } = this.el;
    flash.classList.remove('active');
    void flash.offsetWidth; // relance l'animation CSS
    flash.classList.add('active');
  }

  /** Vue de caméra : filtre vision nocturne, grain, touches (`canSwitch` : plusieurs caméras). */
  setCameraMode(on, canSwitch = false) {
    document.body.classList.toggle('camera-mode', on);
    this.el.cameraView.hidden = !on;
    this.el.camSwitch.hidden = !canSwitch;
    clearInterval(this.grainTimer);
    this.grainTimer = on ? this.#animateGrain() : null;
  }

  setCameraLabel(label) { this.#setText('camLabel', label); }

  /** `magnification` : grossissement par rapport au grand angle. */
  setCameraZoom(magnification) { this.#setText('camZoom', t('camera.zoom', { zoom: formatNumber(magnification, 1) })); }

  /** Horloge de surveillance : l'heure de la nuit avance avec la partie. */
  setCameraClock(elapsedSeconds) {
    const total = Math.floor(2 * 3600 + 47 * 60 + elapsedSeconds);
    const pad = (n) => String(n).padStart(2, '0');
    this.#setText('camClock', `${pad(Math.floor(total / 3600) % 24)}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`);
  }

  toggleHelp() { this.el.help.hidden = !this.el.help.hidden; }

  toggleFrameRate() { this.el.frameRate.hidden = !this.el.frameRate.hidden; }

  /**
   * Cadence affichée à la demande : `fps` images par seconde, et le rendu qui les tient, de
   * `width` × `height` pixels, soit `scale` (0 à 1) de la résolution permise : le régulateur
   * échange l'une contre l'autre.
   */
  setFrameRate(fps, width, height, scale) {
    this.#setText('frameRate', t('hud.frameRate', { fps: Math.round(fps), width, height, percent: Math.round(scale * 100) }));
  }

  showHud(visible) { this.el.hud.hidden = !visible; }

  show(name) { this.screens[name].hidden = false; }

  hide(name) { this.screens[name].hidden = true; }

  showWon(stats) {
    this.el.wonStats.textContent = stats;
    this.show('won');
  }

  #animateGrain() {
    const ctx = this.grain.getContext('2d');
    const image = ctx.createImageData(this.grain.width, this.grain.height);
    return setInterval(() => {
      for (let i = 0; i < image.data.length; i += 4) {
        const v = Math.random() * 255;
        image.data[i] = v;
        image.data[i + 1] = v;
        image.data[i + 2] = v;
        image.data[i + 3] = 255;
      }
      ctx.putImageData(image, 0, 0);
    }, 60);
  }
}
