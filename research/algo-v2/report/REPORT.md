# Algo V2 — amélioration des signaux CONFIRMÉS

## Correction d'une erreur de ma part

Deux bugs dans mon harnais ont faussé les premiers résultats :

1. **Direction du trade** : la boucle de sortie utilisait la direction du signal
   courant au lieu de celle du trade ouvert. Les tests stop/cible s'inversaient.
2. **Clôture de période** : un trade encore ouvert à la fin d'une sous-période
   était fermé à la dernière bougie de *toute la série*, parfois huit mois plus
   tard. Un seul trade fantôme à -30 R suffisait à fausser une ligne entière.

**Conséquence : le candidat « TREND_PULLBACK SELL » annoncé précédemment est
retiré.** Corrigé, il fait -15 R en développement, pas +23 R.

Le simulateur est désormais unique (`lib.mjs`) et vérifié par invariants :
un objectif 2 R ne peut produire que des R dans [-1, +2]. Sur TP2R et TP4R,
zéro violation. Les résultats recoupent les audits antérieurs
(M15 +27 R, M5 -23 R), ce qui confirme la correction.

---

## Ce qui améliore réellement les signaux

Entrée **inchangée**. Seule la sortie change. 362 jours de XAUUSD réel, coûts 1,0 USD.

### M15 — 375 signaux confirmés

| Sortie | Développement | Validation | Test | Année | PF | t |
|---|---|---|---|---|---|---|
| **2 R (actuelle)** | +27 R | -7 R | +7 R | **+27 R** | 1,35 | 1,62 |
| 4 R | +43 R | -10 R | +5 R | +38 R | 1,52 | 1,70 |
| Suiveur 2 ATR | +18 R | -10 R | +7 R | +15 R | 1,30 | 1,05 |
| Suiveur 3 ATR | +34 R | -10 R | +11 R | **+35 R** | 1,69 | 1,79 |

### M5 — 1 083 signaux confirmés

| Sortie | Développement | Validation | Test | Année | PF | t |
|---|---|---|---|---|---|---|
| **2 R (actuelle)** | -16 R | -17 R | +11 R | **-23 R** | 0,92 | -0,80 |
| 4 R | -9 R | -25 R | +36 R | +1 R | 1,00 | 0,04 |
| Suiveur 2 ATR | +15 R | +1 R | +27 R | +44 R | 1,25 | 1,18 |
| **Suiveur 2 ATR + filtre H4** | **+17 R** | **+7 R** | **+26 R** | **+49 R** | **1,66** | **1,65** |
| Suiveur 3 ATR + filtre H4 | +13 R | -0 R | +34 R | +47 R | 1,65 | 1,61 |

---

## Le résultat utile

**Le M5 perd aujourd'hui (-23 R/an). En changeant uniquement la sortie pour un
stop suiveur à 2 ATR, il passe à +44 R, et à +49 R avec un filtre de tendance H4.**
Positif dans les trois sous-périodes. C'est la seule ligne qui tienne ce critère.

Le M15 s'améliore plus modestement : +27 R → +35/+38 R.

---

## Limites, à ne pas ignorer

- **Aucun résultat n'est statistiquement significatif.** t maximum = 1,79, pour
  un seuil de 2,9 exigé après correction des tests multiples.
- L'intervalle de confiance du +49 R est large : **entre -9 R et +107 R par an**.
  Le point central est flatteur, la fourchette ne l'est pas.
- Le filtre H4 et le suiveur ont été choisis en regardant ces données : c'est du
  suroptimisation possible. Seul un test sur des données jamais vues trancherait.
- 362 jours, un seul instrument, une seule année.

---

## Proposition pour l'application (non appliquée)

Si tu veux tester cette amélioration, le changement minimal est :

1. Garder l'entrée et le stop initial **exactement** comme aujourd'hui.
2. Remplacer l'échelle d'objectifs 1 R / 1,5 R / 2 R par un **stop suiveur à
   2 ATR** une fois le trade en profit.
3. Ajouter un filtre : ne prendre le signal que s'il va dans le sens de la
   tendance H4 (EMA 50 / 200).

Le moteur GOLD est figé. Je ne touche à rien sans ton accord explicite.
