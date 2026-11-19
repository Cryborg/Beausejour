// Données de l'hôtel : un étage par entrée de LEVELS, du parking (-1) au 5e. Une case = CELL m.
// Seule source du niveau : collisions, chemins, son, lumière et rendu en découlent tous.
//
// Légende des cartes :
//   #  mur            W  fenêtre sur la rue (bloque le passage et le son)
//   D  porte ouverte   F  porte fermée   X  porte verrouillée (clé ou scénario)
//      Le joueur ouvre et ferme les portes ; un monstre qui accourt vers un bruit défonce une
//      porte fermée sur son chemin (en ronde, il la contourne), jamais une porte verrouillée.
//      Fermée, une porte compte comme un mur.
//   E  cabine d'ascenseur (porte côté nord), la même colonne à tous les étages
//   L  palier de l'escalier      A  volée qui monte (d'un demi-étage, vers le palier intermédiaire)
//   B  volée qui descend         M  palier intermédiaire, à un demi-étage sous le sol
//      La cage d'escalier occupe les mêmes cases à tous les étages : on y monte sans coupure
//      (voir stairs.js). La volée descendante du parking est murée (#) ; la volée montante du
//      dernier étage reste (on redescend par elle) mais une grille ferme son accès au toit.
//   R  rideau métallique du parking (fermé jusqu'à ce qu'on l'ouvre)
//   S  départ du joueur        .  sol
//
// Chambres (`rooms`) : numéro, case de leur porte et aménagement (`layout`, dans ROOM_LAYOUTS).
// La pièce est celle qui, de l'autre côté de la porte, ne mène pas à l'ascenseur. Une chambre
// du côté nord a sa porte dans sa colonne ouest, une chambre du côté sud dans sa colonne est :
// l'aménagement se décrit ainsi une seule fois, vu depuis la porte (repère u, v ci-dessous).
// Une chambre a un téléphone, joignable à son numéro, sauf aménagement sans (`phone: false`).
// `alarmClock` : son radio-réveil, sur piles, affiche l'heure de l'énigme du coffre (les
// autres clignotent à 00:00 depuis la coupure).
//
// Monstres : sans autre indication, ils errent au hasard. `route` les fait aller et venir
// entre des cases ; `guard` les fige à leur case de départ, tournés vers la direction donnée
// (N, S, E, W), jusqu'à ce qu'un bruit les en détourne. `gait` : leur démarche, `walk` par
// défaut (boiteux `limp`, rampant `crawl`, saccadé `jerky` ; voir MONSTER_GAITS de config.js).
// `asleep` : il dort, couché dans le lit qui borde sa case ; il s'en lève de ce côté-là. Un
// bruit tout près le réveille ; il se lève, va voir, et se recouche après un moment de calme
// (RESTING de config.js). `seated` : un client assis sur le siège qui borde sa case (`seat` de
// FURNITURE), accoudé au comptoir si c'est un tabouret ; un bruit le fait se lever et aller
// voir, puis il revient s'asseoir.
//
// `darkRooms` : rectangles de cases (bornes comprises) où la lumière d'ambiance ne porte pas :
// seule la lampe torche, ou une lampe allumée dans la pièce, y éclaire (voir lighting.js).
//
// Accessoires (`props`) posés dans leur case, décalés de `offset` [dx, dz] en mètres, ou
// plaqués sur une face d'une case mur (`face` N, S, E, W : « S » regarde vers +z, et `y`).
// Modèles 3D : type 'model' (fichier `assets/modeles/<model>.glb`) ou une entrée de FURNITURE
// (`f`), qui donne le modèle et son échelle. `angle` (degrés) les fait pivoter, `tint`
// (couleur multipliée) les assombrit. Posés, ils bloquent le passage par leur empreinte au sol,
// sauf `solid: false` (tapis, rideaux, lustre), sans jamais arrêter le son ni la vue.
//
// Prises de courant (`socket`, `roomSocket` dans un gabarit de chambre) : on y recharge la lampe
// torche. Il y en a une dans chaque chambre et chaque local, et d'autres sur les murs du hall,
// du restaurant et du parking, dont certaines sur la ronde d'un monstre ou près d'un client
// assis. Jamais dans un couloir : Franck ne trouve pas ça logique.
//
// Aucun texte affiché n'est écrit ici, seulement des clés de src/i18n/<langue>.json : le nom
// d'un étage vient de son `label` (`floor.<label>`), le nom d'une pièce sans numéro de son
// `name` (`room.<name>`), un panneau de son `sign` (`sign.<sign>`), le lieu filmé par une
// caméra de son `place` (`camera.place.<place>`). Le nom d'un monstre (`name`) ne sert qu'aux
// messages des outils et des tests.

/**
 * Mobilier tiré des modèles 3D : fichier, échelle qui le ramène à sa taille réelle, et
 * `turn` (degrés) qui tourne sa face avant vers +z (vers la porte, dans une chambre).
 * `solid: false` : il ne bloque rien (posé à plat, ou suspendu). `bed` : un lit, où un dormeur
 * peut se coucher (sa face avant est le pied du lit). `seat` : un siège, où un client peut
 * s'asseoir, tourné vers sa face avant ; il s'en lève par devant (`front`) ou en descend sur
 * le côté, vers le +x du meuble (`side` : un tabouret devant son comptoir, où le client
 * s'accoude ; le bord du comptoir à 60 cm au plus du milieu du tabouret, 45 cm pour que les
 * genoux passent, et le haut de sa boîte est son plateau, côté client).
 */
export const FURNITURE = {
  // Les modèles de 3dassets.dev sont à leur taille réelle, la face avant vers +z : échelle
  // proche de 1, `turn` nul. Dessus des meubles où l'on pose des objets : table de chevet
  // 0,55 m, bureau 0,75 m, commode 0,80 m, table ronde 0,72 m, comptoir 1,05 m.
  bed: { model: 'bed-double', scale: 1, turn: 0, bed: true },
  bedKing: { model: 'bed-upholstered', scale: 1, turn: 0, bed: true },
  bedSingle: { model: 'bed-single', scale: 1, turn: 0, bed: true },
  nightstand: { model: 'bedside-cabinet', scale: 1, turn: 0 },
  wardrobe: { model: 'wardrobe', scale: 1, turn: 0 },
  dresser: { model: 'dresser', scale: 1, turn: 0 },
  desk: { model: 'writing-desk', scale: 1, turn: 0 },
  chair: { model: 'dining-chair', scale: 1, turn: 0 },
  wingChair: { model: 'armchair', scale: 1.15, turn: 0, seat: 'front' },
  armchair: { model: 'armchair-lounge', scale: 1, turn: 0, seat: 'front' },
  lamp: { model: 'floor-lamp', scale: 1.1, turn: 0 },
  tv: { model: 'crt-tv', scale: 0.9, turn: 0, solid: false },
  rug: { model: 'rug-wool', scale: 1, turn: 90, solid: false },
  rugRound: { model: 'rug-round', scale: 1.25, turn: 0, solid: false },
  plant: { model: 'plant', scale: 1.6, turn: 0 },
  plantTall: { model: 'plant-tall', scale: 1, turn: 0 },
  suitcase: { model: 'suitcase', scale: 0.85, turn: 0 },
  duffel: { model: 'duffel-bag', scale: 0.85, turn: 0 },
  backpack: { model: 'backpack', scale: 1.1, turn: 0 },
  curtains: { model: 'curtains-rail', scale: 1.2, turn: 0, solid: false },
  sofa: { model: 'sofa-lobby', scale: 1, turn: 0, seat: 'front' },
  sofaBlue: { model: 'sofa-three-seat', scale: 0.85, turn: 0, seat: 'front' },
  /** Module de comptoir de 1,2 m : on en aligne deux. Son plateau couvre le côté client (+z). */
  counter: { model: 'bar-counter', scale: 1, turn: 0 },
  chandelier: { model: 'chandelier', scale: 1.4, turn: 0, solid: false },
  clockTall: { model: 'grandfather-clock', scale: 1.5, turn: 0 },
  tableRound: { model: 'table-round', scale: 1, turn: 0 },
  barStool: { model: 'bar-stool', scale: 1, turn: 0, seat: 'side' },
  tableLong: { model: 'table-dining', scale: 1, turn: 90 },
  fridge: { model: 'fridge', scale: 1.1, turn: 0 },
  washer: { model: 'washer', scale: 1.1, turn: 0 },
  linen: { model: 'laundry-bags', scale: 1, turn: 0 },
  linenShelves: { model: 'linen-shelving', scale: 1, turn: 0 },
  housekeepingTrolley: { model: 'housekeeping-trolley', scale: 0.8, turn: 0 },
  bellTrolley: { model: 'bell-trolley', scale: 1.2, turn: 0 },
  toolbox: { model: 'toolbox', scale: 0.8, turn: 0, solid: false },
  wireSpool: { model: 'cable-reel', scale: 1.4, turn: 0 },
  ladder: { model: 'step-ladder', scale: 1, turn: 0 },
  worklight: { model: 'portable-lamp', scale: 1, turn: 0 },
  cone: { model: 'cone', scale: 1, turn: 0 },
  debris: { model: 'debris', scale: 0.7, turn: 0, solid: false },
  carSedan: { model: 'car-saloon', scale: 0.92, turn: 0 },
  carBlue: { model: 'car-hatchback', scale: 1, turn: 0 },
  carSuv: { model: 'car-crossover', scale: 0.95, turn: 0 },
  carHatch: { model: 'car-city', scale: 1.1, turn: 0 },
  carWreck: { model: 'car-wreck', scale: 0.8, turn: 0 },
  trashBin: { model: 'waste-bin', scale: 1.8, turn: 0 },
  candle: { model: 'candle', scale: 1, turn: 0, solid: false },
};

/** Hauteur (m) des prises de courant : au-dessus de la cimaise, à portée de main. */
const SOCKET_HEIGHT = 1.15;

/**
 * Prise de courant d'une pièce, dans son repère (ROOM_LAYOUTS) : à 2 cm du mur qui la porte,
 * tournée de `angle` vers l'intérieur.
 */
const roomSocket = (u, v, angle) => ({ type: 'socket', u, v, y: SOCKET_HEIGHT, angle });

/** Prise de courant d'un étage, sur la face `face` (N, S, E, W) d'une case mur. */
const socket = (cell, face, along = 0) => ({ type: 'socket', cell, face, y: SOCKET_HEIGHT, along });

/**
 * Aménagements des chambres, dans le repère de la pièce vu depuis sa porte : `u` (m) court
 * le long du mur du couloir depuis le mur latéral côté porte, `v` (m) part du mur extérieur
 * (fenêtre) vers la porte. Un angle 0 tourne la face avant vers la porte (+v), 90 vers +u.
 * Entrées : meubles (`f`), objets faits maison (`type` : phone, clock, painting, stain…),
 * posés à la hauteur `y` (sur un meuble) ou au sol. `size` [le long de u, le long de v] en
 * cases (contrôlé par le vérificateur). `phone: false` : pas de téléphone ; `service` : local
 * du personnel (carrelage, porte de service).
 */
export const ROOM_LAYOUTS = {
  double: {
    size: [2, 3],
    items: [
      roomSocket(0.02, 2.2, 90),
      { f: 'bed', u: 3.0, v: 1.22 },
      { f: 'nightstand', u: 1.6, v: 0.33 },
      { type: 'phone', u: 1.49, v: 0.3, y: 0.55 },
      { type: 'clock', u: 1.72, v: 0.28, y: 0.55 },
      { f: 'lamp', u: 0.38, v: 0.4 },
      { f: 'curtains', u: 1.0, v: 0.14, y: 0.25 },
      { f: 'wardrobe', u: 0.34, v: 4.5, angle: 90 },
      { f: 'desk', u: 3.62, v: 4.1, angle: -90 },
      { f: 'chair', u: 3.0, v: 4.1, angle: 90 },
      { f: 'tv', u: 3.72, v: 3.75, y: 0.75, angle: -90 },
      { f: 'rug', u: 2.0, v: 3.1, y: 0.025 },
      { f: 'suitcase', u: 0.32, v: 2.9, angle: 90 },
      { type: 'painting', u: 3.97, v: 1.3, y: 1.65, angle: -90 },
      { type: 'mirrorFrame', u: 0.03, v: 3.6, y: 1.5, angle: 90 },
    ],
  },
  twin: {
    size: [2, 3],
    items: [
      { f: 'bedSingle', u: 0.75, v: 1.15 },
      { f: 'bedSingle', u: 3.25, v: 1.15 },
      { f: 'nightstand', u: 2.0, v: 0.33 },
      { type: 'phone', u: 1.89, v: 0.3, y: 0.55 },
      { type: 'clock', u: 2.12, v: 0.28, y: 0.55 },
      { f: 'curtains', u: 1.0, v: 0.14, y: 0.25 },
      { f: 'wardrobe', u: 0.34, v: 4.5, angle: 90 },
      { f: 'dresser', u: 3.7, v: 4.3, angle: -90 },
      { f: 'tv', u: 3.7, v: 4.3, y: 0.8, angle: -90 },
      { f: 'lamp', u: 3.65, v: 5.65 },
      { f: 'duffel', u: 3.2, v: 1.2, y: 0.72, angle: 20, solid: false },
      // Au-dessus du second lit, loin de la fenêtre (u de 0 à 2).
      { type: 'painting', u: 3.1, v: 0.03, y: 1.75, angle: 0 },
      roomSocket(0.02, 3.0, 90),
    ],
  },
  /** Une chambre qu'on a mise à sac : lit de travers, meubles renversés, taches au sol. */
  ravaged: {
    size: [2, 3],
    items: [
      { f: 'bed', u: 2.95, v: 1.4, angle: 12 },
      { f: 'nightstand', u: 1.5, v: 0.38, angle: 25 },
      { type: 'phone', u: 1.45, v: 0.35, y: 0.55 },
      { f: 'wardrobe', u: 3.55, v: 4.7, angle: -100 },
      { f: 'chair', u: 2.2, v: 4.0, angle: 200 },
      { f: 'lamp', u: 0.4, v: 0.4 },
      { f: 'suitcase', u: 0.35, v: 2.6, angle: 80 },
      { f: 'curtains', u: 1.0, v: 0.14, y: 0.25 },
      { type: 'stain', u: 1.8, v: 3.4, size: 1.4 },
      { type: 'stain', u: 2.8, v: 4.9, size: 0.9 },
      { type: 'scratches', u: 3.97, v: 3.0, y: 1.4, angle: -90 },
      roomSocket(0.02, 1.7, 90),
    ],
  },
  /** Chambre où l'on se réveille (la 304) : la lampe de poche est un accessoire de l'étage, sur le bureau. */
  start: {
    size: [2, 3],
    items: [
      { f: 'bed', u: 3.0, v: 1.22 },
      { f: 'nightstand', u: 1.6, v: 0.33 },
      { type: 'phone', u: 1.49, v: 0.3, y: 0.55 },
      { type: 'clock', u: 1.72, v: 0.28, y: 0.55 },
      { f: 'curtains', u: 1.0, v: 0.14, y: 0.25 },
      { f: 'wardrobe', u: 0.34, v: 4.5, angle: 90 },
      { f: 'desk', u: 3.62, v: 4.1, angle: -90 },
      { f: 'chair', u: 3.0, v: 4.1, angle: 90 },
      { f: 'tv', u: 3.72, v: 3.75, y: 0.75, angle: -90 },
      { f: 'rug', u: 2.0, v: 3.1, y: 0.025 },
      { f: 'suitcase', u: 0.32, v: 2.9, angle: 90 },
      { type: 'painting', u: 3.97, v: 1.3, y: 1.65, angle: -90 },
      roomSocket(0.02, 2.2, 90),
    ],
  },
  /**
   * Suite, côté salon (la pièce de la porte du couloir, numérotée) : la porte de la chambre
   * est au milieu du mur u = 4 (v de 2 à 4) et s'ouvre vers la chambre ; le battant de
   * l'entrée balaie u de 0 à 2 près de v = 6. Les meubles laissent libres les axes des
   * cases (u = 1 et 3 ; v = 1, 3 et 5), par où passent les monstres : le coin du téléphone
   * et la porte de la chambre restent joignables.
   */
  suiteLounge: {
    size: [2, 3],
    items: [
      { f: 'sofa', u: 2.0, v: 0.42, scale: 0.82 },
      { f: 'tableRound', u: 2.0, v: 2.0, scale: 0.6 },
      { f: 'rugRound', u: 2.0, v: 2.0, y: 0.025 },
      { f: 'armchair', u: 2.0, v: 3.0, angle: 180 },
      { f: 'nightstand', u: 0.35, v: 0.35 },
      { type: 'phone', u: 0.33, v: 0.33, y: 0.55 },
      { f: 'lamp', u: 3.62, v: 0.36 },
      { f: 'dresser', u: 3.0, v: 5.7, angle: 180 },
      { f: 'tv', u: 3.0, v: 5.7, y: 0.8, angle: 180 },
      { f: 'plantTall', u: 3.65, v: 4.45 },
      { f: 'curtains', u: 1.0, v: 0.14, y: 0.25 },
      { type: 'painting', u: 0.03, v: 3.0, y: 1.75, angle: 90 },
      roomSocket(0.02, 1.6, 90),
    ],
  },
  /**
   * Suite, côté chambre (derrière la porte intérieure du salon) : `u` part du mur de la
   * fenêtre (0) vers celui du couloir (6), `v` du mur du fond (0) vers la porte du salon
   * (4, entre u = 2 et 4, dont le battant balaie jusqu'à v = 2,2). La fenêtre est entre
   * v = 2 et 4. Le lit a la tête contre le mur du couloir.
   */
  suiteBedroom: {
    size: [3, 2],
    items: [
      { f: 'bedKing', u: 4.85, v: 1.1, angle: -90 },
      { f: 'nightstand', u: 5.68, v: 2.35 },
      { type: 'clock', u: 5.68, v: 2.35, y: 0.55, angle: -90 },
      { f: 'wardrobe', u: 0.34, v: 0.8, angle: 90 },
      { f: 'lamp', u: 0.4, v: 1.75 },
      { f: 'armchair', u: 1.0, v: 3.0, angle: 135 },
      { f: 'dresser', u: 2.4, v: 0.3 },
      { f: 'rugRound', u: 2.6, v: 1.6, y: 0.025 },
      { f: 'curtains', u: 0.14, v: 3.0, y: 0.25, angle: 90 },
      { type: 'painting', u: 5.97, v: 1.1, y: 1.65, angle: -90 },
      // Sur le mur de la porte du salon, entre elle et la table de chevet.
      roomSocket(4.9, 3.98, 180),
    ],
  },
  /** Lingerie d'étage : rayonnages de draps, machines, chariot de ménage. Pas de téléphone. */
  linen: {
    size: [3, 3],
    phone: false,
    service: true,
    items: [
      { f: 'linenShelves', u: 0.3, v: 2.0, angle: 90 },
      { f: 'linenShelves', u: 0.3, v: 4.2, angle: 90 },
      { f: 'washer', u: 5.55, v: 0.5 },
      { f: 'washer', u: 4.65, v: 0.5 },
      { f: 'linen', u: 5.2, v: 3.2, angle: 30 },
      { f: 'housekeepingTrolley', u: 2.6, v: 1.4, angle: 70 },
      roomSocket(5.98, 2.0, -90),
    ],
  },
  /** Local technique du 5e : l'armoire électrique est un accessoire de l'étage (`panel`). */
  technical: {
    size: [3, 3],
    phone: false,
    service: true,
    items: [
      { f: 'linenShelves', u: 0.3, v: 4.2, angle: 90 },
      { f: 'ladder', u: 5.5, v: 4.5, angle: 90 },
      roomSocket(5.98, 2.0, -90),
    ],
  },
};

/** Les quatre cartes d'étage courant partagent leur plan ; seules leurs portes changent. */
const N = '######..#..#..#..#..#...#';
const S = '######..#..#..#..#..#####';
const NORTH_WINDOWS = '######W##W##W##W##W######';
const SOUTH_WINDOWS = '#######W##W##W##W##W#####';
const CORRIDOR = '#MBBLF..................#';

/** Chambres d'un étage courant : n°01 à n°09 au nord, n°02 à n°10 au sud, d'ouest en est. */
function standardRooms(floor, layouts, extras = {}) {
  const north = [6, 9, 12, 15, 18].map((x, i) => ({ number: `${floor}0${2 * i + 1}`, door: [x, 4] }));
  const south = [7, 10, 13, 16, 19].map((x, i) => ({ number: `${floor}${String(2 * i + 2).padStart(2, '0')}`, door: [x, 6] }));
  return [...north, ...south].map((room) => ({ ...room, layout: layouts[room.number] ?? 'double', ...extras[room.number] }));
}

/** La lingerie de l'étage, au nord du palier de l'ascenseur. */
const LINEN = { number: null, name: 'linen', door: [22, 4], layout: 'linen' };

/** Néons de secours du couloir et du palier : faibles, ambrés, capricieux. */
const corridorLights = (modes) => [
  { cell: [4, 5], mode: modes[0], color: 0x9fc4ff, intensity: 5 },
  { cell: [8, 5], mode: modes[1] },
  { cell: [14, 5], mode: modes[2] },
  { cell: [19, 5], mode: modes[3] },
  { cell: [22, 6], mode: modes[4] },
];

/** Plaques de couloir communes aux étages de chambres. */
const corridorSigns = (floor) => [
  // Bloc SORTIE sur le linteau de la porte coupe-feu, côté couloir.
  { type: 'exit', cell: [5, 5], face: 'E', y: 2.7 },
  { type: 'roomRange', text: `${floor}01 · ${floor}10`, cell: [6, 6], face: 'N', y: 2.25 },
  { type: 'sign', sign: 'linen', cell: [21, 4], face: 'S', y: 2.2 },
  { type: 'liftSign', cell: [24, 6], face: 'W', y: 1.7 },
];

export const LEVELS = [
  // --- Parking (-1) ------------------------------------------------------------
  {
    label: '-1',
    style: 'parking',
    map: [
      '#########################',
      '######..................#',
      '######..................#',
      '######..................#',
      '##AAL#..................#',
      '####LF..................#',
      '######..................#',
      '######...............#EE#',
      '######...............####',
      '######...............####',
      '##############RRR########',
      '##############...########',
      '##############...########',
    ],
    rooms: [],
    lights: [
      { cell: [4, 5], mode: 'dying', color: 0x9fc4ff, intensity: 5 },
      { cell: [9, 2], mode: 'flicker', color: 0xd8f0ff, intensity: 13 },
      { cell: [16, 2], mode: 'dying', color: 0xd8f0ff, intensity: 13 },
      { cell: [9, 8], mode: 'dying', color: 0xd8f0ff, intensity: 13 },
      { cell: [15, 6], mode: 'flicker', color: 0xd8f0ff, intensity: 13 },
      { cell: [20, 4], mode: 'flicker', color: 0xd8f0ff, intensity: 13 },
      // Dehors, au-dessus de la rampe : la lumière orangée de la rue, qu'on découvre en levant le rideau.
      { cell: [15, 11], mode: 'steady', color: 0xffa850, intensity: 10 },
    ],
    props: [
      { type: 'exit', cell: [5, 5], face: 'E', y: 2.7 },
      { type: 'liftSign', cell: [24, 6], face: 'W', y: 1.7 },
      { type: 'sign', sign: 'vehicleExit', cell: [13, 10], face: 'N', y: 2.5 },
      { type: 'shutterBox', id: 'shutterBox', cell: [17, 10], face: 'N', y: 1.35 },
      // Prises : deux le long de la ronde du voiturier (murs ouest et est), une au fond.
      socket([5, 7], 'E'),
      socket([21, 8], 'W'),
      socket([12, 0], 'S'),
      // Les meubles dévalés de l'escalier du rez-de-chaussée bouchent la volée.
      { f: 'tableLong', cell: [2, 4], angle: 80, offset: [0.4, 0] },
      { f: 'chair', cell: [3, 4], angle: 140 },
      { f: 'armchair', cell: [2, 4], angle: -30, offset: [-0.3, 0.2] },
      // Piliers et places.
      ...[[8, 3], [13, 3], [18, 3], [8, 7], [13, 7], [18, 7]].map((cell) => ({ type: 'pillar', cell })),
      { f: 'carSedan', cell: [10, 1], angle: 0, offset: [0, 1.15] },
      { f: 'carSuv', cell: [15, 1], angle: 180, offset: [0.4, 1.15] },
      { f: 'carBlue', cell: [21, 2], angle: 90, offset: [0, -0.3] },
      { f: 'carWreck', cell: [10, 8], angle: 0, offset: [0.5, 0.1] },
      { f: 'carHatch', cell: [16, 8], angle: 180, offset: [0, 0.2] },
      { f: 'cone', cell: [14, 9], offset: [-0.5, 0.4] },
      { f: 'cone', cell: [16, 9], offset: [0.5, 0.4] },
      { f: 'debris', cell: [12, 5] },
      { f: 'trashBin', cell: [6, 9], offset: [-0.5, 0.5] },
      { type: 'stain', cell: [19, 5], size: 1.6 },
      { type: 'parkingMarks' },
    ],
    throwables: [
      { cell: [7, 5], type: 'bottle' },
      { cell: [19, 9], type: 'bottle' },
    ],
    // La rampe de sortie, à ciel ouvert : pas de plafond, la pluie et la ville au bout.
    outdoor: [{ x: [14, 16], z: [11, 12] }],
    darkRooms: [],
    monsters: [
      { look: 'valet', name: 'le voiturier', cell: [12, 5], route: [[7, 5], [20, 5], [20, 9], [7, 9]] },
      { look: 'tourist', name: 'le client de la 207', cell: [19, 2], gait: 'limp', sensitivity: 1.2 },
      { look: 'chef', name: 'le chef', cell: [15, 9], guard: 'S' },
    ],
    securityCameras: [
      { place: 'aisles', cell: [6, 0], face: 'S', y: 2.6, from: [23, 9], to: [15, 10] },
      // La sortie : on y voit qui garde le rideau.
      { place: 'exit', cell: [24, 3], face: 'W', y: 2.6, from: [15, 10], to: [7, 5] },
    ],
  },

  // --- Rez-de-chaussée -----------------------------------------------------------
  {
    label: '0',
    style: 'lobby',
    map: [
      '#########################',
      '######..#...#...........#',
      '######..#...#...........#',
      '######..#...#...........#',
      '#MAAL##F#F###...........#',
      '#MBBLF..................#',
      '#######D#####...........#',
      '######......#........#EE#',
      '######......D........####',
      '######......#........####',
      '#######W#W####WWWWW######',
    ],
    rooms: [],
    // Revêtements du rez-de-chaussée (le reste du hall est en marbre).
    flooring: [
      { x: [6, 12], z: [5, 5], style: 'corridor' },
      { x: [6, 7], z: [1, 3], style: 'tile' },
      { x: [9, 11], z: [1, 3], style: 'room' },
      { x: [6, 11], z: [7, 9], style: 'parquet' },
    ],
    lights: [
      { cell: [4, 5], mode: 'flicker', color: 0x9fc4ff, intensity: 5 },
      { cell: [9, 5], mode: 'dying' },
      { cell: [16, 2], mode: 'flicker', color: 0xffd9a0, intensity: 8 },
      { cell: [18, 6], mode: 'steady', color: 0xffd9a0, intensity: 7 },
      { cell: [7, 2], mode: 'flicker', color: 0x9dffb0, intensity: 4 },
      { cell: [8, 8], mode: 'dying', color: 0xffb070 },
      { cell: [22, 4], mode: 'flicker', color: 0xffd9a0 },
    ],
    props: [
      { type: 'exit', cell: [5, 5], face: 'E', y: 2.7 },
      { type: 'liftSign', cell: [24, 6], face: 'W', y: 1.7 },
      { type: 'sign', sign: 'security', cell: [6, 4], face: 'S', y: 2.2 },
      { type: 'sign', sign: 'luggage', cell: [10, 4], face: 'S', y: 2.2 },
      { type: 'sign', sign: 'restaurant', cell: [8, 6], face: 'N', y: 2.2 },
      { type: 'hotelSign', cell: [16, 0], face: 'S', y: 2.35 },
      // Prises : derrière la réception, près de l'ascenseur (sur la ronde du groom, à deux pas
      // du client du fauteuil), au bar, au PC sécurité et à la bagagerie. Aucune dans le couloir.
      socket([20, 0], 'S'),
      socket([24, 4], 'W'),
      socket([5, 8], 'E'),
      socket([8, 3], 'W'),
      socket([12, 3], 'W'),
      // Réception : deux comptoirs de deux modules, tableau des clés, registre. Ce qu'on y pose
      // l'est sur le plateau, côté hall (à 18 cm de l'axe du comptoir).
      { f: 'counter', cell: [15, 2], offset: [-0.6, 0.3] },
      { f: 'counter', cell: [15, 2], offset: [0.6, 0.3] },
      { f: 'counter', cell: [18, 2], offset: [-0.8, 0.3] },
      { f: 'counter', cell: [18, 2], offset: [0.4, 0.3] },
      { type: 'keyBoard', id: 'keyBoard', cell: [15, 0], face: 'S', y: 1.55 },
      { type: 'ledger', id: 'ledger', cell: [15, 2], offset: [0.6, 0.48], y: 1.05 },
      { type: 'note', id: 'ninaNote', cell: [18, 2], offset: [-0.6, 0.48], y: 1.05 },
      { type: 'phone', id: 'receptionPhone', cell: [18, 2], offset: [0.5, 0.48], y: 1.05, number: '0' },
      { type: 'bell', id: 'bell', cell: [15, 2], offset: [-0.5, 0.48], y: 1.05 },
      // Salon du hall.
      // Le canapé regarde le salon (la table basse, au nord), le dos à la vitrine. Une cliente
      // y est assise : son bord avant s'arrête à 30 cm de la case [15, 8], où elle se lève, et
      // la table laisse libre l'axe de cette case.
      { f: 'sofa', cell: [15, 9], angle: 180, offset: [0, -0.26] },
      { f: 'wingChair', cell: [13, 8], angle: 110, offset: [0.3, -0.9] },
      { f: 'tableRound', cell: [15, 8], offset: [0, -0.9] },
      { f: 'rugRound', cell: [15, 8], offset: [0, -0.9], y: 0.025 },
      // Coin lecture, entre la réception et l'ascenseur : un client dans le fauteuil, face au hall.
      { f: 'wingChair', cell: [22, 1], offset: [0, 0.4] },
      { f: 'lamp', cell: [22, 1], offset: [-0.75, -0.7] },
      { f: 'chandelier', cell: [16, 5], y: 2.05 },
      { f: 'clockTall', cell: [13, 1], offset: [-0.6, -0.6] },
      { f: 'plantTall', cell: [13, 9], offset: [-0.5, 0.5] },
      { f: 'plantTall', cell: [20, 9], offset: [0.5, 0.5] },
      { f: 'plant', cell: [23, 1], offset: [0.4, -0.4] },
      { f: 'bellTrolley', cell: [21, 4], angle: 25 },
      // Colonnes de marbre et tapis rouge de l'entrée à la réception.
      { type: 'column', cell: [14, 5], offset: [0, -0.2] },
      { type: 'column', cell: [19, 5], offset: [0, -0.2] },
      { type: 'carpetRunner', cell: [16, 6], size: [2.2, 9] },
      { f: 'plantTall', cell: [14, 3], offset: [0.5, 0.4] },
      { f: 'plantTall', cell: [19, 3], offset: [-0.5, 0.4] },
      { f: 'sofaBlue', cell: [20, 8], angle: -90, offset: [0.45, 0] },
      { f: 'tableRound', cell: [19, 8], offset: [0, 0], scale: 0.7 },
      { type: 'painting', cell: [12, 2], face: 'E', y: 1.7 },
      { type: 'painting', cell: [12, 9], face: 'E', y: 1.7 },
      { type: 'painting', cell: [21, 8], face: 'W', y: 1.8 },
      { type: 'storefront', cell: [16, 10] },
      { type: 'sign', sign: 'blockedExit', cell: [16, 10], face: 'N', y: 2.6 },
      // L'escalier du parking, bouché par un amas de meubles.
      { f: 'tableLong', cell: [2, 5], angle: 80, offset: [0.2, 0] },
      { f: 'wingChair', cell: [3, 5], angle: 35, offset: [0, 0.1] },
      { f: 'wingChair', cell: [1, 5], angle: 160 },
      { f: 'chair', cell: [2, 5], angle: 210, offset: [-0.6, 0.3] },
      { f: 'dresser', cell: [3, 5], angle: 110, offset: [0.5, 0.3] },
      { f: 'suitcase', cell: [1, 4], angle: 60 },
      // Le haut du tas, à hauteur d'homme : un lit jeté en travers, des chaises et une valise par-dessus.
      { f: 'bedSingle', cell: [3, 5], angle: 95, offset: [0.1, 0], y: 0 },
      { f: 'chair', cell: [3, 5], angle: 30, offset: [0.4, -0.2], y: 0.45 },
      { f: 'chair', cell: [3, 5], angle: 250, offset: [-0.5, 0.25], y: 0.4 },
      { f: 'suitcase', cell: [3, 5], angle: 15, offset: [0.6, 0.3], y: 0.75 },
      { f: 'wingChair', cell: [2, 5], angle: -60, offset: [0.3, -0.1], y: -0.1 },
      { type: 'tape', cell: [3, 5], offset: [0.92, 0] },
      // PC sécurité : le seul terminal des caméras de tout l'hôtel.
      { type: 'monitor', id: 'monitor', cell: [7, 2], facing: 'W' },
      // La chaise face à l'écran (tourné vers l'ouest) : son dossier vers l'ouest, elle regarde l'est.
      { f: 'chair', cell: [7, 2], angle: 90, offset: [-0.6, 0] },
      { f: 'trashBin', cell: [6, 1], offset: [-0.5, -0.5] },
      // Bagagerie.
      { f: 'suitcase', cell: [9, 1], angle: 10, offset: [-0.3, -0.5] },
      { f: 'suitcase', cell: [10, 1], angle: -15, offset: [0, -0.6] },
      { f: 'duffel', cell: [11, 2], angle: 80, offset: [0.4, 0] },
      { f: 'bellTrolley', cell: [10, 3], angle: 90 },
      // Le sac à dos oublié par un client : plus de cases dans l'inventaire.
      { f: 'backpack', id: 'backpack', cell: [11, 1], offset: [0.3, -0.3], angle: -20 },
      // Restaurant : tables, bar et bouteilles. Le bord du comptoir est à 45 cm du milieu des
      // tabourets : le client s'y accoude sans que ses genoux touchent. Les tabourets, eux,
      // restent dans leur rangée de cases : c'est là que le client descend du sien.
      { f: 'counter', cell: [7, 9], angle: 180, offset: [-0.6, -0.23] },
      { f: 'counter', cell: [7, 9], angle: 180, offset: [0.6, -0.23] },
      { f: 'barStool', cell: [6, 8], offset: [0.2, 0.95] },
      { f: 'barStool', cell: [7, 8], offset: [0, 0.95] },
      { f: 'barStool', cell: [8, 8], offset: [-0.2, 0.95] },
      { f: 'tableRound', cell: [10, 7], offset: [0, 0] },
      { f: 'chair', cell: [10, 7], angle: 90, offset: [-0.9, 0] },
      { f: 'chair', cell: [10, 7], angle: -90, offset: [0.9, 0] },
      { f: 'tableRound', cell: [10, 9], offset: [0, 0] },
      { f: 'chair', cell: [10, 9], angle: 150, offset: [-0.6, -0.8] },
      { f: 'fridge', cell: [11, 7], offset: [0.5, -0.5] },
      { type: 'stain', cell: [9, 8], size: 1.2 },
    ],
    throwables: [
      // Sur le plateau du bar ; la première, juste au-delà des avant-bras du client accoudé.
      { cell: [7, 9], type: 'bottle', y: 1.05, offset: [0, -0.37] },
      { cell: [7, 9], type: 'bottle', y: 1.05, offset: [0.65, -0.41] },
      { cell: [10, 7], type: 'vase', y: 0.72 },
      { cell: [15, 8], type: 'vase', y: 0.72, offset: [0.25, -1.25] },
      { cell: [18, 2], type: 'mug', y: 1.05, offset: [0, 0.5] },
    ],
    darkRooms: [{ x: [9, 11], z: [1, 3] }],
    monsters: [
      { look: 'groom', name: 'le groom', cell: [18, 5], route: [[14, 4], [22, 5], [19, 9], [14, 8]] },
      { look: 'chef', name: 'le cuisinier', cell: [9, 8], sensitivity: 1.1 },
      // Les clients restés là où la nuit les a pris : assis, ils se lèvent au premier bruit.
      { look: 'tourist', name: 'la cliente du salon', cell: [15, 8], seated: true },
      { look: 'bather', name: 'le client du fauteuil', cell: [22, 2], seated: true },
      { look: 'tourist', name: 'le client du bar', cell: [7, 8], seated: true },
    ],
    securityCameras: [
      { place: 'hall', cell: [24, 2], face: 'W', y: 2.6, from: [13, 1], to: [13, 9] },
    ],
  },

  // --- 1er étage -----------------------------------------------------------------
  {
    label: '1',
    style: 'hotel',
    map: [
      NORTH_WINDOWS,
      N, N, N,
      '#MAAL#F##F##X##F##D###F##',
      CORRIDOR,
      '#######F##D##F##F##F#...#',
      '######..#..#..#..#..##EE#',
      S, S,
      SOUTH_WINDOWS,
    ],
    rooms: [...standardRooms(1, { 103: 'twin', 107: 'ravaged', 110: 'twin' }), LINEN],
    lights: [...corridorLights(['flicker', 'steady', 'dying', 'flicker', 'steady']), { cell: [13, 2], mode: 'flicker', color: 0xffc070, intensity: 4 }],
    props: [
      ...corridorSigns('1'),
      // La 105 : le bip du rideau du parking, dans le tiroir du bureau.
      { type: 'remote', id: 'remote', cell: [13, 3], offset: [0.55, -0.5], y: 0.75 },
      { f: 'plantTall', cell: [20, 5], offset: [0.5, -0.75] },
      { type: 'stain', cell: [11, 5], size: 1.0 },
    ],
    throwables: [
      { cell: [11, 5], type: 'vase', offset: [0, -0.6] },
      { cell: [16, 8], type: 'bottle' },
      { cell: [7, 3], type: 'mug', y: 0.75, offset: [0.62, -0.45] },
    ],
    darkRooms: [{ x: [21, 23], z: [1, 3] }],
    monsters: [
      { look: 'bather', name: 'le client de la 103', cell: [12, 5], route: [[6, 5], [23, 5]] },
      { look: 'tourist', name: 'la cliente de la 108', cell: [16, 8], gait: 'crawl', sensitivity: 1.1 },
    ],
    securityCameras: [
      { place: 'corridor', cell: [10, 4], face: 'S', y: 2.6, from: [23, 5], to: [6, 5] },
    ],
  },

  // --- 2e étage ------------------------------------------------------------------
  {
    label: '2',
    style: 'hotel',
    map: [
      NORTH_WINDOWS,
      N, N, N,
      '#MAAL#D##F##F##F##F###F##',
      CORRIDOR,
      '#######F##F##D##F##F#...#',
      '######..#..#..#..#..##EE#',
      S, S,
      SOUTH_WINDOWS,
    ],
    rooms: [...standardRooms(2, { 201: 'ravaged', 204: 'twin', 209: 'twin' }, { 208: { alarmClock: true } }), LINEN],
    lights: [...corridorLights(['dying', 'flicker', 'flicker', 'steady', 'dying']), { cell: [15, 8], mode: 'flicker', color: 0xffc070, intensity: 4 }],
    props: [
      ...corridorSigns('2'),
      // La 208 : un coffre mural caché derrière un tableau de travers, monté sur charnières.
      // Il s'ouvre à l'heure affichée par le radio-réveil, le seul qui ne clignote pas ; le
      // post-it le suggère sans le dire.
      { type: 'wallSafe', id: 'safe', cell: [17, 8], face: 'W', y: 1.45, along: 0.4 },
      { type: 'hingedPainting', id: 'safePainting', cell: [17, 8], face: 'W', y: 1.45, along: 0.4 },
      { type: 'postit', id: 'safePostit', cell: [15, 6], face: 'S', y: 1.45, along: 0.4 },
      { f: 'plantTall', cell: [20, 5], offset: [0.5, -0.75] },
      { type: 'stain', cell: [6, 5], size: 1.3 },
    ],
    throwables: [
      { cell: [9, 5], type: 'bottle', offset: [0, 0.6] },
      { cell: [12, 7], type: 'mug', y: 0.75, offset: [-0.62, 0.45] },
      { cell: [18, 2], type: 'vase' },
    ],
    darkRooms: [{ x: [21, 23], z: [1, 3] }],
    monsters: [
      { look: 'maid', name: 'la femme de chambre', cell: [18, 5], route: [[6, 5], [23, 6], [13, 5]] },
      { look: 'bather', name: 'le client de la 206', cell: [12, 8], gait: 'jerky', sensitivity: 1.1 },
      // Il dort à côté du radio-réveil : pour lire l'heure du coffre, on s'approche accroupi.
      { look: 'bather', name: 'le client de la 208', cell: [16, 9], asleep: true },
    ],
    securityCameras: [
      { place: 'corridor', cell: [10, 4], face: 'S', y: 2.6, from: [23, 5], to: [6, 5] },
    ],
  },

  // --- 3e étage (départ, chambre 304) ----------------------------------------------
  {
    label: '3',
    style: 'hotel',
    map: [
      NORTH_WINDOWS,
      N, N, N,
      '#MAAL#D##F##F##X##F###F##',
      CORRIDOR,
      '#######F##F##F##D##F#...#',
      '######..#..#..#..#..##EE#',
      '######..#.S#..#..#..#####',
      S,
      SOUTH_WINDOWS,
    ],
    rooms: [...standardRooms(3, { 304: 'start', 303: 'twin', 308: 'ravaged', 310: 'twin' }), LINEN],
    lights: [...corridorLights(['flicker', 'dying', 'steady', 'flicker', 'dying']), { cell: [10, 8], mode: 'steady', color: 0xffc070, intensity: 3 }],
    spawnYaw: 0,
    props: [
      ...corridorSigns('3'),
      { type: 'flashlight', id: 'flashlight', cell: [9, 7], offset: [-0.5, 0.4], y: 0.75 },
      // La 307 : la caisse à outils du technicien des ascenseurs, et son fusible.
      { f: 'toolbox', cell: [16, 2], offset: [-0.3, 0.4] },
      { type: 'fuse', id: 'fuse', cell: [16, 2], offset: [-0.3, 0.4], y: 0.32 },
      // L'escabeau, le long du mur, entre la lampe sur pied de l'angle et la valise.
      { f: 'ladder', cell: [15, 1], offset: [-0.65, 0.6] },
      { type: 'stain', cell: [14, 5], size: 1.4 },
    ],
    throwables: [
      { cell: [10, 7], type: 'mug', offset: [-0.5, 0.6] },
      { cell: [12, 5], type: 'bottle' },
      { cell: [7, 3], type: 'vase', y: 0.75, offset: [0.62, -0.45] },
      { cell: [19, 8], type: 'bottle' },
    ],
    darkRooms: [{ x: [21, 23], z: [1, 3] }],
    monsters: [
      { look: 'tourist', name: 'le client de la 306', cell: [19, 5], gait: 'limp', route: [[13, 5], [23, 6]] },
      { look: 'bather', name: 'le client de la 301', cell: [6, 2], sensitivity: 0.9 },
    ],
    securityCameras: [
      { place: 'corridor', cell: [10, 4], face: 'S', y: 2.6, from: [23, 5], to: [6, 5] },
    ],
  },

  // --- 4e étage ------------------------------------------------------------------
  {
    label: '4',
    style: 'hotel',
    map: [
      NORTH_WINDOWS,
      N, N, N,
      '#MAAL#F##D##F##F##F###F##',
      CORRIDOR,
      '#######F##F##F##F##X#...#',
      '######..#..#..#..#..##EE#',
      S, S,
      SOUTH_WINDOWS,
    ],
    rooms: [...standardRooms(4, { 403: 'ravaged', 406: 'twin', 409: 'ravaged' }), LINEN],
    lights: [...corridorLights(['dying', 'dying', 'flicker', 'dying', 'flicker']), { cell: [9, 2], mode: 'flicker', color: 0xffc070, intensity: 4 }],
    props: [
      ...corridorSigns('4'),
      // La clé de la 410, sur la pile de draps du chariot de Nina, dans la lingerie noire
      // (le dessus de la pile est à 0,77 m, sondé sur le modèle posé).
      { type: 'key', id: 'key410', number: '410', cell: [22, 1], offset: [-0.4, 0.4], y: 0.77 },
      // La 410 : la clé de manœuvre de l'ascenseur (accès au parking).
      { type: 'liftKey', id: 'liftKey', cell: [18, 7], offset: [-0.55, 0.6], y: 0.75 },
      { type: 'stain', cell: [17, 5], size: 1.6 },
      { type: 'stain', cell: [10, 5], size: 0.9 },
    ],
    throwables: [
      { cell: [8, 5], type: 'bottle', offset: [0, -0.6] },
      { cell: [13, 8], type: 'vase' },
      { cell: [10, 2], type: 'mug', offset: [0, 0.5] },
    ],
    darkRooms: [{ x: [21, 23], z: [1, 3] }],
    monsters: [
      { look: 'groom', name: 'le bagagiste', cell: [10, 5], route: [[6, 5], [23, 6]] },
      { look: 'bather', name: 'la cliente de la 403', cell: [12, 2], gait: 'crawl', sensitivity: 1.1 },
      { look: 'maid', name: 'la gouvernante adjointe', cell: [20, 5], guard: 'W' },
    ],
    securityCameras: [
      { place: 'corridor', cell: [10, 4], face: 'S', y: 2.6, from: [23, 5], to: [6, 5] },
      // La lingerie, plongée dans le noir : la vision nocturne y montre le chariot de Nina.
      { place: 'linen', cell: [21, 0], face: 'S', y: 2.6, from: [22, 2], to: [23, 3] },
    ],
  },

  // --- 5e étage (suites, local technique) -------------------------------------------
  {
    label: '5',
    style: 'hotel',
    map: [
      NORTH_WINDOWS,
      // Suites 501 et 503 au nord, 506 au sud : un salon côté couloir, une porte intérieure (D)
      // vers la chambre.
      '######..#..#..#..#..#...#',
      '######..D..#..D..#..#...#',
      '######..#..#..#..#..#...#',
      '#MAAL#F#####F#####F###X##',
      CORRIDOR,
      '#######F##F#####F##X#...#',
      '######..#..#..#..#..##EE#',
      '######..#..#..D..#..#####',
      '######..#..#..#..#..#####',
      SOUTH_WINDOWS,
    ],
    rooms: [
      { number: '501', door: [6, 4], layout: 'suiteLounge' },
      { name: 'suiteBedroom', door: [8, 2], side: 'E', layout: 'suiteBedroom' },
      { number: '503', door: [12, 4], layout: 'suiteLounge' },
      { name: 'suiteBedroom', door: [14, 2], side: 'E', layout: 'suiteBedroom' },
      { number: '505', door: [18, 4], layout: 'double' },
      { number: '502', door: [7, 6], layout: 'double' },
      { number: '504', door: [10, 6], layout: 'ravaged' },
      { number: '506', door: [16, 6], layout: 'suiteLounge' },
      { name: 'suiteBedroom', door: [14, 8], side: 'W', layout: 'suiteBedroom' },
      // Nina s'y est barricadée : on ne l'atteint que par téléphone.
      { number: '508', door: [19, 6], layout: 'twin' },
      { number: null, name: 'technical', door: [22, 4], layout: 'technical' },
    ],
    lights: [...corridorLights(['flicker', 'steady', 'dying', 'dying', 'flicker'])],
    props: [
      ...corridorSigns('5').filter((p) => p.type !== 'roomRange' && p.sign !== 'linen'),
      { type: 'roomRange', text: '501 · 508', cell: [6, 6], face: 'N', y: 2.25 },
      // La volée montante mène au toit : fermée par une grille côté palier. Ses marches restent,
      // car c'est par elles qu'on redescend au 4e depuis le palier intermédiaire.
      { type: 'roofGate', cell: [3, 4], offset: [0.95, 0] },
      { type: 'sign', sign: 'technical', cell: [21, 4], face: 'S', y: 2.2 },
      { type: 'sign', sign: 'private', cell: [23, 4], face: 'S', y: 2.2 },
      { type: 'keypadBox', id: 'techKeypad', cell: [23, 4], face: 'S', y: 1.35 },
      // Local technique : l'armoire électrique de l'ascenseur, à qui il manque un fusible.
      { type: 'panel', id: 'panel', cell: [22, 0], face: 'S', y: 0 },
      { f: 'wireSpool', cell: [21, 3], offset: [-0.2, 0.2] },
      { f: 'worklight', cell: [23, 3], offset: [0.3, 0.3], angle: -140 },
      { f: 'toolbox', cell: [21, 1], offset: [-0.3, -0.2], angle: 30 },
      { f: 'plantTall', cell: [20, 5], offset: [0.5, -0.75] },
      { f: 'candle', cell: [18, 8], offset: [0.6, 0.6] },
      { type: 'stain', cell: [19, 5], size: 1.2 },
    ],
    throwables: [
      { cell: [14, 5], type: 'vase', offset: [0, -0.6] },
      { cell: [7, 2], type: 'bottle', offset: [0, -0.7] },
      { cell: [15, 8], type: 'bottle', offset: [0, 0.7] },
    ],
    darkRooms: [{ x: [21, 23], z: [1, 3] }],
    monsters: [
      { look: 'chef', name: 'le chef de rang', cell: [14, 5], route: [[6, 5], [23, 5]] },
      { look: 'tourist', name: 'le client de la 501', cell: [9, 2], gait: 'jerky', sensitivity: 1.2 },
    ],
    securityCameras: [
      { place: 'corridor', cell: [10, 4], face: 'S', y: 2.6, from: [23, 5], to: [6, 5] },
    ],
  },
];

/** Étage de départ : celui dont la carte porte la case S. */
export const START_FLOOR = LEVELS.findIndex((level) => level.map.some((row) => row.includes('S')));
