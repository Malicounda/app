# Guide d'utilisation des Clés API Partenaires — SYSCoDi

Ce document explique comment configurer une application partenaire dans SYSCoDi, générer une clé API sécurisée (`scodi_live_...`) et interroger la passerelle de données contrôlée à **3 niveaux**.

---

## 1. Architecture de sécurité et modèle d'accès

Toutes les requêtes partenaires passent par la passerelle dédiée :

- **URL de base (Production)** : `https://syscodi.org/api/partner/v1` (également accessible via `https://syscodi.org/api/v1/partner/v1`)

L'accès effectif aux données respecte strictement l'intersection suivante :

> **Accès effectif = Droits de l'Application ∩ Droits de l'Utilisateur connecté ∩ Restrictions SuperAdmin**

Une permission accordée à une application partenaire ne permet jamais de contourner :
1. les droits d'un utilisateur connecté (domaine, rôle, périmètre chasseur) ;
2. les verrouillages imposés par le SuperAdmin sur l'application ou globalement (ex. blocage des champs personnels `idNumber`, `phone`, `email`, `address`, `password`).

### Les 3 niveaux de contrôle

1. **Niveau 1 — Domaine métier** : ex. autoriser uniquement `CHASSE` ou `TERRITOIRE`.
2. **Niveau 2 — Module / Ressource** : ex. autoriser uniquement la lecture de `permits` et `declarations`.
3. **Niveau 3 — Champs & Opérations** : ex. exposer uniquement `permitNumber`, `status`, `categoryId`, `expiryDate` tout en bloquant `idNumber`, `phone`, `hunterFirstName`, `hunterLastName`.

---

## 2. Préparation côté SuperAdmin (avant utilisation)

Dans l'interface d'administration SYSCoDi : **SuperAdmin → Centre de gestion des API → Onglet `Partenaires & Clés API`**.

1. **Créer une Application cliente** (sous-onglet *Applications clientes* → **Nouvelle application**) :
   - Renseigner le nom, l'organisation, le type (`partner`, `web`, `android`, `ios`) et le quota par minute.
   - Option **Exiger un utilisateur connecté (Bearer JWT)** :
     - *Désactivée* : accès serveur-à-serveur par clé API seule (dans la limite stricte des champs non personnels autorisés).
     - *Activée* : chaque appel doit en plus transmettre le JWT d'un utilisateur SYSCoDi valide.
2. **Configurer les autorisations à 3 niveaux** (sous-onglet *Autorisations & permissions*) :
   - Cocher le(s) **Domaine(s)** autorisé(s) (**Niveau 1**).
   - Activer le(s) **Module(s)** souhaité(s) (**Niveau 2**).
   - Cocher uniquement les **Champs** nécessaires (**Niveau 3**).
   - Vérifier les **Restrictions SuperAdmin** (champs sensibles bloqués).
   - Cliquer sur **Enregistrer les autorisations 3 niveaux**.
3. **Générer une Clé API** (sous-onglet *Clés et authentification* → **Générer une clé API**) :
   - Choisir l'application, saisir un libellé et une durée d'expiration (`30`, `90`, `180`, `365` jours ou sans expiration).
   - **Copier immédiatement la clé affichée** (`scodi_live_...`) : elle est stockée uniquement sous forme d'empreinte **SHA-256** et ne pourra plus être affichée ultérieurement.

---

## 3. En-têtes d'authentification HTTP

### Cas A — Accès par clé API seule (mode partenaire serveur)

Utilisez **l'un** des deux formats d'en-tête suivants :

```http
X-API-Key: scodi_live_VOTRE_CLE_SECRETE
```

ou :

```http
Authorization: ApiKey scodi_live_VOTRE_CLE_SECRETE
```

### Cas B — Accès avec contexte utilisateur connecté (Intersection App ∩ Utilisateur ∩ SuperAdmin)

Lorsque vous devez combiner la clé API de l'application **et** le jeton JWT de l'utilisateur connecté (obligatoire si `requireUserContext = true` sur l'application ou `enforceUserIntersection = true` dans la sécurité globale) :

**Méthode recommandée :**
```http
X-API-Key: scodi_live_VOTRE_CLE_SECRETE
Authorization: Bearer <JWT_UTILISATEUR>
```

**Méthode alternative :**
```http
Authorization: ApiKey scodi_live_VOTRE_CLE_SECRETE
X-User-Token: <JWT_UTILISATEUR>
```

> Remarque : si vous utilisez `Authorization: ApiKey ...`, passez impérativement le JWT utilisateur dans `X-User-Token`, car l'en-tête `Authorization` ne peut contenir qu'un seul schéma.

---

## 4. Endpoints disponibles

### 4.1 Découvrir les données réellement autorisées (`/catalog`)

Permet au partenaire de vérifier dynamiquement à quels domaines, modules et champs sa clé (et son éventuel utilisateur) donne réellement droit après filtrage à 3 niveaux.

- **Requête** : `GET https://syscodi.org/api/partner/v1/catalog`
- **Réponse exemple (`200 OK`)** :
```json
{
  "application": {
    "id": 1,
    "name": "Portail Partenaire DEFCCS",
    "clientType": "partner"
  },
  "intersectionModel": "App ∩ User ∩ SuperAdminRestrictions",
  "userContextActive": false,
  "modules": [
    {
      "domain": "CHASSE",
      "module": "permits",
      "label": "Permis de chasse",
      "operations": ["read"],
      "allowedFields": ["id", "permitNumber", "status", "type", "categoryId", "issueDate", "expiryDate"],
      "blockedFields": ["idNumber", "phone"],
      "endpoint": "/api/partner/v1/data/permits"
    }
  ]
}
```

### 4.2 Lire les données d'un module (`/data/:moduleKey`)

- **Requête** : `GET https://syscodi.org/api/partner/v1/data/:moduleKey`
- **Paramètres de pagination** :
  - `limit` : nombre d'enregistrements retournés (par défaut `50`, minimum `1`, maximum `200`).
  - `offset` : décalage pour la pagination (par défaut `0`).

- **Réponse exemple (`200 OK`)** pour `GET /api/partner/v1/data/permits?limit=2` :
```json
{
  "_meta": {
    "domain": "CHASSE",
    "module": "permits",
    "count": 2,
    "exposedFields": ["id", "permitNumber", "status", "categoryId", "expiryDate"],
    "blockedFields": ["idNumber", "phone"],
    "userScoped": false
  },
  "data": [
    {
      "id": 42,
      "permitNumber": "P-SN-2026-7E142",
      "status": "active",
      "categoryId": "gibier-eau",
      "expiryDate": "2026-06-30T00:00:00.000Z"
    }
  ]
}
```

---

## 5. Catalogue des modules disponibles (`:moduleKey`)

| Domaine (Niveau 1) | Module (`:moduleKey`) | Description | Champs principaux (Niveau 3) |
| --- | --- | --- | --- |
| `CHASSE` | `permits` | Permis de chasse | `id`, `permitNumber`, `status`, `type`, `categoryId`, `issueDate`, `expiryDate`, `area`, `price`, `hunterRegion`, `hunterDepartement` *(champs sensibles : `hunterFirstName`, `hunterLastName`, `idNumber`, `phone`)* |
| `CHASSE` | `declarations` | Déclarations & prélèvements | `id`, `activityNumber`, `permitNumber`, `speciesName`, `scientificName`, `sex`, `quantity`, `region`, `departement`, `huntingDate`, `status` |
| `CHASSE` | `hunters` | Profils chasseurs contrôlés | `id`, `category`, `nationality`, `region`, `departement`, `isActive` *(champs sensibles bloqués par défaut : `firstName`, `lastName`, `idNumber`, `phone`, `address`)* |
| `CHASSE` | `species` | Référentiel espèces & quotas | `id`, `nom`, `nomScientifique`, `groupe`, `statutProtection`, `citesAnnexe`, `quota`, `chassable`, `taxable` |
| `CHASSE` | `taxes` | Taxes d'abattage | `id`, `taxNumber`, `animalType`, `quantity`, `amount`, `location`, `issueDate` |
| `ALERTE` | `alerts` | Signalements & alertes | `id`, `type`, `title`, `severity`, `status`, `region`, `departement`, `commune`, `latitude`, `longitude`, `createdAt` |
| `INFRACTIONS` | `infractions` | Infractions & PV (statistiques) | `id`, `numeroPv`, `natureInfraction`, `statut`, `region`, `departement`, `amende`, `dateInfraction` |
| `REBOISEMENT` | `reboisement` | Rapports de reboisement | `id`, `title`, `essence`, `nombrePlants`, `superficieHa`, `region`, `departement`, `status`, `createdAt` |
| `TERRITOIRE` | `territories` | Régions & statuts d'ouverture | `id`, `code`, `nom`, `status` |

---

## 6. Exemples concrets d'intégration

### 6.1 cURL (Terminal Linux / macOS / Windows)

```bash
# 1. Vérifier les droits effectifs de la clé
curl -s -H "X-API-Key: scodi_live_VOTRE_CLE_SECRETE" \
  "https://syscodi.org/api/partner/v1/catalog"

# 2. Récupérer les permis autorisés (page 1, 50 lignes)
curl -s -H "X-API-Key: scodi_live_VOTRE_CLE_SECRETE" \
  "https://syscodi.org/api/partner/v1/data/permits?limit=50&offset=0"

# 3. Récupérer avec contexte utilisateur connecté (Bearer JWT)
curl -s \
  -H "X-API-Key: scodi_live_VOTRE_CLE_SECRETE" \
  -H "Authorization: Bearer VOTRE_JWT_UTILISATEUR" \
  "https://syscodi.org/api/partner/v1/data/declarations?limit=25"
```

### 6.2 JavaScript / Node.js (`fetch`)

```javascript
const API_KEY = process.env.SCODI_PARTNER_API_KEY;
const BASE_URL = "https://syscodi.org/api/partner/v1";

async function fetchPartnerModule(moduleKey, { limit = 50, offset = 0, userJwt = null } = {}) {
  const headers = {
    "X-API-Key": API_KEY,
    "Accept": "application/json",
  };
  if (userJwt) {
    headers["Authorization"] = `Bearer ${userJwt}`;
  }

  const res = await fetch(`${BASE_URL}/data/${moduleKey}?limit=${limit}&offset=${offset}`, {
    method: "GET",
    headers,
  });

  const payload = await res.json();
  if (!res.ok) {
    throw new Error(`[${res.status}] ${payload.code || "ERROR"}: ${payload.message}`);
  }
  return payload;
}
```

### 6.3 Python (`requests`)

```python
import os
import requests

API_KEY = os.environ["SCODI_PARTNER_API_KEY"]
BASE_URL = "https://syscodi.org/api/partner/v1"

def get_partner_data(module_key: str, limit: int = 50, offset: int = 0, user_jwt: str | None = None):
    headers = {
        "X-API-Key": API_KEY,
        "Accept": "application/json",
    }
    if user_jwt:
        headers["Authorization"] = f"Bearer {user_jwt}"

    response = requests.get(
        f"{BASE_URL}/data/{module_key}",
        params={"limit": limit, "offset": offset},
        headers=headers,
        timeout=15,
    )
    response.raise_for_status()
    return response.json()
```

---

## 7. Codes de réponse et diagnostic

| Code HTTP | Code interne (`code`) | Signification |
| --- | --- | --- |
| `200` | — | Requête exécutée avec succès (seuls les champs de `_meta.exposedFields` sont retournés). |
| `401` | `MISSING_API_KEY` / `INVALID_API_KEY` | En-tête `X-API-Key` absent ou clé inconnue. |
| `401` | `REVOKED_API_KEY` / `EXPIRED_API_KEY` | La clé a été révoquée par le SuperAdmin ou sa date d'expiration est dépassée. |
| `401` | `USER_CONTEXT_REQUIRED` / `INVALID_USER_TOKEN` | L'application (ou la politique globale) exige un JWT utilisateur valide. |
| `403` | `APP_SUSPENDED` | L'application cliente est suspendue. |
| `403` | `DOMAIN_FORBIDDEN` | **Niveau 1** : le domaine du module n'est pas autorisé pour cette application. |
| `403` | `USER_DOMAIN_FORBIDDEN` | L'utilisateur connecté n'a pas accès au domaine demandé. |
| `403` | `MODULE_FORBIDDEN` | **Niveau 2** : le module n'est pas activé pour cette application. |
| `403` | `NO_ALLOWED_FIELDS` | **Niveau 3** : aucun champ autorisé après application des restrictions SuperAdmin. |
| `404` | `UNKNOWN_MODULE` | Le `:moduleKey` demandé n'existe pas dans le catalogue. |
| `429` | `RATE_LIMIT_EXCEEDED` | Quota de requêtes par minute dépassé (`rateLimitPerMin` / plafond global). |
| `503` | `PARTNER_API_MAINTENANCE` | Le mode maintenance de la passerelle partenaire est activé. |

---

## 8. Bonnes pratiques et audit

- **Stockage sécurisé** : conservez `scodi_live_...` uniquement côté backend dans une variable d'environnement ou un coffre-fort de secrets. Ne l'embarquez **jamais** dans le code source front-end public ou dans un dépôt Git.
- **Rotation & révocation** : en cas de fuite ou fin de partenariat, révoquez immédiatement la clé dans *Clés et authentification* (effet instantané) et générez-en une nouvelle. Les clés révoquées peuvent ensuite être supprimées de la liste tout en conservant l'historique d'audit, et les clés actives ou expirées peuvent voir leur date d'expiration modifiée à tout moment sans changer la valeur transmise au partenaire.
- **Traçabilité** : chaque appel réussi ou refusé (`401`, `403`, `429`) est enregistré dans le **Journal des accès** (application, préfixe de clé, module, champs exposés, motif de refus, adresse IP, durée).

---

## 9. Déchiffrer un fichier JSON de clé protégé par code PIN

Lorsque le SuperAdmin télécharge une clé via **Télécharger la clé (.json chiffré)** avec un code PIN numérique (≥ 4 chiffres), le fichier `.json` produit utilise le format `scodi-partner-key-encrypted-v1` (**PBKDF2-SHA256**, 150 000 itérations + **AES-256-GCM**). Dans Bloc-notes/Notepad, le champ `ciphertext` est illisible et totalement inexploitable sans le code PIN.

### 9.1 Déchiffrement côté navigateur / outil HTML local (Web Crypto API)

```javascript
function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function decryptScodiKeyJson(jsonContent, pin) {
  const bundle = typeof jsonContent === "string" ? JSON.parse(jsonContent) : jsonContent;
  if (bundle.format !== "scodi-partner-key-encrypted-v1") {
    throw new Error("Format de fichier clé non reconnu");
  }

  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(String(pin)),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );

  const aesKey = await crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: base64ToBytes(bundle.salt),
      iterations: bundle.iterations || 150000,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"]
  );

  const plainBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(bundle.iv) },
    aesKey,
    base64ToBytes(bundle.ciphertext)
  );

  const parsedSecret = JSON.parse(new TextDecoder().decode(plainBuffer));
  return parsedSecret.apiKey; // Retourne la clé scodi_live_... prête à mettre dans X-API-Key
}
```

### 9.2 Déchiffrement en Python (`pip install cryptography`)

```python
import base64
import json
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

def decrypt_scodi_key_json(json_path: str, pin: str) -> str:
    with open(json_path, "r", encoding="utf-8") as f:
        bundle = json.load(f)

    salt = base64.b64decode(bundle["salt"])
    iv = base64.b64decode(bundle["iv"])
    ciphertext = base64.b64decode(bundle["ciphertext"])

    kdf = PBKDF2HMAC(
        algorithm=hashes.SHA256(),
        length=32,
        salt=salt,
        iterations=int(bundle.get("iterations", 150000)),
    )
    aes_key = kdf.derive(pin.encode("utf-8"))
    plain = AESGCM(aes_key).decrypt(iv, ciphertext, None)
    return json.loads(plain.decode("utf-8"))["apiKey"]
```
