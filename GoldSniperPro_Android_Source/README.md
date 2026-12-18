# GOLD SNIPER PRO — prototype Android (v1.8)

Application Android native (Kotlin + Jetpack Compose), interface française.
XAUUSD, M5 avec confirmation M15, broker cible Deriv MT5. **Aucun ordre n'est exécuté** :
l'application produit des niveaux, les entrées et sorties restent manuelles sur MT5.

## État réel de cette version

| Élément | État |
|---|---|
| Interface (6 onglets, français) | Opérationnelle — dont l'onglet **Graphique** ajouté en v1.7 |
| Liaison WebSocket à l'API publique Deriv | **Vérifiée le 25/11/2026** : poignée de main WSS réussie sur `wss://api.derivws.com/trading/v1/options/ws/public` |
| Découverte du symbole via `active_symbols` | **Vérifiée sur la réponse réelle** : 95 symboles, `frxXAUUSD` = « Gold/USD », marché ouvert |
| Bougies M5 / M15 (`ticks_history`, `style: candles`) | **Vérifiées sur données réelles** : 289 bougies M5 et 281 M15 capturées, dont la bougie en cours |
| Flux de ticks (`ticks`, `subscribe: 1`) | **Vérifié sur données réelles** : cotations bid/ask reçues en continu |
| Indicateurs EMA / RSI / MACD / ADX / ATR | Implémentés, vérifiés contre une implémentation de référence indépendante |
| Moteur de signaux BUY/SELL, SL/TP, score | Testé sur fixtures et **exécuté sur 288 bougies réelles** — aucune validation de rentabilité |
| Journal persistant (Room) | Développé et testé (lot 4) : signaux théoriques + positions réelles séparées |
| Service de premier plan + notifications | Développé et testé (lot 5, renforcé en v1.7 : prix dans la notification, diagnostic d'interruption) — **jamais vérifié sur un téléphone** |
| Fraîcheur des données (`DataHealth`) | Règle unique (v1.6.1) : cotation > 90 s, ou clôture M5 **ou M15** > 15 min → tout signal est marqué **non exploitable**, sur les 3 écrans comme dans les notifications |
| Écran Diagnostic | Développé : endpoint public (sans authentification), origine des données, symbole, âge des données, spread, plafonds du moteur, vie du service, notifications |

Tant qu'aucune cotation n'est reçue, l'application affiche « DONNÉES NON CONNECTÉES ».
Aucun prix, aucun signal et aucun résultat ne sont simulés.

## Vérifications sur flux Deriv réel (v1.6)

Ces points ont été mesurés depuis l'environnement de build, avec le même endpoint que l'application.
Les réponses brutes sont conservées dans `app/src/test/resources/deriv/` et rejouées par les tests.

| Point | Résultat mesuré |
|---|---|
| Endpoint | `wss://api.derivws.com/trading/v1/options/ws/public` — DNS 104.18.12.218 / 104.18.13.218, poignée de main WSS acceptée |
| `active_symbols` | 95 symboles ; l'or s'appelle `frxXAUUSD` (« Gold/USD », commodities/metals, ouvert) |
| Ticks | `{'quote': 3522.53, 'bid': 3522.20, 'ask': 3522.85, 'epoch': 1795605939, 'pip_size': 2}` |
| Bougies | 289 bougies M5 et 281 M15 ; la dernière bougie est **en cours de formation** et est exclue du calcul |
| Spread | 40 cotations relevées : 0,74 à 1,24 USD, médiane 0,92 USD |
| ATR M5 | 3,40 USD (14 périodes) sur la même capture |
| Décision du moteur | Sur les 288 bougies clôturées : **aucun signal** ; refus motivés (53 « aucun croisement EMA9/21 récent », 21 « volatilité trop faible », 13 « tendance M5 indécise ») |

### Conséquence : plafonds de spread recalibrés

Les plafonds d'origine (0,50 USD absolu, 25 % de l'ATR) avaient été choisis sans mesure.
Sur le flux réel, ils refusaient **100 % des cotations** : l'application serait restée muette.

| Réglage | Avant | Après | Justification |
|---|---|---|---|
| `maxSpreadUsd` | 0,50 | **1,50** | médiane mesurée 0,92, maximum 1,24 |
| `maxSpreadAtrRatio` | 0,25 | **0,30** | 0,25 × 3,40 = 0,85 < médiane ; 0,30 × 3,40 = 1,02 laisse passer une cotation normale |

Le spread du flux Deriv n'est pas celui payé sur MT5 : ce filtre sert à écarter une anomalie,
pas à arbitrer le coût d'entrée. Les deux valeurs sont affichées dans l'écran Diagnostic.

### Limite à connaître

La stratégie est **très sélective** : sur 24 h de bougies M5 réelles, elle n'a proposé aucun signal.
C'est le comportement attendu d'un filtre à croisement EMA confirmé, mais il faut plusieurs heures
de surveillance avant la première alerte. L'écran Signaux affiche toujours le motif exact du refus.

## Onglet Graphique (v1.7)

Deuxième onglet : chandeliers japonais XAUUSD sur les bougies **clôturées** du flux Deriv.

| Élément | Choix |
|---|---|
| Timeframes | M5 et M15, sélection par puces ; les deux séries sont celles du dépôt, aucune bougie recalculée |
| Historique | 200 dernières bougies réelles (`CANDLE_COUNT` = 300 demandées, 200 conservées à l'écran) |
| Indicateurs | EMA 9, EMA 21, EMA 50 tracées sur les clôtures réelles |
| Prix courant | ligne horizontale à la dernière **cotation** reçue ; rien n'est tracé si aucune cotation n'est arrivée |
| Niveaux | entrée, stop, TP1/TP2/TP3 uniquement lorsqu'un signal est en cours |
| Interactions | pincer pour zoomer (nombre de bougies visibles), glisser pour déplacer, zoom vertical, bouton « Recentrer » |
| Mise à jour | les EMA et la géométrie sont mémorisées sur la liste de bougies : un tick ne provoque qu'un redessin, pas un recalcul |
| Données périmées | bandeau rouge/ambre identique aux autres écrans ; le graphique est annoncé figé, jamais complété |
| Sans service | l'onglet fonctionne dès que l'application est visible : il ne dépend pas du service de premier plan |

Géométrie extraite dans `ui/chart/ChartMath.kt` (aucune dépendance Compose) et couverte par
`ChartMathTest` : bornes, zoom, déplacement, alignement des EMA, absence de bougie inventée.

## Surveillance continue (v1.7)

| Point | Comportement |
|---|---|
| Notification permanente | titre = état de connexion ; texte = reconnexion planifiée **ou** prix + heure de réception + spread ; version longue = symbole et nombre de bougies reçues |
| Coupure réseau | temporisation progressive déjà en place ; la notification annonce « Reconnexion dans N s (tentative N) » |
| Connexion unique | compteur de demandeurs : écran + service partagent un seul WebSocket, vérifié par test |
| Doublons | un second DÉMARRER rafraîchit la notification sans ouvrir d'autre connexion ni créer d'autre service |
| Arrêt | action « Arrêter » dans la notification ou bouton de l'accueil ; l'arrêt est horodaté |
| Mort silencieuse | battement de cœur toutes les 10 s de cotation ; sans battement depuis 3 min et sans arrêt demandé, le diagnostic affiche **« Interrompu par Android »** avec l'heure du dernier battement |
| Optimisation de batterie | état lu dans le système, bouton vers les réglages ; l'application n'exige aucune exemption automatique |
| Démarrage du téléphone | aucune reprise automatique (Android 15 l'interdit pour `specialUse`) ; le redémarrage reste manuel |

**Limite assumée** : Android ne garantit jamais une disponibilité permanente. Constructeur,
économie de batterie ou pression mémoire peuvent arrêter le service ; l'application le détecte
et l'écrit, elle ne le masque pas.

## Service de premier plan (lot 5)

Le service `MarketWatchService` maintient la connexion Deriv quand l'application n'est plus
visible. Il démarre **uniquement** sur appui de DÉMARRER, affiche une notification permanente
avec l'état de la connexion et un bouton Arrêter.

| Point | Choix |
|---|---|
| Type de service | `specialUse`, sous-type `market_data_streaming` |
| Pourquoi ce type | `dataSync` est plafonné à 6 h/24 h sur Android 15 et vise des transferts finis ; `remoteMessaging` est réservé à la messagerie entre appareils. Aucun autre type ne décrit un flux de cotations continu. |
| Conséquence | Justification obligatoire dans la Play Console |
| Démarrage | Uniquement depuis l'interface (bouton DÉMARRER), donc jamais depuis l'arrière-plan |
| Connexion unique | Compteur de demandeurs : écran et service partagent un seul WebSocket |
| Redémarrage | `START_STICKY` : le système peut relancer le service après une fermeture |
| Redémarrage du téléphone | **Non relancé** : Android 15 interdit de démarrer un service `specialUse` depuis `BOOT_COMPLETED` |

## Notifications de trading (lot 5)

Un événement n'est notifié que s'il est **confirmé par le moteur sur des données réelles** :

- nouveau signal BUY / SELL (prix = entrée) ;
- signal activé (prix = entrée) ;
- TP1, TP2, TP3 (prix = le niveau atteint) ;
- stop touché (prix = le stop) ;
- expiration ou invalidation (prix = dernière cotation réellement reçue).

Garde-fous :

- cotation de plus de 90 s, ou dernière clôture M5 **ou M15** de plus de 15 min → **aucune notification**
  (règle unique `DataHealth.assess`, partagée avec les écrans et le moteur : un seul verdict) ;
- un événement n'est émis qu'une fois par signal (suivi monotone + ensemble d'événements déjà émis) ;
- au redémarrage du service, l'état de départ est relu dans Room : rien n'est renotifié ;
- une notification par événement et par signal (identifiant stable : remplace, n'empile pas) ;
- aucune notification, aucun ordre : l'application n'exécute rien sur MT5.

## Fraîcheur des données (règle unique, v1.6.1)

| Mesure | Référence | Seuil |
|---|---|---|
| Cotation | **réception locale** (horloge du téléphone) | 90 s |
| Bougies M5 | **clôture** de la dernière bougie (`ouverture + 5 min`) | 15 min |
| Bougies M15 | **clôture** de la dernière bougie (`ouverture + 15 min`) | 15 min |

Deux corrections du 25/11/2026, après observation sur téléphone :

- l'âge d'une bougie se compte **depuis la clôture**. Une bougie M15 ouverte il y a 27 min
  a clôturé il y a 12 min : elle est fraîche. L'affichage indiquait « dernière il y a 27 minutes »
  et laissait croire à une anomalie ;
- l'âge d'une cotation se compte **depuis sa réception**, pas depuis l'horodatage serveur.
  Un téléphone en retard d'une seconde sur Deriv affichait « -1 s » ;
- `health()` ne regardait **que M5** : une série M15 figée passait inaperçue. Les deux séries
  sont maintenant contrôlées, et le motif du refus nomme la série fautive.

L'écran Diagnostic affiche aussi l'écart d'horloge « serveur / téléphone » (tolérance 5 s).

## Écran Diagnostic (v1.6)

Cinquième onglet : il montre l'état réel du système, sans valeur de remplacement.

| Ligne | Contenu |
|---|---|
| Bandeau | `DONNÉES FRAÎCHES` / `DONNÉES PÉRIMÉES — SIGNAL NON EXPLOITABLE` / `AUCUNE DONNÉE`, avec l'âge de la dernière cotation et le **motif mesuré** du refus |
| Connexion | Internet, état du WebSocket, endpoint utilisé, **« Endpoint public — authentification non requise »** quand le flux public fonctionne |
| Authentification | aucun identifiant demandé : ni mot de passe MT5, ni token de compte ; l'`app_id` reste facultatif |
| Origine des données | source (`ticks_history`, `style: candles`), granularités 300 s / 900 s, symbole confirmé, nombre de bougies reçues, horodatage de la dernière bougie et de la dernière cotation |
| Service | état (actif / arrêté par toi / **interrompu par Android**), nombre de démarrages, dernier battement, optimisation de batterie, accès direct aux réglages |
| Symbole | Nom réel renvoyé par `active_symbols`, marché, ouverture |
| Cotation | Prix, bid/ask, écart, âge en secondes, heure de réception |
| Bougies | Nombre de M5 et M15 **clôturées**, âge de la dernière, rappel que la bougie en cours est ignorée |
| Moteur | État du signal, bougie déclencheuse, score, entrée/stop/objectifs, spread mesuré, plafonds appliqués, premier motif de refus |


Les écrans Accueil et Signaux affichent le même bandeau : dès que les données sont périmées,
la fiche de signal porte la mention **NON EXPLOITABLE — DONNÉES PÉRIMÉES**.

## Journal permanent (lot 4)

Base Room `gold_sniper_journal.db`, deux tables strictement séparées :

| Table | Contenu |
|---|---|
| `signals` | signaux **théoriques** produits par le moteur |
| `manual_trades` | positions **réelles** saisies après exécution manuelle sur MT5 |

Chaque signal conserve : symbole, sens, date et heure, bougie de déclenchement, entrée, stop,
TP1/TP2/TP3, score, ATR, ADX, RSI, spread, provenance des cotations, expiration, statut,
date de mise à jour et résultat en R.

Statuts : `PENDING`, `ACTIVE`, `TP1`, `TP2`, `TP3`, `SL`, `EXPIRED`, `INVALIDATED`.
Le statut ne recule jamais : une cotation rejouée ne réécrit pas un signal clos.

**Résultats en R** — aucune invention :

- `TP3` atteint sur les bougies reçues → **+2,2 R** ;
- stop touché → **−1,0 R** ;
- expiration ou invalidation → **aucun résultat** (ni gain ni perte) ;
- position manuelle → résultat calculé **uniquement** après saisie du prix de sortie réel.

Les sorties partielles (TP1, TP2) sont comptées comme jalons, jamais comme gains partiels.

Migrations : `MIGRATION_1_2` (ajout de `quote_source`, `status_updated_at`, `result_r`,
`closed_at` et de la table `manual_trades`). Le schéma est exporté dans `app/schemas/`.

## Score et seuil (v1.8)

Le score est passé de 7 critères redondants à **4 familles indépendantes** (100 points) :

| Famille | Points | Ce qu'elle mesure |
|---|---|---|
| Tendance M5 (EMA50/EMA200) | 40 | écart normalisé par l'ATR, saturé à 1,5 ATR |
| Confirmation M15 | 30 | écart EMA21/EMA50 M15, saturé à 0,75 ATR |
| Momentum (MACD) | 20 | histogramme MACD, saturé à 0,5 ATR |
| RSI | 10 | proximité du centre de la zone du sens |

L'ADX et le spread ne rapportent plus de points : ce sont des filtres binaires, les compter
une seconde fois revenait à compter deux fois la même information. Le momentum n'est plus
compté par le croisement EMA9/21 **et** par le MACD.

`minScore` (50 par défaut) refuse réellement un signal de qualité insuffisante ; à 0 il ne
filtrait rien. Le profil v1.7 reste disponible (`ScoreProfile.V1_LEGACY`) pour comparer.

## Convergence des EMA (v1.8)

1 000 bougies M5 et 400 bougies M15 sont demandées : l'EMA200 amorcée par une SMA a besoin
de 891 bougies pour que l'amorce pèse moins de 0,1 % (`Indicators.emaWarmupBars`). Avec les
300 bougies de la v1.7, l'EMA200 différait de 2,27 USD de sa valeur convergée et l'état de
tendance changeait sur 3,83 % des bougies.

## Motifs de refus affichés (v1.7, étendus en v1.8)

L'écran Signaux ne se contente plus d'une liste : chaque motif est rangé dans une famille
(`engine/RefusalCatalog.kt`) affichée avec son intitulé.

| Famille | Exemples de motif |
|---|---|
| Volatilité trop faible | ATR sous le P20 des 100 dernières bougies |
| Volatilité extrême | ATR au-dessus du P95 |
| Spread trop élevé | spread > plafond, ou > 30 % de l'ATR |
| Tendance indécise | EMA50/EMA200 non alignées (écart < 0,25 ATR), EMA ou ATR indisponible |
| **Repli dans la tendance** (v1.8) | structure haussière mais prix sous l'EMA50, ou l'inverse |
| Absence de croisement | aucun croisement EMA9/EMA21 dans la fenêtre |
| Confirmation M15 absente | M15 ni haussier ni baissier, ou M15 contredit M5 |
| Momentum insuffisant (v1.8) | RSI hors zone, MACD défavorable |
| **Score insuffisant** (v1.8) | score sous le seuil (`minScore`, 50 par défaut) |
| Données périmées | cotation > 90 s, clôture M5 ou M15 trop ancienne, aucune cotation |
| Données insuffisantes | historique trop court, ATR ou indicateurs indisponibles |

Un test fait tourner le moteur pour provoquer chaque famille : une reformulation non classée
fait échouer la suite au lieu de tomber silencieusement dans « Autres filtres ».

## Moteur de signaux (lot 3)

Analyse sur bougies M5 **clôturées** uniquement (la bougie en cours est écartée), confirmation M15.

| Règle | Mise en œuvre |
|---|---|
| Tendance M5 | EMA50 vs EMA200, prix du bon côté |
| Confirmation M15 | EMA21 vs EMA50, prix du bon côté |
| Déclencheur | croisement EMA9/EMA21 dans le sens de la tendance, sur les 2 dernières bougies |
| Momentum | histogramme MACD du bon signe |
| Direction | ADX ≥ 20 et DI du bon côté |
| Zone RSI | 45–70 en achat, 30–55 en vente |
| Spread | ≤ 1,50 USD **et** ≤ 30 % de l'ATR (plafonds recalibrés sur le flux réel, voir plus haut) |
| Volatilité | ATR dans la bande P20–P95 des 100 bougies précédentes (±2 %) |
| Entrée | prix courant, zone de tolérance 0,15 × ATR |
| Stop | max(1,2 × ATR ; 2 × spread) |
| Objectifs | TP1 = 1R, TP2 = 1,6R, TP3 = 2,2R |
| Validité | 2 bougies M5, puis expiration |
| Invalidation | stop franchi avant l'entrée, ou configuration disparue (EMA9/21 inversé, clôture au-delà de l'EMA50) |

Le score « Qualité du setup » (0–100) additionne sept critères pondérés et affiche le détail :
alignement M5 (20), confirmation M15 (20), momentum EMA9/21 (15), MACD (15), ADX (15), RSI (10),
spread (5). **Ce n'est pas une probabilité de gain**, et l'interface le dit explicitement.

Dimensionnement : capital × risque / (distance au stop × 100 onces). Si le volume minimal du broker
(0,01 lot) dépasse le budget, **aucun volume n'est proposé** : avec 50 USD et 0,5 %, un stop de
1,16 USD/once impliquerait 115,91 USD de risque pour 0,25 USD autorisés.

Aucun signal n'est produit sans bougies suffisantes (201 M5 / 51 M15), sans cotation, si la cotation
a plus de 90 s, si la dernière clôture M5 ou M15 a plus de 15 min, ou si le flux est déconnecté.
Ces seuils vivent dans `domain/DataHealth.kt` et servent aussi à l'affichage : un signal périmé est
marqué **non exploitable** au lieu d'être présenté comme valable.

## Source des cotations

API publique Deriv, endpoint documenté :
`wss://api.derivws.com/trading/v1/options/ws/public` (aucune authentification pour les données de marché).

- `active_symbols` → découverte du symbole or (`frxXAUUSD` attendu, sinon premier symbole contenant `XAUUSD`).
- `ticks_history` + `style: candles` + `granularity: 300` (M5) et `900` (M15).
- `ticks` + `subscribe: 1` pour le prix courant.
- Limites serveur respectées : 220 appels/minute pour ces requêtes, 2 appels par cycle de rafraîchissement (5 min).

**Ce n'est pas le flux MT5.** Les prix et spreads Deriv Options peuvent différer de ceux du compte
Deriv MT5 ; l'application le rappelle sur l'accueil et dans les réglages.

### app_id

Aucun identifiant n'est fourni par défaut. Après enregistrement sur
[developers.deriv.com](https://developers.deriv.com), renseigne le tien :

```bash
./gradlew assembleDebug -PderivAppId=12345
```

ou dans `gradle.properties` :

```properties
derivAppId=12345
```

Les cotations publiques **ne demandent aucune authentification** : ni `app_id`, ni compte,
ni mot de passe MT5. Sans `app_id`, l'application se connecte à l'endpoint public et le
diagnostic affiche « Endpoint public — authentification non requise ». Si Deriv refuse un jour
la connexion anonyme, l'erreur du serveur est affichée telle quelle, sans contournement.

## Sécurité et périmètre

- Aucun mot de passe MT5 n'est demandé, transmis ou stocké.
- Aucun ordre n'est envoyé, aucun compte n'est connecté : l'application ne lit que des données publiques.
- Aucune clé d'API n'est nécessaire.
- Aucun chiffre de performance n'est affiché sans historique réel.

## Architecture

```
com.goldsniper.pro
├── domain/      modèles purs (Candle, Quote, SymbolInfo, MarketState, ConnectionState, RiskMath,
│                DataHealth : fraîcheur des données, partagée par l'UI, le moteur et les notifications)
├── engine/      indicateurs techniques + moteur de signaux + RefusalCatalog (familles de refus)
│                Kotlin pur, sans dépendance Android
├── data/
│   ├── deriv/   protocole (sérialisation/parsing), transport OkHttp, backoff, configuration
│   ├── network/ moniteur de connectivité
│   └── repo/    MarketRepository : connexion, reconnexions, cache de bougies
├── ui/          Compose (App, 6 onglets dont Graphique et Diagnostic, composants, ViewModels)
│   └── chart/   ChartMath : géométrie du graphique, Kotlin pur et testable
├── service/     MarketWatchService + ServiceStatus (battement de cœur, diagnostic d'arrêt)
└── MainActivity.kt
```

Règles tenues : `engine/` n'importe rien d'Android, `data/` ne connaît pas Compose, l'UI
ne fabrique jamais de prix.

### Robustesse

- Reconnexion exponentielle avec gigue (2 s → 60 s, plafonnée), pas de rafale.
- Coupure réseau détectée (`ConnectivityManager`) : attente passive sans consommer de batterie.
- Flux coupé dès que l'application passe en arrière-plan (`LifecycleResumeEffect`).
- Ping WebSocket toutes les 20 s pour détecter les connexions mortes.
- Erreurs serveur affichées mot pour mot ; symbole introuvable = erreur définitive, sans boucle.

## Compiler et tester

Prérequis : JDK 17+, Android SDK 35 (platform + build-tools 35.0.0).

```bash
./gradlew assembleDebug        # APK : app/build/outputs/apk/debug/app-debug.apk
./gradlew testDebugUnitTest    # 195 tests JVM (dont 31 service/notifications/Room/Robolectric)
./gradlew lintDebug
```

## Tests

| Suite | Contenu |
|---|---|
| `IndicatorsTest` (13) | EMA/RSI/MACD/ATR/ADX comparés à une implémentation Python indépendante sur une série déterministe (tolérance 1e-9), cas limites, bornes RSI, ADX sur tendance forte |
| `DerivProtocolTest` (12) | Trames d'après les schémas officiels Deriv, deux variantes de nommage, sélection du symbole or, erreurs serveur, JSON invalide |
| `MarketRepositoryTest` (5) | Découverte du symbole, publication des données, absence de données avant le flux, attente réseau, échec définitif si le symbole manque |
| `BackoffTest` (3) | Croissance, plafond, plancher, gigue |
| `RiskMathTest` (4) | Risque théorique |
| `SignalEngineTest` (13) | BUY sur tendance + repli, SELL sur tendance + rebond, absence de direction, spread excessif, volatilité extrême, M15 contradictoire, niveaux SL/TP, données incomplètes/périmées, bougie en cours ignorée |
| `SignalTrackerTest` (9) | Entrée, expiration après 2 bougies, invalidation par le stop, TP1/TP3, priorité du stop dans une bougie ambiguë |
| `PositionSizingTest` (5) | Budget de risque, volume minimum jamais forcé, arrondi au pas de 0,01, taille de contrat |
| `JournalRepositoryTest` (8) | Enregistrement complet, statuts sans retour arrière, +2,2R / −1R, aucun R sur expiration, persistance après fermeture/réouverture, positions manuelles séparées, statistiques |
| `TradeEventPolicyTest` (10) | Nouveau signal, activation, TP1-3, stop, expiration, invalidation ; aucune alerte sur données périmées ; aucun doublon ; reprise après redémarrage |
| `MarketWatchRuntimeTest` (4) | Une seule connexion pour l'écran et le service ; le service garde le flux quand l'écran s'arrête ; reconnexion après coupure |
| `MarketWatchServiceTest` (6) | Démarrage explicite, notification permanente, pas de second service, arrêt par action, **traçage démarrage/arrêt dans le diagnostic**, libération à la destruction |
| `AppNotificationsTest` (4) | Permission accordée/refusée, contenu de l'alerte, remplacement au lieu d'empilement, cohérence journal ↔ notification |
| `DataHealthTest` (12) | Cotation à 90 s pile valide / 91 s périmée ; clôture de bougie mesurée **depuis la clôture** (900 s pile valide, 901 s périmée) ; M15 ouverte il y a 27 min = clôturée il y a 12 min → fraîche ; M15 périmée bloque même si M5 est fraîche (et inversement) ; âge jamais négatif quand le serveur est en avance ; âge insensible à un décalage d'horloge de 10 min ; motif et verdict issus du même appel |
| `ClosedCandlesTest` (4) | La bougie en cours n'est jamais publiée : exclusion à la frontière exacte, horloge en avance, cohérence de l'état du dépôt |
| `RealDerivPayloadTest` (5) | Rejeu des réponses **réelles** Deriv : 95 symboles, `frxXAUUSD` = Gold/USD, 289/281 bougies, tick bid/ask, session complète dans le dépôt (288 M5 et 280 M15 clôturées), cohérence des niveaux du moteur sur prix réels |
| `SignalEngineTest` (+5) | P95 recalculé indépendamment → même décision que le moteur ; pic de volatilité hors des 100 bougies ignoré ; bougie en formation à amplitude énorme sans effet ; M15 périmée = refus explicite ; horodatage serveur « dans le futur » sans blocage |
| `TradeEventPolicyTest` (+2) | M15 périmée bloque les alertes comme les écrans ; clôture de 12 min encore acceptée (seuil unique de 15 min) |
| `DiagnosticViewModelTest` (3) | Endpoint issu de la configuration de build, aucune donnée inventée avant le flux, permission de notification lue dans le système |
| `JournalMigrationTest` (3) | Migration v1 → v2 jouée par Room sur une base v1 réelle : lignes conservées, colonnes ajoutées, table `manual_trades` utilisable, migration idempotente |
| `ChartMathTest` (15) | 200 bougies réelles conservées sans interpolation, série vide sans bougie inventée, EMA alignées sur les clôtures, zoom/pan bornés, la vue reste collée au direct quand une bougie arrive, bornes élargies aux niveaux du signal, axes monotones, changement de timeframe |
| `RefusalCatalogTest` (3) | Chaque famille demandée est provoquée par un scénario réel du moteur ; aucune ne tombe dans « Autres filtres » ; regroupement ordonné et sans doublon |
| `ServiceStatusTest` (7) | Jamais démarré, actif, arrêt demandé, arrêt subi par Android, arrêt en cours, redémarrage après arrêt, comptage des démarrages |
| `ServiceNotificationTest` (4) | Prix + heure + spread dans la notification, reconnexion annoncée avec tentative, « aucun prix reçu » sans cotation, action Arrêter présente |

Deux familles de données coexistent :

- séries **synthétiques** déterministes (`SignalFixtures`) : elles vérifient les calculs ;
- réponses **réelles** Deriv (`app/src/test/resources/deriv/`) : elles vérifient le format, la
  découverte du symbole et le comportement du dépôt sur de vraies bougies.

**Limites assumées** :

- la stratégie a été mesurée sur **83 jours** de M5 XAUUSD (16 038 bougies) avec le banc
  `tools/backtest` : le moteur v1.8 donne 86 signaux, 51,2 % de TP1 atteint [40,8–61,4],
  espérance **−0,165 R** après spread et slippage. **Aucun avantage démontré**, aucune
  rentabilité annoncée : l'échantillon est trop court et les réglages ont été choisis sur
  ces mêmes données (voir `RAPPORT_LOT8.1.md`) ;
- aucune exécution sur téléphone n'a eu lieu à ce stade : le rendu Compose, la consommation
  batterie et le comportement du service en arrière-plan restent à constater sur l'appareil.

Aucun taux de réussite, aucun rendement et aucune performance ne sont annoncés.

## Construire l'APK dans Android Studio

1. Ouvrir ce dossier dans Android Studio.
2. Laisser Gradle synchroniser.
3. Build > Build Bundle(s) / APK(s) > Build APK(s).

`local.properties` (chemin du SDK) n'est pas versionné.
