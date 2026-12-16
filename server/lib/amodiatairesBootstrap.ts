import { sql } from 'drizzle-orm';
import { db } from '../db.js';

let ensurePromise: Promise<void> | null = null;

/**
 * Initialise de manière idempotente le schéma PostgreSQL du module Amodiataires,
 * ainsi que la synchronisation initiale depuis les zones amodiées existantes.
 */
export async function ensureAmodiatairesSchema(): Promise<void> {
  if (ensurePromise) return ensurePromise;

  ensurePromise = (async () => {
    try {
      await db.execute(sql`
        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1
            FROM pg_enum e
            JOIN pg_type t ON t.oid = e.enumtypid
            WHERE t.typname = 'user_role' AND e.enumlabel = 'amodiataire'
          ) THEN
            ALTER TYPE user_role ADD VALUE 'amodiataire';
          END IF;
        EXCEPTION
          WHEN duplicate_object THEN NULL;
          WHEN undefined_object THEN NULL;
        END $$;
      `);

      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS amodiataires (
          id SERIAL PRIMARY KEY,
          user_id INTEGER,
          name TEXT NOT NULL,
          company_name TEXT,
          phone TEXT,
          email TEXT,
          id_number TEXT,
          photo TEXT,
          region TEXT,
          departement TEXT,
          commune TEXT,
          address TEXT,
          notes TEXT,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_by INTEGER,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
      `);

      await db.execute(sql`
        ALTER TABLE zones ADD COLUMN IF NOT EXISTS amodiataire_id INTEGER;
      `);

      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_zones_amodiataire_id ON zones (amodiataire_id);
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_amodiataires_user_id ON amodiataires (user_id);
      `);

      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS amodiataire_licences (
          id SERIAL PRIMARY KEY,
          amodiataire_id INTEGER NOT NULL,
          campagne_id INTEGER,
          campagne_label TEXT,
          licence_number TEXT NOT NULL,
          licence_date DATE,
          receipt_number TEXT,
          amount NUMERIC NOT NULL DEFAULT 0,
          status VARCHAR(30) NOT NULL DEFAULT 'confirmed',
          attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
          notes TEXT,
          confirmed_by INTEGER,
          confirmed_by_name TEXT,
          confirmed_at TIMESTAMP NOT NULL DEFAULT NOW(),
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_amo_licences_amodiataire_id ON amodiataire_licences (amodiataire_id);
      `);

      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS zone_amodiation_payments (
          id SERIAL PRIMARY KEY,
          zone_id INTEGER NOT NULL,
          amodiataire_id INTEGER NOT NULL,
          campagne_id INTEGER,
          campagne_label TEXT,
          superficie_ha DOUBLE PRECISION,
          amount NUMERIC NOT NULL,
          receipt_number TEXT NOT NULL,
          paid_at DATE,
          status VARCHAR(30) NOT NULL DEFAULT 'confirmed',
          attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
          notes TEXT,
          confirmed_by INTEGER,
          confirmed_by_name TEXT,
          confirmed_at TIMESTAMP NOT NULL DEFAULT NOW(),
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_zone_amo_pay_zone_id ON zone_amodiation_payments (zone_id);
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_zone_amo_pay_amodiataire_id ON zone_amodiation_payments (amodiataire_id);
      `);

      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS zone_pisteurs (
          id SERIAL PRIMARY KEY,
          zone_id INTEGER NOT NULL,
          first_name TEXT NOT NULL,
          last_name TEXT NOT NULL,
          phone TEXT,
          attestation_number TEXT,
          receipt_number TEXT,
          photo TEXT,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_by INTEGER,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_zone_pisteurs_zone_id ON zone_pisteurs (zone_id);
      `);

      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS amodiataire_habitat_activities (
          id SERIAL PRIMARY KEY,
          campagne_id INTEGER,
          zone_id INTEGER NOT NULL,
          amodiataire_id INTEGER NOT NULL,
          category VARCHAR(20) NOT NULL,
          activity_type TEXT NOT NULL,
          description TEXT,
          amount_fcfa NUMERIC NOT NULL DEFAULT 0,
          activity_date DATE,
          observations TEXT,
          attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
          status VARCHAR(20) NOT NULL DEFAULT 'pending',
          submitted_by INTEGER,
          validated_by INTEGER,
          validated_by_name TEXT,
          validated_at TIMESTAMP,
          review_notes TEXT,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_amo_habitat_amo_id ON amodiataire_habitat_activities (amodiataire_id);
      `);

      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS amodiataire_socio_investments (
          id SERIAL PRIMARY KEY,
          campagne_id INTEGER,
          zone_id INTEGER NOT NULL,
          amodiataire_id INTEGER NOT NULL,
          commune TEXT,
          village TEXT,
          domain VARCHAR(50) NOT NULL,
          realisation TEXT NOT NULL,
          amount_fcfa NUMERIC NOT NULL DEFAULT 0,
          investment_date DATE,
          observations TEXT,
          attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
          status VARCHAR(20) NOT NULL DEFAULT 'pending',
          submitted_by INTEGER,
          validated_by INTEGER,
          validated_by_name TEXT,
          validated_at TIMESTAMP,
          review_notes TEXT,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_amo_socio_amo_id ON amodiataire_socio_investments (amodiataire_id);
      `);

      // Colonnes géolocalisation (DD / UTM 28N) + personne ressource (témoin) pour Habitat & Socio-économique
      await db.execute(sql`
        ALTER TABLE amodiataire_habitat_activities
          ADD COLUMN IF NOT EXISTS coord_format VARCHAR(10),
          ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
          ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION,
          ADD COLUMN IF NOT EXISTS utm_x DOUBLE PRECISION,
          ADD COLUMN IF NOT EXISTS utm_y DOUBLE PRECISION,
          ADD COLUMN IF NOT EXISTS commune TEXT,
          ADD COLUMN IF NOT EXISTS resource_person_name TEXT,
          ADD COLUMN IF NOT EXISTS resource_person_phone TEXT,
          ADD COLUMN IF NOT EXISTS resource_person_role TEXT;
      `);
      await db.execute(sql`
        ALTER TABLE amodiataire_socio_investments
          ADD COLUMN IF NOT EXISTS coord_format VARCHAR(10),
          ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
          ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION,
          ADD COLUMN IF NOT EXISTS utm_x DOUBLE PRECISION,
          ADD COLUMN IF NOT EXISTS utm_y DOUBLE PRECISION,
          ADD COLUMN IF NOT EXISTS resource_person_name TEXT,
          ADD COLUMN IF NOT EXISTS resource_person_phone TEXT,
          ADD COLUMN IF NOT EXISTS resource_person_role TEXT;
      `);

      // Messagerie de groupe style WhatsApp (Zone amodiée + Guides, et Amodiataires de la Région)
      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS amodiataire_group_messages (
          id SERIAL PRIMARY KEY,
          room_key TEXT NOT NULL,
          room_type VARCHAR(24) NOT NULL,
          room_label TEXT NOT NULL,
          sender_id INTEGER NOT NULL,
          sender_name TEXT NOT NULL,
          sender_role TEXT NOT NULL,
          content TEXT NOT NULL,
          attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
      `);
      await db.execute(sql`
        CREATE INDEX IF NOT EXISTS idx_amo_grp_msg_room_created
        ON amodiataire_group_messages (room_key, created_at DESC);
      `);

      await db.execute(sql`
        CREATE TABLE IF NOT EXISTS amodiataire_group_reads (
          room_key TEXT NOT NULL,
          user_id INTEGER NOT NULL,
          last_read_at TIMESTAMP NOT NULL DEFAULT NOW(),
          PRIMARY KEY (room_key, user_id)
        );
      `);

      // Synchronisation initiale idempotente : relier les zones amodiées existantes
      // qui ont un responsible_name mais pas encore d'amodiataire_id.
      const unlinkedZones = await db.execute(sql`
        SELECT
          id,
          name,
          responsible_name,
          responsible_phone,
          responsible_email,
          responsible_photo,
          region,
          departement,
          commune
        FROM zones
        WHERE LOWER(COALESCE(type, '')) LIKE '%amodi%'
          AND amodiataire_id IS NULL
          AND TRIM(COALESCE(responsible_name, '')) <> ''
        ORDER BY id ASC
      `);
      const zoneRows: any[] = Array.isArray(unlinkedZones)
        ? unlinkedZones
        : (unlinkedZones as any)?.rows || [];

      for (const z of zoneRows) {
        const cleanName = String(z.responsible_name || '').trim();
        if (!cleanName) continue;

        const existingAmoRes = await db.execute(sql`
          SELECT id FROM amodiataires
          WHERE LOWER(TRIM(name)) = LOWER(TRIM(${cleanName}))
          LIMIT 1
        `);
        const existingRows: any[] = Array.isArray(existingAmoRes)
          ? existingAmoRes
          : (existingAmoRes as any)?.rows || [];

        let amoId: number | null = existingRows[0]?.id ? Number(existingRows[0].id) : null;
        if (!amoId) {
          const inserted = await db.execute(sql`
            INSERT INTO amodiataires (
              name, phone, email, photo, region, departement, commune, is_active
            ) VALUES (
              ${cleanName},
              ${z.responsible_phone || null},
              ${z.responsible_email || null},
              ${z.responsible_photo || null},
              ${z.region || null},
              ${z.departement || null},
              ${z.commune || null},
              TRUE
            )
            RETURNING id
          `);
          const insRows: any[] = Array.isArray(inserted)
            ? inserted
            : (inserted as any)?.rows || [];
          amoId = insRows[0]?.id ? Number(insRows[0].id) : null;
        }

        if (amoId) {
          await db.execute(sql`
            UPDATE zones
            SET amodiataire_id = ${amoId}, updated_at = NOW()
            WHERE id = ${Number(z.id)} AND amodiataire_id IS NULL
          `);
        }
      }
    } catch (err) {
      ensurePromise = null;
      throw err;
    }
  })();

  return ensurePromise;
}
