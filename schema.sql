-- ============================================================================
-- PI INVEST AFRICA — SCRIPT SQL SUPABASE COMPLET (schema.sql)
-- À exécuter dans l'éditeur SQL de votre projet Supabase (SQL Editor).
-- ============================================================================

-- Extension requise pour gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 1. TABLES PRINCIPALES
-- ============================================================================

-- Table des profils utilisateurs liée à auth.users
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  phone text UNIQUE NOT NULL,
  country text NOT NULL DEFAULT 'Togo',
  wallet_balance numeric NOT NULL DEFAULT 1000 CHECK (wallet_balance >= 0),
  has_purchased boolean NOT NULL DEFAULT false,
  vip_name text NOT NULL DEFAULT 'Aucun',
  is_admin boolean NOT NULL DEFAULT false,
  invitation_code text,
  referral_code text UNIQUE,
  last_pointage_date text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS vip_name text NOT NULL DEFAULT 'Aucun';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS current_vip text NOT NULL DEFAULT 'Aucun';
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS has_active_vip boolean NOT NULL DEFAULT false;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS referred_by text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS sponsor_code text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS sponsor_id uuid;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS sponsor_l2_id uuid;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS sponsor_l3_id uuid;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS password text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS vip_activated_by text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS vip_activated_by_admin_id uuid;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS vip_activated_by_admin_name text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS vip_activation_reason text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS vip_activated_at timestamptz;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS vip_duration_label text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS vip_active_par_admin boolean DEFAULT false;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS vip_active_le timestamptz;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS vip_active_par_nom text;

-- Table des plans VIP achetés / activés par utilisateur
CREATE TABLE IF NOT EXISTS public.user_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  plan_id text NOT NULL,
  plan_name text NOT NULL,
  amount numeric NOT NULL DEFAULT 0 CHECK (amount >= 0),
  daily_income numeric NOT NULL DEFAULT 0 CHECK (daily_income >= 0),
  total_income numeric NOT NULL DEFAULT 0 CHECK (total_income >= 0),
  validity_days integer NOT NULL DEFAULT 7 CHECK (validity_days > 0),
  duration_days integer NOT NULL DEFAULT 7 CHECK (duration_days > 0),
  days_remaining integer NOT NULL DEFAULT 7 CHECK (days_remaining >= 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_plans ADD COLUMN IF NOT EXISTS amount numeric NOT NULL DEFAULT 0;
ALTER TABLE public.user_plans ADD COLUMN IF NOT EXISTS validity_days integer NOT NULL DEFAULT 7;
ALTER TABLE public.user_plans ADD COLUMN IF NOT EXISTS vip_activated_by text;
ALTER TABLE public.user_plans ADD COLUMN IF NOT EXISTS vip_activated_by_admin_id uuid;
ALTER TABLE public.user_plans ADD COLUMN IF NOT EXISTS vip_activated_by_admin_name text;
ALTER TABLE public.user_plans ADD COLUMN IF NOT EXISTS vip_activation_reason text;
ALTER TABLE public.user_plans ADD COLUMN IF NOT EXISTS vip_activated_at timestamptz;
ALTER TABLE public.user_plans ADD COLUMN IF NOT EXISTS vip_duration_label text;
ALTER TABLE public.user_plans ADD COLUMN IF NOT EXISTS vip_active_par_admin boolean DEFAULT false;
ALTER TABLE public.user_plans ADD COLUMN IF NOT EXISTS vip_active_le timestamptz;
ALTER TABLE public.user_plans ADD COLUMN IF NOT EXISTS vip_active_par_nom text;

-- Table de l'historique des transactions (bonus, pointage, investissement, retrait, admin, commission)
CREATE TABLE IF NOT EXISTS public.transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (
    type IN (
      'welcome_bonus',
      'daily_pointage',
      'investment',
      'withdrawal',
      'deposit',
      'admin_credit',
      'admin_debit',
      'refund',
      'commission',
      'pointage',
      'recharge',
      'retrait',
      'plan',
      'bonus'
    )
  ),
  title text,
  amount numeric NOT NULL CHECK (amount >= 0),
  net_amount numeric,
  status text NOT NULL DEFAULT 'completed' CHECK (
    status IN ('pending', 'paid', 'success', 'failed', 'completed', 'approved', 'rejected', 'en_attente', 'validé', 'valide')
  ),
  receipt_status text,
  receipt_ref text,
  reference text,
  phone_number text,
  country text,
  payment_method text,
  pays text,
  methode_paiement text,
  operateur text,
  numero_reception text,
  operator text,
  withdrawal_method text,
  description text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS receipt_status text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS receipt_ref text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS reference text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS title text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS plan_id text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'XOF';
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS pays text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS methode_paiement text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS operateur text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS numero_reception text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS operator text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS withdrawal_method text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS saspay_session_id text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS saspay_payment_id text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS sonarapay_reference text;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS sonarapay_payment_id text;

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

CREATE TABLE IF NOT EXISTS public.referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parrain_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  filleul_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  code_utilise text,
  date timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT referrals_no_self_referral CHECK (parrain_id <> filleul_id)
);

-- Index pour optimiser les recherches et le tableau de bord admin
CREATE INDEX IF NOT EXISTS idx_profiles_phone ON public.profiles(phone);
CREATE INDEX IF NOT EXISTS idx_user_plans_user_id ON public.user_plans(user_id);
CREATE INDEX IF NOT EXISTS idx_transactions_user_id ON public.transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_transactions_type_status ON public.transactions(type, status);
CREATE INDEX IF NOT EXISTS idx_transactions_receipt_ref ON public.transactions(receipt_ref);
CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_reference_unique ON public.transactions(reference) WHERE reference IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_webhook_logs_reference ON public.webhook_logs(reference);
CREATE INDEX IF NOT EXISTS idx_referrals_parrain_id ON public.referrals(parrain_id);
CREATE INDEX IF NOT EXISTS idx_referrals_date_desc ON public.referrals(date DESC);
CREATE INDEX IF NOT EXISTS idx_referrals_created_at_desc ON public.referrals(created_at DESC);

-- ============================================================================
-- 2. FONCTION HELPER ADMIN (ÉVITE LA RÉCURSION RLS)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_pi_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND (
        is_admin = true
        OR regexp_replace(phone, '\D', '', 'g') IN ('22899221591', '99221591')
      )
  );
$$;

-- ============================================================================
-- 3. TRIGGER AUTOMATIQUE D'INSCRIPTION + BONUS DE BIENVENUE (1 000 XOF)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw_phone text;
  v_clean_phone text;
  v_country text;
  v_invitation text;
  v_is_admin boolean;
  v_ref_code text;
  v_sponsor_id uuid;
  v_sponsor_l2_id uuid;
  v_sponsor_l3_id uuid;
  v_password text;
BEGIN
  -- Récupération sécurisée du numéro depuis les métadonnées ou l'email technique
  v_raw_phone := COALESCE(
    NULLIF(TRIM(NEW.raw_user_meta_data->>'phone'), ''),
    SPLIT_PART(COALESCE(NEW.email, ''), '@', 1),
    NEW.id::text
  );

  v_clean_phone := regexp_replace(v_raw_phone, '\D', '', 'g');
  IF v_clean_phone = '' THEN
    v_clean_phone := NEW.id::text;
  END IF;

  v_country := COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'country'), ''), 'Togo');
  v_invitation := UPPER(NULLIF(TRIM(COALESCE(
    NEW.raw_user_meta_data->>'referred_by',
    NEW.raw_user_meta_data->>'invitation_code',
    NEW.raw_user_meta_data->>'sponsor_code'
  )), ''));
  v_password := NULLIF(TRIM(NEW.raw_user_meta_data->>'password'), '');
  BEGIN
    v_sponsor_id := NULLIF(TRIM(NEW.raw_user_meta_data->>'sponsor_id'), '')::uuid;
  EXCEPTION WHEN OTHERS THEN v_sponsor_id := NULL;
  END;
  BEGIN
    v_sponsor_l2_id := NULLIF(TRIM(NEW.raw_user_meta_data->>'sponsor_l2_id'), '')::uuid;
  EXCEPTION WHEN OTHERS THEN v_sponsor_l2_id := NULL;
  END;
  BEGIN
    v_sponsor_l3_id := NULLIF(TRIM(NEW.raw_user_meta_data->>'sponsor_l3_id'), '')::uuid;
  EXCEPTION WHEN OTHERS THEN v_sponsor_l3_id := NULL;
  END;

  IF v_sponsor_id IS NULL AND v_invitation IS NOT NULL THEN
    BEGIN
      SELECT p.id
      INTO v_sponsor_id
      FROM public.profiles p
      WHERE p.id <> NEW.id
        AND (
          UPPER(TRIM(COALESCE(p.referral_code, ''))) = v_invitation
          OR UPPER(TRIM(COALESCE(p.invite_code, ''))) = v_invitation
          OR (
            length(regexp_replace(COALESCE(p.phone, ''), '\D', '', 'g')) >= 4
            AND 'PIA' || right(regexp_replace(COALESCE(p.phone, ''), '\D', '', 'g'), 4) = v_invitation
          )
          OR UPPER(p.id::text) = v_invitation
        )
      ORDER BY p.created_at ASC
      LIMIT 1;
    EXCEPTION WHEN OTHERS THEN
      v_sponsor_id := NULL;
    END;
  END IF;

  IF v_sponsor_id = NEW.id THEN
    v_sponsor_id := NULL;
  END IF;

  v_is_admin := v_clean_phone IN ('22899221591', '99221591');
  v_ref_code := 'PI' || UPPER(SUBSTRING(md5(NEW.id::text || clock_timestamp()::text), 1, 6));

  -- Création du profil avec 1 000 XOF de bonus de bienvenue et hiérarchie de parrainage
  INSERT INTO public.profiles (
    id,
    phone,
    country,
    wallet_balance,
    has_purchased,
    is_admin,
    invitation_code,
    referred_by,
    sponsor_code,
    sponsor_id,
    sponsor_l2_id,
    sponsor_l3_id,
    password,
    referral_code
  )
  VALUES (
    NEW.id,
    v_clean_phone,
    v_country,
    1000,
    false,
    v_is_admin,
    v_invitation,
    v_invitation,
    v_invitation,
    v_sponsor_id,
    v_sponsor_l2_id,
    v_sponsor_l3_id,
    v_password,
    v_ref_code
  )
  ON CONFLICT (id) DO UPDATE SET
    sponsor_id = COALESCE(public.profiles.sponsor_id, EXCLUDED.sponsor_id),
    sponsor_l2_id = COALESCE(public.profiles.sponsor_l2_id, EXCLUDED.sponsor_l2_id),
    sponsor_l3_id = COALESCE(public.profiles.sponsor_l3_id, EXCLUDED.sponsor_l3_id),
    password = COALESCE(public.profiles.password, EXCLUDED.password);

  -- Enregistrement unique dans public.referrals sans bloquer l'inscription
  IF v_sponsor_id IS NOT NULL AND v_sponsor_id <> NEW.id THEN
    BEGIN
      INSERT INTO public.referrals (parrain_id, filleul_id, code_utilise, date, created_at)
      VALUES (v_sponsor_id, NEW.id, v_invitation, COALESCE(NEW.created_at, now()), COALESCE(NEW.created_at, now()))
      ON CONFLICT (filleul_id) DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END IF;

  -- Enregistrement de la transaction de bienvenue sans jamais bloquer l'inscription
  BEGIN
    INSERT INTO public.transactions (
      user_id,
      type,
      amount,
      net_amount,
      status,
      phone_number,
      country,
      description
    )
    VALUES (
      NEW.id,
      'welcome_bonus',
      1000,
      1000,
      'completed',
      v_clean_phone,
      v_country,
      'Bonus de bienvenue Pi Invest Africa'
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Ultime filet de sécurité pour garantir que auth.signUp ne renvoie jamais d'erreur 500
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- ============================================================================
-- 4. ACTIVATION RLS (ROW LEVEL SECURITY) & POLITIQUES D'ACCÈS
-- ============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webhook_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL ON TABLE public.profiles TO service_role;
GRANT ALL ON TABLE public.transactions TO service_role;
GRANT ALL ON TABLE public.webhook_logs TO service_role;
GRANT ALL ON TABLE public.referrals TO service_role;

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

DROP POLICY IF EXISTS "Referrals: accès complet service_role" ON public.referrals;
CREATE POLICY "Referrals: accès complet service_role"
  ON public.referrals
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Referrals: lecture par admin ou concerné" ON public.referrals;
CREATE POLICY "Referrals: lecture par admin ou concerné"
  ON public.referrals
  FOR SELECT
  USING (public.is_pi_admin() OR auth.uid() = parrain_id OR auth.uid() = filleul_id);

DROP POLICY IF EXISTS "Referrals: insertion par filleul ou admin" ON public.referrals;
CREATE POLICY "Referrals: insertion par filleul ou admin"
  ON public.referrals
  FOR INSERT
  WITH CHECK (public.is_pi_admin() OR (auth.uid() = filleul_id AND parrain_id <> filleul_id));

DROP POLICY IF EXISTS "Referrals: mise à jour par admin" ON public.referrals;
CREATE POLICY "Referrals: mise à jour par admin"
  ON public.referrals
  FOR UPDATE
  USING (public.is_pi_admin())
  WITH CHECK (public.is_pi_admin());

DROP POLICY IF EXISTS "Referrals: suppression par admin" ON public.referrals;
CREATE POLICY "Referrals: suppression par admin"
  ON public.referrals
  FOR DELETE
  USING (public.is_pi_admin());

CREATE OR REPLACE FUNCTION public.is_my_direct_referral(
  p_referred_by text,
  p_invitation_code text,
  p_sponsor_code text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles me
    WHERE me.id = auth.uid()
      AND UPPER(TRIM(COALESCE(p_referred_by, p_invitation_code, p_sponsor_code, ''))) IN (
        UPPER(TRIM(COALESCE(me.referral_code, ''))),
        CASE
          WHEN length(regexp_replace(COALESCE(me.phone, ''), '\D', '', 'g')) >= 4
          THEN 'PIA' || right(regexp_replace(me.phone, '\D', '', 'g'), 4)
          ELSE 'PIA1591'
        END,
        UPPER(me.id::text)
      )
  );
$$;

-- ---- PROFILES ----
DROP POLICY IF EXISTS "Profiles: lecture par propriétaire ou admin" ON public.profiles;
CREATE POLICY "Profiles: lecture par propriétaire ou admin"
  ON public.profiles
  FOR SELECT
  USING (
    auth.uid() = id
    OR public.is_pi_admin()
    OR public.is_my_direct_referral(referred_by, invitation_code, sponsor_code)
    OR sponsor_id = auth.uid()
    OR sponsor_l2_id = auth.uid()
    OR sponsor_l3_id = auth.uid()
  );

DROP POLICY IF EXISTS "Profiles: mise à jour par propriétaire ou admin" ON public.profiles;
CREATE POLICY "Profiles: mise à jour par propriétaire ou admin"
  ON public.profiles
  FOR UPDATE
  USING (auth.uid() = id OR public.is_pi_admin())
  WITH CHECK (auth.uid() = id OR public.is_pi_admin());

DROP POLICY IF EXISTS "Profiles: insertion par propriétaire ou admin" ON public.profiles;
CREATE POLICY "Profiles: insertion par propriétaire ou admin"
  ON public.profiles
  FOR INSERT
  WITH CHECK (auth.uid() = id OR public.is_pi_admin());

DROP POLICY IF EXISTS "Profiles: suppression par admin" ON public.profiles;
CREATE POLICY "Profiles: suppression par admin"
  ON public.profiles
  FOR DELETE
  USING (public.is_pi_admin());

-- ---- USER_PLANS ----
DROP POLICY IF EXISTS "UserPlans: lecture par propriétaire ou admin" ON public.user_plans;
CREATE POLICY "UserPlans: lecture par propriétaire ou admin"
  ON public.user_plans
  FOR SELECT
  USING (auth.uid() = user_id OR public.is_pi_admin());

DROP POLICY IF EXISTS "UserPlans: insertion par propriétaire ou admin" ON public.user_plans;
CREATE POLICY "UserPlans: insertion par propriétaire ou admin"
  ON public.user_plans
  FOR INSERT
  WITH CHECK (auth.uid() = user_id OR public.is_pi_admin());

DROP POLICY IF EXISTS "UserPlans: mise à jour par propriétaire ou admin" ON public.user_plans;
CREATE POLICY "UserPlans: mise à jour par propriétaire ou admin"
  ON public.user_plans
  FOR UPDATE
  USING (auth.uid() = user_id OR public.is_pi_admin())
  WITH CHECK (auth.uid() = user_id OR public.is_pi_admin());

DROP POLICY IF EXISTS "UserPlans: suppression par admin" ON public.user_plans;
CREATE POLICY "UserPlans: suppression par admin"
  ON public.user_plans
  FOR DELETE
  USING (public.is_pi_admin());

-- ---- TRANSACTIONS ----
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

DROP POLICY IF EXISTS "Transactions: suppression par admin" ON public.transactions;
CREATE POLICY "Transactions: suppression par admin"
  ON public.transactions
  FOR DELETE
  USING (public.is_pi_admin());

-- ============================================================================
-- 5. FONCTION RPC ADMIN : MODIFICATION DU MOT DE PASSE UTILISATEUR
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_update_user_password(
  target_user_id uuid,
  new_password text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions
AS $$
BEGIN
  IF NOT public.is_pi_admin() THEN
    RAISE EXCEPTION 'Accès refusé : administrateur requis.';
  END IF;

  IF new_password IS NULL OR length(trim(new_password)) < 6 THEN
    RAISE EXCEPTION 'Le mot de passe doit contenir au moins 6 caractères.';
  END IF;

  UPDATE auth.users
  SET
    encrypted_password = extensions.crypt(new_password, extensions.gen_salt('bf')),
    updated_at = now()
  WHERE id = target_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Utilisateur introuvable.';
  END IF;
END;
$$;

-- ============================================================================
-- 6. FONCTION RPC ADMIN : SUPPRESSION DÉFINITIVE D'UN COMPTE UTILISATEUR
-- ============================================================================

CREATE OR REPLACE FUNCTION public.admin_delete_user(
  target_user_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF NOT public.is_pi_admin() THEN
    RAISE EXCEPTION 'Accès refusé : administrateur requis.';
  END IF;

  IF target_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Impossible de supprimer votre propre compte administrateur actif.';
  END IF;

  DELETE FROM public.referrals WHERE parrain_id = target_user_id OR filleul_id = target_user_id;
  DELETE FROM public.transactions WHERE user_id = target_user_id;
  DELETE FROM public.user_plans WHERE user_id = target_user_id;
  DELETE FROM public.profiles WHERE id = target_user_id;
  DELETE FROM auth.users WHERE id = target_user_id;
END;
$$;

-- ============================================================================
-- 7. FONCTION RPC PARRAINAGE : RÉSEAU MULTI-NIVEAUX (NIVEAUX 1, 2 ET 3)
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
  v_self_code text;
  v_fallback_code text;
BEGIN
  IF v_self_id IS NULL THEN
    RETURN;
  END IF;

  SELECT
    UPPER(COALESCE(NULLIF(TRIM(p.referral_code), ''), NULLIF(TRIM(root_code), ''), 'PIA1591')),
    CASE
      WHEN length(regexp_replace(COALESCE(p.phone, ''), '\D', '', 'g')) >= 4
      THEN 'PIA' || right(regexp_replace(p.phone, '\D', '', 'g'), 4)
      ELSE 'PIA1591'
    END
  INTO v_self_code, v_fallback_code
  FROM public.profiles p
  WHERE p.id = v_self_id;

  IF v_self_code IS NULL THEN
    v_self_code := UPPER(COALESCE(NULLIF(TRIM(root_code), ''), 'PIA1591'));
    v_fallback_code := v_self_code;
  END IF;

  RETURN QUERY
  WITH l1 AS (
    SELECT
      p.id,
      p.phone,
      (COALESCE(p.has_purchased, false) OR COALESCE(p.has_active_vip, false)) AS has_purchased,
      p.referral_code,
      COALESCE(NULLIF(TRIM(p.referred_by), ''), NULLIF(TRIM(p.invitation_code), ''), NULLIF(TRIM(p.sponsor_code), '')) AS invitation_code,
      p.created_at
    FROM public.profiles p
    WHERE p.id <> v_self_id
      AND (
        p.sponsor_id = v_self_id
        OR UPPER(TRIM(COALESCE(p.referred_by, p.invitation_code, p.sponsor_code, '')))
          IN (v_self_code, v_fallback_code, UPPER(TRIM(COALESCE(root_code, ''))), UPPER(v_self_id::text))
      )
  ),
  l2 AS (
    SELECT
      p.id,
      p.phone,
      (COALESCE(p.has_purchased, false) OR COALESCE(p.has_active_vip, false)) AS has_purchased,
      p.referral_code,
      COALESCE(NULLIF(TRIM(p.referred_by), ''), NULLIF(TRIM(p.invitation_code), ''), NULLIF(TRIM(p.sponsor_code), '')) AS invitation_code,
      p.created_at
    FROM public.profiles p
    WHERE p.id <> v_self_id
      AND p.id NOT IN (SELECT l1.id FROM l1)
      AND (
        p.sponsor_l2_id = v_self_id
        OR p.sponsor_id IN (SELECT l1.id FROM l1)
        OR UPPER(TRIM(COALESCE(p.referred_by, p.invitation_code, p.sponsor_code, ''))) IN (
          SELECT UPPER(TRIM(l1.referral_code)) FROM l1 WHERE l1.referral_code IS NOT NULL
          UNION
          SELECT 'PIA' || right(regexp_replace(COALESCE(l1.phone, ''), '\D', '', 'g'), 4) FROM l1
          UNION
          SELECT UPPER(l1.id::text) FROM l1
        )
      )
  ),
  l3 AS (
    SELECT
      p.id,
      p.phone,
      (COALESCE(p.has_purchased, false) OR COALESCE(p.has_active_vip, false)) AS has_purchased,
      p.referral_code,
      COALESCE(NULLIF(TRIM(p.referred_by), ''), NULLIF(TRIM(p.invitation_code), ''), NULLIF(TRIM(p.sponsor_code), '')) AS invitation_code,
      p.created_at
    FROM public.profiles p
    WHERE p.id <> v_self_id
      AND p.id NOT IN (SELECT l1.id FROM l1 UNION SELECT l2.id FROM l2)
      AND (
        p.sponsor_l3_id = v_self_id
        OR p.sponsor_id IN (SELECT l2.id FROM l2)
        OR UPPER(TRIM(COALESCE(p.referred_by, p.invitation_code, p.sponsor_code, ''))) IN (
          SELECT UPPER(TRIM(l2.referral_code)) FROM l2 WHERE l2.referral_code IS NOT NULL
          UNION
          SELECT 'PIA' || right(regexp_replace(COALESCE(l2.phone, ''), '\D', '', 'g'), 4) FROM l2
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
    COALESCE((
      SELECT SUM(COALESCE(up.amount, 0))
      FROM public.user_plans up
      WHERE up.user_id = c.id AND up.status = 'active'
    ), 0) AS vip_amount,
    c.lvl AS level
  FROM combined c
  ORDER BY c.created_at DESC;
END;
$$;

-- ============================================================================
-- 8. LOGS WEBHOOK & CRÉDIT ATOMIQUE DES DÉPÔTS
-- ============================================================================

DROP POLICY IF EXISTS "WebhookLogs: lecture par admin" ON public.webhook_logs;
CREATE POLICY "WebhookLogs: lecture par admin"
  ON public.webhook_logs
  FOR SELECT
  USING (public.is_pi_admin());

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
  SELECT * INTO v_tx
  FROM public.transactions
  WHERE id = p_transaction_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'transaction_not_found');
  END IF;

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

GRANT EXECUTE ON FUNCTION public.credit_deposit_atomic(uuid, text, text, numeric) TO service_role;

CREATE OR REPLACE FUNCTION public.get_admin_dashboard_totals()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total_deposits numeric := 0;
  v_total_withdrawals numeric := 0;
  v_total_distributed numeric := 0;
  v_deposit_count bigint := 0;
  v_withdrawal_count bigint := 0;
  v_distributed_count bigint := 0;
BEGIN
  IF NOT public.is_pi_admin() THEN
    RAISE EXCEPTION 'Accès refusé : administrateur requis.';
  END IF;

  WITH tx_norm AS (
    SELECT
      LOWER(TRIM(COALESCE(t.type, ''))) AS tx_type,
      LOWER(TRIM(COALESCE(tj->>'status', tj->>'statut', t.status, ''))) AS tx_status,
      COALESCE(
        NULLIF(t.amount, 0),
        CASE
          WHEN (tj->>'montant') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN NULLIF((tj->>'montant')::numeric, 0)
          ELSE NULL
        END,
        t.net_amount,
        0
      ) AS tx_amount
    FROM public.transactions t
    CROSS JOIN LATERAL (SELECT to_jsonb(t) AS tj) j
  ),
  tx_valid AS (
    SELECT tx_type, tx_amount
    FROM tx_norm
    WHERE tx_status IN ('success', 'validé', 'valide', 'validated', 'completed', 'paid', 'approved', 'succeeded')
      AND tx_amount > 0
  )
  SELECT
    COALESCE(SUM(CASE WHEN tx_type IN ('deposit', 'depot', 'dépôt', 'recharge') THEN tx_amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN tx_type IN ('withdrawal', 'retrait') THEN tx_amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN tx_type IN ('welcome_bonus', 'bonus', 'daily_pointage', 'pointage', 'commission', 'admin_credit', 'refund') THEN tx_amount ELSE 0 END), 0),
    COUNT(*) FILTER (WHERE tx_type IN ('deposit', 'depot', 'dépôt', 'recharge')),
    COUNT(*) FILTER (WHERE tx_type IN ('withdrawal', 'retrait')),
    COUNT(*) FILTER (WHERE tx_type IN ('welcome_bonus', 'bonus', 'daily_pointage', 'pointage', 'commission', 'admin_credit', 'refund'))
  INTO
    v_total_deposits,
    v_total_withdrawals,
    v_total_distributed,
    v_deposit_count,
    v_withdrawal_count,
    v_distributed_count
  FROM tx_valid;

  RETURN jsonb_build_object(
    'total_deposits', v_total_deposits,
    'total_withdrawals', v_total_withdrawals,
    'total_distributed', v_total_distributed,
    'deposit_count', v_deposit_count,
    'withdrawal_count', v_withdrawal_count,
    'distributed_count', v_distributed_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_admin_dashboard_totals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_dashboard_totals() TO authenticated;

