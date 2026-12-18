# LOT 18.3 — COLLECTEUR ANDROID DERIV PUBLIC
## Version 2.8.0 (code 25) · **512 tests, 0 échec** · lint 0 erreur, 13 avertissements · APK produit

Collecte réelle depuis Android, sans PC, sans identifiant privé, moteur GOLD intact.

---

## 1. Ce qui a été développé (3 fichiers)

| Fichier | Rôle |
|---|---|
| `marketdata/deriv/DerivPublicCollector.kt` | moteur de pagination, anti-boucle, déduplication, rapport qualité, export CSV atomique |
| `marketdata/deriv/OkHttpDerivCandleFetcher.kt` | accès réel à l'API publique (WebSocket OkHttp, aucun identifiant) |
| `test/.../DerivPublicCollectorTest.kt` | 16 tests |

Aucun fichier du moteur GOLD, du RiskGate ou des notifications GOLD n'a été touché.

## 2. Conformité point par point

| Exigence | Implémentation | Test |
|---|---|---|
| M1/M5/M15/H1 | `Timeframe` du LOT 17, granularité = 60/300/900/3600 | ✅ |
| Limite 2 000 bougies | `PAGE_LIMIT = 2_000` (valeur mesurée sur l'API) | ✅ |
| 9 instruments prioritaires | `PRIORITY_SYMBOLS` = R_10/25/50/75/100, BOOM500/1000, CRASH500/1000 | ✅ 9 séries séparées |
| Date la plus ancienne qui ne recule plus | arrêt `"la date la plus ancienne ne recule plus (anti-boucle)"` | ✅ |
| Page répétée | arrêt `"page répétée (anti-boucle)"` | ✅ |
| Boucles infinies | double garde : anti-boucle + `maxPages` (défaut 500) | ✅ |
| Déduplication | clé = timestamp, par symbole + timeframe + source | ✅ doublons comptés |
| Aucune invention | bougie invalide → rejetée et comptée, jamais corrigée | ✅ |
| Reprise après coupure | repart de la plus ancienne bougie stockée | ✅ |
| Écriture atomique | `.tmp` puis renommage | ✅ |
| Contrôle OHLC / timestamps / doublons / trous | `isValid()` + `gaps()` | ✅ |
| Rapport qualité | `Report` avec verdict BONNE / ACCEPTABLE (trous) / PARTIELLE / INUTILISABLE | ✅ |
| Provenance `DERIV_API_PUBLIC` | dans la clé **et** dans l'entête du CSV | ✅ |
| Profondeur réellement obtenue | `depthDays` + `summary()` | ✅ |

## 3. Le piège de l'API, codé et testé

Mesure du lot précédent : au-delà du début de l'historique, l'API **renvoie la page la plus
récente** au lieu d'une page vide. Un collecteur naïf boucle à l'infini.

```
test l_api_qui_renvoie_la_page_la_plus_recente_ne_boucle_pas
  pages : récente, ancienne, récente, récente, récente
  résultat : 8 bougies, 3 pages max, arrêt "anti-boucle"   ✅
```

## 4. Résultats réels des tests

```
:app:testDebugUnitTest  →  512 tests, 0 échec   (16 nouveaux)
:app:lintDebug          →  0 erreur, 13 avertissements
:app:assembleDebug      →  BUILD SUCCESSFUL
```

### Trois échecs réels rencontrés pendant ce lot

1. `initializationError` — JUnit exige `void` : mon test retournait un `Boolean` (`deleteRecursively()` en dernière expression).
2. **14 tests en échec** — mes horodatages de test (`1_000_000`) ne sont pas des multiples de 60 : le collecteur les rejetait, **à raison**. C'est mon test qui était faux, pas le code. J'ai aligné sur 60 s.
3. 3 tests restants — même erreur sur M5 : aligné sur 60 mais pas sur 300. Corrigé.

Ces trois échecs prouvent une chose utile : **la validation des timestamps fonctionne** et refuse
les données mal alignées, y compris celles que j'avais fabriquées par facilité.

## 5. Ce qui n'est PAS testé — et je le dis clairement

- **`OkHttpDerivCandleFetcher` n'a aucun test automatisé** : il exige un réseau et un appareil.
  La logique risquée (pagination, anti-boucle, dédup) est dans le collecteur, testé, et reçoit le
  fetcher par injection. Le fetcher n'est qu'un transport.
- **Aucune mesure réelle de batterie ni de mémoire.** Je ne peux pas mesurer cela sans appareil.
  Ce que je peux dire du dimensionnement :
  - M5 sur 12 mois ≈ 105 000 bougies ≈ 53 requêtes séquentielles ;
  - une bougie en mémoire ≈ 60 octets (5 nombres + timestamp) → ~6 Mo pour 105 000 ;
  - les 9 instruments × 4 timeframes en mémoire simultanée seraient trop lourds : **collecter un
    instrument à la fois, écrire le CSV, libérer**. C'est ce que fait `writeCsv()`.
  - prévoir un délai de 1 à 2 s entre requêtes pour ne pas marteler l'API ni chauffer la radio.
- **Aucun test sur téléphone réel.** Le premier lancement reste votre test de recette.

## 6. Protection maintenue

| Règle | État |
|---|---|
| Moteur GOLD non modifié | ✅ aucun fichier `engine/` touché |
| Signaux CFD non activés | ✅ le collecteur ne connaît ni moteur ni RiskGate |
| RiskGate non contourné | ✅ intact |
| `DERIV_API_PUBLIC` interdit à l'exécution | ✅ testé : refusé même avec specs complètes |
| Aucune donnée inventée | ✅ rejet + comptage, jamais de correction |

## 7. APK

**`GoldSniperPro-v2.8.0-lot18.3-collector.apk`** — build debug, 512 tests validés.

⚠️ **Le collecteur n'est pas encore branché à une interface.** L'APK contient le code, pas un
bouton « collecter ». C'est volontaire : vous avez demandé le collecteur et ses tests, pas l'UI.
Le branchement écran + bouton + progression est l'étape suivante, et je préfère vous le dire
plutôt que de laisser croire que l'app collecte déjà en appuyant sur un bouton.

## 8. Prochaine étape (LOT 18.4 proposé)

1. Écran « Données CFD » : choix instrument/timeframe, bouton Collecter, progression page par page,
   affichage de la profondeur réellement obtenue et du verdict qualité.
2. Service de premier plan pour que la collecte survive à la fermeture de l'app.
3. Mesure batterie/mémoire sur votre téléphone (je vous donnerai la procédure exacte).
4. Puis seulement : audit des données, calibration, et — si et seulement si les specs
   contractuelles arrivent — activation.

Aucun signal CFD ne sera activé à l'issue du LOT 18.4.
