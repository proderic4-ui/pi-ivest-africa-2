-- ============================================================================
-- PI INVEST AFRICA — LIMITE QUOTIDIENNE DE 2 RETRAITS PAR JOUR (HEURE DE LOMÉ)
-- Fichier : supabase/migrations/20261125_daily_withdrawal_limit.sql
--
-- RÈGLES :
-- 1. Maximum 2 retraits par jour par utilisateur (remise à zéro à 00:00 Africa/Lome).
-- 2. Comptent : status IN ('pending', 'completed', 'approved').
-- 3. Ne comptent PAS : status = 'rejected' (Refusé - Remboursé).
-- 4. Vérification atomique côté base sous verrou FOR UPDATE sur profiles.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_today_withdrawal_count()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_lome_today date := (now() AT TIME ZONE 'Africa/Lome')::date;
  v_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentification requise.');
  END IF;

  SELECT COUNT(*)::integer
  INTO v_count
  FROM public.transactions
  WHERE user_id = v_uid
    AND LOWER(COALESCE(type, '')) IN ('withdrawal', 'retrait')
    AND (created_at AT TIME ZONE 'Africa/Lome')::date = v_lome_today
    AND LOWER(COALESCE(status, '')) IN ('pending', 'completed', 'approved');

  RETURN jsonb_build_object(
    'success', true,
    'count', v_count,
    'limit', 2,
    'lome_date', v_lome_today::text
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_today_withdrawal_count() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_today_withdrawal_count() TO authenticated;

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
  v_method text := COALESCE(NULLIF(TRIM(COALESCE(p_method, '')), ''), 'Mobile Money');
  v_clean_phone text;
  v_profile public.profiles%ROWTYPE;
  v_profile_json jsonb;
  v_current_bal numeric;
  v_new_bal numeric;
  v_has_vip boolean;
  v_country text;
  v_amt_fmt text;
  v_lome_today date := (now() AT TIME ZONE 'Africa/Lome')::date;
  v_today_count integer := 0;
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

  IF length(v_method) < 2 OR length(v_method) > 80 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Opérateur de réception invalide.');
  END IF;

  v_clean_phone := regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g');
  IF length(v_clean_phone) < 7 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Numéro de téléphone de réception invalide.');
  END IF;

  -- Verrou exclusif sur le profil : empêche toute condition de concurrence (double-clic rapide, multi-onglets)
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

  -- Vérification stricte de la limite quotidienne (2 retraits/jour, fuseau horaire Africa/Lome)
  SELECT COUNT(*)::integer
  INTO v_today_count
  FROM public.transactions
  WHERE user_id = v_uid
    AND LOWER(COALESCE(type, '')) IN ('withdrawal', 'retrait')
    AND (created_at AT TIME ZONE 'Africa/Lome')::date = v_lome_today
    AND LOWER(COALESCE(status, '')) IN ('pending', 'completed', 'approved');

  IF v_today_count >= 2 THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'daily_limit_reached',
      'daily_count', v_today_count,
      'daily_limit', 2,
      'lome_date', v_lome_today::text,
      'error', 'Limite atteinte : vous avez déjà fait vos 2 retraits du jour. Vous pourrez refaire un retrait demain.'
    );
  END IF;

  -- Interdire un 2ème retrait tant qu'un retrait précédent est encore "En cours" (pending)
  IF EXISTS (
    SELECT 1
    FROM public.transactions
    WHERE user_id = v_uid
      AND LOWER(COALESCE(type, '')) IN ('withdrawal', 'retrait')
      AND LOWER(COALESCE(status, '')) = 'pending'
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
    'daily_count', v_today_count + 1,
    'daily_limit', 2,
    'lome_date', v_lome_today::text,
    'transaction', to_jsonb(v_inserted)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.request_manual_withdrawal(numeric, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_manual_withdrawal(numeric, text, text, text) TO authenticated;
