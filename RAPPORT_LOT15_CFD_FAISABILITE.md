# LOT 15 — RAPPORT DE FAISABILITÉ : 9 INSTRUMENTS CFD SYNTHÉTIQUES MT5
## Aucune modification de production n'a été faite. Document de décision uniquement.

---

## 1. Verdict

**Faisable sur l'architecture. Bloqué sur les données.** Trois entrées manquent, et sans elles
tout chiffre produit serait inventé :

1. Les **spécifications contractuelles** réelles (9 instruments × 8 champs).
2. Les **historiques de cotations** réels (M1 au minimum, 6–12 mois par instrument).
3. Les **symboles techniques exacts** tels que MT5 les nomme (pas les noms affichés).

Tant que ces trois points ne sont pas fournis, je peux écrire la structure, pas les paramètres.

---

## 2. Ce que j'ai vérifié moi-même (mesure, pas supposition)

| Test | Résultat |
|---|---|
| `active_symbols` (API publique Deriv, endpoint utilisé par l'app) | **95 symboles, 0 synthétique** |
| Recherche « Boom », « Crash », « Volatility », « Step » dans les noms retournés | **aucun résultat** |
| `product_type: "mt5"` sur l'API publique | **rejeté** (`InputValidationFailed`) |
| `contracts_for: "R_50"` sur l'API publique | **rejeté** (schéma options, pas MT5) |

**Conclusion mesurée** : les instruments que vous voyez dans MT5 ne sont **pas** joignables par
l'API publique que l'application utilise aujourd'hui. Leur flux ne peut venir que de **MT5
lui-même**. C'est une contrainte d'architecture majeure, pas un détail.

---

## 3. Les 9 instruments : noms affichés vs symboles techniques

Les noms que vous avez relevés sont des **noms d'affichage**. MT5 utilise en interne des codes
courts. Ceux ci-dessous sont des **hypothèses usuelles chez Deriv** — **non vérifiées sur votre
compte**, donc à confirmer avant tout usage :

| # | Nom affiché (confirmé par vous) | Symbole technique probable | Vérifié ? |
|---|---|---|---|
| 1 | Boom 1000 Index | `BOOM1000` | ❌ à confirmer |
| 2 | Crash 1000 Index | `CRASH1000` | ❌ à confirmer |
| 3 | Boom 500 Index | `BOOM500` | ❌ à confirmer |
| 4 | Crash 500 Index | `CRASH500` | ❌ à confirmer |
| 5 | Volatility 10 Index | `R_10` | ❌ à confirmer |
| 6 | Volatility 25 Index | `R_25` | ❌ à confirmer |
| 7 | Volatility 50 Index | `R_50` | ❌ à confirmer |
| 8 | Volatility 75 Index | `R_75` | ❌ à confirmer |
| 9 | Volatility 100 Index | `R_100` | ❌ à confirmer |
| — | Step Index (visible, sans cotations) | `stpRNG` (hypothèse) | ❌ hors périmètre |

**Comment lever le doute en 2 minutes, sans me donner vos identifiants** : dans MT5, clic droit
sur le symbole dans « Observation du marché » → **Spécification**. La première ligne affiche le
nom technique exact. Une capture d'écran suffit.

---

## 4. Données manquantes : la liste exacte

### 4.1 Spécifications (par instrument — 8 champs obligatoires)

À relever dans la fenêtre **Spécification** de MT5, pour **chacun des 9** :

| Champ MT5 | Pourquoi il est indispensable |
|---|---|
| Taille du contrat (Contract size) | convertit un prix en valeur monétaire |
| Volume minimum (Volume min) | détermine le risque incompressible |
| Pas de volume (Volume step) | granularité réelle du lot |
| Taille du tick (Tick size) | précision de cotation et arrondis SL/TP |
| Valeur du tick (Tick value) | **cœur du calcul de risque** |
| Commission (aller-retour) | coût fixe par position |
| Spread (typique / actuel) | coût variable, à mesurer sur vos cotations |
| Devise de marge + levier | marge exigée pour ouvrir la position |

**Point d'alerte à 50 USD** : avec 0,50 USD de risque maximum, il faut vérifier que
`volume min × tick value × distance SL` reste **sous 0,50 USD**. Sur GOLD, ce calcul a déjà
conclu « non finançable » (LOT 13). Il est probable que le même verdict tombe sur plusieurs
indices — **c'est précisément ce que les spécifications permettront de trancher**, et je ne le
présumerai pas.

### 4.2 Historiques (par instrument × timeframe)

| Donnée | Volume demandé |
|---|---|
| Barres M1 | 6 à 12 mois par instrument |
| Barres M5 / M15 | idem (ou recalculées depuis M1) |
| Ticks (au moins 2 semaines) | pour mesurer le spread réel et les spikes |
| Fuseau des horodatages MT5 | souvent UTC+2/+3 serveur — à confirmer, sinon les sessions sont décalées |

### 4.3 Ce qu'il ne faut PAS me donner

Vos identifiants MT5, mot de passe investisseur, numéro de compte, token API. Aucun n'est
nécessaire avec les méthodes ci-dessous.

---

## 5. Trois méthodes de récupération — sans identifiants

| Méthode | Ce qu'elle donne | Effort | Risque |
|---|---|---|---|
| **A. Export CSV manuel** (MT5 → F2 Historique → Exporter) | Barres OHLC par timeframe | Faible, mais manuel et limité en profondeur | Nul |
| **B. Script Python `MetaTrader5`** exécuté **par vous** (Windows/VPS avec votre terminal) | `symbol_info()` = toutes les specs, `copy_rates_range()` = historiques, `copy_ticks_range()` = ticks + spread | Moyen : vous lancez un script, il écrit des CSV que vous me transmettez | Nul : je ne vois jamais vos accès |
| **C. API publique Deriv** | — | — | **Impossible** : mesure du § 2 |

**Recommandation : méthode B**, avec A en secours. C'est la seule qui donne les 8 champs de
spécification en une passe, sans ambiguïté et sans copie manuelle.

---

## 6. Architecture extensible proposée (conception, pas encore de code)

```
domain/instrument/
  InstrumentSpec.kt      // contractSize, volumeMin/Step/Max, tickSize/Value,
                         // commission, leverage, currency  — champs nullables
                         // tant qu'ils ne sont pas VÉRIFIÉS
  InstrumentKind.kt      // GOLD, VOLATILITY, BOOM, CRASH, STEP, UNKNOWN
  InstrumentRegistry.kt  // ne charge QUE les instruments dont la spec est complète
                         // et dont l'historique a été validé (checksum + nb de barres)

marketdata/
  HistoryStore.kt        // table (symbol, timeframe, ts, o,h,l,c, volume)
                         //   → historiques INDÉPENDANTS par instrument
  CsvImporter.kt         // import contrôlé : refuse un fichier dont les specs manquent
  SpecImporter.kt        // import des 8 champs, avec horodatage de la vérification

analysis/
  AnalysisProfile.kt     // paramètres PROPRES à chaque instrument
                         //   (indicateurs, ATR, multiplicateurs SL/TP, seuils de score)
                         //   GOLD garde le sien, inchangé
  AnalyzerFactory.kt     // un analyseur par profil ; aucun héritage depuis GOLD

risk/
  InstrumentRiskGate.kt  // budget 0,50 USD × instrument, jamais partagé
                         //   refuse si volumeMin forcé dépasse le budget

journal/
  SignalJournal          // clé = (symbol, timeframe) → statistiques séparées
```

Trois garde-fous structurels :

1. **`InstrumentRegistry` refuse un instrument sans specs vérifiées** — impossible d'activer un
   indice par accident.
2. **`AnalyzerFactory` n'a aucun héritage depuis GOLD** : copier les paramètres demanderait un
   acte explicite, pas un oubli.
3. **Un RiskGate par instrument** : deux instruments ne peuvent pas consommer le même budget.

La sélection GOLD semaine / CFD week-end du LOT 15 est déjà prête à recevoir
`verifiedVolatility` — aujourd'hui vide, elle le restera jusqu'à validation.

---

## 7. Attention technique sur ces instruments (à ne pas sous-estimer)

- **Volatility 10/25/50/75/100** : volatilité **constante par construction**. Un ATR qui sert à
  calibrer des SL sur GOLD (volatilité variable) n'a pas le même sens ici.
- **Boom / Crash** : générateurs à **spikes asymétriques** (Boom spike à la hausse, Crash à la
  baisse, à probabilité fixée). Une stratégie de suivi de tendance ou de retour à la moyenne peut
  y produire des résultats **structurellement biaisés** — pas seulement « moins bons ».
- **Conséquence** : la validité des signaux doit être étudiée **par instrument**, sur données
  réelles, avec découpage entraînement/validation. C'est le LOT 18, et il peut conclure
  « aucun avantage statistique », ce qui est un résultat acceptable.

---

## 8. Plan proposé

| Lot | Contenu | Bloqué par |
|---|---|---|
| **16** | Import des specs + `InstrumentRegistry` + refus si incomplet | vos spécifications |
| **17** | Import des historiques + `HistoryStore` + contrôles d'intégrité | vos CSV |
| **18** | Étude de validité des signaux, instrument par instrument | lots 16–17 |
| **19** | `InstrumentRiskGate` : 0,50 USD par instrument, refus si volume min trop cher | lot 16 |
| **20** | UI + notifications (instrument, timeframe, état) | lot 19 |
| **21** | Validation bout-en-bout + APK | lots 18–20 |

---

## 9. Ce que je ne ferai pas

- Inventer un symbole, une spec ou une cotation.
- Copier les paramètres GOLD sur un indice synthétique.
- Émettre un signal exécutable sur un instrument non vérifié.
- Toucher aux règles GOLD existantes sans votre autorisation écrite.
- Annoncer une rentabilité : elle exige une validation statistique indépendante, hors de ma
  portée ici.

**Décision attendue de vous** : fournir les spécifications (capture d'écran suffit) et un
historique M1 par instrument — ou m'autoriser à écrire d'abord les lots 16–17 avec des données
de test synthétiques **clairement marquées comme telles**, l'activation restant impossible.
