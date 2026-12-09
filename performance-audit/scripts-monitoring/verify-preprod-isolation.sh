#!/usr/bin/env bash
# ==============================================================================
# SYSCoDi - Vérification automatisée V1 à V8 de l'isolation PRÉPRODUCTION
# ==============================================================================
# 100 % LECTURE SEULE (en --post-start, effectue uniquement un login synthétique
# de test et des requêtes GET en lecture sur 127.0.0.1 / Nginx préprod).
# Retourne exit 1 dès qu'un seul contrôle échoue (arrêt automatique).
#
# Modes :
#   --pre-start  : valide V1..V5 avant démarrage de scodi-api (hôte, UFW egress,
#                  env strict, 0 service externe, anonymisation, seeding, bcrypt)
#   --post-start : valide V1..V8 complets après démarrage scodi-api + Nginx
#                  (inclut login synthétique, pagination > 200, cross-domain 403,
#                  Socket.IO anonyme rejeté, gzip Nginx > 1 Ko, FD limits, logs,
#                  intégrité snapshot baseline-seeded.dump)
#
# Usage (en root via sudo sur le VPS de PRÉPRODUCTION uniquement) :
#   sudo bash verify-preprod-isolation.sh --pre-start
#   sudo bash verify-preprod-isolation.sh --post-start \
#     --preprod-url https://<DOMAINE_PREPROD> \
#     --password-file /dev/shm/preprod_pw.txt
# ==============================================================================
set -euo pipefail

# Purge des variables PG* pour interdire toute redirection vers la production
unset PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD PGPASSFILE PGSERVICE PGSERVICEFILE PGOPTIONS

MODE="pre-start"
PREPROD_URL=""
PASSWORD_FILE=""
SNAPSHOT_FILE="/var/backups/scodi-preprod/baseline-seeded.dump"

# Chemins verrouillés (non contournables par variables d'environnement arbitraires)
readonly ENV_FILE="/etc/scodi/scodi-preprod.env"
readonly API_LOCAL_URL="http://127.0.0.1:3000"
readonly APP_DIR="/opt/scodi/current"
readonly PG_DB="scodi_preprod"
readonly UPLOADS_DIR="/var/lib/scodi/uploads"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --pre-start) MODE="pre-start"; shift ;;
    --post-start) MODE="post-start"; shift ;;
    --preprod-url) PREPROD_URL="${2:-}"; shift 2 ;;
    --password-file) PASSWORD_FILE="${2:-}"; shift 2 ;;
    --snapshot-file) SNAPSHOT_FILE="${2:-}"; shift 2 ;;
    *) echo "❌ Argument inconnu : $1" >&2; exit 2 ;;
  esac
done

FAILURES=0
pass() { echo "  [PASS] $1"; }
fail() { echo "  [FAIL] $1" >&2; FAILURES=$((FAILURES + 1)); }

read_env_key() {
  local key="$1"
  grep -E "^[[:space:]]*(export[[:space:]]+)?${key}=" "${ENV_FILE}" \
    | tail -n 1 \
    | cut -d'=' -f2- \
    | sed -E 's/[[:space:]]+#.*$//' \
    | tr -d " \t\r\"'" || true
}

echo "========================================================================"
echo " SYSCoDi - VALIDATION ISOLATION PRÉPRODUCTION (mode: ${MODE})"
echo " Date UTC : $(date -u +%FT%TZ)"
echo " Hostname : $(hostname)"
echo "========================================================================"

echo ""
echo "### V1. ISOLATION HÔTE, UFW EGRESS, SYSTEMD & VARIABLES D'ENVIRONNEMENT"
HOST_NAME="$(hostname)"
if [[ "${HOST_NAME}" =~ vps-8fcd4844|syscodi\.org ]]; then
  fail "V1: Hostname de production détecté (${HOST_NAME})"
else
  pass "V1: Hostname distinct de la production (${HOST_NAME})"
fi

LOCAL_IPS="$(hostname -I 2>/dev/null || true)"
if [[ "${LOCAL_IPS}" == *"51.161.161.181"* ]]; then
  fail "V1: IP de production 51.161.161.181 détectée sur cet hôte"
else
  pass "V1: Aucune IP de production détectée"
fi

# Vérification UFW egress restrictif (default deny outgoing + blocage explicite prod)
if command -v ufw >/dev/null 2>&1; then
  UFW_OUT="$(ufw status verbose 2>/dev/null || true)"
  if echo "${UFW_OUT}" | grep -q "Status: active" && echo "${UFW_OUT}" | grep -q "deny (incoming), deny (outgoing)"; then
    pass "V1: UFW actif avec politique 'deny (incoming), deny (outgoing)'"
  else
    fail "V1: UFW doit être actif avec 'deny (incoming), deny (outgoing)'"
  fi
  if echo "${UFW_OUT}" | grep -qE "51\.161\.161\.181.*DENY OUT"; then
    pass "V1: Blocage explicite sortant vers 51.161.161.181 présent dans UFW"
  else
    fail "V1: Règle 'DENY OUT' vers 51.161.161.181 absente d'UFW"
  fi
else
  fail "V1: ufw introuvable"
fi

# Vérification unité systemd -> doit charger exclusivement /etc/scodi/scodi-preprod.env
UNIT_CONTENT="$(systemctl cat scodi-api 2>/dev/null || true)"
if echo "${UNIT_CONTENT}" | grep -q "EnvironmentFile=/etc/scodi/scodi-preprod.env"; then
  pass "V1: scodi-api.service pointe bien sur EnvironmentFile=/etc/scodi/scodi-preprod.env"
else
  fail "V1: scodi-api.service ne charge pas /etc/scodi/scodi-preprod.env"
fi

if [ ! -f "${ENV_FILE}" ]; then
  fail "V1: Fichier ${ENV_FILE} introuvable"
else
  SCODI_ENV_FILE="$(read_env_key SCODI_ENV)"
  NODE_ENV_VAL="$(read_env_key NODE_ENV)"
  DB_URL_VAL="$(read_env_key DATABASE_URL)"
  SESS_VAL="$(read_env_key SESSION_SECRET)"
  JWT_VAL="$(read_env_key JWT_SECRET)"
  CORS_VAL="$(read_env_key CORS_ORIGIN)"
  SEED_REF_VAL="$(read_env_key SEED_REFOREST_ADMIN)"

  [ "${SCODI_ENV_FILE}" = "preprod" ] && pass "V1: SCODI_ENV=preprod" || fail "V1: SCODI_ENV != preprod ('${SCODI_ENV_FILE}')"
  [ "${NODE_ENV_VAL}" = "production" ] && pass "V1: NODE_ENV=production" || fail "V1: NODE_ENV != production ('${NODE_ENV_VAL}')"

  if [[ "${DB_URL_VAL}" =~ scodi_prod|51\.161\.161\.181|syscodi\.org|supabase\.co|render\.com ]]; then
    fail "V1: DATABASE_URL contient une référence interdite (production/externe)"
  elif [[ "${DB_URL_VAL}" =~ @127\.0\.0\.1:5432/scodi_preprod($|\?) ]]; then
    pass "V1: DATABASE_URL strictement local sur 127.0.0.1:5432/scodi_preprod"
  else
    fail "V1: DATABASE_URL doit cibler @127.0.0.1:5432/scodi_preprod"
  fi

  [ "${#SESS_VAL}" -ge 32 ] && [ "${#JWT_VAL}" -ge 32 ] \
    && pass "V1: SESSION_SECRET et JWT_SECRET >= 32 caractères" \
    || fail "V1: SESSION_SECRET ou JWT_SECRET absent ou < 32 caractères"

  if [[ "${CORS_VAL}" =~ syscodi\.org|51\.161\.161\.181|eforets\.pages\.dev|onrender\.com ]]; then
    fail "V1: CORS_ORIGIN référence la production"
  else
    pass "V1: CORS_ORIGIN isolé de la production"
  fi

  [ "${SEED_REF_VAL:-false}" = "false" ] \
    && pass "V1: SEED_REFOREST_ADMIN=false" \
    || fail "V1: SEED_REFOREST_ADMIN doit être false"
fi

echo ""
echo "### V4. ABSENCE ABSOLUE D'ENVOI EXTERNE (SMTP, FCM, WEBPUSH, SUPABASE)"
if [ -f "${ENV_FILE}" ]; then
  for forbidden_key in VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY VAPID_EMAIL SMTP_HOST SMTP_USER SMTP_PASS SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY; do
    val="$(read_env_key "${forbidden_key}")"
    [ -z "${val}" ] && pass "V4: ${forbidden_key} vide" || fail "V4: ${forbidden_key} est renseigné !"
  done
fi
if [ -f "${APP_DIR}/serviceAccountKey.json" ] || [ -f "/etc/scodi/serviceAccountKey.json" ]; then
  fail "V4: serviceAccountKey.json détecté (FCM actif !)"
else
  pass "V4: Aucun fichier serviceAccountKey.json (FCM désactivé)"
fi

echo ""
echo "### V2 & V3. BASE scodi_preprod : ANONYMISATION, VOLUMÉTRIE, INTÉGRITÉ & ZÉRO DUMP BRUT"
HAS_PROD_DB="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -Atc "SELECT count(*) FROM pg_database WHERE datname = 'scodi_prod';" 2>/dev/null || echo ERR)"
[ "${HAS_PROD_DB}" = "0" ] && pass "V2: Aucune base scodi_prod sur cette instance PostgreSQL" || fail "V2: Base scodi_prod présente ou erreur PG (${HAS_PROD_DB})"

RAW_DUMPS="$(find /var/backups/scodi-preprod-import -maxdepth 3 -name '*.dump' 2>/dev/null | wc -l || echo 0)"
[ "${RAW_DUMPS}" -eq 0 ] && pass "V2: Aucun dump brut non chiffré résiduel dans /var/backups/scodi-preprod-import" || fail "V2: ${RAW_DUMPS} dump(s) brut(s) résiduel(s) à supprimer avec shred !"

UPLOADS_COUNT="$(find "${UPLOADS_DIR}" -type f 2>/dev/null | wc -l || echo 0)"
[ "${UPLOADS_COUNT}" -eq 0 ] && pass "V2: ${UPLOADS_DIR} vide (0 pièce jointe de production)" || fail "V2: ${UPLOADS_COUNT} fichier(s) présent(s) dans ${UPLOADS_DIR}"

SQL_METRICS="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d "${PG_DB}" -At -F '|' -c "
  SELECT
    (SELECT count(*) FROM public.push_subscriptions),
    (SELECT count(*) FROM public.active_sessions),
    (SELECT count(*) FROM public.session),
    (SELECT count(*) FROM public.message_attachment_blobs),
    (SELECT count(*) FROM public.api_partner_keys),
    (SELECT count(*) FROM public.users WHERE email NOT LIKE '%@preprod.invalid'),
    (SELECT count(*) FROM public.hunter_attachments WHERE id_card_data IS NOT NULL OR hunter_photo_data IS NOT NULL),
    (SELECT count(*) FROM public.users WHERE username LIKE 'synth_user_%'),
    (SELECT count(*) FROM public.hunters WHERE id_number LIKE 'CNI-SYNTH-%'),
    (SELECT count(*) FROM public.permits WHERE permit_number LIKE 'PERM-SYNTH-2026-%'),
    (SELECT count(*) FROM public.receipt_registry WHERE receipt_number LIKE 'QUIT-SYNTH-2026-%'),
    (SELECT count(*) FROM public.messages WHERE subject LIKE '%Objet synthétique #%'),
    (SELECT count(*) FROM public.alerts WHERE title LIKE 'Alerte synthétique #%'),
    (SELECT count(*) FROM public.notifications WHERE message LIKE 'Notification synthétique pour alerte #%'),
    (SELECT count(*) FROM public.permits p LEFT JOIN public.hunters h ON h.id = p.hunter_id WHERE h.id IS NULL),
    (SELECT count(*) FROM public.messages m LEFT JOIN public.users u ON u.id = m.sender_id WHERE u.id IS NULL),
    (SELECT count(*) FROM public.alerts a LEFT JOIN public.users u ON u.id = a.sender_id WHERE u.id IS NULL),
    (SELECT count(*) FROM public.notifications n LEFT JOIN public.alerts a ON a.id = n.alert_id WHERE n.alert_id IS NOT NULL AND a.id IS NULL);
" 2>/dev/null || echo SQL_ERROR)"

if [ "${SQL_METRICS}" = "SQL_ERROR" ]; then
  fail "V2/V3: Échec requête contrôle sur ${PG_DB}"
else
  IFS='|' read -r push_c asess_c sess_c blob_c pkey_c bad_em_c hat_c u_c h_c p_c rcpt_c m_c a_c n_c op om oa on <<< "${SQL_METRICS}"
  [ "${push_c}" -eq 0 ] && [ "${blob_c}" -eq 0 ] && [ "${pkey_c}" -eq 0 ] && [ "${bad_em_c}" -eq 0 ] && [ "${hat_c}" -eq 0 ] \
    && pass "V2: Anonymisation stricte OK (push=0, blobs=0, partner_keys=0, bad_emails=0, hunter_bytea=0)" \
    || fail "V2: Anonymisation incomplète (push=${push_c}, blobs=${blob_c}, partner_keys=${pkey_c}, bad_emails=${bad_em_c}, hunter_bytea=${hat_c})"
  if [ "${MODE}" = "pre-start" ]; then
    [ "${asess_c}" -eq 0 ] && [ "${sess_c}" -eq 0 ] \
      && pass "V2: 0 session résiduelle avant démarrage (active_sessions=0, session=0)" \
      || fail "V2: Sessions résiduelles détectées (active_sessions=${asess_c}, session=${sess_c})"
  fi
  [ "${u_c}" -eq 2000 ] && [ "${h_c}" -eq 2000 ] && [ "${p_c}" -eq 3000 ] && [ "${rcpt_c}" -eq 3000 ] \
    && [ "${m_c}" -eq 20000 ] && [ "${a_c}" -eq 5000 ] && [ "${n_c}" -eq 50000 ] \
    && pass "V3: Volumétrie exacte OK (users=${u_c}, hunters=${h_c}, permits=${p_c}, receipts=${rcpt_c}, messages=${m_c}, alerts=${a_c}, notifs=${n_c})" \
    || fail "V3: Volumétrie non conforme (u=${u_c}, h=${h_c}, p=${p_c}, rcpt=${rcpt_c}, m=${m_c}, a=${a_c}, n=${n_c})"
  [ "${op}" -eq 0 ] && [ "${om}" -eq 0 ] && [ "${oa}" -eq 0 ] && [ "${on}" -eq 0 ] \
    && pass "V3: Intégrité référentielle 100 % OK (0 orphelin)" \
    || fail "V3: Orphelins détectés (permits=${op}, messages=${om}, alerts=${oa}, notifs=${on})"
fi

echo ""
echo "### V5. MOTEUR BCRYPT NATIF SUR UBUNTU 24.04"
if [ -f "${APP_DIR}/dist/server/lib/passwordHash.js" ]; then
  BCRYPT_PROV="$(cd "${APP_DIR}" && node --input-type=module -e "const m = await import('./dist/server/lib/passwordHash.js'); console.log(await m.getPasswordHashProviderName());" 2>/dev/null || echo ERROR)"
  [ "${BCRYPT_PROV}" = "bcrypt-native" ] \
    && pass "V5: bcrypt-native chargé avec succès sur Ubuntu" \
    || fail "V5: Moteur attendu 'bcrypt-native', obtenu '${BCRYPT_PROV}'"
else
  fail "V5: ${APP_DIR}/dist/server/lib/passwordHash.js introuvable"
fi

if [ "${MODE}" = "post-start" ]; then
  echo ""
  echo "### V6. ENDPOINTS, PERMISSIONS, PAGINATION > 200 & SÉCURITÉ SOCKET.IO"
  H1="$(curl -s -o /dev/null -w '%{http_code}' "${API_LOCAL_URL}/api/health" || echo 000)"
  H2="$(curl -s -o /dev/null -w '%{http_code}' "${API_LOCAL_URL}/api/v1/health" || echo 000)"
  P1="$(curl -s -o /dev/null -w '%{http_code}' "${API_LOCAL_URL}/api/permits" || echo 000)"
  A1="$(curl -s -o /dev/null -w '%{http_code}' "${API_LOCAL_URL}/api/alerts/received/1" || echo 000)"
  [ "${H1}" = "200" ] && [ "${H2}" = "200" ] && pass "V6: /api/health (200) & /api/v1/health (200) OK" || fail "V6: Health check KO (H1=${H1}, H2=${H2})"
  [ "${P1}" = "401" ] && [ "${A1}" = "401" ] && pass "V6: Rejet 401 anonyme sur /api/permits & /api/alerts/received/1" || fail "V6: Rejet 401 KO (P1=${P1}, A1=${A1})"

  # Vérification login synthétique + pagination > 200 + cross-domain 403 + rejet Socket.IO anonyme
  if [ -n "${PASSWORD_FILE}" ] && [ -f "${PASSWORD_FILE}" ]; then
    TEST_PW="$(tr -d '\r\n' < "${PASSWORD_FILE}")"
    LOGIN_JSON="$(curl -s -X POST "${API_LOCAL_URL}/api/v1/auth/login" \
      -H 'Content-Type: application/json' -H 'X-Domain: ALERTE' \
      -d "{\"identifier\":\"synth_user_0011\",\"password\":\"${TEST_PW}\",\"domain\":\"ALERTE\"}" || true)"
    JWT_AGENT="$(printf '%s' "${LOGIN_JSON}" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')||'{}'); console.log(d.token||'');" 2>/dev/null || true)"
    AGENT_ID="$(printf '%s' "${LOGIN_JSON}" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')||'{}'); console.log(d.user?.id||'');" 2>/dev/null || true)"
    if [ -n "${JWT_AGENT}" ] && [ -n "${AGENT_ID}" ]; then
      pass "V6: Login synth_user_0011 (agent) OK"
      ALL_CNT="$(curl -s -H "Authorization: Bearer ${JWT_AGENT}" -H 'X-Domain: ALERTE' "${API_LOCAL_URL}/api/v1/alerts/received/${AGENT_ID}" \
        | node -e "const a=JSON.parse(require('fs').readFileSync(0,'utf8')||'[]'); console.log(Array.isArray(a)?a.length:-1);" 2>/dev/null || echo -1)"
      [ "${ALL_CNT}" -gt 200 ] \
        && pass "V6: Pagination alertes sans ?limit= retourne > 200 résultats (${ALL_CNT})" \
        || fail "V6: Alertes sans ?limit= retourne ${ALL_CNT} (attendu > 200)"

      HAS_MORE_HDR="$(curl -s -D - -o /dev/null -H "Authorization: Bearer ${JWT_AGENT}" -H 'X-Domain: ALERTE' \
        "${API_LOCAL_URL}/api/v1/alerts/received/${AGENT_ID}?limit=100&offset=0" \
        | grep -i '^x-pagination-has-more:' | awk '{print $2}' | tr -d '\r' || true)"
      [ "${HAS_MORE_HDR}" = "true" ] \
        && pass "V6: En-tête X-Pagination-Has-More: true présent avec ?limit=100" \
        || fail "V6: X-Pagination-Has-More attendu 'true', obtenu '${HAS_MORE_HDR}'"

      # Test cross-domain 403 : synth_user_0601 (hunter CHASSE uniquement) tente d'accéder à ALERTE
      LOGIN_HUNTER="$(curl -s -X POST "${API_LOCAL_URL}/api/v1/auth/login" \
        -H 'Content-Type: application/json' -H 'X-Domain: CHASSE' \
        -d "{\"identifier\":\"synth_user_0601\",\"password\":\"${TEST_PW}\",\"domain\":\"CHASSE\"}" || true)"
      JWT_HUNTER="$(printf '%s' "${LOGIN_HUNTER}" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')||'{}'); console.log(d.token||'');" 2>/dev/null || true)"
      CROSS_CODE="$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer ${JWT_HUNTER}" -H 'X-Domain: ALERTE' \
        "${API_LOCAL_URL}/api/v1/alerts/received/1" || echo 000)"
      [ "${CROSS_CODE}" = "403" ] \
        && pass "V6: Isolation multi-domaines OK (403 sur tentative CHASSE -> ALERTE)" \
        || fail "V6: Attendu 403 cross-domain, obtenu ${CROSS_CODE}"
    else
      fail "V6: Échec login synth_user_0011"
    fi
    unset TEST_PW JWT_AGENT JWT_HUNTER
  else
    fail "V6: --password-file requis en mode --post-start pour tester login/pagination/permissions"
  fi

  # Rejet handshake Socket.IO anonyme (polling EIO=4 : ouverture sid puis envoi "40" -> doit recevoir "44")
  SIO_OPEN="$(curl -s "${API_LOCAL_URL}/socket.io/?EIO=4&transport=polling" || true)"
  SIO_SID="$(printf '%s' "${SIO_OPEN}" | sed -n 's/.*"sid":"\([^"]*\)".*/\1/p')"
  if [ -n "${SIO_SID}" ]; then
    curl -s -X POST "${API_LOCAL_URL}/socket.io/?EIO=4&transport=polling&sid=${SIO_SID}" -d '40' >/dev/null || true
    SIO_RESP="$(curl -s "${API_LOCAL_URL}/socket.io/?EIO=4&transport=polling&sid=${SIO_SID}" || true)"
    if [[ "${SIO_RESP}" == 44* ]]; then
      pass "V6: Handshake Socket.IO anonyme bien rejeté (paquet CONNECT_ERROR 44)"
    else
      fail "V6: Handshake Socket.IO anonyme non rejeté (réponse: '${SIO_RESP}')"
    fi
  else
    fail "V6: Impossible d'initialiser le test handshake Socket.IO"
  fi

  echo ""
  echo "### V7. COMPRESSION NGINX (> 1 KO) & FD LIMITS WORKERS"
  NGINX_FD_MIN="$(for p in $(pgrep -f 'nginx: worker' 2>/dev/null); do awk '/Max open files/{print $4}' "/proc/${p}/limits"; done | sort -n | head -n 1 || echo 0)"
  [ "${NGINX_FD_MIN:-0}" -ge 65535 ] \
    && pass "V7: Nginx worker Max open files soft = ${NGINX_FD_MIN} (>= 65535)" \
    || fail "V7: Nginx worker Max open files insuffisant (${NGINX_FD_MIN:-0} < 65535)"

  if [ -n "${PREPROD_URL}" ]; then
    # Résolution locale 127.0.0.1 : fonctionne même lorsque UFW bloque toute sortie 443 externe
    PREPROD_HOST="$(printf '%s' "${PREPROD_URL}" | sed -E 's|^https?://([^/:]+).*|\1|')"
    # /api/v1/eco-zones est public et pèse > 100 Ko (dépasse gzip_min_length 1024)
    GZIP_HDR="$(curl -sk --resolve "${PREPROD_HOST}:443:127.0.0.1" -H 'Accept-Encoding: gzip' -D - -o /dev/null "https://${PREPROD_HOST}/api/v1/eco-zones" \
      | grep -i '^content-encoding:' | awk '{print $2}' | tr -d '\r' || true)"
    ROBOTS_HDR="$(curl -sk --resolve "${PREPROD_HOST}:443:127.0.0.1" -I "https://${PREPROD_HOST}/" | grep -i '^x-robots-tag:' || true)"
    [ "${GZIP_HDR}" = "gzip" ] && pass "V7: Compression Nginx gzip active sur réponse JSON > 1 Ko (/api/v1/eco-zones)" || fail "V7: Content-Encoding gzip absent sur https://${PREPROD_HOST}/api/v1/eco-zones (obtenu: '${GZIP_HDR}')"
    echo "${ROBOTS_HDR}" | grep -qi 'noindex' && pass "V7: En-tête X-Robots-Tag noindex présent" || fail "V7: En-tête X-Robots-Tag noindex absent"
  else
    fail "V7: --preprod-url requis en mode --post-start pour vérifier Nginx gzip & noindex"
  fi

  echo ""
  echo "### V8. LOGS (ZÉRO FUITE / NOTIFS DÉSACTIVÉES) & SNAPSHOT RÉFÉRENCE"
  RECENT_LOGS="$(journalctl -u scodi-api --since '10 minutes ago' --no-pager 2>/dev/null || true)"
  if echo "${RECENT_LOGS}" | grep -q "Web Push non configuré" && echo "${RECENT_LOGS}" | grep -q "Firebase Admin non configuré"; then
    pass "V8: Logs confirment Web Push et Firebase Admin désactivés"
  else
    fail "V8: Logs de désactivation Web Push / Firebase Admin non trouvés"
  fi
  if echo "${RECENT_LOGS}" | grep -qE 'postgresql://[^ ]+:[^ ]+@|\$2[ab]\$[0-9]{2}\$'; then
    fail "V8: Fuite potentielle de secret/hash détectée dans journalctl !"
  else
    pass "V8: Aucune fuite d'identifiant PG ni de hash bcrypt dans journalctl"
  fi
  if [ -f "${SNAPSHOT_FILE}" ] && sudo -u postgres env -i PATH=/usr/bin:/bin pg_restore --list "${SNAPSHOT_FILE}" >/dev/null 2>&1; then
    pass "V8: Snapshot préprod anonymisé/seedé valide (${SNAPSHOT_FILE})"
  else
    fail "V8: Snapshot ${SNAPSHOT_FILE} absent ou corrompu"
  fi
fi

echo ""
echo "========================================================================"
if [ "${FAILURES}" -eq 0 ]; then
  echo " ✅ VALIDATION PRÉPRODUCTION (${MODE}) : PASS (0 échec)."
  echo "========================================================================"
  exit 0
else
  echo " ❌ VALIDATION PRÉPRODUCTION (${MODE}) : FAIL (${FAILURES} contrôle(s) en échec - ARRÊT)."
  echo "========================================================================"
  exit 1
fi
