# AUDIT — NOTIFICATIONS BUY / SELL

Version livrée : **1.8.2** (`versionCode 11`) · Date : 26/11/2026
Symptôme signalé : **aucune notification BUY ou SELL depuis l'installation**.

---

## 1. Conclusion

**Un défaut bloquant, trois défauts secondaires.** Le moteur produisait bien des signaux, le
suivi d'état fonctionnait, le service publiait bien… mais l'application **ne demandait jamais
la permission Android `POST_NOTIFICATIONS`**, sauf si l'utilisateur touchait le bouton de test.
Sur Android 13 et plus, cette permission est **refusée par défaut** : toutes les alertes
étaient donc supprimées, sans le moindre message.

Le second défaut explique pourquoi un test réussi n'aurait rien prouvé : **deux canaux de
notification différents** coexistaient, et le test utilisait celui qui n'était **pas** celui des
vraies alertes.

| # | Défaut | Gravité | État |
|---|---|---|---|
| D1 | Permission `POST_NOTIFICATIONS` jamais demandée hors du bouton de test | **Bloquant** | Corrigé |
| D2 | Canal de test (`gold_signals`) différent du canal des signaux (`signaux_trading`) | **Bloquant pour le diagnostic** | Corrigé |
| D3 | Test générique, sans BUY/SELL, sans mention TEST, non distinct des vraies alertes | Majeur | Corrigé |
| D4 | Échec de publication invisible : booléen de retour ignoré, aucune trace | Majeur | Corrigé |
| D5 | Événement non émis (données périmées, cotation absente) sans motif enregistré | Majeur | Corrigé |
| D6 | Un signal peut être renotifié après mort du processus (ancrage en mémoire) | Mineur | Documenté |

---

## 2. Chaîne vérifiée, composant par composant

| Étape | Verdict | Preuve |
|---|---|---|
| `SignalEngine` génère BUY/SELL | **OK** | 355 signaux sur un an de données (lot 8.2) ; tests `SignalEngineTest` |
| `SignalTracker` détecte les changements d'état | **OK** | `SignalPipelineTest`, `AppNotificationsTest.journalAndNotificationAgreeOnEveryMilestone` |
| `MarketWatchRuntime` transmet au service | **OK** | un seul pipeline pour tout le processus, `runtime.signalState` collecté par le service |
| `MarketWatchService` publie | **OK techniquement**, mais **bloqué par D1** | `postTradeEvent` renvoyait `false`, personne ne le lisait |
| `TradeEventPolicy` filtre | **OK**, mais silencieux (D5) | 3 tests de fraîcheur existants |
| Canal et importance | **OK** : `signaux_trading`, `IMPORTANCE_HIGH` | `AppNotifications.kt:50` |
| Permission Android | **DÉFAUT D1** | `MainActivity` : lanceur utilisé uniquement dans `onTestNotifications` |
| Service en arrière-plan | **OK** : `specialUse` + `START_STICKY` + diagnostic d'arrêt | `MarketWatchServiceTest` (6 tests) |
| Déduplication | **OK** : identifiant stable par signal + type | `theSameEventReplacesItsNotificationInsteadOfStacking` |

### Ce qui n'était **pas** en cause

- le moteur : il produit des signaux (mesuré : ~1 par jour sur XAUUSD M5, ce qui est peu — un
  utilisateur peut légitimement n'en voir aucun sur 24 h) ;
- la déduplication : un doublon ne crée pas d'alerte supplémentaire ;
- le service : il démarre, se maintient et se signale correctement ;
- les canaux de notification : ils existent et sont en importance haute.

### Cause probable exacte, dans l'ordre

1. installation sur Android 13+ → permission jamais demandée → **aucune alerte possible** ;
2. même si l'utilisateur avait touché « tester », le test partait sur `gold_signals` : un succès
   ne prouvait rien sur `signaux_trading` ;
3. si le service n'était pas démarré (bouton DÉMARRER), aucune analyse en arrière-plan ;
4. enfin, la rareté réelle des signaux (0,97/jour) rend l'absence d'alerte sur quelques heures
   normale.

---

## 3. Corrections apportées

### D1 — demande de permission

- Demande **automatique** au premier affichage, une seule fois par lancement
  (`NotificationPermission.shouldRequest`), et **de nouveau** au démarrage du service si elle
  manque encore.
- La décision est isolée dans un objet pur, testé sur 5 cas (SDK 32, 33, 34, déjà accordée,
  déjà demandée).

### D2 — un seul canal

- Le canal `gold_signals` et le code de test de `MainActivity` sont **supprimés**.
- `AppNotifications.ensureChannels` devient la seule source des canaux, appelée au démarrage
  de l'activité **et** du service.

### D3 — deux boutons de test explicites

Écran **Diagno** → section « SERVICE ET NOTIFICATIONS » :

- **TESTER NOTIFICATION BUY** ;
- **TESTER NOTIFICATION SELL**.

Titre : « TEST BUY — aucune alerte réelle ». Corps : « Cette notification vérifie que le canal
« Signaux de trading » est autorisé… Elle ne correspond à aucun signal : rien n'est enregistré
dans le journal, aucun niveau n'est à recopier sur MT5. » Identifiants réservés (9001 / 9002),
donc **jamais confondus** avec un vrai signal (2000+), et aucune écriture en base.

### D4 / D5 — diagnostics

Nouvelle trace `NotificationLog` (StateFlow) affichée dans l'écran Diagnostic :

| Ligne | Contenu |
|---|---|
| Dernier signal calculé | sens, symbole, bougie, score |
| Dernier événement du suivi | `NEW_SIGNAL BUY`, `TP1 BUY`… |
| Dernière notification BUY | horodatée, ou « Aucune » |
| Dernière notification SELL | horodatée, ou « Aucune » |
| Dernier test | horodaté, séparé des vrais signaux |
| Dernière erreur de notification | motif exact (`POST_NOTIFICATIONS refusée`, exception…) |
| Événements non émis | compteur + motif (`données périmées`, `aucune cotation reçue`) |
| Service / permission | état explicite, avec la conséquence en rouge |

Une alerte bloquée laisse donc désormais une trace, au lieu d'un silence.

### D6 — limite documentée

`TradeEventPolicy.seed()` s'appuie sur un statut gardé **en mémoire** par le runtime. Après une
mort du processus, le statut repart à zéro et le signal en cours peut être re-notifié une fois
comme « nouveau signal ». Ce n'est pas la cause du symptôme (aucune alerte n'était publiée),
mais c'est une limite réelle : elle est signalée ici et laissée pour un lot dédié, car la
corriger demande de relire le journal en base au démarrage du service.

---

## 4. Tests ajoutés (19 nouveaux, 228 au total, 0 échec)

| Test | Ce qu'il vérifie |
|---|---|
| `buySignalProducesABuyNotification` | génération BUY → notification BUY, tracée côté BUY |
| `sellSignalProducesASellNotification` | génération SELL → notification SELL, tracée côté SELL |
| `aDuplicateSignalDoesNotProduceASecondNotification` | doublon → aucune notification supplémentaire |
| `journalAndNotificationAgreeOnEveryMilestone` (existant) | entrée, TP1, TP2, TP3 → statut du journal identique |
| `expirationAndInvalidationAreNotifiedWithTheRealPrice` (existant) | expiration notifiée, avec le prix réel |
| `aStoppedServiceCannotPromiseAnyAlert` | service arrêté → aucun événement, motif « aucun signal suivi » |
| `aBlockedNotificationIsNowVisibleInTheLog` | permission refusée → erreur tracée, aucune alerte annoncée |
| `testNotificationsAreLabelledTestAndUseTheSignalChannel` | TEST sur le canal des vraies alertes, jamais compté comme signal |
| `testNotificationIdsNeverCollideWithRealSignals` | 9001/9002 hors de la plage 2000+ |
| `deniedPermissionBlocksTheTestNotificationToo` | test refusé proprement, sans crash |
| `NotificationPermissionTest` (5 tests) | demande unique, Android 13+, jamais deux fois par lancement |
| `NotificationLogTest` (6 tests) | BUY/SELL séparés, échec ≠ envoi, tests séparés, compteur d'événements non émis |

Aucun signal réel n'est fabriqué pour les tests : les fixtures existantes servent de bougies et
les notifications de test portent explicitement « TEST ».

---

## 5. Ce qui n'a pas changé

- Règles d'entrée du moteur : **inchangées** (v1.8.1 → v1.8.2, aucun réglage touché).
- Risque : 0,25 USD maximum, aucun lot forcé, aucun martingale.
- Aucun ordre MT5, aucune exécution automatique.
- Sortie active : TP fixe 1R.
- Le service reste démarré **uniquement** par une action explicite de l'utilisateur.

---

## 6. Ce que l'utilisateur doit vérifier sur son téléphone

1. Ouvrir **Diagno** : la ligne « Notifications » doit être verte. Si elle est rouge, appuyer
   sur les boutons de test : Android affichera la demande de permission.
2. Vérifier dans les réglages Android → Applications → Gold Sniper Pro → Notifications, que la
   catégorie « **Signaux de trading** » est activée (et pas seulement « Surveillance du marché »).
3. Démarrer le service depuis l'accueil : sans lui, l'analyse s'arrête quand l'écran se ferme.
4. Désactiver l'optimisation de batterie pour l'application (bouton dans Diagnostic).
5. Lire « Dernier signal calculé » : s'il est vide après plusieurs heures de service actif,
   c'est que le marché n'a produit aucun signal conforme — c'est le comportement attendu
   (≈ 1 signal par jour, et seulement si tous les filtres passent).

---

## 7. Limites restantes

1. **Aucun essai sur téléphone réel** dans ce lot : les tests sont JVM et Robolectric. Le
   comportement exact du constructeur (MIUI, EMUI…) reste à constater.
2. Les tests ne prouvent pas l'affichage à l'écran : ils prouvent la publication au
   `NotificationManager`, la permission, le canal, l'identifiant et la déduplication.
3. D6 (re-notification possible après mort du processus) subsiste.
4. La fréquence réelle des signaux (≈ 1/jour) reste faible : c'est un choix de filtres, pas un
   défaut de notification. Le lot 8.3 (structure de marché) visait justement à l'augmenter — il
   est **en pause**, non livré.

---

## 8. Livrables

| Livrable | Emplacement |
|---|---|
| Ce rapport | `RAPPORT_AUDIT_NOTIFICATIONS.md` |
| Code source | `GoldSniperPro_Android_Source_v1.8.2.zip` |
| APK | `GoldSniperPro-v1.8.2-debug.apk` |
| Tests | 228 tests, 0 échec (+19) |
