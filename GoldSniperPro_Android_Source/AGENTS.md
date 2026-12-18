# AGENTS.md — GOLD SNIPER PRO (Android)

## Environnement de build (éphémère, à réinstaller si absent)
Le conteneur est réinitialisé régulièrement : `$HOME` (JDK, SDK, caches Gradle) disparaît alors
que `/workspace/recovery/build` persiste. Vérifier avant de coder : `ls ~/tools ~/android-sdk`.

```bash
# 1. JDK 17 (l'API Adoptium renvoie 307 : suivre la redirection avec curl -L)
curl -sL -o /tmp/jdk17.tar.gz "https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.21.1%2B2/OpenJDK17U-jdk_x64_linux_hotspot_17.0.21.1_2.tar.gz"
mkdir -p ~/tools && python3 -c "import tarfile;tarfile.open('/tmp/jdk17.tar.gz').extractall('/home/openhands/tools')"

# 2. SDK Android (unzip absent → python zipfile)
curl -sL -o /tmp/cmdline.zip "https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip"
mkdir -p ~/android-sdk/cmdline-tools && python3 -c "import zipfile;zipfile.ZipFile('/tmp/cmdline.zip').extractall('/home/openhands/android-sdk/cmdline-tools')"
mv ~/android-sdk/cmdline-tools/cmdline-tools ~/android-sdk/cmdline-tools/latest
chmod -R +x ~/android-sdk/cmdline-tools/latest/bin   # sinon « Permission denied »
yes | ~/android-sdk/cmdline-tools/latest/bin/sdkmanager --sdk_root=$HOME/android-sdk \
    "platform-tools" "platforms;android-35" "build-tools;35.0.0"

# 3. Build
export JAVA_HOME=$HOME/tools/jdk-17.0.21.1+2 ANDROID_HOME=$HOME/android-sdk
export PATH=$JAVA_HOME/bin:$PATH
echo "sdk.dir=/home/openhands/android-sdk" > local.properties
./gradlew :app:testDebugUnitTest :app:assembleDebug --console=plain
```

- Sans `JAVA_HOME` valide, Gradle s'arrête sur « JAVA_HOME is set to an invalid directory ».
- Build long (2–4 min à froid) : `nohup ... > /tmp/build.log 2>&1 &` puis `tail`.
- Pas de `/dev/kvm` ni de VT-x : aucun émulateur, donc **aucun test instrumenté ni test sur
  téléphone**. Ne jamais prétendre le contraire dans un rapport.

## Commandes
```bash
$HOME/gradle-src/gradle-8.11.1/bin/gradle --no-daemon assembleDebug testDebugUnitTest lintDebug
```
APK : `app/build/outputs/apk/debug/app-debug.apk`

## Contraintes produit non négociables
- Aucune exécution d'ordre, aucun mot de passe MT5, aucune connexion au compte.
- Aucun prix, signal ou résultat simulé : sans flux, afficher « DONNÉES NON CONNECTÉES ».
- `derivAppId` n'est jamais fourni par défaut (vide → l'UI affiche « Non configuré »).
- Le score de confiance se présente comme « qualité du setup », jamais comme probabilité.
- Aucune performance annoncée sans historique réel.

## Architecture
- `domain/`, `engine/` : Kotlin pur, zéro import Android (vérifiable par grep).
- `data/deriv` : protocole Deriv (parsing tolérant, deux variantes de nommage des symboles).
- `data/repo/MarketRepository` : machine à états (Idle/WaitingForNetwork/Connecting/Connected/Retrying/Failed).
- `ui/` : Compose + `MarketViewModel` ; flux coupé en arrière-plan via `LifecycleResumeEffect`.

## Réseau
- Endpoint public Deriv : `wss://api.derivws.com/trading/v1/options/ws/public`.
- Depuis ce sandbox la liaison réelle **fonctionne** (vérifiée lots 9.1/9.2) :
  `./gradlew :app:derivLiveCheck -PderivLiveSeconds=30`. Phase A = machine à états + symboles,
  Phase B = ticks sur indice 24/7, Phase C = décision d'alerte calculée sur les bougies réelles
  (texte exact de la notification). L'or est fermé le week-end : Phase A reste alors valide.
- Schémas officiels : `github.com/deriv-com/deriv-api-schemas/releases/latest/download/schemas.zip`.

## Service et notifications (lot 5)
- `MarketWatchRuntime` (singleton) possède la connexion : `acquire/release(WatchCaller)` avec
  compteur. Ne jamais créer un `MarketRepository` ailleurs, sinon double WebSocket.
- `MarketWatchService` : type `specialUse` + sous-type `market_data_streaming` (justification Play).
- `TradeEventPolicy` (pur) décide des notifications : fraîcheur (90 s cotation / 10 min bougies),
  unicité par signal, `seed()` depuis le statut Room au redémarrage.
- `AppNotifications` : canaux `surveillance_marche` (LOW), `signaux_trading` (HIGH) et
  `analyse_directionnelle` (DEFAULT, alertes BUY/SELL de l'analyseur).

## Alertes BUY/SELL (lot 9.2)
- `notify/AlertPolicy.kt` : cinq catégories indépendantes (`buyPotential`, `sellPotential`,
  `buyConfirmed`, `sellConfirmed`, `riskRefused`) + interrupteur général `analysisEnabled`.
  **Tous activés par défaut** : c'est une décision produit, pas un détail (en v2.0.1 les
  potentiels étaient coupés par défaut et l'utilisateur ne recevait rien).
- `notify/AnalysisAlerts.decide(snapshot, previous, policy)` : un événement par changement d'état,
  jamais de répétition. Un potentiel n'est jamais « CONFIRMÉ » ; une confirmation dont le lot
  minimum dépasse le budget devient `RISQUE_REFUSE` (« NON EXÉCUTABLE »), jamais une entrée.
- Identifiant de notification = `mode | état | sens | bougie` (`analysisNotificationId`) : deux
  signaux = deux notifications. Ne pas revenir à un identifiant par (mode, sens) : le nouveau
  signal écraserait l'ancien sans sonner.
- `AppNotifications.postAnalysis` refuse de publier si `!alert.notify` ou si la permission
  Android 13+ manque (retour `false`, testé).
- `MarketWatchRuntime.lastAlerts` expose la dernière décision par mode (affichée dans Scalp et
  Diagnostic) : c'est la réponse à « pourquoi je n'ai pas reçu d'alerte ».
- Tests Robolectric : `Robolectric.buildService` + `shadowOf(Looper.getMainLooper()).idle()`.
  Le runtime accepte un transport scripté via `MarketWatchRuntime.installForTest`.

## Journal Room (lot 4)
- Robolectric 4.14.1 télécharge `android-all` au premier lancement : le premier run de tests est long.

## Journal Room (lot 4, détail)
- `data/db/JournalDatabase` (v2, `exportSchema` dans `app/schemas/`), `Migrations.MIGRATION_1_2`.
- `signals` = signaux théoriques ; `manual_trades` = positions réelles (jamais créées seules).
- `JournalRepository.syncStatus` ne fait jamais reculer un statut (`rank`), et n'écrit
  `result_r` que pour TP3 (+2,2R) ou SL (−1R) : expiration/invalidation restent sans résultat.
- `JournalDatabase.build(context, name, mainThreadQueries = false)` : le flag est réservé aux
  tests Robolectric, la production passe par les exécuteurs Room.
- Tests Room sous Robolectric (`@Config(sdk = [34])`), base fichier réelle, fermée puis rouverte.

## Moteur de signaux (lot 3)
- `engine/SignalEngine.evaluate(symbol, m5, m15, quote, now)` : bougies clôturées uniquement,
  filtre spread → volatilité → tendance M5/M15 → croisement EMA9/21 → RSI/MACD/ADX.
- `engine/SignalTracker.evaluate(signal, m5, quote, now)` : PENDING → ACTIVE → EXPIRED /
  INVALIDATED / FINISHED_TP3 / FINISHED_SL. Stop prioritaire dans une bougie ambiguë.
- `engine/PositionSizing.plan(...)` : `lots = null` dès que le volume minimum dépasse le budget.
- Bandes ATR comparées avec ±2 % (`atrBandTolerance`) : une série à volatilité constante ne doit
  pas être classée « extrême ».

## Tests
- Les valeurs de référence des indicateurs viennent d'une implémentation Python indépendante
  (LCG graine 20251124, 220 bougies) reproduite à l'identique dans `Fixtures.kt`.
- `SignalFixtures.kt` : série calibrée (198 bougies de tendance, 10 de repli à −0,65, reprise
  à +0,30, mèche 0,30). Toute retouche de ces constantes exige de revérifier le score (82/100).
- Toute modification d'algorithme d'indicateur exige de régénérer ces constantes.

## Flux Deriv réel (v1.6) — mesures à ne pas perdre
- Endpoint public vérifié : `wss://api.derivws.com/trading/v1/options/ws/public`. Fonctionne
  **sans `app_id`** (le champ reste vide par défaut, l'app le signale comme « Absent (endpoint public) »).
- Symbole or = `frxXAUUSD` (« Gold/USD », commodities/metals). Le nom `XAUUSD` seul n'existe pas.
- Spread mesuré (40 cotations, 25/11/2026) : 0,74–1,24 USD, médiane 0,92. ATR M5 réel : 3,40 USD.
  Les plafonds d'origine (0,50 USD / 25 % ATR) refusaient 100 % des cotations → recalibrés à
  1,50 USD / 30 % (`EngineSettings`, justification en commentaire). Ne pas les redescendre sans mesure.
- La dernière bougie de `ticks_history` est **en cours** : `MarketRepository.closedCandles` la retire
  (`epoch + granularity <= now`). Fixtures réelles : 289 M5 → 288 clôturées, 281 M15 → 280.
- Captures réelles rejouées par `RealDerivPayloadTest` (`app/src/test/resources/deriv/`).
- Sur 24 h de bougies réelles, le moteur ne propose **aucun signal** (53 refus « pas de croisement
  EMA9/21 », 21 « volatilité trop faible »). C'est la sélectivité de la stratégie, pas un bug :
  ne pas relâcher les filtres pour « faire apparaître » un signal.

## Fraîcheur des données
- `domain/DataHealth.kt` = source unique : `MAX_QUOTE_AGE_SECONDS = 90`, `MAX_CANDLE_AGE_SECONDS = 900`.
- `MarketState.health(now)` → LIVE / STALE / UNAVAILABLE ; utilisé par `TradeEventPolicy`,
  `healthBanner()` (Compose) et l'écran Diagnostic. Toute nouvelle règle de fraîcheur va ici.

## Corrections v1.6.1 (retour terrain du 25/11/2026)
- Âge d'une bougie = depuis la **clôture** (`epoch + granularité`), jamais depuis l'ouverture.
  Sinon toute série M15 paraît périmée (une M15 ouverte il y a 27 min a clôturé il y a 12 min).
- Âge d'une cotation = depuis `Quote.receivedAtEpochSeconds` (horloge locale), jamais depuis
  l'epoch serveur : un téléphone en retard d'1 s affichait « -1 s ». `MarketRepository.applyQuote`
  estampille la réception ; `Quote.ageSeconds()` borne à 0.
- `MarketState.assess(now)` = **seul** verdict de fraîcheur (LIVE/STALE/UNAVAILABLE + motifs).
  `healthBanner(market, now)` (Accueil + Signaux), l'écran Diagnostic, `TradeEventPolicy` et
  les seuils de `EngineSettings` en dérivent. Ne jamais réintroduire de seuil local.
- `health()` contrôle **M5 et M15** ; M15 vide = UNAVAILABLE.
- `EngineSettings.maxCandleAgeSeconds` valait 600 alors que l'interface utilisait 900 : unifié
  sur `MAX_CANDLE_AGE_SECONDS`.
- Le moteur refuse aussi une M15 périmée (« Bougies M15 périmées »).

## Lot v1.7 — graphique + surveillance continue (26/11/2026)
- Onglet **Graphique** : `ui/ChartScreen.kt` (Compose) + `ui/chart/ChartMath.kt` (Kotlin pur,
  testé). Toute la géométrie (fenêtre visible, zoom, bornes, niveaux) vit dans `ChartMath` ;
  ne pas remettre de calculs de coordonnées dans le composable.
- `ChartMath.Viewport.panFromLatest` se compte **depuis la dernière bougie** : c'est ce qui
  garde la vue collée au direct quand une bougie arrive, sans recalcul des EMA
  (`remember(source)` sur la liste de bougies).
- Les niveaux du graphique viennent de `ChartMath.levels(signal)` : liste vide sans signal,
  jamais de niveau « au cas où ».
- Familles de refus : `engine/RefusalCatalog.kt` (9 familles). Ajouter un motif dans
  `SignalEngine.rejectionReasons()` **sans** le classer fait échouer `RefusalCatalogTest`
  (les scénarios font tourner le moteur pour de vrai). Nouveau motif v1.7 :
  « Confirmation M15 absente ».
- Vie du service : `service/ServiceStatus.kt` (`ServiceStatusStore` + `ServiceStatusStorage`
  injectable, `PrefsServiceStatusStorage` en production). Battement écrit à chaque
  rafraîchissement de notification (clé = connexion | tranche de 10 s | prix). Verdict :
  `RUNNING / NEVER_STARTED / STOPPED_BY_USER / KILLED_BY_SYSTEM / STOPPING` (seuil 180 s).
- `startForeground` est enveloppé : `ForegroundServiceStartNotAllowedException` ne doit jamais
  faire planter le service (on relâche la surveillance et on s'arrête proprement).
- Notification permanente = connexion + prix + heure + spread, ou « Reconnexion dans N s
  (tentative N) ». Jamais de prix inventé : « aucun prix reçu » sinon.
- Diagnostic : « Endpoint public — authentification non requise » seulement si le flux est
  `Connected` sans `app_id` ; l'`app_id` reste facultatif. Aucun identifiant MT5 n'est demandé.
- Version 1.7 : `versionCode 8`, 160 tests, lint 0 erreur. Livrables dans `/workspace/recovery/build`
  (APK, zip source, `RAPPORT_v1.7.md`) et servis depuis `/workspace/recovery/build/dl` (port 12000).

## Lot 8 — audit et banc de mesure (26/11/2026)
- `tools/backtest/` : portage Python **fidèle** de `SignalEngine.kt` (mêmes amorçages EMA/ATR/ADX,
  même ordre de filtres). Sert à mesurer une règle avant de l'écrire en Kotlin.
  `fetch_history.py` pagine `ticks_history` (1341 bougies/appel, `end` = epoch précédent) :
  12 pages M5 = 16 038 bougies ≈ 83 jours.
- Chiffres de référence (83,4 j, spread 0,92 USD, SL 1,2 ATR, TP 1/1,6/2,2 R) : 112 trades,
  48,2 % de TP atteint, PF 0,93, EV −0,205 R. Quatre variantes de règle de tendance testées,
  toutes indiscernables. Ne pas « améliorer » les filtres en espérant un gain démontré : mesurer.
- Constats d'audit à corriger avant tout nouveau réglage : `minScore = 0` (le score ne filtre
  rien), EMA200 calculée sur 300 bougies donc non convergée (−2,27 USD d'écart, 3,83 % des
  bougies changent d'état), EMA200 absente du graphique, libellé « EMA50/EMA200 non alignées »
  faux dans 91 % des cas (ce sont des replis), triple comptage du momentum dans le score.
- Deriv ne fournit **aucun volume** : pas de VWAP ni de volume profile. Pas de calendrier
  économique : afficher « non connecté », ne jamais inventer.

## Lot 8 — audit et banc de mesure (26/11/2026)
- `tools/backtest/` : portage Python **fidèle** de `SignalEngine.kt` (mêmes amorçages EMA/ATR/ADX,
  même ordre de filtres). Sert à mesurer une règle avant de l'écrire en Kotlin.
  `fetch_history.py` pagine `ticks_history` (1341 bougies/appel, `end` = epoch précédent) :
  12 pages M5 = 16 038 bougies ≈ 83 jours.
- Chiffres de référence (83,4 j, spread 0,92 USD, SL 1,2 ATR, TP 1/1,6/2,2 R) : 112 trades,
  48,2 % de TP atteint, PF 0,93, EV −0,205 R. Quatre variantes de règle de tendance testées,
  toutes indiscernables. Ne pas « améliorer » les filtres en espérant un gain démontré : mesurer.
- Constats d'audit à corriger avant tout nouveau réglage : `minScore = 0` (le score ne filtre
  rien), EMA200 calculée sur 300 bougies donc non convergée (−2,27 USD d'écart, 3,83 % des
  bougies changent d'état), EMA200 absente du graphique, libellé « EMA50/EMA200 non alignées »
  faux dans 91 % des cas (ce sont des replis), triple comptage du momentum dans le score.
- Deriv ne fournit **aucun volume** : pas de VWAP ni de volume profile. Pas de calendrier
  économique : afficher « non connecté », ne jamais inventer.

## v1.8 / lot 8.1 (26/11/2026)
- `engine/TrendAnalysis.kt` : règle de tendance M5 partagée par le moteur et le graphique.
  Décision inchangée depuis la v1.7 (`EMA50 > EMA200 ET close > EMA50`) ; quatre libellés
  distincts (non alignées < 0,25 ATR, repli haussier, repli baissier, indéterminée).
- `DerivProtocol.CANDLE_COUNT = 1000` / `CANDLE_COUNT_M15 = 400` : l'EMA200 amorcée par SMA
  a besoin de 891 bougies (`Indicators.emaWarmupBars(200) == 691` bougies de lissage).
  Ne jamais redescendre sous 891 pour le M5 : à 300 bougies l'EMA200 déviait de 2,27 USD.
- `EngineSettings.scoreProfile` : `V2_FAMILIES` (défaut, 4 familles 40/30/20/10) ou
  `V1_LEGACY` (7 critères v1.7, valeur gelée 83/100 dans `ScoreProfileTest`).
- `minScore = 50` (mesuré, pas arbitraire) ; zones RSI 52–70 / 30–48 (bande neutre 48–52).
- `ChartMath.series` calcule les EMA sur **toute** la série puis découpe 200 bougies.
- Mesures v1.8 (83,4 j, spread 0,92 + slippage 0,10) : 86 signaux, 51,2 % TP1, PF 0,71,
  EV −0,165 R. Sorties comparées : stop suiveur −0,200 R > TP fixe −0,229 R > BE −0,264 R >
  structure −0,315 R > partielle −0,369 R. Aucune n'est activée : écarts dans le bruit.

## v1.8.1 / lot 8.2 (26/11/2026)
- Étude des sorties sur **365 jours** (69 470 bougies M5) : `tools/backtest/lot82_study.py`
  + `fetch_history.py --granularity 300 --pages 60`.
- Protocole : développement 183 j (161 signaux) / validation 87 j (96) / test 87 j (98),
  entrées v1.8 figées, spread 0,92 + slippage 0,10.
- Résultat décisif : la meilleure variante en développement (sortie sur structure EMA21,
  +0,556 R) devient la pire en validation (−0,504 R, série de 42 pertes). Sur le test,
  aucune variante ne se distingue du TP fixe (IC bootstrap traversant zéro).
  **Sortie active inchangée : TP fixe 1R.**
- Espérance annuelle E1 : −0,081 R [−0,185 ; +0,023] → indistinguable de zéro ; à spread 0,50
  elle est de −0,012 R : le coût est le facteur dominant. ≈ 1 530 trades nécessaires pour un
  IC de ±0,05 R (≈ 4 ans).
- `engine/ExitManager.kt` : 3 politiques (TP_FIXE actif, TRAILING_ATR et
  INVALIDATION_STRUCTURE inactifs), 14 tests ; `EngineSettings.exitPolicy = TP_FIXE` par
  défaut, verrouillé par test. Ne pas activer sans validation hors échantillon.

## v1.8.2 / audit notifications (26/11/2026)
- **Cause racine trouvée** : `MainActivity` ne demandait `POST_NOTIFICATIONS` que dans le
  rappel du bouton de test. Sur Android 13+ la permission est refusée par défaut →
  `AppNotifications.postTradeEvent` renvoyait `false` en silence → aucune alerte BUY/SELL.
- Deuxième défaut : `MainActivity.createChannel()` créait un canal `gold_signals` distinct de
  `AppNotifications.CHANNEL_SIGNALS = "signaux_trading"` ; le test ne prouvait donc rien.
- Correctifs : `notify/NotificationPermission.kt` (demande auto unique, testée),
  `notify/NotificationLog.kt` (trace BUY/SELL/test/erreurs/événements non émis),
  `AppNotifications.postTest` (IDs 9001/9002, titre « TEST … aucune alerte réelle »),
  `TradeEventPolicy.lastSkipReason`, boutons de test BUY/SELL dans Diagnostic.
- Ne jamais réintroduire de canal de notification hors `AppNotifications.ensureChannels`.
- Limite connue : `TradeEventPolicy.seed` s'appuie sur un statut en mémoire ; après mort du
  processus un signal en cours peut être re-notifié une fois (D6, non corrigé).
- 228 tests, 0 échec. Lot 8.3 (structure de marché) **en pause** : H1 téléchargé, non implémenté.

## v1.8.3 / lot 8.3 — diagnostic des refus (26/11/2026)
- **Question posée** : « ATR 4,98 < seuil 5,69 → aucun signal, 208 événements non émis ».
- **Mesure** (1 an M5, 69 469 bougies) : croisement 36,9 % · tendance 20,7 % ·
  **volatilité 15,8 %** · spread 12,5 % · ATR extrême 9,6 % · signal 0,5 % (352/an).
  Retirer totalement le plancher ATR n'ajoute que +11 % de signaux : le plancher n'est
  pas la cause, c'est l'empilement des filtres.
- **208 « événements »** = 208 bougies M5 = 17,3 h ; P(0 signal) = 51 % à 0,96 signal/j.
  C'était aussi un défaut de mon compteur (il comptait les ticks sans signal suivi).
- **Variantes testées** : P10, plancher économique (coût ≤ 0,20 R), CONSERVATEUR, ACTIF,
  sans plancher, croisement 3/4 bougies. Bootstrap apparié : **toutes indistinguables**,
  aucune meilleure à la fois en validation et en test → **aucune activée**.
  L'ACTIF double la fréquence mais porte le DD de 20,8 → 27 R et les séries de 5 → 9.
- **Ajouts** : `engine/RefusalCode.kt` (code + `RefusalDetail` chiffré), `engine/RefusalStats.kt`,
  section « POURQUOI AUCUN SIGNAL ? » dans Diagnostic, `SignalToNotificationTest`
  (BUY et SELL réels → notification), libellé spread corrigé (30 % de l'ATR, pas 25 %).
- **Ne pas** réintroduire un comptage par tick : `RefusalStats` ne compte qu'une évaluation
  par bougie (`SignalPipeline.Output.evaluated`).
- 245 tests, 0 échec. Études : `tools/backtest/lot83_{study,addendum,cross}.py`.

## Lot 8.4 / analyse sessions + structure (26/11/2026) — AUCUNE activation
- Outils : `tools/backtest/lot84_structure.py` (sessions NY via zoneinfo + structure causale),
  `lot84_study.py` (6 combinaisons), `lot84_tests.py` (13 tests).
- **Résultat : aucun filtre ne survit hors échantillon.** BOS+retest : dev +0,194 R (n=52),
  validation −0,267 R (n=20), test −0,208 R (n=37) → exemple mesuré de surapprentissage.
  Session seule : dev +0,107 → val −0,288 → test −0,157. Structure alignée : −0,103 R
  contre −0,040 R pour la structure opposée (le sens de la structure n'aide pas).
- **Fait marquant** : 6 620 cassures confirmées, 5 149 (77,8 %) invalidées sous 3 bougies.
  Un filtre BOS naïf sélectionne donc du bruit de mèche.
- Puissance : sd = 1,00 R, MDE ±0,28 R à n=98. Un sous-échantillon de 20-40 trades ne peut
  rien démontrer. Pour retester un filtre : 3 ans de M5 (~1 000 signaux, MDE ±0,09 R).
- **Sessions** : en heure de New York (jamais UTC fixe ni heure téléphone). Asie 19-03,
  Londres 03-08, chevauchement 08-12, NY 12-17, fermé 17-19.
- **Causalité** : un pivot n'existe qu'à `index + PIVOT_K` (2). Test de troncature sur
  données réelles : l'état à j est identique avec et sans les barres suivantes. Ne jamais
  casser cette propriété en réécrivant `Structure`.
- Application **inchangée** (v1.8.3, versionCode 12). Rapport : `RAPPORT_LOT8.4.md`.

## Lot 8.5 / étude des sorties (26/11/2026) — TP 1R CONSERVÉ
- Outils : `tools/backtest/lot85_exits.py` (simulateur en **prix d'exécution**),
  `lot85_study.py` (E0–E4), `lot85_tests.py` (14 tests).
- **Résultat : le réglage optimal sur le développement est « ne rien changer ».** Meilleure
  prise partielle = 1,0 R (= le TP actuel, non-événement), meilleur break-even = 1,0 R
  (le TP est déjà touché). Toutes les variantes qui font quelque chose sont pires.
- **Anatomie** : 61,8 % des trades atteignent +0,5 R, 55,6 % +0,75 R, **37,9 % +1 R**,
  12,8 % +1,5 R, 5,1 % +2 R. MAE médian −1,05 R, 74,1 % descendent à −0,5 R.
  C'est pourquoi couper sous 1 R ou protéger tôt détruit l'espérance : ratio 1:1, seul le
  taux de réussite compte.
- Prise partielle 0,5 R/25 % : réussite 73 % mais PF 0,39 en test (−0,310 R). Piège classique.
- Seul candidat à retester : **sortie temporelle 6 bougies si |R| < 0,3** (DD 25,7 contre
  32,4 en validation, MAE −0,89 contre −1,20) — mais aucun gain d'espérance démontré.
- Coût médian mesuré : **0,169 R** par trade → seuil de rentabilité à 58,5 % de réussite ;
  on mesure 54,7 %.
- **Convention à conserver** : entrée/sortie aux prix d'exécution (spread/2 + slippage),
  stop prioritaire si stop et cible dans la même bougie, BE à entrée + coût (= 0 R net).
- Application inchangée (v1.8.3). Rapport : `RAPPORT_LOT8.5.md`.

## Lot 8.6 / spread et coûts (26/11/2026) — AUCUNE activation
- Outils : `fetch_ticks_live.py` (bid/ask temps réel), `lot86_ticks.py` (statistiques +
  cohérence ticks/bougies), `lot86_study.py` (scénarios A–G, filtre économique),
  `lot86_tests.py` (10 tests). Données brutes : `tools/backtest/data/ticks_london_*.json`.
- **Spread réel mesuré : 0,62–0,65 USD** (2 fenêtres, session de Londres, ATR ≈ 4,
  240 ticks), et non 0,92. Part du temps > 0,80 : 0 %. `ticks_history` ne publie que le
  milieu : **le spread historique n'existe pas** dans l'API publique.
- **Conséquence chiffrée** : coût médian 0,169 R → 0,115 R ; espérance annuelle −0,074 R →
  −0,025 R ; sans frais (contrefactuel) +0,094 R. Les coûts expliquent le signe négatif,
  mais la marge brute n'est pas distinguable de zéro (±0,10 R).
- **Ne pas changer le moteur** : le filtre économique (coût > x % du risque) recoupe à 99 %
  le plancher d'ATR du lot 8.3 au seuil 0,15, et échoue hors échantillon (seuil 0,12 :
  dev +0,163 → val −0,261 → test −0,205).
- **Cohérence des flux** : bougie M5 complète reconstruite depuis les ticks = clôture API au
  cent près. Aucune donnée MT5 disponible → aucune comparaison MT5 affirmée.
- **Pour les prochains lots** : utiliser spread 0,62 + slippage 0,10 (borne haute 0,92).
  Les classements des lots 8.2–8.5 restent valides (même coût pour toutes les variantes).
- Piste proposée (non faite, à valider) : journaliser bid/ask localement dans l'app pour
  obtenir la répartition réelle du spread par session.

## Lot 8.7 / collecte du spread (26/11/2026) — v1.9.0 (code 13)
- **Feature ajoutée** (aucune règle touchée) : section Diagnostic « COLLECTE DU SPREAD ».
  - `data/db/SpreadEntities.kt` (`spread_ticks`, index unique epoch+bid+ask), `SpreadDao.kt`,
    `JournalDatabase` v3 + `Migrations.MIGRATION_2_3` (nouvelle table seulement), `schemas/3.json`.
  - `domain/spread/` : `MarketSession` (heure de New York, DST via java.time), `SpreadSample`,
    `SpreadStats` (médiane, P90, P95 par rang).
  - `data/spread/SpreadRecorder` (invalide / périmé > 30 s / futur > 5 s / doublon / 1 tick/s /
    reconnexion = cadence remise à zéro), `SpreadRepository` (agrégats SQL, export CSV, purge 7 j).
  - `runtime/SpreadCollector` + **un appel** dans `MarketWatchRuntime.updateSignal`.
- **Protections** : bid/ask réels exigés (jamais de milieu substitué), rien hors connexion,
  index unique en base, rétention 7 jours, aucun envoi réseau.
- **Diff contre v1.8.3** : aucun fichier de `engine/` ni `notify/` modifié (vérifié par diff des
  arborescences). Fichiers touchés : build.gradle.kts, JournalDatabase, Migrations,
  MarketWatchRuntime, DiagnosticScreen, DiagnosticViewModel.
- **Tests : 285, 0 échec** (+40 : MarketSession 7, SpreadStats 7, SpreadRecorder 8,
  SpreadRepository 10, SpreadCollector 8). Robolectric + vraie base SQLite.
- **Environnement de build (à retenir)** : JDK 17 dans `~/tools/jdk-17.0.21.1+2`,
  SDK Android dans `~/android-sdk`, `local.properties` = `sdk.dir`. Commande :
  `export JAVA_HOME=~/tools/jdk-17.0.21.1+2 ANDROID_HOME=~/android-sdk && ./gradlew :app:testDebugUnitTest`
  (ou `:app:assembleDebug`). Sans ces variables, Gradle échoue (« JAVA_HOME is not set »).
- Prochaine étape utile : laisser tourner la collecte plusieurs jours, exporter le CSV, puis
  analyse par session/heure avec `tools/backtest/lot86_ticks.py` (même format epoch/bid/ask).

## Lot 9 / analyse directionnelle M5-M15 (26/11/2026) — v2.0.0 (code 14)
- **Lecture seule** : affichage d'une analyse BUY/SELL/NEUTRE, aucune règle d'entrée modifiée.
  `SignalEngine`, `SignalTracker`, `SignalPipeline`, `ExitManager`, `EngineSettings`,
  `PositionSizing`, `data/db/*`, `data/spread/*` : aucun diff.
- `engine/analysis/` : `AnalysisMode` (M5 : M5/M15/H1 ; M15 : M15/H1/H4), `CandleAggregator`
  (agrégation de bougies CLÔTURÉES, période incomplète jetée), `MarketStructure` (swings,
  BOS/CHOCH sur clôture), `DirectionalAnalyzer` (score 100 points en 7 familles, portes de
  données / techniques / budget séparées), `AnalysisInputs` (seul point d'assemblage des TF).
- `notify/AnalysisAlerts` : 4 événements + invalidation, anti-répétition par signature
  `mode|état|direction` (pas de rappel à chaque bougie). `AlertPreferences` : alertes analyse
  ON, alertes « potentiel » OFF par défaut. `AppNotifications.postAnalysis` + canal
  `analyse_directionnelle`, id = 5000 + mode*10 + sens.
- UI : onglet « Scalp » (`AnalysisScreen`, `AnalysisViewModel`), sélecteur M5/M15, cartes
  Analyse / Score / Signal d'entrée séparées, facteurs détaillés.
- **Résultat clé** : à 50 USD et 0,25 USD de risque, le lot mini 0,01 (stop 1,2×ATR ≈ 3 USD)
  dépasse TOUJOURS le budget → `executionBlocked`, aucune alerte de confirmation. C'est mesuré,
  pas supposé (backtest : 0 exécutable sur 766 confirmations M5).
- **Backtest même code** : `./gradlew :app:analysisBacktest` (voir `tools/backtest/lot9_backtest_raw.txt`).
  M5 : 300 trades, −0,184 R, PF 0,69, négatif sur dev/val/test. M15 : 92 trades, +0,029 R,
  PF 1,06, mais développement négatif → **aucun mode activé**.
- Tests : 331, 0 échec (+46 : Analyzeur 14, Modes 4, Structure 7, Agrégateur 6, Alertes 11,
  Notifications 4). Notifications vérifiées dans le `NotificationManager` Robolectric.
- `CANDLE_COUNT_M15` passé de 400 à 1000 pour que le contexte H4 du mode M15 existe (≈62 H4).

## Lot 9.1 / connexion Deriv (26/11/2026) — v2.0.1 (code 15)
- **Symptôme** : v2.0.0 restait sur « CONNEXION… » avec un socket pourtant ouvert et l'historique chargé.
- **Cause 1** : `Connected` n'était posé que dans `applyQuote` → sans tick (marché fermé), état figé.
- **Cause 2** : toute trame `error` levait une exception → session fermée → boucle de reconnexion.
- **Cause 3** : Deriv renvoie les erreurs d'abonnement avec le `msg_type` de la requête
  (`"msg_type":"ticks"` + objet `error`), donc `parseFrame` les ignorait. Toute lecture d'erreur doit
  tester la présence de `error` **avant** `msg_type`.
- **Cause 4** : `TimeoutCancellationException` est une `CancellationException` → un handshake lent
  arrêtait définitivement la boucle de reconnexion. Convertir les délais en `IOException`.
- **Cause 5** : `closeSession()` fermait « le transport courant » → au redémarrage rapide du service,
  le `finally` de l'ancienne session fermait le socket de la nouvelle. Un socket par session.
- **Nouvel état** `ConnectionState.WaitingForMarket` (« MARCHÉ FERMÉ ») + `MarketState.lastKnownPrice`
  (repli sur la clôture M5, étiqueté comme tel) + `DerivDiagnostics` affiché dans Diagnostic.
- **Mesures serveur réelles (26/11/2026)** : endpoint `wss://api.derivws.com/trading/v1/options/ws/public`
  → handshake 101 sans `app_id` ; `active_symbols` = 95 entrées avec `underlying_symbol` (pas `symbol`) ;
  `ticks_history` M15 count=1000 → 759 bougies ; M5 count=1000 → 936 bougies ; `ticks`+subscribe sur
  `frxXAUUSD` → `MarketIsClosed` (l'or ferme la nuit : réouverture 00:00 UTC). Le passage de 400 à 1000
  en M15 n'est **pas** en cause.
- **Contrôle de connexion réelle** : `./gradlew :app:derivLiveCheck -PderivLiveSeconds=30`
  (`app/src/test/java/com/goldsniper/pro/tools/DerivLiveCheck.kt`) : phase A = or via `MarketRepository`,
  phase B = ticks réels sur un indice 24/7 (`1HZ100V`) pour prouver la chaîne tick → `Quote`.
  Code de sortie non nul si la connexion réelle n'est pas prouvée.
- Tests : 344, 0 échec (+13 dans `MarketRepositoryReconnectTest`). Les doublons de transport des tests
  doivent appeler `listener.onOpen()`, sinon ils ne représentent plus un vrai WebSocket.
- **Environnement** : le conteneur peut être réinitialisé entre deux sessions (`~/tools/jdk*`,
  `~/android-sdk`, `~/.gradle` disparaissent, `local.properties` est à recréer). Réinstallation sans
  `apt` : Temurin via `api.adoptium.net` + `commandlinetools-linux` extraits avec Python (`zipfile`,
  `tarfile`), puis `sdkmanager "platform-tools" "platforms;android-35" "build-tools;35.0.0"`.

## Lot 9.2 / notifications BUY-SELL (27/11/2026) — v2.0.2 (code 16)
- **Symptôme** : BUY POTENTIEL affiché en M5, aucune notification.
- **Cause 1 (principale)** : `AlertPreferences.potentialAlertsEnabled` valait `false` par défaut.
- **Cause 2** : une confirmation bloquée par le budget (lot 0,01 > 0,25 USD, cas normal sur l'or)
  était requalifiée en POTENTIEL → muette elle aussi avec la cause 1. Elle est maintenant
  `RISQUE_REFUSE`, texte « CONFIRMÉ mais NON EXÉCUTABLE ».
- **Cause 3** : identifiant `base + mode + sens` + `setOnlyAlertOnce(true)` → le nouveau signal
  écrasait l'ancien sans sonner. Identifiant = `mode | état | sens | bougie`.
- **Cause 4** : `postAnalysis` publiait une alerte `AUCUN` (notification vide) ; garde ajoutée.
- **Mesures réelles (27/11/2026 03:41 UTC, marché ouvert)** : handshake 101, 875 M5 / 739 M15,
  8 ticks `frxXAUUSD` ; Phase C → `POTENTIEL BUY` M5 (score 80) et M15 (score 67), décision
  `BUY_POTENTIEL`, texte de notification complet (prix 3629,41, SL 3620,66, TP1-3).
- **Tests** : 361, 0 échec (+17). `AlertsWhileScreenOffTest` prouve la publication **sans aucun
  écran** (service seul) via le `NotificationManager` Android réel (Robolectric).
- **Limite** : pas de téléphone ni d'émulateur (pas de KVM) → la vérification sur appareil reste à
  faire par l'utilisateur (bouton TESTER NOTIFICATION dans Diagnostic, `dumpsys notification`).

## Captures d'écran sans téléphone (lot 9.3)
- Pas de `/dev/kvm` : aucun émulateur. Les écrans sont rendus par **Robolectric en mode
  graphique natif** (`@GraphicsMode(NATIVE)`, Skia) et capturés en PNG réels.
- `captureToImage()` de Compose **échoue** sous Robolectric (`forceRedraw` attend une frame qui
  n'arrive jamais → `ComposeTimeoutException`). Il faut dessiner la vue soi-même :
  `decorView.draw(Canvas(Bitmap.createBitmap(w, h, ARGB_8888)))` après
  `rule.waitForIdle()` + `ShadowLooper.runUiThreadTasksIncludingDelayedTasks()`.
- Modèles : `ui/ScalpModesRenderTest.kt` (deux modes + captures), `ui/ScalpNarrowScreenTest.kt`
  (320 dp / police 1,6×), `ui/NavigationTabsRenderTest.kt` (sept onglets).
  Les trois composent la **vraie** `GoldSniperApp`, pas un écran isolé.
- `@Config(qualifiers = "w360dp-h640dp-xhdpi")` pour la taille ; la police se règle par
  `rule.activity.resources.configuration.fontScale = …` **avant** `setContent`.

## Lot 9.3 / modes M5-M15 (27/11/2026) — v2.0.3 (code 17)
- **Constat** : les sélecteurs n'ont jamais été supprimés (bloc identique v2.0.1 → v2.0.2,
  vérifié par diff des archives). Rendu réel de la v2.0.2 : les deux présents à 411/360/320 dp.
- **Défauts réels corrigés** : barre d'onglets à 9 sp dont les sept libellés se repliaient
  (« Accue il », « Graphiqu e ») → 8 sp sur une ligne ; deux `FilterChip` de 11 sp qui
  devenaient identiques (« SCALPING … ») à 320 dp / police 1,6× → sélecteur pleine largeur où
  **le timeframe est l'élément principal** ; statut « CONFIRMÉ » affiché alors que le signal était
  bloqué par le budget → badge **RISQUE REFUSÉ** en rouge.
- Le sélecteur porte `contentDescription = mode.label` : c'est ce que lisent TalkBack et les
  tests (`onNodeWithContentDescription("SCALPING M5")`). Les `Text` enfants sont « SCALPING »
  puis « M5 » : ne pas revenir à un seul `Text("SCALPING M5")`, il se tronque.
- Ne pas réintroduire de sélecteur horizontal non contraint : une `Row` de chips déborde et
  coupe le second mode. Deux `weight(1f)` + libellé principal court = jamais coupé.

## LOT 10 (27/11/2026) — risque réel, price action, quatre états (v2.2.0, code 19)
- `RiskGate` est **branché** : `MarketWatchRuntime.analyze()` est `suspend` et lit
  `journal.exposure(now)` (3 agrégats SQL, aucun double comptage) avant d'appliquer la porte.
- `manual_trades.closed_volume_lots` (migration **v3→v4**, ajoutée à `Migrations.ALL`) permet
  les clôtures partielles : le risque restant = (volume_lots − closed_volume_lots).
- Journée comptable = minuit **America/New_York** (`RiskExposure.dayStartEpoch`).
- États : POTENTIEL / CONFIRMÉ (technique seule, pas de verdict de risque) / AUTORISÉ
  (`riskStatus == "AUTORISE"`) / RISQUE REFUSÉ. Ne jamais déduire AUTORISÉ de `!executionBlocked`.
- `PriceAction.detect()` mesure des figures **sans points de score** (barème figé à 100).
- **Arithmétique à retenir** : à 50 USD / 1 %, un stop M5 de 1,2×ATR(0,78) coûte 1,09 USD au lot
  mini → RISQUE REFUSÉ. C'est attendu, pas un bug. Ne pas « corriger » en forçant 0,01 lot.

## Restauration du 18/12/2026 — état vérifié
- Projet reconstruit depuis l'historique de la conversation partagée (sandbox d'origine disparu) :
  `196` fichiers Kotlin, `versionCode 40`, `versionName 3.0.4`.
- Deux corrections manuelles après reconstruction :
  `MarketWatchRuntime.kt` (import `com.goldsniper.pro.domain.ConnectionState` manquant) et
  `SignalToNotificationTest.kt` (`lateinit var context`).
- Fixtures `app/src/test/resources/deriv/*.json` re-capturées sur l'endpoint public le 18/12/2026
  (95 symboles, 289 bougies M5/M15) : les constantes de `RealDerivPayloadTest` (epoch de capture,
  prix, nombre de bougies) ont été mises à jour en conséquence.
- Build : `gradle --no-daemon assembleDebug testDebugUnitTest` → `588 tests, 0 échec, 3 ignorés`.
  JDK 21 + Android SDK 35 + Gradle 8.11.1 dans `/workspace/toolchain`.
