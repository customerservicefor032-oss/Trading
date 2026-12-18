# LOT 8.5 — ÉTUDE EXPÉRIMENTALE DES SORTIES

Base : **v1.8.3** (`versionCode 12`) — moteur et entrées **inchangés**.
Date : 26/11/2026 · 351 signaux sur 365 jours (69 470 bougies M5) · XAUUSD Deriv.
Coûts : spread 0,92 USD + slippage 0,10 USD · risque 0,25 USD · TP 1R actif conservé.

---

## 1. Conclusion

**Aucune gestion alternative des sorties n'améliore l'espérance nette.** Le paramétrage
optimal sur le développement est littéralement « ne rien changer » : la meilleure prise
partielle tombe à 1,0 R (c'est-à-dire au niveau du TP actuel, donc sans effet) et le
meilleur break-even se déclenche à 1,0 R (donc après que le TP est déjà atteint).

| Famille | Meilleur réglage sur le développement | Effet réel |
|---|---|---|
| E0 référence | TP 1R | — |
| E1 TP partiel | tp1 = 1,0 R · 75 % | **aucun** (tp1 = TP actuel) |
| E2 break-even | déclenchement à 1,0 R | **aucun** (le TP est déjà touché) |
| E3 partiel + BE | combinaison des deux ci-dessus | **aucun** |
| E4 sortie temporelle | 6 bougies si \|R\| < 0,3 | −0,026 R sur le développement |

Toutes les variantes qui **font** quelque chose sont **pires** sur le développement, et
aucune n'est meilleure hors échantillon. Les intervalles de confiance du bootstrap
contiennent tous zéro : les différences ne sont pas démontrables.

**Recommandation : conserver le TP fixe 1R.** Aucune activation.

---

## 2. Pourquoi — l'anatomie des trades

Cette section explique le résultat, elle ne le décore pas. Sur les 351 trades de référence :

| Niveau favorable atteint | Part des trades |
|---|---|
| +0,25 R | 69,5 % |
| +0,50 R | 61,8 % |
| +0,75 R | 55,6 % |
| **+1,00 R (TP actuel)** | **37,9 %** |
| +1,50 R | 12,8 % |
| +2,00 R | 5,1 % |

| Excursion défavorable | Valeur |
|---|---|
| MAE médian | **−1,05 R** |
| Part des trades allant au moins à −0,5 R | 74,1 % |

Trois conséquences directes, mesurables :

1. **Une prise partielle sous 1 R coupe les gagnants.** À 0,5 R on sécurise 61,8 % des
   trades, mais on ampute les 37,9 % qui allaient chercher 1 R complet. Le taux de réussite
   monte (73 %), le profit factor s'effondre (0,39 en test) : beaucoup de petits gains,
   des pertes toujours pleines.
2. **Un break-even neutralise des gagnants.** 61,8 % des trades passent par +0,5 R, mais
   55,6 % seulement atteignent +0,75 R : déplacer le stop à +0,5 R transforme une partie
   des futurs gagnants en sorties nulles. Sur un ratio gain/perte déjà à 1:1, cette
   conversion coûte plus qu'elle ne rapporte.
3. **Aller chercher 2 R n'est pas payant.** Seuls 5,1 % des trades atteignent 2 R. Doubler
   la cible pour 5 % des cas, en échange de la certitude de perdre la sortie à 1 R des
   37,9 %, est un marché perdant.

C'est la raison structurelle : avec un stop à 1 R et une cible à 1 R, **le seul levier est le
taux de réussite**, et aucune modification de sortie ne l'améliore sans dégrader le ratio.

---

## 3. Méthode

### 3.1 Prix d'exécution, pas prix du milieu

Toutes les stratégies partagent la même comptabilité, pour que les comparaisons soient
honnêtes :

- entrée au close de la bougie de signal **au prix d'exécution** : achat = close + spread/2 ;
- sortie au prix d'exécution opposé : niveau − spread/2 − slippage (achat) ;
- coût total d'un aller-retour = (spread + slippage) / R, identique à celui des lots 8.2 à
  8.4 : les chiffres de E0 restent donc comparables aux études précédentes ;
- **break-even placé à entrée + coût**, c'est-à-dire au prix où la sortie vaut exactement
  0 R net. Le placer au prix d'entrée serait une perte de frais déguisée en sécurité.

### 3.2 Séquence intrabougie conservatrice

1. **Stop et cible touchés dans la même bougie → le stop est retenu.** Jamais l'inverse.
2. Un déplacement de stop n'est effectif qu'à la **clôture** de la bougie où le seuil est
   atteint : une mèche qui monte à +0,5 R puis revient dans la même bougie touche encore
   l'ancien stop. Aucun optimisme intrabougie.
3. La prise partielle ne se déclenche jamais avant le contrôle du stop.

Ces trois règles sont vérifiées par des tests dédiés (§ 8), y compris le cas « stop et cible
dans la même bougie ».

### 3.3 Protocole

- Mêmes entrées pour toutes les stratégies (351 signaux v1.8.3, aucune règle d'entrée touchée).
- Découpage chronologique : développement 184 j · validation 90 j · test 90 j.
- Les paramètres sont choisis **sur le développement seul**, puis appliqués tels quels.
- Le test final n'a été ouvert qu'une fois, après les choix.
- Bootstrap apparié 10 000 tirages, intervalles à 95 %.
- Horizon maximal 24 bougies (2 heures) pour toutes les stratégies.

---

## 4. Grilles de développement (choix des paramètres)

### 4.1 E1 — prise partielle (le solde restant vise 2 R, stop ramené au break-even)

| Paramètre | Réussite | PF | Espérance | DD |
|---|---|---|---|---|
| tp1 = 0,5 R · 25 % | 73,1 % | 1,15 | +0,047 R | 8,6 |
| tp1 = 0,5 R · 50 % | 73,1 % | 1,04 | +0,012 R | 6,9 |
| tp1 = 0,5 R · 75 % | 73,1 % | 0,93 | −0,022 R | 6,9 |
| tp1 = 0,75 R · 25 % | 64,4 % | 1,06 | +0,024 R | 9,7 |
| tp1 = 0,75 R · 50 % | 64,4 % | 1,02 | +0,007 R | 10,1 |
| tp1 = 0,75 R · 75 % | 64,4 % | 0,98 | −0,010 R | 10,5 |
| tp1 = 1,0 R · 25 % | 60,6 % | 1,12 | +0,057 R | 13,7 |
| tp1 = 1,0 R · 50 % | 60,6 % | 1,13 | +0,057 R | 13,6 |
| **tp1 = 1,0 R · 75 %** | 60,6 % | 1,13 | **+0,058 R** | 13,5 |
| *(E0 référence)* | *60,6 %* | *1,13* | *+0,059 R* | *13,4* |

Le meilleur réglage (1,0 R) est le TP actuel : la « prise partielle » y est un non-événement.
Dès qu'on prend vraiment partiellement (0,5 R), l'espérance baisse. Le taux de réussite monte
à 73 % mais le profit factor ne suit pas : on gagne plus souvent moins.

### 4.2 E2 — break-even

| Déclenchement | Réussite | PF | Espérance | DD |
|---|---|---|---|---|
| 0,25 R | 37,5 % | 0,90 | −0,036 R | 10,0 |
| 0,50 R | 51,2 % | 1,04 | +0,015 R | 12,9 |
| 0,75 R | 59,4 % | 1,11 | +0,048 R | 14,2 |
| **1,00 R** | 60,6 % | 1,13 | **+0,059 R** | 13,4 |

Monotonie parfaite : **plus on protège tôt, plus on perd**. À 0,25 R le break-even coûte
0,095 R par trade. Le réglage « optimal » (1,0 R) ne protège rien : le TP est déjà atteint.

### 4.3 E4 — sortie temporelle

| Règle | Réussite | PF | Espérance | DD |
|---|---|---|---|---|
| 3 bougies si \|R\| < 0,2 | 45,6 % | 0,97 | −0,010 R | 10,0 |
| 3 bougies si \|R\| < 0,3 | 47,5 % | 0,96 | −0,015 R | 10,6 |
| 6 bougies si \|R\| < 0,2 | 55,6 % | 1,06 | +0,026 R | 11,3 |
| **6 bougies si \|R\| < 0,3** | 58,1 % | 1,08 | **+0,033 R** | 10,0 |
| 12 bougies si \|R\| < 0,2 | 56,9 % | 1,07 | +0,031 R | 12,4 |
| 12 bougies si \|R\| < 0,3 | 57,5 % | 1,05 | +0,024 R | 12,4 |

C'est la seule famille qui **réduit** le drawdown de développement (10,0 contre 13,4) tout en
restant proche de la référence (+0,033 contre +0,059). Elle mérite donc l'examen hors
échantillon, même si elle part perdante.

### 4.4 E3 — combinaisons définies à l'avance

| Combinaison | Réussite | PF | Espérance | DD |
|---|---|---|---|---|
| tp1 = 0,5 R · 50 % + BE 0,5 R | 73,1 % | 1,04 | +0,012 R | 6,9 |
| tp1 = 0,75 R · 50 % + BE 0,75 R | 64,4 % | 1,02 | +0,007 R | 10,1 |
| tp1 = 1,0 R · 50 % + BE 1,0 R | 60,6 % | 1,13 | +0,057 R | 13,6 |
| **retenu (tp1 1,0 R · 75 % + BE 1,0 R)** | 60,6 % | 1,13 | **+0,058 R** | 13,5 |

Les deux protections se cumulent mal : chacune coupe une partie des gagnants, et leur
somme ne répare rien.

---

## 5. Variantes non dégénérées, sur les trois segments

Liste fixée d'avance, sans sélection : ce sont les réglages qui **font réellement** quelque
chose. C'est le tableau qui répond à la question posée.

| Stratégie | Développement | Validation | Test |
|---|---|---|---|
| **E0 référence TP 1R** | **+0,059** | **−0,250** | **−0,125** |
| E1 tp1 = 0,5 R · 25 % | +0,047 | −0,130 | **−0,310** |
| E1 tp1 = 0,5 R · 50 % | +0,012 | −0,156 | −0,316 |
| E1 tp1 = 0,75 R · 50 % | +0,007 | −0,221 | −0,192 |
| E2 BE 0,5 R | +0,015 | −0,214 | −0,182 |
| E2 BE 0,75 R | +0,048 | −0,263 | −0,133 |
| E3 tp1 0,5 R · 50 % + BE 0,5 R | +0,012 | −0,156 | −0,316 |
| E4 sortie 6 bougies | +0,033 | **−0,160** | −0,161 |
| E4 sortie 12 bougies | +0,024 | −0,241 | −0,143 |

### Détail complet — E0 contre les deux meilleurs candidats

| Segment | Stratégie | N | Réussite | PF | Espérance | DD | Série P/G | MFE/MAE |
|---|---|---|---|---|---|---|---|---|
| DEV | E0 | 160 | 60,6 % | 1,13 | +0,059 | 13,4 | 5/10 | +0,92/−0,81 |
| DEV | E1 0,5 R · 25 % | 160 | 73,1 % | 1,15 | +0,047 | 8,6 | 3/10 | +0,72/−0,74 |
| DEV | E4 6 bougies | 160 | 58,1 % | 1,08 | +0,033 | 10,0 | 8/6 | +0,82/−0,75 |
| VAL | E0 | 93 | 46,2 % | 0,60 | −0,250 | 32,4 | 6/8 | +0,71/−1,20 |
| VAL | E1 0,5 R · 25 % | 93 | 64,5 % | 0,69 | −0,130 | 20,2 | 4/9 | +0,53/−0,83 |
| VAL | E4 6 bougies | 93 | 46,2 % | 0,69 | −0,160 | 25,7 | 6/8 | +0,68/−0,89 |
| TEST | E0 | 98 | 53,1 % | 0,78 | −0,125 | 21,3 | 5/8 | +0,82/−1,10 |
| TEST | E1 0,5 R · 25 % | 98 | 57,1 % | **0,39** | −0,310 | 33,9 | 4/8 | +0,41/−1,04 |
| TEST | E4 6 bougies | 98 | 50,0 % | 0,71 | −0,161 | 21,3 | 5/8 | +0,71/−1,10 |

Lecture : E1 améliore la validation (−0,130 contre −0,250) puis **s'effondre sur le test**
(−0,310, PF 0,39). E4 reste proche de la référence partout, avec un drawdown plus faible en
validation (25,7 contre 32,4) mais aucun gain d'espérance.

---

## 6. Validation statistique — bootstrap apparié vs E0

| Stratégie | Validation (93 trades) | Test (98 trades) | Verdict |
|---|---|---|---|
| E1 tp1 0,5 R · 25 % | +0,120 [−0,157 ; +0,400] | −0,184 [−0,439 ; +0,073] | indistinguable |
| E1 tp1 0,5 R · 50 % | +0,093 [−0,168 ; +0,356] | −0,189 [−0,439 ; +0,059] | indistinguable |
| E1 tp1 0,75 R · 50 % | +0,031 [−0,252 ; +0,314] | −0,067 [−0,337 ; +0,205] | indistinguable |
| E2 BE 0,5 R | +0,034 [−0,239 ; +0,313] | −0,058 [−0,328 ; +0,212] | indistinguable |
| E2 BE 0,75 R | −0,016 [−0,299 ; +0,270] | −0,008 [−0,283 ; +0,269] | indistinguable |
| E3 tp1 0,5 · 50 % + BE 0,5 | +0,093 [−0,170 ; +0,359] | −0,190 [−0,443 ; +0,064] | indistinguable |
| E4 sortie 6 bougies | +0,088 [−0,191 ; +0,365] | −0,036 [−0,307 ; +0,237] | indistinguable |
| E4 sortie 12 bougies | +0,006 [−0,280 ; +0,293] | −0,017 [−0,292 ; +0,258] | indistinguable |
| E1 tp1 1,0 R · 75 % (retenu) | +0,003 [−0,288 ; +0,290] | +0,008 [−0,276 ; +0,283] | indistinguable |
| E2 BE 1,0 R (retenu) | +0,003 [−0,286 ; +0,287] | −0,000 [−0,278 ; +0,282] | indistinguable |

**Puissance** : écart-type d'un trade 1,00 R · effet minimal détectable ±0,28 R avec 98
trades. Aucune de ces variantes ne peut démontrer un effet inférieur à 0,28 R — et aucune
n'atteint même ce seuil dans le bon sens de façon stable.

---

## 7. Robustesse : les résultats ne reposent pas sur quelques trades

| Stratégie (année complète) | Total | 5 meilleurs trades | Espérance sans les 5 meilleurs |
|---|---|---|---|
| E0 | −26,06 R | +4,77 R | −0,089 R |
| E1 tp1 1,0 R · 75 % | −25,34 R | +6,01 R | −0,091 R |
| E4 6 bougies | −25,47 R | +4,76 R | −0,087 R |

Le total est **négatif** et le retrait des 5 meilleurs trades ne fait qu'aggraver légèrement
la moyenne : aucune de ces stratégies ne doit sa survie à un coup de chance. C'est un point
important — la question posée était de vérifier l'inverse, et la réponse est nette : il n'y a
pas de « trades exceptionnels » à retirer, il n'y a pas de tendance positive à sauver.

### BUY et SELL séparés (E0, année complète)

| Sens | N | Réussite | PF | Espérance | DD | Série P/G |
|---|---|---|---|---|---|---|
| BUY | 170 | 51,8 % | 0,75 | −0,140 R | 30,9 | 9/6 |
| SELL | 181 | 57,5 % | 0,98 | −0,012 R | 25,0 | 6/8 |
| Total | 351 | 54,7 % | 0,86 | −0,074 R | 45,0 | 6/10 |

Les ventes sont bien meilleures que les achats (−0,012 contre −0,140), cohérent avec le
lot 8.4 (achats en Asie −0,348 R). Aucun filtre de sens n'est activé : ce serait choisir sur
l'échantillon complet, ce que le protocole interdit.

---

## 8. Tests du simulateur — 14 tests, 0 échec

`python3 tools/backtest/lot85_tests.py`

| Test | Ce qu'il prouve |
|---|---|
| `test_stop_wins_when_stop_and_target_are_in_the_same_bar` | bougie touchant +1R et −1R → le stop est retenu |
| `test_a_clean_target_gives_one_r_minus_costs` | +1 R brut → 1 − coût net |
| `test_a_clean_stop_gives_minus_one_r_minus_costs` | −1 R brut → −1 − coût net |
| `test_sell_side_is_mirrored` | la vente est le miroir exact de l'achat |
| `test_the_horizon_closes_at_the_last_close` | horizon 24 bougies, sortie au close |
| `test_break_even_is_placed_net_of_costs` | sortie au BE = **0 R net exactement** |
| `test_break_even_does_not_protect_within_the_trigger_bar` | pas de protection intrabougie |
| `test_a_trigger_that_is_never_reached_leaves_the_stop_alone` | seuil non atteint → stop d'origine |
| `test_partial_close_weights_the_two_parts` | 50 % à 0,5 R + 50 % à 2 R = 1,08 R net |
| `test_partial_then_stop_at_break_even` | part partielle acquise, solde à 0 R |
| `test_a_full_partial_closes_the_trade` | partiel 100 % = clôture au niveau |
| `test_the_partial_never_fires_before_the_stop_check` | stop prioritaire sur le partiel |
| `test_a_flat_trade_is_closed_at_the_time_limit` | sortie temporelle au bon nombre de bougies |
| `test_a_trade_that_has_moved_is_kept` | pas de sortie temporelle si le trade a avancé |

Tests de l'application (v1.8.3, inchangés) : **245 tests, 0 échec**.

---

## 9. Limites

1. **Un an, un instrument, 351 trades.** Le seuil détectable est de ±0,28 R : un effet réel de
   0,10 R resterait invisible. Toutes les conclusions « pas de différence » doivent se lire
   comme « pas de différence démontrable ».
2. **Spread constant à 0,92 USD.** Un spread plus large rendrait les sorties partielles
   encore plus coûteuses (chaque sortie repaie la moitié du spread), donc la conclusion
   « le partiel n'aide pas » est robuste à la hausse des coûts.
3. **Séquence intrabougie non observable.** Sur M5, on ne sait pas si le stop ou la cible a
   été touché en premier. L'hypothèse conservatrice (stop d'abord) est la seule défendable ;
   elle pénalise légèrement toutes les stratégies, donc ne favorise personne.
4. **Pas de trailing testé ici.** Le lot 8.2 avait mesuré un trailing ATR ; cette étude
   couvre E0–E4 comme demandé, pas le trailing.
5. **Aucun test sur téléphone réel.** L'application n'a pas été modifiée dans ce lot.
6. **Les paramètres du lot 8.4 (sessions, structure) ne sont pas combinés ici** : le lot 8.4
   a montré qu'aucun ne survit hors échantillon, il n'y a donc rien à combiner.

---

## 10. Recommandation

1. **Conserver le TP fixe 1R.** C'est le réglage qui maximise l'espérance sur le
   développement, et aucun autre ne le bat hors échantillon.
2. **Ne pas activer de prise partielle.** Elle gonfle le taux de réussite (73 %) et donne
   l'illusion d'une courbe plus lisse, mais détruit le profit factor (0,39 en test). C'est
   exactement le piège que ce lot devait mettre au jour.
3. **Ne pas activer de break-even.** Monotone : plus il est précoce, plus il coûte.
4. **La sortie temporelle est le seul candidat à retester** sur un échantillon plus large :
   elle réduit le drawdown (25,7 contre 32,4 en validation) et l'excursion défavorable
   (MAE −0,89 contre −1,20), sans gain d'espérance démontré. Si un lot 8.6 est lancé, c'est
   par là qu'il faut commencer, avec 3 ans de données.
5. **Le vrai problème reste le coût.** Avec un ratio 1:1 et un coût médian de **0,169 R**
   par trade, le taux de réussite d'équilibre est (1 + 0,169) / 2 = **58,5 %**. On mesure
   54,7 %. Il manque **3,8 points de pourcentage**, soit environ 0,076 R par trade. Aucune
   sortie ne comble cet écart ; un spread plus serré ou un taux de réussite supérieur, oui.

---

## 11. Livrables

| Livrable | Emplacement |
|---|---|
| Ce rapport | `RAPPORT_LOT8.5.md` |
| Simulateur de sorties | `tools/backtest/lot85_exits.py` |
| Étude comparative | `tools/backtest/lot85_study.py` |
| Tests (14) | `tools/backtest/lot85_tests.py` |
| Source complète | `GoldSniperPro_Android_Source_v1.8.3_lot85.zip` |
| APK | inchangé : `GoldSniperPro-v1.8.3-debug.apk` |

**Aucune modification de la stratégie active. TP fixe 1R conservé. Risque 0,25 USD inchangé.
Aucun martingale, aucun ordre MT5 automatique. J'arrête ici et j'attends approbation.**
