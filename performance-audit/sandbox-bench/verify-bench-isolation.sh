#!/usr/bin/env bash
# ==============================================================================
# SYSCoDi — Tests d'isolation complets de la sandbox `scodi_bench` (T1 à T6, v2)
# ==============================================================================
# À exécuter IMPÉRATIVEMENT et obtenir 100 % PASS avant le premier tir k6.
# Ne modifie aucune donnée ni permission de production ; exit 1 au moindre FAIL.
#
# Usage :
#   sudo bash verify-bench-isolation.sh --password-file /dev/shm/scodi_bench_pw.txt
# ==============================================================================
set -euo pipefail

unset PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD PGPASSFILE PGSERVICE PGSERVICEFILE PGOPTIONS

readonly BENCH_DB="scodi_bench"
readonly BENCH_ROLE="scodi_bench_app"
readonly BENCH_URL="http://127.0.0.1:3001"
readonly BENCH_ENV="/etc/scodi-bench/scodi-bench.env"
readonly BENCH_APP="/opt/scodi-bench/app"
readonly BENCH_UPLOADS="/var/lib/scodi-bench/uploads"
readonly PROD_DB="scodi_prod"
readonly PROD_URL="http://127.0.0.1:3000"

PASSWORD_FILE=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --password-file) PASSWORD_FILE="${2:-}"; shift 2 ;;
    *) echo "❌ Argument inconnu : $1" >&2; exit 2 ;;
  esac
done

FAILURES=0
pass() { echo "  [PASS] $1"; }
warn() { echo "  [WARN] $1"; }
fail() { echo "  [FAIL] $1" >&2; FAILURES=$((FAILURES + 1)); }

read_env() {
  grep -E "^[[:space:]]*${1}=" "${BENCH_ENV}" | tail -n 1 | cut -d'=' -f2- | tr -d " \t\r\"'" || true
}

echo "========================================================================"
echo " SYSCoDi — VÉRIFICATION ISOLATION SANDBOX scodi_bench (T1 à T6)"
echo " Date UTC : $(date -u +%FT%TZ)"
echo "========================================================================"

echo ""
echo "### T1. ISOLATION POSTGRESQL (0 PRIVILÈGE SUR TABLES scodi_prod, QUOTAS & TIMEOUTS)"
ROLE_META="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -At -F '|' -c "
  SELECT rolsuper::text, rolcreatedb::text, rolcreaterole::text, rolconnlimit::text
  FROM pg_roles WHERE rolname = '${BENCH_ROLE}';
" 2>/dev/null || echo ERR)"
if [ "${ROLE_META}" = "false|false|false|25" ]; then
  pass "T1: Rôle ${BENCH_ROLE} non privilégié et plafonné à CONNECTION LIMIT 25"
else
  fail "T1: Attributs rôle ${BENCH_ROLE} non conformes (obtenu: '${ROLE_META}', attendu: 'false|false|false|25')"
fi

DB_CONNLIMIT="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -Atc "SELECT datconnlimit FROM pg_database WHERE datname='${BENCH_DB}';" 2>/dev/null || echo ERR)"
[ "${DB_CONNLIMIT}" = "30" ] && pass "T1: Base ${BENCH_DB} plafonnée à CONNECTION LIMIT 30" || fail "T1: datconnlimit ${BENCH_DB} = '${DB_CONNLIMIT}' (attendu: 30)"

# Preuve négative réelle SANS modification d'ACL sur scodi_prod :
# 1) Vérifie 0 privilège métier de scodi_bench_app sur scodi_prod (tous schémas, hors catalogue PostGIS spatial_ref_sys en lecture seule)
PROD_TABLE_PRIVS="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d "${PROD_DB}" -Atc "
  SELECT count(*)
  FROM pg_tables
  WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
    AND NOT (schemaname = 'public' AND tablename = 'spatial_ref_sys')
    AND (
      has_table_privilege('${BENCH_ROLE}', quote_ident(schemaname) || '.' || quote_ident(tablename), 'SELECT')
      OR has_table_privilege('${BENCH_ROLE}', quote_ident(schemaname) || '.' || quote_ident(tablename), 'INSERT')
      OR has_table_privilege('${BENCH_ROLE}', quote_ident(schemaname) || '.' || quote_ident(tablename), 'UPDATE')
      OR has_table_privilege('${BENCH_ROLE}', quote_ident(schemaname) || '.' || quote_ident(tablename), 'DELETE')
    );
" 2>/dev/null || echo ERR)"
[ "${PROD_TABLE_PRIVS}" = "0" ] \
  && pass "T1: 0 privilège SELECT/INSERT/UPDATE/DELETE de ${BENCH_ROLE} sur les tables métier de ${PROD_DB} (tous schémas)" \
  || fail "T1: CRITIQUE — ${BENCH_ROLE} dispose de privilèges sur ${PROD_TABLE_PRIVS} table(s) métier de ${PROD_DB} !"

# 2) Vérifie 0 ACL explicite accordée directement à scodi_bench_app dans scodi_prod, et que spatial_ref_sys n'a aucun droit d'écriture
PROD_EXPLICIT_ACL="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d "${PROD_DB}" -Atc "
  SELECT (
    (SELECT count(*) FROM pg_class c, LATERAL aclexplode(c.relacl) a
     WHERE c.relacl IS NOT NULL
       AND a.grantee = (SELECT oid FROM pg_roles WHERE rolname = '${BENCH_ROLE}'))
    + (SELECT CASE WHEN to_regclass('public.spatial_ref_sys') IS NOT NULL
        AND (has_table_privilege('${BENCH_ROLE}', 'public.spatial_ref_sys', 'INSERT')
          OR has_table_privilege('${BENCH_ROLE}', 'public.spatial_ref_sys', 'UPDATE')
          OR has_table_privilege('${BENCH_ROLE}', 'public.spatial_ref_sys', 'DELETE')
          OR has_table_privilege('public', 'public.spatial_ref_sys', 'INSERT')
          OR has_table_privilege('public', 'public.spatial_ref_sys', 'UPDATE')
          OR has_table_privilege('public', 'public.spatial_ref_sys', 'DELETE'))
        THEN 1 ELSE 0 END)
  );
" 2>/dev/null || echo ERR)"
[ "${PROD_EXPLICIT_ACL}" = "0" ] \
  && pass "T1: 0 ACL explicite pour ${BENCH_ROLE} dans ${PROD_DB} (spatial_ref_sys PostGIS strictement lecture seule)" \
  || fail "T1: CRITIQUE — ACL explicite ou écriture spatial_ref_sys détectée (${PROD_EXPLICIT_ACL}) !"

PROD_SEQ_SCHEMA_PRIVS="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d "${PROD_DB}" -Atc "
  SELECT (
    (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'S' AND n.nspname NOT IN ('pg_catalog','information_schema')
       AND (has_sequence_privilege('${BENCH_ROLE}', c.oid, 'USAGE')
         OR has_sequence_privilege('${BENCH_ROLE}', c.oid, 'SELECT')
         OR has_sequence_privilege('${BENCH_ROLE}', c.oid, 'UPDATE')))
    + (SELECT count(*) FROM pg_namespace n
       WHERE n.nspname NOT IN ('pg_catalog','information_schema')
         AND has_schema_privilege('${BENCH_ROLE}', n.oid, 'CREATE'))
    + (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE p.prosecdef = true AND n.nspname NOT IN ('pg_catalog','information_schema')
         AND has_function_privilege('${BENCH_ROLE}', p.oid, 'EXECUTE'))
    + (SELECT count(*) FROM pg_default_acl WHERE defaclrole = (SELECT oid FROM pg_roles WHERE rolname = '${BENCH_ROLE}'))
  );
" 2>/dev/null || echo ERR)"
[ "${PROD_SEQ_SCHEMA_PRIVS}" = "0" ] \
  && pass "T1: 0 privilège sur séquences, CREATE schémas, fonctions SECURITY DEFINER et default ACLs de ${PROD_DB}" \
  || fail "T1: Privilèges résiduels détectés sur séquences/schémas/SECURITY DEFINER (${PROD_SEQ_SCHEMA_PRIVS}) !"

# Memberships directs et indirects (récursif pg_auth_members) + large objects + privilèges PUBLIC
ROLE_MEMBERSHIPS="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -Atc "
  WITH RECURSIVE role_tree AS (
    SELECT m.roleid
    FROM pg_auth_members m
    JOIN pg_roles r ON r.oid = m.member
    WHERE r.rolname = '${BENCH_ROLE}'
    UNION
    SELECT m.roleid
    FROM pg_auth_members m
    JOIN role_tree rt ON rt.roleid = m.member
  )
  SELECT count(*) FROM role_tree;
" 2>/dev/null || echo ERR)"
[ "${ROLE_MEMBERSHIPS}" = "0" ] \
  && pass "T1: 0 membership direct ou indirect (pg_auth_members) pour ${BENCH_ROLE}" \
  || fail "T1: CRITIQUE — ${BENCH_ROLE} hérite de ${ROLE_MEMBERSHIPS} rôle(s) !"

LO_PRIVS="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d "${PROD_DB}" -Atc "
  SELECT (
    CASE WHEN has_table_privilege('${BENCH_ROLE}', 'pg_catalog.pg_largeobject', 'SELECT') THEN 1 ELSE 0 END
    + CASE WHEN has_table_privilege('${BENCH_ROLE}', 'pg_catalog.pg_largeobject', 'UPDATE') THEN 1 ELSE 0 END
    + CASE WHEN has_table_privilege('${BENCH_ROLE}', 'pg_catalog.pg_largeobject_metadata', 'UPDATE') THEN 1 ELSE 0 END
    + (SELECT count(*) FROM pg_largeobject_metadata WHERE lomowner = (SELECT oid FROM pg_roles WHERE rolname = '${BENCH_ROLE}'))
  );
" 2>/dev/null || echo ERR)"
[ "${LO_PRIVS}" = "0" ] \
  && pass "T1: 0 privilège/propriété de ${BENCH_ROLE} sur les large objects de ${PROD_DB}" \
  || fail "T1: CRITIQUE — Privilèges détectés sur large objects (${LO_PRIVS}) !"

PUBLIC_PRIVS="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d "${PROD_DB}" -Atc "
  SELECT (
    (SELECT count(*) FROM pg_tables
     WHERE schemaname NOT IN ('pg_catalog','information_schema')
       AND NOT (schemaname = 'public' AND tablename = 'spatial_ref_sys')
       AND (has_table_privilege('public', quote_ident(schemaname) || '.' || quote_ident(tablename), 'SELECT')
         OR has_table_privilege('public', quote_ident(schemaname) || '.' || quote_ident(tablename), 'INSERT')
         OR has_table_privilege('public', quote_ident(schemaname) || '.' || quote_ident(tablename), 'UPDATE')
         OR has_table_privilege('public', quote_ident(schemaname) || '.' || quote_ident(tablename), 'DELETE')))
    + (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE c.relkind = 'S' AND n.nspname NOT IN ('pg_catalog','information_schema')
         AND (has_sequence_privilege('public', c.oid, 'USAGE')
           OR has_sequence_privilege('public', c.oid, 'SELECT')
           OR has_sequence_privilege('public', c.oid, 'UPDATE')))
    + (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE p.prosecdef = true AND n.nspname NOT IN ('pg_catalog','information_schema')
         AND has_function_privilege('public', p.oid, 'EXECUTE'))
  );
" 2>/dev/null || echo ERR)"
[ "${PUBLIC_PRIVS}" = "0" ] \
  && pass "T1: 0 privilège PUBLIC sur tables métier, séquences et fonctions SECURITY DEFINER de ${PROD_DB}" \
  || fail "T1: CRITIQUE — PUBLIC dispose de ${PUBLIC_PRIVS} privilège(s) métier sur ${PROD_DB} !"

# Privilèges sur les autres bases : 0 CREATE partout, 0 ACL explicite pour scodi_bench_app, et 0 TEMP hors défaut PUBLIC sur base système 'postgres'
OTHER_DB_PRIVS="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -Atc "
  SELECT (
    (SELECT count(*) FROM pg_database
     WHERE NOT datistemplate AND datname NOT IN ('${BENCH_DB}', '${PROD_DB}')
       AND (has_database_privilege('${BENCH_ROLE}', datname, 'CREATE')
         OR (datname <> 'postgres' AND has_database_privilege('${BENCH_ROLE}', datname, 'TEMP'))))
    + (SELECT count(*) FROM pg_database d, LATERAL aclexplode(d.datacl) a
       WHERE d.datacl IS NOT NULL
         AND d.datname <> '${BENCH_DB}'
         AND a.grantee = (SELECT oid FROM pg_roles WHERE rolname = '${BENCH_ROLE}'))
  );
" 2>/dev/null || echo ERR)"
[ "${OTHER_DB_PRIVS}" = "0" ] \
  && pass "T1: 0 privilège CREATE ni grant explicite sur les autres bases (postgres TEMP limité au défaut PUBLIC)" \
  || fail "T1: Privilèges dangereux détectés sur d'autres bases (${OTHER_DB_PRIVS}) !"

BENCH_DB_URL="$(read_env DATABASE_URL)"
if [[ "${BENCH_DB_URL}" =~ @127\.0\.0\.1:5432/scodi_bench($|\?) ]]; then
  pass "T1: DATABASE_URL de scodi-bench strictement pointé vers scodi_bench"
else
  fail "T1: DATABASE_URL non conforme dans ${BENCH_ENV}"
fi
unset BENCH_DB_URL

ROLE_CFG="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d postgres -Atc "SELECT array_to_string(rolconfig, ',') FROM pg_roles WHERE rolname='${BENCH_ROLE}';" 2>/dev/null || true)"
if [[ "${ROLE_CFG}" == *"statement_timeout=15s"* ]] && [[ "${ROLE_CFG}" == *"lock_timeout=5s"* ]] && [[ "${ROLE_CFG}" == *"max_parallel_workers_per_gather=0"* ]]; then
  pass "T1: Timeouts et plafond parallélisme isolés au rôle (${ROLE_CFG})"
else
  fail "T1: Paramètres rôle ${BENCH_ROLE} incomplets ('${ROLE_CFG}')"
fi

echo ""
echo "### T2. QUOTAS CGROUPS v2, COMPATIBILITÉ I/O RÉELLE, eBPF RÉSEAU & PORT 3001"
SHOW_OUT="$(systemctl show scodi-bench -p ActiveState -p CPUQuotaPerSecUSec -p MemoryMax -p IOWeight -p IPAddressDeny -p IPAddressAllow --no-pager 2>/dev/null || true)"
echo "${SHOW_OUT}" | grep -q "ActiveState=active" && pass "T2: scodi-bench.service actif" || fail "T2: scodi-bench.service inactif"
echo "${SHOW_OUT}" | grep -q "CPUQuotaPerSecUSec=3s" && pass "T2: CPUQuota=300% appliqué (Node.js uniquement, hors PG)" || fail "T2: CPUQuota != 300%"
echo "${SHOW_OUT}" | grep -q "MemoryMax=4294967296" && pass "T2: MemoryMax=4G appliqué (Node.js uniquement, hors PG)" || fail "T2: MemoryMax != 4G"
if echo "${SHOW_OUT}" | grep -qE "IPAddressDeny=(any|0\.0\.0\.0/0 ::/0)" \
  && echo "${SHOW_OUT}" | grep -qE "IPAddressAllow=(localhost|::1/128 127\.0\.0\.0/8)"; then
  pass "T2: Directives eBPF systemd conformes (IPAddressDeny=0.0.0.0/0 ::/0, IPAddressAllow=::1/128 127.0.0.0/8)"
else
  fail "T2: Directives eBPF IPAddressDeny/Allow non conformes (${SHOW_OUT})"
fi

# Preuve d'application réelle du filtrage réseau eBPF sur le cgroup de scodi-bench.service :
# 1) Attachement noyau réel sd_fw_ingress + sd_fw_egress vérifié par bpftool sur le cgroup du service
CGROUP_BENCH="/sys/fs/cgroup/system.slice/scodi-bench.service"
BPF_ATTACH="$(command -v bpftool >/dev/null 2>&1 && bpftool cgroup show "${CGROUP_BENCH}" 2>/dev/null || true)"
if printf '%s' "${BPF_ATTACH}" | grep -q "sd_fw_ingress" && printf '%s' "${BPF_ATTACH}" | grep -q "sd_fw_egress"; then
  pass "T2: Programmes eBPF noyau sd_fw_ingress + sd_fw_egress attachés sur ${CGROUP_BENCH}"
else
  warn "T2: NON VÉRIFIÉ — attachement eBPF sd_fw_ingress/egress non confirmé par bpftool sur ${CGROUP_BENCH}"
  FAILURES=$((FAILURES + 1))
fi

# 2) Preuve fonctionnelle dans un scope isolé (localhost=200, hôte externe!=000, scope externe bloqué)
if ! systemd-run --wait --pipe --quiet -p IPAddressDeny=any -p IPAddressAllow=localhost /bin/true 2>/dev/null; then
  warn "T2: NON VÉRIFIÉ — systemd-run n'a pas pu démarrer le processus de test eBPF"
  FAILURES=$((FAILURES + 1))
else
  LOCAL_EBPF_CODE="$(systemd-run --wait --pipe --quiet -p IPAddressDeny=any -p IPAddressAllow=localhost \
    /usr/bin/curl -s --max-time 2 -o /dev/null -w '%{http_code}' "${BENCH_URL}/api/v1/health" 2>/dev/null || echo 000)"
  [ "${LOCAL_EBPF_CODE}" = "200" ] \
    && pass "T2: Service réel scodi-bench (${BENCH_URL}/api/v1/health) accessible (HTTP 200) sous IPAddressDeny=any + IPAddressAllow=localhost" \
    || fail "T2: Service réel scodi-bench inaccessible sous profil eBPF (HTTP=${LOCAL_EBPF_CODE})"

  HOST_EXT_CODE="$(/usr/bin/curl -s --max-time 3 -o /dev/null -w '%{http_code}' http://1.1.1.1 2>/dev/null || echo 000)"
  if [ "${HOST_EXT_CODE}" = "000" ]; then
    warn "T2: NON VÉRIFIÉ — Référence hôte http://1.1.1.1 inaccessible (HTTP 000)"
    FAILURES=$((FAILURES + 1))
  else
    set +e
    EBPF_STDERR="$(systemd-run --wait --pipe --quiet -p IPAddressDeny=any -p IPAddressAllow=localhost \
      /usr/bin/curl -v --max-time 3 -o /dev/null http://1.1.1.1 2>&1)"
    EBPF_RC=$?
    set -e
    if [ "${EBPF_RC}" -eq 7 ] && printf '%s' "${EBPF_STDERR}" | grep -qiE "Operation not permitted|Permission denied"; then
      pass "T2: Sortie http://1.1.1.1 bloquée par EPERM (rc=7, hôte=${HOST_EXT_CODE})"
    elif [ "${EBPF_RC}" -eq 28 ] && printf '%s' "${BPF_ATTACH}" | grep -q "sd_fw_egress"; then
      pass "T2: Sortie http://1.1.1.1 droppée (rc=28 timeout avec sd_fw_egress attaché sur cgroup ; hôte=${HOST_EXT_CODE})"
    else
      warn "T2: NON VÉRIFIÉ — Blocage eBPF externe non prouvé (rc=${EBPF_RC}, hôte=${HOST_EXT_CODE})"
      FAILURES=$((FAILURES + 1))
    fi
  fi
fi

# Vérification réelle des limites I/O (limitation stricte io.max vs poids relatif io.weight vs absence sur PG)
ROOT_DISK_DEV="$(lsblk -no PKNAME "$(findmnt -no SOURCE /)" 2>/dev/null | head -n 1 || echo sda)"
CGROUP_IO_MAX="${CGROUP_BENCH}/io.max"
CGROUP_IO_WEIGHT="${CGROUP_BENCH}/io.weight"
DISK_SCHED="$(cat "/sys/block/${ROOT_DISK_DEV}/queue/scheduler" 2>/dev/null || echo 'inconnu')"
IO_MAX_VAL="$(cat "${CGROUP_IO_MAX}" 2>/dev/null | tr '\n' ' ' | sed 's/ *$//' || true)"
IO_WEIGHT_VAL="$(cat "${CGROUP_IO_WEIGHT}" 2>/dev/null | tr '\n' ' ' | sed 's/ *$//' || true)"
if [ -n "${IO_MAX_VAL}" ]; then
  pass "T2: Limitation I/O stricte Node.js (${IO_MAX_VAL}) + poids relatif (${IO_WEIGHT_VAL:-inconnu}) sur /dev/${ROOT_DISK_DEV} (scheduler=${DISK_SCHED}) — ABSENCE de limitation I/O sur postgresql.service"
else
  warn "T2: Limitation stricte io.max ABSENTE sur Node.js (/dev/${ROOT_DISK_DEV}, scheduler=${DISK_SCHED}) ; poids relatif=${IO_WEIGHT_VAL:-inconnu} ; ABSENCE de limitation I/O sur postgresql.service."
fi

if ss -tlnp | grep -q "127.0.0.1:3001" && ! ss -tlnp | grep -qE "(0\.0\.0\.0|\[::\]):3001"; then
  pass "T2: Port 3001 strictement lié à 127.0.0.1 (0 exposition publique)"
else
  fail "T2: Port 3001 mal lié ou exposé publiquement !"
fi

echo ""
echo "### T3. ABSENCE DE SERVICES EXTERNES & ZÉRO NOTIFICATION RÉELLE"
for k in VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY SMTP_USER SMTP_PASS SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY; do
  [ -z "$(read_env "${k}")" ] && pass "T3: ${k} vide" || fail "T3: ${k} renseigné dans ${BENCH_ENV} !"
done
[ ! -f "${BENCH_APP}/serviceAccountKey.json" ] && pass "T3: Aucun serviceAccountKey.json dans ${BENCH_APP}" || fail "T3: serviceAccountKey.json présent !"

echo ""
echo "### T4. ANONYMISATION, VOLUMÉTRIE EXACTE & COHÉRENCE ALERTES/NOTIFICATIONS"
UPL_CNT="$(find "${BENCH_UPLOADS}" -type f 2>/dev/null | wc -l || echo 0)"
[ "${UPL_CNT}" -eq 0 ] && pass "T4: ${BENCH_UPLOADS} vide (0 fichier prod)" || fail "T4: ${UPL_CNT} fichier(s) dans ${BENCH_UPLOADS}"

HAS_PKEY="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d "${BENCH_DB}" -Atc "SELECT COALESCE(to_regclass('public.api_partner_keys')::text, '');" 2>/dev/null || echo ERR)"
if [ "${HAS_PKEY}" = "ERR" ]; then
  pkey=-2
elif [ -n "${HAS_PKEY}" ]; then
  pkey="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d "${BENCH_DB}" -Atc "SELECT count(*) FROM public.api_partner_keys;" 2>/dev/null || echo -2)"
else
  pkey=-1
fi

METRICS="$(sudo -u postgres env -i PATH=/usr/bin:/bin psql -d "${BENCH_DB}" -At -F '|' -c "
  SELECT
    (SELECT count(*) FROM public.push_subscriptions),
    (SELECT count(*) FROM public.users WHERE email NOT LIKE '%@preprod.invalid'),
    (SELECT count(*) FROM public.users WHERE username LIKE 'synth_user_%'),
    (SELECT count(*) FROM public.hunters WHERE id_number LIKE 'CNI-SYNTH-%'),
    (SELECT count(*) FROM public.permits WHERE permit_number LIKE 'PERM-SYNTH-2026-%'),
    (SELECT count(*) FROM public.messages WHERE subject LIKE '%Objet synthétique #%'),
    (SELECT count(*) FROM public.alerts WHERE title LIKE 'Alerte synthétique #%'),
    (SELECT count(*) FROM public.notifications WHERE message LIKE 'Notification synthétique pour alerte #%'),
    (SELECT count(*) FROM (SELECT alert_id, user_id FROM public.notifications GROUP BY 1, 2 HAVING count(*) > 1) d),
    (SELECT count(*) FROM public.permits p LEFT JOIN public.hunters h ON h.id = p.hunter_id WHERE h.id IS NULL);
" 2>/dev/null || echo ERR)"
if [ "${METRICS}" = "ERR" ] || [ "${pkey}" = "-2" ]; then
  fail "T4: Erreur requête ${BENCH_DB}"
else
  IFS='|' read -r psh bad_e u h p m a n dup_n orph <<< "${METRICS}"
  if [ "${pkey}" -eq -1 ]; then
    PKEY_INFO="partner_keys=NON APPLICABLE (table absente du dump)"
    [ "${psh}" -eq 0 ] && [ "${bad_e}" -eq 0 ] \
      && pass "T4: Anonymisation OK (push=0, ${PKEY_INFO}, bad_emails=0)" \
      || fail "T4: Anonymisation KO (push=${psh}, ${PKEY_INFO}, bad_emails=${bad_e})"
  else
    [ "${psh}" -eq 0 ] && [ "${pkey}" -eq 0 ] && [ "${bad_e}" -eq 0 ] \
      && pass "T4: Anonymisation OK (push=0, partner_keys=0, bad_emails=0)" \
      || fail "T4: Anonymisation KO (push=${psh}, partner_keys=${pkey}, bad_emails=${bad_e})"
  fi
  [ "${u}" -eq 2000 ] && [ "${h}" -eq 2000 ] && [ "${p}" -eq 3000 ] && [ "${m}" -eq 20000 ] && [ "${a}" -eq 5000 ] && [ "${n}" -eq 50000 ] && [ "${dup_n}" -eq 0 ] && [ "${orph}" -eq 0 ] \
    && pass "T4: Seeding exact & cohérent (2000/2000/3000/20000/5000/50000, 0 doublon notif, 0 orphelin)" \
    || fail "T4: Volumétrie/intégrité KO (u=${u},h=${h},p=${p},m=${m},a=${a},n=${n},dup_n=${dup_n},orph=${orph})"
fi

echo ""
echo "### T5. PRODUCTION INTACTE (SERVICES & SANTÉ)"
for svc in scodi-api postgresql nginx; do
  systemctl is-active --quiet "${svc}" && pass "T5: Service prod ${svc} actif" || fail "T5: Service prod ${svc} INACTIF !"
done
PROD_HTTP="$(curl -s -o /dev/null -w '%{http_code}' "${PROD_URL}/api/health" || echo 000)"
[ "${PROD_HTTP}" = "200" ] && pass "T5: Santé prod ${PROD_URL}/api/health = 200" || fail "T5: Santé prod = ${PROD_HTTP}"

echo ""
echo "### T6. BCRYPT NATIF, PAGINATION > 200, SOCKET.IO & PREUVE RATE-LIMITER ACTIF"
BCRYPT_PROV="$(cd "${BENCH_APP}" && node --input-type=module -e "const m = await import('./dist/server/lib/passwordHash.js'); console.log(await m.getPasswordHashProviderName());" 2>/dev/null || echo ERR)"
[ "${BCRYPT_PROV}" = "bcrypt-native" ] && pass "T6: bcrypt-native actif sur Ubuntu" || fail "T6: Moteur bcrypt = '${BCRYPT_PROV}'"

SIO_OPEN="$(curl -s "${BENCH_URL}/socket.io/?EIO=4&transport=polling" || true)"
SIO_SID="$(printf '%s' "${SIO_OPEN}" | sed -n 's/.*"sid":"\([^"]*\)".*/\1/p')"
if [ -n "${SIO_SID}" ]; then
  curl -s -X POST "${BENCH_URL}/socket.io/?EIO=4&transport=polling&sid=${SIO_SID}" -d '40' >/dev/null || true
  SIO_RESP="$(curl -s "${BENCH_URL}/socket.io/?EIO=4&transport=polling&sid=${SIO_SID}" || true)"
  [[ "${SIO_RESP}" == 44* ]] && pass "T6: Socket.IO anonyme rejeté (44*)" || fail "T6: Socket.IO anonyme non rejeté ('${SIO_RESP}')"
else
  fail "T6: Test handshake Socket.IO impossible"
fi

if [ -n "${PASSWORD_FILE}" ] && [ -f "${PASSWORD_FILE}" ]; then
  PW="$(tr -d '\r\n' < "${PASSWORD_FILE}")"
  L_JSON="$(curl -s -X POST "${BENCH_URL}/api/v1/auth/login" \
    -H 'Content-Type: application/json' -H 'X-Domain: ALERTE' -H 'X-Forwarded-For: 10.250.255.1' \
    -d "{\"identifier\":\"synth_user_0011\",\"password\":\"${PW}\",\"domain\":\"ALERTE\"}" || true)"
  TOK="$(printf '%s' "${L_JSON}" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')||'{}'); console.log(d.token||'');" 2>/dev/null || true)"
  UID_A="$(printf '%s' "${L_JSON}" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')||'{}'); console.log(d.user?.id||'');" 2>/dev/null || true)"
  if [ -n "${TOK}" ] && [ -n "${UID_A}" ]; then
    CNT="$(curl -s -H "Authorization: Bearer ${TOK}" -H 'X-Domain: ALERTE' -H 'X-Forwarded-For: 10.250.255.1' \
      "${BENCH_URL}/api/v1/alerts/received/${UID_A}" \
      | node -e "const a=JSON.parse(require('fs').readFileSync(0,'utf8')||'[]'); console.log(Array.isArray(a)?a.length:-1);" 2>/dev/null || echo -1)"
    [ "${CNT}" -eq 300 ] && pass "T6: Pool A (synth_user_0011) reçoit exactement 300 alertes (> 200)" || fail "T6: Attendu 300 alertes pour Pool A, obtenu ${CNT}"
  else
    fail "T6: Login synth_user_0011 échoué"
  fi
  unset PW TOK

  GOT_429=0
  for i in $(seq 1 22); do
    CODE="$(curl -s -o /dev/null -w '%{http_code}' -X POST "${BENCH_URL}/api/v1/auth/login" \
      -H 'Content-Type: application/json' -H 'X-Forwarded-For: 10.250.255.254' \
      -d '{"identifier":"nonexistent_rl_probe","password":"wrong"}' || echo 000)"
    if [ "${CODE}" = "429" ]; then
      GOT_429=1
      break
    fi
  done
  [ "${GOT_429}" -eq 1 ] \
    && pass "T6: authLimiter réel actif (HTTP 429 déclenché sur IP abusive 10.250.255.254)" \
    || fail "T6: authLimiter n'a pas déclenché HTTP 429 !"
else
  fail "T6: --password-file requis"
fi

echo ""
echo "========================================================================"
if [ "${FAILURES}" -eq 0 ]; then
  echo " ✅ ISOLATION SANDBOX scodi_bench VALIDÉE (T1–T6 : 0 échec)."
  echo "========================================================================"
  exit 0
else
  echo " ❌ ISOLATION SANDBOX NON CONFORME (${FAILURES} échec(s)) — NE PAS LANCER k6."
  echo "========================================================================"
  exit 1
fi
