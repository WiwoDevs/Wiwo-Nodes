BEGIN;

-- «Mis cuentas»: las cuentas que cada persona eligió atender. Se guardan por persona para que
-- valgan en cualquier navegador (antes vivían solo en el navegador). NULL = nunca eligió.
ALTER TABLE user_access
  ADD COLUMN IF NOT EXISTS my_account_ids jsonb;

COMMIT;
