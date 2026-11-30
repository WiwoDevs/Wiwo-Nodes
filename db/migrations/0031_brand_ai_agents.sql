BEGIN;

-- Asistente IA por marca (pedido del usuario, noviembre 2026): personalidad, mensajes por defecto,
-- reglas de traspaso a una persona y si responde solo los mensajes directos. Lo ajustan
-- supervisores y admins desde «Asistente IA». Una fila por marca; la configuración va en jsonb
-- (ver BrandAiAgent en server/types.ts). No guarda claves ni datos de clientes.
CREATE TABLE IF NOT EXISTS brand_ai_agents (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  brand_key text NOT NULL CHECK (length(brand_key) BETWEEN 1 AND 120),
  config jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, brand_key)
);

ALTER TABLE brand_ai_agents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS brand_ai_agents_tenant_isolation ON brand_ai_agents;

CREATE POLICY brand_ai_agents_tenant_isolation ON brand_ai_agents
  USING (organization_id = current_organization_id())
  WITH CHECK (organization_id = current_organization_id());

COMMIT;
