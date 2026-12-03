-- ============================================================================
-- PI INVEST AFRICA — CORRECTIF TABLEAU DE BORD ADMIN & TRAÇABILITÉ VIP
-- Fichier : supabase/migrations/20261203_fix_dashboard_vip_admin.sql
-- Corrige :
--   1. Calcul exact des totaux (Dépôts, Retraits, Solde distribué) depuis `transactions`
--   2. Colonnes `vip_active_par_admin`, `vip_active_le`, `vip_active_par_nom` sur `profiles` & `user_plans`
--   3. Synchronisation `purchase_vip_plan` (false) et `admin_activate_vip_plan` (true)
-- ============================================================================

-- 1. Ajout des colonnes sur public.profiles et public.user_plans
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS vip_active_par_admin boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS vip_active_le timestamptz,
  ADD COLUMN IF NOT EXISTS vip_active_par_nom text,
  ADD COLUMN IF NOT EXISTS vip_activated_by text,
  ADD COLUMN IF NOT EXISTS vip_activated_by_admin_id uuid,
  ADD COLUMN IF NOT EXISTS vip_activated_by_admin_name text,
  ADD COLUMN IF NOT EXISTS vip_activation_reason text,
  ADD COLUMN IF NOT EXISTS vip_activated_at timestamptz,
  ADD COLUMN IF NOT EXISTS vip_duration_label text;

ALTER TABLE public.user_plans
  ADD COLUMN IF NOT EXISTS vip_active_par_admin boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS vip_active_le timestamptz,
  ADD COLUMN IF NOT EXISTS vip_active_par_nom text,
  ADD COLUMN IF NOT EXISTS vip_activated_by text,
  ADD COLUMN IF NOT EXISTS vip_activated_by_admin_id uuid,
  ADD COLUMN IF NOT EXISTS vip_activated_by_admin_name text,
  ADD COLUMN IF NOT EXISTS vip_activation_reason text,
  ADD COLUMN IF NOT EXISTS vip_activated_at timestamptz,
  ADD COLUMN IF NOT EXISTS vip_duration_label text;

CREATE INDEX IF NOT EXISTS idx_profiles_vip_active_par_admin
  ON public.profiles(vip_active_par_admin);

CREATE INDEX IF NOT EXISTS idx_user_plans_vip_active_par_admin
  ON public.user_plans(vip_active_par_admin);

-- 2. Backfill propre des activations existantes dans user_plans et profiles
--    - true  : activations réellement effectuées par un admin (PLAN-ADMIN-%, titre "par l'administrateur", admin_id ou nom admin explicite)
--    - false : achats effectués par les utilisateurs eux-mêmes (ou historique par défaut)
WITH plan_origin AS (
  SELECT
    up.id AS plan_row_id,
    (
      COALESCE(up.vip_active_par_admin, false) = true
      OR up.vip_activated_by_admin_id IS NOT NULL
      OR (
        up.vip_activated_by = 'admin'
        AND COALESCE(TRIM(up.vip_activated_by_admin_name), '') NOT IN ('', 'Administrateur (historique)')
      )
      OR EXISTS (
        SELECT 1
        FROM public.transactions t
        WHERE t.user_id = up.user_id
          AND (
            t.receipt_ref = ('PLAN-ADMIN-' || up.id::text)
            OR COALESCE(t.title, '') ILIKE '%par l''administrateur%'
          )
      )
    ) AS is_admin_origin
  FROM public.user_plans up
)
UPDATE public.user_plans up
SET
  vip_active_par_admin = po.is_admin_origin,
  vip_active_le = COALESCE(up.vip_active_le, up.vip_activated_at, up.created_at),
  vip_active_par_nom = CASE
    WHEN po.is_admin_origin THEN COALESCE(
      NULLIF(TRIM(up.vip_active_par_nom), ''),
      NULLIF(TRIM(up.vip_activated_by_admin_name), ''),
      'Administrateur'
    )
    ELSE NULL
  END,
  vip_activated_by = CASE
    WHEN po.is_admin_origin THEN 'admin'
    WHEN up.vip_activated_by IN ('auto', 'paiement') THEN up.vip_activated_by
    ELSE 'paiement'
  END,
  vip_activated_at = COALESCE(up.vip_activated_at, up.vip_active_le, up.created_at),
  vip_activated_by_admin_name = CASE
    WHEN po.is_admin_origin THEN COALESCE(
      NULLIF(TRIM(up.vip_activated_by_admin_name), ''),
      NULLIF(TRIM(up.vip_active_par_nom), ''),
      'Administrateur'
    )
    ELSE NULL
  END,
  vip_activation_reason = CASE
    WHEN po.is_admin_origin THEN COALESCE(NULLIF(TRIM(up.vip_activation_reason), ''), 'Activation manuelle admin')
    ELSE COALESCE(
      NULLIF(NULLIF(TRIM(up.vip_activation_reason), ''), 'Activation historique'),
      'Achat direct utilisateur'
    )
  END
FROM plan_origin po
WHERE up.id = po.plan_row_id;

WITH profile_origin AS (
  SELECT
    p.id AS profile_id,
    (
      COALESCE(p.vip_active_par_admin, false) = true
      OR p.vip_activated_by_admin_id IS NOT NULL
      OR (
        p.vip_activated_by = 'admin'
        AND COALESCE(TRIM(p.vip_activated_by_admin_name), '') NOT IN ('', 'Administrateur (historique)')
      )
      OR EXISTS (
        SELECT 1
        FROM public.user_plans up
        WHERE up.user_id = p.id
          AND up.status = 'active'
          AND COALESCE(up.vip_active_par_admin, false) = true
      )
      OR (
        NOT EXISTS (
          SELECT 1
          FROM public.user_plans up
          WHERE up.user_id = p.id
            AND up.status = 'active'
            AND COALESCE(up.vip_active_par_admin, false) = false
        )
        AND EXISTS (
          SELECT 1
          FROM public.transactions t
          WHERE t.user_id = p.id
            AND (
              COALESCE(t.receipt_ref, '') LIKE 'PLAN-ADMIN-%'
              OR COALESCE(t.title, '') ILIKE '%par l''administrateur%'
            )
        )
      )
    ) AS is_admin_origin,
    (
      SELECT COALESCE(up.vip_active_le, up.vip_activated_at, up.created_at)
      FROM public.user_plans up
      WHERE up.user_id = p.id
      ORDER BY up.created_at DESC
      LIMIT 1
    ) AS latest_plan_at,
    (
      SELECT COALESCE(NULLIF(TRIM(up.vip_active_par_nom), ''), NULLIF(TRIM(up.vip_activated_by_admin_name), ''))
      FROM public.user_plans up
      WHERE up.user_id = p.id
        AND COALESCE(up.vip_active_par_admin, false) = true
      ORDER BY up.created_at DESC
      LIMIT 1
    ) AS latest_plan_admin_name
  FROM public.profiles p
)
UPDATE public.profiles p
SET
  vip_active_par_admin = po.is_admin_origin,
  vip_active_le = COALESCE(p.vip_active_le, p.vip_activated_at, po.latest_plan_at, p.created_at),
  vip_active_par_nom = CASE
    WHEN po.is_admin_origin THEN COALESCE(
      NULLIF(TRIM(p.vip_active_par_nom), ''),
      NULLIF(TRIM(p.vip_activated_by_admin_name), ''),
      po.latest_plan_admin_name,
      'Administrateur'
    )
    ELSE NULL
  END,
  vip_activated_by = CASE
    WHEN po.is_admin_origin THEN 'admin'
    WHEN p.vip_activated_by IN ('auto', 'paiement') THEN p.vip_activated_by
    ELSE 'paiement'
  END,
  vip_activated_at = COALESCE(p.vip_activated_at, p.vip_active_le, po.latest_plan_at, p.created_at),
  vip_activated_by_admin_name = CASE
    WHEN po.is_admin_origin THEN COALESCE(
      NULLIF(TRIM(p.vip_activated_by_admin_name), ''),
      NULLIF(TRIM(p.vip_active_par_nom), ''),
      po.latest_plan_admin_name,
      'Administrateur'
    )
    ELSE NULL
  END
FROM profile_origin po
WHERE p.id = po.profile_id
  AND (
    COALESCE(p.has_purchased, false) = true
    OR COALESCE(p.has_active_vip, false) = true
    OR (COALESCE(TRIM(p.vip_name), '') <> '' AND p.vip_name <> 'Aucun')
    OR (COALESCE(TRIM(p.current_vip), '') <> '' AND p.current_vip <> 'Aucun')
    OR EXISTS (SELECT 1 FROM public.user_plans up WHERE up.user_id = p.id)
  );

-- S'assurer que les profils sans VIP restent à false par défaut
UPDATE public.profiles
SET vip_active_par_admin = false
WHERE vip_active_par_admin IS NULL;

-- 3. Mise à jour de purchase_vip_plan (achat par l'utilisateur => vip_active_par_admin = false)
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
  v_now timestamptz := now();
  v_duration_label text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Authentification requise.');
  END IF;

  SELECT * INTO v_cfg FROM public._get_vip_plan_config(p_plan_id);
  IF NOT FOUND OR NOT v_cfg.user_purchasable THEN
    RETURN jsonb_build_object('success', false, 'error', 'Plan VIP indisponible ou invalide.');
  END IF;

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
  v_duration_label := v_cfg.duration_days::text || ' jours';

  UPDATE public.profiles
  SET
    wallet_balance = v_new_bal,
    has_purchased = true,
    vip_active_par_admin = false,
    vip_active_le = v_now,
    vip_active_par_nom = NULL,
    vip_activated_by = 'paiement',
    vip_activated_by_admin_id = NULL,
    vip_activated_by_admin_name = NULL,
    vip_activation_reason = 'Achat direct utilisateur',
    vip_activated_at = v_now,
    vip_duration_label = v_duration_label
  WHERE id = v_uid;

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

  UPDATE public.user_plans
  SET
    vip_active_par_admin = false,
    vip_active_le = v_now,
    vip_active_par_nom = NULL,
    vip_activated_by = 'paiement',
    vip_activated_by_admin_id = NULL,
    vip_activated_by_admin_name = NULL,
    vip_activation_reason = 'Achat direct utilisateur',
    vip_activated_at = v_now,
    vip_duration_label = v_duration_label
  WHERE id = v_user_plan_id;

  PERFORM public._insert_transaction_safe(
    v_uid,
    'plan',
    format('Achat %s (%s)', v_cfg.plan_name, v_duration_label),
    format('Activation %s (%s)', v_cfg.plan_name, v_duration_label),
    v_cfg.official_price,
    'completed',
    NULLIF(TRIM(v_profile_json->>'phone'), ''),
    NULLIF(TRIM(v_profile_json->>'country'), ''),
    format('PLAN-%s', v_user_plan_id::text)
  );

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

-- 4. Mise à jour de admin_activate_vip_plan (activation admin => vip_active_par_admin = true)
CREATE OR REPLACE FUNCTION public.admin_activate_vip_plan(
  p_target_user_id uuid,
  p_plan_id text,
  p_duration_days integer DEFAULT NULL,
  p_reason text DEFAULT NULL,
  p_admin_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_admin_profile jsonb;
  v_admin_name text;
  v_cfg record;
  v_target public.profiles%ROWTYPE;
  v_target_json jsonb;
  v_user_plan_id uuid;
  v_comm_res jsonb;
  v_now timestamptz := now();
  v_effective_days integer;
  v_duration_label text;
  v_clean_reason text;
BEGIN
  IF NOT public.is_pi_admin() THEN
    RAISE EXCEPTION 'Accès refusé : administrateur requis.';
  END IF;

  IF p_target_user_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Utilisateur cible requis.');
  END IF;

  v_clean_reason := COALESCE(NULLIF(TRIM(COALESCE(p_reason, '')), ''), 'Activation manuelle admin');

  SELECT * INTO v_cfg FROM public._get_vip_plan_config(p_plan_id);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Plan VIP inconnu.');
  END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Profil utilisateur introuvable.');
  END IF;
  v_target_json := to_jsonb(v_target);

  SELECT to_jsonb(ap) INTO v_admin_profile
  FROM public.profiles ap
  WHERE ap.id = v_admin_id;

  v_admin_name := COALESCE(
    NULLIF(TRIM(v_admin_profile->>'full_name'), ''),
    NULLIF(TRIM(v_admin_profile->>'name'), ''),
    NULLIF(TRIM(p_admin_name), ''),
    CASE
      WHEN NULLIF(TRIM(v_admin_profile->>'phone'), '') IS NOT NULL
      THEN 'Admin (' || (v_admin_profile->>'phone') || ')'
      ELSE 'Administrateur'
    END
  );

  IF p_duration_days IS NULL THEN
    v_effective_days := v_cfg.duration_days;
  ELSIF p_duration_days <= 0 OR p_duration_days >= 36500 THEN
    v_effective_days := 36500;
  ELSE
    v_effective_days := p_duration_days;
  END IF;

  v_duration_label := CASE
    WHEN v_effective_days >= 36500 THEN 'À vie'
    ELSE v_effective_days::text || ' jours'
  END;

  UPDATE public.profiles
  SET
    has_purchased = true,
    vip_active_par_admin = true,
    vip_active_le = v_now,
    vip_active_par_nom = v_admin_name,
    vip_activated_by = 'admin',
    vip_activated_by_admin_id = v_admin_id,
    vip_activated_by_admin_name = v_admin_name,
    vip_activation_reason = v_clean_reason,
    vip_activated_at = v_now,
    vip_duration_label = v_duration_label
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
    CASE
      WHEN v_effective_days >= 36500 THEN v_cfg.total_income
      ELSE ROUND(v_cfg.daily_income * v_effective_days)
    END,
    v_effective_days
  );

  UPDATE public.user_plans
  SET
    vip_active_par_admin = true,
    vip_active_le = v_now,
    vip_active_par_nom = v_admin_name,
    vip_activated_by = 'admin',
    vip_activated_by_admin_id = v_admin_id,
    vip_activated_by_admin_name = v_admin_name,
    vip_activation_reason = v_clean_reason,
    vip_activated_at = v_now,
    vip_duration_label = v_duration_label
  WHERE id = v_user_plan_id;

  PERFORM public._insert_transaction_safe(
    p_target_user_id,
    'plan',
    format('Activation %s par %s (%s)', v_cfg.plan_name, v_admin_name, v_duration_label),
    format('Activation %s (%s) · Raison : %s', v_cfg.plan_name, v_duration_label, v_clean_reason),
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
    'duration_label', v_duration_label,
    'vip_active_par_admin', true,
    'vip_active_le', v_now,
    'vip_active_par_nom', v_admin_name,
    'reason', v_clean_reason,
    'commissions', v_comm_res
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_activate_vip_plan(uuid, text, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_activate_vip_plan(uuid, text, integer, text, text) TO authenticated;

-- 5. RPC SQL dédiée au Tableau de bord Admin : somme exacte sur `transactions` (aucune limite de 1000 lignes)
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
