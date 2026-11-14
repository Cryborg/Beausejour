// Inventaire du joueur : une case par objet porté (lampe, clés, objets du scénario, objets à
// lancer), une case choisie qu'on fait défiler. Seule source de ce que le joueur a sur lui.

/** Objets du scénario : leur nom et leur icône (dessinée par hud.js). */
export const ITEMS = {
  flashlight: { id: 'flashlight', name: 'Lampe de poche', icon: 'flashlight' },
  fuse: { id: 'fuse', name: 'Fusible de l\'ascenseur', icon: 'fuse' },
  liftKey: { id: 'liftKey', name: 'Clé de manœuvre', icon: 'liftKey' },
  remote: { id: 'remote', name: 'Bip du parking', icon: 'remote' },
};

/** Clé d'une chambre, son numéro sur l'étiquette. */
export const roomKey = (number) => ({ id: `key${number}`, name: `Clé de la ${number}`, icon: 'key', tag: number });

/**
 * Objet à lancer (`kind` : clé de THROWABLES), chacun dans sa case. Son identifiant est tiré au
 * hasard : il ne doit pas croiser ceux d'un inventaire rechargé d'une sauvegarde.
 */
export const throwableItem = (kind, name) => ({
  id: `throwable-${Math.random().toString(36).slice(2, 10)}`, name, icon: kind, throwable: kind,
});

export class Inventory {
  constructor(slots) {
    this.slots = slots;
    this.items = [];
    this.selected = 0;
  }

  get full() { return this.items.length >= this.slots; }

  has(id) { return this.items.some((item) => item.id === id); }

  /** Range un objet dans la première case libre ; faux si toutes sont prises. */
  add(item) {
    if (this.full) return false;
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

  get current() { return this.items[this.selected] ?? null; }

  /**
   * Retire et renvoie la sorte de l'objet à lancer : celui de la case choisie s'il se lance,
   * sinon le premier qui se lance. Null s'il n'y en a aucun.
   */
  takeThrowable() {
    const item = this.current?.throwable ? this.current : this.items.find((i) => i.throwable);
    if (!item) return null;
    this.remove(item.id);
    return item.throwable;
  }
}
