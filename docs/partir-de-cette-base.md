# Partir de cette base

Hôtel Beauséjour est un essai, fait pour servir de base à un vrai jeu. Ce document dit ce que
le chantier graphique de novembre 2026 a fait, ce qu'il a coûté de ne pas prévoir, et ce
qu'un jeu qui part d'ici doit poser dès le premier jour. Les normes elles-mêmes sont dans
`docs/graphismes.md`, les règles résumées dans `CLAUDE.md` et détaillées dans `docs/regles/`.

## Ce qui a été fait

Le point de départ : le moteur de Crunch (matériaux Lambert, aucun post-traitement, seule la
torche projetait une ombre, modèles low poly) habillé de textures riches. L'image se lisait
comme « des boîtes bien tapissées ».

| Commit | Chantier | Ce qu'il apporte |
|---|---|---|
| `d202491` | Matériaux, post-traitement, ombres | Tout matériau devient physique, avec un relief tiré de sa texture. Haute dynamique, occlusion ambiante, bloom, hautes lumières comprimées. Les deux plafonniers les plus proches projettent des ombres. |
| `cd3d6d5` | Architecture, modèles, monstres | Plinthes, lambris, cimaises et corniches en volume, déduits de la carte. 43 meubles et véhicules réalistes, reteints aux couleurs de l'hôtel. Monstres aux formes rondes. |
| `f53574a` | Performance | Une image passe de 52-65 ms à 15-18 ms sur une puce Intel intégrée, à rendu inchangé. |

## Ce que ça a coûté de ne pas le prévoir

- **La performance a été mesurée à la fin.** Les deux premiers chantiers ont été jugés sur des
  captures prises en rendu logiciel, qui montrent l'image mais pas sa vitesse. Une fois en
  ligne, le jeu tournait à 15 images par seconde. Il a fallu un troisième chantier.
- **La machine de test n'était pas celle qu'on croyait.** Sur un portable à deux cartes
  graphiques, Chrome prend la puce intégrée, pas la carte dédiée. Le jeu doit de toute façon
  tenir sur une puce intégrée : c'est la cible, pas un cas dégradé.
- **Les effets tout faits cachent leur coût.** L'occlusion ambiante de three.js redessinait
  toute la scène pour ses normales et tournait en pleine résolution : 36 ms sur 60. Chaque
  rendu dans une cible anticrénelée en fait résoudre de nouveau tous les échantillons : deux
  mélanges d'effets coûtaient 5 ms au lieu de 1,3.
- **Tout était dessiné, tout le temps.** Dix chambres derrière dix portes fermées : dans un
  couloir, 2 668 appels de rendu par image, 647 une fois les pièces fermées cachées et les
  ombres refaites à la demande. Le monde n'avait pas de notion de « ce qu'on peut voir d'ici ».
- **Changer un meuble a obligé à retoucher les aménagements.** Les objets posés sur un meuble
  le sont à une hauteur écrite en dur (`y: 0.5`), pas « sur la table de chevet ». Une
  trentaine de hauteurs à corriger, et une clé du scénario qui flottait à 37 cm au-dessus du
  nouveau chariot.
- **La boîte englobante d'un modèle ment.** Un comptoir n'a de plateau que côté client, le
  dessus d'un chariot est sous ses montants. Les outils du projet ne connaissent que la boîte.
- **Les outils ne lisaient pas les nouveaux fichiers.** Les modèles récents rangent leurs
  positions en entiers (`KHR_mesh_quantization`) : le vérificateur de niveaux aurait mesuré
  des meubles de plusieurs dizaines de kilomètres.

## À poser dès le premier jour

### Un budget, et de quoi le mesurer

- **Fixer la cible avant d'écrire du rendu** : 60 images par seconde en 1080p sur une puce
  graphique intégrée, soit 16,6 ms par image, dont environ 4 ms de JavaScript.
- **Mesurer à chaque chantier graphique**, sur une vraie carte, par la méthode de
  `docs/graphismes.md` (section « Performance ») : boucle arrêtée, trente rendus à la suite,
  lecture d'un pixel pour forcer la carte à finir. Ni `requestAnimationFrame` (bridé dès que
  la fenêtre n'est pas devant), ni un navigateur sans interface (rendu logiciel).
- **Vérifier quelle carte sert** avant de conclure quoi que ce soit
  (`WEBGL_debug_renderer_info`).
- **Mesurer aussi la vraie boucle**, joueur qui marche, et pas seulement une vue immobile :
  c'est là que se voient les images en retard, les textures envoyées et les shaders compilés
  au premier regard, et ce que le fil principal recalcule pour rien. Le chantier de la cadence
  (`docs/graphismes.md`, « Troisième passage ») n'a rien trouvé d'autre dans les vues
  immobiles que ce qu'on savait déjà. Ici, `node tools/mesurer-partie.mjs` (voir
  `docs/outils.md`) : un outil de ce genre dès le premier jour.
- **Garder le régulateur de résolution** (`resolution.js`) et son budget de pixels : c'est lui
  qui rend le jeu jouable sur une machine qu'on n'a pas testée. Il vise la cadence, pas un
  seuil de confort en dessous : un jeu qui tourne à 50 images par seconde sur un écran à 60
  saccade en permanence.
- **Tout préparer au chargement** (`Game.#warmUp`) : compiler, envoyer les textures, calculer
  les matrices avant la partie, par un vrai rendu de tout ce que le jeu peut montrer.
- **Le son a son budget lui aussi**, sur un fil qui n'a pas la priorité du rendu : un son se
  débranche à sa fin, un son continu n'existe que s'il s'entend, et le graphe se mesure hors
  temps réel dès le premier son (`docs/son.md`, `node tools/mesurer-son.mjs`).
- La mesure est un outil versionné : `node tools/mesurer-rendu.mjs` (la méthode ci-dessus, sur
  la vraie carte, `--budget` et `--json` pour comparer deux chantiers ; voir `docs/outils.md`).
  Ce qui manque encore à cette base : un réglage de qualité en jeu.

### Un monde qui sait ce qu'on voit

- **Découper le monde en pièces dès la carte**, chacune avec son groupe d'objets
  (`cullRooms` de `world.js`). Tout en découle : ce qu'on dessine, ce qu'une lampe éclaire
  (zones de `lighting.js`), ce qui projette une ombre.
- **Séparer les lampes des lumières** (`Lamp`, `illuminate`) : un nombre fixe de lumières
  dans la scène, jouées par les lampes de l'endroit affiché. Leur nombre ne change jamais,
  donc aucun shader ne se recompile en cours de partie.
- **Ne refaire une ombre que quand quelque chose bouge** : le jeu tient la liste de ce qui
  bouge (`Game.#motionOf`). Tout objet mobile nouveau doit s'y inscrire, sinon son ombre reste
  figée.
- **Ne dessiner qu'une fois dans la cible anticrénelée** : la scène. Les effets travaillent
  dans une cible ordinaire (`workTarget` de `postprocess.js`).

### Des matières déclarées, pas bricolées

- **Matériaux physiques dès le départ**, créés à un seul endroit (`materials.js`), par
  finition nommée. Convertir tout un jeu de Lambert à physique après coup a touché dix
  modules.
- **Une texture déclare sa matière** (`surface` : finition et relief). Le relief vient du
  dessin lui-même : pas de seconde image à produire ni à tenir à jour.
- **Ce qui a une épaisseur est un volume**, généré depuis la carte (`trim.js`), pas un motif
  peint. Réserver tôt les hauteurs : rien ne se fixe au mur sous la cimaise ni dans la
  corniche.
- **Haute dynamique et compression neutre des hautes lumières** dès le début : les couleurs
  se règlent une fois, sous l'éclairage définitif.

### Des modèles choisis pour le rendu visé

- **Partir de kits réalistes** (3dassets.dev, CC0) plutôt que d'un catalogue low poly à
  remplacer plus tard : taille réelle, face avant vers +z, matériaux nommés et réglés.
- **Reteindre par modèle** (`RECOLOR` de `models.js`) : un kit a sa palette, le jeu a la
  sienne.
- **Noter la licence au téléchargement**, dans `assets/modeles/LICENCE.txt`, avec le nom
  exact de l'asset.
- **Connaître les limites de ces kits** : presque tous sont des aplats, sans texture. Si le
  jeu vise plus haut, prévoir tôt des modèles photogrammétrés et leur poids (plusieurs
  mégaoctets chacun).
- À améliorer dans cette base : poser un objet « sur tel meuble » plutôt qu'à une hauteur
  écrite en dur, et faire connaître aux outils le vrai plateau d'un meuble, pas sa boîte.

### Des garde-fous qui échouent bruyamment

- Un modèle, une image ou un matériau qui manque fait échouer le démarrage, son nom dans le
  message. Jamais de remplacement silencieux.
- `node tools/verifier-niveaux.mjs` après toute modification de carte, d'aménagement ou de
  meuble.
- Le correctif des shaders de three.js (`patch` de `lighting.js`) échoue si three.js change
  le code visé : à relire à chaque montée de version.

## Refaire ce jeu, ou un autre du même style, entièrement avec une IA

Une IA qui code ne vaut que ce qu'elle peut vérifier elle-même. Tout ce qui s'est bien passé
sur Beauséjour avait un outil de contrôle derrière ; le seul gros raté (15 images par seconde
en ligne) venait de la seule chose qu'elle ne pouvait pas mesurer. Par ordre d'importance :

1. **Construire ses yeux avant le jeu.** Dès la première semaine, quatre outils : des captures
   de vues choisies, une comparaison d'images pixel à pixel à hasard fixe, une mesure du temps
   d'image sur la vraie carte graphique, un robot qui joue le scénario de bout en bout.
   Beauséjour les a eus à la fin (`capturer.mjs`, `comparer-rendu.mjs`, `mesurer-rendu.mjs`,
   `jouer-partie.mjs`, voir `docs/outils.md`) : un jeu qui part d'ici les a dès le départ.
2. **Garder cette pile.** three.js sans étape de build, modules natifs, tout en texte : cartes
   en ASCII, réglages dans un fichier, répliques en JSON. C'est ce qui rend le jeu lisible et
   modifiable par une IA. Un moteur à éditeur cache l'essentiel dans des scènes qu'elle ne
   peut ni lire ni comparer.
3. **Séparer la logique du rendu.** Grille, chemins, ouïe des monstres, scénario : tout cela
   doit tourner dans Node, sans carte graphique ni son, pour simuler des parties par milliers
   et prouver qu'une règle tient. Beauséjour l'a fait pour les monstres (novembre 2026) :
   `monster.js` ne fait que décider, sa vue (`monster-view.js`) dessine et fait entendre ;
   `tools/monde.mjs` fait vivre un étage dans Node et `node --test` prouve les invariants 1 et
   2 de `CLAUDE.md`, plus une longue simulation de chaque étage (voir `docs/outils.md`). Dès
   leur première version, ces tests ont trouvé trois écarts entre le jeu et ses règles écrites,
   corrigés depuis : un monstre traversait le battant d'une porte refermée sur lui, son corps
   entrait dans un meuble quand un voisin l'avait écarté de l'axe, et le souvenir d'une
   sonnerie, qui décroissait en ligne droite, ne le gardait pas d'un coup à l'autre contre une
   porte proche. Aucun outil d'avant (captures immobiles, robot qui ne joue pas avec les
   monstres) ne pouvait les voir. Reste le reste de la partie, liée au rendu :
   - les portes, l'ascenseur, le rideau et les téléphones mêlent leur état et leurs maillages
     (`Door` de `world.js`, `Elevator`) : il faut un état pur par objet, que la vue lit, comme
     pour les monstres ;
   - le décor bloque par la boîte des maillages en jeu (`world.js`), par celle des fichiers GLB
     dans Node (`tools/empreintes.mjs`) : deux sources pour une même règle, qu'il faudrait
     ramener à une seule (une passe de données sur `LEVELS`, que `world.js` habille ensuite) ;
   - `story.js` parle à des objets three.js : il vise ce qu'on peut prendre par un rayon sur
     les maillages (`Game.#findInteractable`), situe un téléphone par `getWorldPosition`,
     anime par `tween`. Pour le jouer dans Node, il faut des objets du scénario repérés par
     leur nom et leur position, et une règle « à portée et en vue » tirée de la grille ;
   - le joueur (`player.js`) est collé à la caméra, et `Game` mêle machine à états, entrées,
     HUD, son et rendu. Un `Game` de logique, piloté par des commandes (« avance », « prends »,
     « ferme la porte »), et une couche qui le dessine, rendraient la partie jouable par un
     robot dans Node, sans navigateur.
   Le plus dur est le scénario : il est écrit contre l'API de `Game`, objet par objet ; on ne
   le sépare pas sans le réécrire en entier.
4. **Fixer la machine cible et le budget le premier jour** (voir plus haut), et mesurer à
   chaque chantier.
5. **Décider tôt de ce qu'on ne codera pas.** Le code fait bien l'architecture, la lumière,
   les matières et les textures générées. Il fait mal les personnages : dans un jeu d'horreur,
   c'est ce qu'on regarde. Prévoir dès le départ de vrais modèles animés, et une direction
   artistique choisie en fonction de ce qu'on peut réellement obtenir.
6. **Des règles numérotées et des échecs bruyants.** Les invariants de `CLAUDE.md`, la source
   unique par donnée et le refus de tout remplacement silencieux sont ce qui a permis de
   refondre le rendu sans casser le jeu.
7. **Des chantiers courts, publiés et testés un par un.** Deux gros chantiers ont été
   enchaînés avant le premier test en ligne : publié après le premier, le problème de fluidité
   aurait coûté une heure au lieu d'un chantier entier.
8. **L'humain pour le plaisir de jeu.** Une IA ne sait pas si une ronde fait peur ni si une
   énigme est trop dure. Dix minutes de jeu et trois remarques valent plus que son analyse :
   l'équilibrage ne se fait pas sans joueur.

Les points 1 et 3 sont du travail d'outillage, sans rien à montrer à l'écran, donc tentant à
repousser. C'est pourtant ce qui décide si le vingtième chantier se passe aussi bien que le
premier.

## Méthode de travail

- **Mesurer avant de coder.** Le diagnostic chiffré (où part chaque milliseconde) a désigné
  cinq changements précis ; aucun n'était celui qu'on aurait deviné en premier.
- **Analyse et codage séparés** : le diagnostic et le brief dans une session, l'écriture
  dans une autre, sur un brief chiffré, avec relecture du diff et nouvelle mesure au retour.
- **Comparer les images pixel à pixel** avec la version précédente, hasard à graine fixe,
  pour prouver qu'une optimisation ne change pas le rendu (`node tools/comparer-rendu.mjs`).
- **Consigner au fil de l'eau** : chaque norme adoptée va dans `docs/graphismes.md` et
  sa forme courte dans `CLAUDE.md` le jour même.

## Ce qui reste fragile

- Quatre modèles low poly (`car-wreck`, `debris`, `grandfather-clock`, `portable-lamp`).
- Les monstres restent des pantins de pièces rigides, sans squelette ni peau continue.
- La lumière d'une lampe ne passe pas par une porte ouverte (le masque des zones l'arrête).
- Un monstre immobile qui remue garde une ombre figée ; une caméra de surveillance qui
  pivote aussi.
- Près du moniteur de surveillance, les ombres sont refaites deux fois par image ; quand il
  filme un autre étage, les matrices de deux étages sont recalculées à chaque image.
- Sur une puce graphique intégrée, 60 images par seconde tiennent à 70 % de la résolution
  permise : l'occlusion ambiante et l'anticrénelage pèsent le tiers d'une image.
- La passe d'occlusion de three r170 plante si on lui passe la profondeur au constructeur
  (contournement dans `postprocess.js`, à revoir à la prochaine version de three.js).
- Rien n'est prévu pour mobile.
- Le robot qui joue la partie (`jouer-partie.mjs`) se téléporte d'un objet à l'autre et, par
  défaut, rend les monstres inoffensifs : il prouve que le scénario s'enchaîne, pas qu'une
  partie se gagne sans mourir. La mesure du temps d'image ne voit pas ce qui occupe la carte
  graphique en même temps qu'elle.
