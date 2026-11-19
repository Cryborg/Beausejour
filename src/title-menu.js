// Écran titre : les profils de joueur (save.js). On choisit le sien pour reprendre sa partie, en
// commencer une autre, le renommer ou le supprimer ; un emplacement libre accueille un nouveau
// joueur, qui se nomme avant d'entrer. Game fait passer d'un bouton à l'autre (Hud.moveFocus) ;
// à la manette, le nom proposé est gardé. Le dernier bouton de la liste choisit la langue du
// jeu, une préférence du navigateur commune à tous les profils (i18n.js).
import { LEVELS } from './levels.js';
import { NAME_LENGTH, clearSave, defaultName, deleteProfile, readProfiles, writeProfile } from './save.js';
import { LANGUAGES, chooseLanguage, formatDate, language, t } from './i18n.js';

/** Où en est la partie sauvegardée `data` : « 2e étage, le 14/11/2026 22:10 ». */
const progress = (data) => t('title.progress', { floor: t(`floor.${LEVELS[data.floor].label}`), date: formatDate(data.savedAt) });

/** Ce que le bouton d'un profil dit de sa partie (`save` de readProfiles). */
function status(save) {
  if (save === null) return t('title.noGame');
  return save.error ? t('title.unreadable') : progress(save.data);
}

export class TitleMenu {
  /**
   * `onBegin(slot, data)` entre dans l'hôtel avec le profil `slot` (null : le stockage du
   * navigateur est refusé, la partie ne sera pas sauvegardée), pour reprendre la partie `data`,
   * ou en commencer une si elle est null ; sa promesse échoue si l'entrée échoue.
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
      this.#offerUnsaved(error, false);
      return;
    }
    this.#render({
      text: t('title.whoPlays'),
      buttons: [
        ...profiles.map((profile, i) => (profile
          ? { label: `${profile.name} · ${status(profile.save)}`, action: () => this.#showProfile(profile) }
          : { label: t('title.newPlayer'), action: () => this.#askName(i + 1), secondary: true })),
        this.#languageButton(),
      ],
    });
  }

  /** Bouton de la langue, en bas de la liste des profils : il mène au choix de la langue. */
  #languageButton() {
    return { label: t('title.language', { language: LANGUAGES[language].name }), action: () => this.#chooseLanguage(), secondary: true };
  }

  /**
   * Choix de la langue : un bouton par langue, chacune à son nom dans la langue même, et Retour.
   * En choisir une autre l'enregistre et recharge la page (les textures se dessinent au chargement).
   */
  #chooseLanguage() {
    this.#render({
      text: t('title.chooseLanguage'),
      buttons: [
        ...Object.entries(LANGUAGES).map(([code, { name }]) => ({
          label: name,
          action: () => {
            if (code === language) {
              this.#showList();
              return;
            }
            chooseLanguage(code);
            window.location.reload();
          },
          secondary: code !== language,
        })),
        { label: t('title.back'), action: () => this.#showList(), secondary: true },
      ],
    });
  }

  #showProfile(profile) {
    const { slot, name, save } = profile;
    const others = [
      { label: t('title.rename'), action: () => this.#askName(slot, profile), secondary: true },
      { label: t('title.delete'), action: () => this.#confirmDelete(profile), secondary: true },
      { label: t('title.back'), action: () => this.#showList(), secondary: true },
    ];
    if (save?.data) {
      this.#render({
        heading: name,
        text: t('title.savedGame', { progress: progress(save.data) }),
        buttons: [
          { label: t('title.continue'), action: () => this.#enter(slot, save.data) },
          { label: t('title.newGame'), action: () => this.#confirmNewGame(profile), secondary: true },
          ...others,
        ],
      });
      return;
    }
    this.#render({
      heading: name,
      text: save ? t('title.unreadableSave', { reason: save.error }) : t('title.noGameYet'),
      buttons: [{ label: t('title.start'), action: () => this.#newGame(slot) }, ...others],
    });
  }

  #confirmNewGame(profile) {
    this.#render({
      heading: profile.name,
      text: t('title.confirmNewGame', { progress: progress(profile.save.data) }),
      // Annuler d'abord : c'est le bouton choisi d'office, à la manette comme à la touche Entrée.
      buttons: [
        { label: t('title.cancel'), action: () => this.#showProfile(profile) },
        { label: t('title.eraseAndRestart'), action: () => this.#newGame(profile.slot), secondary: true },
      ],
    });
  }

  /**
   * Le stockage refuse de lire ou d'écrire un profil : on peut toujours jouer, sans sauvegarde.
   * `back` : la liste des profils se relit, on peut y revenir.
   */
  #offerUnsaved(error, back) {
    console.error(error);
    const buttons = [{ label: t('title.playUnsaved'), action: () => this.#enter(null, null) }];
    if (back) buttons.push({ label: t('title.back'), action: () => this.#showList(), secondary: true });
    // La langue reste à portée : le stockage refusé, elle ne se gardera pas, mais son erreur s'affiche.
    buttons.push(this.#languageButton());
    this.#render({ text: t('title.cannotKeep', { reason: reason(error) }), buttons });
  }

  #newGame(slot) {
    clearSave(slot);
    this.#enter(slot, null);
  }

  /**
   * Entre dans l'hôtel. Le menu disparaît aussitôt : une touche qui se répète ne peut pas y
   * entrer deux fois. Si l'entrée échoue, le monde est peut-être à moitié restauré : seul un
   * rechargement de la page repart proprement.
   */
  #enter(slot, data) {
    this.container.replaceChildren();
    this.onBegin(slot, data).catch((error) => {
      console.error(error);
      this.#render({
        text: t(data ? 'title.cannotResume' : 'title.cannotEnter', { reason: reason(error) }),
        buttons: [{ label: t('title.reload'), action: () => window.location.reload() }],
      });
    });
  }

  #confirmDelete(profile) {
    this.#render({
      heading: profile.name,
      text: t(profile.save ? 'title.confirmDeleteWithGame' : 'title.confirmDelete'),
      buttons: [
        { label: t('title.cancel'), action: () => this.#showProfile(profile) },
        { label: t('title.delete'), action: () => { deleteProfile(profile.slot); this.#showList(); }, secondary: true },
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
    field.setAttribute('aria-label', t('title.nameField'));
    this.#render({
      heading: profile ? t('title.renameHeading', { name: profile.name }) : t('title.newPlayer'),
      text: t('title.yourName'),
      field,
      buttons: [
        {
          label: t(profile ? 'title.confirm' : 'title.start'),
          submit: true,
          action: () => {
            if (profile) {
              writeProfile(slot, field.value);
              this.#showProfile(readProfiles()[slot - 1]);
              return;
            }
            try {
              // Un nouveau joueur part d'un emplacement vide.
              clearSave(slot);
              writeProfile(slot, field.value);
            } catch (error) {
              this.#offerUnsaved(error, true);
              return;
            }
            this.#enter(slot, null);
          },
        },
        { label: t('title.back'), action: () => (profile ? this.#showProfile(profile) : this.#showList()), secondary: true },
      ],
    });
  }

  /**
   * Affiche une vue : un titre, une ligne de texte, un champ de saisie éventuel et des boutons.
   * Un bouton `submit` valide aussi le champ par Entrée. Une action qui échoue (stockage refusé)
   * laisse la vue en place, son erreur à l'écran ; l'entrée dans l'hôtel a la sienne (#enter).
   */
  #render({ heading = null, text, field = null, buttons }) {
    const error = element('p', 'warn');
    const run = (action) => {
      try {
        action();
      } catch (failure) {
        console.error(failure);
        error.textContent = t('title.failed', { reason: reason(failure) });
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

/** Message d'une erreur, à placer dans une phrase : sans le point final que portent ceux du navigateur. */
const reason = (error) => (error instanceof Error ? error.message : '').replace(/[.\s]+$/, '') || t('title.unknownError');

function element(tag, className, text = '') {
  const el = document.createElement(tag);
  if (className) el.className = className;
  el.textContent = text;
  return el;
}
