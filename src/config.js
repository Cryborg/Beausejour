// Réglages de jeu centralisés : toute valeur d'équilibrage vit ici.

/** Taille d'une case de la grille (m) et hauteur d'un étage, du sol au plafond (m). */
export const CELL = 2;
export const WALL_HEIGHT = 3;

/**
 * Escalier : chaque volée monte d'un demi-étage. La cage est la même à tous les étages,
 * empilée : on passe d'un étage à l'autre sans coupure (voir stairs.js).
 */
export const STAIRS = { halfRise: WALL_HEIGHT / 2, steps: 9 };

/** Rendu en basse résolution agrandi en pixels nets (look rétro low poly). */
export const RENDER_SCALE = 0.5;

/**
 * Nombre de lumières ponctuelles de chaque étage. Tous les étages en ont exactement autant
 * (les manquantes sont posées éteintes) : changer d'étage ne recompile ainsi aucun shader.
 */
export const LIGHTS_PER_FLOOR = 9;

export const PLAYER = {
  radius: 0.3,
  eyeHeight: 1.62,
  crouchEyeHeight: 0.95,
  reach: 2.4,
  mouseSensitivity: 0.0022,
};

/** Vitesse (m/s), longueur de foulée (m), rayon de bruit (m) et volume par allure. */
export const GAIT = {
  crouch: { speed: 1.4, stride: 0.75, noise: 1.6, volume: 0.12 },
  walk: { speed: 3.0, stride: 1.2, noise: 5.5, volume: 0.4 },
  run: { speed: 5.2, stride: 1.65, noise: 13, volume: 0.9 },
};

/**
 * Rayons de bruit (m) des événements sonores.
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
  prankCooldown: 120,
};

/**
 * Rayon (m) des personnages qui marchent de case en case (monstres) : leurs chemins
 * gardent au moins cette distance aux empreintes du décor.
 */
export const WALKER_RADIUS = 0.3;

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
  stride: 1.1,
};

/** Objets qu'on lance pour faire diversion : vitesse, élan vers le haut, gravité, nombre porté au plus. */
export const THROW = { speed: 10, lift: 2.2, gravity: 9.8, carry: 4 };

/** Rideau métallique du parking : durée de la montée (s), ouverture (0 à 1) qui laisse passer. */
export const SHUTTER = { seconds: 9, passable: 0.55 };

/**
 * Énigmes tirées à chaque partie (voir puzzle.js) : le code du local technique (quatre
 * chiffres, dictés par Nina au téléphone) et l'heure du réveil de la 208, qui ouvre son coffre
 * (heures entre ces bornes, minutes par pas de `alarmMinuteStep`).
 */
export const PUZZLE = { alarmHours: [5, 9], alarmMinuteStep: 5 };
