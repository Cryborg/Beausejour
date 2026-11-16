// Scénario : répliques, énigmes, objets interactifs et déclencheurs de l'hôtel.
// Le jeu (game.js) fournit la mécanique ; ce module décide de ce qui se raconte.
// Les étages sont désignés par leur nom court (`label` de levels.js), jamais par un objet gardé.
import { CHATTER, HANDSET, INVENTORY, NOISE, PHONE } from './config.js';
import { ITEMS, roomKey, throwableItem } from './inventory.js';
import { LEVELS } from './levels.js';
import { SAFE_CODE, TECH_CODE, ALARM_TIME } from './puzzle.js';
import { THROWABLES, WALL_SAFE_DEPTH, buildKey } from './props.js';
import { applyZones } from './lighting.js';
import LINES from './lines.json' with { type: 'json' };

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const floorIndex = (label) => LEVELS.findIndex((level) => level.label === label);

/**
 * Variantes `key-1`, `key-2`… d'une réplique tirée au hasard. L'identifiant d'une réplique
 * sert aussi de nom à son fichier de voix enregistré.
 */
function variantsOf(key) {
  const ids = Object.keys(LINES).filter((id) => id.startsWith(`${key}-`));
  if (ids.length === 0) throw new Error(`Réplique inconnue : ${key}`);
  return ids;
}

const NOTES = {
  nina: {
    title: 'Mot laissé sur le comptoir',
    body: [
      'À qui lira ça :',
      '',
      'Je suis Nina, la gouvernante. Je me suis enfermée à la 508.',
      'Ne frappe surtout pas à ma porte : ILS entendent tout.',
      '',
      'Appelle-moi plutôt. N\'importe quel téléphone de chambre :',
      'compose 508. Je décrocherai.',
      '',
      'N.',
    ].join('\n'),
  },
  ledger: {
    title: 'Registre de la réception',
    body: [
      '105 : M. et Mme Dufresne. Véhicule au parking (bip remis).',
      '      Double de la clé confié à leur fille, ch. 208.',
      '208 : Mme Arnoux (née Dufresne). Coffre utilisé.',
      '304 : toi. Arrivée tardive, pluie.',
      '307 : M. Garnier, technicien ascenseurs. Intervention',
      '      en cours, fusible de rechange à disposition.',
      '410 : appartement de la direction (M. Sorel).',
      '508 : réservée au personnel.',
      '',
      'En marge, au crayon : « Ascenseur au -1 : clé de manœuvre',
      'obligatoire la nuit. Voir M. Sorel. »',
    ].join('\n'),
  },
};

/**
 * Branche le scénario sur les étages du jeu : objets interactifs, portes, téléphones,
 * déclencheurs. Le jeu garde les étages pour toute la partie (une mort ne les reconstruit pas).
 */
export function installStory(game) {
  // Ce que le joueur porte vit dans l'inventaire du jeu ; ici, seulement l'avancement.
  const flags = {
    paintingOpen: false,
    safeOpen: false,
    fuseInstalled: false,
    techOpen: false,
    ninaCalled: false,
    ninaNote: false,
    ledgerRead: false,
    lobbySeen: false,
    shutterOpen: false,
    escaped: false,
  };
  const spoken = new Set();
  const lastSaid = new Map();
  /** Fois où chaque variante a été dite dans la partie, et dernière variante de chaque réplique. */
  const said = new Map();
  const lastVariant = new Map();
  const timesSaid = (id) => said.get(id) ?? 0;
  /** Vrai quand toutes les variantes de `key` ont été dites CHATTER.repeats fois. */
  const exhausted = (key) => !(key in LINES) && Math.min(...variantsOf(key).map(timesSaid)) >= CHATTER.repeats;
  /**
   * La réplique `key`, ou, pour une réplique à variantes, l'une des moins dites (jamais la
   * même que la fois d'avant) ; null quand elles sont épuisées.
   */
  const draw = (key) => {
    if (key in LINES) return { id: key, ...LINES[key] };
    if (exhausted(key)) return null;
    const ids = variantsOf(key);
    const fewest = Math.min(...ids.map(timesSaid));
    const pool = ids.filter((id) => timesSaid(id) === fewest);
    const fresh = pool.filter((id) => id !== lastVariant.get(key));
    const id = pick(fresh.length > 0 ? fresh : pool);
    said.set(id, timesSaid(id) + 1);
    lastVariant.set(key, id);
    return { id, ...LINES[id] };
  };
  const say = (key, options) => {
    const line = draw(key);
    if (line) game.voice.say(line, options);
  };
  const once = (key) => {
    if (spoken.has(key)) return;
    spoken.add(key);
    say(key);
  };
  const sometimes = (key, cooldownSeconds) => {
    const now = performance.now() / 1000;
    if (now - (lastSaid.get(key) ?? -Infinity) < cooldownSeconds) return;
    lastSaid.set(key, now);
    say(key);
  };
  const prop = (floor, id) => floor.props.get(id);
  const readable = (floor, object, label, note, onRead) => game.addInteractable(floor, object, {
    label: () => label,
    use: () => {
      game.openNote(note.title, note.body);
      onRead?.();
    },
  });
  const holds = (id) => game.inventory.has(id);
  /**
   * Objets ramassables, par un nom stable (`<étage>:<libellé>`), et ceux déjà pris : une partie
   * reprise retire du décor ce que le joueur avait emporté.
   */
  const pickables = new Map();
  const taken = new Set();
  /** Ce qu'il faut rétablir à la reprise d'une partie, une fois l'avancement rechargé. */
  const onRestore = [];
  /** Retire l'objet du décor et note qu'il est pris. */
  const take = (name) => {
    game.removeInteractable(pickables.get(name));
    taken.add(name);
  };
  /**
   * Objet du scénario qu'on ramasse : il passe dans l'inventaire (`item`) et disparaît du
   * décor, puis `then` raconte la suite.
   */
  const pickup = (floor, object, label, item, then) => {
    const name = `${floor.index}:${label}`;
    pickables.set(name, game.addInteractable(floor, object, {
      label: () => label,
      use: () => {
        if (!game.carry(item)) return;
        take(name);
        then?.();
      },
    }));
  };
  const rattle = (message) => {
    game.audio.buzz();
    game.hud.toast(message, 3.5);
  };

  // --- Commun à tous les étages ------------------------------------------------

  /** Portes : on ouvre et ferme ; une chambre fermée à clé s'ouvre avec la clé de son numéro. */
  function installDoors(floor) {
    for (const door of floor.doors) {
      game.addInteractable(floor, door.object, {
        label: () => {
          if (door.locked) return lockedLabel(door);
          const name = door.room?.number ? ` ${door.room.number}` : '';
          if (!door.isOpen) return `Ouvrir la porte${name}`;
          return door.obstructs(game.player.position) ? null : `Fermer la porte${name}`;
        },
        use: () => (door.locked ? useLockedDoor(door) : game.toggleDoor(door)),
      });
    }
  }

  const lockedLabel = (door) => {
    const number = door.room?.number;
    if (number === '508') return 'Chambre 508 : barricadée';
    if (!number) return door.room?.name ? `${door.room.name} : verrouillé` : 'Porte verrouillée';
    return holds(roomKey(number).id) ? `Ouvrir la chambre ${number} avec sa clé` : `Chambre ${number} : fermée à clé`;
  };

  function useLockedDoor(door) {
    const number = door.room?.number;
    if (number === '508') {
      // On frappe : Nina chuchote, mais les coups s'entendent.
      game.audio.door(false);
      game.emitNoise(game.player.position, 6, { fromPlayer: true });
      game.hud.toast('Une voix étouffée, derrière la porte : « Ne frappe pas ! Appelle-moi au téléphone, 508 ! »', 5);
      flags.ninaNote = true;
      return;
    }
    if (number && holds(roomKey(number).id)) {
      // La clé reste dans la serrure.
      game.inventory.remove(roomKey(number).id);
      door.unlock();
      game.audio.clunk(door.position);
      game.toggleDoor(door);
      return;
    }
    if (door.room?.layout === 'technical') {
      rattle('Le local technique s\'ouvre avec un digicode, sur le boîtier à côté de la porte.');
      return;
    }
    rattle(number ? `Fermée à clé. Il faudrait la clé de la ${number}.` : 'Verrouillée.');
  }

  /** Objets à lancer : on les ramasse (dans la limite de ce qu'on peut porter). */
  function installThrowables(floor) {
    floor.throwables.forEach(({ object, kind }, i) => {
      const name = `${floor.index}:objet ${i}`;
      pickables.set(name, game.addInteractable(floor, object, {
        label: () => `Prendre ${THROWABLES[kind].label}`,
        use: () => {
          if (!game.carry(throwableItem(kind, THROWABLES[kind].name))) return;
          take(name);
          if (!spoken.has('throwTip')) {
            spoken.add('throwTip');
            game.hud.toast(`${game.input.label('throw')} : lancer l'objet pour faire diversion. Ça casse, et ça s'entend.`, 5);
          }
        },
      }));
    });
  }

  /** Prises de courant : on y branche la lampe pour la recharger, on l'en débranche. */
  function installSockets(floor) {
    for (const socket of floor.sockets) {
      const pluggedHere = () => game.charging?.socket === socket;
      game.addInteractable(floor, socket, {
        label: () => {
          if (!holds(ITEMS.flashlight.id)) return 'Prise de courant';
          if (pluggedHere()) return 'Débrancher la lampe';
          return game.player.battery < 1 ? 'Recharger la lampe' : 'Prise de courant (la lampe est chargée)';
        },
        use: () => {
          if (!holds(ITEMS.flashlight.id)) game.hud.toast('Une prise de courant. Tu n\'as rien à y brancher.', 3);
          else if (pluggedHere()) game.unplugFlashlight();
          else if (game.player.battery === 1) game.hud.toast('La batterie de la lampe est déjà pleine.', 3);
          else {
            game.plugFlashlight(socket);
            if (spoken.has('chargeTip')) return;
            spoken.add('chargeTip');
            game.hud.toast(`La lampe charge, éteinte : reste près de la prise. ${game.input.label('interact')} ou ${game.input.label('flashlight')} pour la débrancher.`, 6);
          }
        },
      });
    }
  }

  /** Téléphones : décrocher quand ça sonne, sinon composer un numéro. */
  function installPhones(floor) {
    for (const phone of floor.phones) {
      game.addInteractable(floor, phone.object, {
        label: () => (phone.ringing ? 'Décrocher le téléphone' : `Téléphone${phone.room ? ` de la ${phone.number}` : ' de la réception'} : appeler`),
        use: () => {
          if (phone.ringing) {
            game.audio.click();
            game.answerPhone(phone);
            return;
          }
          dial(phone);
        },
      });
    }
  }

  function dial(from) {
    game.audio.handset('dial', 1.2);
    game.openKeypad({
      label: 'TÉLÉPHONE · chambre (3 chiffres), 0 réception, 9 extérieur',
      length: 3,
      onKey: (digit) => game.audio.keyTone(digit),
      submit: (number) => {
        call(from, number);
        return true;
      },
    });
  }

  function call(from, number) {
    if (number === PHONE.outside) {
      // Une tonalité de retour d'appel, et le gérant décroche.
      game.audio.handset('ringback', HANDSET.connect + 0.1);
      setTimeout(() => say('outside'), (HANDSET.connect + HANDSET.ring) * 1000);
      return;
    }
    if (number === from.number) {
      game.audio.handset('busy', 2);
      game.hud.toast('Occupé : c\'est ta propre ligne.');
      return;
    }
    const target = game.phones.find(({ phone }) => phone.number === number);
    if (!target) {
      game.audio.handset('dead');
      game.hud.toast('« Le numéro que vous avez demandé n\'est pas attribué. »', 3.5);
      return;
    }
    if (number === '508') {
      game.audio.handset('ringback', 5);
      game.ringPhone(target.phone, { rings: 3, answerAfter: 2, onAnswer: ninaCall });
      return;
    }
    game.audio.handset('ringback', 6);
    game.ringPhone(target.phone);
    const where = LEVELS[target.floor.index].name.toLowerCase();
    const place = number === '0' ? 'à la réception' : `dans la chambre ${number} (${where})`;
    game.hud.toast(`Ça sonne ${place}. Personne ne décroche… mais tout ce qui rôde autour l'entend.`, 5);
  }

  /**
   * Nina décroche : elle dicte le code du local technique en deux nombres, d'une seule phrase
   * (« Le code de la porte, c'est 22, 30. » : `codeStart<paire>` amène la première paire de
   * chiffres, `code<paire>` dit la seconde), puis ses conseils.
   */
  function ninaCall() {
    const again = flags.ninaCalled;
    flags.ninaCalled = true;
    const essential = { essential: true };
    say(again ? 'ninaAgain' : 'nina', essential);
    if (!again) say('ninaCode', essential);
    const [first, second] = TECH_CODE.match(/\d\d/g);
    game.voice.say([draw(`codeStart${first}`), draw(`code${second}`)], essential);
    say(again ? 'ninaAgainEnd' : 'ninaCodeEnd', essential);
    if (!again) {
      say('ninaKey', essential);
      say('ninaFuse', essential);
      say('ninaBye', essential);
    }
    game.hud.toast(`Code du local technique (5e) : ${TECH_CODE}`, 8);
  }

  /** Ascenseur : bouton d'appel sur le palier, panneau des étages dans la cabine. */
  function installElevator(floor) {
    const lift = floor.elevator;
    game.addInteractable(floor, lift.outsidePanel, {
      label: () => (game.powered ? (lift.isOpen ? null : 'Appeler l\'ascenseur') : 'Ascenseur : hors service'),
      use: () => {
        if (!game.powered) {
          rattle('Le bouton ne s\'allume pas. Plus de courant dans l\'ascenseur.');
          once('liftDead');
          return;
        }
        game.audio.beep();
        game.hud.toast('L\'ascenseur arrive.');
        setTimeout(() => {
          if (lift.isOpen) return;
          game.audio.ding(lift.doorPosition);
          game.emitNoise(lift.doorPosition, NOISE.ding, { floor });
          lift.open();
        }, 3000);
      },
    });
    game.addInteractable(floor, lift.insidePanel, {
      label: () => (lift.contains(game.player.position) ? 'Panneau de la cabine' : null),
      use: () => {
        if (!game.powered) {
          rattle('Rien ne s\'allume. Pas de courant.');
          return;
        }
        // Le dernier étage en haut du panneau, comme dans une vraie cabine.
        const floors = game.floors.toReversed();
        game.openChoice({
          label: 'ASCENSEUR · choisis un étage',
          options: floors.map((to) => ({ text: to.level.name, ...floorButton(floor, to) })),
          choose: (i) => {
            game.audio.beep();
            game.ride(floors[i]);
          },
        });
      },
    });
  }

  /** Bouton d'étage du panneau : éteint pour l'étage où l'on est, et pour le -1 sans la clé de manœuvre. */
  function floorButton(from, to) {
    if (to === from) return { disabled: true, note: 'Tu y es.' };
    if (to.level.label === '-1' && !holds(ITEMS.liftKey.id)) return { disabled: true, note: 'La nuit, il faut la clé de manœuvre.' };
    return {};
  }

  // --- Étages ------------------------------------------------------------------

  function installLobby(lobby) {
    const board = prop(lobby, 'keyBoard');
    game.addInteractable(lobby, board, {
      label: () => 'Tableau des clés',
      use: () => game.hud.toast('Presque tous les crochets sont vides.', 3),
    });
    pickup(lobby, board.userData.keys.get('307'), 'Prendre la clé 307', roomKey('307'), () => once('key307'));
    // Le sac à dos oublié dans la bagagerie : de quoi porter plus.
    const bagName = `${lobby.index}:sac à dos`;
    pickables.set(bagName, game.addInteractable(lobby, prop(lobby, 'backpack'), {
      label: () => 'Prendre le sac à dos',
      use: () => {
        take(bagName);
        game.audio.pickup();
        game.inventory.enlarge(INVENTORY.bagSlots);
        game.hud.toast(`Un sac à dos : tu peux maintenant porter ${INVENTORY.bagSlots} objets à lancer.`, 4);
      },
    }));
    readable(lobby, prop(lobby, 'ninaNote'), 'Lire le mot', NOTES.nina, () => { flags.ninaNote = true; });
    readable(lobby, prop(lobby, 'ledger'), 'Lire le registre', NOTES.ledger, () => {
      flags.ledgerRead = true;
      once('ledger');
    });
    // La sonnette du comptoir : un tintement clair qui porte loin. Une diversion, ou une bêtise.
    const bell = prop(lobby, 'bell');
    game.addInteractable(lobby, bell, {
      label: () => 'Sonner',
      use: () => {
        // Le groupe d'un étage reste à l'origine : la position de la sonnette est sa place dans le monde.
        game.audio.ding(bell.position);
        game.emitNoise(bell.position, NOISE.ding, { fromPlayer: true });
        once('bell');
      },
    });
    game.addInteractable(lobby, prop(lobby, 'monitor'), {
      label: () => 'Consulter les caméras de l\'hôtel',
      use: () => {
        game.enterCamera();
        once('camera');
      },
    });
    const landing = lobby.grid.cellsOf('L');
    game.addTrigger(lobby, { x: [landing[0][0], landing[0][0]], z: [Math.min(...landing.map(([, z]) => z)), Math.max(...landing.map(([, z]) => z))] }, () => {
      flags.lobbySeen = true;
      game.hud.toast('L\'escalier du parking est encombré de meubles : impossible de passer.', 4.5);
      once('blocked');
    });
    game.addTrigger(lobby, { x: [13, 23], z: [1, 9] }, () => { flags.lobbySeen = true; });
  }

  function installStartFloor(floor) {
    pickup(floor, prop(floor, 'flashlight'), 'Prendre la lampe de poche', ITEMS.flashlight, () => {
      game.player.setFlashlight(true);
      const { input } = game;
      game.hud.toast(`${input.label('flashlight')} : allumer ou éteindre la lampe (un léger clic). Sa batterie s'use : elle se recharge sur les prises de courant, il y en a une dans chaque chambre. ${input.label('browse')} : parcourir ce que tu portes.`, 9);
    });
    pickup(floor, prop(floor, 'fuse'), 'Prendre le fusible de l\'ascenseur', ITEMS.fuse, () => once('fuse'));
  }

  function installSafeFloor(floor) {
    readable(floor, prop(floor, 'safePostit'), 'Lire le post-it', { title: 'Post-it', body: LEVELS[floor.index].props.find((p) => p.id === 'safePostit').lines.join('\n') });
    game.addInteractable(floor, prop(floor, 'alarmClock'), {
      label: () => 'Regarder le radio-réveil',
      use: () => game.hud.toast(`Le radio-réveil marche sur piles. Il affiche ${ALARM_TIME}.`, 4),
    });
    // Un tableau de travers, monté sur charnières, cache un coffre mural.
    const painting = prop(floor, 'safePainting');
    const openPainting = () => {
      flags.paintingOpen = true;
      game.removeInteractable(paintingEntry, { keepObject: true });
      swing(painting.userData.pivot, -1.9, 0.9);
    };
    const paintingEntry = game.addInteractable(floor, painting, {
      label: () => 'Redresser le tableau de travers',
      use: () => {
        openPainting();
        game.audio.door(true);
        game.hud.toast('Le tableau pivote sur des charnières : il cachait un coffre-fort.', 4);
      },
    });
    const safe = prop(floor, 'safe');
    const safeEntry = game.addInteractable(floor, safe, {
      label: () => 'Coffre-fort (code à 4 chiffres)',
      use: () => game.openKeypad({
        label: 'COFFRE-FORT · code à 4 chiffres',
        length: 4,
        submit: (code) => {
          if (code !== SAFE_CODE) {
            game.audio.buzz();
            return false;
          }
          game.audio.clunk(safe.position);
          openSafe();
          game.hud.toast('Le coffre s\'ouvre. Il y a une clé dedans.');
          once('safe');
          return true;
        },
      }),
    });
    const openSafe = () => {
      flags.safeOpen = true;
      game.removeInteractable(safeEntry, { keepObject: true });
      swing(safe.userData.door, -1.7, 1.2);
      revealKey(floor, safe);
    };
    onRestore.push(() => {
      if (flags.paintingOpen) openPainting();
      if (flags.safeOpen) openSafe();
    });
  }

  /** Fait pivoter une charnière jusqu'à `angle` (rad) en `seconds`, en ralentissant à la fin. */
  const swing = (hinge, angle, seconds) => game.tween(seconds, (t) => { hinge.rotation.y = angle * (1 - (1 - t) ** 3); });

  /** Le coffre s'ouvre sur le double de la clé de la 105, posé au fond. */
  function revealKey(floor, safe) {
    const key = buildKey('105');
    key.position.set(0, -0.2, WALL_SAFE_DEPTH / 2);
    applyZones(key);
    safe.add(key);
    pickup(floor, key, 'Prendre la clé 105', roomKey('105'));
    game.hud.toast('Le coffre s\'ouvre. Il y a une clé dedans.');
  }

  function installRemoteFloor(floor) {
    pickup(floor, prop(floor, 'remote'), 'Prendre le bip du parking', ITEMS.remote, () => once('remote'));
  }

  function installLiftKeyFloor(floor) {
    pickup(floor, prop(floor, 'key410'), 'Prendre la clé 410', roomKey('410'));
    pickup(floor, prop(floor, 'liftKey'), 'Prendre la clé de manœuvre de l\'ascenseur', ITEMS.liftKey, () => {
      game.hud.toast('Avec la clé de manœuvre, l\'ascenseur pourra descendre au -1.', 4);
      once('liftKey');
    });
  }

  function installTopFloor(floor) {
    const techDoor = floor.doors.find((door) => door.room?.layout === 'technical');
    game.addInteractable(floor, prop(floor, 'techKeypad'), {
      label: () => (flags.techOpen ? null : 'Digicode du local technique'),
      use: () => game.openKeypad({
        label: 'LOCAL TECHNIQUE · code à 4 chiffres',
        length: 4,
        submit: (code) => {
          if (code !== TECH_CODE) {
            game.audio.buzz();
            return false;
          }
          flags.techOpen = true;
          techDoor.unlock();
          game.audio.clunk(techDoor.position);
          game.toggleDoor(techDoor);
          return true;
        },
      }),
    });
    const panel = prop(floor, 'panel');
    const { fuseSlot, lever, led } = panel.userData;
    game.addInteractable(floor, panel, {
      label: () => {
        if (game.powered) return null;
        if (!flags.fuseInstalled) return holds(ITEMS.fuse.id) ? 'Remettre le fusible de l\'ascenseur' : 'Armoire électrique de l\'ascenseur';
        return 'Relever le levier général';
      },
      use: () => {
        if (!flags.fuseInstalled) {
          if (!holds(ITEMS.fuse.id)) {
            rattle('Le logement du fusible de l\'ascenseur est vide.');
            return;
          }
          game.inventory.remove(ITEMS.fuse.id);
          flags.fuseInstalled = true;
          fuseSlot.visible = true;
          game.audio.clunk(panel.position);
          return;
        }
        leverUp();
        game.restorePower();
        game.hud.toast('Le courant revient dans tout l\'hôtel. L\'ascenseur est en service.', 5);
        say('power');
      },
    });
    const leverUp = () => {
      lever.rotation.x = -0.9;
      led.material = led.material.clone();
      led.material.color.set(0x40ff70);
    };
    onRestore.push(() => {
      fuseSlot.visible = flags.fuseInstalled;
      if (game.powered) leverUp();
    });
    game.addTrigger(floor, { x: [1, 24], z: [0, 10] }, () => once('floor5'));
  }

  function installParking(parking) {
    game.addInteractable(parking, prop(parking, 'shutterBox'), {
      label: () => (flags.shutterOpen ? null : holds(ITEMS.remote.id) ? 'Ouvrir le rideau avec le bip' : 'Boîtier du rideau métallique'),
      use: () => {
        if (!holds(ITEMS.remote.id)) {
          rattle('Le rideau s\'ouvre avec le bip des clients, ou une clé que tu n\'as pas.');
          return;
        }
        flags.shutterOpen = true;
        game.audio.beep();
        game.openShutter(parking);
        game.hud.toast('Le rideau se lève, lentement. Très bruyamment.', 4);
        say('shutter');
      },
    });
  }

  // Les étages spéciaux, par leur nom court.
  const FLOOR_STORIES = {
    '-1': installParking,
    0: installLobby,
    1: installRemoteFloor,
    2: installSafeFloor,
    3: installStartFloor,
    4: installLiftKeyFloor,
    5: installTopFloor,
  };
  for (const floor of game.floors) {
    installDoors(floor);
    installThrowables(floor);
    installPhones(floor);
    installSockets(floor);
    installElevator(floor);
    FLOOR_STORIES[LEVELS[floor.index].label]?.(floor);
    for (const monster of floor.monsters) {
      monster.onStateChange = (state) => {
        if (state === 'chase' && floor === game.floor) sometimes('chase', CHATTER.chaseCooldown);
      };
    }
  }

  // --- Appels du gérant -----------------------------------------------------------

  const startPhone = () => game.floors[floorIndex('3')].phones.find((phone) => phone.number === '304');
  let roomTime = 0;
  let lastRoom = null;
  let prankIn = PHONE.prankCooldown;

  /** Le gérant appelle la chambre où le joueur s'attarde : ça sonne, et ça s'entend. */
  function updatePrank(dt) {
    prankIn -= dt;
    const { x, z } = game.player.position;
    const cell = [Math.floor(x / 2), Math.floor(z / 2)];
    const room = game.floor.rooms.find((r) => r.cells.some(([cx, cz]) => cx === cell[0] && cz === cell[1]));
    roomTime = room && room === lastRoom ? roomTime + dt : 0;
    lastRoom = room ?? null;
    if (!room || roomTime < PHONE.prankAfter || prankIn > 0) return;
    const phone = game.floor.phones.find((p) => p.room === room);
    // La sonnerie est la punition : elle revient même quand le gérant n'a plus rien à dire.
    if (!phone || phone.ringing) return;
    prankIn = PHONE.prankCooldown;
    game.ringPhone(phone, { rings: 6, onAnswer: () => say('prank') });
  }

  // --- Rendez-vous avec le jeu --------------------------------------------------

  /** Étape d'une liste d'objectifs, cochée (en vert) une fois faite. */
  const has = (done, text) => ({ text, done });
  const nextTaunt = () => rand(...CHATTER.idleEvery);
  let tauntIn = nextTaunt();
  return {
    flags,

    /** Lignes de l'objectif courant : un texte, ou une étape `has` (voir Hud.setObjective). */
    objective() {
      const liftKey = holds(ITEMS.liftKey.id);
      const remote = holds(ITEMS.remote.id);
      const fuse = holds(ITEMS.fuse.id) || flags.fuseInstalled;
      if (!holds(ITEMS.flashlight.id)) return ['Le téléphone t\'a réveillé. Prends la lampe de poche, sur le bureau de ta chambre.'];
      if (game.floor === game.floors[floorIndex('-1')]) {
        return [flags.shutterOpen
          ? 'Le rideau se lève. Passe dessous et sors !'
          : 'Ouvre le rideau métallique du parking : son boîtier est à gauche de la sortie.'];
      }
      if (!flags.lobbySeen && !game.powered) {
        return ['Descends au rez-de-chaussée par l\'escalier, au bout du couloir (porte SORTIE).'];
      }
      if (game.powered) {
        return [
          'Le courant est revenu. Prends l\'ascenseur jusqu\'au parking (-1).',
          has(liftKey, liftKey ? 'Clé de manœuvre (pour le -1)' : 'Clé de manœuvre : chez le gérant, chambre 410'),
          has(remote, remote ? 'Bip du rideau du parking' : 'Bip du parking : chambre 105'),
        ];
      }
      const code = flags.ninaCalled ? `code ${TECH_CODE}` : flags.ninaNote ? 'code : appelle Nina, 508' : 'code inconnu';
      return [
        'L\'escalier du parking est bouché. Il te faut l\'ascenseur :',
        has(fuse, fuse ? 'Fusible de l\'ascenseur' : flags.ledgerRead || flags.ninaCalled ? 'Fusible : le technicien de la 307' : 'Fusible de l\'ascenseur (registre de la réception ?)'),
        has(flags.techOpen, `Local technique du 5e (${code})`),
        has(liftKey, liftKey ? 'Clé de manœuvre, pour le -1' : flags.ninaCalled ? 'Clé de manœuvre : chez le gérant, 410 (sa clé : lingerie du 4e)' : 'Clé de manœuvre, pour descendre au -1'),
        has(remote, remote ? 'Bip du rideau du parking' : flags.ledgerRead ? 'Bip du parking : chambre 105 (double de la clé : coffre de la 208)' : 'Bip du rideau du parking'),
      ];
    },

    /** L'avancement, pour la sauvegarde : drapeaux, répliques déjà dites, objets emportés. */
    save: () => ({ flags: { ...flags }, spoken: [...spoken], said: Object.fromEntries(said), taken: [...taken] }),

    /** Reprend une partie : avancement, puis tableau, coffre, armoire, et objets déjà emportés. */
    restore(saved) {
      Object.assign(flags, saved.flags);
      saved.spoken.forEach((key) => spoken.add(key));
      // Les sauvegardes d'avant le compte des variantes n'en ont pas : rien n'avait été compté.
      for (const [id, times] of Object.entries(saved.said ?? {})) {
        if (!(id in LINES)) throw new Error(`réplique inconnue « ${id} » dans la sauvegarde`);
        said.set(id, times);
      }
      onRestore.forEach((restore) => restore());
      for (const name of saved.taken) {
        if (!pickables.has(name)) throw new Error(`objet inconnu « ${name} » dans la sauvegarde`);
        take(name);
      }
    },

    onStart() {
      // Le réveil : le téléphone de la 304 sonne.
      setTimeout(() => game.ringPhone(startPhone(), {
        rings: 6,
        onAnswer: () => {
          say('wake');
          say('wake2');
          say('wake3');
        },
        onGiveUp: () => say('wakeMissed'),
      }), 1800);
    },

    onFloorEnter(floor, how) {
      const label = LEVELS[floor.index].label;
      if (label === '-1' && how === 'elevator') once('parking');
      if (label === '0') flags.lobbySeen = true;
    },

    onDeath() { say('death', { interrupt: true }); },

    onFirstThrow() { once('throw'); },

    onEscape() { say('win'); },

    update(dt) {
      updatePrank(dt);
      const parking = game.floors[floorIndex('-1')];
      if (!flags.escaped && game.floor === parking && parking.grid.shutterOpen && game.player.position.z > parking.grid.cellsOf('R')[0][1] * 2 + 2.2) {
        flags.escaped = true;
        game.escape();
        return;
      }
      tauntIn -= dt;
      if (tauntIn > 0) return;
      tauntIn = nextTaunt();
      if (game.voice.silentFor > CHATTER.idleSilence) say('idle');
    },
  };
}
