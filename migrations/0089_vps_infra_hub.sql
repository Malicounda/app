-- Migration 0089: VPS Infrastructure Hub, Encrypted Vault, Subscriptions & Disk/RAM Usage History
-- Idempotent migration safe for re-execution.

CREATE TABLE IF NOT EXISTS vps_infra_config (
  id INTEGER PRIMARY KEY DEFAULT 1,
  provider VARCHAR(100) NOT NULL DEFAULT 'OVHcloud',
  vps_name VARCHAR(160) NOT NULL DEFAULT 'VPS SYSCoDi Production',
  vps_plan VARCHAR(160) NOT NULL DEFAULT 'OVHcloud VPS',
  vps_ip VARCHAR(64) NOT NULL DEFAULT '51.161.161.181',
  ssh_port INTEGER NOT NULL DEFAULT 22,
  ssh_user VARCHAR(64) NOT NULL DEFAULT 'ubuntu',
  ssh_password_enc TEXT,
  ssh_key_label VARCHAR(160) NOT NULL DEFAULT 'id_ed25519_scodi_vps',
  panel_url VARCHAR(255) NOT NULL DEFAULT 'https://www.ovh.com/manager/',
  panel_username VARCHAR(160),
  panel_password_enc TEXT,
  allocated_disk_gb NUMERIC(10, 2),
  allocated_ram_gb NUMERIC(10, 2),
  domain_name VARCHAR(160) NOT NULL DEFAULT 'syscodi.org',
  domain_registrar VARCHAR(100) NOT NULL DEFAULT 'OVHcloud',
  domain_expires_at DATE,
  domain_auto_renew BOOLEAN NOT NULL DEFAULT true,
  subscriptions JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by INTEGER
);

INSERT INTO vps_infra_config (id, provider, vps_name, vps_plan, vps_ip, ssh_port, ssh_user, ssh_key_label, domain_name, domain_registrar, subscriptions)
VALUES (
  1,
  'OVHcloud',
  'VPS SYSCoDi Production',
  'OVHcloud VPS (Ubuntu 24.04 LTS)',
  '51.161.161.181',
  22,
  'ubuntu',
  'id_ed25519_scodi_vps',
  'syscodi.org',
  'OVHcloud',
  '[
    {"id":"vps-main","service":"Serveur VPS Production","provider":"OVHcloud","plan":"VPS Ubuntu 24.04","billingCycle":"mensuel","amount":0,"currency":"EUR","paymentStatus":"actif","lastPaidAt":null,"expiresAt":null,"autoRenew":true,"notes":"Hébergement API Node.js, PostgreSQL, Redis et Nginx"},
    {"id":"domain-main","service":"Nom de domaine syscodi.org","provider":"OVHcloud","plan":"Domaine .org + DNS","billingCycle":"annuel","amount":0,"currency":"EUR","paymentStatus":"actif","lastPaidAt":null,"expiresAt":null,"autoRenew":true,"notes":"Certificat SSL HTTPS Let''s Encrypt auto-renouvelé"},
    {"id":"storage-s3","service":"Stockage Objet S3 (Médias)","provider":"OVHcloud / S3","plan":"Object Storage","billingCycle":"mensuel","amount":0,"currency":"EUR","paymentStatus":"actif","lastPaidAt":null,"expiresAt":null,"autoRenew":true,"notes":"Stockage photos, pièces jointes et sauvegardes"}
  ]'::jsonb
)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS vps_usage_snapshots (
  id BIGSERIAL PRIMARY KEY,
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  disk_total_gb NUMERIC(10, 2) NOT NULL DEFAULT 0,
  disk_used_gb NUMERIC(10, 2) NOT NULL DEFAULT 0,
  disk_free_gb NUMERIC(10, 2) NOT NULL DEFAULT 0,
  db_size_gb NUMERIC(10, 4) NOT NULL DEFAULT 0,
  ram_total_mb INTEGER NOT NULL DEFAULT 0,
  ram_used_mb INTEGER NOT NULL DEFAULT 0,
  cpu_load_1m NUMERIC(6, 2) NOT NULL DEFAULT 0,
  uploads_size_gb NUMERIC(10, 4) NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_vps_usage_snapshots_captured_at
  ON vps_usage_snapshots (captured_at DESC);
