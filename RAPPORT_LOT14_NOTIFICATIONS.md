# LOT 14 — NOTIFICATIONS FLOTTANTES (HEADS-UP) GOLD SNIPER PRO

Version livrée : **2.3.0 (code 20)** — build de test.
**412 tests, 0 échec** · lint **0 erreur, 13 avertissements** · `assembleDebug` OK.

Aucun changement au moteur de trading, au RiskGate, aux calculs SL/TP, aux notifications
persistantes du service. Les signaux refusés restent refusés.

---

## 1. Diagnostic : pourquoi les alertes ne « flottaient » pas

| Constat | Détail |
|---|---|
| Canal `signaux_trading` | déjà `IMPORTANCE_HIGH` — les signaux trade étaient corrects |
| **Canal `analyse_directionnelle`** | **`IMPORTANCE_DEFAULT`** → **aucune bannière flottante** pour BUY/SELL POTENTIEL, CONFIRMÉ, AUTORISÉ et RISQUE REFUSÉ |
| Son / vibration | jamais définis explicitement sur le canal analyse |
| Verrouillage | visibilité par défaut (contenu masqué) |

C'était donc un problème de **canal**, pas de code de publication. Android n'affiche une
bannière flottante que si le canal est en importance haute (ou « Urgent »).

## 2. Correction

Nouveau canal **`alertes_trading_v2`** — « Alertes de trading (flottantes) » :

- `IMPORTANCE_HIGH`
- son : sonnerie de notification par défaut, usage `USAGE_NOTIFICATION_EVENT`
- vibration : activée, motif `[0, 250, 150, 250]`
- `lockscreenVisibility = VISIBILITY_PUBLIC`
- badge activé

**Pourquoi un nouvel identifiant** : l'importance d'un canal existant ne peut **jamais** être
relevée par le code après sa création — seul l'utilisateur le peut dans Android. Réutiliser
`analyse_directionnelle` aurait laissé les installations existantes en `DEFAULT` : le bug serait
resté. C'est le point que la plupart des correctifs « ratés » oublient.

Les 5 événements (BUY/SELL POTENTIEL, BUY/SELL CONFIRMÉ, RISQUE REFUSÉ) sont routés sur ce
canal ; priorité `PRIORITY_HIGH` également posée pour Android 7 et antérieur.

Inchangés : `surveillance_marche` (service, `IMPORTANCE_LOW`, permanent) et `signaux_trading`
(signaux trade, `IMPORTANCE_HIGH`).

## 3. Ce qui est vérifié par les tests (412, 0 échec)

| Test | Vérification |
|---|---|
| `le_canal_flottant_est_en_importance_haute_avec_son_et_vibration` | importance HIGH, `sound != null`, `shouldVibrate()`, visibilité publique |
| `les_cinq_evenements_sortent_sur_le_canal_flottant` | les 5 événements publiés via `NotificationManager`, canal correct, priorité HIGH, pas de `FLAG_ONGOING_EVENT` |
| `deux_sens_differents_ne_se_remplacent_pas` | BUY et SELL ont des identifiants distincts (2 notifications) |
| `reposter_le_meme_evenement_ne_cree_pas_de_doublon` | republication = 1 seule notification (anti-doublon conservé) |
| `sans_permission_rien_n_est_publie` | permission refusée → `postAnalysis` renvoie `false`, rien n'est publié |
| `la_notification_du_service_reste_inchangee` | canal `surveillance_marche`, `FLAG_ONGOING_EVENT` intact |
| `every_alert_uses_the_analysis_channel` (mis à jour) | toutes les alertes sur le nouveau canal |
| `an_alert_is_published_with_no_screen_at_all` (mis à jour) | publication écran éteint toujours OK |

Les tests existants qui vérifiaient l'ancien canal ont été **mis à jour**, pas contournés :
c'est le comportement voulu qui change.

## 4. Premier plan / arrière-plan

La publication passe par `NotificationManagerCompat.notify`, identique dans les deux cas. Ce qui
change :

- **Premier plan** : la bannière s'affiche au-dessus de l'activité (Android ≥ 8), sauf si
  l'utilisateur a désactivé « Afficher en superposition » / « Pop on screen ».
- **Arrière-plan** : le service de surveillance est en avant-plan permanent, donc l'application
  n'est pas tuée ; la notification sort normalement. Sur certains constructeurs (Xiaomi, Huawei,
  Samsung), l'optimisation batterie peut retarder la publication : réglage à autoriser
  (voir § 6).

## 5. Permissions Android 13+

`POST_NOTIFICATIONS` est déjà déclarée dans le manifeste et vérifiée avant chaque publication
(`notificationsAllowed`). Si elle est refusée, `postAnalysis` renvoie `false` et l'échec est
tracé dans le journal — **aucune notification n'est publiée silencieusement**.

## 6. Procédure de test sur téléphone physique

1. Installer `GoldSniperPro-v2.3.0-lot14-heads-up.apk`.
2. Accepter la demande « Autoriser les notifications » (Android 13+). Si elle n'apparaît pas :
   Paramètres → Applications → GOLD SNIPER PRO → Notifications → activer.
3. **Vérifier le canal** : Paramètres → Applications → GOLD SNIPER PRO → Notifications →
   « Alertes de trading (flottantes) ». L'importance doit afficher **Urgent / Sonner**, et
   **« Afficher en superposition »** (ou « Pop on screen ») doit être **activée**.
4. Ouvrir l'app, lancer la surveillance, appuyer sur le bouton de **test BUY** puis **test SELL**.
   Attendu : bannière flottante + son + vibration, en premier plan.
5. Passer l'app en arrière-plan (bouton Accueil) et refaire le test depuis la notification de
   service si l'app le permet. Attendu : même bannière.
6. Verrouiller le téléphone : la notification doit apparaître sur l'écran de verrouillage
   (visibilité publique).
7. Vérifier le **RISQUE REFUSÉ** : la bannière doit s'afficher et le texte doit rester un refus
   (aucun déblocage de signal).

## 7. Si Android bloque encore les bannières : le réglage exact à regarder

Dans cet ordre — chacun suffit à supprimer la bannière alors que la notification reste dans la
barre d'état :

| # | Réglage | Où | Symptôme |
|---|---|---|---|
| 1 | **Importance du canal** ≠ Urgent | App → Notifications → Alertes de trading (flottantes) | notification muette, pas de bannière |
| 2 | **« Afficher en superposition » / « Pop on screen »** désactivé | même écran, sous le canal | son mais pas de bannière |
| 3 | **Ne pas déranger** actif | Paramètres → Son → Ne pas déranger | aucune bannière tant que le DND est actif, sauf si le canal y est autorisé |
| 4 | **Permission POST_NOTIFICATIONS** refusée | App → Notifications (interrupteur général) | rien du tout, échec tracé dans le journal |
| 5 | **Économiseur de batterie / optimisation** | Paramètres → Batterie → GOLD SNIPER PRO → « Sans restriction » | bannières retardées ou absentes en arrière-plan |
| 6 | Surcouche constructeur (MIUI, EMUI, One UI) | « Notifications flottantes », « Autostart », « Afficher en pop-up » | bannière supprimée par la surcouche même si Android est correct |

Je ne peux pas corriger ces réglages depuis l'application : ce sont des choix utilisateur
protégés par Android. Le code fait sa part (canal HIGH, son, vibration, visibilité publique) ;
le reste se règle sur le téléphone, et le tableau ci-dessus dit lequel.

## 8. Point d'honnêteté

- Le canal `analyse_directionnelle` reste présent mais **n'est plus utilisé**. Le supprimer
  effacerait d'éventuels réglages utilisateur ; je ne l'ai pas fait sans votre accord.
- L'APK livré est un **build de test** (`debug`), signé avec la clé de debug.
- Aucun test sur téléphone physique n'a été réalisé ici : je n'ai pas d'appareil. Les tests
  automatisés valident le canal et la publication, pas le rendu visuel — d'où la procédure § 6.

## 9. Fichiers

- `app/src/main/java/com/goldsniper/pro/notify/AppNotifications.kt` — canal `alertes_trading_v2`,
  son/vibration, routage des alertes.
- `app/src/test/java/com/goldsniper/pro/notify/HeadsUpChannelTest.kt` — 6 nouveaux tests.
- `GoldSniperPro-v2.3.0-lot14-heads-up.apk` — build de test.
