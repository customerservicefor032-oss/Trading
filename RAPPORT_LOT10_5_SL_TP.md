# LOT 10.5 — OPTIMISATION EXPÉRIMENTALE DU STOP LOSS ET DU TAKE PROFIT

**Aucune règle n'a été activée. Aucun code de l'application n'a changé.**
L'APK reste la **v2.2.0** : les règles actuelles (stop 1,2 × ATR en M5, 1,5 × ATR en M15,
TP 1R / 1,5R / 2R) sont conservées, faute d'amélioration robuste hors échantillon.

---

## 1. Protocole

| Élément | Valeur |
|---|---|
| Données | **34 647 bougies M5** et **10 658 M15** réelles Deriv (`frxXAUUSD`), **178,5 jours** |
| Découpage | chronologique **60 % développement / 20 % validation / 20 % test final** |
| Signaux d'entrée | **identiques pour toutes les variantes** (portage fidèle de `SignalEngine.kt`) |
| Coûts | spread 0,20 + slippage 0,05 USD/oz, commission 0 (Deriv XAUUSD) |
| Règle intrabougie | stop et cible touchés dans la même bougie → **le stop est retenu** |
| Déplacement de stop | effectif à la clôture de la bougie (une mèche ne sauve pas) |
| Test final | parcouru **une seule fois**, après figement des variantes |

**Limite à connaître** : l'API publique Deriv ne remonte que ~178 jours de M5 par pagination,
pas un an. Les chiffres portent donc sur **6 mois**, pas 12. C'est dit ici plutôt que masqué.

---

## 2. Résultat décisif : à 50 USD / 1 %, aucune variante n'est finançable

Distance de stop moyenne mesurée sur les 128 signaux de développement (M5) :

| Stop | distance moyenne | refusés à 0,50 USD | refusés à 5,00 USD |
|---|---|---|---|
| **ATR 1,2×** (actuel) | 5,96 USD/oz | **100 %** | 70 % |
| Swing (plus bas/haut 20 bougies) | 20,08 USD/oz | **100 %** | 100 % |
| ATR + structure | 20,08 USD/oz | **100 %** | 100 % |
| ATR adaptatif (0,9–1,6×) | 7,31 USD/oz | **100 %** | 83 % |

Au lot minimum 0,01 (100 onces), un stop de 5,96 USD coûte **6,21 USD** de risque. Le budget
de 1 % à 50 USD est de **0,50 USD**. Aucun stop techniquement valable ne descend à 0,25 USD/oz
(≈ 0,2 × ATR), et le réduire artificiellement est explicitement interdit.

**Conséquence directe** : à 50 USD, le problème n'est pas la méthode de stop, c'est
l'arithmétique capital × contrat. Changer de stop ne crée pas une seule entrée autorisable.

---

## 3. Comparaison des sorties (budget de référence 5,00 USD — capital 500)

Ce budget de référence **n'est pas votre configuration** : il sert uniquement à comparer les
sorties entre elles, à signaux identiques.

### M5 — développement (128 signaux, 38 exécutables)

| Variante | n | WR % | PF | E[R] | DD (R) | net R |
|---|---|---|---|---|---|---|
| ATR / TP 1,0R (**référence**) | 38 | 36,8 | 0,52 | **−0,323** | 13,0 | −12,3 |
| ATR / TP 1,5R | 38 | 28,9 | 0,56 | −0,331 | 15,1 | −12,6 |
| ATR / TP 2,0R | 38 | 23,7 | 0,57 | −0,345 | 16,8 | −13,1 |
| ATR / partiel 50 % à 1R | 38 | 36,8 | 0,51 | −0,326 | 13,2 | −12,4 |
| ATR / break-even à 0,5R | 38 | 21,1 | 0,52 | −0,283 | 10,7 | −10,7 |
| **ATR / trailing 1 ATR** | 38 | 42,1 | 0,96 | **−0,017** | 3,8 | −0,7 |
| ATR / sortie temporelle 12 bougies | 38 | 23,7 | 0,60 | −0,310 | 15,5 | −11,8 |
| Swing / toutes | 0 | — | — | — | — | — (100 % refusés) |
| ATR+structure / toutes | 0 | — | — | — | — | — (100 % refusés) |
| ADAPT / trailing 1 ATR | 22 | 50,0 | 1,13 | +0,053 | 6,2 | +1,2 |

### M5 — validation puis test final

| Variante | VALID (n) | E[R] | PF | TEST (n) | E[R] | PF |
|---|---|---|---|---|---|---|
| ATR / TP 1,0R (référence) | 35 | +0,132 | 1,31 | 11 | +0,030 | 1,06 |
| ATR / trailing 1 ATR | 35 | **+0,376** | 2,14 | 11 | **+0,485** | 3,06 |
| ADAPT / trailing 1 ATR | 15 | +0,210 | 1,69 | 9 | +0,785 | 5,55 |

### M15

**0 trade exécutable** dans toutes les variantes, y compris au budget de référence de 5,00 USD :
le stop 1,5 × ATR(M15) vaut ~20 USD/oz, soit 20,25 USD de risque au lot minimum. Le mode M15
n'est mesurable qu'avec un capital de plusieurs milliers d'USD.

---

## 4. Conclusion, sans arrondi favorable

1. **Aucune variante ne peut être activée.** L'espérance de la référence est **négative en
   développement** (−0,323 R) et faiblement positive en validation/test (+0,13 / +0,03) :
   l'écart est instable, les échantillons minuscules (n = 11 sur le test final), les
   intervalles de confiance très larges (WR 28–79 %). Ce n'est pas une preuve.
2. Le **trailing stop 1 ATR** est la seule piste qui résiste aux trois segments, mais avec
   n = 9 à 38 trades. On ne dimensionne pas une règle sur 9 trades.
3. **Les stops structurels sont plus larges, jamais plus étroits** : ils réduisent le nombre
   de trades autorisés, ils ne l'augmentent pas. L'objectif « plus d'entrées autorisables »
   ne peut pas venir de là.
4. Le seul levier réel est le **capital** : à 100 USD le budget double, à 500 USD il décuple.
   Je ne touche ni à votre 1 %, ni au lot minimum, ni à la distance de stop.

**Décision : règles actuelles conservées.** La piste « trailing 1 ATR » est documentée comme
candidate pour un prochain lot, avec une exigence : au moins 300 trades hors échantillon avant
toute activation.

---

## 5. Fichiers

- `tools/backtest/lot105_study.py` — protocole complet (variantes, coûts, découpage, RiskGate).
- `tools/backtest/lot105_results.txt` — sortie intégrale (4 variantes de stop × 7 de sortie ×
  3 segments × 2 modes).
- `tools/backtest/data/candles_m5.json`, `candles_m15.json` — données réelles téléchargées.
- **Aucun fichier de l'application modifié.**

## 6. Ce qui manque pour conclure vraiment

- **12 mois** de données (l'API n'en donne que 6) ;
- **300+ trades hors échantillon** par variante ;
- commissions réelles du compte (0 sur Deriv XAUUSD, à confirmer sur le vôtre) ;
- ticks réels pour le slippage (0,05 USD/oz est une hypothèse).

Aucune rentabilité n'est annoncée. L'APK livré est inchangé : **v2.2.0 (code 19)**.
