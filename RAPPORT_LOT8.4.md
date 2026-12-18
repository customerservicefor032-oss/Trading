# LOT 8.4 — SESSIONS ET STRUCTURES DE MARCHÉ

Base : **v1.8.3** (`versionCode 12`) — application **inchangée**, aucune règle modifiée.
Date : 26/11/2026 · Données : 69 470 bougies M5 + 23 163 bougies M15 XAUUSD Deriv, 365 jours.
Coûts : spread 0,92 USD + slippage 0,10 USD · sortie TP fixe 1R · risque 0,25 USD.

---

## 1. Conclusion

**Aucun filtre de session ni de structure ne survit hors échantillon.** Les six combinaisons
testées sont statistiquement indistinguables de la référence sur validation et sur test.

Le résultat le plus instructif est celui de la combinaison 5 (BOS + retest) :

| Segment | Espérance | N |
|---|---|---|
| Développement | **+0,194 R** | 52 |
| Validation | **−0,267 R** | 20 |
| Test | **−0,208 R** | 37 |

Un filtre qui semble excellent sur le développement (+0,19 R, PF 1,52) et s'effondre ensuite
est exactement ce qu'un découpage chronologique sert à détecter. Si j'avais choisi sur le
développement — ce que font la plupart des « stratégies de structure » vendues — j'aurais
livré un filtre perdant en le présentant comme validé.

**Recommandation : ne rien activer.** Les règles de la v1.8.3 restent la référence.

---

## 2. Méthode

### 2.1 Fuseaux horaires réels

Les sessions sont calculées en **heure de New York** via la base tz du système
(`zoneinfo`), pas en UTC fixe et pas avec l'heure du téléphone :

| Session | Plage (heure de New York) |
|---|---|
| Asie | 19:00 → 03:00 |
| Londres | 03:00 → 08:00 |
| Chevauchement Londres/NY | 08:00 → 12:00 |
| New York | 12:00 → 17:00 |
| Fermé (pause quotidienne) | 17:00 → 19:00 |

Les changements d'heure sont donc gérés automatiquement. Vérifié par test :
le 15/01 à 12:00 UTC = 07:00 NY (Londres) ; le 15/07 à 12:00 UTC = 08:00 NY
(Chevauchement). Même heure UTC, **session différente** — c'est le piège que ce lot devait
éviter.

### 2.2 Structure strictement causale

- Un pivot (Swing High/Low) n'est **connu** qu'après 2 bougies de confirmation ; il entre
  dans l'état à `index + 2`, jamais avant.
- Une cassure (BOS) n'est validée que sur une **clôture** au-delà du dernier pivot confirmé.
- Le CHOCH est une cassure contre la structure précédente.
- Retest : retour au niveau cassé (±0,10 ATR) avec clôture du bon côté, sous 12 bougies.
- Fausse cassure : retour du côté initial sous 3 bougies.
- Pullback : mèche vers EMA21 (±0,20 ATR) avec clôture du bon côté, en tendance.

**Preuve d'absence de donnée future** (test automatisé) : l'état calculé sur l'historique
complet est identique à l'état calculé sur l'historique **tronqué** à la barre j, pour
j = 500, 1 500, 2 500, 3 999 et sur séries synthétiques. Si le détecteur regardait une
bougie en avant, les deux calculs différeraient.

---

## 3. A. Sessions

### 3.1 Vue d'ensemble (année complète, 351 signaux)

| Session | N | /jour | TP1 [IC 95 %] | PF | Espérance | DD | Série | MFE/MAE |
|---|---|---|---|---|---|---|---|---|
| Asie | 133 | 0,36 | 51,1 % [43-59] | 0,73 | **−0,156 R** | 26,8 | 7 | +1,00/−0,97 |
| **Londres** | 102 | 0,28 | 59,8 % [50-69] | **1,04** | **+0,021 R** | 15,7 | 7 | +1,10/−0,74 |
| Chevauchement | 65 | 0,18 | 52,3 % [40-64] | 0,80 | −0,106 R | 14,9 | 5 | +1,01/−0,94 |
| New York | 40 | 0,11 | 55,0 % [40-69] | 0,90 | −0,055 R | 10,0 | 5 | +1,03/−0,94 |
| Fermé | 11 | 0,03 | 63,6 % [35-85] | 1,37 | +0,155 R | 2,4 | 2 | +1,14/−0,73 |

### 3.2 BUY et SELL séparés

| Session · sens | N | TP1 | PF | Espérance | DD | Série |
|---|---|---|---|---|---|---|
| Asie · BUY | 52 | 42,3 % | 0,49 | **−0,348 R** | 23,3 | 8 |
| Asie · SELL | 81 | 56,8 % | 0,93 | −0,033 R | 11,9 | 5 |
| **Londres · BUY** | 61 | 65,6 % | **1,34** | **+0,137 R** | 7,6 | 5 |
| Londres · SELL | 41 | 51,2 % | 0,74 | −0,152 R | 12,6 | 7 |
| Chevauchement · BUY | 29 | 41,4 % | 0,51 | −0,332 R | 11,8 | 9 |
| Chevauchement · SELL | 36 | 61,1 % | 1,17 | +0,075 R | 5,5 | 5 |
| New York · BUY | 23 | 43,5 % | 0,54 | −0,305 R | 10,5 | 4 |
| New York · SELL | 17 | 70,6 % | 1,80 | +0,284 R | 3,6 | 3 |
| Fermé · BUY | 5 | 80,0 % | 3,24 | +0,496 R | 1,1 | 1 |
| Fermé · SELL | 6 | 50,0 % | 0,78 | −0,130 R | 2,4 | 2 |

Lecture : les achats en Asie sont le pire groupe (52 trades, −0,348 R), les achats à Londres
le meilleur (61 trades, +0,137 R). **Mais** ce sont 10 groupes testés sur les mêmes données :
avec 10 comparaisons, deux résultats « significatifs » à 5 % apparaissent par hasard.

### 3.3 Stabilité par segment — le test qui tranche

| Session | Développement | Validation | Test |
|---|---|---|---|
| Asie | +0,013 R (n=50) | −0,424 R (n=48) | −0,032 R (n=35) |
| Londres | +0,176 R (n=54) | +0,217 R (n=20) | **−0,418 R** (n=28) |
| Chevauchement | −0,194 R (n=28) | −0,285 R (n=7) | +0,017 R (n=30) |
| New York | +0,150 R (n=22) | −0,528 R (n=15) | +0,815 R (n=3) |
| Fermé | +0,227 R (n=6) | +0,901 R (n=3) | −1,180 R (n=2) |

Londres est positif sur deux segments puis **−0,418 R sur le test**. Aucune session n'est
positive sur les trois. C'est le signe que la variation observée est du bruit d'échantillonnage,
pas un effet de session.

### 3.4 Jours de la semaine

| Jour | N | TP1 | PF | Espérance |
|---|---|---|---|---|
| Lundi | 75 | 53,3 % | 0,80 | −0,107 R |
| Mardi | 72 | 59,7 % | 1,04 | +0,021 R |
| Mercredi | 89 | 53,9 % | 0,85 | −0,078 R |
| Jeudi | 50 | 44,0 % | 0,54 | −0,306 R |
| Vendredi | 44 | 59,1 % | 1,03 | +0,013 R |

Écart maximal entre jours : 0,33 R pour n ≈ 50–89, soit **en dessous du seuil détectable**
(±0,30 à ±0,40 R). Non concluant.

---

## 4. B. Structures de marché

### 4.1 Fréquence des états (69 470 bougies)

| État | Bougies | Part |
|---|---|---|
| Structure haussière (BULL) | 35 370 | 50,9 % |
| Structure baissière (BEAR) | 34 082 | 49,1 % |
| Structure neutre (RANGE) | 18 | **0,03 %** |
| Cassure haussière en cours | 30 242 | 43,5 % |
| Cassure baissière en cours | 29 479 | 42,4 % |
| Aucune cassure active | 9 749 | 14,0 % |
| CHOCH haussier | 3 343 | 4,8 % |
| CHOCH baissier | 3 277 | 4,7 % |
| Retest validé | 25 869 | 37,2 % |
| Fausse cassure en cours | 13 279 | 19,1 % |

### 4.2 Faux signaux de cassure — la mesure clé

**6 620 cassures confirmées à la clôture ; 5 149 (77,8 %) sont invalidées sous 3 bougies.**

Autrement dit, sur XAUUSD M5, une clôture au-delà d'un sommet confirmé se retourne dans les
15 minutes près de **quatre fois sur cinq**. C'est la raison pour laquelle un filtre « BOS »
naïf ne peut pas fonctionner : il sélectionne majoritairement du bruit de mèche. Le filtre
BOS + retest (combinaison 5) tentait d'y répondre — il échoue quand même hors échantillon.

### 4.3 Résultat des signaux selon la structure au moment du signal

| Groupe | N | TP1 | PF | Espérance | MDE |
|---|---|---|---|---|---|
| Structure alignée avec le sens | 192 | 53,1 % | 0,81 | −0,103 R | ±0,20 |
| Structure opposée | 159 | 56,6 % | 0,92 | **−0,040 R** | ±0,22 |
| BOS dans le sens du signal | 297 | 54,2 % | 0,84 | −0,084 R | ±0,16 |
| CHOCH dans le sens | 43 | 51,2 % | 0,75 | −0,142 R | ±0,43 |
| Retest validé | 131 | 56,5 % | 0,93 | −0,035 R | ±0,24 |
| **Fausse cassure en cours** | 28 | 42,9 % | 0,54 | **−0,310 R** | ±0,55 |
| Pullback vers EMA21 | 13 | 53,8 % | 0,86 | −0,077 R | ±0,82 |

Deux observations, aucune activable :

1. **La structure alignée ne fait pas mieux que la structure opposée** (−0,103 contre
   −0,040). Prendre un signal « dans le sens de la structure » n'apporte rien de mesurable
   sur cet échantillon.
2. La seule tendance cohérente est **négative** : entrer pendant une fausse cassure donne
   −0,310 R sur 28 trades. C'est une règle d'**évitement**, pas une source de signaux — et
   28 trades ne permettent pas de la valider.

---

## 5. C. Les six combinaisons

### Développement (184 jours) — seul segment où un choix est permis

| Combinaison | N | /jour | TP1 | PF | Espérance | DD |
|---|---|---|---|---|---|---|
| 1. Référence v1.8.3 | 160 | 0,87 | 60,6 % | 1,13 | +0,059 R | 13,4 |
| 2. Filtre de session | 126 | 0,68 | 63,5 % | 1,25 | +0,107 R | 8,3 |
| 3. Structure alignée | 82 | 0,44 | 56,1 % | 0,95 | −0,024 R | 12,0 |
| 4. Session + structure | 70 | 0,38 | 58,6 % | 1,04 | +0,018 R | 8,4 |
| **5. BOS/CHOCH + retest** | 52 | 0,28 | 67,3 % | **1,52** | **+0,194 R** | 5,4 |
| 6. Pullback + structure | 5 | 0,03 | 60,0 % | 1,16 | +0,073 R | 2,2 |

Le filtre de session retenu sur le développement seul (espérance > 0 et au moins 20 signaux) :
**Asie, Londres, New York** — le chevauchement était négatif (−0,194 R).

### Validation (90 jours) — sans retouche

| Combinaison | N | TP1 | PF | Espérance | DD |
|---|---|---|---|---|---|
| 1. Référence v1.8.3 | 93 | 46,2 % | 0,60 | −0,250 R | 32,4 |
| 2. Filtre de session | 83 | 44,6 % | 0,56 | −0,288 R | 33,1 |
| 3. Structure alignée | 50 | 48,0 % | 0,65 | −0,215 R | 13,9 |
| 4. Session + structure | 41 | 46,3 % | 0,59 | −0,259 R | 12,9 |
| 5. BOS/CHOCH + retest | 20 | 45,0 % | 0,58 | −0,267 R | 7,8 |
| 6. Pullback + structure | 2 | — | — | +0,901 R | 0,0 |

### Test final (90 jours) — ouvert une seule fois

| Combinaison | N | TP1 | PF | Espérance | DD |
|---|---|---|---|---|---|
| 1. Référence v1.8.3 | 98 | 53,1 % | 0,78 | −0,125 R | 21,3 |
| 2. Filtre de session | 66 | 51,5 % | 0,73 | −0,157 R | 14,5 |
| 3. Structure alignée | 60 | 53,3 % | 0,79 | **−0,118 R** | 14,5 |
| 4. Session + structure | 45 | 51,1 % | 0,72 | −0,163 R | 10,0 |
| 5. BOS/CHOCH + retest | 37 | 48,6 % | 0,65 | −0,208 R | 14,8 |
| 6. Pullback + structure | 6 | 33,3 % | 0,33 | −0,528 R | 4,8 |

Aucune combinaison n'est meilleure que la référence sur les deux segments hors échantillon.
La combinaison 3 est marginalement meilleure en test (−0,118 contre −0,125) mais pire en
validation (−0,215 contre −0,250) : l'écart (0,007 R et 0,035 R) est très inférieur au bruit.

---

## 6. D. Validation statistique

### Bootstrap apparié (10 000 tirages, différence d'espérance vs référence)

| Combinaison | Validation | Test | Verdict |
|---|---|---|---|
| 2. Filtre de session | −0,038 R [−0,335 ; +0,264] | −0,035 R [−0,344 ; +0,272] | indistinguable |
| 3. Structure alignée | +0,036 R [−0,303 ; +0,378] | +0,006 R [−0,312 ; +0,332] | indistinguable |
| 4. Session + structure | −0,009 R [−0,371 ; +0,360] | −0,040 R [−0,394 ; +0,324] | indistinguable |
| 5. BOS/CHOCH + retest | −0,018 R [−0,493 ; +0,469] | −0,085 R [−0,453 ; +0,287] | indistinguable |
| 6. Pullback + structure | — (n=2) | — (n=6) | échantillon trop faible |

### Puissance statistique — la contrainte qui décide

- Écart-type d'un trade : **1,00 R** (TP 1R, SL 1R, coûts inclus).
- Effet minimal détectable à 80 % de puissance avec n = 98 : **±0,28 R**.
- La combinaison 5 (n = 20 à 37) ne peut démontrer **aucun** effet inférieur à ±0,45 à ±0,64 R.
- Un filtre qui divise l'échantillon par 3 perd la capacité de prouver un gain modéré.

**Conséquence honnête** : l'absence de preuve n'est pas la preuve de l'absence. Un effet réel
de +0,10 R par session pourrait exister et rester invisible ici. Ce que je peux affirmer,
c'est qu'**aucun de ces filtres n'apporte de gain démontrable**, et que deux d'entre eux
(session, BOS+retest) sont **numériquement pires** hors échantillon.

---

## 7. E. Contraintes respectées

| Contrainte | État |
|---|---|
| Aucune règle active de la v1.8.3 modifiée | ✅ code applicatif inchangé |
| Aucune stratégie activée automatiquement | ✅ aucune variante retenue |
| Risque max 0,25 USD | ✅ inchangé |
| TP fixe 1R | ✅ conservé |
| Aucun martingale | ✅ |
| Aucun ordre MT5 automatique | ✅ |
| Aucune promesse de rentabilité | ✅ l'espérance mesurée reste négative hors échantillon |

---

## 8. F. Tests livrés

`python3 tools/backtest/lot84_tests.py` → **13 tests, 0 échec**

| Test | Ce qu'il prouve |
|---|---|
| `test_same_new_york_hour_gives_same_session_across_dst` | 12:00 UTC = Londres en hiver, Chevauchement en été |
| `test_the_dst_switch_is_handled_by_the_timezone_database` | EST −5 h / EDT −4 h, bascule par la base tz |
| `test_every_minute_of_a_day_has_exactly_one_session` | couverture complète, aucune minute sans session ni double |
| `test_weekday_uses_new_york_calendar` | dimanche 23:30 UTC et lundi 02:00 UTC = dimanche à New York |
| `test_the_asian_session_wraps_midnight` | Asie 19:00 → 03:00 correctement traitée |
| `test_a_swing_is_only_known_after_its_confirmation_bars` | un pivot n'apparaît qu'à `index + 2` |
| `test_a_close_above_the_last_swing_is_a_bos_only_on_that_bar` | BOS sur clôture, pas avant |
| `test_the_state_is_identical_on_truncated_data` | **aucune donnée future** |
| `test_a_flat_market_has_no_structure` | marché plat → RANGE, aucun BOS |
| `test_a_failed_breakout_is_flagged` | fausse cassure détectée |
| `test_a_retest_is_flagged_when_price_comes_back_and_holds` | retest détecté |
| `test_no_lookahead_on_real_data` | troncature sur 4 points de l'historique réel |
| `test_structure_is_not_degenerate` | les trois tendances et les trois événements apparaissent |

Tests de l'application (v1.8.3, inchangés) : **245 tests, 0 échec**.

---

## 9. Limites

1. **Le détecteur de tendance de structure est collant** : une fois BULL ou BEAR, il le reste
   jusqu'à un retournement confirmé, d'où seulement 0,03 % de bougies RANGE. C'est un choix
   assumé (une structure ne se « range » pas à chaque bougie), mais il rend la catégorie
   « neutre » inutilisable comme filtre.
2. **Un seul instrument, un seul an.** 351 signaux, dont 98 en test : c'est peu. Toute
   conclusion sur un sous-groupe (session × sens, jour) porte sur 20 à 80 trades.
3. **Dix groupes testés** dans la partie A : le risque de faux positif par comparaisons
   multiples est réel ; aucun résultat n'a été retenu, ce qui neutralise ce risque.
4. **Spread constant à 0,92 USD** dans le backtest, alors que le flux mesuré varie de 0,74 à
   1,24 USD. Un spread plus large en Asie (fréquent) dégraderait encore cette session.
5. **Le test final a été ouvert une fois**, après le choix du filtre de session sur le
   développement. Aucun paramètre n'a été retouché après.
6. Aucun test sur téléphone réel ; l'application n'a pas été modifiée dans ce lot.

---

## 10. Recommandations

1. **Ne rien activer.** Les règles de la v1.8.3 restent la version livrée. Aucun filtre de
   session ou de structure n'a démontré de gain.
2. **Ne pas construire de stratégie « BOS + retest »** : elle est la plus séduisante sur le
   développement (+0,194 R, PF 1,52) et la plus décevante ensuite (−0,267 R puis −0,208 R).
   C'est un exemple mesuré de surapprentissage, à garder comme garde-fou méthodologique.
3. **Le vrai levier n'est pas là.** Sur 351 signaux, l'espérance nette est de −0,10 à −0,12 R.
   Le TP fixe 1R à 53 % de réussite ne couvre pas 0,10 R de coûts. Les pistes qui restent à
   mesurer, dans cet ordre :
   a. **sorties** — le lot 8.2 a testé le trailing sur une seule définition ; un TP partiel
      TP1/TP2 avec passage à break-even reste ouvert ;
   b. **coût** — négocier un spread plus serré a plus d'effet qu'un filtre supplémentaire,
      puisque 0,10 R de coût suffit à rendre 53 % de réussite perdant ;
   c. **abstention** — ne pas trader la fausse cassure (−0,310 R sur 28 trades) est la seule
      règle d'évitement cohérente, mais l'échantillon est trop faible pour l'activer.
4. **Augmenter l'échantillon avant de retester** : 3 ans de M5 donneraient environ
   1 000 signaux et un seuil détectable de ±0,09 R, au lieu de ±0,28 R. Sans cela, tout
   nouveau filtre restera indémontrable.

---

## 11. Livrables

| Livrable | Emplacement |
|---|---|
| Ce rapport | `RAPPORT_LOT8.4.md` |
| Sessions + structure causale | `tools/backtest/lot84_structure.py` |
| Étude et combinaisons | `tools/backtest/lot84_study.py` |
| Tests (13) | `tools/backtest/lot84_tests.py` |
| Source complète | `GoldSniperPro_Android_Source_v1.8.3_lot84.zip` |
| APK | inchangé : `GoldSniperPro-v1.8.3-debug.apk` |

**Aucune modification de la stratégie active. J'arrête ici et j'attends validation.**
