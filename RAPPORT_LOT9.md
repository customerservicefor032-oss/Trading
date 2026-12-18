# LOT 9 — ANALYSE BUY/SELL MULTI-TIMEFRAME M5 ET M15

Base : **v2.0.0** (`versionCode 14`), construite sur la v1.9.0 (lot 8.7) et la v1.8.3 validée.
Date : 26/11/2026 · XAUUSD · risque de référence 0,25 USD · TP1 = 1R.

---

## 1. Réponse courte, avant les détails

L'analyse est **livrée** : deux modes indépendants, score transparent, trois états, niveaux,
notifications, interface. Elle est **en lecture seule** : aucune règle d'entrée n'a été
changée, aucune nouvelle stratégie n'a été activée comme source de signal exécutable.

Le backtest, fait avec **le même code que l'application**, sur des bougies réelles Deriv
(16 038 bougies M5, 86,2 jours), avec les coûts mesurés au lot 8.6 :

| Mode | Trades | /jour | TP1 | Espérance nette | PF | Développement | Validation | Test |
|---|---|---|---|---|---|---|---|---|
| **SCALPING M5** | 300 | 3,48 | 47,0 % | **−0,184 R** | 0,69 | −0,227 R | −0,224 R | −0,045 R |
| **SCALPING M15** | 92 | 1,07 | 53,3 % | **+0,029 R** | 1,06 | −0,101 R | +0,168 R | +0,061 R |
| Référence v1.8.3 (même période) | 112 | ~1,3 | 48,2 % | **−0,205 R** | 0,93 | — | — | — |

**Conclusion, sans emballage :** le mode M5 est **négatif sur les trois échantillons** ; le mode
M15 est positif sur validation et test mais **négatif sur le développement**, avec 92 trades
seulement — soit une espérance de +0,029 R dont l'intervalle de confiance contient largement
zéro. Aucun des deux ne démontre un avantage hors échantillon. Ils restent donc **affichés, pas
activés** : c'est exactement la règle posée au point 8 du cahier des charges.

Et une découverte qui compte plus que le reste : **aucune confirmation n'est exécutable avec
50 USD**. Sur 766 confirmations M5 et 248 confirmations M15, le nombre de configurations dont
le lot minimum 0,01 tient dans le budget de 0,25 USD est **zéro**. Un stop de 1,2 × ATR
(≈ 3 USD sur XAUUSD) risque 3 USD pour 1 once : le budget autorisé n'en couvre que 8 %.
L'application le dit maintenant noir sur blanc au lieu de laisser croire à une entrée possible.

---

## 2. Ce qui a été livré

| Livrable | Emplacement |
|---|---|
| Deux modes indépendants | `engine/analysis/AnalysisMode.kt` |
| Agrégation H1 / H4 honnête | `engine/analysis/CandleAggregator.kt` |
| Structure : HH, HL, LH, LL, BOS, CHOCH, S/R, pullback | `engine/analysis/MarketStructure.kt` |
| Analyseur directionnel + score + niveaux | `engine/analysis/DirectionalAnalyzer.kt` |
| Préparation des trois timeframes (un seul chemin) | `engine/analysis/AnalysisInputs.kt` |
| Modèles (3 états, 3 directions, facteurs) | `engine/analysis/AnalysisModels.kt` |
| Seuils + barème 100 points | `engine/analysis/AnalysisSettings.kt` |
| Anti-répétition + 4 événements d'alerte | `notify/AnalysisAlerts.kt` |
| Option activer/désactiver les alertes potentielles | `notify/AlertPreferences.kt` |
| Canal et publication des notifications | `notify/AppNotifications.kt` (étendu) |
| Onglet SCALP, sélecteur M5 / M15 | `ui/AnalysisScreen.kt`, `ui/AnalysisViewModel.kt` |
| Branchement sur le flux réel | `runtime/MarketWatchRuntime.kt` |
| Backtest même-code | `app/src/test/.../AnalysisBacktestRunner.kt` + tâche Gradle |
| Tests | 46 nouveaux (331 au total) |
| APK | `GoldSniperPro-v2.0.0-debug.apk` |

---

## 3. Les deux modes, et pourquoi ils ne se mélangent pas

| | SCALPING M5 | SCALPING M15 |
|---|---|---|
| Entrée | M5 réelle | M15 réelle |
| Confirmation | M15 réelle | H1 agrégée depuis M15 |
| Contexte | H1 agrégée depuis M15 | H4 agrégée depuis H1 |
| Stop | 1,2 × ATR M5 | 1,5 × ATR M15 |
| Notifications | identifiants 5 0xx | identifiants 5 1xx |

Deux instances d'analyseur, deux états séparés dans `MarketWatchRuntime`, deux clés
d'anti-répétition. Un test vérifie qu'une alerte M15 n'est jamais absorbée par l'état M5, et
qu'un mode ne réutilise pas les niveaux de l'autre.

**H1 et H4 ne sont pas inventés.** Le flux Deriv ne fournit que M5 et M15 : H1 est l'agrégat de
12 M5 (ou 4 M15) **complètes**, H4 l'agrégat de 4 H1 **complètes**. Une période incomplète est
jetée, jamais complétée — test dédié.

---

## 4. Score 0–100 : sept familles, une seule fois chacune

| Famille | Points | Critère exact |
|---|---|---|
| Alignement EMA 9/21/50/200 | 20 | 4 conditions × 5 points : 9>21, 21>50, 50>200, clôture du bon côté de 200 |
| Structure et cassure | 20 | BOS ou CHOCH **confirmé** + séquence HH/HL (ou LH/LL) ; 10 si un seul des deux |
| RSI | 10 | zone 52–70 (achat) / 30–48 (vente), bande neutre 48–52 exclue |
| MACD | 10 | histogramme du bon signe (7) + accélération (3) |
| ADX | 15 | 15 à ADX ≥ 35, proportionnel de 20 à 35, 0 en dessous |
| Confirmation TF supérieur | 15 | EMA 21/50 alignées et clôture du bon côté |
| Contexte TF supérieur | 10 | clôture du bon côté de l'EMA 50 de contexte |

**Somme exacte = 100.** Le spread, l'ATR et la fraîcheur ne donnent **aucun** point : ce sont
des portes. C'est ce qui évite le double comptage du coût, déjà présent dans l'espérance.

Les facteurs sont affichés un par un avec leurs points obtenus et leur maximum. Quand aucune
direction ne domine, **les deux sens sont détaillés** (14 facteurs) : l'utilisateur voit
pourquoi le marché est neutre au lieu d'un simple « NEUTRE ».

Le score est présenté partout comme un **indice de qualité de configuration**, jamais comme une
probabilité de gain — texte répété dans l'interface, dans le rapport et dans les notifications.

---

## 5. Trois états, et ce qu'ils veulent dire

| État | Condition exacte | Ce que l'interface affiche |
|---|---|---|
| **CONFIRMÉ** | direction tranchée, score ≥ 70, BOS/CHOCH dans le sens, confirmation alignée, ADX ≥ 20, spread dans les plafonds, données fraîches | « Toutes les conditions d'entrée sont réunies » |
| **POTENTIEL** | direction tranchée mais au moins une porte technique manquante | « Direction détectée, confirmation incomplète : ce n'est pas une entrée » |
| **ATTENDRE** | pas de direction, données périmées, spread absent ou historique insuffisant | « Aucune entrée autorisée » + motif |

**Quatrième distinction, indispensable à 50 USD** : un signal peut être *techniquement*
confirmé et **non exécutable** (`executionBlocked`) parce que le lot minimum risque plus que le
budget. L'écran affiche alors « Signal techniquement confirmé, mais NON EXÉCUTABLE dans ce
budget », avec le montant exact refusé. Une alerte de confirmation n'est **jamais** envoyée dans
ce cas : elle deviendrait une invitation à trader hors budget.

Motifs de refus toujours affichés (jamais un simple silence) : bougie périmée, cotation
périmée, spread indisponible, spread au-dessus du plafond USD, spread au-dessus du ratio ATR,
structure non confirmée, confirmation non alignée, ADX insuffisant, score insuffisant, lot
minimum refusé.

---

## 6. Sécurité et validation — point par point

| Exigence | Mise en œuvre | Preuve |
|---|---|---|
| Jamais de bougie non clôturée | double filtre : `AnalysisInputs.closedOnly` + contrôle interne de l'analyseur | `an_unfinished_candle_is_ignored_no_look_ahead` |
| Bloquer si données périmées | bougie > 900 s ou cotation > 90 s → `ATTENDRE` | `stale_candles_cannot_produce_a_confirmed_signal`, `a_stale_quote_blocks_the_entry…` |
| Données incohérentes bloquées | spread absent, ask < bid, historique < 60 bougies, indicateurs incomplets | `a_missing_spread_blocks_the_entry`, `an_insufficient_history_is_reported_not_guessed` |
| Ne jamais inventer volume, VWAP, calendrier | ces champs **n'existent pas** dans le modèle : ni affichés, ni à zéro | absence dans `AnalysisModels` |
| Risque de référence 0,5 % conservé | `PositionSizing` **non modifié**, appelé tel quel | aucun diff sur `PositionSizing.kt` |
| Refus du lot mini > 0,25 USD | `executionBlocked` + motif chiffré + pas d'alerte de confirmation | `the_minimum_lot_risk_is_checked_against_the_025_usd_budget` |
| Aucune exécution MT5 | aucun code d'ordre ajouté ; l'application n'en a jamais eu | aucun fichier de trading ajouté |
| Règles validées non modifiées | `SignalEngine`, `SignalTracker`, `SignalPipeline`, `ExitManager`, `EngineSettings` : **aucun diff** | diff d'arborescence ci-dessous |
| Collecteur de spread 8.7 préservé | `data/spread/*`, `domain/spread/*`, table `spread_ticks` : **aucun diff** | idem |
| Journal existant préservé | `data/db/*` : **aucun diff**, base toujours en version 3 | idem |

### 6.1 Liste exacte des changements (diff contre la v1.9.0)

| Fichier | Nature |
|---|---|
| `app/build.gradle.kts` | version 1.9.0 → 2.0.0 (code 13 → 14) + tâche `analysisBacktest` |
| `MainActivity.kt` | instancie `AnalysisViewModel` et le transmet |
| `ui/App.kt` | 7ᵉ onglet « Scalp » |
| `runtime/MarketWatchRuntime.kt` | appel `analyze(market, now)` + `analysis`, `lastAlerts` |
| `notify/AppNotifications.kt` | canal `analyse_directionnelle` + `postAnalysis` |
| `data/deriv/DerivProtocol.kt` | profondeur M15 400 → 1 000 bougies (contexte H4 du mode M15) |
| **nouveaux** `engine/analysis/*` (6 fichiers) | analyseur, agrégateur, structure, modèles, seuils, entrées |
| **nouveaux** `notify/AnalysisAlerts.kt`, `notify/AlertPreferences.kt` | alertes et option |
| **nouveaux** `ui/AnalysisScreen.kt`, `ui/AnalysisViewModel.kt` | onglet SCALP |
| **nouveaux** 7 fichiers de tests + `AnalysisBacktestRunner.kt` | couverture du lot |

Aucune modification de : `SignalEngine`, `SignalTracker`, `SignalPipeline`, `ExitManager`,
`EngineSettings`, `PositionSizing`, `RefusalCode`, `RefusalCatalog`, `data/db/*`,
`data/spread/*`, `domain/spread/*`, `SpreadCollector`, `JournalDatabase` (toujours v3).

---

## 7. Tests — 331, 0 échec

| Série | Tests | Ce qui est prouvé |
|---|---|---|
| `DirectionalAnalyzerTest` | 14 | **BUY** confirmé, **SELL** confirmé, **NEUTRE**, données périmées (bougie et cotation), spread absent, spread excessif, historique insuffisant, ATR insuffisant, **budget 0,25 USD**, cas exécutable, **aucun look-ahead**, score ≤ 100 et 7 facteurs sommant à 100, transparence du NEUTRE |
| `AnalysisModesTest` | 4 | deux analyses distinctes sur le même marché, timeframes corrects par mode, contexte H4 jamais inventé, niveaux non partagés entre modes |
| `MarketStructureTest` | 7 | HH/HL, BOS sur clôture, **mèche ≠ BOS**, CHOCH, support/résistance autour du prix, historique court sans exception, tendance baissière |
| `CandleAggregatorTest` | 6 | 12 M5 → 1 H1 exact, période incomplète jetée, alignement des périodes, multiple refusé, H4 depuis H1, source vide |
| `AnalysisAlertsTest` | 11 | BUY/SELL **confirmé**, BUY/SELL **potentiel** (option), pas de répétition même bougie, **pas de rappel à chaque bougie**, **invalidation**, neutre muet, données absentes muettes, confirmé non exécutable jamais annoncé comme entrée, modes séparés |
| `AnalysisNotificationTest` | 4 | canal créé, **notification réellement publiée** (Robolectric), identifiants distincts M5/M15, alerte potentielle publiée |
| **existants** | **285** | v1.8.3 + lots 8.5/8.6/8.7 : toujours verts |

**Confirmation demandée au point 9 : les notifications fonctionnent dans les tests.** Elles sont
vérifiées dans le `NotificationManager` d'Android, pas seulement construites :
`a_confirmed_buy_is_posted_to_the_analysis_channel` lit le titre réellement publié.

---

## 8. Backtest — protocole et résultats complets

### 8.1 Protocole

- **Même code que l'application** : `DirectionalAnalyzer`, `AnalysisInputs`,
  `CandleAggregator`. Aucune réécriture Python, donc aucun risque de divergence.
- Données Deriv réelles : 16 038 bougies M5 (86,2 jours), M15 correspondantes.
- Chronologie stricte : à chaque bougie clôturée, l'analyseur ne voit que le passé
  (fenêtre glissante de 600 bougies, largement au-delà des 200 bougies d'EMA).
- Coûts : spread 0,62 USD (mesuré au lot 8.6) + slippage 0,10 USD, convertis en R par le
  risque de la configuration.
- Sortie : TP1 (1R) ou stop (−1R) ; **stop prioritaire** si les deux sont touchés dans la même
  bougie (convention du lot 8.5) ; sortie au prix de clôture après 24 bougies.
- Une position à la fois par mode.
- Découpage **50 % développement / 25 % validation / 25 % test**, dans l'ordre chronologique.

### 8.2 SCALPING M5

| Échantillon | Trades | /jour | TP1 [IC 95 %] | Espérance | PF | DD max |
|---|---|---|---|---|---|---|
| Développement | 159 | 3,69 | 46,5 % [39 ; 54] | −0,227 R | 0,63 | 40,2 R |
| Validation | 71 | 3,29 | 43,7 % [32 ; 55] | −0,224 R | 0,64 | 22,1 R |
| Test | 70 | 3,25 | 51,4 % [40 ; 63] | −0,045 R | 0,91 | 12,5 R |
| **Total** | **300** | **3,48** | **47,0 % [41 ; 53]** | **−0,184 R** | **0,69** | **62,3 R** |

Négatif sur les trois échantillons. Le mode produit beaucoup plus de signaux que la v1.8.3
(3,48/jour contre ≈ 1,3) mais avec un profit factor plus mauvais (0,69 contre 0,93) : la
fréquence est achetée par de la qualité. **Inutilisable comme source d'entrée.**

### 8.3 SCALPING M15

| Échantillon | Trades | /jour | TP1 [IC 95 %] | Espérance | PF | DD max |
|---|---|---|---|---|---|---|
| Développement | 40 | 0,93 | 47,5 % [32 ; 63] | −0,101 R | 0,81 | 6,4 R |
| Validation | 33 | 1,53 | 60,6 % [44 ; 77] | +0,168 R | 1,41 | 3,3 R |
| Test | 19 | 0,88 | 52,6 % [30 ; 75] | +0,061 R | 1,13 | 4,2 R |
| **Total** | **92** | **1,07** | **53,3 % [43 ; 63]** | **+0,029 R** | **1,06** | **6,8 R** |

Meilleur que la v1.8.3 sur la période (+0,029 R contre −0,205 R), mais **le développement est
négatif** : la performance vient de la validation et du test, c'est-à-dire de l'échantillon sur
lequel on ne doit pas choisir. Avec 92 trades, l'erreur type de l'espérance est de l'ordre de
0,10 R : +0,029 R n'est pas distinguable de zéro. **Rien ne justifie de l'activer.**

### 8.4 Ce qui est activé, et ce qui ne l'est pas

| Élément | État |
|---|---|
| Affichage de l'analyse M5 et M15 | **activé** (lecture seule, aucune conséquence) |
| Alertes de confirmation | activées techniquement, mais **aucune ne peut partir à 50 USD** (toutes non exécutables) |
| Alertes « potentiel » | **désactivées par défaut** ; activables dans l'onglet SCALP |
| Nouvelle règle d'entrée | **aucune** : `SignalEngine` inchangé |
| Exécution automatique | **aucune**, comme avant |

Avertissement explicite : activer les alertes « potentiel » donnera ≈ 3,5 notifications par jour
en M5, pour une configuration dont l'espérance mesurée est de **−0,184 R**. C'est un outil
d'observation, pas un système de trading.

---

## 9. Interface

Onglet **SCALP** (7ᵉ onglet), sélecteur **SCALPING M5 / SCALPING M15**. Chaque mode affiche :

- direction **BUY / SELL / NEUTRE** en grand, avec couleur ;
- état **POTENTIEL / CONFIRMÉ / ATTENDRE** séparé de la direction ;
- prix actuel, spread réellement reçu, ATR, ADX, RSI ;
- structure (HH/HL ou LH/LL), BOS/CHOCH, support/résistance, pullback sur EMA 21 ;
- confirmation M15 (ou H1) et contexte H1 (ou H4), avec le nombre de bougies réellement lues ;
- heure de la bougie analysée (heure de New York) et tous les motifs de refus ;
- **carte score** : valeur /100, barre, rappel « ce n'est pas une probabilité de gain » ;
- **carte signal d'entrée séparée** : zone d'entrée, SL, TP1/TP2/TP3, R:R (1,0 / 1,5 / 2,0),
  risque par unité, budget, volume calculé **ou refusé avec le montant** ;
- **facteurs** : chaque famille, points obtenus / maximum, en vert ou rouge ;
- **options d'alerte** : analyse (activée) et « potentiel » (désactivée).

L'analyse directionnelle et le signal d'entrée sont **deux cartes distinctes**, comme demandé.

---

## 10. Notifications

| Événement | Déclencheur | Par défaut |
|---|---|---|
| BUY / SELL **potentiel** | passage à `POTENTIEL` | désactivé (option) |
| BUY / SELL **confirmé** | passage à `CONFIRMÉ` **exécutable** | activé |
| **Invalidation** | un signal précédent perd ses conditions | activé |

Anti-répétition : une alerte n'est émise que si la signature `mode | état | direction` **change**.
Deux bougies successives dans le même état ne notifient rien — test dédié
(`two_consecutive_candles_in_the_same_state_alert_once`). Un identifiant par mode et par sens :
la nouvelle alerte remplace l'ancienne, elle ne s'empile pas.

---

## 11. Limites assumées

1. **H1 et H4 sont agrégés**, pas fournis par le broker. C'est mathématiquement équivalent pour
   des bougies complètes, mais ce n'est pas le flux H1 natif de Deriv.
2. **Le backtest suppose une exécution à la clôture** de la bougie de déclenchement, sans
   glissement supplémentaire au-delà des 0,10 USD forfaitaires. En réel, une entrée manuelle
   sur MT5 peut être moins bonne.
3. **Un seul TP (1R).** Les TP2 et TP3 sont affichés à titre indicatif ; le lot 8.5 a montré
   qu'aucune gestion de sortie alternative n'améliorait l'espérance.
4. **Pas de volume, pas de VWAP, pas de calendrier** : ces données ne sont pas dans le flux
   public Deriv. Elles ne sont ni simulées ni affichées.
5. **92 trades pour le mode M15** : trop peu pour conclure, même si le signe est positif.
6. **Aucun test sur téléphone physique** dans cet environnement ; les tests tournent sous
   Robolectric avec de vraies bases SQLite et un vrai `NotificationManager`.
7. **Le spread du backtest vient du lot 8.6** (0,62 USD, deux fenêtres de Londres). La collecte
   8.7, une fois alimentée, permettra de le raffiner par session.

---

## 12. Recommandations

1. **Ne rien activer comme stratégie.** L'analyse est un outil de lecture : elle dit où va le
   marché et pourquoi, elle ne dit pas qu'il faut entrer.
2. **Le vrai blocage n'est pas le signal, c'est le capital.** Avec 50 USD et un stop ATR,
   aucune entrée XAUUSD n'est finançable : le lot minimum risque ≈ 10 × le budget. Deux
   options honnêtes : augmenter le capital jusqu'à ce que 0,01 lot tienne dans 0,5 % (il faut
   ≈ 600 USD pour un stop de 3 USD), ou accepter un risque supérieur à 0,5 % — ce que le
   cahier des charges interdit. Tant que ce point n'est pas tranché, l'analyse reste une
   observation.
3. **Laisser tourner la collecte de spread du lot 8.7** : c'est elle qui dira si le coût réel
   varie assez par session pour changer l'espérance.
4. **Piste pour un lot 10** : tester si le mode M15 garde une espérance positive sur une
   seconde année de données, avant d'envisager quoi que ce soit. Sans ça, pas d'activation.
5. **Ne pas promettre de rentabilité.** Aucun chiffre de ce lot ne l'autorise : le meilleur
   résultat hors échantillon est +0,029 R avec un intervalle de confiance contenant zéro.

---

## 13. Version

| Élément | Valeur |
|---|---|
| versionName | **2.0.0** |
| versionCode | **14** |
| Base Room | 3 (inchangée) |
| Tests | **331**, 0 échec (+46) |
| APK | `GoldSniperPro-v2.0.0-debug.apk` |
| Source | `GoldSniperPro_Android_Source_v2.0.0_lot9.zip` |
| Backtest brut | `tools/backtest/lot9_backtest_raw.txt` |

**Aucune règle d'entrée modifiée. Aucune stratégie activée. Aucun ordre MT5. Aucune promesse.
J'arrête ici et j'attends approbation.**
