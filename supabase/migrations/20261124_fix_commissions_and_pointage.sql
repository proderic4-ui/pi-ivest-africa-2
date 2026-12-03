-- ============================================================================
-- PI INVEST AFRICA — MIGRATION SÉCURISÉE : POINTAGE & COMMISSIONS VIP
-- Fichier : supabase/migrations/20261124_fix_commissions_and_pointage.sql
--
-- IMPORTANT :
-- 1. Exécutez d'abord les requêtes de diagnostic en lecture seule si besoin.
-- 2. Ce script n'ajoute AUCUNE colonne wallet_balance / balance avec DEFAULT 1000.
-- 3. Aucun DROP, aucune suppression, aucune réinitialisation de solde.
-- 4. Rattrapage unique et strictement idempotent des commissions manquées via
--    referral_commission_payouts (UNIQUE (user_plan_id, level)).
-- 5. Source de vérité unique du solde : public.profiles.wallet_balance.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. TABLES D'IDEMPOTENCE ATOMIQUE AU NIVEAU BASE DE DONNÉES
-- ============================================================================

-- Verrou d'unicité journalier pour le pointage (+50 FCFA / jour / utilisateur)
CREATE TABLE IF NOT EXISTS public.daily_pointages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  pointage_date date NOT NULL,
  amount numeric NOT NULL DEFAULT 50 CHECK (amount = 50),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_daily_pointages_user_date UNIQUE (user_id, pointage_date)
);

ALTER TABLE public.daily_pointages ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'daily_pointages'
      AND policyname = 'DailyPointages: lecture par proprietaire ou admin'
  ) THEN
    CREATE POLICY "DailyPointages: lecture par proprietaire ou admin"
      ON public.daily_pointages
      FOR SELECT
      USING (auth.uid() = user_id OR public.is_pi_admin());
  END IF;
END
$$;

-- Verrou d'unicité par achat VIP confirmé (user_plan_id) et par niveau (1, 2, 3)
CREATE TABLE IF NOT EXISTS public.referral_commission_payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_plan_id uuid NOT NULL REFERENCES public.user_plans(id) ON DELETE CASCADE,
  level smallint NOT NULL CHECK (level IN (1, 2, 3)),
  sponsor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  buyer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  vip_amount numeric NOT NULL CHECK (vip_amount > 0),
  commission_amount numeric NOT NULL CHECK (commission_amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_referral_commission_plan_level UNIQUE (user_plan_id, level)
);

CREATE INDEX IF NOT EXISTS idx_referral_payouts_sponsor
  ON public.referral_commission_payouts(sponsor_id);

ALTER TABLE public.referral_commission_payouts ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'referral_commission_payouts'
      AND policyname = 'ReferralPayouts: lecture par parrain ou admin'
  ) THEN
    CREATE POLICY "ReferralPayouts: lecture par parrain ou admin"
      ON public.referral_commission_payouts
      FOR SELECT
      USING (auth.uid() = sponsor_id OR public.is_pi_admin());
  END IF;
END
$$;

-- ============================================================================
-- 2. HELPERS INTERNES (NON APPELABLES PUBLIQUEMENT PAR ANON / AUTHENTICATED)
-- ============================================================================

-- Catalogue officiel côté serveur (synchronisé avec src/constants/config.ts)
CREATE OR REPLACE FUNCTION public._get_vip_plan_config(p_plan_id text)
RETURNS TABLE (
  plan_name text,
  official_price numeric,
  daily_income numeric,
  total_income numeric,
  duration_days integer,
  user_purchasable boolean
)
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT v.plan_name, v.official_price, v.daily_income, v.total_income, v.duration_days, v.user_purchasable
  FROM (VALUES
    ('pi_starter', 'Pi Starter',  3000::numeric,   800::numeric,    5600::numeric,   7,   true),
    ('pi_pro',     'Pi Pro',      6000::numeric,   1500::numeric,   15000::numeric,  10,  true),
    ('pi_elite',   'Pi Elite',    10000::numeric,  2500::numeric,   250000::numeric, 100, true),
    ('pi_plan_4',  'Pi Plan 4',   15000::numeric,  3500::numeric,   350000::numeric, 100, true),
    ('pi_plan_5',  'Pi Plan 5',   30000::numeric,  5500::numeric,   550000::numeric, 100, true),
    ('pi_plan_6',  'Pi Plan 6',   50000::numeric,  14000::numeric,  1400000::numeric,100, false),
    ('pi_plan_7',  'Pi Plan 7',   100000::numeric, 30000::numeric,  3000000::numeric,100, false),
    ('pi_plan_8',  'Pi Plan 8',   200000::numeric, 70000::numeric,  7000000::numeric,100, false),
    ('pi_plan_9',  'Pi Plan 9',   500000::numeric, 180000::numeric, 18000000::numeric,100, false)
  ) AS v(id, plan_name, official_price, daily_income, total_income, duration_days, user_purchasable)
  WHERE v.id = p_plan_id
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public._get_vip_plan_config(text) FROM PUBLIC, anon, authenticated;

-- Recherche par nom de plan ou alias (Pi Starter, VIP 1, etc.)
CREATE OR REPLACE FUNCTION public._get_vip_plan_config_by_name(p_plan_name text)
RETURNS TABLE (
  plan_id text,
  plan_name text,
  official_price numeric,
  daily_income numeric,
  total_income numeric,
  duration_days integer
)
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT v.id, v.plan_name, v.official_price, v.daily_income, v.total_income, v.duration_days
  FROM (VALUES
    ('pi_starter', 'Pi Starter',  3000::numeric,   800::numeric,    5600::numeric,   7),
    ('pi_pro',     'Pi Pro',      6000::numeric,   1500::numeric,   15000::numeric,  10),
    ('pi_elite',   'Pi Elite',    10000::numeric,  2500::numeric,   250000::numeric, 100),
    ('pi_plan_4',  'Pi Plan 4',   15000::numeric,  3500::numeric,   350000::numeric, 100),
    ('pi_plan_5',  'Pi Plan 5',   30000::numeric,  5500::numeric,   550000::numeric, 100),
    ('pi_plan_6',  'Pi Plan 6',   50000::numeric,  14000::numeric,  1400000::numeric,100),
    ('pi_plan_7',  'Pi Plan 7',   100000::numeric, 30000::numeric,  3000000::numeric,100),
    ('pi_plan_8',  'Pi Plan 8',   200000::numeric, 70000::numeric,  7000000::numeric,100),
    ('pi_plan_9',  'Pi Plan 9',   500000::numeric, 180000::numeric, 18000000::numeric,100)
  ) AS v(id, plan_name, official_price, daily_income, total_income, duration_days)
  WHERE LOWER(TRIM(COALESCE(p_plan_name, ''))) IN (
    LOWER(v.id),
    LOWER(v.plan_name)
  )
  OR (LOWER(TRIM(COALESCE(p_plan_name, ''))) IN ('vip 1', 'vip1', 'starter') AND v.id = 'pi_starter')
  OR (LOWER(TRIM(COALESCE(p_plan_name, ''))) IN ('vip 2', 'vip2', 'pro') AND v.id = 'pi_pro')
  OR (LOWER(TRIM(COALESCE(p_plan_name, ''))) IN ('vip 3', 'vip3', 'elite') AND v.id = 'pi_elite')
  OR (LOWER(TRIM(COALESCE(p_plan_name, ''))) IN ('vip 4', 'vip4', 'plan 4') AND v.id = 'pi_plan_4')
  OR (LOWER(TRIM(COALESCE(p_plan_name, ''))) IN ('vip 5', 'vip5', 'plan 5') AND v.id = 'pi_plan_5')
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public._get_vip_plan_config_by_name(text) FROM PUBLIC, anon, authenticated;

-- Masquage d'un numéro pour l'historique : ex "+228 99 **** 65"
CREATE OR REPLACE FUNCTION public._mask_phone_for_history(p_phone text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_digits text := regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g');
  v_dial text;
  v_local text;
BEGIN
  IF length(v_digits) < 6 THEN
    IF v_digits = '' THEN
      RETURN '+228 ** **** **';
    END IF;
    RETURN '+' || v_digits;
  END IF;

  IF LEFT(v_digits, 3) IN ('228', '229', '221', '226', '225', '223') THEN
    v_dial := LEFT(v_digits, 3);
  ELSE
    v_dial := LEFT(v_digits, 3);
  END IF;

  v_local := SUBSTRING(v_digits FROM length(v_dial) + 1);
  IF length(v_local) >= 4 THEN
    RETURN '+' || v_dial || ' ' || LEFT(v_local, 2) || ' **** ' || RIGHT(v_local, 2);
  END IF;

  RETURN '+' || v_dial || ' ' || LEFT(v_local, 1) || ' **** ' || RIGHT(v_local, 1);
END;
$$;

REVOKE ALL ON FUNCTION public._mask_phone_for_history(text) FROM PUBLIC, anon, authenticated;

-- Formatage entier FCFA avec séparateur espace : ex 1500 -> "1 500"
CREATE OR REPLACE FUNCTION public._format_fcfa_int(p_amount numeric)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT regexp_replace(ROUND(COALESCE(p_amount, 0))::bigint::text, '\B(?=(\d{3})+(?!\d))', ' ', 'g');
$$;

REVOKE ALL ON FUNCTION public._format_fcfa_int(numeric) FROM PUBLIC, anon, authenticated;

-- Insertion adaptative dans public.transactions sans supposer les colonnes optionnelles
-- ni forcer un pays par défaut
CREATE OR REPLACE FUNCTION public._insert_transaction_safe(
  p_user_id uuid,
  p_type text,
  p_title text,
  p_description text,
  p_amount numeric,
  p_status text,
  p_phone_number text,
  p_country text,
  p_receipt_ref text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cols text[] := ARRAY['user_id', 'type', 'amount', 'status', 'created_at'];
  v_vals text[] := ARRAY['$1', '$2', '$3', '$4', 'now()'];
  v_has_title boolean;
  v_has_description boolean;
  v_has_net_amount boolean;
  v_has_phone boolean;
  v_has_country boolean;
  v_has_receipt_ref boolean;
  v_sql text;
BEGIN
  SELECT
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name='title'),
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name='description'),
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name='net_amount'),
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name='phone_number'),
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name='country'),
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='transactions' AND column_name='receipt_ref')
  INTO v_has_title, v_has_description, v_has_net_amount, v_has_phone, v_has_country, v_has_receipt_ref;

  IF v_has_title THEN
    v_cols := array_append(v_cols, 'title');
    v_vals := array_append(v_vals, '$5');
  END IF;
  IF v_has_description THEN
    v_cols := array_append(v_cols, 'description');
    v_vals := array_append(v_vals, '$6');
  END IF;
  IF v_has_net_amount THEN
    v_cols := array_append(v_cols, 'net_amount');
    v_vals := array_append(v_vals, '$3');
  END IF;
  IF v_has_phone THEN
    v_cols := array_append(v_cols, 'phone_number');
    v_vals := array_append(v_vals, '$7');
  END IF;
  IF v_has_country THEN
    v_cols := array_append(v_cols, 'country');
    v_vals := array_append(v_vals, '$8');
  END IF;
  IF v_has_receipt_ref AND p_receipt_ref IS NOT NULL THEN
    v_cols := array_append(v_cols, 'receipt_ref');
    v_vals := array_append(v_vals, '$9');
  END IF;

  v_sql := format(
    'INSERT INTO public.transactions (%s) VALUES (%s)',
    array_to_string(v_cols, ', '),
    array_to_string(v_vals, ', ')
  );

  EXECUTE v_sql
    USING p_user_id, p_type, p_amount, p_status, p_title, p_description, p_phone_number, NULLIF(TRIM(p_country), ''), p_receipt_ref;
END;
$$;

REVOKE ALL ON FUNCTION public._insert_transaction_safe(uuid, text, text, text, numeric, text, text, text, text)
  FROM PUBLIC, anon, authenticated;

-- Insertion adaptative dans public.user_plans (supporte amount et/ou price selon le schéma réel)
CREATE OR REPLACE FUNCTION public._insert_user_plan_safe(
  p_user_id uuid,
  p_plan_id text,
  p_plan_name text,
  p_price numeric,
  p_daily_income numeric,
  p_total_income numeric,
  p_duration_days integer
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cols text[] := ARRAY['user_id', 'plan_id', 'plan_name', 'daily_income', 'total_income', 'days_remaining', 'status', 'created_at'];
  v_vals text[] := ARRAY['$1', '$2', '$3', '$4', '$5', '$6', '''active''', 'now()'];
  v_has_amount boolean;
  v_has_price boolean;
  v_has_duration_days boolean;
  v_has_validity_days boolean;
  v_sql text;
  v_new_id uuid;
BEGIN
  SELECT
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='user_plans' AND column_name='amount'),
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='user_plans' AND column_name='price'),
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='user_plans' AND column_name='duration_days'),
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='user_plans' AND column_name='validity_days')
  INTO v_has_amount, v_has_price, v_has_duration_days, v_has_validity_days;

  IF v_has_amount THEN
    v_cols := array_append(v_cols, 'amount');
    v_vals := array_append(v_vals, '$7');
  END IF;
  IF v_has_price THEN
    v_cols := array_append(v_cols, 'price');
    v_vals := array_append(v_vals, '$7');
  END IF;
  IF v_has_duration_days THEN
    v_cols := array_append(v_cols, 'duration_days');
    v_vals := array_append(v_vals, '$6');
  END IF;
  IF v_has_validity_days THEN
    v_cols := array_append(v_cols, 'validity_days');
    v_vals := array_append(v_vals, '$6');
  END IF;

  v_sql := format(
    'INSERT INTO public.user_plans (%s) VALUES (%s) RETURNING id',
    array_to_string(v_cols, ', '),
    array_to_string(v_vals, ', ')
  );

  EXECUTE v_sql
    INTO v_new_id
    USING p_user_id, p_plan_id, p_plan_name, p_daily_income, p_total_income, p_duration_days, p_price;

  RETURN v_new_id;
END;
$$;

REVOKE ALL ON FUNCTION public._insert_user_plan_safe(uuid, text, text, numeric, numeric, numeric, integer)
  FROM PUBLIC, anon, authenticated;

-- Résolution sécurisée du parrain direct d'un membre sans supposer les colonnes optionnelles
CREATE OR REPLACE FUNCTION public._resolve_direct_sponsor_id(p_member_id uuid)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.profiles%ROWTYPE;
  v_json jsonb;
  v_sponsor_uuid_text text;
  v_sponsor_id uuid;
  v_ref_code text;
  v_has_referral_code boolean;
  v_has_invite_code boolean;
  v_predicates text[] := ARRAY['UPPER(id::text) = $1'];
  v_found_id uuid;
BEGIN
  IF p_member_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_member FROM public.profiles WHERE id = p_member_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_json := to_jsonb(v_member);

  -- 1. Priorité au lien direct sponsor_id s'il est renseigné
  v_sponsor_uuid_text := NULLIF(TRIM(v_json->>'sponsor_id'), '');
  IF v_sponsor_uuid_text IS NOT NULL THEN
    BEGIN
      v_sponsor_id := v_sponsor_uuid_text::uuid;
      IF v_sponsor_id <> p_member_id AND EXISTS (SELECT 1 FROM public.profiles WHERE id = v_sponsor_id) THEN
        RETURN v_sponsor_id;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  -- 2. Sinon résolution par code d'invitation enregistré sur le profil
  v_ref_code := UPPER(NULLIF(TRIM(COALESCE(
    NULLIF(TRIM(v_json->>'referred_by'), ''),
    NULLIF(TRIM(v_json->>'invitation_code'), ''),
    NULLIF(TRIM(v_json->>'sponsor_code'), '')
  )), ''));

  IF v_ref_code IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='referral_code'),
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='invite_code')
  INTO v_has_referral_code, v_has_invite_code;

  IF v_has_referral_code THEN
    v_predicates := array_append(v_predicates, 'UPPER(TRIM(COALESCE(referral_code, ''''))) = $1');
  END IF;
  IF v_has_invite_code THEN
    v_predicates := array_append(v_predicates, 'UPPER(TRIM(COALESCE(invite_code, ''''))) = $1');
  END IF;

  EXECUTE format(
    'SELECT id FROM public.profiles WHERE id <> $2 AND (%s) LIMIT 1',
    array_to_string(v_predicates, ' OR ')
  )
  INTO v_found_id
  USING v_ref_code, p_member_id;

  IF v_found_id IS NULL AND v_ref_code ~ '^PIA[0-9]{4}$' THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema='public' AND table_name='profiles' AND column_name='phone'
    ) THEN
      SELECT id INTO v_found_id
      FROM public.profiles
      WHERE id <> p_member_id
        AND length(regexp_replace(COALESCE(phone, ''), '\D', '', 'g')) >= 4
        AND ('PIA' || right(regexp_replace(phone, '\D', '', 'g'), 4)) = v_ref_code
      ORDER BY created_at ASC
      LIMIT 1;
    END IF;
  END IF;

  RETURN v_found_id;
END;
$$;

REVOKE ALL ON FUNCTION public._resolve_direct_sponsor_id(uuid) FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 3. PAIEMENT DES COMMISSIONS VIP (RÉSERVÉ SERVEUR / SERVICE_ROLE UNIQUEMENT)
-- Ne lit JAMAIS de prix ou de référence libre envoyés par le navigateur.
-- Vérifie l'achat confirmé dans public.user_plans et garantit l'unicité
-- via public.referral_commission_payouts (UNIQUE (user_plan_id, level)).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.credit_vip_commissions_for_plan(p_user_plan_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_plan public.user_plans%ROWTYPE;
  v_plan_json jsonb;
  v_cfg record;
  v_cfg_name record;
  v_buyer_id uuid;
  v_vip_price numeric;
  v_vip_name text;
  v_buyer public.profiles%ROWTYPE;
  v_buyer_json jsonb;
  v_buyer_masked text;
  v_sp1_id uuid;
  v_sp2_id uuid;
  v_sp3_id uuid;
  v_sp_ids uuid[];
  v_rates numeric[] := ARRAY[0.30, 0.02, 0.01];
  v_pcts integer[] := ARRAY[30, 2, 1];
  v_lvl integer;
  v_sp_id uuid;
  v_sp public.profiles%ROWTYPE;
  v_sp_json jsonb;
  v_comm numeric;
  v_comm_fmt text;
  v_payout_id uuid;
  v_has_total_comm boolean;
  v_credited numeric[] := ARRAY[0, 0, 0];
BEGIN
  IF p_user_plan_id IS NULL THEN
    RAISE EXCEPTION 'p_user_plan_id obligatoire.';
  END IF;

  -- Verrouiller et lire l'achat VIP confirmé dans la base (active ou completed)
  SELECT * INTO v_plan
  FROM public.user_plans
  WHERE id = p_user_plan_id
    AND status IN ('active', 'completed')
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('l1', 0, 'l2', 0, 'l3', 0, 'total', 0, 'reason', 'plan_not_active_or_missing');
  END IF;

  v_plan_json := to_jsonb(v_plan);
  v_buyer_id := v_plan.user_id;

  -- Prix officiel : priorité au catalogue serveur correspondant au plan_id ou plan_name
  SELECT * INTO v_cfg FROM public._get_vip_plan_config(NULLIF(TRIM(v_plan_json->>'plan_id'), ''));
  IF FOUND THEN
    v_vip_price := v_cfg.official_price;
    v_vip_name := v_cfg.plan_name;
  ELSE
    SELECT * INTO v_cfg_name FROM public._get_vip_plan_config_by_name(NULLIF(TRIM(v_plan_json->>'plan_name'), ''));
    IF FOUND THEN
      v_vip_price := v_cfg_name.official_price;
      v_vip_name := v_cfg_name.plan_name;
    ELSE
      v_vip_price := COALESCE(
        NULLIF(v_plan_json->>'amount', '')::numeric,
        NULLIF(v_plan_json->>'price', '')::numeric,
        0
      );
      v_vip_name := COALESCE(NULLIF(TRIM(v_plan_json->>'plan_name'), ''), 'VIP');
    END IF;
  END IF;

  IF v_vip_price <= 0 OR v_buyer_id IS NULL THEN
    RETURN jsonb_build_object('l1', 0, 'l2', 0, 'l3', 0, 'total', 0);
  END IF;

  SELECT * INTO v_buyer FROM public.profiles WHERE id = v_buyer_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('l1', 0, 'l2', 0, 'l3', 0, 'total', 0);
  END IF;
  v_buyer_json := to_jsonb(v_buyer);
  v_buyer_masked := public._mask_phone_for_history(v_buyer_json->>'phone');

  -- Résolution de la lignée N1 -> N2 -> N3
  v_sp1_id := public._resolve_direct_sponsor_id(v_buyer_id);

  IF v_sp1_id IS NOT NULL THEN
    v_sp2_id := public._resolve_direct_sponsor_id(v_sp1_id);
  END IF;
  IF v_sp2_id IS NULL AND NULLIF(TRIM(v_buyer_json->>'sponsor_l2_id'), '') IS NOT NULL THEN
    BEGIN
      v_sp2_id := NULLIF(TRIM(v_buyer_json->>'sponsor_l2_id'), '')::uuid;
    EXCEPTION WHEN OTHERS THEN
      v_sp2_id := NULL;
    END;
  END IF;
  IF v_sp2_id = v_buyer_id OR v_sp2_id = v_sp1_id THEN
    v_sp2_id := NULL;
  END IF;

  IF v_sp2_id IS NOT NULL THEN
    v_sp3_id := public._resolve_direct_sponsor_id(v_sp2_id);
  END IF;
  IF v_sp3_id IS NULL AND NULLIF(TRIM(v_buyer_json->>'sponsor_l3_id'), '') IS NOT NULL THEN
    BEGIN
      v_sp3_id := NULLIF(TRIM(v_buyer_json->>'sponsor_l3_id'), '')::uuid;
    EXCEPTION WHEN OTHERS THEN
      v_sp3_id := NULL;
    END;
  END IF;
  IF v_sp3_id = v_buyer_id OR v_sp3_id = v_sp1_id OR v_sp3_id = v_sp2_id THEN
    v_sp3_id := NULL;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'total_commissions'
  ) INTO v_has_total_comm;

  v_sp_ids := ARRAY[v_sp1_id, v_sp2_id, v_sp3_id];

  FOR v_lvl IN 1..3 LOOP
    v_sp_id := v_sp_ids[v_lvl];
    IF v_sp_id IS NULL THEN
      CONTINUE;
    END IF;

    v_comm := ROUND(v_vip_price * v_rates[v_lvl]);
    IF v_comm <= 0 THEN
      CONTINUE;
    END IF;
    v_comm_fmt := public._format_fcfa_int(v_comm);

    -- Verrou atomique par contrainte UNIQUE (user_plan_id, level)
    v_payout_id := NULL;
    INSERT INTO public.referral_commission_payouts (
      user_plan_id, level, sponsor_id, buyer_id, vip_amount, commission_amount
    )
    VALUES (
      p_user_plan_id, v_lvl, v_sp_id, v_buyer_id, v_vip_price, v_comm
    )
    ON CONFLICT (user_plan_id, level) DO NOTHING
    RETURNING id INTO v_payout_id;

    IF v_payout_id IS NOT NULL THEN
      SELECT * INTO v_sp FROM public.profiles WHERE id = v_sp_id FOR UPDATE;
      IF FOUND THEN
        v_sp_json := to_jsonb(v_sp);

        -- Crédit direct sur le solde retirable unique : wallet_balance
        UPDATE public.profiles
        SET wallet_balance = COALESCE(wallet_balance, 0) + v_comm
        WHERE id = v_sp_id;

        IF v_has_total_comm THEN
          EXECUTE 'UPDATE public.profiles SET total_commissions = COALESCE(total_commissions, 0) + $1 WHERE id = $2'
            USING v_comm, v_sp_id;
        END IF;

        PERFORM public._insert_transaction_safe(
          v_sp_id,
          'commission',
          format('Commission Niveau %s (%s%%)', v_lvl, v_pcts[v_lvl]),
          format('Commission Niveau %s - %s a acheté %s - +%s FCFA', v_lvl, v_buyer_masked, v_vip_name, v_comm_fmt),
          v_comm,
          'completed',
          NULLIF(TRIM(v_sp_json->>'phone'), ''),
          NULLIF(TRIM(v_sp_json->>'country'), ''),
          format('COMM-VIP-%s-L%s', p_user_plan_id::text, v_lvl)
        );

        v_credited[v_lvl] := v_comm;
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'l1', v_credited[1],
    'l2', v_credited[2],
    'l3', v_credited[3],
    'total', v_credited[1] + v_credited[2] + v_credited[3]
  );
END;
$$;

REVOKE ALL ON FUNCTION public.credit_vip_commissions_for_plan(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_vip_commissions_for_plan(uuid) TO service_role;

-- ============================================================================
-- 4. ACHAT VIP UTILISATEUR ATOMIQUE (DÉBIT + ACTIVATION + COMMISSIONS)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.purchase_vip_plan(p_plan_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_cfg record;
  v_profile public.profiles%ROWTYPE;
  v_profile_json jsonb;
  v_current_bal numeric;
  v_new_bal numeric;
  v_user_plan_id uuid;
  v_comm_res jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentification requise.');
  END IF;

  SELECT * INTO v_cfg FROM public._get_vip_plan_config(p_plan_id);
  IF NOT FOUND OR NOT v_cfg.user_purchasable THEN
    RETURN jsonb_build_object('success', false, 'error', 'Plan VIP indisponible ou invalide.');
  END IF;

  -- Verrouiller le profil de l'acheteur
  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Profil introuvable.');
  END IF;
  v_profile_json := to_jsonb(v_profile);

  v_current_bal := COALESCE(v_profile.wallet_balance, 0);
  IF v_current_bal < v_cfg.official_price THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'insufficient_balance',
      'error', 'Solde insuffisant pour activer ce plan VIP.'
    );
  END IF;

  v_new_bal := v_current_bal - v_cfg.official_price;

  -- Débit atomique et déblocage de has_purchased sur la source unique wallet_balance
  UPDATE public.profiles
  SET
    wallet_balance = v_new_bal,
    has_purchased = true
  WHERE id = v_uid;

  -- Mise à jour optionnelle des colonnes d'affichage VIP si présentes dans le schéma
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='vip_name') THEN
    EXECUTE 'UPDATE public.profiles SET vip_name = $1 WHERE id = $2' USING v_cfg.plan_name, v_uid;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='current_vip') THEN
    EXECUTE 'UPDATE public.profiles SET current_vip = $1 WHERE id = $2' USING v_cfg.plan_name, v_uid;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='has_active_vip') THEN
    EXECUTE 'UPDATE public.profiles SET has_active_vip = true WHERE id = $1' USING v_uid;
  END IF;

  v_user_plan_id := public._insert_user_plan_safe(
    v_uid,
    p_plan_id,
    v_cfg.plan_name,
    v_cfg.official_price,
    v_cfg.daily_income,
    v_cfg.total_income,
    v_cfg.duration_days
  );

  PERFORM public._insert_transaction_safe(
    v_uid,
    'plan',
    format('Achat %s (%s jours)', v_cfg.plan_name, v_cfg.duration_days),
    format('Activation %s (%s jours)', v_cfg.plan_name, v_cfg.duration_days),
    v_cfg.official_price,
    'completed',
    NULLIF(TRIM(v_profile_json->>'phone'), ''),
    NULLIF(TRIM(v_profile_json->>'country'), ''),
    format('PLAN-%s', v_user_plan_id::text)
  );

  -- Paiement unique et atomique des commissions N1/N2/N3 sur cet achat confirmé
  v_comm_res := public.credit_vip_commissions_for_plan(v_user_plan_id);

  RETURN jsonb_build_object(
    'success', true,
    'user_plan_id', v_user_plan_id,
    'plan_name', v_cfg.plan_name,
    'new_balance', v_new_bal,
    'commissions', v_comm_res
  );
END;
$$;

REVOKE ALL ON FUNCTION public.purchase_vip_plan(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.purchase_vip_plan(text) TO authenticated;

-- ============================================================================
-- 5. ACTIVATION VIP PAR L'ADMINISTRATEUR (ATOMIQUE + COMMISSIONS)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_activate_vip_plan(
  p_target_user_id uuid,
  p_plan_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cfg record;
  v_target public.profiles%ROWTYPE;
  v_target_json jsonb;
  v_user_plan_id uuid;
  v_comm_res jsonb;
BEGIN
  IF NOT public.is_pi_admin() THEN
    RAISE EXCEPTION 'Accès refusé : administrateur requis.';
  END IF;

  IF p_target_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Utilisateur cible requis.');
  END IF;

  SELECT * INTO v_cfg FROM public._get_vip_plan_config(p_plan_id);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Plan VIP inconnu.');
  END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Profil utilisateur introuvable.');
  END IF;
  v_target_json := to_jsonb(v_target);

  UPDATE public.profiles
  SET has_purchased = true
  WHERE id = p_target_user_id;

  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='vip_name') THEN
    EXECUTE 'UPDATE public.profiles SET vip_name = $1 WHERE id = $2' USING v_cfg.plan_name, p_target_user_id;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='current_vip') THEN
    EXECUTE 'UPDATE public.profiles SET current_vip = $1 WHERE id = $2' USING v_cfg.plan_name, p_target_user_id;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='has_active_vip') THEN
    EXECUTE 'UPDATE public.profiles SET has_active_vip = true WHERE id = $1' USING p_target_user_id;
  END IF;

  v_user_plan_id := public._insert_user_plan_safe(
    p_target_user_id,
    p_plan_id,
    v_cfg.plan_name,
    v_cfg.official_price,
    v_cfg.daily_income,
    v_cfg.total_income,
    v_cfg.duration_days
  );

  PERFORM public._insert_transaction_safe(
    p_target_user_id,
    'plan',
    format('Activation %s par l''administrateur', v_cfg.plan_name),
    format('Activation %s par l''administrateur', v_cfg.plan_name),
    v_cfg.official_price,
    'completed',
    NULLIF(TRIM(v_target_json->>'phone'), ''),
    NULLIF(TRIM(v_target_json->>'country'), ''),
    format('PLAN-ADMIN-%s', v_user_plan_id::text)
  );

  v_comm_res := public.credit_vip_commissions_for_plan(v_user_plan_id);

  RETURN jsonb_build_object(
    'success', true,
    'user_plan_id', v_user_plan_id,
    'plan_name', v_cfg.plan_name,
    'commissions', v_comm_res
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_activate_vip_plan(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_activate_vip_plan(uuid, text) TO authenticated;

-- ============================================================================
-- 6. POINTAGE QUOTIDIEN ATOMIQUE (+50 FCFA / JOUR SELON FUSEAU Africa/Lome)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.execute_daily_pointage()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_today_date date := (now() AT TIME ZONE 'Africa/Lome')::date;
  v_today_text text := to_char(v_today_date, 'YYYY-MM-DD');
  v_profile public.profiles%ROWTYPE;
  v_profile_json jsonb;
  v_last_pointage_type text;
  v_already_in_tx boolean := false;
  v_reward numeric := 50;
  v_claim_id uuid;
  v_new_bal numeric;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Non authentifié.');
  END IF;

  -- Verrouillage exclusif du profil pendant la transaction
  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Profil introuvable.');
  END IF;
  v_profile_json := to_jsonb(v_profile);

  -- Vérifier aussi si une transaction POINTAGE du jour existe déjà (migration sûre)
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'transactions' AND column_name = 'receipt_ref'
  ) THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.transactions WHERE user_id = $1 AND receipt_ref = $2)'
      INTO v_already_in_tx
      USING v_uid, 'POINTAGE-' || v_uid::text || '-' || v_today_text;
  END IF;

  -- Comparaison compatible date / timestamptz / text
  IF LEFT(COALESCE(NULLIF(TRIM(v_profile_json->>'last_pointage_date'), ''), ''), 10) = v_today_text
     OR v_already_in_tx THEN
    INSERT INTO public.daily_pointages (user_id, pointage_date, amount)
    VALUES (v_uid, v_today_date, v_reward)
    ON CONFLICT (user_id, pointage_date) DO NOTHING;

    RETURN jsonb_build_object(
      'success', false,
      'already_claimed', true,
      'message', 'Pointage déjà effectué aujourd’hui.'
    );
  END IF;

  -- Verrou atomique anti double-clic / concurrence via UNIQUE (user_id, pointage_date)
  INSERT INTO public.daily_pointages (user_id, pointage_date, amount)
  VALUES (v_uid, v_today_date, v_reward)
  ON CONFLICT (user_id, pointage_date) DO NOTHING
  RETURNING id INTO v_claim_id;

  IF v_claim_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'already_claimed', true,
      'message', 'Pointage déjà effectué aujourd’hui.'
    );
  END IF;

  -- Crédit sur la seule source de vérité : wallet_balance
  v_new_bal := COALESCE(v_profile.wallet_balance, 0) + v_reward;

  UPDATE public.profiles
  SET wallet_balance = v_new_bal
  WHERE id = v_uid;

  -- Mise à jour de last_pointage_date adaptée au type réel (date, timestamp ou text)
  SELECT data_type INTO v_last_pointage_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'profiles'
    AND column_name = 'last_pointage_date'
  LIMIT 1;

  IF v_last_pointage_type = 'date' THEN
    EXECUTE 'UPDATE public.profiles SET last_pointage_date = $1 WHERE id = $2'
      USING v_today_date, v_uid;
  ELSIF v_last_pointage_type LIKE 'timestamp%' THEN
    EXECUTE 'UPDATE public.profiles SET last_pointage_date = $1::timestamptz WHERE id = $2'
      USING v_today_date, v_uid;
  ELSIF v_last_pointage_type IS NOT NULL THEN
    EXECUTE 'UPDATE public.profiles SET last_pointage_date = $1 WHERE id = $2'
      USING v_today_text, v_uid;
  END IF;

  PERFORM public._insert_transaction_safe(
    v_uid,
    'pointage',
    'Pointage quotidien (+50 FCFA)',
    'Pointage quotidien (+50 FCFA) du ' || v_today_text,
    v_reward,
    'completed',
    NULLIF(TRIM(v_profile_json->>'phone'), ''),
    NULLIF(TRIM(v_profile_json->>'country'), ''),
    'POINTAGE-' || v_uid::text || '-' || v_today_text
  );

  RETURN jsonb_build_object(
    'success', true,
    'already_claimed', false,
    'amount', v_reward,
    'new_balance', v_new_bal,
    'pointage_date', v_today_text
  );
END;
$$;

REVOKE ALL ON FUNCTION public.execute_daily_pointage() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.execute_daily_pointage() TO authenticated;

-- ============================================================================
-- 7. VERROUILLAGE DES ANCIENNES FONCTIONS SI PRÉSENTES (SANS DROP)
-- ============================================================================

DO $$
BEGIN
  REVOKE ALL ON FUNCTION public.credit_vip_commissions(uuid, numeric, text) FROM PUBLIC, anon, authenticated;
EXCEPTION WHEN undefined_function THEN
  NULL;
END
$$;

DO $$
BEGIN
  REVOKE ALL ON FUNCTION public.credit_vip_commissions_v2(uuid, numeric, text, text) FROM PUBLIC, anon, authenticated;
EXCEPTION WHEN undefined_function THEN
  NULL;
END
$$;

DO $$
BEGIN
  REVOKE ALL ON FUNCTION public.claim_my_referral_commissions() FROM PUBLIC, anon, authenticated;
EXCEPTION WHEN undefined_function THEN
  NULL;
END
$$;

-- ============================================================================
-- 8. RÉSEAU DE PARRAINAGE SÉCURISÉ (LECTURE VIP_AMOUNT COMPATIBLE amount/price)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_my_referral_network(root_code text DEFAULT NULL)
RETURNS TABLE (
  id uuid,
  phone text,
  has_purchased boolean,
  referral_code text,
  invitation_code text,
  created_at timestamptz,
  vip_amount numeric,
  level integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_self_id uuid := auth.uid();
  v_self_profile public.profiles%ROWTYPE;
  v_self_json jsonb;
  v_self_code text;
  v_fallback_code text;
BEGIN
  IF v_self_id IS NULL THEN
    RETURN;
  END IF;

  SELECT * INTO v_self_profile FROM public.profiles WHERE id = v_self_id;
  v_self_json := to_jsonb(v_self_profile);

  v_self_code := UPPER(COALESCE(
    NULLIF(TRIM(v_self_json->>'referral_code'), ''),
    NULLIF(TRIM(v_self_json->>'invite_code'), ''),
    NULLIF(TRIM(root_code), ''),
    'PIA1591'
  ));

  IF length(regexp_replace(COALESCE(v_self_json->>'phone', ''), '\D', '', 'g')) >= 4 THEN
    v_fallback_code := 'PIA' || right(regexp_replace(v_self_json->>'phone', '\D', '', 'g'), 4);
  ELSE
    v_fallback_code := v_self_code;
  END IF;

  RETURN QUERY
  WITH base AS (
    SELECT
      p.id,
      p.phone,
      (
        COALESCE(p.has_purchased, false)
        OR COALESCE((to_jsonb(p)->>'has_active_vip')::boolean, false)
        OR EXISTS (
          SELECT 1 FROM public.user_plans up0
          WHERE up0.user_id = p.id AND up0.status IN ('active', 'completed')
        )
      ) AS has_purchased,
      COALESCE(
        NULLIF(TRIM(to_jsonb(p)->>'referral_code'), ''),
        NULLIF(TRIM(to_jsonb(p)->>'invite_code'), '')
      ) AS referral_code,
      COALESCE(
        NULLIF(TRIM(to_jsonb(p)->>'referred_by'), ''),
        NULLIF(TRIM(to_jsonb(p)->>'invitation_code'), ''),
        NULLIF(TRIM(to_jsonb(p)->>'sponsor_code'), '')
      ) AS invitation_code,
      NULLIF(TRIM(to_jsonb(p)->>'sponsor_id'), '')::uuid AS sponsor_id,
      NULLIF(TRIM(to_jsonb(p)->>'sponsor_l2_id'), '')::uuid AS sponsor_l2_id,
      NULLIF(TRIM(to_jsonb(p)->>'sponsor_l3_id'), '')::uuid AS sponsor_l3_id,
      COALESCE(
        NULLIF(TRIM(to_jsonb(p)->>'current_vip'), ''),
        NULLIF(TRIM(to_jsonb(p)->>'vip_name'), '')
      ) AS profile_vip_name,
      CASE
        WHEN length(regexp_replace(COALESCE(p.phone, ''), '\D', '', 'g')) >= 4
        THEN 'PIA' || right(regexp_replace(p.phone, '\D', '', 'g'), 4)
        ELSE ''
      END AS pia_code,
      p.created_at
    FROM public.profiles p
  ),
  l1 AS (
    SELECT b.*
    FROM base b
    WHERE b.id <> v_self_id
      AND (
        b.sponsor_id = v_self_id
        OR UPPER(COALESCE(b.invitation_code, '')) IN (
          v_self_code,
          v_fallback_code,
          UPPER(TRIM(COALESCE(root_code, ''))),
          UPPER(v_self_id::text)
        )
      )
  ),
  l2 AS (
    SELECT b.*
    FROM base b
    WHERE b.id <> v_self_id
      AND b.id NOT IN (SELECT l1.id FROM l1)
      AND (
        b.sponsor_l2_id = v_self_id
        OR b.sponsor_id IN (SELECT l1.id FROM l1)
        OR UPPER(COALESCE(b.invitation_code, '')) IN (
          SELECT UPPER(l1.referral_code) FROM l1 WHERE l1.referral_code IS NOT NULL
          UNION
          SELECT l1.pia_code FROM l1 WHERE l1.pia_code <> ''
          UNION
          SELECT UPPER(l1.id::text) FROM l1
        )
      )
  ),
  l3 AS (
    SELECT b.*
    FROM base b
    WHERE b.id <> v_self_id
      AND b.id NOT IN (SELECT l1.id FROM l1 UNION SELECT l2.id FROM l2)
      AND (
        b.sponsor_l3_id = v_self_id
        OR b.sponsor_id IN (SELECT l2.id FROM l2)
        OR UPPER(COALESCE(b.invitation_code, '')) IN (
          SELECT UPPER(l2.referral_code) FROM l2 WHERE l2.referral_code IS NOT NULL
          UNION
          SELECT l2.pia_code FROM l2 WHERE l2.pia_code <> ''
          UNION
          SELECT UPPER(l2.id::text) FROM l2
        )
      )
  ),
  combined AS (
    SELECT *, 1 AS lvl FROM l1
    UNION ALL
    SELECT *, 2 AS lvl FROM l2
    UNION ALL
    SELECT *, 3 AS lvl FROM l3
  )
  SELECT
    c.id,
    c.phone,
    c.has_purchased,
    c.referral_code,
    c.invitation_code,
    c.created_at,
    COALESCE(
      NULLIF((
        SELECT SUM(
          COALESCE(
            NULLIF((to_jsonb(up)->>'amount')::numeric, 0),
            NULLIF((to_jsonb(up)->>'price')::numeric, 0),
            (SELECT cfg.official_price FROM public._get_vip_plan_config(to_jsonb(up)->>'plan_id') cfg),
            (SELECT cfgn.official_price FROM public._get_vip_plan_config_by_name(to_jsonb(up)->>'plan_name') cfgn),
            0
          )
        )
        FROM public.user_plans up
        WHERE up.user_id = c.id
          AND up.status IN ('active', 'completed')
      ), 0),
      CASE
        WHEN c.has_purchased THEN COALESCE(
          (SELECT cfgn.official_price FROM public._get_vip_plan_config_by_name(c.profile_vip_name) cfgn),
          0
        )
        ELSE 0
      END
    ) AS vip_amount,
    c.lvl AS level
  FROM combined c
  ORDER BY c.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_referral_network(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_referral_network(text) TO authenticated;

-- ============================================================================
-- 9. RÉPARATION DES LIENS PARRAINS + RATTRAPAGE IDEMPOTENT DES COMMISSIONS MANQUÉES
-- ============================================================================

CREATE OR REPLACE FUNCTION public.repair_referral_hierarchy_links()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.profiles%ROWTYPE;
  v_row_json jsonb;
  v_sp1 uuid;
  v_sp2 uuid;
  v_sp3 uuid;
  v_has_sp1 boolean;
  v_has_sp2 boolean;
  v_has_sp3 boolean;
  v_has_inv boolean;
  v_has_refby boolean;
  v_has_spcode boolean;
  v_parent_code text;
  v_repaired integer := 0;
BEGIN
  SELECT
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='sponsor_id'),
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='sponsor_l2_id'),
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='sponsor_l3_id'),
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='invitation_code'),
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='referred_by'),
    EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name='sponsor_code')
  INTO v_has_sp1, v_has_sp2, v_has_sp3, v_has_inv, v_has_refby, v_has_spcode;

  FOR v_row IN SELECT * FROM public.profiles ORDER BY created_at ASC LOOP
    v_row_json := to_jsonb(v_row);

    v_parent_code := UPPER(NULLIF(TRIM(COALESCE(
      NULLIF(TRIM(v_row_json->>'referred_by'), ''),
      NULLIF(TRIM(v_row_json->>'invitation_code'), ''),
      NULLIF(TRIM(v_row_json->>'sponsor_code'), '')
    )), ''));

    IF v_parent_code IS NOT NULL THEN
      IF v_has_inv AND NULLIF(TRIM(v_row_json->>'invitation_code'), '') IS NULL THEN
        EXECUTE 'UPDATE public.profiles SET invitation_code = $1 WHERE id = $2' USING v_parent_code, v_row.id;
      END IF;
      IF v_has_refby AND NULLIF(TRIM(v_row_json->>'referred_by'), '') IS NULL THEN
        EXECUTE 'UPDATE public.profiles SET referred_by = $1 WHERE id = $2' USING v_parent_code, v_row.id;
      END IF;
      IF v_has_spcode AND NULLIF(TRIM(v_row_json->>'sponsor_code'), '') IS NULL THEN
        EXECUTE 'UPDATE public.profiles SET sponsor_code = $1 WHERE id = $2' USING v_parent_code, v_row.id;
      END IF;
    END IF;

    v_sp1 := public._resolve_direct_sponsor_id(v_row.id);
    IF v_sp1 = v_row.id THEN v_sp1 := NULL; END IF;

    v_sp2 := CASE WHEN v_sp1 IS NOT NULL THEN public._resolve_direct_sponsor_id(v_sp1) ELSE NULL END;
    IF v_sp2 = v_row.id OR v_sp2 = v_sp1 THEN v_sp2 := NULL; END IF;

    v_sp3 := CASE WHEN v_sp2 IS NOT NULL THEN public._resolve_direct_sponsor_id(v_sp2) ELSE NULL END;
    IF v_sp3 = v_row.id OR v_sp3 = v_sp1 OR v_sp3 = v_sp2 THEN v_sp3 := NULL; END IF;

    IF v_has_sp1 AND v_sp1 IS NOT NULL AND (NULLIF(TRIM(v_row_json->>'sponsor_id'), '') IS DISTINCT FROM v_sp1::text) THEN
      EXECUTE 'UPDATE public.profiles SET sponsor_id = $1 WHERE id = $2' USING v_sp1, v_row.id;
      v_repaired := v_repaired + 1;
    END IF;
    IF v_has_sp2 AND v_sp2 IS NOT NULL AND (NULLIF(TRIM(v_row_json->>'sponsor_l2_id'), '') IS DISTINCT FROM v_sp2::text) THEN
      EXECUTE 'UPDATE public.profiles SET sponsor_l2_id = $1 WHERE id = $2' USING v_sp2, v_row.id;
    END IF;
    IF v_has_sp3 AND v_sp3 IS NOT NULL AND (NULLIF(TRIM(v_row_json->>'sponsor_l3_id'), '') IS DISTINCT FROM v_sp3::text) THEN
      EXECUTE 'UPDATE public.profiles SET sponsor_l3_id = $1 WHERE id = $2' USING v_sp3, v_row.id;
    END IF;
  END LOOP;

  RETURN v_repaired;
END;
$$;

REVOKE ALL ON FUNCTION public.repair_referral_hierarchy_links() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.backfill_missing_vip_commissions()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_repaired_links integer := 0;
  v_prof public.profiles%ROWTYPE;
  v_prof_json jsonb;
  v_cfg record;
  v_plan public.user_plans%ROWTYPE;
  v_plan_res jsonb;
  v_plans_processed integer := 0;
  v_commissions_total numeric := 0;
  v_tx record;
  v_match text[];
  v_ref_plan_id uuid;
  v_ref_lvl smallint;
  v_has_receipt_ref boolean;
  v_legacy_rec record;
  v_existing_payouts integer;
  v_to_skip integer;
  v_cand record;
  v_rates numeric[] := ARRAY[0.30, 0.02, 0.01];
  v_cand_price numeric;
  v_cand_cfg record;
  v_cand_cfg_name record;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_pi_admin() THEN
    RAISE EXCEPTION 'Accès refusé : administrateur requis.';
  END IF;

  -- 1. Réparer la hiérarchie N1/N2/N3 sur tous les profils
  v_repaired_links := public.repair_referral_hierarchy_links();

  -- 2. S'assurer que chaque profil actif VIP possède bien sa ligne dans user_plans
  FOR v_prof IN SELECT * FROM public.profiles ORDER BY created_at ASC LOOP
    v_prof_json := to_jsonb(v_prof);
    IF (
      COALESCE(v_prof.has_purchased, false) = true
      OR COALESCE((v_prof_json->>'has_active_vip')::boolean, false) = true
    ) AND NOT EXISTS (
      SELECT 1 FROM public.user_plans up
      WHERE up.user_id = v_prof.id AND up.status IN ('active', 'completed')
    ) THEN
      SELECT * INTO v_cfg
      FROM public._get_vip_plan_config_by_name(
        COALESCE(NULLIF(TRIM(v_prof_json->>'current_vip'), ''), NULLIF(TRIM(v_prof_json->>'vip_name'), ''))
      );
      IF NOT FOUND THEN
        SELECT * INTO v_cfg FROM public._get_vip_plan_config_by_name('Pi Starter');
      END IF;

      PERFORM public._insert_user_plan_safe(
        v_prof.id,
        v_cfg.plan_id,
        v_cfg.plan_name,
        v_cfg.official_price,
        v_cfg.daily_income,
        v_cfg.total_income,
        v_cfg.duration_days
      );
    END IF;
  END LOOP;

  -- 3. Réconcilier les payouts déjà enregistrés dans transactions (éviter tout double paiement)
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'transactions' AND column_name = 'receipt_ref'
  ) INTO v_has_receipt_ref;

  IF v_has_receipt_ref THEN
    FOR v_tx IN
      SELECT id, user_id, amount, receipt_ref
      FROM public.transactions
      WHERE receipt_ref ~ '^COMM-VIP-[0-9a-fA-F-]+-L[123]$'
    LOOP
      v_match := regexp_match(v_tx.receipt_ref, '^COMM-VIP-([0-9a-fA-F-]+)-L([123])$');
      IF v_match IS NOT NULL THEN
        BEGIN
          v_ref_plan_id := v_match[1]::uuid;
          v_ref_lvl := v_match[2]::smallint;
          SELECT * INTO v_plan FROM public.user_plans WHERE id = v_ref_plan_id;
          IF FOUND THEN
            INSERT INTO public.referral_commission_payouts (
              user_plan_id, level, sponsor_id, buyer_id, vip_amount, commission_amount
            )
            VALUES (
              v_ref_plan_id,
              v_ref_lvl,
              v_tx.user_id,
              v_plan.user_id,
              GREATEST(COALESCE(NULLIF((to_jsonb(v_plan)->>'amount')::numeric, 0), NULLIF((to_jsonb(v_plan)->>'price')::numeric, 0), 1), 1),
              GREATEST(COALESCE(v_tx.amount, 1), 1)
            )
            ON CONFLICT (user_plan_id, level) DO NOTHING;
          END IF;
        EXCEPTION WHEN OTHERS THEN
          NULL;
        END;
      END IF;
    END LOOP;
  END IF;

  -- Réconcilier aussi d'éventuelles anciennes commissions sans receipt_ref COMM-VIP-...
  FOR v_legacy_rec IN
    SELECT
      t.user_id AS sponsor_id,
      CASE
        WHEN LOWER(COALESCE(to_jsonb(t)->>'title', '') || ' ' || COALESCE(to_jsonb(t)->>'description', '') || ' ' || COALESCE(to_jsonb(t)->>'receipt_ref', '')) ~ '(niveau 2| n2|comm_l2_|comm_sync_n2)' THEN 2
        WHEN LOWER(COALESCE(to_jsonb(t)->>'title', '') || ' ' || COALESCE(to_jsonb(t)->>'description', '') || ' ' || COALESCE(to_jsonb(t)->>'receipt_ref', '')) ~ '(niveau 3| n3|comm_l3_|comm_sync_n3)' THEN 3
        ELSE 1
      END::smallint AS lvl,
      COUNT(*)::integer AS tx_count
    FROM public.transactions t
    WHERE (
      t.type = 'commission'
      OR LOWER(COALESCE(to_jsonb(t)->>'title', '') || ' ' || COALESCE(to_jsonb(t)->>'description', '')) LIKE '%commission parrainage%'
      OR LOWER(COALESCE(to_jsonb(t)->>'title', '') || ' ' || COALESCE(to_jsonb(t)->>'description', '')) LIKE '%commission niveau%'
    )
      AND COALESCE(to_jsonb(t)->>'receipt_ref', '') !~ '^COMM-VIP-[0-9a-fA-F-]+-L[123]$'
    GROUP BY 1, 2
  LOOP
    SELECT COUNT(*)::integer INTO v_existing_payouts
    FROM public.referral_commission_payouts
    WHERE sponsor_id = v_legacy_rec.sponsor_id AND level = v_legacy_rec.lvl;

    v_to_skip := GREATEST(0, v_legacy_rec.tx_count - v_existing_payouts);
    IF v_to_skip > 0 THEN
      FOR v_cand IN
        SELECT up.*
        FROM public.user_plans up
        JOIN public.profiles bp ON bp.id = up.user_id
        WHERE up.status IN ('active', 'completed')
          AND (
            (v_legacy_rec.lvl = 1 AND public._resolve_direct_sponsor_id(bp.id) = v_legacy_rec.sponsor_id)
            OR (v_legacy_rec.lvl = 2 AND public._resolve_direct_sponsor_id(public._resolve_direct_sponsor_id(bp.id)) = v_legacy_rec.sponsor_id)
            OR (v_legacy_rec.lvl = 3 AND public._resolve_direct_sponsor_id(public._resolve_direct_sponsor_id(public._resolve_direct_sponsor_id(bp.id))) = v_legacy_rec.sponsor_id)
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.referral_commission_payouts rcp
            WHERE rcp.user_plan_id = up.id AND rcp.level = v_legacy_rec.lvl
          )
        ORDER BY up.created_at ASC
        LIMIT v_to_skip
      LOOP
        SELECT * INTO v_cand_cfg FROM public._get_vip_plan_config(NULLIF(TRIM(to_jsonb(v_cand)->>'plan_id'), ''));
        IF FOUND THEN
          v_cand_price := v_cand_cfg.official_price;
        ELSE
          SELECT * INTO v_cand_cfg_name FROM public._get_vip_plan_config_by_name(NULLIF(TRIM(to_jsonb(v_cand)->>'plan_name'), ''));
          v_cand_price := COALESCE(v_cand_cfg_name.official_price, NULLIF((to_jsonb(v_cand)->>'amount')::numeric, 0), NULLIF((to_jsonb(v_cand)->>'price')::numeric, 0), 3000);
        END IF;

        INSERT INTO public.referral_commission_payouts (
          user_plan_id, level, sponsor_id, buyer_id, vip_amount, commission_amount
        )
        VALUES (
          v_cand.id,
          v_legacy_rec.lvl,
          v_legacy_rec.sponsor_id,
          v_cand.user_id,
          GREATEST(v_cand_price, 1),
          GREATEST(ROUND(v_cand_price * v_rates[v_legacy_rec.lvl]), 1)
        )
        ON CONFLICT (user_plan_id, level) DO NOTHING;
      END LOOP;
    END IF;
  END LOOP;

  -- 4. Créditer toutes les commissions VIP manquantes (N1/N2/N3) de manière atomique
  FOR v_plan IN
    SELECT * FROM public.user_plans
    WHERE status IN ('active', 'completed')
    ORDER BY created_at ASC
  LOOP
    v_plan_res := public.credit_vip_commissions_for_plan(v_plan.id);
    v_plans_processed := v_plans_processed + 1;
    v_commissions_total := v_commissions_total + COALESCE((v_plan_res->>'total')::numeric, 0);
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'repaired_links', v_repaired_links,
    'plans_processed', v_plans_processed,
    'total_credited', v_commissions_total
  );
END;
$$;

REVOKE ALL ON FUNCTION public.backfill_missing_vip_commissions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.backfill_missing_vip_commissions() TO authenticated, service_role;

-- Exécution immédiate et idempotente du rattrapage lors de l'application du script
DO $$
BEGIN
  PERFORM public.backfill_missing_vip_commissions();
END
$$;
