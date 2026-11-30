BEGIN;

-- WiWO Talk (HighLevel): token de integración privada de la AGENCIA, solo para listar sus subcuentas
-- (scope locations.readonly) y conectarlas una a una sin buscar cada Location ID. No da acceso a
-- conversaciones. Va cifrado con la clave de credenciales de la API (CredentialVault), nunca en
-- variables de entorno. Una fila por organización.
CREATE TABLE IF NOT EXISTS wiwo_talk_agency (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  company_id text NOT NULL CHECK (company_id ~ '^[A-Za-z0-9_-]{6,64}$'),
  encrypted_token text NOT NULL,
  token_hint text NOT NULL CHECK (length(token_hint) BETWEEN 1 AND 8),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE wiwo_talk_agency ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS wiwo_talk_agency_tenant_isolation ON wiwo_talk_agency;

CREATE POLICY wiwo_talk_agency_tenant_isolation ON wiwo_talk_agency
  USING (organization_id = current_organization_id())
  WITH CHECK (organization_id = current_organization_id());

COMMIT;
