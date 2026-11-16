# Les outils de vérification

Ce que contient `tools/`, quand le lancer, comment lire ce qu'il répond, et ce qu'il ne voit
pas. Ils tournent avec Node 22 ou plus, sans dépendance (aucun `npm install`), et ceux qui ont
besoin du jeu le servent eux-mêmes et le font tourner dans Google Chrome sans interface. Tous
échouent bruyamment : un code de sortie non nul et un message en clair quand ce qu'ils
vérifient ne tient pas, ou quand ils ne peuvent pas conclure.

## Quoi lancer après quoi

| Changement | À lancer |
|---|---|
| Carte, aménagement, meuble, accessoire (`src/levels.js`) | `node tools/verifier-niveaux.mjs`, puis `node tools/jouer-partie.mjs` |
| Scénario, objet interactif, énigme, objectif (`story.js`, `puzzle.js`, `game.js`) | `node tools/jouer-partie.mjs` |
| Rendu censé ne rien changer à l'image (optimisation, refonte) | `node tools/comparer-rendu.mjs`, puis `node tools/mesurer-rendu.mjs` |
| Rendu qui change l'image (réglage, matière, lumière) | `node tools/capturer.mjs`, ou `comparer-rendu.mjs` pour voir où ; puis `mesurer-rendu.mjs` |
| Tout ce qui touche au coût d'une image | `node tools/mesurer-rendu.mjs --json …` avant et après |
| Nouveau modèle 3D | `node tools/mesurer-modeles.mjs <identifiant>`, puis `verifier-niveaux.mjs` |
| Répliques (`src/lines.json`) | `./tools/generer-voix.sh` |

## Le socle commun

- `tools/chrome.mjs` : un serveur statique en Node (port libre de 127.0.0.1, sans cache), un
  Chrome sans interface piloté par son protocole de débogage (profil temporaire effacé à la
  fermeture, console de la page relevée), le hasard à graine fixe, les vues et ce qu'il faut
  exécuter dans la page pour en montrer une. Tout outil qui ouvre le jeu passe par lui.
- `tools/vues.json` : les vues de référence nommées, prises par défaut par `capturer.mjs`,
  `comparer-rendu.mjs` et `mesurer-rendu.mjs` (hall, accueil, salon, couloir, chambre à la
  torche sur le secours, lingerie, parking). Une vue s'écrit
  `<étage>,<cx>,<cz>,<cap>[,<inclinaison>][,torche][,secours]` : rang dans `LEVELS` (0 :
  parking), case de l'œil, cap en degrés (0 : vers -z, 90 : vers -x), inclinaison (-10 par
  défaut) ; `torche` allume la lampe, `secours` laisse l'hôtel sans courant (sinon il est
  rétabli). En argument : `<nom>=<vue>`, ou le nom d'une vue de référence.
- `tools/png.mjs` : lecture et écriture de PNG et écart entre deux images, dans Node (zlib).
- Le jeu : par défaut, les outils servent eux-mêmes le dépôt. `--url http://localhost:8765`
  (ou la variable `PORT`) vise un serveur déjà lancé, comme `./jouer.sh`.
- Le rendu : SwiftShader (logiciel) pour les captures, reproductible ; la carte graphique
  (ANGLE sur OpenGL ES par EGL, sans interface) pour la mesure et le robot. Sur cette machine,
  c'est la puce Intel intégrée, celle que prend aussi le Chrome ordinaire. ANGLE sur Vulkan
  n'a pas de WebGL 2 sans interface ; `DRI_PRIME=1` donne un rendu logiciel (llvmpipe).

## `verifier-niveaux.mjs` : les niveaux tiennent debout

`node tools/verifier-niveaux.mjs`, sans navigateur. Après toute modification de carte,
d'aménagement, de meuble ou d'accessoire. Il vérifie que la cage d'escalier et la gaine sont
empilées, que les meubles existent et ne mordent pas sur les murs, que ce qui est posé en
hauteur a un meuble dessous, que tout ce que le joueur doit atteindre (prises de courant
comprises) l'est à pied, toutes portes ouvertes, que les monstres atteignent leurs rondes et
les téléphones. Il ne vérifie pas qu'un dormeur ou un client assis se lève dans sa case : c'est
le jeu qui le refuse au démarrage, donc le robot ou une capture qui échouent.

Lecture : « Tout est accessible. » et sortie 0, sinon la liste des fautes. Limites : il ne
connaît des meubles que leur boîte englobante, pas leur vrai plateau ; il raisonne toutes portes
ouvertes, sans l'ordre du scénario (c'est le travail du robot).

## `capturer.mjs` : voir une vue

`node tools/capturer.mjs <dossier> [--graine <n>] [vue...]` : une capture `<dossier>/<nom>.png`
par vue (toutes les vues de référence sans argument), en 1280 × 720, WebGL logiciel. La partie
n'est pas lancée : écran titre masqué, monstres posés à leur poste (couchés ou assis pour ceux
qui se reposent), rien ne bouge.
`--graine` fixe `Math.random` (sinon les taches, dalles et teintes changent d'une capture à
l'autre). Les erreurs de la console sont affichées.

Limites : images fidèles, vitesse sans valeur. La vue des caméras de surveillance, le HUD en
partie et les monstres en mouvement ne s'y voient pas.

## `comparer-rendu.mjs` : deux rendus, pixel à pixel

`node tools/comparer-rendu.mjs [--ref <révision>] [--tolerance <n>] [--graine <n>] [--sortie <dossier>] [vue...]`

Exporte la révision (`HEAD` par défaut) par `git archive` dans un dossier temporaire, la sert à
côté de la copie de travail, capture les mêmes vues des deux côtés dans le même Chrome, avec la
même graine (1 par défaut), et compare. Le dossier de travail est hors du dépôt (`/tmp/…`, ou
`--sortie`) et son chemin est affiché ; on y trouve `ref/`, `copie/` et `ecarts/`.

Lecture, vue par vue : l'écart maximal et l'écart moyen (sur 255 ; l'écart d'un pixel est le
plus grand de ses écarts en rouge, vert, bleu), et la part des pixels au-delà de la tolérance
(2 par défaut). L'image des différences montre la vue en gris sombre et chaque pixel qui
change en rouge, amplifié huit fois. Sortie 1 si une vue dépasse la tolérance, ou si la
console d'une des deux versions relève une erreur (la capture n'est alors pas sûre).

Deux choix :

- **Le hasard à graine fixe** : `Math.random` est remplacé avant tout script de la page
  (`Page.addScriptToEvaluateOnNewDocument`), sans toucher au jeu. three.js et `vendor/` tirent
  sur un flux à part (un identifiant à chaque objet créé), décidé par l'appelant direct : une
  version qui crée plus d'objets que l'autre garde les mêmes taches et les mêmes dalles.
- **La comparaison se fait dans Node**, sur les PNG de Chrome (`png.mjs`, une centaine de
  lignes autour de zlib) : elle porte sur l'image telle qu'elle sort, HUD compris, ne dépend
  pas de la version du jeu comparée (la page n'a rien à exécuter), et marche sur deux
  captures quelconques. La comparaison dans la page aurait demandé de relire les pixels du
  canvas, qui ne sont plus là après l'affichage sans `preserveDrawingBuffer`.

Rendu identique : copie de travail inchangée contre `HEAD`, écart 0 sur toutes les vues.
Limites : WebGL logiciel, donc ce que la carte graphique ferait différemment (précision,
pilote) ne s'y voit pas ; une vue immobile seulement ; compter deux minutes et demie pour les
sept vues.

## `mesurer-rendu.mjs` : le temps d'image sur la vraie carte

`node tools/mesurer-rendu.mjs [--nvidia] [--taille 1920x1080] [--densite 1] [--cran 0] [--rendus 30] [--ombres] [--budget <ms>] [--json <fichier>] [vue...]`

La méthode de `docs/graphismes.md` (section 8) : boucle du jeu arrêtée, rendus à la suite,
lecture d'un pixel pour forcer la carte à finir. Une image est rendue comme le fait
`Game.#frame` pour la vue du joueur : pièces visibles (`cullRooms`), lampes de l'étage
(`illuminate`), post-traitement (`PostProcess.render`). Trois séries de 30 rendus par vue, la
médiane retenue.

Lecture : en tête, la carte qui a servi (`WEBGL_debug_renderer_info`), la taille du canvas, le
cran du régulateur et la taille de l'occlusion. Puis par vue : le temps d'une image, le temps du
JavaScript seul (les appels, la carte encore au travail), les appels de rendu de l'image
entière, les triangles de la passe de scène, et le détail par poste : scène (ombres comprises),
occlusion (calcul et mélange), bloom, sortie, chacun mesuré à part par les passes de
`PostProcess`, dans l'ordre de `PostProcess.render`. La somme du détail approche le temps
d'une image sans l'égaler.

`--budget 16.6` fait échouer l'outil si une vue dépasse ce temps. `--json` écrit tout dans un
fichier, à garder pour comparer avant et après un chantier. `--cran` mesure à un cran plus bas
du régulateur. `--ombres` refait toutes les ombres des lampes à chaque rendu (en jeu, une vue
immobile ne les refait pas). `--nvidia` prend la carte dédiée : elle ne dit rien de la cible.

Repère (novembre 2026, puce Intel de ce portable, canvas de 1907 × 1153) : une image coûtait
15 à 18 ms, le JavaScript 3 à 4 ms.

Si Chrome n'obtient qu'un rendu logiciel (SwiftShader, llvmpipe), l'outil le dit et sort en
erreur sans rien mesurer. Limites : une vue immobile, sans la vue des caméras de surveillance
(l'écran du PC sécurité refait un rendu de plus quand on s'en approche), ni la logique du jeu
(monstres, son) : le JavaScript compté est celui du rendu. La carte se partage avec tout ce
qui dessine : un onglet de Chrome qui fait tourner le jeu, une génération de voix ou un autre
outil en cours doublent les temps (vu : couloir à 25 ms au calme relatif, 55 ms pendant une
génération de voix). L'outil affiche la charge moyenne de la machine et prévient au-dessus de
2 ; il ne voit pas ce qui occupe la carte. Mesurer au calme, et deux fois.

## `jouer-partie.mjs` : un robot joue le scénario

`node tools/jouer-partie.mjs [--mortel] [--graine <n>] [--logiciel] [--dossier-jeu <dossier>]`

Joue la partie du réveil à la sortie du parking : entrée par l'écran titre (nouveau joueur),
téléphone de la 304, lampe, escalier jusqu'au rez-de-chaussée, mot de Nina, registre, clé
307, sac à dos, appel de Nina, post-it, radio-réveil, tableau et coffre de la 208, clé 105,
bip de la 105, fusible de la 307, recharge de la lampe sur la prise la plus proche (sa batterie
a baissé depuis qu'il l'a prise ; il attend qu'elle soit pleine et se rallume), clés 410 et de
manœuvre, digicode, fusible et levier du 5e, ascenseur jusqu'au parking, rideau, sortie.

Il pilote le jeu par `window.hotel` (`?debug`), mais agit comme un joueur : il se place
devant un objet, le vise, attend que l'invite à l'écran le propose (`[E] Prendre la lampe de
poche`), puis appuie sur E par le protocole de débogage, comme un clavier. Il tape les codes
au clavier, choisit l'étage de l'ascenseur aux flèches, monte et descend l'escalier en
marchant (touche Z maintenue), sort en passant sous le rideau. Les codes, il les lit à l'écran,
là où un joueur les lit : le message qu'affiche l'appel de Nina, celui du radio-réveil.

Lecture : le fil des étapes, avec sous chacune ce que le joueur a vu et entendu (messages,
sous-titres des voix, notes), les portes ouvertes en chemin et l'objectif quand il change. À
chaque étape, il vérifie que l'objectif affiché a avancé quand il le doit, que la console n'a
relevé aucune erreur, que le joueur n'est ni mort ni en pause ; à la fin, que l'état est
`won`. À la première étape qui ne passe pas, il s'arrête et dit laquelle, pourquoi (l'invite
qu'il voyait à la place, ce qu'il attendait en vain) et où était le joueur, avec la commande
pour rejouer avec les mêmes codes (`--graine`). Sortie 0 si la partie est gagnée. Une partie
dure une minute environ, sur la carte graphique (`--logiciel` pour une machine qui n'en a pas).
`--dossier-jeu` fait jouer un autre dossier que le dépôt, un export d'une révision par exemple.

Trois points résolus depuis l'outil, sans toucher au jeu :

- **Les voix** n'arrêtent rien : le scénario n'attend jamais la fin d'une réplique (seule la
  file des répliques l'attend, `voice.js`). Le son tourne, muet (`--mute-audio`), et les
  sous-titres passent comme en jeu, en retard sur le robot, qui va plus vite qu'un joueur.
  Une voix qui manque (404 sur un MP3 cité par `assets/voix/manifest.json`) est une erreur de
  console : le robot échoue.
- **Les monstres** vivent, entendent et accourent, mais par défaut n'attrapent personne : la
  page met `MONSTER.catchDistance` à -1 (le réglage, pas le code). `--mortel` les laisse
  tuer ; une mort fait alors échouer l'étape, avec le monstre le plus proche. Le robot ne se
  cache pas : en mode mortel, il meurt presque toujours en route.
- **La pause à la sortie de l'ascenseur** : sans souris capturée, le jeu se met en pause à la
  fin d'une cinématique (`Game.#resumePlay`). Le robot fait comme un joueur au clavier : il
  clique sur l'écran de pause, ce qui recapture la souris (ça marche aussi sans interface).

La graine fixe les codes et les tirages, pas le temps : les monstres avancent au rythme réel
des images, si bien qu'une partie en mode mortel ne se rejoue pas à l'identique.

Ce qu'il ne vérifie pas : qu'on va à pied d'un objet à l'autre. Il se téléporte devant chaque
objet, après avoir ouvert une à une les portes fermées du chemin que trouve l'A* du jeu
(`Grid.findPath`, celui des monstres) ; une porte verrouillée sans sa clé rend l'objet hors
d'atteinte. La marche elle-même, c'est `verifier-niveaux.mjs`. Il ne joue pas non plus avec
les monstres (il ne se cache pas) : qu'une partie soit gagnable sans mourir reste à un joueur.
Il ne sauvegarde ni ne reprend une partie.

## Les autres outils

- `mesurer-modeles.mjs [identifiant…]` : taille, bas et centre de la boîte englobante,
  triangles des modèles de `assets/modeles/`, sans navigateur. Pour régler `scale`, `offset` et
  `angle` d'un meuble dans `FURNITURE`. Il ne connaît que la boîte : le vrai plateau d'un meuble
  se sonde en jeu. `glb.mjs` est sa lecture des fichiers GLB (positions quantifiées comprises),
  partagée avec le vérificateur.
- `convertir-texture.py <nom> <image.png> <largeur> [--fondre PX]` : range une image générée
  dans `assets/textures/<nom>.webp` (Python, numpy, Pillow). Vérifier le raccord en 2 × 2.
- `generer-voix.sh` (et `generer_voix.py`) : enregistre les répliques modifiées de
  `src/lines.json` (GPU NVIDIA, environnement partagé avec Crunch ; voir `docs/voix.md`).
- `publier-site.sh` : copie le jeu dans le dépôt du site ; la mise en ligne se fait depuis ce
  dépôt (voir `README.md`).
