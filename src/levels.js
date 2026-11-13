// Données de l'hôtel : un étage par entrée de LEVELS, du parking (-1) au 5e. Une case = CELL m.
// Seule source du niveau : collisions, chemins, son, lumière et rendu en découlent tous.
//
// Légende des cartes :
//   #  mur            W  fenêtre sur la rue (bloque le passage et le son)
//   D  porte ouverte   F  porte fermée   X  porte verrouillée (clé ou scénario)
//      Le joueur ouvre et ferme les portes ; un monstre défonce une porte fermée sur son
//      chemin, jamais une porte verrouillée. Fermée, une porte compte comme un mur.
//   E  cabine d'ascenseur (porte côté nord), la même colonne à tous les étages
//   L  palier de l'escalier      A  volée qui monte (d'un demi-étage, vers le palier intermédiaire)
//   B  volée qui descend         M  palier intermédiaire, à un demi-étage sous le sol
//      La cage d'escalier occupe les mêmes cases à tous les étages : on y monte sans coupure
//      (voir stairs.js). Une volée qui ne mène nulle part est murée (#).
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
// (N, S, E, W), jusqu'à ce qu'un bruit les en détourne.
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

/**
 * Mobilier tiré des modèles 3D : fichier, échelle qui le ramène à sa taille réelle, et
 * `turn` (degrés) qui tourne sa face avant vers +z (vers la porte, dans une chambre).
 * `solid: false` : il ne bloque rien (posé à plat, ou suspendu).
 */
export const FURNITURE = {
  bed: { model: 'bed-double', scale: 0.55, turn: 180, tint: 0xd8c8c8 },
  bedKing: { model: 'bed-king', scale: 0.55, turn: 180 },
  bedSingle: { model: 'bed-single', scale: 0.55, turn: 180, tint: 0xd8c8c8 },
  nightstand: { model: 'nightstand', scale: 0.6, turn: 0 },
  wardrobe: { model: 'wardrobe', scale: 0.7, turn: 0 },
  dresser: { model: 'dresser', scale: 1.2, turn: 0 },
  desk: { model: 'desk', scale: 0.83, turn: 180 },
  chair: { model: 'chair-wood', scale: 0.85, turn: 0 },
  wingChair: { model: 'wing-chair', scale: 0.65, turn: 0 },
  armchair: { model: 'armchair-blue', scale: 0.4, turn: 0, tint: 0xa08070 },
  lamp: { model: 'floor-lamp', scale: 4.5, turn: 0 },
  tv: { model: 'tv-vintage', scale: 1.6, turn: 0, solid: false },
  rug: { model: 'rug', scale: 0.8, turn: 0, solid: false },
  rugRound: { model: 'rug-round', scale: 0.8, turn: 0, solid: false },
  plant: { model: 'houseplant', scale: 0.9, turn: 0 },
  plantTall: { model: 'houseplant-tall', scale: 1.3, turn: 0 },
  suitcase: { model: 'suitcase', scale: 1.2, turn: 0 },
  duffel: { model: 'duffel-bag', scale: 0.15, turn: 0 },
  safe: { model: 'safe', scale: 2.2, turn: 0 },
  mirror: { model: 'mirror', scale: 0.6, turn: 0 },
  curtains: { model: 'curtains', scale: 0.55, turn: 0, solid: false },
  sofa: { model: 'sofa-leather', scale: 0.55, turn: 0 },
  sofaBlue: { model: 'sofa-blue', scale: 0.5, turn: 0 },
  counter: { model: 'counter', scale: 0.55, turn: 0, tint: 0x8a6a50 },
  counterDoors: { model: 'counter-doors', scale: 0.55, turn: 0, tint: 0x8a6a50 },
  chandelier: { model: 'chandelier', scale: 1.4, turn: 0, solid: false },
  clockTall: { model: 'grandfather-clock', scale: 1.5, turn: 0 },
  tableRound: { model: 'table-round', scale: 0.6, turn: 0 },
  barStool: { model: 'bar-stool', scale: 1.7, turn: 0 },
  tableLong: { model: 'table-long', scale: 0.92, turn: 0 },
  fridge: { model: 'fridge', scale: 0.6, turn: 0 },
  stove: { model: 'stove', scale: 1.4, turn: 0 },
  trashcan: { model: 'trashcan', scale: 1, turn: 0 },
  washer: { model: 'washing-machine', scale: 0.6, turn: 0 },
  linen: { model: 'trash-bags', scale: 0.55, turn: 0, tint: 0xe8e4e0 },
  toolbox: { model: 'tool-box', scale: 1, turn: 0, solid: false },
  wireSpool: { model: 'wire-spool', scale: 0.6, turn: 0 },
  ladder: { model: 'ladder-2', scale: 1, turn: 0 },
  worklight: { model: 'portable-lamp', scale: 1, turn: 0 },
  cone: { model: 'cone', scale: 0.75, turn: 0 },
  debris: { model: 'debris', scale: 0.7, turn: 0, solid: false },
  carSedan: { model: 'car-sedan', scale: 1.25, turn: 0 },
  carBlue: { model: 'car-blue', scale: 1, turn: 0 },
  carSuv: { model: 'car-suv', scale: 1, turn: 0 },
  carHatch: { model: 'car-hatchback', scale: 5, turn: 0 },
  carWreck: { model: 'car-wreck', scale: 0.8, turn: 0 },
  plantSmall: { model: 'plant-02', scale: 1, turn: 0 },
  trashBin: { model: 'trash-can', scale: 1, turn: 0 },
  candle: { model: 'candle-02', scale: 1, turn: 0, solid: false },
};

/**
 * Aménagements des chambres, dans le repère de la pièce vu depuis sa porte : `u` (m) court
 * le long du mur du couloir depuis le mur latéral côté porte, `v` (m) part du mur extérieur
 * (fenêtre) vers la porte. Un angle 0 tourne la face avant vers la porte (+v), 90 vers +u.
 * Entrées : meubles (`f`), objets faits maison (`type` : phone, clock, painting, stain…),
 * posés à la hauteur `y` (sur un meuble) ou au sol. `size` [largeur, profondeur] en cases.
 */
export const ROOM_LAYOUTS = {
  double: {
    size: [2, 3],
    items: [
      { f: 'bed', u: 3.0, v: 1.22 },
      { f: 'nightstand', u: 1.6, v: 0.33 },
      { type: 'phone', u: 1.5, v: 0.3, y: 0.5 },
      { type: 'clock', u: 1.78, v: 0.28, y: 0.5 },
      { f: 'lamp', u: 0.38, v: 0.4 },
      { f: 'curtains', u: 1.0, v: 0.14 },
      { f: 'wardrobe', u: 0.34, v: 4.75, angle: 90 },
      { f: 'desk', u: 3.62, v: 4.1, angle: -90 },
      { f: 'chair', u: 3.0, v: 4.1, angle: 90 },
      { f: 'tv', u: 3.72, v: 3.75, y: 0.76, angle: -90 },
      { f: 'rug', u: 2.0, v: 3.1, y: 0.012 },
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
      { type: 'phone', u: 1.9, v: 0.3, y: 0.5 },
      { type: 'clock', u: 2.18, v: 0.28, y: 0.5 },
      { f: 'curtains', u: 1.0, v: 0.14 },
      { f: 'wardrobe', u: 0.34, v: 4.75, angle: 90 },
      { f: 'dresser', u: 3.78, v: 4.3, angle: -90 },
      { f: 'tv', u: 3.75, v: 4.3, y: 0.76, angle: -90 },
      { f: 'lamp', u: 3.65, v: 5.65 },
      { f: 'duffel', u: 3.2, v: 1.2, y: 0.42, angle: 20, solid: false },
      { type: 'painting', u: 2.0, v: 0.03, y: 1.75, angle: 0 },
    ],
  },
  /** Une chambre qu'on a mise à sac : lit de travers, meubles renversés, taches au sol. */
  ravaged: {
    size: [2, 3],
    items: [
      { f: 'bed', u: 3.05, v: 1.35, angle: 12 },
      { f: 'nightstand', u: 1.5, v: 0.38, angle: 25 },
      { type: 'phone', u: 1.45, v: 0.35, y: 0.5 },
      { f: 'wardrobe', u: 3.68, v: 4.7, angle: -100 },
      { f: 'chair', u: 2.2, v: 4.0, angle: 200 },
      { f: 'lamp', u: 0.4, v: 0.4 },
      { f: 'suitcase', u: 0.35, v: 2.6, angle: 80 },
      { f: 'curtains', u: 1.0, v: 0.14 },
      { type: 'stain', u: 1.8, v: 3.4, size: 1.4 },
      { type: 'stain', u: 2.8, v: 4.9, size: 0.9 },
      { type: 'scratches', u: 3.97, v: 3.0, y: 1.4, angle: -90 },
    ],
  },
  /** Chambre où l'on se réveille : valise ouverte, lampe de poche sur la table de nuit. */
  start: {
    size: [2, 3],
    items: [
      { f: 'bed', u: 3.0, v: 1.22 },
      { f: 'nightstand', u: 1.6, v: 0.33 },
      { type: 'phone', u: 1.5, v: 0.3, y: 0.5 },
      { type: 'clock', u: 1.78, v: 0.28, y: 0.5 },
      { f: 'curtains', u: 1.0, v: 0.14 },
      { f: 'wardrobe', u: 0.34, v: 4.75, angle: 90 },
      { f: 'desk', u: 3.62, v: 4.1, angle: -90 },
      { f: 'chair', u: 3.0, v: 4.1, angle: 90 },
      { f: 'tv', u: 3.72, v: 3.75, y: 0.76, angle: -90 },
      { f: 'rug', u: 2.0, v: 3.1, y: 0.012 },
      { f: 'suitcase', u: 0.32, v: 2.9, angle: 90 },
      { type: 'painting', u: 3.97, v: 1.3, y: 1.65, angle: -90 },
    ],
  },
  /** Suite : salon côté fenêtre, chambre au fond ; la rangée côté porte reste libre pour circuler. */
  suite: {
    size: [5, 3],
    items: [
      { f: 'bedKing', u: 7.5, v: 1.15 },
      { f: 'nightstand', u: 6.2, v: 0.33 },
      { f: 'nightstand', u: 8.8, v: 0.33 },
      { type: 'phone', u: 6.1, v: 0.3, y: 0.5 },
      { type: 'clock', u: 8.8, v: 0.3, y: 0.5 },
      { f: 'sofa', u: 2.6, v: 0.6 },
      { f: 'tableRound', u: 2.6, v: 2.5 },
      { f: 'armchair', u: 4.3, v: 0.7 },
      { f: 'wardrobe', u: 9.66, v: 4.6, angle: -90 },
      { f: 'dresser', u: 5.0, v: 5.78, angle: 180 },
      { f: 'tv', u: 5.0, v: 5.78, y: 0.76, angle: 180 },
      { f: 'rugRound', u: 7.4, v: 3.6, y: 0.012 },
      { f: 'lamp', u: 0.4, v: 0.4 },
      { f: 'plantTall', u: 0.4, v: 5.5 },
      { f: 'curtains', u: 1.0, v: 0.14 },
      { f: 'curtains', u: 7.0, v: 0.14 },
      { type: 'painting', u: 2.6, v: 0.03, y: 1.85, angle: 0 },
      { type: 'painting', u: 9.97, v: 2.0, y: 1.65, angle: -90 },
    ],
  },
  /** Lingerie d'étage : rayonnages de draps, machines, chariot de ménage. Pas de téléphone. */
  linen: {
    size: [3, 3],
    phone: false,
    items: [
      { type: 'shelves', u: 0.3, v: 2.0, angle: 90 },
      { type: 'shelves', u: 0.3, v: 4.2, angle: 90 },
      { f: 'washer', u: 5.55, v: 0.5 },
      { f: 'washer', u: 4.65, v: 0.5 },
      { f: 'linen', u: 5.2, v: 3.2, angle: 30 },
      { type: 'cart', u: 2.6, v: 1.4, angle: 70 },
    ],
  },
  /** Local technique du 5e : l'armoire électrique est un accessoire de l'étage (`panel`). */
  technical: {
    size: [3, 3],
    phone: false,
    items: [
      { type: 'shelves', u: 0.3, v: 4.2, angle: 90 },
      { f: 'ladder', u: 5.5, v: 4.5, angle: 90 },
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
const LINEN = { number: null, name: 'Lingerie', door: [22, 4], layout: 'linen' };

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
  { type: 'exit', cell: [5, 4], face: 'S', y: 2.65 },
  { type: 'roomRange', text: `${floor}01 · ${floor}10`, cell: [6, 6], face: 'N', y: 2.25 },
  { type: 'sign', text: 'LINGERIE', cell: [21, 4], face: 'S', y: 2.2 },
  { type: 'liftSign', cell: [24, 6], face: 'W', y: 1.7 },
];

export const LEVELS = [
  // --- Parking (-1) ------------------------------------------------------------
  {
    name: 'Parking (-1)',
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
    ],
    props: [
      { type: 'exit', cell: [5, 4], face: 'S', y: 2.65 },
      { type: 'liftSign', cell: [24, 6], face: 'W', y: 1.7 },
      { type: 'sign', text: 'SORTIE VÉHICULES', cell: [13, 10], face: 'N', y: 2.5 },
      { type: 'shutterBox', id: 'shutterBox', cell: [17, 10], face: 'N', y: 1.35 },
      // Les meubles dévalés de l'escalier du rez-de-chaussée bouchent la volée.
      { f: 'tableLong', cell: [2, 4], angle: 70, offset: [0.4, 0] },
      { f: 'chair', cell: [3, 4], angle: 140 },
      { f: 'armchair', cell: [2, 4], angle: -30, offset: [-0.3, 0.2] },
      // Piliers et places.
      ...[[8, 3], [13, 3], [18, 3], [8, 7], [13, 7], [18, 7]].map((cell) => ({ type: 'pillar', cell })),
      { f: 'carSedan', cell: [10, 1], angle: 0, offset: [0, 0.6] },
      { f: 'carSuv', cell: [15, 1], angle: 180, offset: [0.4, 0.5] },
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
    darkRooms: [],
    monsters: [
      { look: 'valet', name: 'le voiturier', cell: [12, 5], route: [[7, 5], [20, 5], [20, 9], [7, 9]] },
      { look: 'tourist', name: 'le client de la 207', cell: [19, 2], sensitivity: 1.2 },
      { look: 'chef', name: 'le chef', cell: [15, 9], guard: 'S' },
    ],
    securityCameras: [
      { label: 'CAM P · PARKING', cell: [6, 0], face: 'S', y: 2.6, from: [23, 9], to: [15, 10] },
    ],
  },

  // --- Rez-de-chaussée -----------------------------------------------------------
  {
    name: 'Rez-de-chaussée',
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
      { type: 'exit', cell: [5, 4], face: 'S', y: 2.65 },
      { type: 'liftSign', cell: [24, 6], face: 'W', y: 1.7 },
      { type: 'sign', text: 'SÉCURITÉ', cell: [6, 4], face: 'S', y: 2.2 },
      { type: 'sign', text: 'BAGAGERIE', cell: [10, 4], face: 'S', y: 2.2 },
      { type: 'sign', text: 'RESTAURANT', cell: [8, 6], face: 'N', y: 2.2 },
      { type: 'hotelSign', cell: [16, 0], face: 'S', y: 2.35 },
      // Réception : comptoir, tableau des clés, registre.
      { f: 'counterDoors', cell: [15, 2], offset: [0, 0.3] },
      { f: 'counter', cell: [18, 2], offset: [-0.2, 0.3] },
      { type: 'keyBoard', id: 'keyBoard', cell: [15, 0], face: 'S', y: 1.55 },
      { type: 'ledger', id: 'ledger', cell: [15, 2], offset: [0.6, 0.3], y: 1.06 },
      { type: 'note', id: 'ninaNote', cell: [18, 2], offset: [-0.6, 0.3], y: 1.06 },
      { type: 'phone', id: 'receptionPhone', cell: [18, 2], offset: [0.5, 0.3], y: 1.06, number: '0' },
      { type: 'bell', cell: [15, 2], offset: [-0.5, 0.3], y: 1.06 },
      // Salon du hall.
      { f: 'sofa', cell: [15, 8], angle: 0, offset: [0, 0.4] },
      { f: 'wingChair', cell: [13, 7], angle: 120 },
      { f: 'tableRound', cell: [15, 7], offset: [0, -0.2] },
      { f: 'rugRound', cell: [15, 7], y: 0.012 },
      { f: 'chandelier', cell: [16, 5], y: 2.05 },
      { f: 'clockTall', cell: [13, 1], offset: [-0.6, -0.6] },
      { f: 'plantTall', cell: [13, 9], offset: [-0.5, 0.5] },
      { f: 'plantTall', cell: [20, 9], offset: [0.5, 0.5] },
      { f: 'plant', cell: [23, 1], offset: [0.4, -0.4] },
      { type: 'luggageCart', cell: [21, 4], angle: 25 },
      // Colonnes de marbre et tapis rouge de l'entrée à la réception.
      { type: 'column', cell: [14, 5], offset: [0, -0.2] },
      { type: 'column', cell: [19, 5], offset: [0, -0.2] },
      { type: 'carpetRunner', cell: [16, 6], size: [2.2, 9] },
      { f: 'plantTall', cell: [14, 3], offset: [0.5, 0.4] },
      { f: 'plantTall', cell: [19, 3], offset: [-0.5, 0.4] },
      { f: 'sofaBlue', cell: [20, 8], angle: -90, offset: [0.45, 0] },
      { f: 'tableRound', cell: [19, 8], offset: [0, 0], scale: 0.7 },
      { type: 'painting', cell: [12, 2], face: 'E', y: 1.7 },
      { type: 'painting', cell: [12, 8], face: 'E', y: 1.7 },
      { type: 'painting', cell: [24, 8], face: 'W', y: 1.7 },
      { type: 'storefront', cell: [16, 10] },
      { type: 'sign', text: 'SORTIE BLOQUÉE', cell: [16, 10], face: 'N', y: 2.6 },
      // L'escalier du parking, bouché par un amas de meubles.
      { f: 'tableLong', cell: [2, 5], angle: 80, offset: [0.2, 0] },
      { f: 'wingChair', cell: [3, 5], angle: 35, offset: [0, 0.1] },
      { f: 'wingChair', cell: [1, 5], angle: 160 },
      { f: 'chair', cell: [2, 5], angle: 210, offset: [-0.6, 0.3] },
      { f: 'dresser', cell: [3, 5], angle: 110, offset: [0.5, 0.3] },
      { f: 'suitcase', cell: [1, 4], angle: 60 },
      { type: 'tape', cell: [3, 5] },
      // PC sécurité : le seul terminal des caméras de tout l'hôtel.
      { type: 'monitor', id: 'monitor', cell: [7, 2], facing: 'W' },
      { f: 'chair', cell: [7, 2], angle: -90, offset: [-0.55, 0] },
      { f: 'trashcan', cell: [6, 1], offset: [-0.5, -0.5] },
      // Bagagerie.
      { f: 'suitcase', cell: [9, 1], angle: 10, offset: [-0.3, -0.5] },
      { f: 'suitcase', cell: [10, 1], angle: -15, offset: [0, -0.6] },
      { f: 'duffel', cell: [11, 2], angle: 80, offset: [0.4, 0] },
      { type: 'luggageCart', cell: [10, 3], angle: 90 },
      // Restaurant : tables, bar et bouteilles.
      { f: 'counter', cell: [7, 9], angle: 180, offset: [0, 0.3] },
      { f: 'barStool', cell: [6, 8], offset: [0.2, 0.3] },
      { f: 'barStool', cell: [7, 8], offset: [0, 0.3] },
      { f: 'barStool', cell: [8, 8], offset: [-0.2, 0.3] },
      { f: 'tableRound', cell: [10, 7], offset: [0, 0] },
      { f: 'chair', cell: [10, 7], angle: 90, offset: [-0.9, 0] },
      { f: 'chair', cell: [10, 7], angle: -90, offset: [0.9, 0] },
      { f: 'tableRound', cell: [10, 9], offset: [0, 0] },
      { f: 'chair', cell: [10, 9], angle: 150, offset: [-0.6, -0.8] },
      { f: 'fridge', cell: [11, 7], offset: [0.5, -0.5] },
      { type: 'stain', cell: [9, 8], size: 1.2 },
    ],
    throwables: [
      { cell: [7, 9], type: 'bottle', y: 1.05, offset: [0, 0.3] },
      { cell: [8, 9], type: 'bottle', y: 1.05, offset: [-0.4, 0.3] },
      { cell: [10, 7], type: 'vase', y: 0.73 },
      { cell: [14, 7], type: 'vase' },
      { cell: [18, 2], type: 'mug', y: 1.06, offset: [0, 0.35] },
    ],
    darkRooms: [{ x: [9, 11], z: [1, 3] }],
    monsters: [
      { look: 'groom', name: 'le groom', cell: [18, 5], route: [[14, 4], [22, 5], [19, 9], [14, 8]] },
      { look: 'chef', name: 'le cuisinier', cell: [9, 8], sensitivity: 1.1 },
    ],
    securityCameras: [
      { label: 'CAM 0 · HALL', cell: [24, 2], face: 'W', y: 2.6, from: [13, 1], to: [13, 9] },
    ],
  },

  // --- 1er étage -----------------------------------------------------------------
  {
    name: '1er étage',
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
      { type: 'remote', id: 'remote', cell: [13, 3], offset: [0.55, -0.5], y: 0.77 },
      { f: 'plant', cell: [20, 5], offset: [0.5, -0.4] },
      { type: 'stain', cell: [11, 5], size: 1.0 },
    ],
    throwables: [
      { cell: [11, 5], type: 'vase', offset: [0, -0.6] },
      { cell: [16, 8], type: 'bottle' },
      { cell: [7, 2], type: 'mug' },
    ],
    darkRooms: [{ x: [21, 23], z: [1, 3] }],
    monsters: [
      { look: 'bather', name: 'le client de la 103', cell: [12, 5], route: [[6, 5], [23, 5]] },
      { look: 'tourist', name: 'la cliente de la 108', cell: [16, 8], sensitivity: 1.1 },
    ],
    securityCameras: [
      { label: 'CAM 1 · COULOIR', cell: [10, 4], face: 'S', y: 2.6, from: [23, 5], to: [6, 5] },
    ],
  },

  // --- 2e étage ------------------------------------------------------------------
  {
    name: '2e étage',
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
      // La 208 : son coffre s'ouvre à l'heure du réveil, comme le dit le post-it.
      { type: 'safe', id: 'safe', cell: [16, 9], offset: [0.62, -0.6], angle: -90 },
      { type: 'postit', id: 'safePostit', cell: [15, 6], face: 'S', y: 1.45, along: 0.4,
        lines: ['Code du coffre :', 'l\'heure de mon', 'réveil. Comme ça,', 'je l\'oublie pas !'] },
      { f: 'plantTall', cell: [20, 5], offset: [0.5, -0.5] },
      { type: 'stain', cell: [6, 5], size: 1.3 },
    ],
    throwables: [
      { cell: [9, 5], type: 'bottle', offset: [0, 0.6] },
      { cell: [12, 8], type: 'mug' },
      { cell: [18, 2], type: 'vase' },
    ],
    darkRooms: [{ x: [21, 23], z: [1, 3] }],
    monsters: [
      { look: 'maid', name: 'la femme de chambre', cell: [18, 5], route: [[6, 5], [23, 6], [13, 5]] },
      { look: 'bather', name: 'le client de la 206', cell: [12, 8], sensitivity: 1.1 },
    ],
    securityCameras: [
      { label: 'CAM 2 · COULOIR', cell: [10, 4], face: 'S', y: 2.6, from: [23, 5], to: [6, 5] },
    ],
  },

  // --- 3e étage (départ, chambre 304) ----------------------------------------------
  {
    name: '3e étage',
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
      { type: 'flashlight', id: 'flashlight', cell: [9, 7], offset: [-0.5, 0.4], y: 0.77 },
      // La 307 : la caisse à outils du technicien des ascenseurs, et son fusible.
      { f: 'toolbox', cell: [16, 2], offset: [-0.3, 0.4] },
      { type: 'fuse', id: 'fuse', cell: [16, 2], offset: [-0.3, 0.4], y: 0.4 },
      { f: 'ladder', cell: [15, 1], angle: 90, offset: [-0.4, -0.2] },
      { type: 'stain', cell: [14, 5], size: 1.4 },
    ],
    throwables: [
      { cell: [10, 7], type: 'mug', offset: [0.3, 0.2] },
      { cell: [12, 5], type: 'bottle' },
      { cell: [7, 2], type: 'vase' },
      { cell: [19, 8], type: 'bottle' },
    ],
    darkRooms: [{ x: [21, 23], z: [1, 3] }],
    monsters: [
      { look: 'tourist', name: 'le client de la 306', cell: [19, 5], route: [[13, 5], [23, 6]] },
      { look: 'bather', name: 'le client de la 301', cell: [6, 2], sensitivity: 0.9 },
    ],
    securityCameras: [
      { label: 'CAM 3 · COULOIR', cell: [10, 4], face: 'S', y: 2.6, from: [23, 5], to: [6, 5] },
    ],
  },

  // --- 4e étage ------------------------------------------------------------------
  {
    name: '4e étage',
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
      // La clé de la 410, sur le chariot de Nina, dans la lingerie noire.
      { type: 'key', id: 'key410', number: '410', cell: [22, 1], offset: [-0.4, 0.4], y: 0.98 },
      // La 410 : la clé de manœuvre de l'ascenseur (accès au parking).
      { type: 'liftKey', id: 'liftKey', cell: [18, 7], offset: [-0.55, 0.6], y: 0.77 },
      { type: 'stain', cell: [17, 5], size: 1.6 },
      { type: 'stain', cell: [10, 5], size: 0.9 },
    ],
    throwables: [
      { cell: [8, 5], type: 'bottle', offset: [0, -0.6] },
      { cell: [13, 8], type: 'vase' },
      { cell: [10, 2], type: 'mug' },
    ],
    darkRooms: [{ x: [21, 23], z: [1, 3] }],
    monsters: [
      { look: 'groom', name: 'le bagagiste', cell: [10, 5], route: [[6, 5], [23, 6]] },
      { look: 'bather', name: 'la cliente de la 403', cell: [12, 2], sensitivity: 1.1 },
      { look: 'maid', name: 'la gouvernante adjointe', cell: [20, 5], guard: 'W' },
    ],
    securityCameras: [
      { label: 'CAM 4 · COULOIR', cell: [10, 4], face: 'S', y: 2.6, from: [23, 5], to: [6, 5] },
    ],
  },

  // --- 5e étage (suites, local technique) -------------------------------------------
  {
    name: '5e étage',
    label: '5',
    style: 'hotel',
    map: [
      NORTH_WINDOWS,
      '######.....#.....#..#...#',
      '######.....#.....#..#...#',
      '######.....#.....#..#...#',
      '#M##L#F#####F#####F###X##',
      CORRIDOR,
      '#######F##F#####F##X#...#',
      '######..#..#.....#..##EE#',
      '######..#..#.....#..#####',
      '######..#..#.....#..#####',
      SOUTH_WINDOWS,
    ],
    rooms: [
      { number: '501', door: [6, 4], layout: 'suite' },
      { number: '503', door: [12, 4], layout: 'suite' },
      { number: '505', door: [18, 4], layout: 'double' },
      { number: '502', door: [7, 6], layout: 'double' },
      { number: '504', door: [10, 6], layout: 'ravaged' },
      { number: '506', door: [16, 6], layout: 'suite' },
      // Nina s'y est barricadée : on ne l'atteint que par téléphone.
      { number: '508', door: [19, 6], layout: 'twin' },
      { number: null, name: 'Local technique', door: [22, 4], layout: 'technical' },
    ],
    lights: [...corridorLights(['flicker', 'steady', 'dying', 'dying', 'flicker'])],
    props: [
      ...corridorSigns('5').filter((p) => p.type !== 'roomRange' && p.text !== 'LINGERIE'),
      { type: 'roomRange', text: '501 · 508', cell: [6, 6], face: 'N', y: 2.25 },
      { type: 'sign', text: 'LOCAL TECHNIQUE', cell: [21, 4], face: 'S', y: 2.2 },
      { type: 'sign', text: 'PRIVÉ', cell: [23, 4], face: 'S', y: 2.2 },
      { type: 'keypadBox', id: 'techKeypad', cell: [23, 4], face: 'S', y: 1.35 },
      // Local technique : l'armoire électrique de l'ascenseur, à qui il manque un fusible.
      { type: 'panel', id: 'panel', cell: [22, 0], face: 'S', y: 0 },
      { f: 'wireSpool', cell: [21, 3], offset: [-0.2, 0.2] },
      { f: 'worklight', cell: [23, 3], offset: [0.3, 0.3], angle: -140 },
      { f: 'toolbox', cell: [21, 1], offset: [-0.3, -0.2], angle: 30 },
      { f: 'plantTall', cell: [20, 5], offset: [0.5, -0.5] },
      { f: 'candle', cell: [18, 8], offset: [0.6, 0.6] },
      { type: 'stain', cell: [19, 5], size: 1.2 },
    ],
    throwables: [
      { cell: [14, 5], type: 'vase', offset: [0, -0.6] },
      { cell: [8, 2], type: 'bottle' },
      { cell: [14, 8], type: 'bottle' },
    ],
    darkRooms: [{ x: [21, 23], z: [1, 3] }],
    monsters: [
      { look: 'chef', name: 'le chef de rang', cell: [14, 5], route: [[6, 5], [23, 5]] },
      { look: 'tourist', name: 'le client de la 501', cell: [8, 2], sensitivity: 1.2 },
    ],
    securityCameras: [
      { label: 'CAM 5 · COULOIR', cell: [10, 4], face: 'S', y: 2.6, from: [23, 5], to: [6, 5] },
    ],
  },
];

/** Étage de départ : celui dont la carte porte la case S. */
export const START_FLOOR = LEVELS.findIndex((level) => level.map.some((row) => row.includes('S')));
