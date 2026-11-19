// Inventaire du joueur. Seule source de ce que le joueur a sur lui, en deux parts :
// - les objets du scénario (lampe, clés, fusible...) : hors des cases, jamais choisis, ils
//   servent d'eux-mêmes quand il le faut ;
// - les objets à lancer : une case chacun, une case choisie qu'on fait défiler, et c'est son
//   objet qu'on lance.
// Un objet ne porte pas son nom : il se lit dans la langue du jeu (`itemName`), si bien qu'une
// partie sauvée dans une langue se reprend dans une autre.
import { t } from './i18n.js';

/** Objets du scénario : leur identifiant (qui donne leur nom, `item.<id>`) et leur icône (dessinée par hud.js). */
export const ITEMS = {
  flashlight: { id: 'flashlight', icon: 'flashlight' },
  fuse: { id: 'fuse', icon: 'fuse' },
  liftKey: { id: 'liftKey', icon: 'liftKey' },
  remote: { id: 'remote', icon: 'remote' },
};

/** Clé d'une chambre, son numéro sur l'étiquette. */
export const roomKey = (number) => ({ id: `key${number}`, icon: 'key', tag: number });

/**
 * Objet à lancer (`kind` : clé de THROWABLES), chacun dans sa case. Son identifiant est tiré au
 * hasard : il ne doit pas croiser ceux d'un inventaire rechargé d'une sauvegarde.
 */
export const throwableItem = (kind) => ({
  id: `throwable-${Math.random().toString(36).slice(2, 10)}`, icon: kind, throwable: kind,
});

/** Nom d'un objet, dans la langue du jeu. */
export function itemName(item) {
  if (item.throwable) return t(`throwable.${item.throwable}`);
  if (item.icon === 'key') return t('item.roomKey', { number: item.tag });
  return t(`item.${item.id}`);
}

export class Inventory {
  /** `slots` : cases des objets à lancer. */
  constructor(slots) {
    this.slots = slots;
    this.items = [];
    this.selected = 0;
  }

  /** Objets du scénario, dans l'ordre où on les a pris. */
  get quest() { return this.items.filter((item) => !item.throwable); }

  /** Objets à lancer, une case chacun, dans l'ordre des cases. */
  get throwables() { return this.items.filter((item) => item.throwable); }

  get full() { return this.throwables.length >= this.slots; }

  has(id) { return this.items.some((item) => item.id === id); }

  /** Prend un objet ; faux si c'est un objet à lancer et que toutes les cases sont prises. */
  add(item) {
    if (item.throwable && this.full) return false;
    this.items.push(item);
    return true;
  }

  /** Retire un objet porté (une clé laissée dans sa serrure, le fusible dans l'armoire). */
  remove(id) {
    const index = this.items.findIndex((item) => item.id === id);
    if (index < 0) throw new Error(`Objet absent de l'inventaire : ${id}`);
    this.items.splice(index, 1);
  }

  /** Le sac à dos : plus de cases. */
  enlarge(slots) { this.slots = Math.max(this.slots, slots); }

  /** De quoi sauvegarder l'inventaire, puis le rétablir (`restore`). */
  save() { return { slots: this.slots, items: this.items, selected: this.selected }; }

  restore({ slots, items, selected }) {
    this.slots = slots;
    this.items = items;
    this.selected = selected;
  }

  select(index) {
    if (index < this.slots) this.selected = index;
  }

  /** Fait défiler la case choisie (molette), en boucle. */
  scroll(step) { this.selected = (this.selected + step + this.slots) % this.slots; }

  /** L'objet à lancer de la case choisie, null si elle est vide. */
  get current() { return this.throwables[this.selected] ?? null; }

  /**
   * Retire et renvoie la sorte de l'objet de la case choisie (null si elle est vide). Les
   * suivants se décalent d'une case : on relance aussitôt le suivant, ou le dernier s'il n'y
   * en a plus après.
   */
  takeSelected() {
    const item = this.current;
    if (!item) return null;
    this.remove(item.id);
    this.selected = Math.max(0, Math.min(this.selected, this.throwables.length - 1));
    return item.throwable;
  }
}
