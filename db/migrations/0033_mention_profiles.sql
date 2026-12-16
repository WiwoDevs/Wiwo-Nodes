BEGIN;

-- Menciones e influencers por marca (Reportes → Menciones, pedido del usuario, diciembre 2026).
-- Metricool no entrega los seguidores de quien menciona a la marca en una historia, así que el
-- equipo marca a mano quién es influencer y, si quiere, anota sus seguidores y una nota. La clave
-- es un hash de la red y el usuario (ver mentionPersonKey en server/brand-mentions.ts): la tabla
-- no guarda usuarios ni nombres. El registro va en jsonb (MentionProfile).
CREATE TABLE IF NOT EXISTS mention_profiles (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  person_key text NOT NULL CHECK (person_key ~ '^[A-Za-z0-9_-]{16,64}$'),
  record jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, person_key)
);

ALTER TABLE mention_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS mention_profiles_tenant_isolation ON mention_profiles;

CREATE POLICY mention_profiles_tenant_isolation ON mention_profiles
  USING (organization_id = current_organization_id())
  WITH CHECK (organization_id = current_organization_id());

COMMIT;
