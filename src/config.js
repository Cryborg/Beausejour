// Réglages de jeu centralisés : toute valeur d'équilibrage vit ici.

/** Taille d'une case de la grille (m) et hauteur d'un étage, du sol au plafond (m). */
export const CELL = 2;
export const WALL_HEIGHT = 3;
/** Hauteur d'une porte (m) : au-dessus, le linteau est un mur comme un autre. */
export const DOOR_HEIGHT = 2.4;
/** Fenêtres (m) : hauteur de l'allège, sous la vitre, et de l'imposte, entre la vitre et le plafond. */
export const WINDOW = { sill: 0.9, lintel: 0.5 };

/**
 * Escalier : chaque volée monte d'un demi-étage. La cage est la même à tous les étages,
 * empilée : on passe d'un étage à l'autre sans coupure (voir stairs.js).
 */
export const STAIRS = { halfRise: WALL_HEIGHT / 2, steps: 9 };

/**
 * Plafond du rapport pixels physiques / pixels CSS du rendu : net sur un écran haute densité,
 * sans en payer le coût au-delà de 2.
 */
export const MAX_PIXEL_RATIO = 2;

/**
 * Rendu (postprocess.js, lighting.js). La scène est rendue en haute dynamique, hors écran,
 * anticrénelée sur `samples` échantillons, puis traitée :
 * - `occlusion` : ombre de contact dans les coins et sous les meubles, sur `radius` m ;
 *   `intensity` : 0 sans effet, 1 pleine. Elle se calcule à `scale` fois la largeur et la
 *   hauteur de l'image (0,5 : un quart des pixels), sur `samples` échantillons par pixel,
 *   puis se débruite sur `denoise` échantillons ;
 * - `bloom` : ce qui dépasse la clarté `threshold` (1 : le blanc de l'écran) rayonne autour
 *   de soi, de `strength`, sur une tache de taille `radius` (0 à 1). Seules les ampoules
 *   (`bulbGlow` fois leur couleur) et les reflets vifs le dépassent ;
 * - `exposure` : clarté de l'image entière, avant la compression des hautes lumières.
 * `reflections` : force des reflets d'ambiance sur ce qui brille (marbre, métal, vernis),
 * là où porte la lumière d'ambiance.
 * `lampShadows` (lighting.js) : les `count` lampes les plus proches de l'œil projettent des
 * ombres (six rendus de l'étage chacune, refaits seulement quand quelque chose bouge à leur
 * portée), sur des cartes de `size` px de côté par face ; leur ombre s'efface entre `fade[0]`
 * et `fade[1]` m de l'œil.
 * `resolution` (resolution.js) : le rendu compte au plus `pixels` pixels (1080p), sans
 * dépasser MAX_PIXEL_RATIO ni la densité de l'écran. Un régulateur tient la cadence `target`
 * (images par seconde) pendant que le monde vit, en choisissant un cran de `steps` (fraction
 * du rapport de pixels permis). Il juge par fenêtres de `window` s de jeu (images de plus de
 * `ignoreAbove` s ignorées) :
 * - `lower` : sous `below` fois la cadence visée `windows` fenêtres de suite, il descend d'un
 *   cran. Si ce cran ne rapporte pas `gain` fois plus d'images, ce n'est pas la résolution qui
 *   limite (écran à 50 Hz, navigateur bridé à 30 images par seconde, processeur) : il remonte,
 *   et tient la cadence atteinte pour le plafond de la machine jusqu'à la tentative suivante ;
 * - `raise` : à `above` fois la cadence visée `windows` fenêtres de suite, il remonte d'un cran,
 *   si le temps que la carte graphique passe sur une image (quand le navigateur le mesure),
 *   rapporté aux pixels du cran du dessus, tient dans `headroom` fois le temps d'une image ;
 * - `retryAfter` : secondes de jeu avant de retenter un mouvement qui a échoué (un cran trop
 *   lourd, une descente qui n'a rien rapporté) ; le délai double à chaque nouvel échec, et
 *   repart de `retryAfter` pour un cran qui, retenté, a tenu la cadence.
 */
export const RENDER = {
  samples: 4,
  exposure: 1,
  reflections: 0.25,
  occlusion: { radius: 0.5, intensity: 0.85, scale: 0.5, samples: 8, denoise: 8 },
  bloom: { threshold: 1, strength: 0.3, radius: 0.55 },
  bulbGlow: 2.5,
  lampShadows: { count: 2, size: 512, fade: [6, 9.5] },
  resolution: {
    pixels: 2.2e6,
    steps: [1, 0.85, 0.7, 0.6, 0.5],
    target: 60,
    window: 1,
    lower: { below: 0.95, windows: 2, gain: 1.04 },
    raise: { above: 0.985, windows: 4, headroom: 0.8 },
    retryAfter: 60,
    // Assez haut pour qu'une machine sous 10 images par seconde soit mesurée, et baisse.
    ignoreAbove: 0.25,
  },
};

/**
 * Son (audio.js). `latency` : tampon de sortie demandé au navigateur, en secondes. Le fil
 * audio de Chrome n'a pas de priorité temps réel sous Linux : avec le tampon par défaut
 * (10 ms), il rate ses échéances dès que la machine est occupée, et le son saute. Un tampon
 * plus long les lui laisse ; au-delà de 60 ms, un pas s'entendrait en retard sur l'image.
 */
export const AUDIO = { latency: 0.05 };

/**
 * Nombre de lumières ponctuelles de la scène, que se partagent les lampes de l'étage affiché
 * (plafonniers, cabine d'ascenseur) : un étage en a au plus autant. Ce nombre ne change
 * jamais : changer d'étage ne recompile ainsi aucun shader.
 */
export const LIGHTS_PER_FLOOR = 9;

/**
 * Effets d'ambiance, tous visuels (aucune nappe sonore) :
 * - `dust` (atmosphere.js) : poussière en suspension autour de l'œil, `count` grains dans un cube
 *   de `range` m de côté qui le suit ; elle ne se voit que dans le faisceau de la torche
 *   (jusqu'à `beamRange` m) et près d'un plafonnier allumé de la même pièce (`lampRadius` m).
 *   `size` : diamètre d'un grain, en pixels à 1 m (image de 720 px de haut) ; `opacity` : éclat
 *   d'un grain en pleine lumière ; `nearFade` : il s'efface en approchant de l'œil, de la
 *   seconde distance (m) à la première, sinon il paraît énorme ; `drift` : chute lente, en m/s.
 * - `halo` (lights.js) : halo autour des ampoules allumées, opacité sous courant ou sur le
 *   secours électrique ; `size` : diamètre en mètres.
 * - `monsterFlicker` (game.js) : un monstre à moins de `distance` m (à plat) d'une lampe la
 *   fait grésiller, même sous courant ; elle se calme ensuite `cooldown` s.
 * - `breath` (player.js) : à l'arrêt, l'œil monte et descend de `height` m toutes les `period` s ;
 *   la peur rend le souffle jusqu'à `fearFactor` fois plus ample et plus rapide.
 */
export const ATMOSPHERE = {
  dust: { count: 2600, range: 9, size: 6, opacity: 0.35, nearFade: [0.7, 1.6], drift: 0.02, beamRange: 9, lampRadius: 4.5 },
  halo: { size: 0.9, opacity: 0.55, emergencyOpacity: 0.35 },
  monsterFlicker: { distance: 4, cooldown: 2.5 },
  breath: { height: 0.012, period: 4.2, fearFactor: 2.2 },
};

/**
 * Bruits lointains de l'hôtel (audio.js) : plancher, gonds, pas à l'étage du dessus,
 * tuyauterie, porte qui claque... Ponctuels, pour le joueur seul (les monstres ne les entendent
 * pas) et jamais pendant une réplique. Un toutes les `interval` s (bornes du tirage) ;
 * `volume` les règle tous.
 */
export const DISTANT_SOUNDS = { interval: [9, 22], volume: 1 };

export const PLAYER = {
  radius: 0.3,
  eyeHeight: 1.7,
  crouchEyeHeight: 0.95,
  reach: 2.4,
  mouseSensitivity: 0.0022,
};

/**
 * Lampe torche (player.js). `intensity` : force du faisceau à pleine charge. Allumée, sa
 * batterie se vide en `autonomy` s. Sous `low` (part de la charge), le faisceau faiblit, jusqu'à
 * `dim` fois sa force à plat, et vacille ; à plat, la lampe s'éteint. Branchée sur une prise de
 * courant, elle est éteinte et se recharge de 0 à 100 % en `charge` s, tant que le joueur reste
 * à moins de `cord` m de la prise (à plat).
 */
export const FLASHLIGHT = { intensity: 18, autonomy: 180, low: 0.2, dim: 0.35, charge: 20, cord: 2.2 };

/**
 * Manette (input.js), disposition standard de la Gamepad API. `deadzone` : part de la course
 * d'un stick ignorée au repos (l'usure le fait dériver). `look` : vitesse de rotation de la vue
 * stick à fond (rad/s) ; `lookCurve` : exposant qui adoucit les petites poussées, pour viser
 * finement. `trigger` : enfoncement d'une gâchette compté comme un appui. `rumble` : vibration
 * quand un monstre attrape le joueur (durée en ms, force des deux moteurs de 0 à 1).
 */
export const PAD = {
  deadzone: 0.18,
  look: 2.6,
  lookCurve: 1.8,
  trigger: 0.4,
  rumble: { duration: 700, strong: 1, weak: 0.6 },
};

/**
 * Vitesse (m/s) et longueur de foulée (m) par allure, rayon de bruit (m) et volume d'une
 * foulée à cette vitesse : plus lente (stick à peine poussé), elle en fait moins, en proportion.
 */
export const GAIT = {
  crouch: { speed: 1.4, stride: 0.75, noise: 1.6, volume: 0.12 },
  walk: { speed: 3.0, stride: 1.2, noise: 5.5, volume: 0.4 },
  run: { speed: 5.2, stride: 1.65, noise: 13, volume: 0.9 },
};

/**
 * Rayons de bruit (m) des événements sonores.
 * `flashlight` : le clic de la lampe qu'on allume, qu'on éteint, qu'on branche ou débranche.
 * `door` : le joueur ouvre ou ferme une porte (un monstre, lui, la défonce sans prévenir).
 * `ding` : l'ascenseur arrive. `power` : le courant revient, tout l'étage l'entend.
 * `shutter` : le rideau métallique du parking qui se lève.
 */
export const NOISE = {
  flashlight: 2.5,
  throwable: 14,
  door: 4,
  ding: 16,
  power: 60,
  shutter: 200,
};

/**
 * Téléphones des chambres. Une sonnerie s'entend à `radius` mètres à la ronde, à travers
 * les murs : c'est voulu (seule exception à WALL_DAMPING), un téléphone qui sonne attire
 * tout ce qui rôde autour. `rings` sonneries au plus, une toutes les `interval` secondes.
 */
export const PHONE = {
  radius: 20,
  rings: 7,
  interval: 2.6,
  /** Ligne extérieure : on tombe toujours sur le gérant. */
  outside: '9',
  /** Le gérant appelle la chambre où l'on traîne : après tant de secondes, puis au plus tous les… */
  prankAfter: 35,
  prankCooldown: 60,
};

/**
 * Combiné (`AudioEngine.handset`) : silence avant le premier retour d'appel, le temps que la
 * ligne s'établisse (s) ; chaque retour d'appel, `ring` s de tonalité toutes les `period` s ;
 * saturation de l'écouteur (courbe de distorsion) ; volume.
 */
export const HANDSET = { connect: 0.6, ring: 1.5, period: 5, saturation: 2, level: 0.17 };

/**
 * Répliques tirées au hasard parmi des variantes (`chase-1`, `idle-2`…) : chacune revient au
 * plus `repeats` fois par partie, après les autres et jamais deux fois de suite. Le gérant
 * commente une poursuite au plus toutes les `chaseCooldown` s, et fait une annonce toutes les
 * `idleEvery` s (bornes du tirage) si personne n'a parlé depuis `idleSilence` s.
 */
export const CHATTER = {
  repeats: 2,
  chaseCooldown: 150,
  idleEvery: [150, 240],
  idleSilence: 60,
};

/**
 * Rayon (m) des personnages qui marchent de case en case (monstres) : leurs chemins
 * gardent au moins cette distance aux empreintes du décor.
 */
export const WALKER_RADIUS = 0.3;

/**
 * Deux monstres qui se croisent serrent chacun leur droite : à `lookahead` m l'un de l'autre,
 * ils s'écartent de l'axe de leur chemin jusqu'à `offset` m, à `shift` m/s. Dans un couloir
 * d'une case (2 m), offset + WALKER_RADIUS doit rester sous la demi-largeur.
 */
export const PASSING = { lookahead: 2.5, offset: 0.5, shift: 1.6 };

/**
 * Chaque mur (ou porte fermée) traversé divise un bruit par 3 sans jamais l'arrêter :
 * sa portée pour les monstres, son volume pour le joueur.
 */
export const WALL_DAMPING = 1 / 3;

export const MONSTER = {
  patrolSpeed: 1.3,
  investigateSpeed: 2.4,
  chaseSpeed: 4.2,
  /** Un bruit entendu plus près que ça déclenche la poursuite plutôt qu'une simple enquête. */
  chaseTriggerDistance: 7,
  listenTime: 3,
  catchDistance: 0.85,
  /**
   * Deux bruits se disputent un monstre : il suit le plus fort pour lui (sa portée divisée par
   * la distance, murs compris). Le souvenir de celui qu'il suit reste entier `noiseFade` s,
   * puis s'efface : plus long que l'intervalle des sonneries (PHONE.interval), un téléphone qui
   * sonne le garde, contre tout bruit moins fort pour lui.
   */
  noiseFade: 4,
  /**
   * Bloqué (par un autre monstre, contre un meuble) : avancé de moins de `distance` m en
   * `after` s (± `spread`, pour que l'un cède avant l'autre), il fait demi-tour.
   */
  stuck: { after: 1.4, spread: 0.5, distance: 0.4 },
};

/**
 * Monstres au repos (levels.js) : le dormeur (`asleep`), couché dans le lit voisin de sa case,
 * et le client assis (`seated`) sur le siège voisin de la sienne. Au repos, il n'entend qu'à
 * `hearing` fois sa portée. Un bruit le tire de là : il remue `stir` s, se lève en `rise` s,
 * puis va voir le bruit et vit comme les autres. Sans rien entendre pendant `calm` s, il
 * regagne sa place et s'y réinstalle (aussi en `rise` s).
 * Le dormeur : il faut marcher tout près (à moins de 2 m environ) ou courir dans sa chambre
 * pour le réveiller, accroupi on passe. Le client assis ne dort pas : il entend comme les
 * autres, mais le temps qu'il se lève laisse un instant pour filer.
 */
export const RESTING = {
  asleep: { hearing: 0.4, stir: 2, rise: 3.5, calm: 20 },
  seated: { hearing: 1, stir: 0.7, rise: 1.4, calm: 30 },
};

/**
 * Démarches des monstres (`gait` de leur déclaration dans levels.js, `walk` sans précision).
 * `pose` : son animation (characters.js), où `limp` (0 à 1) raidit la jambe droite, à défaut
 * de celle de sa silhouette. `speed` et `chaseSpeed` multiplient les vitesses de MONSTER,
 * la seconde en chasse. `stride` : distance (m) entre deux appuis, chacun fait un bruit tiré
 * à tour de rôle dans `steps` (`monsterStep` d'audio.js). `jolt` : il avance par à-coups,
 * figé `freeze` s, puis bondit `lurch` s à `speed` fois son allure (durées tirées entre les
 * deux bornes). `windup` : quand il se lance en chasse, il hurle et reste sur place tant de
 * secondes avant de bondir, le temps pour le joueur de réagir.
 */
export const MONSTER_GAITS = {
  walk: { pose: 'walk', speed: 1, chaseSpeed: 1, stride: 0.85, steps: ['step'] },
  // Boiteux : il traîne une jambe raide, lent même en chasse ; on l'entend venir.
  limp: { pose: 'walk', limp: 1, speed: 0.75, chaseSpeed: 0.8, stride: 0.75, steps: ['step', 'drag'] },
  // Rampant : il se hisse sur ses longs bras, jambes mortes. À peine audible, il se cabre
  // avant de bondir, puis va plus vite qu'on ne marche, moins vite qu'on ne court.
  crawl: { pose: 'crawl', speed: 0.7, chaseSpeed: 0.8, stride: 0.55, steps: ['slap'], windup: 0.7 },
  // Saccadé : il se fige net, puis bondit, comme un film qui saute.
  jerky: {
    pose: 'walk', speed: 1, chaseSpeed: 1, stride: 0.85, steps: ['step'],
    jolt: { freeze: [0.2, 0.55], lurch: [0.35, 0.8], speed: 1.7 },
  },
};

/**
 * Objets qu'on lance pour faire diversion : vitesse, élan vers le haut, gravité. `scatter` : posé
 * au sol sans `offset`, un objet tombe au hasard à ± scatter m du centre de sa case.
 */
export const THROW = { speed: 10, lift: 2.2, gravity: 9.8, scatter: 0.35 };

/** Cases de l'inventaire : au départ, puis avec le sac à dos de la bagagerie. */
export const INVENTORY = { slots: 6, bagSlots: 10 };

/** Rideau métallique du parking : durée de la montée (s), ouverture (0 à 1) qui laisse passer. */
export const SHUTTER = { seconds: 9, passable: 0.55 };

/**
 * Énigmes tirées à chaque partie (voir puzzle.js) : le code du local technique (quatre
 * chiffres, dictés par Nina au téléphone) et l'heure du réveil de la 208, qui ouvre son coffre
 * (heures entre ces bornes, minutes par pas de `alarmMinuteStep`).
 */
export const PUZZLE = { alarmHours: [5, 9], alarmMinuteStep: 5 };
