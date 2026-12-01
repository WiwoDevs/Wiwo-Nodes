BEGIN;

-- Respuesta privada (DM) a comentarios de posts elegidos (pedido del usuario, diciembre 2026).
-- Cada marca se conecta con su subcuenta de WiWO Talk (HighLevel): un workflow de la subcuenta
-- avisa de cada comentario, wiwo.sac decide si responde y deja el texto en un campo del contacto,
-- y el workflow lo envía como respuesta privada. Separada de las conexiones de WhatsApp: no trae
-- chats. El registro va en jsonb (ver CommentDmConnection en server/types.ts); el token de
-- integración privada y el secreto del webhook van cifrados con la clave de credenciales de la API.
CREATE TABLE IF NOT EXISTS comment_dm_connections (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  brand_key text NOT NULL CHECK (length(brand_key) BETWEEN 1 AND 120),
  location_id text NOT NULL CHECK (location_id ~ '^[A-Za-z0-9_-]{6,64}$'),
  record jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, brand_key),
  UNIQUE (organization_id, location_id)
);

ALTER TABLE comment_dm_connections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS comment_dm_connections_tenant_isolation ON comment_dm_connections;

CREATE POLICY comment_dm_connections_tenant_isolation ON comment_dm_connections
  USING (organization_id = current_organization_id())
  WITH CHECK (organization_id = current_organization_id());

COMMIT;
