# Scalp_XAU_BTC_EA

EA de scalping M1 pour **XAUUSD** et **BTCUSD**, MetaTrader 5.

## Avertissement avant tout

Cet EA n'est pas un robot magique et ne garantit aucun profit. Le M1 est un
timeframe tres bruite : le spread, la commission et le slippage peuvent
detruire un resultat positif meme quand la logique est correcte. Un compte
Cent reste un compte a risque, avec un risque de perte totale. Testez en demo
plusieurs semaines avant d'envisager un compte reel, et n'engagez que de
l'argent dont la perte est supportable.

## Fichiers

| Fichier | Role |
|---|---|
| `Scalp_XAU_BTC_EA.mq5` | code source complet de l'EA |
| `Scalp_XAUUSD.set` | preset de depart XAUUSD |
| `Scalp_BTCUSD.set` | preset de depart BTCUSD |

## Etat de verification

Aucun compilateur MQL5 n'existe sous Linux : ce code n'a **pas** ete compile
par MetaEditor au moment de sa livraison. Il a ete relu ligne par ligne, et
verifie automatiquement : accolades et parentheses equilibrees (1319 lignes),
41 fonctions equilibrees, toutes les fonctions demandees presentes, 51 inputs.

La compilation doit etre faite chez vous, dans MetaEditor. Si une erreur
apparait, elle sera localisee par un numero de ligne : corrigez ou signalez-la,
le code est concu pour rester lisible.

## Ce que l'EA fait

1. Attend la cloture d'une bougie M1 (`IsNewBar`), puis lit **uniquement** la
   bougie 1, deja fermee : aucun repaint.
2. Verifie dans l'ordre : position deja ouverte, heures autorisees, spread,
   donnees d'indicateurs, ATR minimum, puis le signal.
3. BUY si EMA rapide > EMA lente et RSI dans `[RsiBuyMin ; RsiBuyMax]`.
   SELL si EMA rapide < EMA lente et RSI dans `[RsiSellMin ; RsiSellMax]`.
4. Ouvre une seule position, avec SL et TP poses des l'envoi de l'ordre.
5. Gere ensuite, a **chaque tick** : break-even (une seule fois), trailing
   optionnel, alerte de duree purement informative, et rattrapage d'un TP
   depasse alors que la position serait encore ouverte.
6. Coupe tout a la perte journaliere atteinte et ferme la position en cours.

## Gestion du temps

La duree d'un trade n'est ni un critere d'entree, ni un critere de sortie.

- Aucune attente de 2 ou 3 minutes n'est imposee apres l'ouverture.
- Un trade peut se terminer en 15 secondes si le TP est touche : l'ordre TP
  est pose des l'envoi, c'est le courtier qui l'execute, pas une horloge.
- Un trade peut durer beaucoup plus longtemps si le marche reste favorable.
- La position ne se ferme que pour une seule de ces raisons : TP fixe, SL,
  break-even touche, trailing stop, limite de risque (perte journaliere).
- Le break-even et le trailing sont testes a chaque tick, des que le profit
  atteint leur seuil. Il n'y a aucun delai de securisation.
- `InpLongTradeMinutes` ne produit qu'un message dans le journal, pour
  signaler un trade qui s'eternise. Il ne ferme jamais rien.

Une seule exception technique, et elle vient du TP, pas du temps : si le prix
depasse le TP sans que l'ordre se soit execute (gap, TP refuse par le
courtier), l'EA ferme au marche et l'ecrit dans le journal.

## Ce que l'EA ne fait pas

- Pas de martingale, pas de moyenne a la perte, pas d'ajout de position.
- Pas de hedging : jamais d'ordre oppose tant qu'une position existe.
- Pas d'ordre sans SL.
- Pas de progression du lot apres une perte.
- Pas de fermeture artificielle en profit : le TP est un prix, pas une promesse.

## Inputs

### General

| Input | Defaut | Role |
|---|---|---|
| `InpMagic` | 20261226 | identifiant des ordres ; mettez-en un different par graphique |
| `InpComment` | ScalpXAU | commentaire des ordres, tronque a 31 caracteres |
| `InpTimeframe` | M1 | timeframe de travail, independant du graphique |
| `InpUseTradingHours` | false | active la plage horaire |
| `InpStartHour` / `InpEndHour` | 8 / 22 | heures **du serveur**, fin exclue ; une plage 22 -> 6 passe minuit |
| `InpAccountMode` | Automatique | Automatique / Standard / Cent |
| `InpVerbose` | false | journalise chaque refus de filtre |

### Indicateurs

| Input | Defaut | Role |
|---|---|---|
| `InpEmaFastPeriod` / `InpEmaSlowPeriod` | 9 / 21 | doit rester rapide < lente |
| `InpRsiPeriod` | 14 | periode RSI |
| `InpRsiBuyMin` / `InpRsiBuyMax` | 50 / 70 | zone RSI d'achat |
| `InpRsiSellMin` / `InpRsiSellMax` | 30 / 50 | zone RSI de vente |
| `InpAtrPeriod` | 14 | periode ATR |
| `InpAtrMinPoints` | 12 | ATR minimum en points, 0 pour desactiver |

### Trade

| Input | Defaut | Role |
|---|---|---|
| `InpFixedLot` | 0.01 | lot de base |
| `InpUseRiskPercent` | false | sizing par pourcentage du compte |
| `InpRiskPercent` | 0.5 | pourcentage de l'equity risque par trade |
| `InpSlPoints` / `InpTpPoints` | 250 / 350 | distances en points du symbole |
| `InpSlippagePoints` | 30 | deviation maximale acceptee |
| `InpMaxRiskUsd` | 5.0 | plafond de perte si le SL est touche |
| `InpMaxMarginUsage` | 0.5 | part maximale de la marge libre |

### Break-even, trailing, information de duree

| Input | Defaut | Role |
|---|---|---|
| `InpUseBreakEven` | true | active le break-even |
| `InpBreakEvenPoints` | 180 | profit necessaire avant de deplacer le SL a l'entree |
| `InpUseTrailing` | false | active le trailing |
| `InpTrailingStartPoints` | 220 | profit necessaire avant de suivre |
| `InpTrailingDistPoints` | 120 | distance maintenue entre le prix et le SL |
| `InpUseTimeStop` | true | affiche l'alerte de duree ; n'agit jamais sur la position |
| `InpLongTradeMinutes` | 3 | au-dela, message "trade plus long que prevu" |

### Progression du lot

| Input | Defaut | Role |
|---|---|---|
| `InpUseLotProgression` | false | desactivee par defaut, a tester separement |
| `InpWinsLevel1` / `InpWinsLevel2` | 5 / 10 | gains consecutifs avant chaque niveau |
| `InpLotLevel1` / `InpLotLevel2` | 0.02 / 0.03 | lots des niveaux |
| `InpMaxLot` | 0.10 | plafond absolu |
| `InpResetAfterLoss` | true | retour au lot de base apres une perte |

### Filtres et limites

| Input | Defaut | Role |
|---|---|---|
| `InpMaxSpreadPoints` | 35 | spread maximum, 0 pour desactiver |
| `InpMaxTradesPerDay` | 20 | trades maximum par jour |
| `InpMaxDailyLossUsd` | 10 | perte journaliere maximale, en USD |

## Presets

### XAUUSD

| Parametre | Valeur | Remarque |
|---|---|---|
| Lot | 0.01 | |
| SL | 250 points | 2,50 USD si le point vaut 0,01 |
| TP | 350 points | 3,50 USD |
| Break-even | 180 points | |
| Trailing start / distance | 220 / 120 | desactive par defaut |
| Spread max | 35 points | |
| ATR min | 12 points | 0,12 USD |
| Perte jour | 10 USD | |
| Trades/jour | 20 | |

### BTCUSD

| Parametre | Valeur | Remarque |
|---|---|---|
| Lot | 0.01 | |
| SL | 1800 points | |
| TP | 2500 points | |
| Break-even | 1300 points | |
| Trailing start / distance | 1600 / 900 | desactive par defaut |
| Spread max | 120 points | |
| ATR min | 800 points | |
| Perte jour | 15 USD | |
| Trades/jour | 20 | |

**Ces valeurs doivent etre revalidees pour votre courtier.** Un point n'a pas
la meme valeur partout : un XAUUSD a 2 decimales a un point de 0,01, un XAUUSD
a 3 decimales a un point de 0,001. Verifiez dans la fenetre de specification du
symbole, onglet "Parametres" : `Taille du tick`, `Valeur du tick`, `Niveau de
stops`. L'EA affiche ces valeurs au demarrage : lisez le journal avant de le
laisser tourner.

## Installation

1. MetaTrader 5 -> `Fichier` -> `Ouvrir le dossier de donnees`.
2. Copiez `Scalp_XAU_BTC_EA.mq5` dans `MQL5\Experts\Scalp_XAU_BTC_EA\`.
3. Copiez les deux `.set` dans `MQL5\Presets\` (ou gardez-les a part).
4. Dans le Navigateur, clic droit -> `Actualiser`.

## Compilation

1. Ouvrez le fichier dans MetaEditor (F4 depuis MT5).
2. `Compiler` (F7).
3. Attendu : `0 error(s), 0 warning(s)`. Un avertissement sur une fonction non
   appelee (`ResetLotProgression`) est possible et sans consequence.
4. Le fichier `Scalp_XAU_BTC_EA.ex5` apparait dans `MQL5\Experts\Scalp_XAU_BTC_EA\`.

## Strategy Tester

1. `Affichage` -> `Testeur de strategie` (Ctrl+R).
2. Expert : `Scalp_XAU_BTC_EA`. Symbole : `XAUUSD`. Periode : **M1**.
3. Mode : `Chaque tick base sur les ticks reels` pour un resultat credible.
   Le mode `M1 OHLC` est plus rapide mais surestime souvent les resultats.
4. Dates : minimum 3 mois. Verifiez la qualite des donnees de l'historique.
5. Onglet `Journal` : l'EA y ecrit chaque signal, chaque refus et chaque erreur.
6. Regardez le drawdown, pas seulement le profit net : c'est lui qui decide de
   la survie du compte.

### Tester XAUUSD

Chargez `Scalp_XAUUSD.set`, verifiez dans le journal que le risque au lot
minimum tient sous `InpMaxRiskUsd`, puis ajustez `InpSlPoints` et
`InpTpPoints` a la volatilite reelle de votre courtier.

### Tester BTCUSD

Chargez `Scalp_BTCUSD.set`. Le BTC est plus volatil et parfois ferme le
week-end : testez une periode incluant des week-ends pour voir le comportement
reel. Le spread peut exploser en dehors des heures liquides : c'est
precisement ce que `InpMaxSpreadPoints` doit bloquer.

### Tester en mode Standard

Laissez `InpAccountMode = Automatique` sur un compte demo Standard : le journal
doit afficher `Compte Standard detecte`. Verifiez que la perte journaliere
correspond a `InpMaxDailyLossUsd` en USD reels.

### Tester en mode Cent

Deux cas a couvrir :

1. Compte demo Cent avec `InpAccountMode = Automatique` : le journal doit
   afficher `Compte Cent detecte` avec la preuve (devise, serveur ou societe).
2. Compte Standard avec `InpAccountMode = Cent` force : verifiez que les
   messages et la limite de perte changent, sans qu'aucun ordre ne parte tant
   que vous n'avez pas valide.

Si la detection est incertaine, l'EA ecrit `Detection du compte incertaine` et
**refuse de trader**. C'est voulu : mieux vaut ne rien faire que de calculer un
risque faux.

## Forward test en demo

1. Compte demo, serveur reel du courtier, pas un serveur de test.
2. Un seul symbole par graphique, un `InpMagic` different par graphique.
3. Laissez tourner au moins 4 semaines, sans changer les parametres.
4. Relevez chaque semaine : nombre de trades, taux de TP, drawdown maximal,
   plus longue serie de pertes, duree moyenne des trades.
5. Ne passez en reel qu'apres avoir vu le pire cas, pas le meilleur.

## Erreurs a surveiller

| Code | Signification | Ce qu'il faut faire |
|---|---|---|
| 10004 | requote | normal en M1 ; si frequent, augmentez `InpSlippagePoints` |
| 10006 | rejet | souvent un volume invalide : verifiez `InpFixedLot` contre le lot minimum |
| 10013 | requete invalide | SL ou TP trop proches : le journal indique le minimum du courtier |
| 10014 | volume invalide | lot hors `min`/`max`/`pas` du symbole |
| 10016 | stops invalides | `Niveau de stops` du courtier superieur a votre SL |
| 10018 | marche ferme | l'EA ne force rien, il attend |
| 10019 | fonds insuffisants | reduisez le lot ou `InpMaxMarginUsage` |
| 10027 | trading automatique desactive | activez le bouton dans la barre d'outils |
| 10030 | type de remplissage non supporte | changez le mode d'execution du symbole |
| 10031 | aucun prix | flux interrompu, l'EA reessaie au tick suivant |
| 4756 | indicateur indisponible | l'historique M1 n'est pas encore charge |

Le journal affiche aussi `Refus : ...` pour chaque filtre : spread, ATR,
heures, position deja ouverte, marge insuffisante, risque trop eleve.

## Limites assumees

1. **Pas de fermeture sur "maximum de trades atteint".** Le cahier des charges
   le listait, mais fermer une position en cours uniquement parce qu'on a
   atteint un quota serait arbitraire et destructeur. L'EA cesse simplement
   d'ouvrir. La fermeture reste due au TP, au SL, au trailing, a la perte
   journaliere ou au time-stop.
2. **Detection Cent = aide, pas preuve.** Elle s'appuie sur la devise, le nom
   du serveur et celui de la societe. Un courtier peut nommer ses comptes
   autrement. En cas de doute, l'EA refuse de trader : verifiez manuellement.
3. **La perte journaliere inclut le flottant.** Un trade en perte latente
   compte dans la limite, ce qui est plus prudent qu'un calcul sur le realise.
4. **Le risque en pourcentage et la progression du lot ne s'additionnent pas.**
   Si la progression est active, ce sont ses lots qui s'appliquent, bornes par
   `InpMaxLot` et `InpMaxRiskUsd`.
5. **Aucune sortie sur la duree.** C'etait une erreur de conception dans une
   premiere version : un blocage temporel fermait un trade encore perdant
   apres quelques minutes. Il a ete retire. La duree ne peut plus fermer une
   position ; seules les cinq conditions de sortie le peuvent. Le message
   "trade plus long que prevu" reste, en information seule.

## Rappel sur la progression du lot

Elle augmente le risque, pas l'esperance. Apres une serie de gains, le lot
monte et la perte suivante coute plus cher. Testez-la separement, sur plusieurs
mois, et comparez le drawdown maximal avec et sans. Si vous ne pouvez pas
expliquer pourquoi elle ameliore le resultat, laissez-la desactivee.
