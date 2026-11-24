# Architecture : ce qui ne doit pas bouger sans raison

Le détail des règles d'architecture, déménagé de `CLAUDE.md`, qui n'en garde que la forme
courte. À lire avant de toucher aux sources de données, à la séparation `game.js` / `story.js`,
au monstre et à sa vue, à la mort, à la sauvegarde, à l'inventaire, à la lampe torche, aux
états de `Game`, aux entrées ou aux langues.

## Langues

- Aucun texte affiché n'est écrit dans le code ni dans la page : il passe par `t(clé)`
  d'`src/i18n.js` (la page, par `data-i18n`), qui lit `src/i18n/<langue>.json` ; les
  répliques, par `src/lines.json`. Une clé manquante, en trop, ou un texte qui n'insère pas les
  mêmes `{valeurs}` que le français fait échouer le démarrage, le message à l'écran. Seuls les
  messages d'erreur des bugs et des données du niveau (modèle absent, invariant violé) restent
  en français, écrits dans le code : le joueur ne les provoque pas.
- La langue se fixe au chargement de la page (préférence enregistrée, sinon celle du
  navigateur si le jeu la parle, sinon le français ; `?lang=en` l'impose sans l'enregistrer)
  et ne change plus : les textures dessinent leurs textes au chargement des modules. Le bouton
  de la langue, en bas de l'écran titre, l'enregistre (préférence du navigateur, commune aux
  profils) et recharge la page. Une partie sauvée se reprend dans une autre langue : la
  sauvegarde ne garde aucun texte (objets pris par `rang:objet`, inventaire sans noms).

## Vendor et serveur

- **Aucune étape de build, aucun serveur de jeu.** Modules ES natifs, three.js r170 servi depuis
  `vendor/` par l'importmap de `index.html`, ses modules d'exemple (`GLTFLoader`, `DRACOLoader`,
  `BufferGeometryUtils`, décodeur Draco, passes de post-traitement `GTAOPass`,
  `UnrealBloomPass` et `OutputPass` avec leur `Pass.js` et leurs shaders, sans
  `EffectComposer`) copiés de la même version dans `vendor/addons/`, tels quels (paquet npm
  `three@0.170.0`). Rien n'y reste que plus rien n'importe.
  Les modules ne se chargent pas en `file://` ; il faut un serveur statique (`./jouer.sh`).

## Une seule source par donnée

- le niveau : `src/levels.js` (cartes ASCII, chambres, `ROOM_LAYOUTS`, `FURNITURE`,
  accessoires, lumières, pièces noires, monstres, caméras). Collisions, chemins A*, son,
  éclairage et rendu en découlent tous ;
- les réglages d'équilibrage : `src/config.js` ;
- les textes affichés : `src/i18n/<langue>.json` (une source par langue, clés à plat ;
  `LANGUAGES` d'`src/i18n.js` les déclare). Les données ne portent que des clés : nom d'un
  étage (`floor.<label>`), d'une pièce (`room.<name>`), panneau (`sign.<sign>`), lieu d'une
  caméra (`camera.place.<place>`), objet (`item.<id>`, `throwable.<sorte>`) ;
- les répliques : `src/lines.json` (lues par le jeu ET par le générateur de voix), une entrée
  par réplique (`who`, `tone`, `via`) avec son texte dans chaque langue (`fr`, `en` : `text`,
  `say`, `pronounce`) ;
- les énigmes tirées à chaque partie : `src/puzzle.js` (code du local technique, que Nina
  dicte en deux nombres, « 22, 30 » ; heure du radio-réveil de la 208, qui ouvre son coffre).
  `drawPuzzle` les tire à l'entrée dans l'hôtel, ou reprend ceux de la partie sauvegardée ;
- les objets portables : `ITEMS` et `roomKey` de `src/inventory.js` (identifiant, icône ; leur
  nom dans la langue du jeu, `itemName`) ; leurs icônes SVG dans `ICONS` de `hud.js`, qui
  refuse une icône inconnue ;
- les pièces se déduisent de la carte (`src/rooms.js`), partagé par le jeu et le vérificateur :
  une pièce est ce qui se trouve derrière sa porte. Une porte entre deux pièces (celle de la
  chambre d'une suite, côté salon) dit de quel côté est sa pièce (`side`) ; elle s'ouvre vers
  elle. Un gabarit d'aménagement déclare sa `size`, que le vérificateur compare à la pièce ;
- les caméras de surveillance déclarent ce qu'elles filment (`place`) ; le libellé à l'écran
  (« CAM 4 · 1ER ÉTAGE · COULOIR ») se compose dans `#installSecurity` avec le nom de l'étage ;
- les modèles 3D : fichiers dans `assets/modeles/` (licences dans `LICENCE.txt`), leur échelle
  et leur orientation dans `FURNITURE`. `models.js` charge ceux que les étages citent.

## Étages

Un par entrée de `LEVELS`, du parking (rang 0) au 5e. Tous sont construits au départ et vivent
en même temps : leurs monstres bougent et entendent les téléphones ; seul l'étage du joueur est
affiché et s'entend (`MonsterView.audible`). Le scénario désigne un étage par son nom court
(`label` : « -1 », « 0 »… « 5 »), jamais par un objet gardé.

## `game.js` fait la mécanique, `story.js` raconte

Interactions, répliques, énigmes et objectifs se branchent dans `story.js` via l'API de `Game`
(`addInteractable`, `addTrigger`, `emitNoise`, `openNote`, `openKeypad`, `openChoice`, `tween`,
`ringPhone`, `answerPhone`, `carry`, `enterCamera`, `plugFlashlight`, `unplugFlashlight`,
`ride`, `restorePower`, `openShutter`, `escape`).

## Le monstre et sa vue

`monster.js` décide (état, ouïe, chemin, repos, démarche) et n'atteint, d'import en import, ni
three.js, ni le canvas, ni le son : il tourne tel quel dans Node (`tools/monde.mjs`, `tests/`).
`monster-view.js` possède le corps, l'animation et le souffle, et fait entendre depuis sa tête
les cris que le monstre lui signale (`onSound`) ; `Game` crée une vue par monstre
(`floor.monsterViews`). Les règles du monde des monstres vivent dans `monster.js`, appelées par
le jeu comme par la simulation : un étage qui vit (`updateMonsters`, avec `keepApart` et le
défonçage des portes, `bashDoors`), un bruit (`emitNoise`), une sonnerie (`phoneRing`), le
contact (`catcherOf`). Une nouvelle règle va là, pas dans `game.js`. Le repos (`resting.js` :
appuis du lit et du siège, avancement du lever ; la hauteur de l'assise, mesurée sur le modèle,
est fournie par `world.js`) et ce qui arrête le passage dans la cage et la gaine (`shafts.js`)
sont purs eux aussi. Un module de logique qui atteindrait le rendu fait échouer
`tests/sans-rendu.test.mjs`.

## Mort et reprise

Le joueur reprend là où il est arrivé sur l'étage (escalier ou ascenseur, `#saveCheckpoint`),
avec ce qu'il porte ; les monstres de l'étage retournent à leur poste. Les étages ne sont pas
reconstruits : portes ouvertes et objets pris le restent.

## Sauvegarde

`save.js`, `Game.saveGame` : automatique à l'arrivée sur un étage, ou depuis la pause. Elle
tient en données simples : étage et position, inventaire, lampe (charge, allumée ou non), état
des portes, courant, rideaux, et ce que `story.js` déclare (`save` / `restore` : drapeaux,
objets pris, par nom stable `rang:objet`, le même dans toutes les langues). Tout nouvel état du
scénario passe par là, sinon il se perd au rechargement. Une sauvegarde illisible est signalée
à l'écran titre, jamais ignorée. Jusqu'à `PROFILE_COUNT` profils de joueur, chacun son nom et
sa partie : l'écran titre (`title-menu.js`) demande qui joue, et `Game.profile` dit dans quel
emplacement on sauve.

## Inventaire

`Inventory` : les objets du scénario (lampe, clés, fusible...) sont à part, à gauche de la
barre, jamais choisis ni limités : ils servent d'eux-mêmes, et celui qu'on utilise pour de bon
(clé dans sa serrure, fusible) sort de l'inventaire. Les objets à lancer ont `INVENTORY.slots`
cases (`bagSlots` avec le sac à dos) ; on lance celui de la case choisie.

## Lampe torche

Sa batterie vit dans `Player` (`battery`, de 0 à 1), ses réglages dans `FLASHLIGHT` de
`config.js`. Elle s'use allumée, dans `ACTIVE_STATES`, et se recharge sur une prise de courant :
`Game.charging` dit sur laquelle elle est branchée, éteinte, tant que le joueur reste à portée
du cordon. Les prises se déclarent dans `levels.js` (`roomSocket` dans un gabarit de chambre,
`socket` sur un mur de l'étage, toutes à `SOCKET_HEIGHT`) et se retrouvent dans
`floor.sockets` ; une dans chaque chambre et chaque local, les autres là où passent les monstres
(hall, bar, parking). Pas de prise dans un couloir ni sur le palier de l'ascenseur : Franck ne
trouve pas ça logique. Le vérificateur exige qu'on les atteigne à pied.

## Machine à états de `Game`

`title`, `play`, `overlay` (note, clavier, choix), `camera`, `cutscene`, `paused`, `dead`,
`won`. Le monde vit dans `ACTIVE_STATES` uniquement. Perdre la capture de la souris dans un de
ces états met en pause.

## Entrées

`input.js` : clavier, souris et manette passent par les mêmes méthodes ; un bouton de manette
est un code (`PadA`, `PadStart`…) qu'on lit avec `consumePressed` / `isDown` à côté des
touches. Toute nouvelle commande a donc son bouton de manette, et les textes qui citent une
touche passent par `Input.label` (ou un `data-device` dans la page). Un code suit l'étiquette
du bouton, pas sa place : sur une manette Nintendo (A/B et X/Y inversés par rapport à la Xbox),
`PadA` est le bouton de droite (`PAD_FAMILIES` d'`input.js`). Le nom d'un bouton n'est jamais
écrit en dur : il vient de `PAD_FAMILIES`, via `data-pad-button` dans la page. À la manette, on
joue sans capture de la souris (`Input.playable`) : Start, la perte du focus de la fenêtre ou
la manette qui se déconnecte mettent en pause.
