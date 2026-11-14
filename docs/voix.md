# Faire jouer des voix de synthèse : la méthode qui marche

Retour d'expérience de Crunch (repris pour Beauséjour), à réutiliser pour tout jeu three.js qui embarque des répliques
pré-enregistrées. Le code est dans `tools/generer_voix.py`, les règles dans `CLAUDE.md`.

## La chaîne

1. **Une seule source pour les répliques** : `src/lines.json`, lu par le jeu (sous-titres) et
   par le générateur. Chaque réplique déclare qui parle (`who`), son ton (`tone`), le texte
   affiché (`text`), et au besoin le texte lu (`say`) et le son exigé (`pronounce`).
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
  novembre 2026) : Nina dicte le code en deux paires de chiffres (« Vingt-deux. Trente. »).
  Whisper écrit les nombres en chiffres : le générateur les remet en lettres (`spell_digits`)
  avant de comparer, sinon toute prise passe pour ratée et le contrôle laisse filer une prise
  qui s'emballe (10 s de bredouillis pour « Vingt-deux »). Le générateur compte un plantage comme une prise ratée, s'arrête avec
  un message clair si toutes plantent, et réécrit le manifeste après chaque réplique : un arrêt
  ne fait pas refaire des heures de génération.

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
