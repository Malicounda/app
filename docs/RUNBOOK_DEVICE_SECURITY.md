# Runbook Opérationnel - Sécurité Terminaux et Anti-Capture (SYSCoDi)

Ce document décrit l'exploitation, la calibration et la maintenance du système unifié de contrôle des terminaux (`WEB_BROWSER`, `DESKTOP_APP`, `PHONE`, `TABLET`, `ANDROID_EMULATOR`), de signature des builds (`allowed_client_builds`) et de protection anti-capture d'écran (`allow_screenshots`).

---

## 1. Typologie officielle des terminaux

| Code officiel | Description | Attribution par défaut |
| :--- | :--- | :--- |
| `WEB_BROWSER` | Navigateur Web (`syscodi.org`) | Tous comptes (désactivable par utilisateur) |
| `DESKTOP_APP` | Logiciel Desktop Windows officiel (`SN Chasse` Electron) | SuperAdmin, Admin, Agents Régionaux, Amodiataires, e-CITES |
| `PHONE` | Smartphone physique (`smallestScreenWidthDp < 600`, non-émulateur) | Tous comptes |
| `TABLET` | Tablette physique (`smallestScreenWidthDp >= 600`, non-émulateur) | Tous comptes |
| `ANDROID_EMULATOR` | APK Android exécuté sur émulateur PC (WSA, BlueStacks, Nox, Android Studio) | Bloqué en mode `ENFORCE` |

---

## 2. Variables d'environnement serveur (`.env`)

- `ENFORCE_DEVICE_POLICY` (`false` par défaut, pilotable aussi dans **Super-Admin Tools -> Device**) :
  - `false` : mode **Observation (DRY-RUN)**. Les anciens APK/Desktop sans `device_info` sont acceptés et journalisés (`action = 'POLICY_DRY_RUN'`).
  - `true` : mode **Strict**. Rejette les terminaux non autorisés (`403 DEVICE_TYPE_NOT_ALLOWED`), les appareils non liés (`403 DEVICE_BINDING_MISMATCH`), les clients sans protection d'écran active (`403 SCREEN_PROTECTION_REQUIRED`) et les anciens JWT sans `token_version` (`401 TOKEN_OUTDATED`).
- `EMULATOR_DETECTION_MODE` (`CALIBRATION` par défaut) :
  - `CALIBRATION` : journalise `EMULATOR_CALIBRATION_HIT` sans bloquer pendant au moins 14 jours.
  - `ENFORCE` : reclasse tout terminal avec `emulator_score >= 60` en `ANDROID_EMULATOR`.
- `DEPLOY_BUILD_TOKEN_STAGING` et `DEPLOY_BUILD_TOKEN_PROD` :
  - Secrets aléatoires de 32+ octets utilisés uniquement par l'en-tête `X-Deploy-Token` sur `POST /api/v1/admin/builds`.
  - **Rotation obligatoire tous les 6 mois** : générer un nouveau secret (`openssl rand -hex 32`), mettre à jour `.env` sur le VPS puis le secret CI/CD, et redémarrer le service API.

---

## 3. Enregistrement d'un build officiel (Electron `app.asar` ou APK)

Avant de distribuer une nouvelle version de `SN Chasse Desktop` ou d'un APK Android :

```bash
# Desktop Electron (calcul automatique du SHA-256 de app.asar)
DEPLOY_BUILD_TOKEN="<token-prod>" node scripts/register-build-hash.mjs \
  --file desktop-chasse/dist/win-unpacked/resources/app.asar \
  --client DESKTOP \
  --channel chasse-desktop \
  --version 1.0.5 \
  --notes "Release production signée"

# APK Android (empreinte SHA-256 du certificat de signature)
DEPLOY_BUILD_TOKEN="<token-prod>" node scripts/register-build-hash.mjs \
  --hash "<sha256-certificat-64-hex>" \
  --client APK \
  --channel alerte-apk \
  --version 1.2.4
```

### Dépréciation douce (`X-Update-Recommended`)
1. Dans **Super-Admin Tools -> Device -> Builds autorisés**, cliquez sur **Déprécier** sur l'ancienne version.
2. Le serveur continue d'autoriser la connexion mais renvoie `update_recommended: true` au login et l'en-tête HTTP `X-Update-Recommended: true` sur toutes les requêtes authentifiées.
3. Les clients affichent un bandeau non bloquant invitant l'utilisateur à mettre à jour son application.
4. Une fois les utilisateurs migrés, cliquez sur **Désactiver** pour révoquer l'ancien build.

---

## 4. Procédure de calibration et passage en mode strict (`ENFORCE`)

1. **Phase 1 (Serveur + UI Device)** : Déployer avec `ENFORCE_DEVICE_POLICY=false` et `EMULATOR_DETECTION_MODE=CALIBRATION`.
2. **Phases 2 et 3 (Clients Desktop + 3 APK Capacitor)** : Diffuser les mises à jour clientes qui transmettent `device_info` et activent `setContentProtection` / `FLAG_SECURE`.
3. **Observation 14 jours** : Surveiller dans **Device -> Journal sécurité** :
   - Au moins **50 terminaux APK actifs** observés.
   - Taux de faux positifs `EMULATOR_CALIBRATION_HIT` inférieur à **2 %**.
   - Vérifier les comptes avec badge jaune `ANDROID_ID` (appareils sans Widevine DRM).
   - Vérifier qu'aucun utilisateur légitime ne génère de `POLICY_DRY_RUN`.
4. **Activation** : Enregistrer les hashs SHA-256 officiels dans **Builds autorisés**, basculer `Détection émulateurs` sur `ENFORCE`, puis basculer `Politique terminaux` sur `STRICTE (ENFORCE)`.

---

## 5. Procédures courantes d'exploitation

- **Perte ou changement de téléphone d'un agent lié (`strict_device_binding`)** :
  1. Ouvrir **Super-Admin Tools -> Device -> Terminaux et Utilisateurs**.
  2. Rechercher l'agent et cliquer sur le bouton rouge **Délier** (`Unlink`).
  3. Confirmer dans la modale : `bound_device_uuid` est effacé, `token_version` est incrémenté, la session active et les WebSockets sont fermés immédiatement.
  4. Le prochain appareil autorisé qui se connecte s'associe automatiquement.
- **Autoriser ponctuellement les captures d'écran (support / formation)** :
  1. Cliquer sur la pastille **Bloqué** dans la colonne `Captures` de l'utilisateur cible.
  2. Le serveur envoie l'événement WebSocket `device:policy-updated` en temps réel.
  3. Rebasculer sur **Bloqué** dès la fin de la session de support.
- **Rollback d'urgence** :
  - Désactiver **Politique terminaux** dans **Device** (ou positionner `ENFORCE_DEVICE_POLICY=false` dans `.env` et redémarrer) pour revenir instantanément en mode observation sans aucune perte de données.

---

## 6. Rétention des journaux d'audit

- Toutes les actions administratives (`ADMIN_%`) dans `device_security_audit_logs` sont **conservées indéfiniment**.
- Les événements télémétriques (`POLICY_DRY_RUN`, `EMULATOR_CALIBRATION_HIT`, etc.) de plus de **90 jours** peuvent être purgés via `POST /api/superadmin/devices/audit/prune` (sans jamais toucher aux lignes `ADMIN_%`).
