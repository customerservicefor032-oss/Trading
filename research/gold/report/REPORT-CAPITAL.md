# Audit correctif — capital 1 000 USD

**Moteur inchangé · aucune alerte · aucun ordre · aucun déploiement.**

---

## 1. Ce que le code contient réellement

| Élément | Valeur dans le code | Fichier |
|---|---|---|
| Capital par défaut | **50 USD** | `app.js:46` |
| Risque par défaut | **0,5 %** | `app.js:47` |
| Contrat XAUUSD | **100 oz** (`CONTRACT_SIZE_OZ`) | `engine.js:652` |
| Volume minimum | 0,01 lot | `engine.js:654` |
| Pas de volume | 0,01 lot | `engine.js:654` |
| Vérification de marge | **absente** | — |

Le capital de 1 000 USD que tu as saisi vit dans le stockage local de ton
appareil, pas dans le code. Je ne peux pas le lire d'ici : cet audit calcule
les trois hypothèses.

**Aucune notion de marge ni de levier n'existe dans l'application.** Elle
dimensionne un volume mais ne vérifie jamais que la marge est disponible.

---

## 2. Le piège du 0,5 %

| Réglage | Budget de risque | M5 exécutables | M15 exécutables |
|---|---|---|---|
| 50 USD · 0,5 % (défaut) | 0,25 USD | **0 / 1 083** | **0 / 375** |
| **1 000 USD · 0,5 %** | **5,00 USD** | **0 / 1 083** | **0 / 375** |
| **1 000 USD · 1,0 %** | **10,00 USD** | **732 / 1 083 (67,6 %)** | **13 / 375 (3,5 %)** |
| 2 000 USD · 1,0 % | 20,00 USD | 1 039 (95,9 %) | 268 (71,5 %) |
| 3 000 USD · 1,0 % | 30,00 USD | 1 059 (97,8 %) | 351 (93,6 %) |

**Si tu n'as changé que le capital à 1 000 USD en laissant le risque à 0,5 %,
l'application refuse encore 100 % des signaux.** Le volume minimum de 0,01 lot
exige environ 8,60 USD de risque ; le budget n'est que de 5,00 USD.

Il faut **1 000 USD et 1 %** pour que quelque chose passe.

---

## 3. Mécanique du dimensionnement

Distance au stop observée sur les signaux historiques :

| Mode | 10e centile | Médiane | 90e | Max |
|---|---|---|---|---|
| M5 | 5,64 USD | **8,26 USD** | 13,75 | 58,09 |
| M15 | 11,19 USD | **16,50 USD** | 24,92 | 101,72 |

Le moteur majore la distance de `spread/2 + slippage` avant de dimensionner
(`sizingRisk`), soit **+0,35 USD**. Puis :

```
budget        = capital × risque%
risque par lot = sizingRisk × 100 oz
volume brut    = budget / risque par lot
volume retenu  = arrondi au pas de 0,01 vers le bas
refusé si volume brut < 0,01
```

**Capital minimum pour rendre X % des signaux exécutables (risque 1 %) :**

| Mode | 10 % des signaux | 50 % | 90 % | Max |
|---|---|---|---|---|
| M5 | 599 USD | **861 USD** | 1 410 USD | 5 845 USD |
| M15 | 1 154 USD | **1 686 USD** | 2 528 USD | 10 207 USD |

À 1 000 USD tu es juste au-dessus du seuil pour M5, et **très en dessous**
pour M15.

> Écart mineur : l'application affiche un « capital minimum requis » calculé
> sur `riskPerUnit` sans le spread ni le slippage (`app.js:708`). Elle annonce
> 826 USD là où le seuil réel est 861 USD, soit **4 % sous-estimé**.

---

## 4. Conséquence de l'arrondi

Avec 1 000 USD à 1 %, le volume brut médian vaut 0,0116 lot. Il est arrondi à
**0,01 lot**, le minimum. Résultat :

| Capital · risque | Lot moyen | Risque réel moyen | % réel du capital |
|---|---|---|---|
| 1 000 · 1 % | 0,010 | 7,17 USD | 0,72 % |
| 2 000 · 1 % | 0,019 | 15,04 USD | 0,75 % |
| 3 000 · 1 % | 0,031 | 24,21 USD | 0,81 % |

Le plafond de 1 % est respecté (maximum réel 9,65 USD à 1 000 USD), mais le
risque effectif est **inférieur** à la cible et varie de 0,56 % à 0,97 % selon
le stop. Le dimensionnement est grossier à ce niveau de capital.

---

## 5. Résultats — 1 000 USD à 1 %

Trades réellement exécutables, une position à la fois, coûts S2
(spread 0,60 + slippage 0,20 × 2).

### Mode M5

| Sortie | Trades | Réussite | PF | Net R | Net USD | t | DD | Série |
|---|---|---|---|---|---|---|---|---|
| 1 R | 322 | 50,6 % | 0,77 | -42,6 R | **-278 USD** | -2,36 | 47,8 | 6 |
| 1,5 R | 283 | 41,0 % | 0,82 | -33,8 R | **-219 USD** | -1,63 | 48,3 | 7 |
| 2 R | 250 | 32,8 % | 0,79 | -40,2 R | **-299 USD** | -1,80 | 59,2 | 13 |

**Brut, sans frais (S0) :**

| Sortie | Net R | Net USD | t |
|---|---|---|---|
| 1 R | +4,0 R | +44 USD | 0,22 |
| 1,5 R | +7,0 R | +64 USD | 0,34 |
| 2 R | -4,0 R | -49 USD | -0,18 |

Le mode M5 est à l'équilibre brut et **perd de l'argent dès que les frais
dépassent 0,30 USD**.

### Mode M15

À 1 000 USD, seuls **13 signaux sur 375** sont exécutables, donnant 6 à 7 trades.
C'est statistiquement vide : t entre -0,52 et 0,35, drawdown de 3 R.
**Aucune conclusion possible.** Il faut 2 000 à 3 000 USD pour tester M15.

### Effet pervers du capital insuffisant

Expectation par trade du mode M5, sortie 2 R, coûts S2 :

| Univers | Trades | Par trade |
|---|---|---|
| Tous les signaux (référence) | 350 | -0,070 R |
| Exécutables à 3 000 USD | 341 | -0,071 R |
| Exécutables à 2 000 USD | 334 | -0,077 R |
| **Exécutables à 1 000 USD** | 250 | **-0,161 R** |

**Avec 1 000 USD, tu ne peux prendre que les trades à stop serré — et ce sont
les pires de la série**, 2,3 fois plus mauvais que la moyenne.

---

## 6. Comparaison avec l'ancien calcul à 50 USD

| | 50 USD · 0,5 % | 1 000 USD · 1 % |
|---|---|---|
| Signaux exécutables (M5 + M15) | **0 / 1 458 (0 %)** | **745 / 1 458 (51,1 %)** |
| Mode réellement testable | aucun | M5 seulement |
| Résultat M5, 2 R, S2 | non mesurable | **-40,2 R / -299 USD** |
| Risque par trade | 0,25 USD visés | 7,17 USD réels |

Le changement de capital transforme une stratégie **inapplicable** en une
stratégie **mesurable**. Et la mesure est négative.

---

## 7. Marge — non vérifiée par l'application

Or à 3 651 USD · 1 lot = 100 oz = 365 118 USD notionnels · 0,01 lot = 3 651 USD.

| Levier | Marge pour 0,01 lot | % d'un capital de 1 000 USD |
|---|---|---|
| 1:30 | 121,71 USD | 12,2 % |
| 1:100 | 36,51 USD | 3,7 % |
| 1:500 | 7,30 USD | 0,7 % |

Une position à la fois reste finançable dans les trois cas. Mais l'application
ne le vérifie pas : si ton levier est de 1:20, la marge passe à 182,56 USD, et
rien dans le code ne t'avertirait d'un rejet du broker.

---

## 8. Deriv ≠ Weltrade — hypothèse à vérifier

Le code suppose **100 oz par lot**. Je n'ai aucune spécification Weltrade.
Si le contrat réel diffère, tous les volumes changent :

| Contrat réel | Risque par lot (stop 8,11 USD) | Volume pour 10 USD de budget |
|---|---|---|
| 1 oz | 8,5 USD | 1,18 lot |
| 10 oz | 84,6 USD | 0,118 lot |
| **100 oz (supposé)** | **846 USD** | **0,012 lot** |

**À vérifier chez Weltrade avant toute exécution** : taille du contrat,
volume minimum, pas de volume, levier, marge requise, commission.

---

## 9. Honnêteté statistique

**Rien ici ne valide la stratégie.**

- M5 à 1 000 USD : négatif après frais, t = -1,80 à -2,36.
- M15 à 1 000 USD : 6 trades, aucune valeur statistique.
- M15 à 2 000-3 000 USD : +16,5 R à +23,5 R, PF 1,29 à 1,33, mais **t = 1,17 à 1,46**,
  sous le seuil de 1,96 et très en dessous du seuil corrigé de 2,394 pour
  12 tests implicites.
- Le test de permutation de l'audit précédent a montré que **le moment du signal
  ne porte pas d'information** (p = 0,55 sur XAUUSD, p = 0,86 hors échantillon).

Rendre une stratégie exécutable ne la rend pas rentable.

---

## 10. Empreintes

11/11 fichiers GOLD, robot et workflow inchangés — vérifié avant et après.

Fichiers créés : `research/gold/capital-audit.mjs`,
`research/gold/report/capital-audit.json`, ce rapport.
Aucun fichier modifié.
