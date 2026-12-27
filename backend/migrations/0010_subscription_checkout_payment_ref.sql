-- Store the verified PayMongo payment id on checkout sessions for audit/idempotency.
ALTER TABLE subscription_checkouts
  ADD COLUMN IF NOT EXISTS provider_payment_id text;
