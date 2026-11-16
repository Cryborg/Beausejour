# Graphismes : les normes

Ce que le rendu d'Hôtel Beauséjour s'impose, pourquoi, et où ça se règle. Le projet est un
essai, mais il doit servir de base à un vrai jeu : ces normes valent pour la suite. Les règles
à ne pas enfreindre sont rappelées dans `CLAUDE.md` ; ce document donne la méthode.

Le principe : des matières riches ne suffisent pas. Une image se lit comme « des boîtes bien
tapissées » tant que rien ne brille, que rien n'a de relief, que les meubles ne touchent pas
le sol et que les lampes brûlent le plafond. Chaque norme ci-dessous répond à l'un de ces
défauts.

## 1. Matériaux : tous physiques, créés à un seul endroit

- Tout matériau éclairé est un `MeshStandardMaterial` créé par `material()` ou `flat()` de
  `src/materials.js`. Aucun autre module n'en crée : c'est là que se règle la façon dont
  l'hôtel renvoie la lumière. Jamais de `MeshLambertMaterial` (il ne brille pas, c'était le
  rendu de Crunch).
- Une surface se décrit par sa **finition**, une clé de `FINISH` : `matte` (moquette, plâtre,
  béton, tissu), `satin` (peinture, plastique, peau), `varnished` (bois verni, cuir),
  `polished` (marbre, carrelage, céramique, verre), `steel`, `chrome`, `brass`. On choisit une
  finition existante ; on n'écrit pas de rugosité à la main dans un module de décor.
- Ce qui émet sa propre lumière (ampoules, voyants, écrans, ville derrière les vitres) reste
  un `MeshBasicMaterial`, créé là où il sert. Une ampoule allumée dépasse le blanc de l'écran
  (`RENDER.bulbGlow` fois sa couleur) : c'est ce qui la fait rayonner.
- Les modèles 3D gardent leur matériau physique, ramené à `MODEL_FINISH` de `models.js` : les
  fichiers actuels portent les valeurs par défaut de leur exporteur (métal 0,4, rugosité 0,4),
  qui ne décrivent aucune matière. Un modèle dont les valeurs sont réellement réglées (carte
  de rugosité, de normales) devra y échapper : c'est le chantier des modèles réalistes.

## 2. Textures : chacune déclare sa matière

- Une texture dit ce qu'elle représente par l'option `surface` de `canvasTexture` ou
  d'`imageTexture` (`src/textures.js`) : `{ finish, relief, clamp }`. `material({ map })` lit
  cette déclaration : la finition et le relief suivent la texture partout où elle sert.
- Le **relief** est une carte de normales tirée du dessin lui-même (`normalMap`) : la clarté
  tient lieu de hauteur, un joint sombre est un creux. La hauteur est le logarithme de la
  clarté, pour que le relief suive le contraste du motif et pas la teinte à laquelle
  `matchColor` a ramené la surface. Elle se calcule sur une image réduite à 512 px.
- Valeurs de `relief` qui ont fait leurs preuves : 0,9 pour une moquette, 0,7 à 0,8 pour un
  béton, 0,5 pour un bois ou un plâtre, 0,3 pour un papier peint (au-delà, il ressemble à du
  crépi), 0,05 pour un marbre poli (seuls les joints doivent se creuser, pas les veines).
- `clamp: true` pour un dessin qui ne se raccorde pas d'un bord à l'autre (une porte, une
  plaque), sinon son bord prend une fausse pente.
- Limite connue : une tache sombre devient un léger creux. C'est acceptable aux intensités
  ci-dessus ; un dessin qui en souffrirait doit baisser son `relief`.

## 3. Lumière

- **Lampes et lumières sont deux choses** (`src/lighting.js`). Une lampe d'étage (`Lamp` :
  plafonnier, cabine d'ascenseur) n'est qu'une description : position, couleur, intensité,
  zone. La scène possède exactement `LIGHTS_PER_FLOOR` lumières ponctuelles, quel que soit
  l'étage affiché ; `illuminate(étage, œil)` leur fait jouer les lampes de l'étage, à chaque
  image. Leur nombre ne change jamais : aucun shader ne se recompile en changeant d'étage.
- **Ombres** : les `RENDER.lampShadows.count` lampes les plus proches de l'œil projettent des
  ombres (six rendus de l'étage chacune). Leur ombre s'efface avec la distance
  (`lampShadows.fade`) : elle est presque partie quand une lampe plus proche prend sa place.
  Une lampe garde sa lumière à ombre même éteinte, pour qu'un grésillement ne fasse pas
  sauter les ombres des voisines. La torche projette toujours la sienne.
- Les ombres ne se recalculent qu'une fois par image : `shadowMap.autoUpdate` est coupé, et
  chaque rendu de la scène qui en a besoin les demande (`shadowMap.needsUpdate`).
- **Zones** : une lampe n'éclaire que sa pièce, la lumière d'ambiance ne porte pas dans les
  pièces noires. Le masque s'applique à tout matériau de `materials.js` (`applyZones`), y
  compris aux objets ajoutés en cours de partie.
- **Reflets d'ambiance** (`buildReflections`, `RENDER.reflections`) : ce que renvoient le
  marbre, le vernis et le métal quand aucune lampe ne s'y reflète. C'est le pendant brillant
  de la lumière d'ambiance : le masque l'éteint avec elle. Sans eux, un métal resterait noir.
  À garder faibles (0,25) : plus forts, ils délavent les murs vus de biais.

## 4. Post-traitement

- La scène ne se dessine jamais droit sur l'écran : `PostProcess` (`src/postprocess.js`) la
  rend en haute dynamique dans une image hors écran, anticrénelée, puis applique l'occlusion
  ambiante, le bloom et la sortie. Les shaders se compilent pour cette image
  (`post.sceneTarget`), pas pour l'écran.
- **Occlusion ambiante** : l'ombre de contact qui pose les meubles au sol et creuse les
  coins. Les objets transparents et la poussière n'y comptent pas.
- **Bloom** : seul ce qui dépasse le blanc rayonne (seuil à 1). On ne baisse pas le seuil
  pour « faire briller » : on rend la source plus lumineuse.
- **Sortie** : compression neutre des hautes lumières (`NeutralToneMapping`). Elle ne touche
  pas aux couleurs en dessous du blanc : les teintes réglées par `matchColor` restent justes.
  Une compression « cinéma » (ACES) les assombrirait et les désaturerait toutes.
- Pas de grain ni de bruit d'image en jeu : ils restent réservés à la vue des caméras, qui
  passe par la même sortie mais sans occlusion ni bloom.
- Un shader écrit à la main (la poussière) écrit dans une image linéaire : une couleur réglée
  pour l'écran s'y convertit (puissance 2,2).

## 5. Régler et vérifier

- Tous les réglages sont dans `RENDER` de `src/config.js` (post-traitement, reflets, ombres
  des lampes) et `ATMOSPHERE` (poussière, halos, souffle). Les finitions sont dans `FINISH`.
- `node tools/capturer.mjs <dossier> <vue>...` prend des captures de vues choisies, à
  comparer avant et après un changement. Il tourne en WebGL logiciel : les images sont
  fidèles, les performances ne s'y mesurent pas.
- **Coût** : ce rendu pèse plus que l'ancien (matériaux physiques, deux rendus de la scène
  par image, douze rendus d'ombre pour deux lampes). Il vise un ordinateur avec carte
  graphique. Pour un appareil modeste, les leviers sont, dans l'ordre : `lampShadows.count`
  à 0, `occlusion.intensity` à 0, `samples` à 0, puis `MAX_PIXEL_RATIO` à 1. Il n'y a pas
  encore de réglage de qualité en jeu.

## Pistes

- Laisser la lumière des lampes à ombre passer par les portes ouvertes (aujourd'hui le masque
  des zones l'arrête, ombre ou pas) : un rai de lumière dans une chambre noire.
- Une carte de rugosité par texture, pour qu'un même pan mêle papier mat et bois verni.
- Un réglage de qualité en jeu, et une version allégée pour mobile.
