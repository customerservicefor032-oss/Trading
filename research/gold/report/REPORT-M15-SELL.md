# Audit ciblé — GOLD M15, SELL uniquement, objectif 2 R

**Verdict : HYPOTHÈSE REJETÉE.**

Le signal SELL du mode M15 a effectivement gagné de l'argent sur XAUUSD 2026
(+35,6 R après frais, t = 2,51). Mais ce gain **n'est pas attribuable au signal** :
décaler chaque entrée de quelques heures donne un résultat meilleur (p = 0,55).
Et sur 5,9 ans de données antérieures jamais examinées, la même logique perd
de l'argent chaque année (p = 0,86).

Moteur inchangé. Aucune alerte, aucun ordre, aucun déploiement.

---

## 1. Données

### Série principale — XAUUSD (Deriv), l'instrument réel

| | |
|---|---|
| Bougies M5 | 69 171 |
| Période | 2025-12-22 → 2026-12-18 (362 jours) |
| Empreinte | `a75b6fc8d395f38e…` |
| Rôle | échantillon — c'est ici que l'hypothèse SELL a été formée |

### Série longue — XAUT (Bitfinex), contrôle hors échantillon

| | |
|---|---|
| Bougies M15 | 143 987 |
| Période | 2020-01-24 → 2026-12-20 (6,9 ans) |
| Fenêtre testée | 2020-01-24 → 2025-12-21 (5,9 ans), **antérieure à la découverte** |
| Empreinte | `dded148cb254f3e1…` |
| Écart vs XAUUSD | médian -0,28 %, absolu moyen 0,28 % |

**Pourquoi XAUT et pas du XAUUSD.** Aucune source gratuite ne fournit 3 à 5 ans de
XAUUSD M15 depuis cet environnement. Vérifié et écarté :

| Source | Résultat |
|---|---|
| Deriv | plafond ~362 jours, au-delà renvoie silencieusement le jour courant |
| Dukascopy | injoignable (timeout / 403) |
| HistData | jeton rempli par JavaScript, POST refusé |
| FXCM candledata | 404 sur XAUUSD (majors FX uniquement) |
| Stooq | défi JavaScript |
| Yahoo | 15 min limité à 60 jours, 1 h à 730 jours |
| Binance / Bybit | bloqués géographiquement |

XAUT est un jeton adossé à l'or. Ce n'est **pas** le XAUUSD au comptant.

**Limites mesurées de XAUT** : 60 % de densité M15, 42 % de H1 complètes, 32 % de H4.
Chaque barre H4 retenue est une vraie fenêtre de 4 h, mais elles sont moins nombreuses :
les EMA 50/200 portent sur davantage de temps calendaire que sur XAUUSD.
Cotation 24 h/24, week-end inclus. Mèches plus courtes que XAUUSD (ratio 1,00 vs 2,03),
donc pas de distorsion par les mèches.

Ces limites affaiblissent XAUT comme preuve. Elles ne l'annulent pas : le test de
permutation est conduit **sur la même série**, ce qui neutralise le biais de données.

---

## 2. Résultats

### XAUUSD — échantillon (88 trades SELL)

| Scénario | Trades | Réussite | PF | Net | t | DD | Série |
|---|---|---|---|---|---|---|---|
| S0 brut | 88 | 48,9 % | 1,91 | **+41,0 R** | 2,90 | 10,0 | 10 |
| S1 spread 0,30 | 88 | 48,9 % | 1,86 | +39,4 R | 2,78 | 10,2 | 10 |
| S2 spread 0,60 + slippage 0,40 | 88 | 48,9 % | 1,74 | **+35,6 R** | 2,51 | 10,7 | 10 |
| S3 spread 1,20 + slippage 0,80 | 88 | 48,9 % | 1,60 | +30,2 R | 2,13 | 11,5 | 10 |

275 signaux SELL confirmés, 0 violation look-ahead.
Exécutables avec 50 USD : **0 sur 275**.

### XAUT — hors échantillon (111 trades SELL, 5,9 ans)

| Scénario | Trades | Réussite | PF | Net | t | DD | Série |
|---|---|---|---|---|---|---|---|
| S0 brut | 111 | 27,9 % | 0,63 | **-28,8 R** | -2,27 | 28,8 | 11 |
| S1 spread 0,30 | 111 | 27,0 % | 0,59 | -33,3 R | -2,62 | 33,3 | 11 |
| S2 spread 0,60 + slippage 0,40 | 111 | 26,1 % | 0,51 | **-43,9 R** | -3,46 | 43,9 | 11 |
| S3 spread 1,20 + slippage 0,80 | 111 | 26,1 % | 0,41 | -58,9 R | -4,65 | 58,9 | 11 |

**Par année (S2) — aucune année positive :**

| Année | Trades | Réussite | PF | Net | t |
|---|---|---|---|---|---|
| 2020 | 19 | 21,1 % | 0,36 | -10,8 R | -2,14 |
| 2021 | 31 | 32,3 % | 0,66 | -7,9 R | -1,09 |
| 2022 | 24 | 37,5 % | 0,76 | -3,8 R | -0,62 |
| 2023 | 5 | 0,0 % | 0,00 | -4,4 R | -4,18 |
| 2024 | 7 | 28,6 % | 0,66 | -1,9 R | -0,50 |
| 2025 | 25 | 16,0 % | 0,33 | -15,0 R | -2,70 |

---

## 3. Placebo

| | Trades | Réussite | Moyenne | Welch |
|---|---|---|---|---|
| XAUUSD réel | 88 | 48,9 % | +0,4659 R | — |
| XAUUSD entrées aléatoires | 352 | 36,9 % | +0,1080 R | 2,01 |
| **XAUUSD signaux décalés ±2 h** | 274 | **57,7 %** | **+0,7299 R** | **-1,43** |
| XAUT réel | 111 | 27,9 % | -0,2596 R | — |
| XAUT entrées aléatoires | 444 | 33,1 % | -0,0471 R | -1,62 |
| **XAUT signaux décalés ±6 h** | 301 | **51,8 %** | **+0,4839 R** | **-5,26** |

Les deux placebos « décalés » **battent le signal réel**.

---

## 4. Test de permutation — le moment du signal porte-t-il une information ?

On conserve chaque trade, son risque et sa structure de sortie ; on décale
seulement son horodatage. 1 000 tirages, décalage uniforme dans ±24 barres.

| Série | Réel | Permutation (moyenne) | Intervalle 5-95 % | **p** |
|---|---|---|---|---|
| XAUUSD | +0,4659 R | +0,7167 R | +0,1724 … +1,5517 | **0,546** |
| XAUT | -0,2596 R | +0,3709 R | -0,2968 … +1,2229 | **0,861** |

Sur XAUUSD, 55 % des décalages aléatoires font aussi bien ou mieux.
Sur XAUT, 86 % font mieux.

Le signal ne choisit pas un bon moment. Il choisit une bonne *région* (session
New York, périodes baissières), et la structure de sortie — stop 1,5 × ATR,
objectif 2 R — fait le reste.

---

## 5. Biais de sélection et comparaisons multiples

**Le choix « SELL uniquement » est post-hoc.** Il vient de l'observation, sur
XAUUSD 2026, que les BUY perdaient et les SELL gagnaient. Ce choix consomme
donc une liberté de sélection.

**Tests implicites : 12** (2 modes × 3 objectifs × 2 sens).
Seuil de Bonferroni à 5 % : **t ≥ 2,394**.

Le t = 2,51 de XAUUSD en S2 le franchit — mais c'est un t *dans l'échantillon
qui a servi à choisir la direction*. Il ne vaut donc pas comme preuve.

**Ce qui compte :** le t hors échantillon vaut **-3,46**. Négatif et significatif
dans le mauvais sens.

---

## 6. Frais

Hypothèses, pas des mesures : je n'ai aucun barème Weltrade.

| Scénario | Hypothèse |
|---|---|
| S0 | aucun frais |
| S1 | spread 0,30 USD |
| S2 | spread 0,60 + slippage 0,20 × 2 |
| S3 | spread 1,20 + slippage 0,40 × 2 |

Commission non incluse. À 0,01 lot elle resterait sous 0,015 R par trade.
**Quand tu auras le barème réel, S2 et S3 encadrent la réponse** : la conclusion
ne change pas entre les deux.

---

## 7. Contrôles

- Séries validées : ordre, doublons, OHLC, bougies closes. Aucun défaut.
- 0 violation de look-ahead (22792 + 113192 évaluations).
- 2 bugs trouvés **dans mon harnais** et corrigés : indice M15 utilisé comme
  indice M5 (les premiers chiffres XAUUSD étaient faux : -88 R au lieu de +41 R).
  Le moteur n'a jamais été modifié.
- Les chiffres XAUUSD de cet audit reproduisent exactement ceux de l'audit
  précédent (88 trades, 48,9 %, +35,6 R en S2) — contrôle de cohérence croisé.

---

## 8. Conclusion

Sur l'année 2026, la stratégie SELL M15 a gagné 35,6 R après frais. C'est un fait.
Mais elle a gagné **pour de mauvaises raisons** :

1. Décaler les entrées de 2 à 8 heures rapporte davantage.
2. Sur 5,9 ans de données antérieures, elle perd chaque année.
3. Son t hors échantillon est -3,46.

La performance vient de la structure de sortie et du régime de marché de 2026,
pas de la capacité du signal à anticiper la direction.

**Ne pas activer cette stratégie.** Ne pas la « corriger » en changeant les
paramètres : le problème n'est pas le réglage, c'est que le signal ne porte pas
d'information directionnelle exploitable.
