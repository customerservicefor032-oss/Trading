# LOT 8.2 — OPTIMISATION DES SORTIES

Version : **1.8.1** (`versionCode 10`) · Date : 26/11/2026 · Entrées : **moteur v1.8 inchangé**
Sortie active : **TP fixe 1R (inchangée)** · Aucun ordre MT5 · Risque 0,25 USD max sur 50 USD

---

## 1. Résumé de la décision

**Aucune nouvelle sortie n'est activée.** Sur un an de données et 355 signaux, répartis en
développement / validation / test :

- la meilleure variante sur le développement (**sortie sur structure, +0,556 R**) devient la
  **pire en validation (−0,504 R)** : c'est exactement le piège que le protocole devait
  détecter ;
- sur le test final, aucune variante ne se distingue du TP fixe (tous les intervalles de
  confiance bootstrap contiennent zéro) ;
- en validation, trois variantes sont **significativement pires** que le TP fixe
  (stop suiveur large, structure, invalidation).

Le TP fixe reste donc en place, et le code des autres politiques est livré **inactif**, testé,
pour être réévalué au lot 8.6 sur des entrées améliorées.

---

## 2. Protocole

| Élément | Choix |
|---|---|
| Données | XAUUSD `frxXAUUSD`, M5 + M15, **69 470 bougies M5 = 365 jours** (pagination Deriv) |
| Entrées | **moteur v1.8 figé** : RSI 52–70 / 30–48, score v2, seuil 50 → **355 signaux** (0,97/j) |
| Coûts | spread **0,92 USD** + slippage **0,10 USD** par trade, déduits en R |
| Découpage | développement **183 j / 161 signaux** · validation **87 j / 96 signaux** · test **87 j / 98 signaux** |
| Réglage | variantes comparées **uniquement** sur le développement |
| Confirmation | la variante retenue est vérifiée sur validation |
| Test final | **une seule** évaluation, jamais utilisée pour régler |
| Anti look-ahead | décision sur bougie clôturée, entrée à la clôture du signal, sorties évaluées sur les bougies suivantes |
| Convention prudente | si stop et objectif sont touchés dans la même bougie, le **stop** l'emporte |

Variantes testées (paramètres fixés a priori, aucun balayage) :

| Code | Sortie |
|---|---|
| **E1** | TP fixe 1R, SL 1,2 ATR (référence actuelle) |
| E3a | stop suiveur 1,0 ATR après +0,5R |
| E3b | stop suiveur 1,5 ATR après +1,0R |
| E3c | stop suiveur 1,5 ATR depuis l'extrême, après +1,0R (« chandelier ») |
| E5 | sortie sur structure : clôture au-delà de l'EMA21 |
| E6 | invalidation technique : clôture au-delà de l'extrême des 6 bougies précédant l'entrée |

---

## 3. Développement — 161 signaux, 183 jours

| Variante | Gagnants [IC 95 %] | PF | Espérance | DD | Série perdante | MFE méd. | MAE méd. |
|---|---|---|---|---|---|---|---|
| E1 TP fixe | 60,2 % [52,5–67,5] | 1,11 | +0,051 R | 13,4 R | 5 | +1,09 R | −0,68 R |
| E3a suiveur 1,0 ATR | 41,0 % [33,7–48,7] | 1,10 | +0,048 R | 13,4 R | 10 | +1,15 R | −0,73 R |
| E3b suiveur 1,5 ATR | 41,6 % [34,3–49,3] | 1,22 | +0,126 R | 19,6 R | 10 | +1,39 R | −0,98 R |
| **E3c suiveur extrême** | 47,8 % [40,3–55,5] | **1,54** | **+0,301 R** | 17,5 R | 10 | +1,39 R | −0,98 R |
| **E5 structure EMA21** | 31,1 % [24,4–38,6] | **1,87** | **+0,556 R** | 22,0 R | 15 | +1,33 R | −0,89 R |
| **E6 invalidation** | 31,7 % [25,0–39,2] | 1,64 | +0,486 R | 27,0 R | 15 | +1,45 R | −1,09 R |

Sur cette période, la tentation est forte : E5 affiche +0,556 R et un PF de 1,87. **C'est le
piège classique** : cette moitié d'historique est favorable (60 % de gagnants même en TP fixe)
et laisse respirer les positions.

---

## 4. Validation — 96 signaux, 87 jours (la vérité change de camp)

| Variante | Gagnants [IC 95 %] | PF | Espérance | DD | Série perdante |
|---|---|---|---|---|---|
| **E1 TP fixe** | 44,8 % [35,2–54,7] | **0,57** | **−0,281 R** | 36,1 R | 6 |
| E3a suiveur 1,0 ATR | 32,3 % [23,8–42,2] | 0,55 | −0,303 R | 40,2 R | 11 |
| E3b suiveur 1,5 ATR | 26,0 % [18,3–35,6] | 0,42 | −0,457 R | 53,6 R | 12 |
| E3c suiveur extrême | 31,2 % [22,9–41,1] | 0,53 | −0,360 R | 48,1 R | 11 |
| E5 structure EMA21 | 20,8 % [13,9–30,0] | 0,39 | −0,504 R | 58,0 R | **42** |
| E6 invalidation | 20,8 % [13,9–30,0] | 0,42 | −0,528 R | 65,3 R | **40** |

Écarts contre E1 en validation (bootstrap apparié, 10 000 tirages) :

| Variante | Δ espérance | IC 95 % | Verdict |
|---|---|---|---|
| E3a | −0,023 R | [−0,173 ; +0,130] | indistinct |
| E3b | **−0,176 R** | [−0,347 ; −0,001] | **pire** |
| E3c | −0,079 R | [−0,252 ; +0,094] | indistinct |
| E5 | **−0,224 R** | [−0,439 ; −0,016] | **pire** |
| E6 | **−0,247 R** | [−0,477 ; −0,015] | **pire** |

Les deux variantes « gagnantes » du développement sont **significativement perdantes** en
validation, avec des séries de **40 pertes consécutives**. C'est un changement de régime :
MFE médian 0,84 R en validation contre 1,09 R en développement, MAE −1,04 R contre −0,68 R.
Une sortie qui laisse courir ne peut pas fonctionner quand les trades n'ont pas de suite.

---

## 5. Test final — 98 signaux, 87 jours (jamais utilisés pour régler)

| Variante | Gagnants [IC 95 %] | PF | Espérance | DD | Série perdante |
|---|---|---|---|---|---|
| **E1 TP fixe** | 54,1 % [44,2–63,6] | 0,81 | −0,103 R | 19,2 R | 5 |
| E3a | 40,8 % [31,6–50,7] | 0,72 | −0,158 R | 24,9 R | 8 |
| E3b | 34,7 % [26,0–44,5] | 0,85 | −0,093 R | 23,3 R | 11 |
| E3c | 42,9 % [33,5–52,7] | 1,04 | **+0,025 R** | 22,1 R | 8 |
| E5 | 29,6 % [21,5–39,3] | 0,86 | −0,102 R | 30,0 R | 11 |
| E6 | 29,6 % [21,5–39,3] | 0,86 | −0,116 R | 38,1 R | 11 |

Écarts contre E1 en test (bootstrap apparié) :

| Variante | Δ espérance | IC 95 % | Verdict |
|---|---|---|---|
| E3a | −0,055 R | [−0,226 ; +0,147] | indistinct |
| E3b | +0,011 R | [−0,173 ; +0,219] | indistinct |
| E3c | +0,129 R | [−0,081 ; +0,355] | **non significatif** |
| E5 | +0,001 R | [−0,274 ; +0,293] | indistinct |
| E6 | −0,012 R | [−0,317 ; +0,305] | indistinct |

E3c est le seul à finir positif sur le test (+0,025 R, PF 1,04), mais : son avantage n'est pas
significatif (IC traverse zéro), il était **négatif en validation (−0,360 R)** et son drawdown
est supérieur. Un résultat positif isolé sur 98 trades ne suffit pas — c'est précisément ce que
le protocole devait empêcher.

---

## 6. BUY contre SELL

| Période | E1 BUY | E1 SELL | E3a BUY | E3a SELL |
|---|---|---|---|---|
| Développement | 54,8 %, −0,064 R | 66,2 %, +0,177 R | 38,1 %, −0,206 R | 44,2 %, +0,325 R |
| Validation | 44,0 %, −0,308 R | 45,7 %, −0,251 R | 38,0 %, −0,310 R | 26,1 %, −0,296 R |
| Test | 51,3 %, −0,174 R | 55,9 %, −0,057 R | 41,0 %, −0,408 R | 40,7 %, +0,007 R |

L'avantage apparent du SELL en développement (+0,177 R contre −0,064 R) **disparaît** ensuite.
Aucune asymétrie stable entre les deux sens : rien à exploiter, et surtout rien à régler.

---

## 7. Coût : le facteur dominant

Année complète, 355 trades, E1 :

| Spread | Espérance E1 | PF E1 | Espérance E3a | PF E3a |
|---|---|---|---|---|
| 0,50 USD | **−0,012 R** | 0,98 | −0,035 R | 0,93 |
| 0,92 USD | −0,081 R | 0,85 | −0,104 R | 0,82 |
| 1,24 USD | −0,134 R | 0,76 | −0,157 R | 0,74 |
| 1,80 USD | −0,226 R | 0,62 | −0,249 R | 0,62 |

Espérance globale E1 : **−0,081 R, IC 95 % [−0,185 ; +0,023]**. Autrement dit : l'ensemble
est **statistiquement indistinguable de zéro** avant coûts, et négatif avec les coûts réels.
Aucune sortie ne peut corriger cela : à 0,19 R de coût par trade, il faudrait un avantage brut
que les entrées actuelles n'ont pas.

Précision statistique : avec l'écart-type observé, obtenir un IC de ±0,05 R demande
**≈ 1 530 trades**, soit environ **4 ans** de signaux sur ce seul symbole et cette seule unité
de temps. C'est la limite dure du projet, pas un défaut du banc.

---

## 8. Décision et justification

| Question | Réponse |
|---|---|
| Une sortie améliore-t-elle le résultat de façon robuste ? | **Non** |
| La sortie actuelle est-elle conservée ? | **Oui**, `EngineSettings().exitPolicy == TP_FIXE` (test dédié) |
| Les autres politiques sont-elles livrées ? | Oui, dans `engine/ExitManager.kt`, **inactives**, 14 tests |
| Le moteur d'entrée a-t-il changé ? | **Non** : v1.8 strictement inchangé |
| Le risque a-t-il changé ? | **Non** : 0,25 USD max, aucun lot forcé, aucun martingale |

Ce qui a été écarté et pourquoi :

- **sortie partielle / break-even** : testées au lot 8.1 (−0,369 R et −0,264 R contre −0,229 R),
  elles coupent les gagnants ; aucune preuve d'amélioration, donc non activées ;
- **stop suiveur** : trois variantes, aucune ne bat le TP fixe de façon significative ; la plus
  large est même significativement pire en validation ;
- **sortie sur structure / invalidation** : meilleures en développement, significativement
  pires en validation. Rejetées.

---

## 9. Code et tests livrés

| Élément | Détail |
|---|---|
| `engine/ExitManager.kt` | `ExitPolicy` (3 politiques), `ExitReason`, `ExitDecision`, simulation pure sans état |
| `EngineSettings.exitPolicy` | réglage central, **défaut TP_FIXE** (aucune activation) |
| `ExitManagerTest` (14 tests) | TP atteint, stop prioritaire si les deux sont touchés, miroir SELL, stop suiveur qui protège, stop suiveur qui n'élargit jamais le stop, invalidation structurelle, absence de niveau, sortie temporelle, horizon, position ouverte, MFE/MAE, extrême des 6 bougies, risque nul interdit, politique par défaut |
| Total | **209 tests, 0 échec, 0 erreur, 0 ignoré** (+14 par rapport au lot 8.1) |

Le banc Python (`tools/backtest/lot82_study.py`) implémente les mêmes conventions (stop
prioritaire, horizon 24 bougies, MFE/MAE en R) : les chiffres du rapport sont reproductibles
avec `python3 lot82_study.py --m5 long_m5.json --m15 long_m15.json`.

---

## 10. Limites statistiques restantes

1. **Un seul symbole, une seule unité de temps d'entrée** : la conclusion ne vaut que pour
   XAUUSD M5 avec cette règle d'entrée.
2. **~100 trades par segment** : l'IC 95 % sur le taux de réussite fait ±10 points ; seules
   des différences très fortes seraient détectables.
3. **Un an de données** : un régime haussier/baissier unique peut dominer l'échantillon ; le
   contraste développement/validation le montre clairement.
4. **Spread et slippage forfaitaires** : le spread Deriv n'est pas celui du compte MT5, et le
   slippage réel varie (news, ouverture). Les chiffres réels peuvent être pires.
5. **Séquencement intra-bougie inconnu** : le stop l'emporte toujours sur l'objectif
   (conservateur) ; sans données tick, on ne peut pas faire mieux.
6. **Le banc ne reproduit pas `SignalTracker`** (expiration 2 bougies, invalidation, suivi des
   TP multiples) : il compare des sorties, il ne simule pas l'application à l'identique.
7. **Les entrées ont été réglées sur les mêmes données au lot 8.1** : la validation du lot 8.2
   est donc « hors échantillon » pour les sorties, pas pour les entrées.
8. Aucun essai sur téléphone ; aucun taux de réussite, aucun rendement, aucune performance
   n'est annoncé.

---

## 11. Ce qu'il faudrait pour qu'une sortie aide vraiment

L'étude des excursions le dit : en validation, le MFE médian est de **0,84 R** et le MAE médian
de **−1,04 R** — les trades n'ont pas la marge nécessaire. Trois leviers, dans cet ordre :

1. **améliorer les entrées** (lots 8.3/8.4 : structure BOS/CHOCH, retests, contexte H1) pour
   augmenter le MFE médian au-dessus du coût ;
2. **adapter le risque à la volatilité** (SL en ATR déjà en place, mais le coût de 0,19 R
   reste trop lourd : viser un SL plus large réduit le coût relatif, au prix d'un R plus grand) ;
3. **ne réévaluer les sorties qu'après (1)** — sur des entrées améliorées, une sortie qui
   laisse courir peut redevenir utile ; c'est le sens du report au lot 8.6.

---

## 12. Livrables

| Livrable | Emplacement |
|---|---|
| Ce rapport | `RAPPORT_LOT8.2.md` |
| Code source | `GoldSniperPro_Android_Source_v1.8.1.zip` |
| APK installable | `GoldSniperPro-v1.8.1-debug.apk` |
| Banc de mesure | `tools/backtest/lot82_study.py` (+ `engine_backtest.py`, `fetch_history.py`) |
| Tests | 209 tests, 0 échec |
| Version précédente conservée | v1.7 et v1.8 toujours téléchargeables |

**Arrêt à la fin du lot 8.2 : le lot 8.3 n'est pas commencé.**
