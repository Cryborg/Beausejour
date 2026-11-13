# Hôtel Beauséjour

Jeu d'horreur low poly en 3D, jouable dans le navigateur avec three.js, né du moteur de Crunch.
Le pitch, la boucle de jeu, le lancement et le rôle de chaque fichier sont dans `README.md` :
le lire d'abord. Ce fichier-ci donne les règles et les invariants à respecter en le modifiant.

## Langue et ton

- Tout ce que voit le joueur est en français, au tutoiement. M. Sorel, le gérant, est
  sarcastique et tutoie le joueur ; Nina, la gouvernante, a peur.
- Jamais de tiret cadratin dans le texte affiché (interface, répliques, notes, sous-titres) :
  reformuler avec deux points, une virgule, un point ou des parenthèses.
- Identifiants du code en anglais, commentaires et documentation en français.
- Commits en français, à l'indicatif (« Ajoute la suite du 5e… »).

## Architecture : ce qui ne doit pas bouger sans raison

- **Aucune étape de build, aucun serveur de jeu.** Modules ES natifs, three.js r170 servi depuis
  `vendor/` par l'importmap de `index.html`, ses modules d'exemple (`GLTFLoader`, `DRACOLoader`,
  `BufferGeometryUtils`, décodeur Draco) copiés de la même version dans `vendor/addons/`.
  Les modules ne se chargent pas en `file://` ; il faut un serveur statique (`./jouer.sh`).
- **Une seule source par donnée** :
  - le niveau : `src/levels.js` (cartes ASCII, chambres, `ROOM_LAYOUTS`, `FURNITURE`,
    accessoires, lumières, pièces noires, monstres, caméras). Collisions, chemins A*, son,
    éclairage et rendu en découlent tous ;
  - les réglages d'équilibrage : `src/config.js` ;
  - les répliques : `src/lines.json` (lues par le jeu ET par le générateur de voix) ;
  - les énigmes tirées à chaque partie : `src/puzzle.js` (code du local technique, que Nina
    dicte chiffre par chiffre ; heure du radio-réveil de la 208, qui ouvre son coffre) ;
  - les pièces se déduisent de la carte (`src/rooms.js`), partagé par le jeu et le vérificateur ;
  - les modèles 3D : fichiers dans `assets/modeles/` (licences dans `LICENCE.txt`), leur échelle
    et leur orientation dans `FURNITURE`. `models.js` charge ceux que les étages citent.
- **Étages** : un par entrée de `LEVELS`, du parking (rang 0) au 5e. Tous sont construits au
  départ et vivent en même temps : leurs monstres bougent et entendent les téléphones ; seul
  l'étage du joueur est affiché et s'entend (`Monster.audible`). Le scénario désigne un étage par
  son nom court (`label` : « -1 », « 0 »… « 5 »), jamais par un objet gardé.
- **`game.js` fait la mécanique, `story.js` raconte.** Interactions, répliques, énigmes et
  objectifs se branchent dans `story.js` via l'API de `Game` (`addInteractable`, `addTrigger`,
  `emitNoise`, `openNote`, `openKeypad`, `ringPhone`, `answerPhone`, `carry`, `enterCamera`,
  `ride`, `restorePower`, `openShutter`, `escape`).
- **Mort et reprise** : le joueur reprend là où il est arrivé sur l'étage (escalier ou
  ascenseur, `#saveCheckpoint`), avec ce qu'il porte ; les monstres de l'étage retournent à leur
  poste. Les étages ne sont pas reconstruits : portes ouvertes et objets pris le restent.
- **Machine à états de `Game`** : `title`, `play`, `overlay` (note, clavier), `camera`,
  `cutscene`, `paused`, `dead`, `won`. Le monde vit dans `ACTIVE_STATES` uniquement.
  Perdre la capture de la souris dans un de ces états met en pause.

## L'escalier

- La cage (cases L, A, B, M) occupe les mêmes cases à tous les étages ; chaque étage dessine la
  cage entière avec ses voisins (`stairs.js`), à leur hauteur relative. La volée A monte d'un
  demi-étage jusqu'au palier intermédiaire de l'étage du dessus ; franchir la limite A → M fait
  passer le joueur sur la carte de cet étage, à la même hauteur absolue (`#takeStairs`). Aucun
  personnage ne franchit cette limite (`isStairPortal`, `Grid.canStep`).
- Changer d'étage ne doit jamais recompiler de shader : chaque étage a exactement
  `LIGHTS_PER_FLOOR` lumières ponctuelles (complétées par des lumières éteintes), et les
  programmes sont compilés étage par étage au chargement.
- Une volée qui ne mène nulle part est murée dans la carte (pas de A au 5e, pas de B au parking) ;
  celle du rez-de-chaussée vers le parking est bouchée par des meubles (accessoires solides).

## Invariants de gameplay

1. Les monstres sont aveugles : ils ne connaissent **jamais** la position du joueur, seulement
   celle du dernier bruit entendu (`Monster.hear`). Pas de détection par la vue ni par la
   distance, sauf le contact (`MONSTER.catchDistance`), qui tue.
2. Chaque mur traversé divise un bruit par 3 (`WALL_DAMPING`) sans jamais l'arrêter : sa portée
   pour les monstres, son volume pour le joueur. Seule exception voulue : la sonnerie d'un
   téléphone porte à `PHONE.radius` mètres à travers les murs (`throughWalls`), sur l'étage du
   téléphone. Le mobilier ne bloque ni le son ni la vue. Une porte fermée compte comme un mur ;
   son état vit dans la grille (`Grid.setDoorClosed`, `unlock`). Un monstre défonce une porte
   fermée sur son chemin, jamais une porte verrouillée.
3. Tout ce que le joueur doit atteindre reste accessible à pied, et un monstre qui accourt vers
   un téléphone trouve un chemin. Après toute modification d'une carte, d'un aménagement ou d'un
   meuble : `node tools/verifier-niveaux.mjs` (Node 22 ou plus). Il lit les empreintes des
   modèles dans leurs fichiers GLB, comme le jeu. La 508 (Nina) ne s'ouvre jamais : seul le
   téléphone la joint.
4. Une modale ne se ferme que par ses touches (note : E ou Espace ; clavier : E, ou Entrée sur un
   code accepté), jamais par un clic ailleurs.
5. Une seule réplique parle à la fois : `voice.js` attend la fin réelle de la lecture. Une
   réplique `essential` (les chiffres du code de Nina) n'est jamais abandonnée.

## Rendu : pièges connus

- Les lumières ponctuelles ne projettent pas d'ombre et traverseraient les murs : `lighting.js`
  découpe chaque étage en zones (pièces séparées par des murs ou des portes) et n'éclaire un
  point que par les lumières de sa zone. La lumière d'ambiance ne porte pas dans les
  `darkRooms`. Tout objet ajouté en cours de partie passe par `applyZones` (objets lancés, débris,
  clé du coffre). Seule la lampe torche (un projecteur) échappe au masque.
- Allumer ou éteindre une lumière se fait par son intensité, jamais par `visible`.
- Rendu en demi-résolution agrandi en pixels nets (`RENDER_SCALE`), pour le look low poly.
- La caméra de surveillance peut filmer un autre étage : on affiche cet étage (et ses zones)
  le temps du rendu, en « vision nocturne », puis on rend l'étage du joueur.
- Les textures sont dessinées sur canvas (`textures.js`) : aucun fichier image hormis celles
  des modèles 3D. Sol et plafond de chaque étage sont un atlas, case par case ; une texture
  partagée par des dizaines de murs ne doit rien porter de reconnaissable (on le verrait se
  répéter).
- Un objet posé à plat (tapis) se surélève d'un centimètre, sinon il scintille avec le sol.

## Modèles 3D

- Sources, dans l'ordre : 3DGarden (serveur MCP `3dgarden`), 3dassets.dev (MCP `3dassets`,
  CC0), puis Poly Pizza, appelée avec `curl` (clé de Franck dans `~/.config/polypizza/cle`, hors
  du dépôt : la lire au moment de la requête, ne jamais l'afficher ni l'écrire ailleurs ;
  `License=1` pour le CC0). Tout nouveau modèle est cité dans `assets/modeles/LICENCE.txt`.
- Ajouter un meuble : le GLB dans `assets/modeles/<identifiant>.glb`, une entrée dans
  `FURNITURE` (`node tools/mesurer-modeles.mjs <identifiant>` pour l'échelle ; `turn` pour que sa
  face avant regarde +z), puis `node tools/verifier-niveaux.mjs` et un coup d'œil en jeu.
- `models.js` passe tous les matériaux en Lambert et leur donne ombres portées et reçues.

## Voix

La méthode et ses mesures : `docs/voix.md` (retour d'expérience de Crunch).

- Générées hors ligne par `./tools/generer-voix.sh` (Chatterbox Multilingual sur GPU NVIDIA).
  L'environnement (~6,5 Go) est partagé avec Crunch dans `~/.cache/crunch-chatterbox`.
  À relancer après toute modification de `src/lines.json` ; seules les répliques modifiées sont
  refaites. Les MP3 et `assets/voix/manifest.json` sont versionnés.
- Personnages (`VOICES` de `tools/generer_voix.py`) : `sorel` (timbre Piper `fr_FR-tom-medium`,
  plus grave) et `nina` (`fr_FR-siwis-medium`). Tons dans `TONES`. Tout passe par un filtre
  téléphonique ; une réplique `via: 'pa'` vient des haut-parleurs, annoncée par un carillon.
- Sans enregistrement à jour, une réplique retombe sur la synthèse vocale du navigateur.

## Vérifier une modification

- `./jouer.sh`, puis jouer. `?debug` expose le jeu dans la console (`window.hotel`) :
  `hotel.player.teleport(x, z, yaw)`, `hotel.floor.monsters`, `hotel.emitNoise({ x, z }, rayon)`,
  `hotel.floors[i]` (rang 0 : parking).
- Une case vaut 2 m : la case (cx, cz) a son centre en `(cx * 2 + 1, cz * 2 + 1)`.
- En pilotant un navigateur : un onglet en arrière-plan ne reçoit plus `requestAnimationFrame`,
  la capture de la souris n'y tient pas. Le navigateur intégré de l'app Claude n'a pas WebGL :
  passer par Chrome. Après une modification, redemander les modules par
  `fetch('/src/<module>.js', { cache: 'reload' })`, puis recharger la page.
- `window.top` est réservé par le navigateur : ne pas nommer ainsi une aide de débogage.
- Vérifier la syntaxe sans navigateur : `node --input-type=module --check < src/fichier.js`.

## État et pistes

Jouable de bout en bout (réveil, réception, appel de Nina, clés, coffre, courant, ascenseur,
parking), non équilibré au-delà de parties de test. Pistes : équilibrage des rondes, sauvegarde
de progression, compatibilité mobile, d'autres appels du gérant, une fin alternative (sauver
Nina).
