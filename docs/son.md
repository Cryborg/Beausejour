# Son : les normes

Ce que le moteur de son d'Hôtel Beauséjour (`src/audio.js`, Web Audio, tout procédural)
s'impose, pourquoi, et comment le mesurer. Les règles à ne pas enfreindre sont résumées dans
`CLAUDE.md` et détaillées au § 2 ; ce document donne aussi les mesures et la méthode. Les voix enregistrées ont leur
document : `docs/voix.md`.

Le principe : le son se calcule sur un fil à part, par blocs de quelques millisecondes, sans
la priorité ni le budget du rendu. Tout ce qui est branché sur la sortie y est calculé à
chaque bloc, audible ou non. Un graphe qui grossit ne ralentit pas le jeu : il fait sauter le
son.

## 1. Ce qui faisait sauter le son (novembre 2026)

Quatre causes, trouvées en mesurant, toutes corrigées.

- **Les sons finis restaient branchés.** Chaque pas de monstre, chaque bruit laissait sa
  chaîne (source, filtres, gains, spatialisation) sur la sortie jusqu'au passage du
  ramasse-miettes : 900 nœuds vivants après 10 s de jeu, plus de 2 000 après 40 s, puis une
  chute, et ça repartait. Mesuré hors temps réel : après 400 pas de monstre finis, rendre du
  silence coûtait 27 % d'un cœur, contre 0,7 % sans rien avoir joué. La charge du fil audio
  montait donc toute seule au fil de la partie.
- **Une tension continue s'accumulait.** La courbe de saturation (`distortionCurve`) était
  décalée d'un demi-point : pour une entrée nulle, elle sortait -0,017. Un nœud de saturation
  émet alors cette tension même sans rien à l'entrée, pour toujours. Chaque grognement, chaque
  porte défoncée, chaque réplique à l'interphone (-0,005 dans le mixage) et le retour du
  courant (-0,02) en ajoutaient une couche, jusqu'à faire travailler le compresseur de sortie
  en permanence ; quand le ramasse-miettes emportait les nœuds, la tension tombait d'un coup.
- **Vingt souffles tournaient en permanence**, un par monstre des sept étages, alors que seul
  l'étage du joueur s'entend. Un son continu coûte autant muet qu'audible : 16,7 % d'un cœur
  pour le graphe du jeu, 6,8 % avec les seuls souffles de l'étage. Chacun appelait en plus, à
  chaque image, un lancer de rayon dans la grille et sept écritures de paramètres.
- **Le tampon de sortie ne faisait que 10 ms.** Sous Linux, le fil audio de Chrome n'a pas de
  priorité temps réel (`ps -eLo cls,comm` le montre en `TS`, quand ceux de PipeWire sont en
  `RR`) : dès que la machine est occupée, il rate une échéance de 10 ms.

Après correction, dans la vraie boucle du jeu (joueur qui marche, puce Intel, machine au
calme) : le fil audio passe de 37 à 46 % de son budget (pointes à 89 %) à 9 à 11 % (pointes à
19 %). Hors la tension continue supprimée, le moteur rend la même chose à -77 dB près.

## 2. Les normes

- **Pas de nappe sonore continue** (pluie, souffle, bruit blanc) : Franck la trouve
  désagréable, pas angoissante. La tension vient des sons ponctuels (pas, portes, sonneries,
  monstres).
- **Les bruits lointains de l'hôtel** (`#distantEvent` d'`audio.js`, réglés par
  `DISTANT_SOUNDS` : plancher, gonds, pas à l'étage du dessus, tuyauterie, porte qui claque...)
  ne viennent que d'une direction, sans murs comptés ni affaiblissement par la distance, sinon
  on ne les entend plus. Ce ne sont pas des bruits du jeu : les monstres ne les entendent pas,
  et ils attendent qu'aucune réplique ne passe.
- **Un son ponctuel se débranche quand il s'est tu.** `launch(source, nodes, destination,
  start, stop)` est le seul point de départ d'une source : elle tient la chaîne de sa
  destination tant qu'elle joue, et à sa fin (`ended`) ses nœuds se débranchent. Une chaîne
  que plusieurs sources se partagent (`#output`, `#distant`, `#distorted`, un bus) se déclare
  par `chain(nodes, destination)` : un compte de références (`Patch`) la débranche quand la
  dernière source s'est tue, puis relâche la chaîne où elle se jetait. Jamais de
  `source.start()` nu. L'événement s'écoute par `addEventListener` : `voice.js` pose son
  propre `onended` sur la source d'une réplique.
- **Un son continu n'existe que s'il s'entend.** Le souffle d'un monstre est créé quand le
  joueur arrive sur son étage et arrêté quand il le quitte (`MonsterView.#breathe`), par un
  fondu de 50 ms (le gain et sa modulation), puis l'arrêt des sources et le débranchement.
  Un souffle par monstre qu'on entend, pas plus : un son continu coûte autant muet qu'audible.
  Tout nouveau son continu suit la même règle.
- **Une saturation rend zéro pour zéro.** `distortionCurve` est impaire, sur un nombre impair
  de points : celui du milieu vaut exactement 0. Toute nouvelle courbe suit la règle.
- **On n'écrit dans un AudioParam que ce qui change** : position et réglages d'un souffle,
  position et regard de l'auditeur, niveau du néon. Relancer un `setTargetAtTime` vers la même
  cible redonne la même courbe : ne pas le refaire ne change rien à l'oreille.
- **Tampon de sortie** : `AUDIO.latency` de `config.js` (50 ms), plus long que celui par
  défaut, parce que le fil audio de Chrome n'a pas de priorité temps réel sous Linux. Au-delà de 60 ms, un pas
  s'entendrait en retard sur l'image.
- **La spatialisation reste en HRTF** : son coût est faible devant le reste (16,7 % d'un cœur
  contre 15,2 % en panoramique simple, pour le graphe d'avant correction).

## 3. Mesurer

- **Hors temps réel, sans dépendre de la machine** : le moteur du jeu branché sur un
  `OfflineAudioContext` rend une partition le plus vite possible (`tools/son.mjs`). Le temps
  mis, rapporté à la durée rendue, est la part d'un cœur que le graphe demande :
  `node tools/mesurer-son.mjs` (croisière, restes des sons finis, tension continue). Deux
  moteurs se comparent échantillon par échantillon sur la même partition, hasard à graine
  fixe : `node tools/comparer-son.mjs` (voir `docs/outils.md`).
- **En temps réel** : la charge du vrai fil audio se lit par le protocole de débogage de
  Chrome (`WebAudio.getRealtimeData` : part du budget consommée, régularité des rappels). Elle
  dépend de la charge de la machine : comparer deux versions dos à dos.
- **Pièges** :
  - le nombre de nœuds vivants que donne le protocole de débogage (`audioNodeCreated`,
    `audioNodeWillBeDestroyed`) suit le ramasse-miettes, pas les branchements : un nœud
    débranché y reste compté. Ce qui coûte, c'est ce qui est branché : le mesurer par le
    rendu hors temps réel ;
  - deux rendus hors temps réel du même moteur ne sont pas identiques au dernier bit
    (-110 à -160 dB d'écart) ;
  - débrancher un son à sa fin coupe la traîne de quelques millisecondes d'un son coupé net
    (la sonnerie du téléphone) : c'est l'écart de -77 dB, inaudible.

## Pistes

- La réverbération (une convolution de 2,8 s en stéréo) est le premier poste qui reste : elle
  ne dort jamais tant qu'un souffle l'alimente. Une réponse plus courte, ou un départ de
  réverbération coupé pour les souffles lointains, l'allégerait.
- Ne garder le souffle que des monstres proches (aujourd'hui, tous ceux de l'étage).
