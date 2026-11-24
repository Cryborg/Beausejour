# Cartes, meubles, portes et modèles 3D

Le détail déménagé de `CLAUDE.md`, qui n'en garde que la forme courte. À lire avant de toucher
une carte de `src/levels.js`, un aménagement (`ROOM_LAYOUTS`), un meuble (`FURNITURE`), un
accessoire, l'escalier, l'ascenseur, une porte, ou d'ajouter un modèle 3D. L'invariant 3
(accessibilité) est dans `docs/regles/invariants.md`.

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

## Portes et ascenseur

- Les portes de l'ascenseur (`elevator.js`) : une baie de `OPENING` m entre deux piédroits
  fixes, qui bloquent tout le monde (obstacles de la grille) ; ouverts, les vantaux s'enfoncent
  dans les murs pleins de part et d'autre de la cabine (le vérificateur les exige).
- Une porte ouverte pivote d'un peu moins d'un angle droit (`DOOR_SWING`) : au-delà, son
  battant s'enfonce dans le mur de l'embrasure. Toute porte s'ouvre vers l'intérieur de sa
  pièce : la chambre déclarée, sinon le plus petit des deux espaces qu'elle sépare (cage
  d'escalier, bureau ; `innerSide` de `world.js`). Un meuble posé contre le mur de la porte
  doit laisser la place au battant (1,8 m de long). On ne peut pas fermer une porte quand on
  se tient sur le passage de son battant (`Door.obstructs`), partout ailleurs si.

## Prises de courant

Voir « Lampe torche » dans `docs/regles/architecture.md` : une prise dans chaque chambre et
chaque local, aucune dans un couloir ni sur le palier de l'ascenseur.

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
- Un objet posé à plat (tapis) se surélève d'un centimètre, sinon il scintille avec le sol.
  Même piège entre deux pièces d'un meuble fait maison : deux faces au même niveau (le bout
  d'un montant à fleur d'un plateau) scintillent ; décaler l'une d'un ou deux centimètres.
- Un modèle qui ne charge pas fait échouer le démarrage, son nom dans le message. Jamais de
  modèle de remplacement fait maison ni d'objet qu'on saute en silence : ça cacherait l'erreur.
  Plus largement, un objet que le scénario attend (accessoire avec `id`) et qui manque doit
  planter, pas être ignoré.
