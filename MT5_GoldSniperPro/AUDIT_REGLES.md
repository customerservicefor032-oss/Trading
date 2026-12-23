# AUDIT DES RÈGLES PWA — base de conversion MQL5

Source : `GoldSniperPro_Web/js/analysis.js`, `engine.js`, `smc.js`, `session.js`.
Audit réalisé sur le code, pas sur la documentation. Aucun fichier de la PWA n'a été modifié.

---

## 1. Ce que le moteur produit

Trois états seulement :

| État | Signification |
|---|---|
| `CONFIRMÉ` | toutes les conditions réunies → signal affiché |
| `POTENTIEL` | direction trouvée, mais au moins une condition manque |
| `ATTENDRE` | pas de direction, données invalides, conflit SMC ou hors session |

**Seul `CONFIRMÉ` déclenche un signal.** C'est la seule condition à reproduire dans MT5.

---

## 2. Modes

| | M5_SCALPING | M15_SCALPING |
|---|---|---|
| Entrée | M5 | M15 |
| Confirmation | M15 | H1 |
| Contexte | H1 | H4 |
| `stopsAtr` | **1,2** | **1,5** |

Les timeframes supérieurs sont **agrégés depuis le M5** (`aggregate`), pas lus séparément.
Les bougies en formation sont exclues par `closedOnly` (epoch + durée ≤ maintenant).

---

## 3. Paramètres par défaut (à exposer en `input`)

| Paramètre | Valeur |
|---|---|
| `emaFast` / `emaMid` / `emaSlow` / `emaTrend` | 9 / 21 / 50 / 200 |
| `rsiPeriod` / `adxPeriod` / `atrPeriod` | 14 / 14 / 14 |
| `rsiBuyMin` / `rsiBuyMax` | 52 / 70 |
| `rsiSellMin` / `rsiSellMax` | 30 / 48 |
| `adxMin` / `adxStrong` | 20 / 35 |
| `directionMargin` | 15 |
| `confirmScore` | 70 |
| `maxSpreadUsd` / `maxSpreadAtrRatio` | 1,5 $ / 0,3 |
| `maxCandleAgeSeconds` / `maxQuoteAgeSeconds` | 900 / 90 |
| `swingSpan` / `lookback` / `minCandles` | 2 / 120 / 60 |
| `tp1R` / `tp2R` / `tp3R` | 1,0 / 1,5 / 2,0 |
| `entryZoneAtr` / `minStopUsd` / `slippageUsd` | 0,15 / 5 $ / 0,2 $ |
| `smcGuard` / `sessionMode` | true / `NY_ONLY` |

**Points du score** : EMA 20, structure 20, RSI 10, MACD 10, ADX 15, confirmation 15, contexte 10 → **total 100**.

---

## 4. Indicateurs — formules exactes

| Indicateur | Implémentation | Correspondance MQL5 |
|---|---|---|
| EMA | amorcée par une **SMA** sur `période`, puis `k = 2/(p+1)` | `iMA(..., MODE_EMA, ...)` — même convention |
| RSI | **Wilder** (lissage `(prev*(p-1)+x)/p`) | `iRSI` — identique |
| ATR | **Wilder** sur le True Range | `iATR` — identique |
| ADX | **Wilder** +DM/−DM, ADX initial à `2p−1` | `iADX` — identique |
| MACD | EMA12 − EMA26 ; signal = **EMA 9** de la ligne | `iMACD` avec `MODE_EMA` pour le signal |

⚠️ **Piège MACD** : `iMACD` utilise par défaut `MODE_SMA` pour la ligne de signal. Le moteur utilise une **EMA 9**. Il faut passer `MODE_EMA`, sinon l'histogramme diffère.

⚠️ **Piège ADX** : `iADX` retourne l'ADX principal ; le moteur n'utilise que `adx`, pas `+DI`/`−DI` dans les décisions.

---

## 5. Score — calcul exact

Deux scores indépendants sont calculés, un pour BUY, un pour SELL (`sign = +1` ou `−1`).

### EMA — 20 points (4 conditions × 5)
1. `(EMA9 − EMA21) × sign > 0`
2. `(EMA21 − EMA50) × sign > 0`
3. `(EMA50 − EMA200) × sign > 0`
4. `(close − EMA200) × sign > 0`

### Structure — 20 points
- cassure (`BOS` ou `CHOCH` dans le sens) **et** tendance alignée → **20**
- une seule des deux → **10**
- aucune → **0**

### RSI — 10 points
- BUY : `52 ≤ RSI ≤ 70`
- SELL : `30 ≤ RSI ≤ 48`
- sinon **0**

### MACD — 10 points
- histogramme du bon signe → **7**
- **et** `|hist| > |hist précédent|` (accélération) → **+3**

### ADX — 15 points
- `ADX ≥ 35` → **15**
- `20 < ADX < 35` → `15 × (ADX − 20) / 15` (linéaire)
- `ADX ≤ 20` → **0**

### Confirmation — 15 points
- TF de confirmation, `read(confirm, EMA21, EMA50)` : direction `BUY` si `EMA21 > EMA50` **et** `close > EMA21` ; `SELL` si inverse.
- alignée avec la direction → **15**

### Contexte — 10 points
- `read(context, EMA50, EMA50)` : seule la comparaison **`close` vs `EMA50`** est utilisée.
- `(close − EMA50) × sign > 0` → **10**

### Direction
```
direction = BUY   si buyScore − sellScore >= 15
direction = SELL  si sellScore − buyScore >= 15
sinon NEUTRE
```

---

## 6. Structure de marché (`marketStructure`)

- Fenêtre : `lookback = 120` bougies, `span = 2`.
- Swing high : `high[i]` strictement supérieur aux `span` voisins de chaque côté.
- Swing low : `low[i]` strictement inférieur aux voisins.
- Tendance :
  - `lastHigh > prevHigh` **et** `lastLow > prevLow` → haussière
  - `lastHigh < prevHigh` **et** `lastLow < prevLow` → baissière
  - sinon indécise
- `bosUp` : le dernier swing high est **antérieur** à la bougie courante **et** `close > lastHigh`.
- `bosDown` : symétrique.
- `chochUp` = `bosUp` **et** tendance baissière.
- `chochDown` = `bosDown` **et** tendance haussière.

**Portée** : uniquement sur les bougies **clôturées** du TF d'entrée.

---

## 7. Conditions bloquantes — `dataBlocks` (état = ATTENDRE)

| Condition | Seuil |
|---|---|
| Bougie d'entrée périmée | âge > **900 s** |
| Cotation périmée | âge > **90 s** (temps réel uniquement) |
| Spread indisponible | bid/ask absents |
| Spread trop large | > **1,5 $** |
| Spread vs ATR | > **0,3 × ATR** |

**En MT5**, la cotation et le spread viennent du tick courant : `SymbolInfoInteger(SYMBOL_SPREAD)` et `SymbolInfoDouble(SYMBOL_ASK/BID)`.

---

## 8. Conditions techniques — `technicalGates` (état = POTENTIEL)

Elles ne s'appliquent **que si une direction existe**.

| Condition | Règle |
|---|---|
| Structure | `(bosUp ‖ chochUp)` **et** tendance haussière (BUY) — symétrique SELL |
| Confirmation | EMA21/EMA50 du TF de confirmation alignées |
| ADX | `ADX ≥ 20` |
| Score | `score ≥ 70` |
| Stop minimum | `riskPerUnit ≥ 5 $` |

**Toutes doivent passer** pour atteindre `CONFIRMÉ`.

---

## 9. Garde SMC — `smcReading`

Aucun point au score. Sert uniquement à **bloquer**.

Modules et votes :

| Module | Vote |
|---|---|
| Structure BOS/CHOCH | sens de la cassure |
| Fair Value Gap | type du **dernier gap non comblé** |
| Order Block | bloc contenant le prix, sinon le plus proche |
| Liquidité | côté de la zone la plus proche |
| Fausse cassure | vote **inverse** du piège détecté |

```
conflit = (direction ≠ NEUTRE) et (votes contre la direction >= 2)
```

Un conflit force `ATTENDRE`. Réglage `smcGuard = false` le désactive.

### Détails des modules

- **FVG** : `low[i] > high[i−2]` → gap haussier (`bottom = high[i−2]`, `top = low[i]`). Taille minimale `0,15 × ATR`. `filled` si `close` repasse de l'autre côté.
- **Order Block** : bougie opposée suivie d'une impulsion `|close−open| >= 0,8 × ATR` qui dépasse son extrême.
- **Liquidité** : extrêmes égaux à `±0,2 × ATR`, au-dessus et en dessous du prix.
- **Fausse cassure** : dépassement de plus de `0,15 × ATR` puis clôture derrière, corps `< ATR`.
- **Régime** : `VOLATILE` si `ATR > 1,6 ×` moyenne des 20 ATR précédents ; `TENDANCE` si `ADX >= 25` ; `RANGE` si `ADX < 20`.

---

## 10. Session New York

```
Fermé    : samedi ; dimanche avant 17 h ; vendredi à partir de 17 h
New York : 08:00 <= heure < 17:00
Londres  : 03:00 <= heure < 08:00
Asie     : sinon
```

Heure calculée en fuseau **`America/New_York`**, donc **DST géré automatiquement**.
`sessionMode = NY_ONLY` → hors New York, état forcé à `ATTENDRE`.

⚠️ **Piège MT5** : les bougies sont horodatées en **heure serveur**, pas en UTC.
Il faudra convertir avec `TimeGMTOffset()` / `TimeDaylightSavings()` ou calculer
le décalage NY indépendamment.

---

## 11. Niveaux

```
entry      = close de la dernière bougie clôturée
entryZone  = entry ± 0,15 × ATR
stop       = entry − sign × stopsAtr × ATR      (1,2 M5 · 1,5 M15)
risk       = |entry − stop|
tp1        = entry + sign × 1,0 × risk
tp2        = entry + sign × 1,5 × risk
tp3        = entry + sign × 2,0 × risk
```

Le lot (`planPosition`) n'a **aucun effet sur le signal** : il ne sert qu'à l'affichage.
En MT5, il peut être calculé ou omis — il ne conditionne pas la flèche.

---

## 12. Ce qui n'est PAS une condition de signal

À ne pas confondre avec des filtres :

| Élément | Rôle réel |
|---|---|
| Price action (pin bar, engulfing, rejet, retest) | **affichage seul** |
| Motif de fausse cassure (`priceAction`) | affichage seul |
| Régime de marché | affichage seul (sauf via le vote SMC) |
| `+DI` / `−DI` | calculés, **non utilisés** dans les décisions |
| `trendSnapshot`, `FLAT_SEPARATION_ATR` | utilisés ailleurs (vue Marché), pas dans `analyze` |
| Lots, budget, slippage | affichage / dimensionnement |

**Erreur à éviter** : transformer le price action en condition. Ça changerait la stratégie.

---

## 13. Plan de conversion MQL5

### Architecture

```
GoldSniperPro.mq5   (indicateur, 1 fichier)
├── Inputs            → miroir des paramètres du §3
├── OnCalculate       → ne travaille que sur les bougies clôturées (index 1+)
├── Indicateurs       → iMA / iRSI / iATR / iADX / iMACD (handles créés dans OnInit)
├── Structure         → portage de marketStructure()
├── SMC               → portage de smc.js (FVG, OB, liquidité, fausse cassure, régime)
├── Session           → conversion heure serveur → heure New York (DST)
├── Score             → portage exact de factors()
├── Décision          → dataBlocks + technicalGates + conflit SMC
├── Niveaux           → entry / stop / tp1 / tp2 / tp3
├── Rendu             → flèches, lignes, tableau de bord
└── Alertes           → 1 seule par bougie clôturée et par signal
```

### Correspondance des fonctions

| JS | MQL5 |
|---|---|
| `closedOnly` | index `1` à `rates_total-1` (jamais `0`) |
| `ema/sma/rsi/atr/adx/macd` | handles natifs |
| `marketStructure` | `struct MarketStructure()` |
| `factors` | `double Score(bool buy)` |
| `levels` | `struct Levels()` |
| `smcReading` | `struct SmcReading()` |
| `sessionOf` | `SessionOf(datetime)` |

### Règles de fiabilité

1. **Pas de repaint** : tout est calculé sur la barre `1` (dernière clôturée). L'indicateur ne redessine jamais une flèche passée.
2. **Une alerte par bougie** : mémoriser `datetime lastAlertBar` + direction. Si la même bougie est recalculée, aucune alerte.
3. **Historique insuffisant** : si `Bars < minCandles` ou si un handle retourne `INVALID_HANDLE`/`< 0`, afficher un message et ne rien dessiner.
4. **Erreurs d'indicateur** : `CopyBuffer` retourne `-1` → abandon propre, pas de valeur par défaut.
5. **Multi-timeframe** : utiliser `iMA(_Symbol, PERIOD_M15, ...)` etc. — les handles sont indépendants du TF du graphique.
6. **Agrégation** : MT5 fournit H1/H4 nativement. Vérifier l'alignement des frontières H4 (décalage serveur) — écart possible avec l'agrégation UTC du moteur.

### Écarts prévisibles à documenter

| Écart | Cause | Traitement |
|---|---|---|
| Valeurs MACD | signal SMA vs EMA | forcer `MODE_EMA` |
| Frontières H4 | heure serveur vs UTC | documenter, ne pas corriger la stratégie |
| Heure NY | décalage serveur | calcul DST explicite |
| Spread | broker ≠ Deriv | seuils en `input` |
| Historique | profondeur du broker | `minCandles` en garde |

### Livrables prévus

| Fichier | Contenu |
|---|---|
| `GoldSniperPro.mq5` | source complet |
| `GoldSniperPro.ex5` | compilé (à produire dans MetaEditor) |
| `INSTALLATION.md` | procédure Windows |
| `RAPPORT_COMPARAISON.md` | PWA vs MT5 sur bougies identiques |
| `RAPPORT_TESTS.md` | alertes, non-répétition, absence d'ordre |

---

## 14. Sécurité — engagements

| Interdit | Vérification |
|---|---|
| `OrderSend` | absent du source |
| `CTrade` / `#include <Trade\...>` | absent |
| `EA` | fichier compilé en **indicateur** |
| Connexion externe | aucun `WebRequest`, aucun socket |
| Identifiants | aucun accès |

Contrôle final : `grep -i "OrderSend\|CTrade\|WebRequest\|SendOrder"` doit retourner **zéro ligne**.

---

## 15. Ce que cet audit ne prétend pas

- Aucune rentabilité n'est affirmée.
- Aucune validation statistique n'est fournie.
- Le but est la **reproduction fidèle** des règles existantes, pour observation et exécution manuelle.
