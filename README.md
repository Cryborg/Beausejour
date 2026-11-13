# Crunch (POC)

Horreur low poly en 3D, jouable dans le navigateur (three.js, aucun serveur de jeu).
Un ancien employé revient de nuit dans son ancien studio, Brume Games, pour sauver Léa.
Les anciens collègues sont devenus des monstres aveugles qui chassent au bruit,
et le directeur, Vallier, commente tout à l'interphone.

## Lancer

```bash
./jouer.sh
```

Sous Windows : `jouer.bat` (Python requis). Les modules ES ne se chargent pas en `file://` : le script sert le dossier en local
(`python3 -m http.server`) et ouvre `http://localhost:8765/`. N'importe quel hébergement
statique convient aussi. Ajouter `?debug` à l'URL expose le jeu dans la console (`window.crunch`).

## Voix

Les répliques (`src/lines.json`, seule source des textes) sont enregistrées à l'avance dans
`assets/voix/` (MP3 + `manifest.json`) avec
[Chatterbox Multilingual](https://github.com/resemble-ai/chatterbox), une synthèse vocale
expressive qui tourne en local sur la carte graphique. Après toute modification des répliques :

```bash
./tools/generer-voix.sh
```

Il faut une carte NVIDIA et `ffmpeg`. Le script installe tout (PyTorch, Chatterbox, Piper,
Praat, plusieurs Go) dans `~/.cache/crunch-chatterbox`, hors du dépôt, puis ne régénère que les
répliques modifiées. Le timbre de chaque personnage vient d'un extrait de référence produit par
[Piper](https://github.com/OHF-Voice/piper1-gpl) (`fr_FR-tom-medium` pour Vallier,
`fr_FR-siwis-medium` pour Léa). Chatterbox n'acceptant pas de consigne d'émotion, chaque ton
déclaré dans les répliques (`tone`) a ses réglages et deux extraits de style (affirmations,
questions) dont il imite la mélodie, et qu'il enregistre lui-même au premier besoin. Chaque prise
est retranscrite par Whisper et refaite si des mots manquent, ou si une question n'en a pas la
mélodie (mesurée par Praat sur toute la courbe) ; le script liste celles qui restent douteuses.
Les réglages par personnage (hauteur, pauses) et par ton (intensité du jeu, phrases d'amorce)
sont en tête de `tools/generer_voix.py`. Les fichiers portent le
tatouage audio inaudible de Chatterbox, qui signale une voix de synthèse.
La méthode, ses mesures et ses écueils sont dans `docs/voix.md`.

En jeu, Vallier passe par un filtre d'interphone ; une réplique sans enregistrement à jour
retombe sur la synthèse vocale du navigateur.

## Boucle de jeu

1. Bureaux : prendre la lampe torche et la clé sur la table du départ, ouvrir le bureau de la
   direction (fermé à clé) pour y récupérer le badge, appeler l'ascenseur. Marcel, l'ancien vigile, garde la porte ; Kevin fait sa
   ronde dans le couloir. L'ordinateur de la direction donne la main sur les caméras de
   l'étage : celle du hall et celle de la salle de réunion. On les oriente (souris, flèches,
   Q/D), on zoome (molette, Z/S) et on passe de l'une à l'autre (clic ou Espace) ; un bandeau
   rappelle les touches.
2. Énigme : le post-it de la cabine renvoie au tableau de la cuisine (plongée dans le noir :
   seule la lampe torche y éclaire), qui renvoie à l'affiche de la salle de réunion (année de
   sortie de NEON DRIFT, à l'envers ; tirée entre 1979 et 2026 à chaque partie). La salle est
   condamnée par une bibliothèque vide : on voit l'affiche, mais sa date ne se lit qu'au zoom
   de la caméra.
3. Studio son : déverrouiller la cabine depuis la régie (alarme), libérer Léa, remonter.

Bruit : marcher s'entend à ~5 m, courir à ~13 m, accroupi (C) presque rien. Chaque mur divise le bruit par 3, sans l'arrêter.
Une plaque de métal traîne dans le couloir, devant la plante du hall : la fouler debout s'entend
à 20 m et fait accourir les monstres ; accroupi, elle reste muette.
Les portes s'ouvrent et se ferment (E, en visant le battant ou le passage) : ça s'entend à 4 m.
Fermée, une porte étouffe les sons comme un mur ; un monstre (ou Léa) qui doit passer la défonce
avec fracas, sauf si elle est verrouillée.
Une mort fait reprendre l'étage à son début, tel qu'on l'a trouvé en y arrivant ; au sous-sol, on
peut aussi recommencer toute la partie.
Une tasse lancée se brise et attire les monstres ailleurs.

## Organisation

- `src/levels.js` : cartes ASCII des deux étages et accessoires, modèles 3D compris (seule source
  du niveau). `node tools/verifier-niveaux.mjs` vérifie que tout y reste accessible à pied (ou, derrière
  une bibliothèque, visible et filmé) et que les modèles sont bien posés.
- `src/grid.js` : collisions, A*, propagation du son à travers les murs.
- `src/world.js`, `props.js`, `characters.js`, `textures.js`, `lights.js` : rendu low poly, textures dessinées sur canvas.
  `darkness.js` : pièces noires, que seule la lampe torche éclaire.
- `src/models.js` : chargement des modèles 3D de `assets/modeles/` (GLB compressés en Draco,
  venus de [3DGarden](https://www.3dgarden.app), [licence](https://www.3dgarden.app/licence) :
  usage et partage gratuits, vente des fichiers interdite). Plantes, poubelles, fauteuils, télé,
  matériel du stockage.
- `src/audio.js` : tout le son est procédural (Web Audio, spatialisé HRTF, étouffé par les murs).
- `src/monster.js`, `companion.js`, `walker.js` : IA des monstres aveugles (errance, ronde ou garde) et de Léa.
- `src/security-camera.js` : caméra de surveillance pilotable (orientation, zoom), rendue en vision nocturne (plein écran ou moniteur).
- `src/story.js` : objets interactifs, déclencheurs. `src/puzzle.js` : l'année et le code de l'énigme, tirés à chaque partie. `src/lines.json` : les répliques. `src/game.js` : boucle et états.
- `src/voice.js` : lecture des voix enregistrées et sous-titres. `tools/` : génération des voix.
  Dans `src/lines.json`, `say` donne une graphie phonétique à lire (« crœnntch ») et `pronounce`
  impose les phonèmes attendus, vérifiés à la génération ; `tone` choisit le jeu de l'acteur.
- `vendor/` : three.js r170 (licence MIT), et dans `vendor/addons/` les modules d'exemple de la même
  version qui chargent les modèles (`GLTFLoader`, `DRACOLoader`, décodeur Draco sous licence Apache 2.0).
