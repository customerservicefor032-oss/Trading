# INSTALLATION — GoldSniperPro.mq5

Indicateur MetaTrader 5 pour XAUUSD. **Aucun ordre n'est envoyé.**

---

## 1. Prérequis

| Élément | Détail |
|---|---|
| Windows | MetaEditor n'existe que sous Windows |
| MetaTrader 5 | installé et connecté à un compte (démo suffit) |
| Symbole | XAUUSD, GOLD ou équivalent chez ton broker |
| Historique | au moins **300 bougies M5** téléchargées |

Pour charger l'historique : ouvre le graphique XAUUSD M5, appuie sur `Home` plusieurs fois
jusqu'à remonter loin, ou `Outils → Options → Graphiques → Nombre max de barres`.

---

## 2. Compilation dans MetaEditor

1. Dans MT5, appuie sur **F4** → MetaEditor s'ouvre.
2. Menu **Fichier → Ouvrir** → sélectionne `GoldSniperPro.mq5`.
   *Ou* copie le fichier dans `MQL5/Indicators/` (bouton droit sur *Indicateurs* dans le
   Navigateur → **Ouvrir le dossier**), puis rafraîchis (F5).
3. Appuie sur **F7** (ou bouton **Compiler**).
4. Regarde la fenêtre **Erreurs** en bas :

| Résultat | Signification |
|---|---|
| `0 errors, 0 warnings` | ✅ parfait |
| `0 errors, N warnings` | ✅ utilisable — lis les avertissements |
| `N errors` | ❌ envoie-moi le texte exact des erreurs |

5. Le fichier `GoldSniperPro.ex5` est créé à côté du `.mq5` dans `MQL5/Indicators/`.

---

## 3. Installation sur le graphique

1. Retourne dans MT5.
2. Navigateur → **Indicateurs** → clic droit → **Rafraîchir**.
3. Ouvre un graphique **XAUUSD en M5**.
4. Glisse `GoldSniperPro` sur le graphique, ou double-clic.
5. Onglet **Entrées** : vérifie le mode.

⚠️ **Le graphique doit être en M5** si `InpMode = M5_SCALPING`.
En cas d'écart, l'indicateur affiche un avertissement orange dans le tableau de bord.

---

## 4. Paramètres principaux

### Mode
| Paramètre | Valeur | Effet |
|---|---|---|
| `InpMode` | `GS_M5` | M5_SCALPING : confirmation M15, contexte H1, stop **1,2 ATR** |
| | `GS_M15` | M15_SCALPING : confirmation H1, contexte H4, stop **1,5 ATR** |

### Affichage
| Paramètre | Défaut | Effet |
|---|---|---|
| `InpShowPotential` | `true` | affiche aussi les signaux POTENTIEL |
| `InpPotentialMinScore` | `70` | score minimum pour dessiner un POTENTIEL |
| `InpShowLevels` | `true` | entrée / SL / TP sous la flèche |
| `InpShowDashboard` | `true` | tableau de bord en haut à gauche |

⚠️ `InpPotentialMinScore` est un **filtre d'affichage**, pas une règle de stratégie.
Dans la PWA, POTENTIEL signifie « direction trouvée + une condition manquante »,
sans seuil de score.

### Alertes
| Paramètre | Défaut | Effet |
|---|---|---|
| `InpAlertPopup` | `true` | fenêtre d'alerte MT5 |
| `InpAlertSound` | `true` | son `alert.wav` |
| `InpAlertPush` | `false` | notification sur le téléphone |

**Une seule alerte par bougie clôturée et par signal.** Aucune alerte sur une bougie en formation.

Pour les notifications push : MT5 → `Outils → Options → Notifications` → renseigne ton
MetaQuotes ID (visible dans l'app mobile MT5, onglet *Paramètres → Messages*).

### Fuseau serveur
| Paramètre | Défaut | Effet |
|---|---|---|
| `InpServerGmtOffsetHours` | `99` | `99` = décalage lu automatiquement |

Si la session New York s'affiche au mauvais moment, mets le décalage de ton broker
(2 pour GMT+2, 3 pour GMT+3).

---

## 5. Lecture du tableau de bord

```
GoldSniperPro  ·  SIGNAL CONFIRME — BUY
Score : 82 / 100   (seuil 70)
Session : New York
Structure OK  ·  Confirmation OK  ·  SMC OK
Mode : M5_SCALPING (1.2 ATR)
Toutes les conditions sont reunies.
```

| Ligne | Sens |
|---|---|
| État | `CONFIRME`, `POTENTIEL` ou `ATTENDRE` |
| Score | points du sens retenu, sur 100 |
| Session | New York / Londres / Asie / Fermé |
| Filtres | état des portes et du garde SMC |
| Dernière ligne | **la raison exacte** du refus |

---

## 6. Dépannage

| Symptôme | Cause probable | Solution |
|---|---|---|
| Aucune flèche | marché fermé, ou aucune condition remplie | lis la dernière ligne du tableau de bord |
| « Historique insuffisant » | moins de 60 bougies | charge l'historique M5 |
| « Indicateurs incomplets » | EMA200 non calculable | augmente l'historique |
| « Hors session New York » | en dehors de 08:00–17:00 NY | normal |
| « Conflit SMC » | 2 modules SMC contre | normal, c'est un filtre |
| Flèches décalées | graphique ≠ timeframe du mode | mets le graphique en M5 |
| Session fausse | décalage serveur | règle `InpServerGmtOffsetHours` |

---

## 7. Ce que l'indicateur ne fait pas

| | |
|---|---|
| Envoyer un ordre | ❌ aucune fonction d'envoi |
| Ouvrir une position | ❌ |
| Modifier un stop | ❌ |
| Se connecter à un serveur | ❌ aucun accès réseau |
| Lire tes identifiants | ❌ |

Vérification : `grep -i "OrderSend\|CTrade\|WebRequest"` sur le `.mq5` retourne **0 ligne**.

---

## 8. Limites connues

| Limite | Cause |
|---|---|
| Frontières H4 | MT5 découpe en heure serveur, la PWA agrège en UTC |
| Heure New York | conversion depuis l'heure serveur, approximation si le broker change d'offset |
| Historique | dépend de la profondeur de ton broker |
| Spread | celui de ton broker, pas celui de Deriv |

Ces écarts sont **documentés et assumés**. La stratégie n'est pas modifiée pour les faire disparaître.
