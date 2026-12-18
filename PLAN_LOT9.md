# LOT 9 — PLAN AVANT CODE

Inspection de l'architecture **v1.9.0** (27 fichiers UI/engine/runtime lus) et liste exacte des
fichiers qui seront modifiés ou ajoutés. Ce document est écrit **avant** la première ligne de
code du lot.

---

## 1. Ce que l'architecture actuelle permet déjà

| Élément | État | Réutilisable pour le lot 9 |
|---|---|---|
| `domain/MarketState` | cotations + M5 + M15 en mémoire | oui, **source unique** ; H1 et H4 devront être **agrégés** |
| `engine/Indicators` | EMA, RSI, MACD, ATR, ADX | oui, tel quel |
| `engine/SignalEngine` + `SignalTracker` + `SignalPipeline` | signal d'entrée M5 confirmé M15 | **intouché** : c'est la v1.8.3 validée |
| `engine/PositionSizing` | budget, lot mini, refus si risque mini > budget | oui, tel quel (0,25 USD) |
| `notify/AppNotifications` | canaux, POST_NOTIFICATIONS, journal des tentatives | à **étendre**, pas à réécrire |
| `data/db` | journal + table spread v3 | **intouché** |
| `runtime/MarketWatchRuntime` | point d'entrée unique du flux | ajout d'un second observateur, à côté de la collecte 8.7 |
| `ui/App` | 6 onglets | ajout d'un 7ᵉ onglet |

Contraintes de données réelles : le flux Deriv public ne fournit **que M5 et M15**. H1 et H4
seront donc **construits par agrégation de bougies clôturées** (`CandleAggregator`), jamais
devinés. Aucune donnée de volume, VWAP ou calendrier n'existe dans ce flux : ces champs ne
seront pas affichés du tout (plutôt qu'affichés vides ou inventés).

---

## 2. Architecture cible

```
engine/analysis/                     (nouveau, pur Kotlin, testable sans Android)
├── AnalysisMode.kt         M5_SCALPING / M15_SCALPING + timeframes associés
├── CandleAggregator.kt     M5→M15→H1→H4 par agrégation de bougies CLÔTURÉES uniquement
├── MarketStructure.kt      swings HH/HL/LH/LL, BOS, CHOCH, supports/résistances
├── DirectionalAnalyzer.kt  score 0–100, direction, état, niveaux, raisons
├── AnalysisModels.kt       AnalysisSnapshot, ScoreFactor, TradeLevels, Direction, State
└── AnalysisSettings.kt     seuils (documentés, un seul endroit)

notify/
├── AnalysisAlerts.kt       (nouveau) décision d'alerte + anti-répétition
└── AlertPreferences.kt     (nouveau) activer/désactiver les alertes « potentiel »

ui/
├── AnalysisScreen.kt       (nouveau) onglet SCALP, sélecteur M5 / M15
└── AnalysisViewModel.kt    (nouveau) deux états indépendants

runtime/MarketWatchRuntime.kt  (modifié) appel de l'analyseur + notifications
ui/App.kt                      (modifié) onglet « SCALP »
notify/AppNotifications.kt     (modifié) canal « opportunités », méthode d'alerte
app/build.gradle.kts           (modifié) 1.9.0 → 2.0.0 (code 14)
```

Aucune modification de : `SignalEngine`, `SignalTracker`, `SignalPipeline`, `ExitManager`,
`EngineSettings`, `PositionSizing`, `RefusalCode/Catalog`, `data/db/*`, `data/spread/*`,
`domain/spread/*`, `SpreadCollector`.

---

## 3. Règles de calcul (décidées avant de coder)

1. **Deux modes totalement séparés** : deux instances d'analyseur, deux états, deux clés de
   déduplication. Aucun mélange, aucun signal M15 affiché dans l'onglet M5.
2. **Aucune bougie non clôturée** : l'analyseur ne lit que des bougies closes ; la dernière
   bougie en cours est exclue avant tout calcul (test dédié « sans look-ahead »).
3. **Agrégation honnête** : H1 = agrégat de 12 M5 closes ; H4 = agrégat de 4 H1 closes. Une
   période incomplète est **jetée**, jamais complétée.
4. **Score 0–100, sans double comptage** — sept familles, une seule fois chacune :

| Famille | Points | Critère |
|---|---|---|
| Alignement EMA (9/21/50/200) | 20 | empilement complet dans le sens + clôture du bon côté de l'EMA 200 |
| Structure (BOS/CHOCH + HH-HL) | 20 | BOS ou CHOCH confirmé **et** séquence de swings cohérente |
| Momentum RSI | 10 | RSI dans la zone directionnelle (52–70 achat, 30–48 vente) |
| Momentum MACD | 10 | histogramme du bon signe et croissant/décroissant |
| Force ADX | 15 | 15 pts à ADX ≥ 35, proportionnel entre 20 et 35, 0 en dessous |
| Confirmation TF supérieur | 15 | EMA 21/50 alignées sur le TF de confirmation |
| Contexte TF supérieur | 10 | clôture du bon côté de l'EMA 50 de contexte |

Le spread, l'ATR et la fraîcheur **ne rapportent pas de points** : ce sont des **portes**
(conditions obligatoires), précisément pour éviter le double comptage avec le coût.

5. **Trois états** :
   - `CONFIRME` : direction non nulle, score ≥ 70, **toutes** les portes franchies
     (structure confirmée, confirmation alignée, ADX ≥ 20, spread ≤ plafond, données fraîches,
     lot minimum dans le budget de 0,25 USD).
   - `POTENTIEL` : direction non nulle mais au moins une porte manquante.
   - `ATTENDRE` : direction nulle, données périmées ou historique insuffisant.
6. **Niveaux** (affichés seulement si direction ≠ NEUTRE) : SL = 1,2 × ATR (règle du moteur
   v1.8.3), TP1 = 1 R, TP2 = 1,5 R, TP3 = 2 R. Zone d'entrée = clôture ± 0,15 ATR.
7. **Risque** : `PositionSizing.plan(50 USD, 0,5 %)`. Si le lot minimum (0,01) risque plus de
   0,25 USD, l'état ne peut pas être `CONFIRME` et le motif est affiché.
8. **Notifications** : quatre événements (BUY potentiel, SELL potentiel, BUY confirmé, SELL
   confirmé) + invalidation/expiration. Clé anti-répétition =
   `mode | état | direction | bougie de déclenchement`. Option « alertes potentielles »
   désactivée par défaut, activable dans Réglages.
9. **Aucune promesse** : le score est présenté comme un indice de qualité de configuration,
   jamais comme une probabilité de gain.

---

## 4. Backtest — même code, pas une réécriture

L'analyseur est du Kotlin pur. Le backtest utilisera **le même code** que l'application
(`--mode=m5|m15`), exécuté sur 1 an de bougies réelles Deriv, avec :

- coûts réels : spread 0,62 + slippage 0,10 (lot 8.6), convertis en R par le risque ATR ;
- entrée à la clôture de la bougie de déclenchement, sortie TP1 ou SL (stop prioritaire si les
  deux sont touchés dans la même bougie — convention du lot 8.5) ;
- découpage développement 50 % / validation 25 % / test 25 %, choix **sur le développement** ;
- métriques : signaux/jour, espérance en R, profit factor, drawdown, taux de TP, IC 95 % ;
- comparaison avec la référence v1.8.3 (mêmes coûts : −0,025 R/trade, PF 0,87, 0,96 signal/jour).

**Règle d'activation** : si le mode n'améliore pas hors échantillon, il reste **en lecture
seule** (analyse affichée, aucune alerte activée par défaut) et c'est écrit dans le rapport.

---

## 5. Nouveaux tests prévus (en plus des 285 existants)

| Série | Contenu |
|---|---|
| `CandleAggregatorTest` | agrégation exacte, période incomplète jetée, aucune bougie inventée |
| `MarketStructureTest` | HH/HL vs LH/LL, BOS, CHOCH, absence de faux BOS sans clôture |
| `DirectionalAnalyzerTest` | BUY, SELL, NEUTRE, données périmées, historique insuffisant, aucun look-ahead |
| `AnalysisModesTest` | M5 et M15 produisent des analyses indépendantes et distinctes |
| `AnalysisAlertsTest` | 4 événements, anti-répétition même bougie, invalidation, option potentiel |
| `AnalysisNotificationTest` | notification réellement postée (Robolectric) |
| Backtest | dev / validation / test, comparaison v1.8.3 |

---

## 6. Ordre d'exécution

1. Modèles + agrégateur + structure → tests.
2. Analyseur directionnel + score → tests (BUY/SELL/NEUTRE/périmé/look-ahead).
3. Backtest sur données réelles → décision d'activation.
4. UI (onglet SCALP, sélecteur M5/M15) + notifications + option.
5. APK, archive, rapports (tests + backtest + liste des changements).
