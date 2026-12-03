-- ============================================================================
-- PI INVEST AFRICA — CORRECTION DÉFINITIVE DU DÉPÔT AUTOMATIQUE (03/12/2026)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Colonnes de référence et statuts autorisés sur public.transactions
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS reference text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS plan_id text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'XOF';
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS saspay_session_id text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS saspay_payment_id text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS sonarapay_reference text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS sonarapay_payment_id text;

ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS transactions_status_check;
ALTER TABLE public.transactions ADD CONSTRAINT transactions_status_check CHECK (
  status IN (
    'pending',
    'paid',
    'success',
    'failed',
    'completed',
    'approved',
    'rejected',
    'en_attente',
    'validé',
    'valide'
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_reference_unique
  ON public.transactions(reference)
  WHERE reference IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_transactions_receipt_ref
  ON public.transactions(receipt_ref)
  WHERE receipt_ref IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_sonarapay_reference
  ON public.transactions(sonarapay_reference)
  WHERE sonarapay_reference IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_sonarapay_payment_id
  ON public.transactions(sonarapay_payment_id)
  WHERE sonarapay_payment_id IS NOT NULL;

-- 2. Table webhook_logs pour tracer chaque appel webhook
CREATE TABLE IF NOT EXISTS public.webhook_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text,
  reference text,
  amount numeric,
  received_status text,
  transaction_id uuid,
  matched boolean NOT NULL DEFAULT false,
  processed boolean NOT NULL DEFAULT false,
  raw_payload jsonb,
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_webhook_logs_reference ON public.webhook_logs(reference);
CREATE INDEX IF NOT EXISTS idx_webhook_logs_created_at ON public.webhook_logs(created_at DESC);

ALTER TABLE public.webhook_logs ENABLE ROW LEVEL SECURITY;

-- 3. Droits explicites et RLS pour service_role (webhooks serveur + /api/check-deposit)
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL ON TABLE public.profiles TO service_role;
GRANT ALL ON TABLE public.transactions TO service_role;
GRANT ALL ON TABLE public.webhook_logs TO service_role;

DROP POLICY IF EXISTS "Profiles: accès complet service_role" ON public.profiles;
CREATE POLICY "Profiles: accès complet service_role"
  ON public.profiles
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Transactions: accès complet service_role" ON public.transactions;
CREATE POLICY "Transactions: accès complet service_role"
  ON public.transactions
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "WebhookLogs: accès complet service_role" ON public.webhook_logs;
CREATE POLICY "WebhookLogs: accès complet service_role"
  ON public.webhook_logs
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "WebhookLogs: lecture par admin" ON public.webhook_logs;
CREATE POLICY "WebhookLogs: lecture par admin"
  ON public.webhook_logs
  FOR SELECT
  USING (public.is_pi_admin());

-- 4. Activation Supabase Realtime sur profiles & transactions
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.transactions;
    EXCEPTION WHEN duplicate_object THEN
      NULL;
    END;
  END IF;
END $$;

-- 5. Fonction atomique avec verrou FOR UPDATE : passe pending -> success ET solde = solde + montant
CREATE OR REPLACE FUNCTION public.credit_deposit_atomic(
  p_transaction_id uuid,
  p_new_status text DEFAULT 'success',
  p_external_payment_id text DEFAULT NULL,
  p_fallback_amount numeric DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx public.transactions%ROWTYPE;
  v_credit numeric;
  v_new_balance numeric;
  v_target_status text;
  v_has_wallet_col boolean;
  v_has_balance_col boolean;
  v_has_solde_col boolean;
BEGIN
  -- Verrou exclusif sur la ligne transaction pour bloquer tout double crédit concurrent
  SELECT * INTO v_tx
  FROM public.transactions
  WHERE id = p_transaction_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'transaction_not_found');
  END IF;

  -- Si déjà validée / success, ne JAMAIS créditer une 2ème fois
  IF LOWER(COALESCE(v_tx.status, '')) IN ('success', 'validé', 'valide', 'completed', 'paid', 'approved') THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already_processed', true,
      'transaction_id', v_tx.id,
      'user_id', v_tx.user_id,
      'status', v_tx.status,
      'credited_amount', 0
    );
  END IF;

  -- Seules les transactions en attente peuvent être créditées
  IF LOWER(COALESCE(v_tx.status, '')) NOT IN ('en_attente', 'pending') THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'invalid_status',
      'current_status', v_tx.status
    );
  END IF;

  v_target_status := COALESCE(NULLIF(TRIM(p_new_status), ''), 'success');
  v_credit := COALESCE(NULLIF(v_tx.amount, 0), NULLIF(p_fallback_amount, 0), 0);

  UPDATE public.transactions
  SET
    status = v_target_status,
    net_amount = CASE WHEN v_credit > 0 THEN v_credit ELSE net_amount END,
    sonarapay_payment_id = CASE
      WHEN NULLIF(TRIM(p_external_payment_id), '') IS NOT NULL AND COALESCE(payment_method, '') ILIKE '%sonarapay%'
        THEN TRIM(p_external_payment_id)
      ELSE sonarapay_payment_id
    END,
    saspay_payment_id = CASE
      WHEN NULLIF(TRIM(p_external_payment_id), '') IS NOT NULL AND COALESCE(payment_method, '') NOT ILIKE '%sonarapay%'
        THEN COALESCE(saspay_payment_id, TRIM(p_external_payment_id))
      ELSE saspay_payment_id
    END,
    receipt_ref = COALESCE(NULLIF(TRIM(receipt_ref), ''), NULLIF(TRIM(p_external_payment_id), '')),
    reference = COALESCE(NULLIF(TRIM(reference), ''), NULLIF(TRIM(sonarapay_reference), ''), NULLIF(TRIM(receipt_ref), ''), NULLIF(TRIM(p_external_payment_id), ''))
  WHERE id = v_tx.id;

  -- Ajout atomique (toujours solde = solde + montant, jamais de remplacement)
  IF v_credit > 0 AND v_tx.user_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'wallet_balance'
    ) INTO v_has_wallet_col;

    IF v_has_wallet_col THEN
      EXECUTE 'UPDATE public.profiles SET wallet_balance = COALESCE(wallet_balance, 0) + $1 WHERE id = $2 RETURNING wallet_balance'
      INTO v_new_balance
      USING v_credit, v_tx.user_id;
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'balance'
    ) INTO v_has_balance_col;

    IF v_has_balance_col THEN
      EXECUTE 'UPDATE public.profiles SET balance = COALESCE(balance, 0) + $1 WHERE id = $2 RETURNING balance'
      INTO v_new_balance
      USING v_credit, v_tx.user_id;
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'solde'
    ) INTO v_has_solde_col;

    IF v_has_solde_col THEN
      EXECUTE 'UPDATE public.profiles SET solde = COALESCE(solde, 0) + $1 WHERE id = $2 RETURNING solde'
      INTO v_new_balance
      USING v_credit, v_tx.user_id;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'already_processed', false,
    'transaction_id', v_tx.id,
    'user_id', v_tx.user_id,
    'status', v_target_status,
    'credited_amount', v_credit,
    'new_balance', v_new_balance
  );
END;
$$;

-- 6. Variante atomique par référence exacte (pour appels directs par reference)
CREATE OR REPLACE FUNCTION public.credit_deposit_by_reference_atomic(
  p_reference text,
  p_external_payment_id text DEFAULT NULL,
  p_fallback_amount numeric DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx_id uuid;
  v_clean_ref text := NULLIF(TRIM(COALESCE(p_reference, '')), '');
BEGIN
  IF v_clean_ref IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'missing_reference');
  END IF;

  SELECT id INTO v_tx_id
  FROM public.transactions
  WHERE reference = v_clean_ref
     OR sonarapay_reference = v_clean_ref
     OR receipt_ref = v_clean_ref
     OR saspay_payment_id = v_clean_ref
     OR sonarapay_payment_id = v_clean_ref
     OR saspay_session_id = v_clean_ref
     OR id::text = v_clean_ref
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF v_tx_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'transaction_not_found');
  END IF;

  RETURN public.credit_deposit_atomic(v_tx_id, 'success', p_external_payment_id, p_fallback_amount);
END;
$$;

GRANT EXECUTE ON FUNCTION public.credit_deposit_atomic(uuid, text, text, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION public.credit_deposit_by_reference_atomic(text, text, numeric) TO service_role;
