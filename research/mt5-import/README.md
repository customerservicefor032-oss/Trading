# Import des données MT5 — mode d'emploi

Environnement de recherche séparé. Aucun fichier de GoldSniperPro n'est touché.

---

## 1. La vérité sur Android

**L'application MT5 pour Android n'exporte pas l'historique des prix.** Elle permet
de trader, de consulter les graphiques et l'historique de vos transactions, mais il
n'existe aucune fonction « exporter les bougies en CSV ». Ce n'est pas un réglage
caché : la fonction n'existe pas dans l'application mobile.

Trois conséquences pratiques :

- Vous ne pouvez pas produire un fichier de bougies depuis le téléphone seul.
- Les captures d'écran de graphiques ne sont pas des données exploitables.
- Il faut passer par un poste Windows (le vôtre, un VPS, ou un émulateur).

---

## 2. Méthode A — MT5 sur PC (la plus simple)

1. Téléchargez le terminal MT5 depuis le site de Weltrade (version de votre broker,
   pas la version générique : elle contient les bons serveurs).
2. Connectez-vous avec **le même compte** : numéro, mot de passe, serveur.
3. **Avant tout** : Outils → Options → Graphiques → « Nombre maximum de barres
   dans le graphique » = **illimité**. Sinon MT5 ne conserve que quelques milliers
   de bougies et l'export sera tronqué sans avertissement.
4. Ouvrez le graphique **XAUUSD** et **chaque unité de temps** dont vous avez besoin
   (M5, M15, H1, H4). Faites défiler vers le passé jusqu'à ce que l'historique
   s'arrête : c'est ce défilement qui déclenche le téléchargement depuis le serveur.
5. Export : **Outils → Centre d'historique (F2)** → sélectionnez XAUUSD →
   sélectionnez l'unité de temps → bouton **Exporter** → choisissez le CSV.
   Variante : clic droit sur le graphique → **Enregistrer sous** → CSV
   (n'exporte que les barres chargées à l'écran).
6. Recommencez pour M5, M15, H1 et H4. Un fichier par unité de temps.

Le fichier produit ressemble à ceci, séparé par des **tabulations** :

```
<DATE>  <TIME>  <OPEN>   <HIGH>   <LOW>    <CLOSE>  <TICKVOL>  <VOL>  <SPREAD>
2026.01.08  08:15  4421.16  4428.33  4418.71  4426.13  100  0  25
```

Les colonnes sont séparées par une **tabulation** (affichée ici par des espaces).
Le format exact est : `date`, `heure`, `open`, `high`, `low`, `close`, `tick volume`,
`volume réel`, `spread en points`.

**Attention : ces horodatages sont en heure serveur, pas en UTC.** C'est le point
qui fausse silencieusement toutes les analyses de session si on l'ignore.

7. Transférez les fichiers sur la machine qui exécute l'import (courriel, Drive, USB).

---

## 3. Méthode B — script Python (recommandée)

Elle donne **les données en UTC** et **les spécifications du symbole** en une passe,
ce qui supprime le problème de fuseau.

Sur un Windows avec MT5 installé et connecté :

```bash
pip install MetaTrader5 pandas
python research/mt5-import/mt5_export.py --symbol XAUUSD --start 2021-01-01
```

Produit :

| Fichier | Contenu |
|---|---|
| `XAUUSD_M5.csv` … `XAUUSD_H4.csv` | bougies, horodatage **UTC** |
| `XAUUSD_specs.json` | taille du contrat, volumes, tick, marge, levier |
| `XAUUSD_account.json` | compte, levier, devise (mot de passe retiré) |

Le paquet `MetaTrader5` **ne fonctionne que sous Windows**. Ni Android, ni Linux,
ni macOS directement.

---

## 4. Autres voies

| Voie | Quand l'utiliser | Réserve |
|---|---|---|
| **VPS Windows** | si vous n'avez pas de PC | souvent offert par le broker avec un compte approvisionné |
| **Wine / CrossOver** | Mac ou Linux | installation parfois capricieuse |
| **Support Weltrade** | si tout le reste échoue | demandez « historique XAUUSD M5/M15/H1/H4 depuis 2021 » + « spécifications du symbole » ; certains brokers refusent |
| **Winlator (Android)** | dernier recours | MT5 desktop dans un conteneur Windows sur le téléphone : lent, export de plusieurs années peu réaliste |
| **Dukascopy / HistData** | recoupement uniquement | **ce n'est pas le flux de votre broker** : spreads et horaires différents |

---

## 5. Trouver le décalage horaire du serveur

Trois façons, de la plus fiable à la moins fiable :

1. **Comparer une bougie.** Prenez une bougie de clôture hebdomadaire connue et
   comparez son horodatage dans le CSV avec le même instant en UTC. L'écart est
   le décalage.
2. **Regarder l'ouverture hebdomadaire.** Sur un serveur GMT+2 (hiver) / GMT+3
   (été), le marché de l'or ouvre le dimanche vers 23:00–00:00 heure serveur,
   soit 21:00–22:00 UTC. Si votre fichier montre une ouverture à 00:00, le serveur
   est probablement en GMT+2/+3.
3. **Horloge de l'Observateur du marché** comparée à l'heure UTC.

Le script `import.mjs` exige ce décalage en paramètre et **refuse de deviner**.
Il affiche ensuite les ouvertures hebdomadaires observées mois par mois : si
l'heure change en cours d'année, votre serveur applique un changement d'heure, et
un décalage fixe introduira une heure d'erreur sur une partie de l'historique.
Dans ce cas, découpez l'import par période ou utilisez la méthode B (UTC).

---

## 6. Importer et contrôler

```bash
node research/mt5-import/import.mjs \
  --file XAUUSD_M15.csv \
  --tf M15 \
  --symbol XAUUSD \
  --tz-offset 2 \
  --tz-name "GMT+2 hiver / GMT+3 été"
```

Le script :

- détecte le séparateur (tabulation, point-virgule, virgule) et l'en-tête ;
- lit les formats de date `AAAA.MM.JJ`, `AAAA-MM-JJ`, avec ou sans secondes ;
- gère la virgule décimale ;
- convertit en UTC ;
- **ne complète jamais une bougie manquante** ;
- conserve une copie immuable du fichier brut et son SHA-256 ;
- écrit un rapport de qualité en JSON et en Markdown.

Sorties dans `out/` :

| Fichier | Contenu |
|---|---|
| `raw/<symbole>-<tf>-<hash>.csv` | copie brute, jamais modifiée |
| `<symbole>-<tf>-<hash>.json.gz` | série normalisée `[epoch, o, h, l, c]` en UTC |
| `<symbole>-<tf>-<hash>.quality.json` | rapport machine |
| `<symbole>-<tf>-<hash>.quality.md` | rapport lisible |
| `manifest.json` | registre : fichier, empreinte brute, empreinte normalisée, couverture, défauts |

### Contrôles effectués

| Contrôle | Ce qu'il révèle |
|---|---|
| doublons d'horodatage | lignes répétées à l'export |
| bougies hors grille | mauvais timeframe ou décalage non entier |
| OHLC incohérentes | high < low, mèches impossibles |
| bougies plates | périodes sans cotation |
| bougies non clôturées | dernière barre en formation |
| trous | week-ends, jours fériés, coupures de flux |
| couverture | part des bougies attendues réellement présentes |
| ouvertures hebdomadaires | fuseau réel et changement d'heure |
| spread | min, médiane, p95, max |

---

## 7. Spécifications du symbole

```bash
cp research/mt5-import/specs.template.json research/mt5-import/specs.json
# remplir avec les valeurs lues dans MT5
node research/mt5-import/check-specs.mjs research/mt5-import/specs.json --stop 13.13
```

`check-specs.mjs` **refuse de calculer un lot** tant qu'un champ obligatoire est
vide. Il contrôle aussi la cohérence entre taille du contrat et valeur du tick :
un écart signale une erreur de saisie.

### Où trouver chaque valeur

MT5 → Observateur du marché → clic droit sur **XAUUSD** → **Spécification** :

| Champ | Libellé MT5 |
|---|---|
| Taille du contrat | Contract size |
| Volume minimum | Volume min |
| Volume maximum | Volume max |
| Pas de volume | Volume step |
| Décimales | Digits |
| Taille du tick | Tick size |
| Valeur du tick | Tick value |
| Marge initiale | Margin initial |
| Niveau de stop | Stops level |
| Swap | Swap long / Swap short |

Hors MT5 :

| Champ | Où |
|---|---|
| Commission | espace client Weltrade, fiche du type de compte |
| Levier | fiche du compte, ou MT5 → Navigateur → clic droit sur le compte |
| Spread réel | colonne « Spread » de l'Observateur du marché, en session active |

**Je ne remplirai aucune de ces valeurs à votre place.** Elles dépendent de votre
contrat Weltrade, pas d'une norme.

---

## 8. Fixture de test

`fixtures/FIXTURE-XAUUSD-M15.csv` est un **fichier de test**, pas une donnée de
marché. Il a été fabriqué à partir d'une série publique pour vérifier que le
lecteur détecte bien un doublon et un trou. Il porte volontairement deux défauts.
Ne l'utilisez jamais dans une recherche.

```bash
node research/mt5-import/import.mjs \
  --file research/mt5-import/fixtures/FIXTURE-XAUUSD-M15.csv \
  --tf M15 --symbol XAUUSD --tz-offset 2
```

Résultat attendu : `1 doublon`, `23 trous`, verdict **À CORRIGER**.

---

## 9. Ordre de travail

1. Exporter M5, M15, H1, H4 (méthode A ou B).
2. Importer chaque fichier, lire le rapport de qualité.
3. Corriger les défauts à la source (réexporter), **jamais en fabriquant des bougies**.
4. Remplir la fiche de spécifications.
5. Vérifier que `check-specs.mjs` passe au vert.
6. Seulement ensuite, un backtest peut être envisagé.

Aucun backtest ne sera lancé avant que ces cinq étapes soient validées.
