// Scénario : répliques, énigmes, objets interactifs et déclencheurs de l'hôtel.
// Le jeu (game.js) fournit la mécanique ; ce module décide de ce qui se raconte.
// Les étages sont désignés par leur nom court (`label` de levels.js), jamais par un objet gardé.
// Ce qui s'affiche passe par `t` (i18n.js), ce qui se dit par `lineOf` (répliques de lines.json).
import { CHATTER, HANDSET, INVENTORY, NOISE, PHONE } from './config.js';
import { ITEMS, roomKey, throwableItem } from './inventory.js';
import { LEVELS } from './levels.js';
import { SAFE_CODE, TECH_CODE, ALARM_TIME } from './puzzle.js';
import { WALL_SAFE_DEPTH, buildKey } from './props.js';
import { applyZones } from './lighting.js';
import { language, t } from './i18n.js';
import LINES from './lines.json' with { type: 'json' };

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const floorIndex = (label) => LEVELS.findIndex((level) => level.label === label);
const floorName = (index) => t(`floor.${LEVELS[index].label}`);

// Chaque réplique a son texte dans chaque langue du jeu : sinon, le jeu ne démarre pas.
const untranslated = Object.keys(LINES).filter((id) => !LINES[id][language]?.text);
if (untranslated.length > 0) throw new Error(`Répliques sans texte « ${language} » : ${untranslated.join(', ')}`);

/**
 * La réplique `id` dans la langue du jeu, telle que la lit Voice.say : qui parle, par où, et
 * son texte (`text` à l'écran, `say` lu s'il diffère).
 */
const lineOf = (id) => {
  const { who, via, [language]: { text, say } } = LINES[id];
  return { id, who, via, text, say };
};

/**
 * Variantes `key-1`, `key-2`… d'une réplique tirée au hasard. L'identifiant d'une réplique
 * sert aussi de nom à son fichier de voix enregistré.
 */
function variantsOf(key) {
  const ids = Object.keys(LINES).filter((id) => id.startsWith(`${key}-`));
  if (ids.length === 0) throw new Error(`Réplique inconnue : ${key}`);
  return ids;
}

/** Une note qu'on lit : son titre et son texte, `note.<nom>.title` et `note.<nom>.body`. */
const note = (name) => ({ title: t(`note.${name}.title`), body: t(`note.${name}.body`) });

/**
 * Les objets pris s'appelaient jadis par leur invite en français (« 3:Prendre la lampe de
 * poche ») : une partie sauvée alors se reprend sous leur nom d'aujourd'hui, `<étage>:<objet>`.
 */
const LEGACY_PICKUPS = {
  'Prendre la lampe de poche': 'flashlight',
  'Prendre le fusible de l\'ascenseur': 'fuse',
  'Prendre la clé 307': 'key307',
  'Prendre la clé 105': 'key105',
  'Prendre la clé 410': 'key410',
  'Prendre le bip du parking': 'remote',
  'Prendre la clé de manœuvre de l\'ascenseur': 'liftKey',
};
const currentPickupName = (name) => {
  const [floor, label] = name.split(/:(.*)/s);
  return label in LEGACY_PICKUPS ? `${floor}:${LEGACY_PICKUPS[label]}` : name;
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
    if (key in LINES) return lineOf(key);
    if (exhausted(key)) return null;
    const ids = variantsOf(key);
    const fewest = Math.min(...ids.map(timesSaid));
    const pool = ids.filter((id) => timesSaid(id) === fewest);
    const fresh = pool.filter((id) => id !== lastVariant.get(key));
    const id = pick(fresh.length > 0 ? fresh : pool);
    said.set(id, timesSaid(id) + 1);
    lastVariant.set(key, id);
    return lineOf(id);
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
   * Objets ramassables, par un nom stable dans toutes les langues (`<étage>:<objet>`), et ceux
   * déjà pris : une partie reprise retire du décor ce que le joueur avait emporté.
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
    const name = `${floor.index}:${item.id}`;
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
          const number = door.room?.number;
          if (!door.isOpen) return number ? t('door.openNumber', { number }) : t('door.open');
          if (door.obstructs(game.player.position)) return null;
          return number ? t('door.closeNumber', { number }) : t('door.close');
        },
        use: () => (door.locked ? useLockedDoor(door) : game.toggleDoor(door)),
      });
    }
  }

  const lockedLabel = (door) => {
    const number = door.room?.number;
    if (number === '508') return t('door.barricaded', { number });
    if (!number) return door.room?.name ? t('door.roomLocked', { room: t(`room.${door.room.name}`) }) : t('door.locked');
    return t(holds(roomKey(number).id) ? 'door.unlockWithKey' : 'door.keyLocked', { number });
  };

  function useLockedDoor(door) {
    const number = door.room?.number;
    if (number === '508') {
      // On frappe : Nina chuchote, mais les coups s'entendent.
      game.audio.door(false);
      game.emitNoise(game.player.position, 6, { fromPlayer: true });
      game.hud.toast(t('door.knock'), 5);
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
      rattle(t('door.technical'));
      return;
    }
    rattle(number ? t('door.needKey', { number }) : t('door.lockedShort'));
  }

  /** Objets à lancer : on les ramasse (dans la limite de ce qu'on peut porter). */
  function installThrowables(floor) {
    floor.throwables.forEach(({ object, kind }, i) => {
      const name = `${floor.index}:objet ${i}`;
      pickables.set(name, game.addInteractable(floor, object, {
        label: () => t(`take.${kind}`),
        use: () => {
          if (!game.carry(throwableItem(kind))) return;
          take(name);
          if (!spoken.has('throwTip')) {
            spoken.add('throwTip');
            game.hud.toast(t('tip.throw', { throw: game.input.label('throw') }), 5);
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
          if (!holds(ITEMS.flashlight.id)) return t('socket.label');
          if (pluggedHere()) return t('socket.unplug');
          return t(game.player.battery < 1 ? 'socket.charge' : 'socket.charged');
        },
        use: () => {
          if (!holds(ITEMS.flashlight.id)) game.hud.toast(t('socket.nothing'), 3);
          else if (pluggedHere()) game.unplugFlashlight();
          else if (game.player.battery === 1) game.hud.toast(t('socket.alreadyFull'), 3);
          else {
            game.plugFlashlight(socket);
            if (spoken.has('chargeTip')) return;
            spoken.add('chargeTip');
            game.hud.toast(t('tip.charge', { interact: game.input.label('interact'), flashlight: game.input.label('flashlight') }), 6);
          }
        },
      });
    }
  }

  /** Téléphones : décrocher quand ça sonne, sinon composer un numéro. */
  function installPhones(floor) {
    for (const phone of floor.phones) {
      game.addInteractable(floor, phone.object, {
        label: () => {
          if (phone.ringing) return t('phone.answer');
          return phone.room ? t('phone.callFromRoom', { number: phone.number }) : t('phone.callFromReception');
        },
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
      label: t('phone.keypad'),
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
      game.hud.toast(t('phone.busy'));
      return;
    }
    const target = game.phones.find(({ phone }) => phone.number === number);
    if (!target) {
      game.audio.handset('dead');
      game.hud.toast(t('phone.unassigned'), 3.5);
      return;
    }
    if (number === '508') {
      game.audio.handset('ringback', 5);
      game.ringPhone(target.phone, { rings: 3, answerAfter: 2, onAnswer: ninaCall });
      return;
    }
    game.audio.handset('ringback', 6);
    game.ringPhone(target.phone);
    game.hud.toast(number === '0'
      ? t('phone.ringingReception')
      : t('phone.ringingRoom', { number, floor: floorName(target.floor.index).toLowerCase() }), 5);
  }

  /**
   * Nina décroche : elle dicte le code du local technique en deux nombres, d'une seule phrase
   * (« Le code de la porte, c'est 22, 30. », « The door code is 22, 30. » : `codeStart<paire>`
   * amène la première paire de chiffres, `code<paire>` dit la seconde), puis ses conseils.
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
    game.hud.toast(t('tip.techCode', { code: TECH_CODE }), 8);
  }

  /** Ascenseur : bouton d'appel sur le palier, panneau des étages dans la cabine. */
  function installElevator(floor) {
    const lift = floor.elevator;
    game.addInteractable(floor, lift.outsidePanel, {
      label: () => (game.powered ? (lift.isOpen ? null : t('lift.call')) : t('lift.outOfService')),
      use: () => {
        if (!game.powered) {
          rattle(t('lift.noPower'));
          once('liftDead');
          return;
        }
        game.audio.beep();
        game.hud.toast(t('lift.coming'));
        setTimeout(() => {
          if (lift.isOpen) return;
          game.audio.ding(lift.doorPosition);
          game.emitNoise(lift.doorPosition, NOISE.ding, { floor });
          lift.open();
        }, 3000);
      },
    });
    game.addInteractable(floor, lift.insidePanel, {
      label: () => (lift.contains(game.player.position) ? t('lift.panel') : null),
      use: () => {
        if (!game.powered) {
          rattle(t('lift.dead'));
          return;
        }
        // Le dernier étage en haut du panneau, comme dans une vraie cabine.
        const floors = game.floors.toReversed();
        game.openChoice({
          label: t('lift.choose'),
          options: floors.map((to) => ({ text: floorName(to.index), ...floorButton(floor, to) })),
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
    if (to === from) return { disabled: true, note: t('lift.here') };
    if (to.level.label === '-1' && !holds(ITEMS.liftKey.id)) return { disabled: true, note: t('lift.needKey') };
    return {};
  }

  // --- Étages ------------------------------------------------------------------

  function installLobby(lobby) {
    const board = prop(lobby, 'keyBoard');
    game.addInteractable(lobby, board, {
      label: () => t('lobby.keyBoard'),
      use: () => game.hud.toast(t('lobby.hooksEmpty'), 3),
    });
    pickup(lobby, board.userData.keys.get('307'), t('take.key', { number: '307' }), roomKey('307'), () => once('key307'));
    // Le sac à dos oublié dans la bagagerie : de quoi porter plus.
    const bagName = `${lobby.index}:sac à dos`;
    pickables.set(bagName, game.addInteractable(lobby, prop(lobby, 'backpack'), {
      label: () => t('take.backpack'),
      use: () => {
        take(bagName);
        game.audio.pickup();
        game.inventory.enlarge(INVENTORY.bagSlots);
        game.hud.toast(t('backpack.taken', { slots: INVENTORY.bagSlots }), 4);
      },
    }));
    readable(lobby, prop(lobby, 'ninaNote'), t('lobby.readNote'), note('nina'), () => { flags.ninaNote = true; });
    readable(lobby, prop(lobby, 'ledger'), t('lobby.readLedger'), note('ledger'), () => {
      flags.ledgerRead = true;
      once('ledger');
    });
    // La sonnette du comptoir : un tintement clair qui porte loin. Une diversion, ou une bêtise.
    const bell = prop(lobby, 'bell');
    game.addInteractable(lobby, bell, {
      label: () => t('lobby.bell'),
      use: () => {
        // Le groupe d'un étage reste à l'origine : la position de la sonnette est sa place dans le monde.
        game.audio.ding(bell.position);
        game.emitNoise(bell.position, NOISE.ding, { fromPlayer: true });
        once('bell');
      },
    });
    game.addInteractable(lobby, prop(lobby, 'monitor'), {
      label: () => t('lobby.cameras'),
      use: () => {
        game.enterCamera();
        once('camera');
      },
    });
    const landing = lobby.grid.cellsOf('L');
    game.addTrigger(lobby, { x: [landing[0][0], landing[0][0]], z: [Math.min(...landing.map(([, z]) => z)), Math.max(...landing.map(([, z]) => z))] }, () => {
      flags.lobbySeen = true;
      game.hud.toast(t('lobby.blocked'), 4.5);
      once('blocked');
    });
    game.addTrigger(lobby, { x: [13, 23], z: [1, 9] }, () => { flags.lobbySeen = true; });
  }

  function installStartFloor(floor) {
    pickup(floor, prop(floor, 'flashlight'), t('take.flashlight'), ITEMS.flashlight, () => {
      game.player.setFlashlight(true);
      const { input } = game;
      game.hud.toast(t('tip.flashlight', { flashlight: input.label('flashlight'), browse: input.label('browse') }), 9);
    });
    pickup(floor, prop(floor, 'fuse'), t('take.fuse'), ITEMS.fuse, () => once('fuse'));
  }

  function installSafeFloor(floor) {
    // Le post-it du décor porte le même texte (world.js).
    readable(floor, prop(floor, 'safePostit'), t('safeFloor.readPostit'), note('postit'));
    game.addInteractable(floor, prop(floor, 'alarmClock'), {
      label: () => t('safeFloor.lookAlarm'),
      use: () => game.hud.toast(t('safeFloor.alarmShows', { time: ALARM_TIME }), 4),
    });
    // Un tableau de travers, monté sur charnières, cache un coffre mural.
    const painting = prop(floor, 'safePainting');
    const openPainting = () => {
      flags.paintingOpen = true;
      game.removeInteractable(paintingEntry, { keepObject: true });
      swing(painting.userData.pivot, -1.9, 0.9);
    };
    const paintingEntry = game.addInteractable(floor, painting, {
      label: () => t('safeFloor.straighten'),
      use: () => {
        openPainting();
        game.audio.door(true);
        game.hud.toast(t('safeFloor.paintingSwings'), 4);
      },
    });
    const safe = prop(floor, 'safe');
    const safeEntry = game.addInteractable(floor, safe, {
      label: () => t('safeFloor.safe'),
      use: () => game.openKeypad({
        label: t('safeFloor.safeKeypad'),
        length: 4,
        submit: (code) => {
          if (code !== SAFE_CODE) {
            game.audio.buzz();
            return false;
          }
          game.audio.clunk(safe.position);
          openSafe();
          game.hud.toast(t('safeFloor.safeOpens'));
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
    pickup(floor, key, t('take.key', { number: '105' }), roomKey('105'));
    game.hud.toast(t('safeFloor.safeOpens'));
  }

  function installRemoteFloor(floor) {
    pickup(floor, prop(floor, 'remote'), t('take.remote'), ITEMS.remote, () => once('remote'));
  }

  function installLiftKeyFloor(floor) {
    pickup(floor, prop(floor, 'key410'), t('take.key', { number: '410' }), roomKey('410'));
    pickup(floor, prop(floor, 'liftKey'), t('take.liftKey'), ITEMS.liftKey, () => {
      game.hud.toast(t('liftKey.taken'), 4);
      once('liftKey');
    });
  }

  function installTopFloor(floor) {
    const techDoor = floor.doors.find((door) => door.room?.layout === 'technical');
    game.addInteractable(floor, prop(floor, 'techKeypad'), {
      label: () => (flags.techOpen ? null : t('topFloor.keypad')),
      use: () => game.openKeypad({
        label: t('topFloor.keypadLabel'),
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
        if (!flags.fuseInstalled) return t(holds(ITEMS.fuse.id) ? 'topFloor.putFuse' : 'topFloor.panel');
        return t('topFloor.lever');
      },
      use: () => {
        if (!flags.fuseInstalled) {
          if (!holds(ITEMS.fuse.id)) {
            rattle(t('topFloor.noFuse'));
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
        game.hud.toast(t('topFloor.power'), 5);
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
      label: () => (flags.shutterOpen ? null : t(holds(ITEMS.remote.id) ? 'parking.openShutter' : 'parking.shutterBox')),
      use: () => {
        if (!holds(ITEMS.remote.id)) {
          rattle(t('parking.needRemote'));
          return;
        }
        flags.shutterOpen = true;
        game.audio.beep();
        game.openShutter(parking);
        game.hud.toast(t('parking.shutterRising'), 4);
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
      if (!holds(ITEMS.flashlight.id)) return [t('objective.wake')];
      if (game.floor === game.floors[floorIndex('-1')]) {
        return [t(flags.shutterOpen ? 'objective.shutterOpen' : 'objective.shutter')];
      }
      if (!flags.lobbySeen && !game.powered) {
        return [t('objective.goDown')];
      }
      if (game.powered) {
        return [
          t('objective.powered'),
          has(liftKey, t(liftKey ? 'objective.liftKeyHave' : 'objective.liftKeyWhere')),
          has(remote, t(remote ? 'objective.remote' : 'objective.remoteWhere')),
        ];
      }
      const code = flags.ninaCalled ? t('objective.code', { code: TECH_CODE }) : t(flags.ninaNote ? 'objective.codeCallNina' : 'objective.codeUnknown');
      return [
        t('objective.stairsBlocked'),
        has(fuse, t(fuse ? 'objective.fuse' : flags.ledgerRead || flags.ninaCalled ? 'objective.fuseTechnician' : 'objective.fuseLedger')),
        has(flags.techOpen, t('objective.techRoom', { code })),
        has(liftKey, t(liftKey ? 'objective.liftKeyFor' : flags.ninaCalled ? 'objective.liftKeyNina' : 'objective.liftKeyNeeded')),
        has(remote, t(remote || !flags.ledgerRead ? 'objective.remote' : 'objective.remoteLedger')),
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
        if (!(id in LINES)) throw new Error(t('save.unknownLine', { id }));
        said.set(id, times);
      }
      onRestore.forEach((restore) => restore());
      for (const name of saved.taken.map(currentPickupName)) {
        if (!pickables.has(name)) throw new Error(t('save.unknownObject', { name }));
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
