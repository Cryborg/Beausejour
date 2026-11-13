// Scénario : répliques, énigmes, objets interactifs et déclencheurs de l'hôtel.
// Le jeu (game.js) fournit la mécanique ; ce module décide de ce qui se raconte.
// Les étages sont désignés par leur nom court (`label` de levels.js), jamais par un objet gardé.
import { PHONE } from './config.js';
import { LEVELS } from './levels.js';
import { SAFE_CODE, TECH_CODE, ALARM_TIME } from './puzzle.js';
import { THROWABLES, buildKey } from './props.js';
import { applyZones } from './lighting.js';
import LINES from './lines.json' with { type: 'json' };

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const floorIndex = (label) => LEVELS.findIndex((level) => level.label === label);

/**
 * Réplique `key`, ou l'une de ses variantes `key-1`, `key-2`… tirée au hasard.
 * L'identifiant sert aussi de nom au fichier de voix enregistré.
 */
function lineOf(key) {
  const ids = key in LINES ? [key] : Object.keys(LINES).filter((id) => id.startsWith(`${key}-`));
  if (ids.length === 0) throw new Error(`Réplique inconnue : ${key}`);
  const id = pick(ids);
  return { id, ...LINES[id] };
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
  const flags = {
    flashlight: false,
    keys: [],
    fuse: false,
    liftKey: false,
    remote: false,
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
  const say = (key, options) => game.voice.say(lineOf(key), options);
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
  const floorOf = (label) => game.floors[floorIndex(label)];
  const prop = (floor, id) => floor.props.get(id);
  const readable = (floor, object, label, note, onRead) => game.addInteractable(floor, object, {
    label: () => label,
    use: () => {
      game.openNote(note.title, note.body);
      onRead?.();
    },
  });
  /** Objet qu'on ramasse : il disparaît, `take` met à jour l'avancement. */
  const pickup = (floor, object, label, take) => {
    const entry = game.addInteractable(floor, object, {
      label: () => label,
      use: () => {
        game.removeInteractable(entry);
        game.audio.pickup();
        take();
      },
    });
    return entry;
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
          return door.contains(game.player.position) ? null : `Fermer la porte${name}`;
        },
        use: () => (door.locked ? useLockedDoor(door) : game.toggleDoor(door)),
      });
    }
  }

  const lockedLabel = (door) => {
    const number = door.room?.number;
    if (number === '508') return 'Chambre 508 : barricadée';
    if (!number) return door.room?.name ? `${door.room.name} : verrouillé` : 'Porte verrouillée';
    return flags.keys.includes(number) ? `Ouvrir la chambre ${number} avec sa clé` : `Chambre ${number} : fermée à clé`;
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
    if (number && flags.keys.includes(number)) {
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
    for (const { object, kind } of floor.throwables) {
      const entry = game.addInteractable(floor, object, {
        label: () => `Prendre ${THROWABLES[kind].label}`,
        use: () => {
          if (!game.carry(kind)) return;
          game.removeInteractable(entry);
          if (!spoken.has('throwTip')) {
            spoken.add('throwTip');
            game.hud.toast('Clic droit ou G : lancer l\'objet pour faire diversion. Ça casse, et ça s\'entend.', 5);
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
      game.audio.handset('ringback', 2);
      setTimeout(() => say('outside'), 1500);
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

  /** Nina décroche : elle dicte le code du local technique chiffre par chiffre, puis ses conseils. */
  function ninaCall() {
    const again = flags.ninaCalled;
    flags.ninaCalled = true;
    const essential = { essential: true };
    say(again ? 'ninaAgain' : 'nina', essential);
    if (!again) say('ninaCode', essential);
    for (const digit of TECH_CODE) say(`digit${digit}`, essential);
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
          game.emitNoise(lift.doorPosition, 16, { floor });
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
        game.openKeypad({
          label: 'ASCENSEUR · étage (-1 à 5), puis Entrée',
          length: 2,
          minus: true,
          submit: (code) => chooseFloor(floor, code),
        });
      },
    });
  }

  function chooseFloor(from, code) {
    const index = floorIndex(code);
    if (index < 0) {
      game.audio.buzz();
      return false;
    }
    if (code === '-1' && !flags.liftKey) {
      game.audio.buzz();
      game.hud.toast('Le -1 ne répond pas : la nuit, il faut la clé de manœuvre.', 4);
      return true;
    }
    if (index === from.index) {
      game.hud.toast('Tu y es déjà.');
      return true;
    }
    game.audio.beep();
    game.ride(game.floors[index]);
    return true;
  }

  // --- Étages ------------------------------------------------------------------

  function installLobby(lobby) {
    const board = prop(lobby, 'keyBoard');
    game.addInteractable(lobby, board, {
      label: () => 'Tableau des clés',
      use: () => game.hud.toast('Presque tous les crochets sont vides.', 3),
    });
    pickup(lobby, board.userData.keys.get('307'), 'Prendre la clé 307', () => {
      flags.keys.push('307');
      game.hud.toast('Clé de la chambre 307 récupérée.');
      once('key307');
    });
    readable(lobby, prop(lobby, 'ninaNote'), 'Lire le mot', NOTES.nina, () => { flags.ninaNote = true; });
    readable(lobby, prop(lobby, 'ledger'), 'Lire le registre', NOTES.ledger, () => {
      flags.ledgerRead = true;
      once('ledger');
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
    pickup(floor, prop(floor, 'flashlight'), 'Prendre la lampe de poche', () => {
      flags.flashlight = true;
      game.player.setFlashlight(true);
      game.hud.toast('Lampe de poche récupérée. F : l\'allumer ou l\'éteindre (un léger clic).', 4.5);
    });
    pickup(floor, prop(floor, 'fuse'), 'Prendre le fusible de l\'ascenseur', () => {
      flags.fuse = true;
      game.hud.toast('Fusible de l\'ascenseur récupéré.');
      once('fuse');
    });
  }

  function installSafeFloor(floor) {
    readable(floor, prop(floor, 'safePostit'), 'Lire le post-it', { title: 'Post-it', body: LEVELS[floor.index].props.find((p) => p.id === 'safePostit').lines.join('\n') });
    const clock = prop(floor, 'alarmClock');
    if (clock) {
      game.addInteractable(floor, clock, {
        label: () => 'Regarder le radio-réveil',
        use: () => game.hud.toast(`Le radio-réveil marche sur piles. Il affiche ${ALARM_TIME}.`, 4),
      });
    }
    const safe = prop(floor, 'safe');
    const entry = game.addInteractable(floor, safe, {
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
          game.removeInteractable(entry, { keepObject: true });
          revealKey(floor, safe);
          once('safe');
          return true;
        },
      }),
    });
  }

  /** Le coffre s'ouvre sur le double de la clé de la 105. */
  function revealKey(floor, safe) {
    const key = buildKey('105');
    key.position.copy(safe.position);
    key.position.y += 0.6;
    applyZones(key);
    floor.group.add(key);
    pickup(floor, key, 'Prendre la clé 105', () => {
      flags.keys.push('105');
      game.hud.toast('Double de la clé de la chambre 105 récupéré.');
    });
    game.hud.toast('Le coffre s\'ouvre. Il y a une clé dedans.');
  }

  function installRemoteFloor(floor) {
    pickup(floor, prop(floor, 'remote'), 'Prendre le bip du parking', () => {
      flags.remote = true;
      game.hud.toast('Bip du rideau du parking récupéré.');
      once('remote');
    });
  }

  function installLiftKeyFloor(floor) {
    pickup(floor, prop(floor, 'key410'), 'Prendre la clé 410', () => {
      flags.keys.push('410');
      game.hud.toast('Clé de la chambre 410 récupérée (l\'appartement du gérant).');
    });
    pickup(floor, prop(floor, 'liftKey'), 'Prendre la clé de manœuvre de l\'ascenseur', () => {
      flags.liftKey = true;
      game.hud.toast('Clé de manœuvre récupérée : l\'ascenseur pourra descendre au -1.', 4);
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
        if (!flags.fuseInstalled) return flags.fuse ? 'Remettre le fusible de l\'ascenseur' : 'Armoire électrique de l\'ascenseur';
        return 'Relever le levier général';
      },
      use: () => {
        if (!flags.fuseInstalled) {
          if (!flags.fuse) {
            rattle('Le logement du fusible de l\'ascenseur est vide.');
            return;
          }
          flags.fuseInstalled = true;
          fuseSlot.visible = true;
          game.audio.clunk(panel.position);
          return;
        }
        lever.rotation.x = -0.9;
        led.material = led.material.clone();
        led.material.color.set(0x40ff70);
        game.restorePower();
        game.hud.toast('Le courant revient dans tout l\'hôtel. L\'ascenseur est en service.', 5);
        say('power');
      },
    });
    game.addTrigger(floor, { x: [1, 24], z: [0, 10] }, () => once('floor5'));
  }

  function installParking(parking) {
    game.addInteractable(parking, prop(parking, 'shutterBox'), {
      label: () => (flags.shutterOpen ? null : flags.remote ? 'Ouvrir le rideau avec le bip' : 'Boîtier du rideau métallique'),
      use: () => {
        if (!flags.remote) {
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
    installElevator(floor);
    FLOOR_STORIES[LEVELS[floor.index].label]?.(floor);
    for (const monster of floor.monsters) {
      monster.onStateChange = (state) => {
        if (state === 'chase' && floor === game.floor) sometimes('chase', 40);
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
    if (!phone || phone.ringing) return;
    prankIn = PHONE.prankCooldown;
    game.ringPhone(phone, { rings: 6, onAnswer: () => say('prank') });
  }

  // --- Rendez-vous avec le jeu --------------------------------------------------

  const has = (done, text) => `${done ? '✓' : '•'} ${text}`;
  let tauntIn = rand(70, 100);
  return {
    flags,

    objective() {
      if (!flags.flashlight) return 'Le téléphone t\'a réveillé. Prends la lampe de poche, sur le bureau de ta chambre.';
      if (game.floor === game.floors[floorIndex('-1')]) {
        return flags.shutterOpen
          ? 'Le rideau se lève. Passe dessous et sors !'
          : 'Ouvre le rideau métallique du parking : son boîtier est à droite de la sortie.';
      }
      if (!flags.lobbySeen && !game.powered) {
        return 'Descends au rez-de-chaussée par l\'escalier, au bout du couloir (porte SORTIE).';
      }
      if (game.powered) {
        return [
          'Le courant est revenu. Prends l\'ascenseur jusqu\'au parking (-1).',
          has(flags.liftKey, flags.liftKey ? 'Clé de manœuvre (pour le -1)' : 'Clé de manœuvre : chez le gérant, chambre 410'),
          has(flags.remote, flags.remote ? 'Bip du rideau du parking' : 'Bip du parking : chambre 105'),
        ].join('\n');
      }
      const code = flags.ninaCalled ? `code ${TECH_CODE}` : flags.ninaNote ? 'code : appelle Nina, 508' : 'code inconnu';
      return [
        'L\'escalier du parking est bouché. Il te faut l\'ascenseur :',
        has(flags.fuse, flags.fuse ? 'Fusible de l\'ascenseur' : flags.ledgerRead || flags.ninaCalled ? 'Fusible : le technicien de la 307' : 'Fusible de l\'ascenseur (registre de la réception ?)'),
        has(flags.techOpen, `Local technique du 5e (${code})`),
        has(flags.liftKey, flags.liftKey ? 'Clé de manœuvre, pour le -1' : flags.ninaCalled ? 'Clé de manœuvre : chez le gérant, 410 (sa clé : lingerie du 4e)' : 'Clé de manœuvre, pour descendre au -1'),
        has(flags.remote, flags.remote ? 'Bip du rideau du parking' : flags.ledgerRead ? 'Bip du parking : chambre 105 (double de la clé : coffre de la 208)' : 'Bip du rideau du parking'),
      ].join('\n');
    },

    /** Ce que le joueur porte, pour l'inventaire du HUD. */
    inventory() {
      const items = [];
      if (flags.flashlight) items.push('Lampe');
      if (flags.keys.length) items.push(`Clés : ${flags.keys.join(', ')}`);
      if (flags.fuse && !flags.fuseInstalled) items.push('Fusible');
      if (flags.liftKey) items.push('Clé de manœuvre');
      if (flags.remote) items.push('Bip');
      if (flags.ninaCalled && !flags.techOpen) items.push(`Code : ${TECH_CODE}`);
      return items;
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

    onDeath() { game.voice.say(lineOf('death'), { interrupt: true }); },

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
      tauntIn = rand(70, 110);
      if (game.voice.silentFor > 40) say('idle');
    },
  };
}
