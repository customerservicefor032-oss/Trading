# Variantes de filtres — sessions et garde SMC

**Moteur inchangé.** Seuls les réglages passés à `analyze()` changent.
Script : `research/gold/variant.mjs` (copie paramétrable de `audit.mjs`).
Données : 362 jours XAUUSD M5, 22 832 évaluations M15. Sortie 2 R.

---

## 1. Comparaison des quatre configurations

| Session | Garde SMC | Confirmations | Trades | Réussite | PF | Brut | **Net (S2)** | t |
|---|---|---|---|---|---|---|---|---|
| NY seulement | oui (actuel) | 375 | 123 | 43,9 % | 1,57 | +39,0 R | +31,3 R | 2,35 |
| NY seulement | non | 416 | 131 | 43,5 % | 1,54 | +40,0 R | — | 2,34 |
| **Toutes** | oui | **1 050** | **299** | 42,8 % | 1,50 | **+85,0 R** | **+64,2 R** | **3,31** |
| Toutes | non | 1 201 | 325 | 41,5 % | 1,42 | +80,0 R | — | 3,00 |

**Deux constats :**

1. **Le filtre New York coûte la moitié du résultat.** 1 050 confirmations
   deviennent 375, 299 trades deviennent 123, +85 R deviennent +39 R.
2. **La garde SMC ne sert à rien.** Elle retire 41 à 151 signaux sans améliorer
   l'espérance : +39 → +40 R (NY), +85 → +80 R (toutes sessions).

---

## 2. Ventilation par session (toutes sessions, 299 trades, net)

| Session | Trades | Réussite | PF | **Net** | Espérance | t |
|---|---|---|---|---|---|---|
| **Asie** | 114 | 44,7 % | **1,45** | **+30,6 R** | +0,268 R | +1,91 |
| **Londres** | 68 | 35,3 % | 0,98 | **−1,2 R** | −0,017 R | −0,10 |
| **New York** | 117 | 45,3 % | **1,51** | **+34,7 R** | +0,297 R | +2,14 |

**L'Asie est rentable.** Elle rapporte presque autant que New York.
Londres est à l'équilibre et ne contribue rien.

---

## 3. Ventilation par jour (indicative, échantillons faibles)

| Jour | Trades | PF | Net | t |
|---|---|---|---|---|
| jeudi | 51 | 1,90 | +23,9 R | +2,20 |
| mercredi | 75 | 1,49 | +21,4 R | +1,65 |
| vendredi | 68 | 1,43 | +17,4 R | +1,40 |
| mardi | 65 | 1,05 | +2,2 R | +0,18 |
| lundi | 40 | 0,98 | −0,7 R | −0,07 |

À ne pas utiliser comme filtre : trop peu de trades par jour, risque de
surapprentissage élevé.

---

## 4. Réglages correspondants dans l'indicateur MT5

| Entrée | Valeur | Effet |
|---|---|---|
| `InpMode` | `GS_M15` | mode M15, stop 1,5 ATR |
| `InpNyOnly` | `false` | autorise toutes les sessions |
| `InpSmcGuard` | `false` | désactive la garde SMC |
| Objectif | TP3 = 2 R | la sortie mesurée |

---

## 5. Limites — à ne pas ignorer

- **Un seul instrument, 362 jours, une seule année.** Aucune validation hors échantillon.
- Le t = 3,31 porte sur le brut ; le net est plus faible (~2,5 estimé).
- Les comparaisons multiples gonflent le risque de faux positif.
- Le choix « toutes sessions » a été fait **après** avoir vu ces données.
- Les coûts S2 sont une hypothèse, pas le spread réel de ton broker.

**Conclusion : l'Asie mérite d'être tradée, Londres non, la garde SMC est inutile.
Mais rien de tout cela n'est encore prouvé hors échantillon.**
