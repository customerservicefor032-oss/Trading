# RAPPORT D'AUDIT — BTCUSD_SMC_PRO

Date : 2026-12-18
Portée : `BTCUSD_SMC_PRO.mq5`, `BTCUSD_SMC_PRO_EA.mq5`, `Include/*.mqh`

---

## 1. Méthode

L'audit a suivi l'ordre imposé : lecture complète du projet, reproduction
de la logique en Python pour prouver les défauts, correction, vérification
statique, écriture des tests, puis rédaction de ce rapport.

Aucune modification n'a été faite avant que les défauts soient reproduits.

---

## 2. Défauts critiques trouvés et prouvés

### D1 — La cassure n'était pas un franchissement

`SMC_BreakAt` acceptait toute barre dont la clôture dépasse le niveau.
Une fois le niveau cassé, chaque barre suivante restait « une cassure ».

Preuve (réplique Python) :

```
ANCIEN code  -> cassure détectée à la barre 1
                alors que le franchissement réel est à la barre 14
NOUVEAU code -> cassure détectée à la barre 14   (correct)
```

Conséquence : `b.bar` valait toujours 1, la fraîcheur
(`b.bar <= maxBreakBars`) était toujours vraie, et l'Order Block était
ancré sur une bougie arbitraire.

**Correction** : la cassure exige `close[i] > niveau` **et**
`close[i+1] <= niveau`.

---

### D2 — L'Order Block était invalidé immédiatement

`SMC_UpdateZone` mesurait la fraîcheur depuis la bougie de l'OB.
Les bougies d'impulsion qui suivent l'OB recouvrent sa zone, donc l'OB
était marqué non frais dès sa création.

Preuve :

```
mesure depuis la bougie OB     -> (fraîcheur=False, mitigé=True)
mesure depuis la cassure       -> (fraîcheur=True,  mitigé=False)
```

Conséquence : `c4_ob` était **toujours faux**, donc aucun signal ne
pouvait jamais être produit par le moteur livré.

**Correction** : `SMC_UpdateZone` reçoit `fromBar` (la barre de cassure)
et mesure la fraîcheur à partir de là.

---

### D3 — Le prix n'était pas vérifié dans la zone

`c4_ob` validait un OB sans regarder si le prix s'y trouvait.
Un signal pouvait donc partir avec un prix à 200 points de la zone, et un
stop démesuré.

**Correction** : `c4_ob` exige `ob.bot - tol <= prix <= ob.top + tol`,
avec `InpZoneTolPct` (20 % de la hauteur de l'OB par défaut).

---

### D4 — Aucun contrôle de synchronisation multi-timeframe

Rien ne garantissait que les barres H1 et M15 étaient terminées avant la
barre M5 de décision.

**Correction** : `SMC_MtfSyncOk()` compare explicitement les horodatages :

```
iTime(H1,1)  + 3600 s  <=  iTime(M5,1) + 300 s
iTime(M15,1) + 900 s   <=  iTime(M5,1) + 300 s
```

En cas d'échec, aucune analyse n'est produite.

---

### D5 — Confirmation de bougie incomplète

`c9_candle` ne comparait que deux clôtures. Le cahier des charges exigeait
une clôture au-delà du milieu de zone.

**Correction** : clôture dans le sens du signal **et** au-delà du milieu
de l'OB, avec `InpRequireMid` pour relâcher la règle si besoin.

---

### D6 — Doublons de BOS après redémarrage

`gLastBreakTraded` était un index de barre en mémoire. Après redémarrage,
il repartait à -1 et le même BOS pouvait être retraité.

**Correction** : l'identifiant est l'**horodatage** du BOS, stocké dans une
variable globale du terminal (`SMC_LASTBOS_<symbole>`), rechargée dans
`OnInit`.

---

### D7 — Perte flottante absente de la protection journalière

`DailyResult()` ne compte que les transactions clôturées.

**Correction** : `DailyResult() + FloatingPL()` est utilisé dans le
garde-fou et dans `CanTrade`.

---

### D8 — TP1, break-even et trailing absents

L'EA envoyait un seul TP (TP2) et ne gérait rien ensuite.

**Correction** :
- TP1 et risque initial mémorisés par position (`SMC_TP1_<ticket>`,
  `SMC_RSK_<ticket>`).
- Fermeture partielle réelle à TP1 (`InpPartialPct`, 50 % par défaut).
- Break-even à 1R.
- Trailing configurable en R (`InpTrailStartR`, `InpTrailDistR`).
- Le stop ne se déplace que s'il **réduit** le risque.

---

## 3. Tableau des neuf conditions

| # | Condition | Source | Implémentation | BUY | SELL |
|---|---|---|---|---|---|
| 1 | Tendance H1 | EMA 50/200 + pente | `SMC_ComputeFilters` → `bias` | `bias=+1` | `bias=-1` |
| 2 | EMA 50 vs 200 | H1 clôturé | `c2_ema` | 50 > 200 | 50 < 200 |
| 3 | BOS M15 | franchissement | `c3_bos` | BOS haussier frais | BOS baissier frais |
| 4 | Order Block | dernière bougie opposée | `c4_ob` | OB haussier, prix dedans | OB baissier, prix dedans |
| 5 | FVG | déséquilibre 3 barres | `c5_fvg` | FVG haussier < 50 % rempli | FVG baissier < 50 % rempli |
| 6 | Liquidity Sweep | swing confirmé balayé | `c6_sweep` | creux balayé | sommet balayé |
| 7 | RSI M15 | 14 périodes | `c7_rsiM15` | 50 < RSI < 70 | 30 < RSI < 50 |
| 8 | RSI M5 | 14 périodes | `c8_rsiM5` | 50 < RSI < 70 | 30 < RSI < 50 |
| 9 | Bougie M5 | clôturée | `c9_candle` | haussière + au-delà du milieu | baissière + en-dessous |

`SMC_ConditionsAll()` renvoie faux dès qu'une seule manque.
**Aucun score, aucune compensation.**

---

## 4. Compilation

**Compilation réalisée par l'utilisateur dans MetaEditor :**

```
0 errors, 4 warnings, 17325 ms elapsed
```

Les 4 avertissements étaient des paramètres masquant des variables
globales dans `SMC_Filters.mqh` (lignes 38 et 39) :

```
hEma50, hEma200, hRsiM15, hRsiM5
```

**Correction** : renommés en `ema50H`, `ema200H`, `rsiM15H`, `rsiM5H`.
Les appelants passent les arguments par position, aucune autre
modification n'était nécessaire.

Recompilation attendue : **0 erreur, 0 avertissement** (à confirmer).

Ce qui a été vérifié à la place, par analyse statique :

| Contrôle | Résultat |
|---|---|
| 13 fichiers, 0 caractère hors ASCII | OK |
| accolades équilibrées | 13/13 OK |
| parenthèses équilibrées | 13/13 OK |
| crochets équilibrés | 13/13 OK |
| appels de fonctions inconnus | aucun |
| arités des appels | conformes |

Ces contrôles ne remplacent pas un compilateur.

---

## 5. Tests

Le fichier `Tests/SMC_Tests.mq5` contient 13 tests unitaires :

| Test | Objet |
|---|---|
| T1 | pivot sur barre non clôturée refusé |
| T2 | pivot confirmé détecté |
| T3 | cassure par franchissement |
| T4 | pas de fausse cassure répétée |
| T5 | CHOCH sur structure opposée |
| T6a / T6b | FVG haussier / baissier |
| T7 | sweep de liquidité |
| T8 | une condition manquante annule |
| T9 | volume selon le risque |
| T10 | chevauchement OB/FVG |
| T11 | SL, TP1, TP2, RR |
| T12 | prix hors zone rejeté |

**Statut : écrits mais NON EXÉCUTÉS.** Ils nécessitent MT5.

---

## 6. Backtest

**NON RÉALISÉ.**

Aucune donnée BTCUSD du broker n'est disponible ici. Aucun chiffre de
performance n'est publié, ni win rate, ni profit factor, ni expectancy.

---

## 7. Limites restantes

| Limite | Impact |
|---|---|
| Order Block = heuristique « dernière bougie opposée » | pas la définition discrétionnaire |
| `structure` global, non historisé par barre | classification BOS/CHOCH approximative sur l'historique |
| `SMC_BreakFresh()` définie mais non utilisée | code mort, sans effet |
| Sweep cherché dans une fenêtre fixe | un sweep ancien est ignoré |
| Pas de test de redémarrage automatisé | vérification manuelle nécessaire |
| Variables globales du terminal pour la persistance | perdues si le terminal est réinstallé |
| Pas de test d'exécution réelle d'ordre | nécessite un compte démo |

---

## 8. Installation

```
1. Décompresser BTCUSD_SMC_PRO.zip dans
   MQL5\Indicators\   (le dossier Include doit rester à côté des .mq5)

2. MQL5\Scripts\BTCUSD_SMC_PRO\SMC_Tests.mq5
   (conserver la référence ../Include/)

3. MetaEditor : F7 sur
   - BTCUSD_SMC_PRO.mq5
   - BTCUSD_SMC_PRO_EA.mq5
   - Tests\SMC_Tests.mq5

4. Indicateur : glisser sur BTCUSD M5
5. EA : glisser sur BTCUSD M5, onglet Experts
6. Vérifier que le nom du symbole contient BTC (sinon l'EA refuse)
7. Tests : glisser SMC_Tests sur un graphique, lire le journal
```

### Desactiver l'EA

Trois niveaux, du plus doux au plus radical :

| Niveau | Action | Nouveaux trades | Gestion des positions | Protection journaliere |
|---|---|---|---|---|
| 1 | bouton `AUTO : ON/OFF` | bloques | **continue** | **active** |
| 2 | bouton Algo Trading de MT5 | bloques | arretee | arretee |
| 3 | retirer l'EA du graphique | bloques | arretee | arretee |

L'etat du bouton est conserve dans `SMC_AUTO_<symbole>` : un redemarrage
du terminal ne remet pas AUTO sur ON.

### Position des panneaux

Chaque panneau a son propre paramètre `InpPanelCorner` :

| Composant | Valeur par défaut |
|---|---|
| Indicateur | `SMC_TOP_LEFT` (haut gauche) |
| EA | `SMC_BOTTOM_LEFT` (bas gauche) |

Quatre choix : `SMC_TOP_LEFT`, `SMC_TOP_RIGHT`, `SMC_BOTTOM_LEFT`,
`SMC_BOTTOM_RIGHT`. Les coordonnées sont recalculées à chaque rafraîchissement,
donc le panneau suit le redimensionnement de la fenêtre.

---

## 9. Verdict

# COMPILÉ MAIS NON BACKTESTÉ

La compilation MetaEditor a produit **0 erreur** et 4 avertissements,
tous corrigés (paramètres masquant des variables globales).

Aucun backtest n'a été exécuté : aucune donnée BTCUSD du broker n'est
disponible dans l'environnement d'audit.

Aucune performance n'est donc annoncée. Le terme « rentable » ne peut
pas être employé.

Prochaine étape obligatoire : recompiler pour confirmer 0/0, lancer
`SMC_Tests` (13 PASS attendus), puis backtester 2 ans en M5 avec le
spread réel du broker.
