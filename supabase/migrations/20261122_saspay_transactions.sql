-- ============================================================================
-- PI INVEST AFRICA — MIGRATION TABLE TRANSACTIONS (INTÉGRATION SASPAY)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Création ou mise à jour idempotente de la table public.transactions
CREATE TABLE IF NOT EXISTS public.transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  plan_id text,
  type text NOT NULL DEFAULT 'recharge',
  title text,
  amount numeric NOT NULL CHECK (amount >= 0),
  net_amount numeric,
  currency text NOT NULL DEFAULT 'XOF',
  saspay_session_id text,
  saspay_payment_id text,
  status text NOT NULL DEFAULT 'pending',
  phone_number text,
  country text,
  payment_method text,
  receipt_status text,
  receipt_ref text,
  description text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Colonnes ajoutées en toute sécurité si la table existait déjà
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS plan_id text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'XOF';
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS saspay_session_id text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS saspay_payment_id text;

-- Mise à jour de la contrainte de statut pour supporter pending / paid / failed ainsi que completed / approved / rejected
ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_status_check;
ALTER TABLE public.transactions ADD CONSTRAINT transactions_status_check CHECK (
  status IN ('pending', 'paid', 'failed', 'completed', 'approved', 'rejected')
);

-- Index d'unicité et de performance (idempotence webhook + verify)
CREATE INDEX IF NOT EXISTS idx_transactions_user_id ON public.transactions(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_saspay_session_id
  ON public.transactions(saspay_session_id)
  WHERE saspay_session_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_saspay_payment_id
  ON public.transactions(saspay_payment_id)
  WHERE saspay_payment_id IS NOT NULL;

-- 2. Activation RLS : un utilisateur ne voit et ne crée que ses propres transactions
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Transactions: lecture par propriétaire ou admin" ON public.transactions;
CREATE POLICY "Transactions: lecture par propriétaire ou admin"
  ON public.transactions
  FOR SELECT
  USING (auth.uid() = user_id OR public.is_pi_admin());

DROP POLICY IF EXISTS "Transactions: insertion par propriétaire ou admin" ON public.transactions;
CREATE POLICY "Transactions: insertion par propriétaire ou admin"
  ON public.transactions
  FOR INSERT
  WITH CHECK (auth.uid() = user_id OR public.is_pi_admin());

DROP POLICY IF EXISTS "Transactions: mise à jour par admin" ON public.transactions;
CREATE POLICY "Transactions: mise à jour par admin"
  ON public.transactions
  FOR UPDATE
  USING (public.is_pi_admin())
  WITH CHECK (public.is_pi_admin());
