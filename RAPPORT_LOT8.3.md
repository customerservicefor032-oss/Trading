# LOT 8.3 — POURQUOI LE MOTEUR N'ÉMET AUCUN SIGNAL

Version livrée : **1.8.3** (`versionCode 12`) · Date : 26/11/2026
Diagnostic terrain fourni : ATR 4,98 < seuil 5,69, motif « Volatility too low »,
208 événements non émis « no signal tracked », service actif, notifications autorisées.

---

## 1. Réponse courte

**Le seuil ATR n'est pas la cause.** Mesuré sur un an de M5 XAUUSD (69 469 bougies) :

| Question | Mesure |
|---|---|
| Part des bougies bloquées par la volatilité | **15,8 %** (3ᵉ barrière) |
| Part bloquée par l'absence de croisement EMA9/EMA21 | **36,9 %** (1ʳᵉ barrière) |
| Part bloquée par une tendance indécise | **20,7 %** (2ᵉ barrière) |
| Signaux émis | **352 / an = 0,96 par jour** |
| Signaux récupérés si on supprime **totalement** le plancher ATR | **+39 / an (+11 %)** |

Supprimer le plancher ATR rapporterait **11 % de signaux en plus**, pas dix fois plus. Le
silence vient de l'**empilement** des filtres : chacun laisse passer 60 à 80 % des bougies,
leur produit tombe sous 1 %.

Les 208 événements correspondent à **208 bougies M5 = 17,3 heures de service**. Avec
0,96 signal/jour, la probabilité de n'en voir aucun sur 17 heures est de **51 %** : c'est
un tirage à pile ou face, pas une panne.

**Décision : aucune règle de signal n'est modifiée.** Aucune variante testée n'améliore les
résultats hors échantillon (détail au § 5). Ce qui change dans cette version est le
**diagnostic**, pas la stratégie.

---

## 2. Les 208 événements : ce qu'ils disaient vraiment

Le compteur affichait « 208 événements non émis — no signal tracked ». Deux défauts de ma
propre instrumentation :

1. il comptait **chaque rafraîchissement** où aucun signal n'était suivi, pas des alertes
   perdues : 208 ticks ne signifiaient pas 208 alertes ratées, mais « le moteur n'a rien
   produit pendant 208 bougies » ;
2. il ne disait **pas quelle barrière** bloquait : la phrase du moteur était bien là, mais
   aucun comptage par motif.

Corrigé (§ 4) : le compteur d'alertes perdues ne compte plus que les vraies pertes
(permission, données périmées pendant un signal suivi), et un **histogramme par barrière**
apparaît dans l'écran Diagnostic.

---

## 3. Histogramme des refus — un an de M5, moteur v1.8.2

Ordre exact des barrières du moteur, 69 469 bougies, 365 jours :

| Motif | Bougies | Part |
|---|---|---|
| Aucun croisement EMA9/EMA21 récent | 25 635 | **36,9 %** |
| Tendance M5 indécise ou repli | 14 397 | **20,7 %** |
| Volatilité trop faible | 10 998 | **15,8 %** |
| Spread trop large face à l'ATR | 8 690 | 12,5 % |
| Volatilité extrême (P95) | 6 689 | 9,6 % |
| ADX insuffisant | 1 358 | 2,0 % |
| Confirmation M15 absente | 759 | 1,1 % |
| **Signal émis** | **352** | **0,5 %** |
| Données insuffisantes | 199 | 0,3 % |
| MACD défavorable | 159 | 0,2 % |
| Score insuffisant | 100 | 0,1 % |
| RSI hors zone | 77 | 0,1 % |
| DI dominants inversés | 56 | 0,1 % |

Lecture : la volatilité bloque **une bougie sur six**, mais elle n'est jamais la barrière
qui décide seule. Un signal exige la **suite complète** : tendance + M15 + croisement récent
+ ADX + DI + RSI + MACD + score. C'est cette conjonction qui produit 0,5 % de bougies.

---

## 4. Ce qui a été livré (diagnostic, pas stratégie)

### 4.1 Motif de refus machine-lisible

Chaque sortie du moteur porte désormais un `RefusalCode` (15 valeurs : données, cotation,
données périmées, spread, volatilité faible, volatilité extrême, tendance, M15, croisement,
ADX, DI, RSI, MACD, score, aucun) **et** un `RefusalDetail` avec les chiffres exacts
(ATR, seuil bas, seuil haut, spread, ADX, RSI, score). Aucune valeur n'est inventée : les
champs sont nuls quand la donnée manque.

### 4.2 Écran Diagnostic — section « POURQUOI AUCUN SIGNAL ? »

| Ligne | Contenu |
|---|---|
| Bougies évaluées | total + nombre de signaux émis |
| Dernier refus | libellé de la barrière + explication en clair |
| Volatilité | « ATR 4,98 < 5,69 (seuil bas) » — le cas exact signalé |
| Valeurs | spread, ADX, RSI, score du dernier refus |
| Répartition | chaque barrière avec son compte et sa part en % |
| Note | rappelle que c'est la succession des filtres, pas un seul, qui fixe la fréquence |

Le comptage n'a lieu qu'**une fois par bougie M5 clôturée** : un rafraîchissement de cotation
ne gonfle plus les chiffres (c'était le défaut des « 208 événements »).

### 4.3 Preuve de bout en bout : un vrai signal produit une notification

Trois tests Robolectric exécutent la chaîne complète **sur des bougies réelles de fixture**,
sans fabriquer de signal :

| Test | Ce qu'il prouve |
|---|---|
| `aRealBuySignalProducesABuyNotification` | moteur → suivi → politique → notification BUY, canal `signaux_trading`, trace `NotificationLog` |
| `aRealSellSignalProducesASellNotification` | idem en SELL |
| `theRefusalCodeIsRecordedWhenTheEngineRefuses` | un refus ATR est codé `VOLATILITE_FAIBLE` et porte ses chiffres |

### 4.4 Divers

- Le libellé « 25 % de l'ATR » du message de spread était faux (le paramètre vaut 0,30) :
  corrigé en « 30 % de l'ATR ». Aucune valeur de filtre n'a changé.
- `NotificationLog` ne compte plus « aucun signal suivi » comme une alerte perdue.

---

## 5. Variantes testées — et pourquoi aucune n'est activée

Découpage chronologique strict : développement 184 j · validation 90 j · test 90 j.
Coûts inclus : spread 0,92 USD + slippage 0,10 USD, TP fixe 1R.

### 5.1 Comparaison des profils

| Variante | Signaux/an | TP1 (val.) | Espérance val. | Espérance test | DD test |
|---|---|---|---|---|---|
| **V0 PROFESSIONNEL (référence)** | **352 (0,96/j)** | **44,2 %** | **−0,293 R** | **−0,122 R** | **20,8 R** |
| V1 ATR P10 | 372 (1,02/j) | 47,5 % | −0,229 R | −0,128 R | 22,6 R |
| V2 ATR économique (coût ≤ 0,20 R) | 280 (0,77/j) | 50,0 % | −0,150 R | −0,196 R | 20,5 R |
| V3 CONSERVATEUR (P40, ADX 25, score 60) | 48 (0,13/j) | 60,0 % | +0,039 R | −0,087 R | 2,4 R |
| V4 ACTIF (ATR éco., ADX 18, score 40) | 703 (1,93/j) | 52,7 % | −0,101 R | −0,135 R | 27,1 R |
| V5 ACTIF (ATR P10) | 968 (2,65/j) | 47,4 % | −0,232 R | −0,181 R | 57,6 R |
| V6 sans plancher ATR (P95 seul) | 391 (1,07/j) | 46,2 % | −0,257 R | −0,135 R | 23,2 R |
| V8 croisement 3 bougies | 493 (1,35/j) | 42,4 % | −0,322 R | −0,129 R | 30,1 R |
| V9 croisement 4 bougies | 632 (1,73/j) | 43,5 % | −0,305 R | −0,140 R | 40,3 R |

### 5.2 Bootstrap apparié (10 000 tirages, IC 95 % de la différence d'espérance)

| Variante | Validation | Test | Verdict |
|---|---|---|---|
| V6 sans plancher ATR | +0,036 R [−0,239 ; +0,314] | −0,013 R [−0,290 ; +0,259] | indistinguable |
| V2 ATR économique | +0,142 R [−0,168 ; +0,458] | −0,072 R [−0,375 ; +0,238] | indistinguable |
| V4 ACTIF | +0,193 R [−0,062 ; +0,450] | −0,014 R [−0,279 ; +0,245] | indistinguable |
| V8 croisement 3 | −0,028 R [−0,291 ; +0,232] | −0,006 R [−0,272 ; +0,263] | indistinguable |
| V9 croisement 4 | −0,013 R [−0,260 ; +0,234] | −0,018 R [−0,271 ; +0,236] | indistinguable |

**Aucune différence n'est statistiquement démontrable.** Deux variantes augmentent la
fréquence sans dégrader l'espérance de façon significative (V4 ×2, V8 ×1,4), mais :
- elles dégradent le **drawdown** (27 R et 30 R contre 20,8 R) et la **plus longue série
  perdante** (9 et 6 contre 5) ;
- elles n'apportent **aucun gain** d'espérance mesurable ;
- sur trois segments, aucune n'est meilleure à la fois en validation et en test.

La règle de décision annoncée était : n'activer que si les résultats hors échantillon sont
solides. Ils ne le sont pas. **Les règles restent celles de la v1.8.2.**

### 5.3 Le point dur, dit franchement

Sur l'année complète, **aucun profil n'a une espérance positive nette de coûts**
(référence : −0,122 R en test, −0,293 R en validation). Les seuls segments positifs sont
le développement (+0,051 R), Londres (+0,069 R), la nuit (+0,170 R) et le profil
CONSERVATEUR en validation (+0,039 R, sur 15 trades seulement — bruit).

Autrement dit : le problème n'est pas que le moteur parle trop peu. **C'est que, quand il
parle, l'avantage mesuré est nul à négatif.** Augmenter la fréquence multiplierait une
espérance nulle par un plus grand nombre de paris, avec plus de drawdown. Ce n'est pas une
amélioration, et je ne l'active pas.

---

## 6. Tests

**245 tests, 0 échec** (+17 par rapport à la 1.8.2).

| Fichier | Tests | Objet |
|---|---|---|
| `RefusalCodeTest` | 8 | chaque barrière produit son code, avec ou sans chiffres ; un setup accepté n'a pas de code |
| `RefusalStatsTest` | 5 | comptage par barrière, parts, tri, remise à zéro, un signal n'est pas un refus |
| `SignalToNotificationTest` | 3 | chaîne complète BUY, SELL, refus codé |

Aucun signal n'est fabriqué : les setups BUY et SELL sortent du moteur avec ses règles
normales, sur les bougies de fixture existantes.

---

## 7. Ce qu'il faut retenir sur le terrain

1. Le message « Volatilité trop faible » est **normal** : il concerne une bougie sur six.
   Il ne signifie pas que l'application est cassée.
2. 208 bougies sans signal = 17 heures. À 0,96 signal/jour, c'est le résultat le plus
   probable d'une journée calme.
3. L'écran Diagnostic donne maintenant la répartition réelle : si « croisement » domine,
   le marché est en range ; si « volatilité » domine, il est calme ; si « spread » domine,
   le flux Deriv est anormal.
4. Le seuil ATR de 5,69 n'est pas fixe : c'est le **P20 des 100 dernières bougies**. Il
   monte et descend avec le marché. Le chiffre 5,69 signifie « le marché est plus calme
   que 80 % des 8 dernières heures ».

---

## 8. Limites

1. Backtest sur un an de M5 Deriv (`frxXAUUSD`), spread modélisé à 0,92 USD constant +
   0,10 USD de slippage. Le spread réel varie (0,74–1,24 USD mesuré).
2. Aucun test sur téléphone réel dans ce lot.
3. Le profil CONSERVATEUR n'a que 48 signaux/an : toute conclusion sur lui serait du bruit.
4. Le moteur reste structurellement peu rentable net de coûts ; c'est un constat de mesure,
   pas une opinion. Le lot suivant devrait porter sur la **qualité des sorties** (8.2 a
   montré que le TP fixe 1R n'est pas le problème principal) et sur la **sélection des
   sessions**, où Londres et la nuit ressortent positifs.

---

## 9. Livrables

| Livrable | Emplacement |
|---|---|
| Ce rapport | `RAPPORT_LOT8.3.md` |
| Étude des refus et variantes | `tools/backtest/lot83_study.py`, `lot83_addendum.py`, `lot83_cross.py` |
| APK | `GoldSniperPro-v1.8.3-debug.apk` |
| Source | `GoldSniperPro_Android_Source_v1.8.3.zip` |
| Tests | 245, 0 échec |

Aucun risque modifié (0,25 USD), aucun martingale, aucune exécution automatique.
