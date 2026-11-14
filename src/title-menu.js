// Écran titre : les profils de joueur (save.js). On choisit le sien pour reprendre sa partie, en
// commencer une autre, le renommer ou le supprimer ; un emplacement libre accueille un nouveau
// joueur, qui se nomme avant d'entrer. À la manette, la croix passe d'un bouton à l'autre
// (Hud.moveFocus) et le nom proposé est gardé.
import { LEVELS } from './levels.js';
import { NAME_LENGTH, clearSave, defaultName, deleteProfile, readProfiles, writeProfile } from './save.js';

const START_LABEL = 'Sortir de la chambre 304';

const formatDate = (time) => new Date(time).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

/** Où en est la partie sauvegardée `data` : « 2e étage, le 14/11/2026 22:10 ». */
const progress = (data) => `${LEVELS[data.floor].name}, le ${formatDate(data.savedAt)}`;

/** Ce que le bouton d'un profil dit de sa partie (`save` de readProfiles). */
function status(save) {
  if (save === null) return 'pas de partie en cours';
  return save.error ? 'sauvegarde illisible' : progress(save.data);
}

export class TitleMenu {
  /**
   * `onBegin(slot, data)` entre dans l'hôtel avec le profil `slot` (null : sans sauvegarde
   * possible), pour reprendre la partie `data`, ou en commencer une si elle est null.
   * `usingPad()` dit si l'on joue à la manette.
   */
  constructor(container, { onBegin, usingPad }) {
    this.container = container;
    this.onBegin = onBegin;
    this.usingPad = usingPad;
    this.#showList();
  }

  /** Les emplacements : un bouton par profil, avec où il en est ; « Nouveau joueur » s'il est libre. */
  #showList() {
    let profiles;
    try {
      profiles = readProfiles();
    } catch (error) {
      this.#render({
        text: `Impossible de garder ta partie : ${error.message}.`,
        buttons: [{ label: 'Jouer sans sauvegarde', action: () => this.onBegin(null, null) }],
      });
      return;
    }
    this.#render({
      text: 'Qui joue ?',
      buttons: profiles.map((profile, i) => (profile
        ? { label: `${profile.name} · ${status(profile.save)}`, action: () => this.#showProfile(profile) }
        : { label: 'Nouveau joueur', action: () => this.#askName(i + 1), secondary: true })),
    });
  }

  #showProfile(profile) {
    const { slot, name, save } = profile;
    const others = [
      { label: 'Renommer', action: () => this.#askName(slot, profile), secondary: true },
      { label: 'Supprimer', action: () => this.#confirmDelete(profile), secondary: true },
      { label: 'Retour', action: () => this.#showList(), secondary: true },
    ];
    if (save?.data) {
      this.#render({
        heading: name,
        text: `Partie sauvegardée : ${progress(save.data)}.`,
        buttons: [
          { label: 'Continuer la partie', action: () => this.onBegin(slot, save.data) },
          { label: 'Nouvelle partie', action: () => this.#confirmNewGame(profile), secondary: true },
          ...others,
        ],
      });
      return;
    }
    this.#render({
      heading: name,
      text: save ? `Sauvegarde illisible (${save.error}) : une nouvelle partie la remplacera.` : 'Pas de partie en cours.',
      buttons: [{ label: START_LABEL, action: () => this.#newGame(slot) }, ...others],
    });
  }

  #confirmNewGame(profile) {
    this.#render({
      heading: profile.name,
      text: `Effacer ta partie (${progress(profile.save.data)}) pour en commencer une autre ?`,
      // Annuler d'abord : c'est le bouton choisi d'office, à la manette comme à la touche Entrée.
      buttons: [
        { label: 'Annuler', action: () => this.#showProfile(profile) },
        { label: 'Effacer et recommencer', action: () => this.#newGame(profile.slot), secondary: true },
      ],
    });
  }

  #newGame(slot) {
    clearSave(slot);
    this.onBegin(slot, null);
  }

  #confirmDelete(profile) {
    this.#render({
      heading: profile.name,
      text: `Supprimer ce joueur${profile.save ? ' et sa partie' : ''} ? C'est définitif.`,
      buttons: [
        { label: 'Annuler', action: () => this.#showProfile(profile) },
        { label: 'Supprimer', action: () => { deleteProfile(profile.slot); this.#showList(); }, secondary: true },
      ],
    });
  }

  /** Nom d'un nouveau joueur (`profile` absent), qui entre aussitôt dans l'hôtel, ou nouveau nom de `profile`. */
  #askName(slot, profile = null) {
    const field = document.createElement('input');
    field.type = 'text';
    field.maxLength = NAME_LENGTH;
    field.value = profile?.name ?? defaultName(slot);
    field.placeholder = defaultName(slot);
    field.setAttribute('aria-label', 'Nom du joueur');
    this.#render({
      heading: profile ? `Renommer ${profile.name}` : 'Nouveau joueur',
      text: 'Ton nom :',
      field,
      buttons: [
        {
          label: profile ? 'Valider' : START_LABEL,
          submit: true,
          action: () => {
            writeProfile(slot, field.value);
            if (profile) this.#showProfile(readProfiles()[slot - 1]);
            else this.onBegin(slot, null);
          },
        },
        { label: 'Retour', action: () => (profile ? this.#showProfile(profile) : this.#showList()), secondary: true },
      ],
    });
  }

  /**
   * Affiche une vue : un titre, une ligne de texte, un champ de saisie éventuel et des boutons.
   * Un bouton `submit` valide aussi le champ par Entrée. Une action qui échoue (stockage refusé)
   * laisse la vue en place, son erreur à l'écran.
   */
  #render({ heading = null, text, field = null, buttons }) {
    const error = element('p', 'warn');
    const run = (action) => {
      try {
        action();
      } catch (failure) {
        error.textContent = `Impossible : ${failure.message}.`;
      }
    };
    const form = document.createElement('form');
    form.className = 'profile-menu';
    if (heading) form.append(element('h2', '', heading));
    form.append(element('p', '', text));
    if (field) form.append(field);
    for (const { label, action, secondary = false, submit = false } of buttons) {
      const button = element('button', secondary ? 'secondary' : '', label);
      button.type = submit ? 'submit' : 'button';
      if (!submit) button.addEventListener('click', () => run(action));
      form.append(button);
    }
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const submit = buttons.find((b) => b.submit);
      if (submit) run(submit.action);
    });
    form.append(error);
    this.container.replaceChildren(form);
    if (field && !this.usingPad()) {
      field.focus();
      field.select();
    } else {
      form.querySelector('button').focus();
    }
  }
}

function element(tag, className, text = '') {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.textContent = text;
  return el;
}
