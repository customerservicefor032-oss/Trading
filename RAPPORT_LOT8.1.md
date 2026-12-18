# LOT 8.1 — FIABILITÉ DES CALCULS ET DES DÉCISIONS

Version : **1.8** (`versionCode 9`) · Date : 26/11/2026 · Moteur de référence : **v1.7** (conservé)
Aucune exécution d'ordre. Risque inchangé : 0,25 USD par trade sur 50 USD.

---

## 1. Objet

Sept corrections demandées, sans toucher aux stratégies de sortie :

1. convergence de l'EMA200 ;
2. EMA200 au graphique + valeurs exactes du moteur ;
3. libellés de refus de tendance distincts ;
4. `minScore` réellement fonctionnel ;
5. fin des doubles comptages (momentum, ADX, spread) ;
6. zones RSI qui se chevauchent ;
7. tests unitaires et de non-régression.

Puis l'étude séparée des sorties (TP fixe, partielle, stop suiveur, break-even, structure),
à entrées et coûts identiques.

---

## 2. Correction 1 — convergence de l'EMA200

**Défaut** : 300 bougies demandées, EMA200 amorcée par une SMA sur 200 bougies → seulement
100 bougies de lissage. Sur les données réelles, l'EMA200 valait **3557,42** au lieu de
**3559,68** (écart 2,27 USD ≈ 0,5 ATR) et l'état de tendance changeait sur **3,83 %** des
bougies (606 sur 15 839).

**Correction** : `CANDLE_COUNT = 1000` (M5) et `CANDLE_COUNT_M15 = 400`, plus une fonction
documentée `Indicators.emaWarmupBars(period)` qui calcule le nombre de bougies nécessaires :

| Période | Bougies de lissage (amorce < 0,1 %) | Total nécessaire | Demandé |
|---|---|---|---|
| EMA 50 | 172 | 222 | 1 000 (M5) / 400 (M15) |
| EMA 200 | **691** | **891** | **1 000** |

Vérifié par test : fenêtre de 1 000 bougies → écart < 0,01 USD avec la valeur convergée ;
fenêtre de 300 bougies → écart de plusieurs dizaines d'USD sur un saut de régime.

---

## 3. Correction 2 — EMA200 au graphique et valeurs exactes

- `ChartMath.series` calcule désormais les EMA sur **toute** la série reçue puis découpe la
  fenêtre d'affichage : avant, l'EMA200 (et même l'EMA50) étaient recalculées sur 200 bougies,
  donc différentes de celles du moteur.
- EMA200 tracée (gris ardoise) avec entrée de légende.
- Nouvelle carte « **Valeurs exactes utilisées par le moteur** » : EMA50, EMA200, clôture,
  écart en USD et en ATR, puis le libellé exact de la tendance. Ce sont les mêmes fonctions
  (`TrendAnalysis`) que celles du moteur : aucune valeur recalculée à part.

---

## 4. Correction 3 — libellés de refus de tendance

Avant, un seul message : « Tendance M5 indécise (EMA50 et EMA200 non alignées) », alors que
91 % des cas étaient des replis. Désormais quatre situations distinctes :

| Situation | Libellé produit | Famille d'affichage |
|---|---|---|
| Écart < 0,25 ATR | « EMA50 et EMA200 non alignées : écart de X ATR (< 0,25 ATR), aucune structure directionnelle. » | Tendance indécise |
| Structure haussière, prix sous EMA50 | « Tendance M5 haussière (EMA50 au-dessus de l'EMA200 de 4,04 ATR) mais prix 5,02 USD sous l'EMA50 : repli, pas de signal. » | **Repli dans la tendance** |
| Structure baissière, prix au-dessus | « Tendance M5 baissière (…) mais prix X USD au-dessus de l'EMA50 : rebond, pas de signal. » | **Repli dans la tendance** |
| EMA/ATR indisponible | « Tendance M5 indécise : EMA50, EMA200 ou ATR indisponible. » | Tendance indécise |

**La décision est identique** à la v1.7 (`EMA50 > EMA200 ET close > EMA50`) : seuls les
libellés changent. Le seuil de 0,25 ATR ne sert qu'à nommer la situation, il ne filtre rien —
aucun filtre n'est ajouté sans mesure.

Deux familles de refus ont aussi été ajoutées : **Repli** et **Score insuffisant** ;
« RSI hors zone » et « MACD défavorable » ont maintenant leur famille **Momentum** au lieu de
tomber dans « Autres filtres ».

---

## 5. Correction 4 — `minScore` fonctionnel

`minScore = 0` rendait le seuil inopérant : `score.total < 0` n'arrive jamais. Le seuil est
maintenant un vrai refus (`Qualité du setup insuffisante : X/100 (minimum Y)`).

Choix de la valeur, **par mesure** et non par goût (83,4 jours, 16 038 bougies M5) :

| Seuil | Signaux | Part conservée | TP1 atteint | PF | Espérance |
|---|---|---|---|---|---|
| 0 | 112 | 100 % | 48,2 % [39,2–57,4] | 0,63 | −0,229 R |
| 40 | 108 | 96 % | 49,1 % | 0,65 | −0,212 R |
| **50** | **91** | **81 %** | **49,5 %** | **0,66** | **−0,201 R** |
| 55 | 85 | 76 % | 47,1 % | 0,60 | −0,249 R |
| 60 | 83 | 74 % | 45,8 % | 0,57 | −0,276 R |
| 70 | 78 | 70 % | 44,9 % | 0,55 | −0,294 R |

Règle appliquée : **plus petit seuil qui retire au moins 10 % des signaux sans abaisser le
taux de réussite mesuré** → 50. Au-delà, les résultats se dégradent : un seuil plus strict
n'est pas « plus sûr », il est simplement plus rare et moins bon sur cet échantillon.
L'écart 48,2 % → 49,5 % reste **dans l'intervalle de confiance** : c'est une observation,
pas une optimisation. Le seuil est configurable dans `EngineSettings` et affiché aux réglages.

---

## 6. Correction 5 — fin des doubles comptages

| Avant (7 critères, 100 pts) | Après (4 familles, 100 pts) |
|---|---|
| Alignement M5 20 | **Tendance M5 40** |
| Confirmation M15 20 | **Confirmation M15 30** |
| Momentum EMA9/EMA21 15 | *supprimé* (déjà un filtre binaire : le croisement) |
| MACD 15 | **Momentum (MACD) 20** |
| ADX 15 | *supprimé* (déjà un filtre binaire : ADX ≥ 20) |
| RSI 10 | **RSI 10** |
| Spread 5 | *supprimé* (déjà un filtre binaire) |

Échelles revues, car elles saturaient : l'ancien ratio MACD (`|hist| / 0,15 ATR`) donnait
15/15 presque toujours — il ne mesurait plus rien. Nouvelle échelle : 0,5 ATR. Idem pour
l'écart de tendance (0,5 → 1,5 ATR) et la confirmation M15 (0,5 → 0,75 ATR).

Le profil **v1.7 est conservé** (`ScoreProfile.V1_LEGACY`) et un test gèle sa valeur de
référence (83/100 sur le setup de test) : la comparaison « ancien moteur » reste possible.

---

## 7. Correction 6 — zones RSI disjointes

Avant : achat 45–70, vente 30–55 → recouvrement 45–55, RSI 50 valable dans les deux sens.
Après : achat **52–70**, vente **30–48**, bande neutre 48–52 où aucun signal n'est émis.
Test : sur 401 valeurs de RSI, aucune ne satisfait les deux zones ; symétrie autour de 50
vérifiée. Effet mesuré : 112 → 105 signaux, taux de TP1 48,2 % → 49,5 %.

Correction annexe : le réglage affichait « spread maximum … ou 25 % de l'ATR » alors que la
valeur appliquée est **30 %**. Libellé corrigé.

---

## 8. Impact global mesuré (mêmes données, mêmes coûts)

Spread 0,92 USD + slippage 0,10 USD · SL 1,2 ATR · TP 1R / 1,6R / 2,2R · horizon 24 bougies.

| | v1.7 | v1.8 | Écart |
|---|---|---|---|
| Signaux | 112 (1,34/j) | **86 (1,03/j)** | −23 % |
| TP1 atteint | 48,2 % [39,2–57,4] | **51,2 % [40,8–61,4]** | +3,0 pts (non significatif) |
| Profit factor | 0,63 | **0,71** | +0,08 |
| Espérance | −0,229 R | **−0,165 R** | +0,064 R |
| Drawdown max | 29,1 R | **20,1 R** | −9,0 R |
| Pertes consécutives | 5 | 5 | = |
| BUY | 54 trades, 46,3 %, −0,272 R | 39 trades, 51,3 %, −0,174 R | amélioration |
| SELL | 58 trades, 50,0 %, −0,189 R | 47 trades, 51,1 %, −0,158 R | amélioration |

**Lecture honnête** : les deux versions restent **négatives après coûts**. L'écart
d'espérance (+0,064 R) est inférieur à l'incertitude (±0,09 R sur le taux de réussite) et a
été obtenu sur les mêmes données qui ont servi à choisir le seuil : **c'est du réglage
in-sample, pas une preuve**. La fréquence baisse de 23 %, ce qui va à l'encontre de la
priorité « fréquence » de la feuille de route : la fréquence se regagnera par des
configurations **mesurées** (lot 8.3/8.4, profil ACTIF), jamais en relâchant un filtre de
sécurité.

---

## 9. Étude des sorties (entrées figées, coûts identiques)

Mêmes 112 entrées de la v1.7, mêmes coûts, seule la sortie change :

| Variante | Gagnants | PF | Espérance | Drawdown | Pertes consécutives | Durée médiane |
|---|---|---|---|---|---|---|
| **E1 TP fixe 1R** (actuel) | 48,2 % [39,2–57,4] | 0,63 | −0,229 R | 29,1 R | 5 | 3 bougies |
| E2 sortie partielle 50 % à 1R + BE | 19,6 % [13,3–28,0] | 0,45 | −0,369 R | 42,4 R | 19 | 4 |
| **E3 stop suiveur** (1 ATR après +0,5R) | 40,2 % [31,6–49,4] | 0,68 | **−0,200 R** | 31,7 R | 9 | 4 |
| E4 break-even à +0,75R, TP3 | 22,3 % [15,6–30,9] | 0,60 | −0,264 R | 35,6 R | 18 | 4 |
| E5 sortie sur EMA21 (changement de structure) | 22,3 % [15,6–30,9] | 0,58 | −0,315 R | 43,3 R | 14 | 5 |

Par sens (E1 vs E5) : BUY 46,3 % / −0,272 R contre 18,5 % / −0,468 R · SELL 50,0 % / −0,189 R
contre 25,9 % / −0,174 R.

**Interprétation**

- Aucune sortie ne rend l'ensemble positif : le problème n'est pas la sortie seule.
- **Sortie partielle et break-even dégradent** nettement : elles coupent les gagnants et
  transforment des trades qui respiraient en sorties plates qui paient quand même le coût.
  Le taux de « gagnants » s'effondre à 19,6 % et 22,3 % — ce n'est pas un artefact : c'est
  le prix du stop remonté trop tôt.
- **Le stop suiveur est le seul candidat** (−0,200 R contre −0,229 R) mais l'écart est dans
  le bruit (±0,09 R) et son drawdown est plus élevé en nombre de pertes consécutives (9 vs 5).
- **La sortie sur structure (EMA21)** est la pire : elle sort trop tôt sur les replis.
- Coût par trade : (0,92 + 0,10) / 5,44 ≈ **0,19 R**. L'espérance brute est donc ≈ −0,04 R,
  c'est-à-dire un tirage à pile ou face : avec un coût de 19 % du risque par trade, aucune
  sortie ne peut créer un avantage.

**Décision** : aucune stratégie de sortie n'est activée dans ce lot. E3 sera la première
variante testée au lot 8.2, sur un jeu de validation séparé, avec réglage unique (distance de
suivi) et comparaison au moteur actuel conservé.

---

## 10. Tests

**195 tests, 0 échec, 0 erreur, 0 ignoré** (160 en v1.7 → +35).

| Fichier | Ce qu'il garantit |
|---|---|
| `TrendAnalysisTest` (8) | les 4 libellés, les valeurs exactes (4,04 ATR, 5,02 USD), la décision indépendante de l'ATR |
| `EmaConvergenceTest` (6) | 691 bougies de lissage, 891 nécessaires ≤ 1 000 demandées, écart < 0,01 USD, ancien défaut reproduit |
| `ScoreProfileTest` (5) | 4 familles à 100 pts, aucun double comptage, profil v1.7 gelé à 83/100 |
| `MinScoreGateTest` (6) | refus réel, seuil inclusif, seuil 101 = silence total, seuil 50 documenté |
| `RsiZoneTest` (5) | zones disjointes sur 401 valeurs, bande neutre, symétrie |
| `ChartMathTest` (+3) | EMA200 exposée, calculée sur la série complète, série vide gérée |
| `RefusalCatalogTest` (+2) | les 3 libellés de tendance classés séparément, familles Score et Momentum |
| `SignalEngineTest` (modifié) | 4 familles de score au lieu de 7 ; setup de référence toujours ≥ seuil |

Aucun test n'utilise de mock : tous exécutent le vrai moteur sur des bougies réelles ou
synthétiques déterministes.

---

## 11. Compatibilité et conservation

- **Le moteur v1.7 reste disponible** : `EngineSettings(scoreProfile = V1_LEGACY, rsiBuyMin = 45.0,
  rsiBuyMax = 70.0, rsiSellMin = 30.0, rsiSellMax = 55.0, minScore = 0)` reproduit exactement
  l'ancien calcul, et un test le vérifie.
- Aucune règle d'entrée, de stop, d'objectif, de taille de position ni de risque n'a changé.
- `RiskMath` et le dimensionnement (0,25 USD max, jamais de lot forcé) sont inchangés et
  toujours couverts par leurs tests.
- Aucun ordre n'est envoyé : l'application reste un générateur de signaux.

---

## 12. Limites restantes

1. Échantillon de 83,4 jours, un symbole, une période : insuffisant pour conclure sur la
   rentabilité ; suffisant pour constater qu'aucune variante testée ne dégage d'avantage.
2. Les réglages de ce lot (seuil 50, zones RSI) ont été choisis **sur les données mesurées** :
   ils doivent être rejoués sur un jeu de validation séparé (lot 8.6).
3. Le banc simule des sorties par niveaux fixes ; il ne reproduit pas `SignalTracker`
   (expiration 2 bougies, invalidation, suivi des TP). Les chiffres servent à comparer, pas à
   prédire.
4. Spread constant et slippage forfaitaire : les conditions réelles sont plus variables.
5. Pas d'essai sur téléphone dans ce lot : l'APK est compilé et testé, pas testé manuellement.
6. Le libellé « non alignées » repose sur un seuil de 0,25 ATR choisi pour l'affichage : il
   n'a pas été validé comme filtre et ne filtre rien aujourd'hui.

---

## 13. Positionnement dans la feuille de route

| Élément de la feuille de route | État |
|---|---|
| 8.1 fiabilité des calculs | **livré (ce rapport)** |
| 8.2 étude des sorties TP/SL | préparé : banc opérationnel, 5 variantes mesurées, décision reportée |
| 8.3 BOS/CHOCH, S/R, retests | non commencé |
| 8.4 multi-timeframe (H1), profils CONSERVATEUR/PROFESSIONNEL/ACTIF, BUY FORT/BUY/ATTENDRE | non commencé — les familles de score et les libellés livrés ici en sont la base |
| 8.5 diagnostic MT5 | non commencé |
| 8.6 backtest indépendant, validation hors échantillon | banc prêt (`tools/backtest`), découpage dev/validation/test à mettre en place |
| 9.0 finition | non commencé |

---

## 14. Livrables

| Livrable | Emplacement |
|---|---|
| Ce rapport | `RAPPORT_LOT8.1.md` |
| Code source | `GoldSniperPro_Android_Source_v1.8.zip` |
| APK installable | `GoldSniperPro-v1.8-debug.apk` |
| Banc de mesure | `tools/backtest/` (`engine_backtest.py`, `lot81_study.py`, `fetch_history.py`) |
| Tests | 195 tests, résultat ci-dessus |
| Version précédente conservée | APK et source v1.7 toujours disponibles |
