# LOT 8 — AUDIT DU MOTEUR EXISTANT ET RAPPORT DE FAISABILITÉ

Version auditée : **v1.7** (`versionCode 8`) · Date : 26/11/2026
Aucune modification de la stratégie n'a été faite dans ce lot : ce document mesure l'existant.

---

## 0. Résumé exécutif

| Question | Réponse mesurée |
|---|---|
| Le filtre « M5 indécis » est-il un bon détecteur de marché sans tendance ? | **Non.** 91 % des refus qu'il produit sont des **replis dans une tendance existante**, pas du marché latéral. Seuls 9 % correspondent à des EMA50/EMA200 réellement collées. |
| Le score affiché filtre-t-il quelque chose ? | **Non.** `minScore = 0` : le score est calculé, affiché… et n'élimine jamais un signal. |
| Les règles du graphique et du moteur sont-elles identiques ? | **Non.** Le graphique trace EMA 9/21/50 sur 200 bougies ; le moteur décide avec EMA 9/21/50/**200** sur ~300 bougies. L'EMA200 qui provoque le refus **n'est pas affichée**. |
| Le moteur a-t-il un avantage mesurable ? | Sur 83,4 jours (16 038 bougies M5) : **112 signaux, 48,2 % de TP1 atteint, PF 0,93, espérance −0,205 R après spread**. Aucune variante testée ne fait mieux de façon significative. |
| Peut-on promettre « précision élevée, espérance positive » ? | **Non, pas aujourd'hui.** Les données disponibles ne le montrent pas. Le lot 8 est faisable techniquement, mais son objectif doit être **mesuré**, pas affirmé. |

Le chiffre « 95 % de réussite » n'est ni atteint ni annoncé. Avec 112 trades, l'intervalle de
confiance à 95 % du taux de réussite est **[39,2 % – 57,4 %]** : on ne peut même pas distinguer
40 % de 57 %.

---

## 1. Méthode et données

| Élément | Valeur |
|---|---|
| Source | endpoint public Deriv `wss://api.derivws.com/trading/v1/options/ws/public`, symbole `frxXAUUSD` |
| Échantillon M5 | **16 038 bougies** (12 pages `ticks_history`), du 1788469199 au 1795672200 |
| Échantillon M15 | 6 688 bougies (5 pages), même période |
| Échantillon H1 | 1 338 bougies (2 pages) — **disponible**, donc la confirmation H1 est faisable |
| Couverture | **83,4 jours calendaires** (≈ 59 jours de marché, week-ends exclus) |
| Bougies analysables | 15 839 (après chauffe EMA200) |
| Reproductibilité | `tools/backtest/fetch_history.py` + `tools/backtest/engine_backtest.py` (portage fidèle de `SignalEngine.kt`, mêmes amorçages EMA/ATR/ADX) |

Ce qui n'est **pas** disponible et n'a donc pas été inventé :

- **volume réel** : les bougies Deriv ne contiennent que `epoch, open, high, low, close`. Aucun
  champ volume. **VWAP et volume profile sont impossibles** sans fabriquer des données ;
- **spread historique** : seul le spread courant est diffusé. Le backtest utilise une constante
  (0,92 USD, médiane mesurée) avec analyse de sensibilité ;
- **calendrier économique** : aucune source fiable branchée → l'interface devra afficher
  « calendrier non connecté », pas une liste inventée.

---

## 2. Audit du moteur existant

### 2.1 Chaîne de filtres réelle (ordre exact d'exécution)

Fichier : `engine/SignalEngine.kt`, fonction `evaluate()`.

| # | Filtre | Règle exacte | Rejet |
|---|---|---|---|
| 1 | Bougies clôturées | `epoch + granularité ≤ now`, tri par epoch | — |
| 2 | Historique M5 | `≥ max(EMA200+1, 2×ADX+1, ATR+1)` = **201 bougies** | « Données insuffisantes » |
| 3 | Historique M15 | `≥ EMA50(M15)+1` = **51 bougies** | « Données insuffisantes » |
| 4 | Cotation présente | `quote != null` | « Aucune cotation reçue » |
| 5 | Cotation fraîche | âge ≤ **90 s** (depuis réception locale) | « Cotation périmée » |
| 6 | Bougies fraîches | clôture ≤ **900 s** (M5 **et** M15) | « Bougies périmées » |
| 7 | Spread absolu | `spread ≤ 1,50 USD` | « Spread excessif » |
| 8 | Spread relatif | `spread ≤ 0,30 × ATR14` | « Spread trop large » |
| 9 | Volatilité basse | `ATR ≥ P20(ATR des 100 bougies précédentes) × 0,98` | « Volatilité trop faible » |
| 10 | Volatilité haute | `ATR ≤ P95(...) × 1,02` | « Volatilité extrême » |
| 11 | **Tendance M5** | voir 2.3 | « Tendance M5 indécise » |
| 12 | Confirmation M15 | EMA21 > EMA50 **et** close > EMA50 (ou l'inverse) | « Confirmation M15 absente / M15 contredit M5 » |
| 13 | Déclencheur | croisement EMA9/EMA21 dans le sens de la tendance, sur les **3 dernières** bougies | « Aucun croisement » |
| 14 | ADX | `ADX ≥ 20` | « ADX insuffisant » |
| 15 | DI | `DI+ > DI−` (BUY), `DI− > DI+` (SELL) | « DI ne domine pas » |
| 16 | RSI | BUY : `45 ≤ RSI ≤ 70` · SELL : `30 ≤ RSI ≤ 55` | « RSI hors zone » |
| 17 | MACD | `histogramme > 0` (BUY) / `< 0` (SELL) | « MACD défavorable » |
| 18 | Score | `score ≥ minScore` — **minScore = 0** | jamais déclenché |

### 2.2 Règles BUY / SELL exactes

```
bullishM5 = EMA50 > EMA200 ET close > EMA50
bearishM5 = EMA50 < EMA200 ET close < EMA50

buyOk  = bullishM5  ET bullishM15  ET croisementHaussier ET RSI ∈ [45,70] ET histMACD > 0
         ET ADX ≥ 20 ET DI+ > DI-
sellOk = bearishM5  ET bearishM15  ET croisementBaissier ET RSI ∈ [30,55] ET histMACD < 0
         ET ADX ≥ 20 ET DI- > DI+
```

Niveaux : `SL = 1,2 × ATR` (ou `2 × spread` si plus grand) · `TP1 = 1R` · `TP2 = 1,6R` ·
`TP3 = 2,2R`. Entrée = **dernière cotation** (pas la clôture). Validité 2 bougies M5.

### 2.3 La règle EMA50/EMA200 en détail (les 5 questions)

**1) Valeurs exactes au dernier point de mesure** (clôture 3580,72 · ATR14 6,45) :

| Grandeur | Valeur |
|---|---|
| EMA50 | **3585,7358** |
| EMA200 | **3559,6848** (historique complet) — **3557,4155** sur la fenêtre de 300 bougies utilisée par l'app |
| EMA50 − EMA200 | **+26,05 USD** = 4,04 ATR (structure nettement haussière) |
| close − EMA50 | **−5,02 USD** |
| Verdict du filtre | **INDÉCIS** — la structure est haussière à 4 ATR d'écart, uniquement parce que le prix est sous l'EMA50 |

**2) Règle mathématique exacte** :

```
bullish  ⇔  EMA50 > EMA200  ET  close > EMA50
bearish  ⇔  EMA50 < EMA200  ET  close < EMA50
indécis  ⇔  ni l'un ni l'autre
```

C'est une **conjonction** : la structure (EMA50 vs EMA200) **et** la position du prix
(close vs EMA50). EMA amorcées par une SMA (convention MetaTrader), sur les clôtures des
bougies M5 **clôturées** uniquement.

**3) Nombre de bougies consécutives en état indécis** : **aucun paramètre de durée.**
Le filtre est instantané, réévalué à chaque bougie clôturée, sans exiger N bougies consécutives.
Un signal peut donc partir dès la première bougie alignée. Persistance **mesurée** sur 83,4 jours
(732 séquences) :

| Statistique | Valeur |
|---|---|
| médiane | **3 bougies** (15 min) |
| moyenne | 7,5 bougies |
| p90 / p99 | 20 / 48 bougies |
| maximum | **61 bougies (5,1 h)** |
| part du temps en séquences ≥ 6 bougies | 82,9 % |

**4) Bougies clôturées uniquement** : **oui, doublement.** `MarketRepository` exclut la bougie en
cours à la publication, et `SignalEngine.closedCandles()` refiltre (`epoch + granularité ≤ now`).
EMA, RSI, MACD, ADX, ATR et déclencheur ne voient que des bougies closes.
*Réserve* : le backtest travaille sur des bougies déjà closes ; un biais de bord en temps réel ne
peut être constaté que sur téléphone.

**5) Fréquence historique du refus** :

| Mesure | Valeur |
|---|---|
| bougies analysables | 15 839 |
| bougies en état indécis | **5 489 = 34,7 %** |
| dont EMA50/EMA200 collées (< 0,25 ATR) | 468 = **9 %** des refus |
| dont **repli** (EMA alignées, prix du mauvais côté de l'EMA50) | 5 021 = **91 %** des refus |
| durée cumulée | ≈ **5,5 h de marché par jour calendaire** |
| effet symétrique | 465 bougies (2,9 %) acceptées comme « tendance » alors que l'écart EMA < 0,25 ATR |

Conséquence : le libellé « EMA50 et EMA200 non alignées » est **trompeur dans 91 % des cas** —
les EMA sont alignées, c'est le prix qui a reculé sous l'EMA50.

### 2.4 Retard du filtre après un retournement (869 pivots détectés)

| Événement | Délai médian |
|---|---|
| Croisement EMA50/EMA200 dans le nouveau sens | **86 bougies M5 = 7,2 h** (p90 : 173 bougies) |
| Premier état aligné complet (EMA + prix) | 12 bougies (moyenne 40,4) |
| Blocage « indécis » après le pivot | **29 bougies = 2,4 h** (p90 : 200 bougies) |

Pendant ces heures, le moteur ne peut structurellement pas prendre le nouveau sens (il exige
l'ancien alignement) et refuse aussi l'ancien (le prix est passé de l'autre côté).

### 2.5 Moteur vs graphique : les deux ne montrent pas la même chose

| Élément | Moteur | Graphique (v1.7) |
|---|---|---|
| EMA tracées | 9, 21, 50, **200** | 9, 21, 50 — **pas de 200** |
| Fenêtre de calcul | jusqu'à 300 bougies (`CANDLE_COUNT`) | 200 dernières bougies |
| EMA50 au dernier point | 3585,7359 | 3585,7498 (écart +0,01 USD) |
| EMA200 au dernier point | 3557,4155 | non tracée ; valeur « vraie » 3559,6848 (écart **−2,27 USD**) |
| Effet de la fenêtre sur la décision | — | **3,83 % des bougies** changent d'état (603 / 15 738) |

Deux défauts à corriger au lot 8 :

1. **l'EMA200 qui provoque le refus n'est pas visible** → l'utilisateur ne peut pas vérifier ;
2. **l'EMA200 n'est pas convergée** : amorcée par une SMA sur 300 bougies, elle n'a que
   101 bougies de lissage. Deriv autorise `count = 5000` : demander ~1 000 bougies M5 suffit
   à stabiliser la décision, sans coût perceptible.

### 2.6 Redondances et contradictions identifiées

| Constat | Détail | Effet |
|---|---|---|
| **Score non filtrant** | `minScore = 0` : `score.total < 0` est toujours faux | le score est décoratif ; l'interface laisse croire à un seuil de qualité |
| Triple comptage du momentum | croisement EMA9/21 (filtre 13) + « Momentum EMA9/21 » (15 pts) + MACD (15 pts) | même information comptée trois fois |
| Double comptage de la force de tendance | ADX ≥ 20 (filtre 14) + ADX (15 pts) | le score reformule un filtre déjà binaire |
| Double comptage du spread | filtres 7-8 + « Spread » (5 pts) | idem |
| RSI quasi inopérant | zones 45–70 (BUY) et 30–55 (SELL) se recouvrent entre 45 et 55 | n'élimine que les extrêmes ; les deux sens acceptent RSI 50 |
| Échelles incohérentes M5/M15 | M5 : EMA50/EMA200 · M15 : EMA21/EMA50 | « M15 aligné » peut être vrai dans un M15 structurellement baissier |
| Libellé du refus inexact | « EMA50 et EMA200 non alignées » alors que 91 % des cas sont des replis | message trompeur |
| `DI+ > DI−` redondant | avec ADX ≥ 20 et une tendance M5 déjà établie, l'inégalité est presque toujours vraie | filtre cosmétique |

Aucune de ces constatations ne justifie de **supprimer** une protection : elles justifient de
**mesurer** avant de réorganiser.

---

## 3. Mesures comparatives (banc `tools/backtest`)

### 3.1 Règle de tendance : quatre variantes, mêmes autres filtres

Entrée = clôture · SL 1,2 ATR · TP1 1R / TP2 1,6R / TP3 2,2R · horizon 24 bougies ·
spread 0,92 USD déduit · échantillon 83,4 jours.

| Variante | Trades | /jour | TP atteint [IC 95 %] | PF | Espérance | DD max | Pertes consécutives |
|---|---|---|---|---|---|---|---|
| **A. actuelle v1.7** | 112 | 1,34 | **48,2 %** [39,2–57,4] | 0,93 | **−0,205 R** | 26,6 R | 5 |
| B. structure seule (close vs EMA200) | 120 | 1,44 | 48,3 % [39,6–57,2] | 0,94 | −0,202 R | 27,9 R | 5 |
| C. séparation ≥ 0,5 ATR | 106 | 1,27 | 48,1 % [38,8–57,5] | 0,93 | −0,209 R | 28,1 R | 5 |
| D. deux niveaux (confirmée + naissante) | 107 | 1,28 | 47,7 % [38,4–57,0] | 0,91 | −0,218 R | 29,3 R | 5 |

Détail par sens (variante A) : BUY 54 trades, 46,3 %, EV −0,243 R · SELL 58 trades, 50,0 %, EV −0,169 R.
**BUY et SELL ne se valent pas**, ce qui doit être mesuré séparément comme demandé.

**Lecture honnête** : les quatre variantes sont **statistiquement indiscernables** (intervalles
de confiance qui se recouvrent). Changer la règle de tendance ne crée pas d'avantage sur cet
échantillon. La variante D (détection précoce) **n'ajoute pas** de faux signaux — 107 au lieu de
112 — mais n'améliore rien non plus.

### 3.2 Où se situe réellement le problème : la sortie et le coût

| Sortie (mêmes entrées) | Gagnants | PF | Espérance |
|---|---|---|---|
| TP 1,0 / 1,6 / 2,2 R (actuel) | 48,2 % | 0,65 | −0,210 R |
| TP 1,5 / 2,5 / 3,5 R | 41,1 % | 0,78 | **−0,150 R** |
| TP 2,0 / 3,0 / 4,0 R | 31,2 % | 0,65 | −0,280 R |
| TP 3,0 / 4,0 / 5,0 R | 27,7 % | 0,76 | −0,200 R |

Sensibilité au spread (mêmes entrées) : **−0,130 R** à 0,50 USD · **−0,210 R** à 0,92 USD ·
−0,270 R à 1,24 USD · −0,376 R à 1,80 USD.

Excursions favorables sur 24 bougies : +0,5 R atteint 78,6 % · **+1 R 64,3 %** · +1,5 R 50,9 % ·
+2 R 38,4 % · +3 R 19,6 % (MFE médian 1,70 R, MAE médian 1,63 R).

**Conclusion** : les entrées ne sont pas assez précises pour un ratio 1:1 avec ce coût. Le levier
se situe dans **la sortie** (64 % des trades touchent +1 R, la sortie actuelle en profite mal) et
dans **le coût**, pas dans un filtre de tendance supplémentaire.

### 3.3 Puissance statistique : la contrainte majeure

Avec 1,34 signal/jour, détecter un gain réel de 5 points de taux de réussite demanderait
≈ **800 trades**, soit **~20 mois** sur ce seul symbole et cette seule unité de temps.
Avec 112 trades, l'incertitude (±9 points) dépasse tout effet plausible.
**Aucune conclusion « rentable / pas rentable » ne peut être tirée de cet échantillon** —
seulement « pas d'avantage démontré ».

---

## 4. Faisabilité du lot 8

### 4.1 Disponibilité des briques demandées

| Brique | Faisable ? | Source / limite |
|---|---|---|
| EMA 9/21/50/200 + pentes | **Oui** | calcul local, bougies clôturées |
| Confirmation H1 | **Oui** | `granularity 3600` vérifié : 1 338 bougies (83 j) ; paginer pour la chauffe EMA200 |
| HH/HL, LH/LL, BOS, CHOCH | **Oui** | pivots sur high/low, calcul local |
| RSI, MACD, ADX, Stochastic | **Oui** | calcul local ; Stochastic à ajouter |
| Divergences RSI/MACD | **Oui, mais fragile** | dépend de la définition de pivot ; à tester avant affichage |
| Supports/résistances, swings, zones de rejet | **Oui** | pivots + regroupement ; aucune donnée externe |
| Cassures / retests | **Oui** | mêmes pivots |
| Pivots journaliers | **Partiel** | pas de « veille » officielle : calculables sur H1/H4 disponibles, à documenter comme « pivots calculés localement » |
| ATR, Bollinger, expansion/contraction | **Oui** | calcul local |
| Engulfing, Pin Bar, Doji, rejet | **Oui** | règles déterministes sur OHLC |
| Spread max configurable | **Oui** | déjà en place |
| Volatilité anormale, données périmées | **Oui** | déjà en place |
| Filtre de sessions Londres/New York | **Oui** | dérivé de l'epoch UTC ; documenter heure d'été/hiver |
| **Calendrier économique** | **Non** | aucune source fiable branchée → afficher « calendrier non connecté » |
| **VWAP / volume profile** | **Non** | Deriv ne fournit **aucun volume** : ne pas inventer |

### 4.2 Architecture proposée (modulaire, testable, sans casser l'existant)

```
engine/
├── trend/        TrendAnalyzer      (EMA multi-TF, pentes, état confirmé/naissant/latéral)
├── structure/    StructureAnalyzer  (swings, HH/HL, BOS, CHOCH)
├── momentum/     MomentumAnalyzer   (RSI, MACD, ADX, Stochastic, divergences)
├── zones/        ZoneAnalyzer       (S/R, swings, rejet, cassure/retest)
├── candles/      PatternAnalyzer    (engulfing, pin bar, doji, rejet)
├── context/      MarketContext      (sessions, spread, volatilité, fraîcheur)
├── Scoring.kt    ScoreBuy / ScoreSell indépendants, pondérations configurables
└── Decision.kt   3 niveaux : SIGNAL FORT / SIGNAL MOYEN / AUCUN
```

Règles d'architecture :

- **familles indépendantes** : chaque analyseur renvoie `Verdict(famille, sens, force, raisons)` ;
  le score somme les familles, **une seule fois chacune** (fin du triple comptage momentum) ;
- **les filtres critiques restent des refus**, jamais des points : données périmées, spread,
  volatilité anormale, risque, absence de confirmation minimale. Un score de 100 ne contourne
  jamais un refus ;
- **SIGNAL FORT** = ≥ 3 familles indépendantes concordantes **et** aucun refus ;
  **SIGNAL MOYEN** = 2 familles ; sinon rien. La confiance affichée est une **catégorie**, pas
  une probabilité ;
- risque inchangé : 50 USD, 0,5 % = 0,25 USD, lot minimal vérifié, SL jamais déplacé pour
  « faire passer » un trade.

### 4.3 Ce qu'il faut refuser de promettre

- Aucun taux de réussite cible. Le rapport affichera des **intervalles de confiance**.
- Aucune « confiance calibrée » avant une calibration mesurée sur un jeu de validation.
- Aucun calendrier économique avant une source fiable.
- Aucun volume, VWAP ou volume profile.

### 4.4 Protocole de mesure obligatoire avant activation

1. **Découpage temporel** : développement (mois 1-2), validation (mois 3), test final (mois 4).
   Aucun réglage ajusté sur la validation ou le test.
2. **Taille minimale** : viser ≥ 300 trades sur le test final ; sinon étendre la période
   (pagination Deriv) et documenter explicitement l'incertitude.
3. **Métriques imposées** : taux de réussite (IC 95 %), nombre de trades, profit factor,
   espérance en R, drawdown max, pertes consécutives — séparément BUY/SELL, par session et par
   régime (tendance / latéral via ADX).
4. **Anti-look-ahead** : décision sur bougie close, entrée à la cotation suivante, aucun
   indicateur recalculé avec des données futures. Le banc actuel respecte déjà cette règle.
5. **Anti-surapprentissage** : nombre de paramètres réglés consigné ; toute variante doit battre
   la référence **sur le test final**, pas sur le développement.
6. **Portage Kotlin seulement après** : un test de parité Python↔Kotlin doit montrer les mêmes
   signaux sur le même historique.

---

## 5. Proposition d'amélioration de la détection de tendance (et son garde-fou)

Constat mesuré : le filtre actuel est **binaire**, sans notion d'écart, et confond « structure »
et « position du prix ». Proposition en deux niveaux, confirmation M15 et protections de risque
conservées :

```
sep   = (EMA50 − EMA200) / ATR14            écart normalisé
slope = (EMA50[t] − EMA50[t−3]) / (3·ATR)   pente normalisée

TENDANCE CONFIRMÉE (sens d) : sep·d ≥ +0,5 et prix du bon côté de l'EMA50
TENDANCE NAISSANTE (sens d) : |sep| < 0,5 et slope·d > 0
                              et cassure du plus haut/plus bas des 6 bougies précédentes
                              et pente EMA21 M15 dans le même sens
LATÉRAL                     : sinon → refus (ce refus devient enfin significatif)
```

Garde-fous, uniquement sur la branche « naissante » :

1. confirmation M15 **avec pente**, pas seulement alignement ;
2. cassure de structure exigée (pas un simple retour au-dessus de l'EMA50) ;
3. ADX ≥ 20 conservé **et** ADX en hausse sur 3 bougies ;
4. score minimum relevé pour cette branche (elle est plus risquée) ;
5. refus si les 3 dernières bougies se chevauchent à plus de 70 % (compression) ;
6. SL/TP et budget de risque **inchangés** : aucun risque supplémentaire pour « faire entrer » un trade.

**Résultat mesuré sur 83,4 jours** (variante D) : 107 trades au lieu de 112, 47,7 % de TP atteint,
espérance −0,218 R. Autrement dit : **elle ne dégrade pas, mais elle n'améliore pas** sur cet
échantillon. Elle reste utile pour la **couverture** (elle voit les retournements 2 à 7 h plus tôt)
mais ne doit pas être présentée comme un gain de précision avant le test final.

Ordre de priorité dicté par les mesures :

1. **corriger la mesure** : EMA200 convergée, EMA200 affichée, score réellement filtrant ;
2. **travailler la sortie** : 64 % des trades touchent +1 R, la sortie actuelle en profite mal ;
3. **puis** ajouter les analyses (structure, H1, sessions) en familles indépendantes ;
4. **enfin** ajuster les pondérations, sur le jeu de validation uniquement.

---

## 6. Plan d'exécution proposé (avec points de décision)

| Étape | Contenu | Livrable | Décision |
|---|---|---|---|
| 8.1 | Corrections de mesure : EMA200 convergée + affichée, `minScore` réel, libellés de refus exacts | code + tests | go / no-go |
| 8.2 | Banc enrichi : parité Python↔Kotlin, découpage dev/val/test, slippage paramétrable | tests + rapport | go / no-go |
| 8.3 | Analyseurs `trend/`, `structure/`, `momentum/`, `zones/`, `candles/`, `context/`, chacun testé isolément | code + tests | go / no-go |
| 8.4 | Score BUY/SELL + 3 niveaux + refus critiques intacts | code + tests | go / no-go |
| 8.5 | Backtest comparatif complet (ancien vs nouveau) sur test final | rapport | **activation seulement si le nouveau moteur bat la référence sur le test final** |
| 8.6 | Interface : raisons exactes, confirmations M5/M15/H1, conditions d'invalidation, diagnostic « ce qui confirme / ce qui bloque » | code | — |

Tant que 8.5 n'est pas concluant, le moteur actuel reste celui qui tourne : aucune
« amélioration » non mesurée ne sera activée.

---

## 7. Livrables de ce lot

| Livrable | Emplacement |
|---|---|
| Ce rapport d'audit et de faisabilité | `AUDIT_LOT8.md` |
| Banc de mesure (portage fidèle du moteur) | `GoldSniperPro_Android_Source/tools/backtest/engine_backtest.py` |
| Téléchargement d'historique reproductible | `GoldSniperPro_Android_Source/tools/backtest/fetch_history.py` |
| Mode d'emploi et limites du banc | `GoldSniperPro_Android_Source/tools/backtest/README.md` |
| APK / source v1.7 (inchangés : aucune règle modifiée) | livraison précédente |

Aucun test unitaire n'a été ajouté : **aucune règle du moteur n'a été modifiée** dans ce lot.
Les tests viendront avec le code des étapes 8.1 à 8.4.

---

## 8. Limites de ce rapport

- 83,4 jours, un seul symbole, une seule période : échantillon **insuffisant** pour conclure sur
  la rentabilité ; suffisant pour constater l'absence d'avantage des variantes testées.
- Spread constant, sans slippage ni commission : les chiffres réels seraient **moins bons**.
- Sorties simulées par niveaux fixes : ne reproduisent pas le suivi de position réel (expiration
  2 bougies, invalidation) ; à refaire avec le vrai `SignalTracker` avant toute décision.
- Backtest **in-sample** : les variantes ont été définies après avoir vu ces données. D'où
  l'étape 8.2 (découpage dev/validation/test) avant toute activation.
- Aucun essai sur téléphone ; aucun taux de réussite, aucun rendement, aucune performance
  ne sont annoncés.
