-- Lot 2 — Étape 5 : Séquence PostgreSQL atomique pour activity_number (fin de race condition COUNT(*))
-- + Index CONCURRENTLY pour pagination par curseur et sync delta.
-- À exécuter UNIQUEMENT après le redémarrage PostgreSQL prévu à 22h05 (Dakar) et après sauvegarde pg_dump.

CREATE SEQUENCE IF NOT EXISTS public.hunting_activities_seq
  AS BIGINT
  INCREMENT BY 1
  MINVALUE 1
  START WITH 1
  CACHE 1;

SELECT setval(
  'public.hunting_activities_seq',
  GREATEST((SELECT COALESCE(MAX(id), 0) FROM public.hunting_activities), 1),
  true
);

GRANT USAGE, SELECT ON SEQUENCE public.hunting_activities_seq TO PUBLIC;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_hunting_activities_hunter_created_id
  ON public.hunting_activities (hunter_id, created_at DESC, id DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_declaration_especes_hunter_status_created_id
  ON public.declaration_especes (hunter_id, status, created_at DESC, id DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_declaration_especes_guide_created_id
  ON public.declaration_especes (guide_id, created_at DESC, id DESC);
