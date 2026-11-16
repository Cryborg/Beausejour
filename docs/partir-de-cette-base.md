# Partir de cette base

Hôtel Beauséjour est un essai, fait pour servir de base à un vrai jeu. Ce document dit ce que
le chantier graphique de novembre 2026 a fait, ce qu'il a coûté de ne pas prévoir, et ce
qu'un jeu qui part d'ici doit poser dès le premier jour. Les normes elles-mêmes sont dans
`docs/graphismes.md`, les règles dans `CLAUDE.md`.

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
- **Garder le régulateur de résolution** (`resolution.js`) et son budget de pixels : c'est lui
  qui rend le jeu jouable sur une machine qu'on n'a pas testée.
- Ce qui manque encore à cette base : un outil de mesure versionné (aujourd'hui, la méthode
  est décrite mais le script se retape) et un réglage de qualité en jeu.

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

## Méthode de travail

- **Mesurer avant de coder.** Le diagnostic chiffré (où part chaque milliseconde) a désigné
  cinq changements précis ; aucun n'était celui qu'on aurait deviné en premier.
- **Analyse et codage séparés** : le diagnostic et le brief dans une session, l'écriture
  dans une autre, sur un brief chiffré, avec relecture du diff et nouvelle mesure au retour.
- **Comparer les images pixel à pixel** avec la version précédente, hasard à graine fixe,
  pour prouver qu'une optimisation ne change pas le rendu.
- **Consigner au fil de l'eau** : chaque norme adoptée va dans `docs/graphismes.md` et
  `CLAUDE.md` le jour même.

## Ce qui reste fragile

- Quatre modèles low poly (`car-wreck`, `debris`, `grandfather-clock`, `portable-lamp`).
- Les monstres restent des pantins de pièces rigides, sans squelette ni peau continue.
- La lumière d'une lampe ne passe pas par une porte ouverte (le masque des zones l'arrête).
- Un monstre immobile qui remue garde une ombre figée ; une caméra de surveillance qui
  pivote aussi.
- Près du moniteur de surveillance, les ombres sont refaites deux fois par image.
- La passe d'occlusion de three r170 plante si on lui passe la profondeur au constructeur
  (contournement dans `postprocess.js`, à revoir à la prochaine version de three.js).
- Rien n'est prévu pour mobile.
