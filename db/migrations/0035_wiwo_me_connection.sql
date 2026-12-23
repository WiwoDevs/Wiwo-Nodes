BEGIN;

-- Conexión con wiwo.me (hub MCP del ecosistema WiWO): la llave que un admin pega en Configuración →
-- Integraciones → «wiwo.me · Live». Va cifrada con la clave de credenciales de la API
-- (CredentialVault), nunca en variables de entorno. Una fila por organización. `last_result` solo
-- lleva conteos y fechas del último envío.
CREATE TABLE IF NOT EXISTS wiwo_me_connection (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  encrypted_key text NOT NULL,
  key_hint text NOT NULL CHECK (length(key_hint) BETWEEN 1 AND 8),
  connected_by text NOT NULL,
  connected_at timestamptz NOT NULL DEFAULT now(),
  last_result jsonb NOT NULL DEFAULT '{}'::jsonb
);

ALTER TABLE wiwo_me_connection ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wiwo_me_connection_tenant_isolation ON wiwo_me_connection;

CREATE POLICY wiwo_me_connection_tenant_isolation ON wiwo_me_connection
  USING (organization_id = current_organization_id())
  WITH CHECK (organization_id = current_organization_id());

COMMIT;
