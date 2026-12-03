-- ============================================================================
-- PI INVEST AFRICA — MIGRATION SONARAPAY (STATUTS & COLONNES TRANSACTIONS)
-- ============================================================================

ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS plan_id text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'XOF';
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS sonarapay_reference text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS sonarapay_payment_id text;

-- Autoriser les statuts SonaraPay ('en_attente', 'validé') en plus des statuts existants
ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_status_check;
ALTER TABLE public.transactions ADD CONSTRAINT transactions_status_check CHECK (
  status IN (
    'pending',
    'paid',
    'failed',
    'completed',
    'approved',
    'rejected',
    'en_attente',
    'validé'
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_sonarapay_reference
  ON public.transactions(sonarapay_reference)
  WHERE sonarapay_reference IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_sonarapay_payment_id
  ON public.transactions(sonarapay_payment_id)
  WHERE sonarapay_payment_id IS NOT NULL;
