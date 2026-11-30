BEGIN;

-- Cuentas de WhatsApp (WiWO Talk): cada conexión crea su propia cuenta con canal 'whatsapp'. Las
-- restricciones de 0015 solo admitían las redes de Metricool y rechazaban esa cuenta (error interno
-- al conectar una subcuenta). Se agrega 'whatsapp' al proveedor y a los canales de la cuenta.
ALTER TABLE social_accounts
  DROP CONSTRAINT IF EXISTS social_accounts_provider_check;

ALTER TABLE social_accounts
  ADD CONSTRAINT social_accounts_provider_check
  CHECK (provider IN (
    'instagram', 'facebook', 'x', 'tiktok', 'youtube', 'linkedin', 'google_business', 'whatsapp'
  ));

ALTER TABLE social_accounts
  DROP CONSTRAINT IF EXISTS social_accounts_channels_valid;

ALTER TABLE social_accounts
  ADD CONSTRAINT social_accounts_channels_valid
  CHECK (
    cardinality(channels) BETWEEN 1 AND 8
    AND channels <@ ARRAY[
      'instagram', 'facebook', 'x', 'tiktok', 'youtube', 'linkedin', 'google_business', 'whatsapp'
    ]::text[]
  );

COMMIT;
