# Hôtel Beauséjour

Jeu d'horreur en 3D, jouable dans le navigateur avec three.js, né du moteur de Crunch.
Le pitch, la boucle de jeu, le lancement et le rôle de chaque fichier sont dans `README.md` :
le lire d'abord. Ce fichier-ci donne les règles et les invariants à respecter en le modifiant.

## Langue et ton

- Le jeu se traduit ; le français est la langue de référence, l'anglais la deuxième. En
  français, on tutoie le joueur ; dans toutes les langues, M. Sorel, le gérant, est sarcastique
  et familier, Nina, la gouvernante, a peur. Le nom « Hôtel Beauséjour » ne se traduit pas.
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
- Jamais de tiret cadratin dans le texte affiché (interface, répliques, notes, sous-titres),
  dans aucune langue : reformuler avec deux points, une virgule, un point ou des parenthèses.
- Pas de nappe sonore continue (pluie, souffle, bruit blanc) : Franck la trouve désagréable,
  pas angoissante. La tension vient des sons ponctuels (pas, portes, sonneries, monstres).
  Les bruits lointains de l'hôtel (`#distantEvent` d'`audio.js`, réglés par `DISTANT_SOUNDS` :
  plancher, gonds, pas à l'étage du dessus, tuyauterie, porte qui claque...) ne viennent que
  d'une direction, sans murs comptés ni affaiblissement par la distance, sinon on ne les
  entend plus. Ce ne sont pas des bruits du jeu : les monstres ne les entendent pas, et ils
  attendent qu'aucune réplique ne passe.
- Identifiants du code en anglais, commentaires et documentation en français.
- Commits en français, à l'indicatif (« Ajoute la suite du 5e… »).

## Architecture : ce qui ne doit pas bouger sans raison

- **Aucune étape de build, aucun serveur de jeu.** Modules ES natifs, three.js r170 servi depuis
  `vendor/` par l'importmap de `index.html`, ses modules d'exemple (`GLTFLoader`, `DRACOLoader`,
  `BufferGeometryUtils`, décodeur Draco, passes de post-traitement `GTAOPass`,
  `UnrealBloomPass` et `OutputPass` avec leur `Pass.js` et leurs shaders, sans
  `EffectComposer`) copiés de la même version dans `vendor/addons/`, tels quels (paquet npm
  `three@0.170.0`). Rien n'y reste que plus rien n'importe.
  Les modules ne se chargent pas en `file://` ; il faut un serveur statique (`./jouer.sh`).
- **Une seule source par donnée** :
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
- **Étages** : un par entrée de `LEVELS`, du parking (rang 0) au 5e. Tous sont construits au
  départ et vivent en même temps : leurs monstres bougent et entendent les téléphones ; seul
  l'étage du joueur est affiché et s'entend (`MonsterView.audible`). Le scénario désigne un étage par
  son nom court (`label` : « -1 », « 0 »… « 5 »), jamais par un objet gardé.
- **`game.js` fait la mécanique, `story.js` raconte.** Interactions, répliques, énigmes et
  objectifs se branchent dans `story.js` via l'API de `Game` (`addInteractable`, `addTrigger`,
  `emitNoise`, `openNote`, `openKeypad`, `openChoice`, `tween`, `ringPhone`, `answerPhone`, `carry`, `enterCamera`,
  `plugFlashlight`, `unplugFlashlight`, `ride`, `restorePower`, `openShutter`, `escape`).
- **Le monstre et sa vue.** `monster.js` décide (état, ouïe, chemin, repos, démarche) et
  n'atteint, d'import en import, ni three.js, ni le canvas, ni le son : il tourne tel quel dans
  Node (`tools/monde.mjs`, `tests/`). `monster-view.js` possède le corps, l'animation et le
  souffle, et fait entendre depuis sa tête les cris que le monstre lui signale (`onSound`) ;
  `Game` crée une vue par monstre (`floor.monsterViews`). Les règles du monde des monstres
  vivent dans `monster.js`, appelées par le jeu comme par la simulation : un étage qui vit
  (`updateMonsters`, avec `keepApart` et le défonçage des portes, `bashDoors`), un bruit
  (`emitNoise`), une sonnerie (`phoneRing`), le contact (`catcherOf`). Une nouvelle règle va
  là, pas dans `game.js`. Le repos (`resting.js` : appuis du lit et du siège, avancement du
  lever ; la hauteur de l'assise, mesurée sur le modèle, est fournie par `world.js`) et ce qui
  arrête le passage dans la cage et la gaine (`shafts.js`) sont purs eux aussi. Un module de
  logique qui atteindrait le rendu fait échouer `tests/sans-rendu.test.mjs`.
- **Mort et reprise** : le joueur reprend là où il est arrivé sur l'étage (escalier ou
  ascenseur, `#saveCheckpoint`), avec ce qu'il porte ; les monstres de l'étage retournent à leur
  poste. Les étages ne sont pas reconstruits : portes ouvertes et objets pris le restent.
- **Sauvegarde** (`save.js`, `Game.saveGame`) : automatique à l'arrivée sur un étage, ou depuis
  la pause. Elle tient en données simples : étage et position, inventaire, lampe (charge,
  allumée ou non), état des portes, courant, rideaux, et ce que `story.js` déclare (`save` / `restore` : drapeaux, objets pris,
  par nom stable `rang:objet`, le même dans toutes les langues). Tout nouvel état du scénario passe par là, sinon il se perd
  au rechargement. Une sauvegarde illisible est signalée à l'écran titre, jamais ignorée.
  Jusqu'à `PROFILE_COUNT` profils de joueur, chacun son nom et sa partie : l'écran titre
  (`title-menu.js`) demande qui joue, et `Game.profile` dit dans quel emplacement on sauve.
- **Inventaire** (`Inventory`) : les objets du scénario (lampe, clés, fusible...) sont à part,
  à gauche de la barre, jamais choisis ni limités : ils servent d'eux-mêmes, et celui qu'on
  utilise pour de bon (clé dans sa serrure, fusible) sort de l'inventaire. Les objets à lancer
  ont `INVENTORY.slots` cases (`bagSlots` avec le sac à dos) ; on lance celui de la case choisie.
- **Lampe torche** : sa batterie vit dans `Player` (`battery`, de 0 à 1), ses réglages dans
  `FLASHLIGHT` de `config.js`. Elle s'use allumée, dans `ACTIVE_STATES`, et se recharge sur une
  prise de courant : `Game.charging` dit sur laquelle elle est branchée, éteinte, tant que le
  joueur reste à portée du cordon. Les prises se déclarent dans `levels.js` (`roomSocket` dans
  un gabarit de chambre, `socket` sur un mur de l'étage, toutes à `SOCKET_HEIGHT`) et se
  retrouvent dans `floor.sockets` ; une dans chaque chambre et chaque local, les autres là où
  passent les monstres (hall, bar, parking). Pas de prise dans un couloir ni sur le palier de
  l'ascenseur : Franck ne trouve pas ça logique. Le vérificateur exige qu'on les atteigne à pied.
- **Machine à états de `Game`** : `title`, `play`, `overlay` (note, clavier, choix), `camera`,
  `cutscene`, `paused`, `dead`, `won`. Le monde vit dans `ACTIVE_STATES` uniquement.
  Perdre la capture de la souris dans un de ces états met en pause.
- **Entrées** (`input.js`) : clavier, souris et manette passent par les mêmes méthodes ; un
  bouton de manette est un code (`PadA`, `PadStart`…) qu'on lit avec `consumePressed` /
  `isDown` à côté des touches. Toute nouvelle commande a donc son bouton de manette, et les
  textes qui citent une touche passent par `Input.label` (ou un `data-device` dans la page).
  Un code suit l'étiquette du bouton, pas sa place : sur une manette Nintendo (A/B et X/Y
  inversés par rapport à la Xbox), `PadA` est le bouton de droite (`PAD_FAMILIES` d'`input.js`).
  Le nom d'un bouton n'est jamais écrit en dur : il vient de `PAD_FAMILIES`, via
  `data-pad-button` dans la page.
  À la manette, on joue sans capture de la souris (`Input.playable`) : Start, la perte du
  focus de la fenêtre ou la manette qui se déconnecte mettent en pause.

## L'escalier

- La cage (cases L, A, B, M) occupe les mêmes cases à tous les étages ; chaque étage dessine la
  cage entière avec ses voisins (`stairs.js`), à leur hauteur relative. La volée A monte d'un
  demi-étage jusqu'au palier intermédiaire de l'étage du dessus ; franchir la limite A → M fait
  passer le joueur sur la carte de cet étage, à la même hauteur absolue (`#takeStairs`). Aucun
  personnage ne franchit cette limite (`isStairPortal`, `Grid.canStep`).
- Changer d'étage ne doit jamais recompiler de shader : la scène a exactement
  `LIGHTS_PER_FLOOR` lumières ponctuelles, que se partagent les lampes de l'étage affiché
  (`illuminate` de `lighting.js` ; un étage a au plus autant de lampes), et les programmes
  sont compilés étage par étage au chargement.
- On redescend en passant du palier intermédiaire (M) à la volée montante (A) de la carte : tout
  étage qui a des M garde donc les mêmes cases A que l'étage du dessous, même le dernier, dont la
  volée vers le toit est fermée côté palier par une grille (`roofGate`). Seule la volée
  descendante du parking est murée (#) ; celle du rez-de-chaussée vers le parking est bouchée
  par des meubles (accessoires solides). Le vérificateur contrôle ces règles.

## Invariants de gameplay

1. Les monstres sont aveugles : ils ne connaissent **jamais** la position du joueur, seulement
   celle du bruit qu'ils suivent (`Monster.hear`) : de deux bruits, le plus fort pour eux (portée
   sur distance, murs compris), tant que son souvenir ne s'est pas effacé : il reste entier
   `MONSTER.noiseFade` s, puis disparaît. Plus long que l'intervalle des sonneries, il fait
   qu'un téléphone qui sonne près d'un monstre couvre la porte qu'on referme sur lui.
   Pas de détection par la vue ni par la
   distance, sauf le contact (`MONSTER.catchDistance`), qui tue. Ils ont un corps de rayon
   `WALKER_RADIUS`, qui ne mord jamais sur un mur, un battant fermé ni le décor (`resolveCircle`
   à chaque pas de `PathWalker`, même hors de l'axe) : deux monstres ne se chevauchent pas
   (`keepApart`), et celui qui ne peut atteindre sa dernière case, occupée par un autre,
   s'arrête à côté. Leurs chemins suivent
   l'axe des cases : deux qui se font face serrent chacun leur droite (`PASSING`, `lane` de
   `PathWalker`), hors des portes et de l'escalier, pour se croiser dans un couloir d'une case.
   Si le passage est vraiment trop étroit, celui qui piétine le premier (`MONSTER.stuck`) fait
   demi-tour : sa ronde à rebours, ou une case atteignable derrière lui ; il abandonne alors
   le bruit qu'il suivait. Ses voisins repartent de zéro pour juger s'ils avancent, pour ne
   pas céder à leur tour (`yielded`, traité par `keepApart`).
2. Chaque mur traversé divise un bruit par 3 (`WALL_DAMPING`) sans jamais l'arrêter : sa portée
   pour les monstres, son volume pour le joueur. Seule exception voulue : la sonnerie d'un
   téléphone porte à `PHONE.radius` mètres à travers les murs (`throughWalls`), sur l'étage du
   téléphone. Le mobilier ne bloque ni le son ni la vue. Une porte fermée compte comme un mur,
   mais à son seul battant, au milieu de l'embrasure de 2 m (`solidBox`, `wallsBetween` de
   `grid.js`) : on se tient dans l'embrasure d'un côté ou de l'autre, et un contact à travers
   elle ne tue pas. Son état vit dans la grille (`Grid.setDoorClosed`, `unlock`). Un monstre ne défonce une porte
   fermée que s'il accourt vers un bruit et qu'elle est sur son chemin (`Monster.hunting`) ;
   jamais une porte verrouillée. En ronde, il ne passe que par les portes ouvertes
   (`Monster.roamable`) : une porte fermée devant lui le fait repartir ailleurs. Dans
   l'embrasure d'une porte fermée (refermée sur lui, ou un voisin l'y a poussé), il reste de son
   côté du battant : ses chemins partent de la case de ce côté (`PathWalker.goTo`), et s'il
   accourt vers un bruit de l'autre côté, il repasse par la porte et la défonce.
3. Tout ce que le joueur doit atteindre reste accessible à pied, et un monstre qui accourt vers
   un téléphone trouve un chemin. Après toute modification d'une carte, d'un aménagement ou d'un
   meuble : `node tools/verifier-niveaux.mjs` (Node 22 ou plus). Il lit les empreintes des
   modèles dans leurs fichiers GLB, comme le jeu. La 508 (Nina) ne s'ouvre jamais : seul le
   téléphone la joint. Chaque étage doit être d'un seul tenant depuis l'escalier : un meuble qui
   mord sur l'axe d'un couloir (à moins de `WALKER_RADIUS`) le coupe pour les monstres, même si
   le joueur, lui, passe. Même règle dans une pièce meublée : les axes des cases restent libres
   jusqu'au téléphone. Enfin, aucune empreinte de meuble ne mord sur un mur (le vérificateur
   compare toute l'empreinte aux cases pleines, à 5 cm près).
4. Une modale ne se ferme que par ses touches (note : E ou Espace, A ou B à la manette ;
   clavier : E ou B, ou Entrée / Y sur un code accepté ; choix, comme le panneau des étages de
   l'ascenseur : E ou B, ou Entrée / Espace / A sur un bouton), jamais par un clic ailleurs.
5. Une seule réplique parle à la fois : `voice.js` attend la fin réelle de la lecture. Une
   réplique `essential` (le code de Nina) n'est jamais abandonnée : coupée, elle reprend
   depuis son début.
6. Un monstre au repos (`asleep` dans un lit, `seated` sur un siège ; `RESTING` de `config.js`,
   états `rest`, `stir`, `rise`, `settle` de `monster.js`) se repose sur le meuble le plus
   proche de sa case : un lit (`bed` de `FURNITURE`) ou un siège (`seat` : `front`, il s'en
   lève par devant ; `side`, il en descend sur le côté, comme d'un tabouret de bar). Il se met
   debout à 35 cm du bord du meuble, et ce point doit tomber dans sa case, qui doit rester
   franchissable (son centre à plus de `WALKER_RADIUS` de tout meuble) : le bord avant d'un
   canapé s'arrête donc à 30 cm au moins du centre de la case où l'on se lève, et la table
   basse aussi. Sinon le jeu refuse de démarrer, le nom du monstre dans le message. Assis, il a
   les pieds au sol : la pente de ses cuisses se règle sur la hauteur de l'assise, mesurée sur
   le modèle là où il pose le bassin (`topAt` de `world.js`, `edgePose` de `characters.js`).
   Sur un tabouret (`side`), il est accoudé au comptoir qui lui fait face, le premier meuble
   devant le siège (`counterAhead` de `resting.js`) : son bord à 60 cm au plus du milieu du
   tabouret, sinon le jeu refuse de démarrer (45 cm au bar : les genoux ne le touchent pas),
   son plateau au haut de son empreinte. Le buste se penche de ce qu'il faut, coudes et mains
   restent fixés au plateau (`restArmsOnCounter`), et pour se lever il en retire d'abord les
   bras : rien ne passe dans le comptoir.

## Rendu : les normes

Le projet est un essai, mais il doit servir de base à un vrai jeu : ces normes valent pour la
suite. La méthode, les valeurs éprouvées et les leviers de performance : `docs/graphismes.md`.
Le bilan du chantier et ce qu'un prochain jeu doit poser dès le premier jour (budget
d'images et mesure, monde découpé en pièces, matières déclarées, modèles) :
`docs/partir-de-cette-base.md`.

- **Matériaux** : tout matériau éclairé est physique (`MeshStandardMaterial`) et naît dans
  `materials.js` (`material`, `flat`), avec une finition de `FINISH` (`matte`, `satin`,
  `varnished`, `polished`, `steel`, `chrome`, `brass`). Aucun autre module n'en crée, jamais de
  `MeshLambertMaterial`, pas de rugosité écrite à la main dans un module de décor. Ce qui
  émet sa lumière (ampoules, voyants, écrans) reste un `MeshBasicMaterial`.
- **Textures** : chacune déclare sa matière par `surface` (`{ finish, relief, clamp }`, dans
  `canvasTexture` ou `imageTexture`) ; `material({ map })` la lit. Le relief est une carte de
  normales tirée du dessin (la clarté tient lieu de hauteur).
- **Post-traitement** (`postprocess.js`, chaîne tenue à la main, sans `EffectComposer`) : la
  scène ne se dessine jamais droit sur l'écran. Elle est rendue une seule fois, en haute
  dynamique, dans `post.sceneTarget`, puis l'occlusion ambiante (qui lit sa profondeur, à
  demi-résolution, sans redessiner la scène), le bloom et une compression neutre des hautes
  lumières (`NeutralToneMapping`, qui laisse intactes les teintes réglées par `matchColor`).
  Seul ce qui dépasse le blanc rayonne : on rend une source plus lumineuse, on ne baisse pas
  le seuil du bloom. Un objet transparent qui ne doit pas compter dans l'occlusion n'écrit pas
  la profondeur (`depthWrite: false`). Rien d'autre que la scène ne se dessine dans
  `sceneTarget`, multi-échantillonnée (chaque rendu de plus y refait la résolution de tous
  ses échantillons) : les effets travaillent dans `post.workTarget`, sans anticrénelage.
  Réglages dans `RENDER` de `config.js`.
- **Ombres** : la torche quand elle éclaire (`Player.requestFlashlightShadow`, demandée avant
  chaque rendu par `Game.#showOnly` ; éteinte, son ombre n'est pas refaite), et les
  `RENDER.lampShadows.count` lampes les plus proches de l'œil.
  Le moteur ne les calcule qu'une fois par rendu (`shadowMap.autoUpdate` coupé : tout nouveau
  rendu de la scène qui en a besoin pose `shadowMap.needsUpdate`), et une ombre de lampe n'est
  refaite que si sa lumière change de lampe ou si quelque chose bouge à sa portée
  (`illuminate`, objets mobiles dressés par `Game.#motionOf` ; un monstre n'y compte que s'il
  s'est déplacé, son ombre reste figée quand il remue sur place). Tout nouvel objet qui bouge
  seul s'y déclare ; une animation du scénario passe par `game.tween` (pendant une animation,
  toutes les ombres sont refaites).
- **Cadence et résolution** (`resolution.js`) : le jeu tient `RENDER.resolution.target` images
  par seconde (60), quitte à rendre moins de pixels. Le rendu compte au plus
  `RENDER.resolution.pixels` pixels, sans dépasser `MAX_PIXEL_RATIO` ni la densité de l'écran,
  et un régulateur choisit un cran de `steps`. Il juge par fenêtres d'une seconde de jeu : trop
  lent deux fenêtres de suite, il descend d'un cran, et remonte aussitôt si la descente n'a
  pas rapporté d'images (écran à 50 Hz, navigateur bridé, processeur : la résolution n'y est
  pour rien, et la cadence atteinte devient le plafond qu'il vise) ; il ne remonte d'un cran que si la carte graphique y tiendrait avec de la marge
  (`gpu-timer.js` mesure son temps par image quand le navigateur le permet), et un mouvement
  qui a échoué n'est retenté qu'après un délai qui double (un cran qui, retenté, tient la
  cadence efface son ardoise). Logique pure, prouvée par
  `tests/regulateur.test.mjs`. Une seule fonction redimensionne (`Game.#resize`). Une taille
  en pixels du rendu se rapporte à la hauteur du canvas.
- **Rien ne se prépare en pleine partie** : `Game.#warmUp` rend chaque étage en entier une
  fois au chargement, pièces fermées, objets cachés et ombres compris. Chaque programme est
  compilé, chaque texture et chaque géométrie est sur la carte, chaque matrice est calculée
  avant la partie : sinon ces coûts tombent au premier regard (des images de 40 à 100 ms).
  Un objet que le scénario montre plus tard se construit donc au chargement, caché dans son
  étage ; ce qui naît en cours de partie (objet lancé, débris) reprend des matériaux partagés.
- Un shader écrit à la main (la poussière) écrit dans une image linéaire, pas dans l'écran.
- **Architecture** : ce qui a une épaisseur est un volume, pas un dessin sur le mur. `trim.js`
  pose plinthe, lambris, cimaise et corniche (chemin de câbles au parking) le long de chaque
  face de mur, d'après la carte seule. Un objet fixé au mur tient entre la cimaise (0,985 m)
  et la corniche (2,84 m).

## Rendu : pièges connus

- Lampes et lumières sont deux choses. Une lampe d'étage (`Lamp` de `lighting.js` : plafonnier,
  cabine d'ascenseur) n'a pas de lumière à elle : `illuminate(étage, œil, mouvement)` fait jouer les lampes
  de l'étage affiché par les lumières de la scène, à chaque image. Les plus proches de l'œil
  projettent des ombres ; les autres traverseraient les murs : `lighting.js` découpe donc
  chaque étage en zones (pièces séparées par des murs ou des portes) et n'éclaire un point
  que par les lampes de sa zone, ombre ou pas. La lumière d'ambiance (et ses reflets,
  `buildReflections`) ne porte pas dans les `darkRooms`. Tout objet ajouté en cours de partie
  passe par `applyZones` (objets lancés, débris, clé du coffre). Seule la lampe torche (un
  projecteur) échappe au masque.
- Allumer ou éteindre une lampe se fait par son intensité (`Lamp.intensity`), jamais en
  ajoutant ou retirant une lumière de la scène : leur nombre est fixe.
- Un groupe caché ne tient pas les matrices de ses objets (`SleepingGroup` de `world.js` :
  le groupe de chaque étage et de chaque pièce), sinon three.js recompose à chaque rendu
  celles des objets des sept étages. La position d'un objet dans le monde se lit donc par
  `getWorldPosition`, qui remonte les parents, jamais dans `matrixWorld` s'il peut être caché.
- Les murs, seuls maillages instanciés, ont leurs propres matériaux d'ombre (`WALL_SHADOW` de
  `world.js`). Avec celui que three.js partage entre tous les objets, chaque passe d'ombre
  changeait de programme en passant des murs au reste, et en recompilait en pleine partie. Un
  autre maillage instancié qui projette une ombre doit avoir les siens.
- Le correctif de la boucle des lumières ponctuelles (`LIGHTS_BEGIN` de `lighting.js`) saute
  une lumière d'une autre zone ou hors de portée (ni ombre ni modèle physique). Si three.js
  change ce code, `patch` fait échouer le démarrage : on adapte le correctif, on ne le retire pas.
- Le mobilier d'une chambre déclarée (gabarit de `ROOM_LAYOUTS`) vit dans le groupe de sa
  pièce (`room.group`, transformation identité : on y pose en coordonnées du monde), dessiné
  seulement si l'œil est dans la pièce ou sur un de ses seuils, ou si une porte qui touche ses
  cases est entrouverte (`cullRooms` de `world.js`, pour l'œil de chaque vue). Ce qui doit se
  voir porte fermée va dans `level.props`, qui restent dans le groupe de l'étage. Le rayon de
  visée ne tient pas compte de la visibilité : un objet caché reste derrière sa porte.
- Pas de look low poly ni rétro pixelisé (c'était celui de Crunch) : rendu à la densité de
  l'écran dans la limite du budget de pixels, anticrénelé, et des textures aussi riches que
  possible. Le régulateur ne baisse la résolution que si la machine ne suit pas.
- Effets d'ambiance, tous visuels, réglés dans `ATMOSPHERE` de `config.js` : poussière en
  suspension (`atmosphere.js`, des points qui suivent l'œil et ne brillent que dans le faisceau
  de la torche ou près d'un plafonnier allumé de la même zone), halo des ampoules allumées
  (`lights.js`, opacité liée à `setLit`), lampe qui grésille au passage d'un monstre (`disturb`,
  même sous courant ; le monstre ne voit toujours rien), souffle de la caméra à l'arrêt qui
  s'accélère avec la peur (`player.js`). La poussière est masquée pendant le rendu des caméras
  de surveillance. Pas de grain ni de bruit d'image en jeu (Franck n'en veut pas) : le grain et
  le balayage sont réservés à la vue des caméras.
- La caméra de surveillance peut filmer un autre étage : on affiche cet étage (et ses zones)
  le temps du rendu, en « vision nocturne » (`setNightVision` : elle voit aussi dans les pièces
  noires), puis on rend l'étage du joueur.
- Les textures se dessinent sur canvas (`textures.js`) à partir d'images générées par l'API
  image d'OpenAI (outil `~/projets/ImageGen`, `--quality high`) qui donnent la matière : laine,
  marbre, bois, plâtre, béton, damas, portes, tableaux, vue de la ville. Chaque image est un WebP
  de `assets/textures/` (rangé par `tools/convertir-texture.py`), son prompt dans
  `assets/textures/prompts/<nom>.md`, son nom dans `IMAGE_NAMES`. Elles se chargent
  (`loadImages`) avant l'import de `game.js`, dont les modules dessinent leurs matériaux dès
  leur chargement ; une image qui ne charge pas fait échouer le démarrage.
  Le canvas garde ce qui doit varier ou se raccorder : joints, lames, damier, cimaise, taches,
  usure, et tout le texte (contenu tiré à chaque partie compris). `matchColor` ramène chaque
  matière à la couleur réglée de sa surface : les images sortent plus claires que l'éclairage
  du jeu ne le veut. Une image qui se répète (sol, mur, plafond) doit se raccorder sur ses bords
  (« seamless tileable » dans le prompt, vérifié en 2 × 2) et ne rien porter de reconnaissable.
  Sol et plafond : une texture de 2 m par case, `SURFACE_VARIANTS` variantes par revêtement
  (mêmes matières, taches différentes), partagées par tous les étages, la case en tire une au
  hasard ; des marbrures douces passent d'une case à l'autre par la teinte des coins
  (`cornerTints`). La moquette des couloirs a sa frise le long des murs (`carpetBorders`).
  Textures filtrées en douceur (mipmaps, anisotropie), à `detail` pixels de canvas par unité,
  jamais de `NearestFilter`. Les textures de texte gardent `detail: 1` (le post-it du coffre,
  la feuille « HORS SERVICE ») ; le cadran du radio-réveil a son propre canvas.
- Un objet posé à plat (tapis) se surélève d'un centimètre, sinon il scintille avec le sol.
  Même piège entre deux pièces d'un meuble fait maison : deux faces au même niveau (le bout
  d'un montant à fleur d'un plateau) scintillent ; décaler l'une d'un ou deux centimètres.
- Les portes de l'ascenseur (`elevator.js`) : une baie de `OPENING` m entre deux piédroits
  fixes, qui bloquent tout le monde (obstacles de la grille) ; ouverts, les vantaux s'enfoncent
  dans les murs pleins de part et d'autre de la cabine (le vérificateur les exige).
- Une porte ouverte pivote d'un peu moins d'un angle droit (`DOOR_SWING`) : au-delà, son
  battant s'enfonce dans le mur de l'embrasure. Toute porte s'ouvre vers l'intérieur de sa
  pièce : la chambre déclarée, sinon le plus petit des deux espaces qu'elle sépare (cage
  d'escalier, bureau ; `innerSide` de `world.js`). Un meuble posé contre le mur de la porte
  doit laisser la place au battant (1,8 m de long). On ne peut pas fermer une porte quand on
  se tient sur le passage de son battant (`Door.obstructs`), partout ailleurs si.

## Modèles 3D

- Sources, dans l'ordre : 3DGarden (serveur MCP `3dgarden`), 3dassets.dev (MCP `3dassets`,
  CC0), puis Poly Pizza, appelée avec `curl` (clé de Franck dans `~/.config/polypizza/cle`, hors
  du dépôt : la lire au moment de la requête, ne jamais l'afficher ni l'écrire ailleurs ;
  `License=1` pour le CC0). Tout nouveau modèle est cité dans `assets/modeles/LICENCE.txt`.
- Ajouter un meuble : le GLB dans `assets/modeles/<identifiant>.glb`, une entrée dans
  `FURNITURE` (`node tools/mesurer-modeles.mjs <identifiant>` pour l'échelle ; `turn` pour que sa
  face avant regarde +z), puis `node tools/verifier-niveaux.mjs` et un coup d'œil en jeu.
- Le mobilier vient des kits réalistes de 3dassets.dev (« Haunted House and Ghost Hunting
  Kit », « Hotel and Resort Operations », « Bedroom and Living Room Furniture », « Car Park and
  Road Vehicle Fleet »…) : formes soignées, taille réelle, face avant vers +z (échelle proche
  de 1, `turn` nul), matériaux nommés par rôle et réglés. 3DGarden et Poly Pizza sont low poly :
  ce n'est plus le rendu du jeu. Restent à remplacer : `car-wreck`, `debris`,
  `grandfather-clock`, `portable-lamp`.
- `models.js` garde les matériaux physiques des fichiers et les accorde à l'hôtel : reteinte
  par modèle et par nom de matériau (`RECOLOR`, les kits sont plus clairs et plus modernes que
  lui), métal plafonné (`MAX_METALNESS`), verre en simple transparence (la transmission d'un
  fichier coûterait un rendu de plus par image), finition satinée pour les modèles qui n'en
  décrivent aucune (`UNTUNED`). Un matériau non éclairé, ou un nom de `RECOLOR` absent du
  fichier, fait échouer le chargement.
- Ces modèles ont des positions quantifiées (`KHR_mesh_quantization`) : `tools/glb.mjs` les
  lit. Ce qu'on pose sur un meuble se pose sur son vrai plateau, pas sur le haut de sa boîte :
  le plateau d'un comptoir ne couvre que le côté client, le dessus d'un chariot est sous ses
  montants. `FURNITURE` note les hauteurs des plateaux ; pour un cas douteux, sonder le
  modèle posé (un rayon vers le bas, depuis la console).
- Posé, un modèle est centré sur son empreinte au sol et debout sur le bas de sa boîte
  englobante (`placeModel` de `world.js`), quelle que soit l'origine de son fichier. Le `y`
  d'une déclaration s'y ajoute (un tapis, une télé sur un bureau).
- Un objet posé en hauteur (`y` entre 0,3 et 1,3 m, sans `face`) doit avoir un meuble dessous,
  et un objet à lancer posé au sol ne touche aucun meuble : le vérificateur contrôle les deux.
  Un objet de chambre fixé au mur à ces hauteurs (une prise) se déclare dans `WALL_MOUNTED`
  du vérificateur.
  Pour poser un objet sur un meuble, viser son plateau (`node tools/mesurer-modeles.mjs` donne
  la hauteur ; `y` = hauteur × échelle) ; un objet posé (`y` ou `offset`) n'est pas éparpillé
  au hasard (`THROW.scatter`).
- Un modèle qui ne charge pas fait échouer le démarrage, son nom dans le message. Jamais de
  modèle de remplacement fait maison ni d'objet qu'on saute en silence : ça cacherait l'erreur.
  Plus largement, un objet que le scénario attend (accessoire avec `id`) et qui manque doit
  planter, pas être ignoré.

## Son : les normes

Le fil audio du navigateur n'a ni la priorité ni le budget du rendu : un graphe qui grossit
s'entend (le son saute). Les mesures et la méthode : `docs/son.md`.

- **Un son ponctuel se débranche quand il s'est tu.** Toute source passe par `launch`
  d'`audio.js`, toute chaîne partagée par plusieurs sources (sortie placée, saturation, bus)
  par `chain` : la dernière source finie, la chaîne se débranche. Jamais de `source.start()`
  nu : laissé branché, un son fini coûte au fil audio jusqu'au passage du ramasse-miettes.
- **Un souffle par monstre qu'on entend**, pas plus (`MonsterView.#breathe`) : un son continu
  coûte autant muet qu'audible. Tout nouveau son continu suit la même règle.
- **Une saturation rend zéro pour zéro** (`distortionCurve` : courbe impaire, nombre impair de
  points). Sinon le nœud émet une tension continue même sans entrée, qui s'ajoute à chaque son.
- **On n'écrit dans un AudioParam que ce qui change** (souffles, auditeur, néon), pas à chaque
  image.
- **Tampon de sortie** : `AUDIO.latency` de `config.js`, plus long que celui par défaut, parce
  que le fil audio de Chrome n'a pas de priorité temps réel sous Linux.

## Voix

La méthode et ses mesures : `docs/voix.md` (retour d'expérience de Crunch).

- Générées hors ligne sur GPU NVIDIA par `./tools/generer-voix.sh` (toutes les langues, ou
  celles données : `fr`, `en`), un moteur par langue, chacun dans son environnement hors du
  dépôt (leurs versions de transformers s'excluent) :
  - français : Chatterbox Multilingual (`tools/generer_voix.py`), environnement (~6,5 Go)
    partagé avec Crunch dans `~/.cache/crunch-chatterbox` ;
  - anglais : Qwen3-TTS 1.7B (`tools/generer_voix_qwen.py`), environnement dans
    `~/.cache/qwen3-tts` (~6,3 Go, plus 4,3 Go par modèle).
  Ce qu'ils partagent (répliques d'une langue, découpage, contrôles, encodage, manifeste) est
  dans `tools/voix_commun.py`, qui ne dépend d'aucun moteur : une modification qui y touche ne
  doit changer aucune signature française (sinon tout le français est refait).
  À relancer après toute modification de `src/lines.json` ; seules les répliques modifiées sont
  refaites. Les MP3 et leur `manifest.json` sont versionnés, une langue par dossier
  (`assets/voix/<langue>/`).
- Personnages, en français (`VOICES` de `tools/generer_voix.py`) : `sorel` (timbre Piper
  `fr_FR-tom-medium`, plus grave) et `nina` (`fr_FR-siwis-medium`). Tons dans `TONES`.
- En anglais (`CHARACTERS`, `TONES` de `tools/generer_voix_qwen.py`) : VoiceDesign invente une
  voix par personnage et par ton d'après sa description, Base la clone pour chaque réplique.
  Jamais VoiceDesign seul : il change de voix à chaque appel. La référence d'un ton est choisie
  parmi plusieurs graines : la plus proche du registre du personnage pour son ton d'ancrage
  (premier de `TONES_OF`), la plus proche de la voix de l'ancrage pour les autres. Une question
  anglaise qui commence par un mot interrogatif (« Who's there? ») descend : elle n'a pas à
  monter.
- Tout passe par un filtre téléphonique, quelle que soit la langue ; une réplique `via: 'pa'`
  vient des haut-parleurs, annoncée par un carillon.
- Sans enregistrement à jour, une réplique retombe sur la synthèse vocale du navigateur, dans
  la langue du jeu (`utterance.lang`).
- Une phrase dont une partie est tirée à chaque partie se dit d'une traite, en plusieurs
  enregistrements enchaînés : `Voice.say` prend alors un tableau de répliques (un seul
  sous-titre, une pause de virgule entre elles, `BREATH`, sans grésillement). Le code de Nina :
  `codeStart<paire>` (« Le code de la porte, c'est 60, », la virgule finale laisse la voix en
  suspens) puis `code<paire>` (« 64. »). On coupe la phrase là où une pause est naturelle, et
  on n'enregistre jamais un nombre seul précédé d'une amorce qui finit par un point. En
  anglais, même découpage : « The door code is twenty-two, » puis « Thirty. » (« zero five »
  pour une paire qui commence par zéro).
- Le générateur rejette une prise où Whisper entend plus que le texte (`added_speech` : la
  fin d'une phrase redite, « … de nuit ? De nuit. », que la fidélité seule laissait passer).
- Un mot que la synthèse prononce mal s'écrit en graphie phonétique dans `say` (le texte lu, par
  le générateur comme par la synthèse du navigateur), le sous-titre restant `text`, et un
  `pronounce` impose le son : « Beauséjour » se lit « Beausséjour » (`b o s [eɛ] ʒ`), jamais
  « Beauzéjour ».

## Vérifier une modification

Les outils de `tools/` (Node 22, sans dépendance, Chrome sans interface) : leur mode d'emploi,
leur lecture et leurs limites sont dans `docs/outils.md`. Chacun sort en erreur, message en
clair, quand ce qu'il vérifie ne tient pas ou qu'il ne peut pas conclure. Après :

- une règle du monde des monstres (`monster.js`, `walker.js`, `grid.js`, `resting.js`, `shafts.js`,
  réglages `MONSTER`, `MONSTER_GAITS`, `RESTING`, `PASSING`, `WALL_DAMPING`, `PHONE`, `NOISE`) :
  `node --test`, les tests des invariants de ce fichier (chacun cite la règle qu'il prouve ;
  un écart connu, à trancher, s'affiche `# TODO` sans faire échouer), puis `node tools/jouer-partie.mjs`.
  Un test qui casse dit qu'une règle écrite ne tient plus : on corrige le code, ou on change
  la règle ici avec le test, jamais le test seul ;
- une carte, un aménagement, un meuble, un accessoire : `node tools/verifier-niveaux.mjs`
  (« Tout est accessible. »), `node --test` (la longue simulation de chaque étage), puis
  `node tools/jouer-partie.mjs` ;
- le scénario, une interaction, une énigme, un objectif (`story.js`, `puzzle.js`, `game.js`) :
  `node tools/jouer-partie.mjs`, le robot qui joue la partie du réveil à la sortie (« Partie
  gagnée ») ;
- un texte affiché, une traduction, une réplique (`src/i18n/`, `index.html`, `lines.json`) :
  `node tools/jouer-partie.mjs` dans chaque langue (`--langue en`), et
  `node tools/capturer.mjs --langue en` pour les textes du décor (rien ne doit déborder) ;
- le moteur de son (`audio.js`) : `node tools/comparer-son.mjs` (copie de travail contre
  `HEAD`, la même partition rendue hors temps réel et comparée échantillon par échantillon),
  puis `node tools/mesurer-son.mjs` (ce que le graphe coûte au fil audio, ce que laissent les
  sons finis, la tension continue) ;
- un changement de rendu censé ne rien changer à l'image : `node tools/comparer-rendu.mjs`
  (copie de travail contre `HEAD`, pixel à pixel, hasard à graine fixe : écart 0 attendu) ;
- tout changement de rendu, et avant de conclure sur la fluidité : `node tools/mesurer-rendu.mjs`
  sur la vraie carte graphique (`--json` avant et après, `--budget 16.6`). Jamais de mesure
  en rendu logiciel : l'outil la refuse. La fluidité se juge dans la vraie boucle :
  `node tools/mesurer-partie.mjs` (une vue immobile ne montre ni les images en retard ni ce
  qui se prépare en pleine partie), et `node tools/chiffrer-rendu.mjs` dit quel poste alléger ;
- pour voir une vue : `node tools/capturer.mjs <dossier> [vue...]` (vues de référence dans
  `tools/vues.json`).

Les outils servent le dépôt eux-mêmes ; `--url http://localhost:8765` vise `./jouer.sh`.

- `./jouer.sh`, puis jouer. `?debug` expose le jeu dans la console (`window.hotel`) :
  `hotel.player.teleport(x, z, yaw)`, `hotel.floor.monsters`, `hotel.emitNoise({ x, z }, rayon)`,
  `hotel.floors[i]` (rang 0 : parking).
- Une case vaut 2 m : la case (cx, cz) a son centre en `(cx * 2 + 1, cz * 2 + 1)`.
- En pilotant un navigateur : un onglet en arrière-plan ne reçoit plus `requestAnimationFrame`,
  la capture de la souris n'y tient pas. Le navigateur intégré de l'app Claude n'a pas WebGL :
  passer par Chrome, ou, si l'extension ne répond pas, par `node tools/capturer.mjs` (Chrome
  sans interface, WebGL logiciel : captures de vues choisies, courant rétabli, jeu immobile). Après une modification, redemander les modules par
  `fetch('/src/<module>.js', { cache: 'reload' })`, puis recharger la page.
- `window.top` est réservé par le navigateur : ne pas nommer ainsi une aide de débogage.
- Pour afficher un autre étage depuis la console : changer `hotel.floor` et la visibilité des
  groupes (`f.group.visible`). Le jeu éclaire `hotel.floor` de lui-même à chaque image.
- Un monstre ne prend son poste qu'à sa première mise à jour, qui demande le son : hors
  partie, il reste invisible à l'origine. `capturer.mjs` pose son corps lui-même (couché ou
  assis pour un monstre au repos).
- Vérifier la syntaxe sans navigateur : `node --input-type=module --check < src/fichier.js`.

## État et pistes

Jouable de bout en bout (réveil, réception, appel de Nina, clés, coffre, courant, ascenseur,
parking), non équilibré au-delà de parties de test (autonomie de la lampe et clients assis du
rez-de-chaussée compris). Pistes : équilibrage des rondes,
compatibilité mobile, d'autres appels du gérant, une fin alternative (sauver
Nina).
