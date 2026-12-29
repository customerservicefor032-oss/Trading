# Gold Sniper Pro V3 — Rapport de recherche

**Verdict : NON VALIDÉ.**

Aucun des neuf concepts n'a atteint les seuils pré-enregistrés en développement.
Sur 18 variantes testées, 13 font **moins bien que des entrées aléatoires**.
Aucun fichier de production n'a été touché.

Spécification scellée avant exécution :
`81f89e43732a984bbbc1fdb8e3b25a66568dc17dab257f3c1971a6495cf953f0`

---

## 1. Stratégies étudiées

Neuf concepts, testés séparément, BUY et SELL indépendants.

| Concept | Définition opérationnelle | Signaux/jour |
|---|---|---|
| MTF_TREND | EMA50(H4) > EMA200(H4) et EMA21(H1) > EMA50(H1) et clôture au-delà de l'EMA20 | 2,01 |
| BOS | clôture au-delà du dernier swing confirmé | 6,54 |
| CHOCH | première cassure de sens opposé après une séquence | 2,96 |
| EQH_EQL | deux extrêmes à moins de 0,05 × ATR, puis rejet | **0,00** |
| LIQUIDITY_SWEEP | mèche > 0,10 × ATR au-delà du niveau, clôture revenue | 6,35 |
| FALSE_BREAKOUT | cassure invalidée dès la clôture suivante | 3,43 |
| BREAKOUT_RETEST | cassure puis retour à 0,10 × ATR du niveau | 7,05 |
| DOUBLE_CLOSE_BREAK | deux clôtures consécutives au-delà du niveau | 4,52 |
| SR_ZONE_REJECTION | rejet d'une zone de swing (0,20 × ATR) | 13,72 |

Sortie identique pour tous, afin d'isoler la qualité de l'entrée :
stop 1,5 × ATR(14), objectif 2 R, expiration 24 h, une position à la fois.

**EQH_EQL n'a produit aucun signal.** Le seuil pré-enregistré (0,05 × ATR ≈ 0,4 USD
sur l'or à 4 000) n'a jamais trouvé deux extrêmes assez proches. Le concept n'a donc
**pas été testé** — l'élargir serait un nouveau test, qui exigerait une nouvelle
pré-enregistrement. Je ne le fais pas.

---

## 2. Données et qualité

| Série | Bougies | Période | Rôle | Qualité |
|---|---|---|---|---|
| XAUUSD M15 (Deriv) | 23 052 | 2025-12-22 → 2026-12-18 | **primaire** | élevée, instrument réel |
| Or COMEX GC=F H1 (Yahoo) | 13 746 | 2024-07-30 → 2026-12-18 | corroboration | élevée, autre instrument |
| XAUT M15 (Bitfinex) | 143 987 | 2020-01-24 → 2026-12-20 | tertiaire | **faible** |

Découpage chronologique pré-enregistré du jeu primaire :

| Période | Dates | Variation de l'or |
|---|---|---|
| Développement (40 %) | 2025-12-22 → 2026-05-15 | **+4,5 %** |
| Validation (30 %) | 2026-05-15 → 2026-09-01 | -2,8 % |
| Test final (30 %) | 2026-09-01 → 2026-12-18 | **-17,6 %** |

Aucune source gratuite ne fournit 3 à 5 ans de XAUUSD M15 réel. Dukascopy injoignable,
HistData protégé par JavaScript, FXCM sans métaux, Twelve Data et Alpha Vantage exigent
une clé. C'est la limite principale de cette étude.

---

## 3. Résultats BUY et SELL séparés (développement, coûts S2)

| Concept | Sens | Trades | Réussite | PF | Net | t | DD | Série |
|---|---|---|---|---|---|---|---|---|
| DOUBLE_CLOSE_BREAK | BUY | 211 | 38 % | 1,14 | +19 R | 0,90 | 21 R | 12 |
| BOS | SELL | 278 | 36 % | 1,02 | +4 R | 0,18 | 37 R | **24** |
| LIQUIDITY_SWEEP | SELL | 230 | 37 % | 1,04 | +6 R | 0,29 | 22 R | 9 |
| BOS | BUY | 252 | 35 % | 1,00 | -0 R | -0,01 | 38 R | 11 |
| BREAKOUT_RETEST | BUY | 185 | 35 % | 0,99 | -1 R | -0,07 | 35 R | 13 |
| SR_ZONE_REJECTION | SELL | 340 | 35 % | 0,99 | -2 R | -0,07 | 26 R | 11 |
| CHOCH | SELL | 187 | 34 % | 0,94 | -8 R | -0,39 | 24 R | 10 |
| MTF_TREND | SELL | 64 | 31 % | 0,83 | -8 R | -0,69 | 20 R | 12 |
| SR_ZONE_REJECTION | BUY | 307 | 35 % | 0,97 | -7 R | -0,29 | 34 R | 7 |
| FALSE_BREAKOUT | BUY | 178 | 33 % | 0,88 | -16 R | -0,83 | 27 R | 7 |
| CHOCH | BUY | 174 | 32 % | 0,86 | -17 R | -0,92 | 25 R | 9 |
| MTF_TREND | BUY | 34 | 26 % | 0,66 | -9 R | -1,17 | 16 R | 8 |
| LIQUIDITY_SWEEP | BUY | 245 | 33 % | 0,89 | -20 R | -0,89 | 31 R | 12 |
| FALSE_BREAKOUT | SELL | 172 | 36 % | 1,02 | +2 R | 0,10 | 24 R | 8 |
| BREAKOUT_RETEST | SELL | 204 | 35 % | 0,99 | -1 R | -0,04 | 30 R | 11 |
| DOUBLE_CLOSE_BREAK | SELL | 226 | 35 % | 1,00 | +0 R | 0,01 | 26 R | 13 |
| BOS + LONDRES | BUY | 130 | 28 % | 0,69 | -31 R | -1,99 | 33 R | 12 |
| BOS + NEWYORK | SELL | 60 | 38 % | 1,15 | +6 R | 0,50 | 11 R | 6 |

**Les BUY sont durablement perdants** : 7 des 9 concepts BUY sont négatifs en
développement. C'est un critère de rejet explicite.

---

## 4. Résultats nets après frais

Effet des frais sur le meilleur concept (DOUBLE_CLOSE_BREAK BUY, développement) :

| Frais | PF | Net | t |
|---|---|---|---|
| S0 — aucun | 1,25 | +32,0 R | 1,51 |
| S1 — spread 0,30 | 1,21 | +28,1 R | 1,32 |
| S2 — spread 0,60 + slippage 0,40 | 1,14 | **+19,1 R** | 0,90 |
| S3 — spread 1,20 + slippage 0,80 | 1,04 | **+6,2 R** | 0,29 |

Les frais absorbent **40 % du gain** entre S0 et S2, et **81 %** jusqu'à S3.
Même le meilleur concept ne survit pas économiquement.

Ces frais sont des **hypothèses**. Aucun barème Weltrade ne m'a été fourni.

---

## 5. Résultats hors échantillon

### Validation et test final du jeu primaire

Le meilleur concept en développement (DOUBLE_CLOSE_BREAK BUY) :

| Période | Trades | PF | Net | t | DD |
|---|---|---|---|---|---|
| Développement | 211 | 1,14 | +19 R | 0,90 | 21 R |
| Validation | 172 | 0,91 | -12 R | -0,62 | 26 R |
| Test final | 169 | 0,67 | **-44 R** | -2,51 | 49 R |

Il s'effondre dès la validation. Cas d'école de surapprentissage.

### Corroboration sur or COMEX H1 (autre instrument, 2,4 ans)

Aucune cohérence entre périodes :

| Concept | Dev | Validation | Test |
|---|---|---|---|
| BOS BUY | +18 R | +28 R | **-27 R** |
| BREAKOUT_RETEST BUY | +13 R | +25 R | **-31 R** |
| DOUBLE_CLOSE_BREAK BUY | +11 R | +24 R | **-42 R** |
| BOS SELL | -35 R | -25 R | +24 R |
| DOUBLE_CLOSE_BREAK SELL | -23 R | -18 R | +29 R |

Le signe s'inverse systématiquement entre la validation et le test. Ce n'est pas
un avantage, c'est du bruit.

### Contrôle XAUT — non interprétable

Tous les concepts perdent massivement (-100 à -1 600 R, t jusqu'à -30). Ce n'est
pas une information sur les concepts : la série XAUT est creuse (60 % de densité),
l'ATR y est sous-estimé, donc les stops sont trop serrés et systématiquement touchés.
**Ce contrôle est écarté** conformément à la règle pré-enregistrée : un proxy non
fiable ne peut pas fonder un verdict.

---

## 6. Comparaison avec les entrées aléatoires

Placebo en développement : 3 287 entrées aléatoires par sens, même stop ATR, même
objectif 2 R, même durée.

- BUY aléatoire : 31,9 % · **-0,0464 R/trade**
- SELL aléatoire : 35,0 % · **+0,0481 R/trade**

| Concept | Sens | Réel R/trade | Hasard | Écart |
|---|---|---|---|---|
| DOUBLE_CLOSE_BREAK | BUY | +0,0905 | -0,0464 | **+0,1369** |
| BOS | BUY | -0,0008 | -0,0464 | +0,0456 |
| BREAKOUT_RETEST | BUY | -0,0070 | -0,0464 | +0,0394 |
| SR_ZONE_REJECTION | BUY | -0,0233 | -0,0464 | +0,0231 |
| BOS | SELL | +0,0155 | +0,0481 | **-0,0326** |
| LIQUIDITY_SWEEP | SELL | +0,0272 | +0,0481 | **-0,0209** |
| FALSE_BREAKOUT | SELL | +0,0106 | +0,0481 | -0,0375 |
| CHOCH | SELL | -0,0412 | +0,0481 | -0,0893 |
| MTF_TREND | SELL | -0,1195 | +0,0481 | -0,1676 |
| MTF_TREND | BUY | -0,2691 | -0,0464 | -0,2226 |

**13 des 18 variantes testées font moins bien que le hasard.** Les 4 qui font mieux
ont toutes un t inférieur à 0,90 : indiscernables du bruit.

Point crucial sur les SELL : le placebo SELL est **positif** (+0,048 R/trade) parce
que la période de développement a une dérive. Les concepts SELL captent cette dérive —
et le font **moins bien que des entrées aléatoires**. Aucun ne bat sa référence.

---

## 7. Drawdown maximal

Sur la période de développement, coûts S2 :

| | Drawdown | Pire série perdante |
|---|---|---|
| Meilleur concept (DOUBLE_CLOSE_BREAK BUY) | 21 R | 12 |
| BOS SELL | 37 R | **24** |
| SR_ZONE_REJECTION BUY | 34 R | 7 |
| BOS BUY | 38 R | 11 |

Une série de 24 pertes consécutives sur BOS SELL. À 10 USD de risque par trade,
cela représente **240 USD**, soit 24 % du capital, sans qu'aucun trade ne gagne.

---

## 8. Signaux par jour

| Concept | Signaux/jour |
|---|---|
| SR_ZONE_REJECTION | 13,72 |
| BREAKOUT_RETEST | 7,05 |
| BOS | 6,54 |
| LIQUIDITY_SWEEP | 6,35 |
| DOUBLE_CLOSE_BREAK | 4,52 |
| FALSE_BREAKOUT | 3,43 |
| CHOCH | 2,96 |
| MTF_TREND | 2,01 |
| EQH_EQL | 0,00 |

De 0 à 14 signaux par jour. À 13,7 par jour, l'exécution manuelle sur MT5 est
illusoire : il faudrait surveiller l'écran en continu.

---

## 9. Signaux exécutables avec 1 000 USD

**Je ne peux pas calculer de taille de lot.** Les spécifications Weltrade — taille
du contrat, volume minimum, pas de volume, levier, marge, commission — ne m'ont pas
été fournies. Je refuse de les inventer.

Ce que je peux dire sans elles : la distance au stop (1,5 × ATR M15) a une médiane
de **13,13 USD** sur ces concepts.

| Seuil de stop | Part des signaux |
|---|---|
| ≤ 10 USD (budget 1 % de 1 000 USD) | **17,3 %** |
| ≤ 5 USD (budget 0,5 %) | 0,0 % |

Autrement dit, **au mieux 17 % des signaux** seraient finançables avec 1 000 USD à
1 %, et seulement si le contrat vaut 100 oz avec un minimum de 0,01 lot — l'hypothèse
du code actuel, non vérifiée chez Weltrade.

Formule exacte à appliquer une fois les spécifications obtenues :

```
lot = arrondi_inférieur( (1000 × 1 %) / (distance_SL × taille_contrat) , pas_volume )
exécutable si lot ≥ volume_minimum
```

---

## 10. Verdict

### **NON VALIDÉ**

Motifs, dans l'ordre des critères pré-enregistrés :

1. **Aucun concept n'atteint le seuil de développement** (t ≥ 2,87 exigé, meilleur obtenu : 0,90). Zéro sélection, donc rien à valider.
2. **Les BUY sont durablement perdants** : 7 concepts BUY sur 9 négatifs.
3. **Les frais annulent l'avantage** : 40 % du gain disparaît entre S0 et S2, 81 % jusqu'à S3.
4. **Les entrées aléatoires font mieux** : 13 variantes sur 18 sont sous le placebo.
5. **Les résultats hors échantillon sont incohérents** : le signe s'inverse entre validation et test, sur deux instruments différents.
6. **Les résultats reposeraient sur un proxy non fiable** si l'on s'appuyait sur XAUT — il est écarté.

Ce qui a été observé dans la période de test (SELL à +15 à +43 R) s'explique par la
baisse de l'or (-17,6 %). C'est de la capture de dérive, pas un avantage de signal.

---

## Limites de l'étude

- **362 jours seulement** de XAUUSD M15 réel. Insuffisant pour un walk-forward solide.
- **EQH_EQL non testé** : seuil trop strict, aucun signal.
- **Frais hypothétiques** : aucun barème Weltrade.
- **Lots non calculés** : spécifications broker manquantes.
- Les résultats de validation et de test sont présentés pour la transparence, mais
  la sélection s'étant arrêtée en développement, ils ne constituent pas des preuves.

## Fichiers créés

`research/gold-v3/spec.json` (spécification scellée), `concepts.mjs`, `run.mjs`,
`data/gcf-h1.json.gz`, `report/study.json`, ce rapport.

Aucun fichier de production modifié.
