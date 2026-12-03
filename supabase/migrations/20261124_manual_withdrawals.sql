-- ============================================================================
-- PI INVEST AFRICA — RETRAITS MANUELS AVEC VALIDATION ADMIN & TEMPS RÉEL
-- Fichier : supabase/migrations/20261124_manual_withdrawals.sql
--
-- IMPORTANT :
-- 1. Aucun retrait automatique externe (100% manuel, validé par l'administrateur).
-- 2. Minimum 1 000 FCFA, verrouillage du montant dès la demande, blocage d'une
--    2ème demande tant qu'un retrait est "pending" ("En cours").
-- 3. Validation / refus atomiques par l'administrateur uniquement (is_pi_admin()).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Helper local de formatage FCFA si la migration précédente n'a pas encore été exécutée
CREATE OR REPLACE FUNCTION public._format_fcfa_int(p_amount numeric)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT regexp_replace(ROUND(COALESCE(p_amount, 0))::bigint::text, '\B(?=(\d{3})+(?!\d))', ' ', 'g');
$$;

REVOKE ALL ON FUNCTION public._format_fcfa_int(numeric) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 1. DEMANDE DE RETRAIT MANUEL CÔTÉ UTILISATEUR
-- ============================================================================

CREATE OR REPLACE FUNCTION public.request_manual_withdrawal(
  p_amount numeric,
  p_method text,
  p_phone text,
  p_country text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_amount numeric := FLOOR(COALESCE(p_amount, 0));
  v_net numeric;
  v_method text := TRIM(COALESCE(p_method, ''));
  v_clean_phone text;
  v_profile public.profiles%ROWTYPE;
  v_profile_json jsonb;
  v_current_bal numeric;
  v_new_bal numeric;
  v_has_vip boolean;
  v_country text;
  v_amt_fmt text;
  v_cols text[] := ARRAY['user_id', 'type', 'amount', 'status', 'created_at'];
  v_vals text[] := ARRAY['$1', '''withdrawal''', '$2', '''pending''', 'now()'];
  v_title text;
  v_desc text;
  v_sql text;
  v_inserted public.transactions%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentification requise.');
  END IF;

  IF v_amount < 1000 THEN
    RETURN jsonb_build_object('success', false, 'code', 'min_amount', 'error', 'Retrait minimum 1 000 FCFA');
  END IF;

  IF v_method NOT IN ('SasPay', 'TMoney', 'Flooz', 'Yas/TMoney', 'Wave', 'MTN', 'Moov', 'Orange Money') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Méthode de retrait invalide.');
  END IF;

  v_clean_phone := regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g');
  IF length(v_clean_phone) < 7 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Numéro de téléphone de réception invalide.');
  END IF;

  -- Verrou exclusif sur le profil pour éviter tout double retrait concurrent
  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Profil introuvable.');
  END IF;
  v_profile_json := to_jsonb(v_profile);

  v_has_vip := COALESCE(v_profile.has_purchased, false)
    OR COALESCE((v_profile_json->>'has_active_vip')::boolean, false);
  IF NOT v_has_vip THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'vip_required',
      'error', 'Veuillez activer au moins un plan VIP avant de demander un retrait.'
    );
  END IF;

  -- Interdire un 2ème retrait tant que le 1er est encore "En cours" (pending)
  IF EXISTS (
    SELECT 1
    FROM public.transactions
    WHERE user_id = v_uid
      AND type IN ('withdrawal', 'retrait')
      AND status = 'pending'
  ) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'pending_exists',
      'error', 'Vous avez déjà un retrait en cours de traitement. Attendez sa validation avant d''en lancer un nouveau.'
    );
  END IF;

  v_current_bal := COALESCE(v_profile.wallet_balance, 0);
  IF v_amount > v_current_bal THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'insufficient_balance',
      'error', 'Solde retirable insuffisant pour ce montant.'
    );
  END IF;

  v_new_bal := v_current_bal - v_amount;
  v_net := v_amount - ROUND(v_amount * 0.15);
  v_country := COALESCE(NULLIF(TRIM(p_country), ''), NULLIF(TRIM(v_profile_json->>'country'), ''));
  v_amt_fmt := public._format_fcfa_int(v_amount);
  v_title := format('Retrait %s FCFA - %s - En cours', v_amt_fmt, v_method);
  v_desc := format(
    'Retrait %s FCFA - %s - +%s - En cours (Net à recevoir : %s FCFA)',
    v_amt_fmt,
    v_method,
    v_clean_phone,
    public._format_fcfa_int(v_net)
  );

  -- Bloquer immédiatement le montant sur wallet_balance
  UPDATE public.profiles
  SET wallet_balance = v_new_bal
  WHERE id = v_uid;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name='title') THEN
    v_cols := array_append(v_cols, 'title');
    v_vals := array_append(v_vals, '$3');
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name='description') THEN
    v_cols := array_append(v_cols, 'description');
    v_vals := array_append(v_vals, '$4');
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name='net_amount') THEN
    v_cols := array_append(v_cols, 'net_amount');
    v_vals := array_append(v_vals, '$5');
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name='phone_number') THEN
    v_cols := array_append(v_cols, 'phone_number');
    v_vals := array_append(v_vals, '$6');
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name='country') THEN
    v_cols := array_append(v_cols, 'country');
    v_vals := array_append(v_vals, '$7');
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name='payment_method') THEN
    v_cols := array_append(v_cols, 'payment_method');
    v_vals := array_append(v_vals, '$8');
  END IF;

  v_sql := format(
    'INSERT INTO public.transactions (%s) VALUES (%s) RETURNING *',
    array_to_string(v_cols, ', '),
    array_to_string(v_vals, ', ')
  );

  EXECUTE v_sql
    INTO v_inserted
    USING v_uid, v_amount, v_title, v_desc, v_net, '+' || v_clean_phone, v_country, v_method;

  RETURN jsonb_build_object(
    'success', true,
    'new_balance', v_new_bal,
    'transaction', to_jsonb(v_inserted)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.request_manual_withdrawal(numeric, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_manual_withdrawal(numeric, text, text, text) TO authenticated;

-- ============================================================================
-- 2. VALIDATION ADMIN : MARQUER LE RETRAIT COMME REÇU
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_approve_manual_withdrawal(p_tx_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx public.transactions%ROWTYPE;
  v_receipt_ref text;
  v_amt_fmt text;
  v_sets text[] := ARRAY['status = ''completed'''];
  v_title text;
  v_desc text;
  v_sql text;
  v_updated public.transactions%ROWTYPE;
BEGIN
  IF NOT public.is_pi_admin() THEN
    RAISE EXCEPTION 'Accès refusé : administrateur requis.';
  END IF;

  IF p_tx_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Identifiant de transaction requis.');
  END IF;

  SELECT * INTO v_tx
  FROM public.transactions
  WHERE id = p_tx_id
    AND type IN ('withdrawal', 'retrait')
    AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Ce retrait a déjà été traité ou est introuvable.'
    );
  END IF;

  v_receipt_ref := 'REC-PI-' || UPPER(SUBSTRING(REPLACE(p_tx_id::text, '-', ''), 1, 6));
  v_amt_fmt := public._format_fcfa_int(v_tx.amount);
  v_title := format('Retrait %s FCFA - Reçu', v_amt_fmt);
  v_desc := format('Retrait %s FCFA - Reçu (%s)', v_amt_fmt, v_receipt_ref);

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name='receipt_status') THEN
    v_sets := array_append(v_sets, 'receipt_status = ''recu''');
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name='receipt_ref') THEN
    v_sets := array_append(v_sets, 'receipt_ref = $2');
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name='title') THEN
    v_sets := array_append(v_sets, 'title = $3');
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name='description') THEN
    v_sets := array_append(v_sets, 'description = $4');
  END IF;

  v_sql := format(
    'UPDATE public.transactions SET %s WHERE id = $1 RETURNING *',
    array_to_string(v_sets, ', ')
  );

  EXECUTE v_sql
    INTO v_updated
    USING p_tx_id, v_receipt_ref, v_title, v_desc;

  RETURN jsonb_build_object(
    'success', true,
    'receipt_ref', v_receipt_ref,
    'transaction', to_jsonb(v_updated)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_approve_manual_withdrawal(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_approve_manual_withdrawal(uuid) TO authenticated;

-- ============================================================================
-- 3. REFUS ADMIN : REMBOURSEMENT ATOMIQUE SUR LE SOLDE UTILISATEUR
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_reject_manual_withdrawal(p_tx_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx public.transactions%ROWTYPE;
  v_tx_json jsonb;
  v_user public.profiles%ROWTYPE;
  v_user_json jsonb;
  v_amt_fmt text;
  v_sets text[] := ARRAY['status = ''rejected'''];
  v_title text;
  v_desc text;
  v_sql text;
  v_updated public.transactions%ROWTYPE;
  v_new_bal numeric;
BEGIN
  IF NOT public.is_pi_admin() THEN
    RAISE EXCEPTION 'Accès refusé : administrateur requis.';
  END IF;

  IF p_tx_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Identifiant de transaction requis.');
  END IF;

  -- Verrou exclusif sur la demande encore "pending" (empêche double remboursement)
  SELECT * INTO v_tx
  FROM public.transactions
  WHERE id = p_tx_id
    AND type IN ('withdrawal', 'retrait')
    AND status = 'pending'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Ce retrait a déjà été traité ou est introuvable.'
    );
  END IF;
  v_tx_json := to_jsonb(v_tx);

  SELECT * INTO v_user FROM public.profiles WHERE id = v_tx.user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Profil utilisateur introuvable.');
  END IF;
  v_user_json := to_jsonb(v_user);

  v_new_bal := COALESCE(v_user.wallet_balance, 0) + COALESCE(v_tx.amount, 0);
  UPDATE public.profiles
  SET wallet_balance = v_new_bal
  WHERE id = v_tx.user_id;

  v_amt_fmt := public._format_fcfa_int(v_tx.amount);
  v_title := format('Retrait %s FCFA - Refusé - Remboursé', v_amt_fmt);
  v_desc := format('Retrait %s FCFA - Refusé - Remboursé sur votre solde', v_amt_fmt);

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name='title') THEN
    v_sets := array_append(v_sets, 'title = $2');
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name='description') THEN
    v_sets := array_append(v_sets, 'description = $3');
  END IF;

  v_sql := format(
    'UPDATE public.transactions SET %s WHERE id = $1 RETURNING *',
    array_to_string(v_sets, ', ')
  );

  EXECUTE v_sql
    INTO v_updated
    USING p_tx_id, v_title, v_desc;

  -- Tracer le remboursement dans transactions
  BEGIN
    PERFORM public._insert_transaction_safe(
      v_tx.user_id,
      'refund',
      format('Remboursement retrait refusé (%s FCFA)', v_amt_fmt),
      format('Remboursement retrait refusé (%s FCFA)', v_amt_fmt),
      v_tx.amount,
      'completed',
      NULLIF(TRIM(v_user_json->>'phone'), ''),
      NULLIF(TRIM(v_user_json->>'country'), ''),
      'REFUND-' || p_tx_id::text
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'success', true,
    'refunded_amount', v_tx.amount,
    'new_balance', v_new_bal,
    'transaction', to_jsonb(v_updated)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_reject_manual_withdrawal(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reject_manual_withdrawal(uuid) TO authenticated;

-- ============================================================================
-- 4. ACTIVATION TEMPS RÉEL (REALTIME) SUR TRANSACTIONS ET PROFILES
-- ============================================================================

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.transactions;
EXCEPTION WHEN duplicate_object THEN
  NULL;
WHEN OTHERS THEN
  NULL;
END
$$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
EXCEPTION WHEN duplicate_object THEN
  NULL;
WHEN OTHERS THEN
  NULL;
END
$$;
