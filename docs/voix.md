# Faire jouer des voix de synthèse : la méthode qui marche

Retour d'expérience de Crunch (repris pour Beauséjour), à réutiliser pour tout jeu three.js qui embarque des répliques
pré-enregistrées. Le code est dans `tools/generer_voix.py`, les règles dans `CLAUDE.md`.

## La chaîne

1. **Une seule source pour les répliques** : `src/lines.json`, lu par le jeu (sous-titres) et
   par le générateur. Chaque réplique déclare qui parle (`who`), son ton (`tone`), par où
   (`via`), puis, pour chaque langue du jeu (`fr`, `en`), le texte affiché (`text`), et au
   besoin le texte lu (`say`) et le son exigé (`pronounce`). Les enregistrements d'une langue
   vont dans `assets/voix/<langue>/`, avec leur `manifest.json` ; le jeu lit ceux de sa langue.
   Le générateur n'enregistre que le français (`LANGUAGE` de `generer_voix.py`) : timbres
   Piper, tons, Whisper et contrôle de prononciation sont réglés pour lui. Une langue sans
   enregistrements (l'anglais, pour l'instant, au manifeste vide) passe par la synthèse du
   navigateur, dans sa langue (`utterance.lang`).
2. **Génération hors ligne, sur GPU**, de MP3 versionnés avec un `manifest.json` qui porte une
   signature par réplique. Le jeu ne dépend d'aucun service, et une réplique dont le texte a
   changé sans être réenregistrée retombe sur la synthèse du navigateur.
3. **Contrôle automatique de chaque prise**, et plusieurs prises par réplique (graines
   différentes) : on garde la première qui passe, sinon la meilleure, et on liste les douteuses
   pour une écoute humaine. Un modèle génératif rate une prise sur trois ou quatre ; trier
   coûte moins cher que corriger.

## Ce que Chatterbox Multilingual sait faire, et ce qu'il ne sait pas

- Il copie le **timbre** d'un extrait de référence et imite la **prosodie** (mélodie, débit,
  émotion) des six premières secondes de cet extrait. C'est le levier principal : un extrait
  plat donne des répliques plates.
- Il n'accepte **aucune consigne** d'émotion ni d'intonation en texte. `exaggeration` dose une
  intensité générale. Passer de 0,7 à 1,0 n'a rien changé aux questions.
- Le timbre et la prosodie peuvent venir de **deux extraits différents** : le timbre de
  `prepare_conditionals`, la prosodie des jetons `cond_prompt_speech_tokens` d'un autre extrait.
  Crunch garde le timbre Piper et fabrique, par ton, des extraits de style que Chatterbox
  enregistre lui-même sur des phrases d'amorce écrites dans ce ton (il joue d'après le sens du
  texte).
- La ponctuation compte : « ?? » fait monter la voix plus franchement que « ? » (montée finale
  moyenne de 5,6 demi-tons contre 4,0). `cfg_weight` bas aplatit les questions.
- Une phrase très courte lue seule sort mal ; une question lue avec l'affirmation qui la
  précède prend une mélodie moyenne. D'où le découpage : chaque question dans son morceau,
  les phrases trop courtes accolées à leur voisine.

## Mesurer au lieu de deviner

- **Les mots** : Whisper. Il corrige ce qu'il entend (homophones, mots mal prononcés), donc il
  ne juge pas une prononciation.
- **Les sons** : un reconnaisseur de phonèmes (wav2vec2 espeak) et une expression régulière
  (`pronounce`), par exemple « l y s [ɛe] » pour un « non plus » sans s final.
- **La mélodie** : le détecteur de hauteur de Praat (`praat-parselmouth`), bien plus fiable
  que `librosa.pyin`, qui faisait des sauts d'octave. Tout se compte en demi-tons. Une
  question en français, c'est une montée franche sur la dernière syllabe (5 demi-tons et
  plus), une fin qui reste le point haut, et une voix qui ne descend pas sous son registre
  habituel. Une montée de 1,6 demi-ton passe un contrôle naïf sans s'entendre comme une
  question.
- **Avant de régler un paramètre**, une petite expérience chiffrée (quelques questions, quatre
  à six graines par réglage, avec leurs versions affirmatives pour comparer) tranche en dix
  minutes ce qu'une impression d'écoute ne tranche pas.

## Écueils

- Le GPU d'un portable fait une prise courte en 2 à 7 secondes : une expérience de 300 prises
  dure une demi-heure. Lancer en tâche de fond, viser petit.
- `pkill -f motif` tue aussi le shell qui contient ce motif dans sa ligne de commande.
- La mesure ne remplace pas l'oreille : elle écarte les ratés, puis on écoute les prises
  signalées et les extraits de style du cache.
- Un texte d'une syllabe (« Un. ») fait planter l'analyseur d'alignement de Chatterbox
  (`IndexError` dans `alignment_stream_analyzer`), à toutes les graines : il faut une réplique
  plus longue. Un nombre court seul passe, lui (« Trente. », « Dix. », « Vingt, » : essai de
  novembre 2026) : Nina dicte le code en deux paires de chiffres (« … vingt-deux, trente. »).
  Whisper écrit les nombres en chiffres : le générateur les remet en lettres (`spell_digits`)
  avant de comparer, sinon toute prise passe pour ratée et le contrôle laisse filer une prise
  qui s'emballe (10 s de bredouillis pour « Vingt-deux »). Le générateur compte un plantage comme une prise ratée, s'arrête avec
  un message clair si toutes plantent, et réécrit le manifeste après chaque réplique : un arrêt
  ne fait pas refaire des heures de génération.
- Chatterbox redit parfois la fin d'un morceau (« Tu joues les veilleurs de nuit ? De nuit. »,
  « L'ascenseur ? L'ascenseur. »), surtout après une question courte. Deux mots de trop sur
  vingt laissent la fidélité à 0,94 : la prise passait. Le générateur compare donc aussi les
  lettres entendues à celles du texte (`added_speech`) et rejette tout passage en trop de
  `ADDED_LETTERS` lettres ou plus. Lettres collées et non mots : Whisper découpe à sa façon
  (« Beau Séjour », « Par le tout bas »), et un mot voisin mal entendu (« les » devenu
  « des ») transforme l'ajout en remplacement, qu'une comparaison mot à mot ne voit pas.
- Whisper invente sur un extrait d'une seconde donné à nu : un quart des nombres du code
  (« Quarante. », 0,8 s) ressortaient « Sous-titrage Société Radio-Canada ». Une demi-seconde
  de silence de chaque côté (`WHISPER_PADDING`) le fait transcrire juste.
- Réécouter tout le stock après avoir durci un contrôle : la signature d'une réplique ne
  dépend pas des contrôles, donc rien n'est refait de lui-même. On repasse chaque MP3 dans
  Whisper avec les fonctions du générateur, et on supprime les fautifs pour les faire refaire.

## Une phrase dont un mot change à chaque partie

Le code de Nina est tiré au hasard : dix mille phrases possibles, qu'on n'enregistre pas.
Dire l'amorce puis chaque nombre dans sa propre réplique donnait « Le code, c'est. Soixante.
Soixante-quatre. » : trois fins de phrase, trois silences. Ce qui marche :

- couper la phrase à une pause naturelle, et une seule. L'amorce porte le premier nombre et
  finit par une virgule, qui laisse la voix en suspens (`codeStart60` : « Le code de la porte,
  c'est soixante, ») ; le second nombre clôt la phrase (`code64` : « Soixante-quatre. »). Deux
  cents enregistrements pour dix mille codes ;
- les jouer d'une traite : `Voice.say` prend un tableau de répliques, affiche un seul
  sous-titre et enchaîne les enregistrements sans le silence ni le grésillement qui séparent
  deux répliques ;
- la virgule finale ne fait pas dériver Chatterbox : les cent amorces ont passé les
  contrôles, une seule après retouche (« quatre-vingt-un, » sortait bredouillé à toutes les
  graines, « quatre-vingt un, » dans `say` passe du premier coup) ;
- laisser le jeu poser la pause. Le silence à la fin d'une prise varie de 0 à 0,4 s : d'un
  code à l'autre, le second nombre collait au premier ou traînait. L'encodage coupe donc le
  silence final de chaque fichier, et `voice.js` met la même pause de virgule (`BREATH`)
  entre deux enregistrements d'une phrase.

## État : pas encore satisfaisant à l'oreille

Après les tons, les extraits de style, « ?? » et le contrôle de la mélodie, les questions passent
les mesures mais ne sonnent toujours pas comme des questions à l'écoute (verdict de Franck, en
novembre 2026). Les mesures écartent les ratés, mais ne captent pas ce qui manque. On garde ces
voix pour le moment. Une nouvelle tentative devrait d'abord faire décrire ce qui cloche par une
écoute (débit, accent d'insistance, qualité de voix ?) avant de changer de levier.

## Si Chatterbox ne suffit plus

Qwen3-TTS (Apache 2.0, français) accepte des consignes de jeu en langage naturel avec ses
modèles VoiceDesign et CustomVoice, mais son modèle de clonage (Base) n'en prend pas. Il faudrait
alors créer les voix par description plutôt que par clonage, ou s'en servir pour fabriquer des
extraits de style expressifs donnés ensuite à Chatterbox.
