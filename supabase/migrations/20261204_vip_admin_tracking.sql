-- ============================================================================
-- PI INVEST AFRICA — TRAÇABILITÉ DES ACTIVATIONS VIP (ADMIN vs PAIEMENT/AUTO)
-- Fichier : supabase/migrations/20261204_vip_admin_tracking.sql
-- ============================================================================

-- 1. Colonnes de traçabilité VIP sur public.profiles et public.user_plans
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS vip_activated_by text,
  ADD COLUMN IF NOT EXISTS vip_activated_by_admin_id uuid,
  ADD COLUMN IF NOT EXISTS vip_activated_by_admin_name text,
  ADD COLUMN IF NOT EXISTS vip_activation_reason text,
  ADD COLUMN IF NOT EXISTS vip_activated_at timestamptz,
  ADD COLUMN IF NOT EXISTS vip_duration_label text;

ALTER TABLE public.user_plans
  ADD COLUMN IF NOT EXISTS vip_activated_by text,
  ADD COLUMN IF NOT EXISTS vip_activated_by_admin_id uuid,
  ADD COLUMN IF NOT EXISTS vip_activated_by_admin_name text,
  ADD COLUMN IF NOT EXISTS vip_activation_reason text,
  ADD COLUMN IF NOT EXISTS vip_activated_at timestamptz,
  ADD COLUMN IF NOT EXISTS vip_duration_label text;

-- Contrainte souple pour garantir les 3 valeurs autorisées quand renseignées
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'profiles_vip_activated_by_check'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_vip_activated_by_check
      CHECK (vip_activated_by IS NULL OR vip_activated_by IN ('admin', 'auto', 'paiement'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'user_plans_vip_activated_by_check'
  ) THEN
    ALTER TABLE public.user_plans
      ADD CONSTRAINT user_plans_vip_activated_by_check
      CHECK (vip_activated_by IS NULL OR vip_activated_by IN ('admin', 'auto', 'paiement'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_profiles_vip_activated_by
  ON public.profiles(vip_activated_by)
  WHERE vip_activated_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_user_plans_vip_activated_by
  ON public.user_plans(vip_activated_by);

-- 2. Backfill sécurisé des anciens VIP sans jamais en supprimer aucun
--    Règle : si l'origine est un achat direct identifié ('PLAN-<uuid>' ou 'Achat %'),
--    marquer 'paiement'; sinon (admin ou inconnu) marquer 'admin' pour ne perdre aucun VIP.
UPDATE public.user_plans up
SET
  vip_activated_by = CASE
    WHEN EXISTS (
      SELECT 1
      FROM public.transactions t
      WHERE t.user_id = up.user_id
        AND (
          t.receipt_ref = ('PLAN-' || up.id::text)
          OR (
            t.type IN ('plan', 'investment')
            AND COALESCE(t.receipt_ref, '') NOT LIKE 'PLAN-ADMIN-%'
            AND COALESCE(t.title, '') ILIKE 'Achat %'
            AND ABS(EXTRACT(EPOCH FROM (t.created_at - up.created_at))) < 120
          )
        )
    ) THEN 'paiement'
    ELSE 'admin'
  END,
  vip_activated_by_admin_name = CASE
    WHEN up.vip_activated_by_admin_name IS NOT NULL THEN up.vip_activated_by_admin_name
    WHEN EXISTS (
      SELECT 1
      FROM public.transactions t
      WHERE t.user_id = up.user_id
        AND (
          t.receipt_ref = ('PLAN-' || up.id::text)
          OR (
            t.type IN ('plan', 'investment')
            AND COALESCE(t.receipt_ref, '') NOT LIKE 'PLAN-ADMIN-%'
            AND COALESCE(t.title, '') ILIKE 'Achat %'
            AND ABS(EXTRACT(EPOCH FROM (t.created_at - up.created_at))) < 120
          )
        )
    ) THEN NULL
    ELSE 'Administrateur (historique)'
  END,
  vip_activation_reason = COALESCE(
    up.vip_activation_reason,
    CASE
      WHEN EXISTS (
        SELECT 1
        FROM public.transactions t
        WHERE t.user_id = up.user_id
          AND (
            t.receipt_ref = ('PLAN-' || up.id::text)
            OR (
              t.type IN ('plan', 'investment')
              AND COALESCE(t.receipt_ref, '') NOT LIKE 'PLAN-ADMIN-%'
              AND COALESCE(t.title, '') ILIKE 'Achat %'
              AND ABS(EXTRACT(EPOCH FROM (t.created_at - up.created_at))) < 120
            )
          )
      ) THEN 'Achat direct utilisateur'
      ELSE 'Activation historique'
    END
  ),
  vip_activated_at = COALESCE(up.vip_activated_at, up.created_at),
  vip_duration_label = COALESCE(
    up.vip_duration_label,
    CASE
      WHEN COALESCE(up.duration_days, 0) >= 36500 THEN 'À vie'
      ELSE COALESCE(up.duration_days, up.validity_days, 7)::text || ' jours'
    END
  )
WHERE up.vip_activated_by IS NULL;

-- Synchronisation des profils ayant déjà un VIP actif/historique
UPDATE public.profiles p
SET
  vip_activated_by = COALESCE(
    (
      SELECT up.vip_activated_by
      FROM public.user_plans up
      WHERE up.user_id = p.id
      ORDER BY up.created_at DESC
      LIMIT 1
    ),
    'admin'
  ),
  vip_activated_by_admin_id = COALESCE(
    p.vip_activated_by_admin_id,
    (
      SELECT up.vip_activated_by_admin_id
      FROM public.user_plans up
      WHERE up.user_id = p.id
      ORDER BY up.created_at DESC
      LIMIT 1
    )
  ),
  vip_activated_by_admin_name = COALESCE(
    p.vip_activated_by_admin_name,
    (
      SELECT up.vip_activated_by_admin_name
      FROM public.user_plans up
      WHERE up.user_id = p.id
      ORDER BY up.created_at DESC
      LIMIT 1
    ),
    'Administrateur (historique)'
  ),
  vip_activation_reason = COALESCE(
    p.vip_activation_reason,
    (
      SELECT up.vip_activation_reason
      FROM public.user_plans up
      WHERE up.user_id = p.id
      ORDER BY up.created_at DESC
      LIMIT 1
    ),
    'Activation historique'
  ),
  vip_activated_at = COALESCE(
    p.vip_activated_at,
    (
      SELECT COALESCE(up.vip_activated_at, up.created_at)
      FROM public.user_plans up
      WHERE up.user_id = p.id
      ORDER BY up.created_at DESC
      LIMIT 1
    ),
    p.created_at
  ),
  vip_duration_label = COALESCE(
    p.vip_duration_label,
    (
      SELECT up.vip_duration_label
      FROM public.user_plans up
      WHERE up.user_id = p.id
      ORDER BY up.created_at DESC
      LIMIT 1
    )
  )
WHERE p.vip_activated_by IS NULL
  AND (
    COALESCE(p.has_purchased, false) = true
    OR COALESCE(p.has_active_vip, false) = true
    OR (COALESCE(TRIM(p.vip_name), '') <> '' AND p.vip_name <> 'Aucun')
    OR (COALESCE(TRIM(p.current_vip), '') <> '' AND p.current_vip <> 'Aucun')
    OR EXISTS (SELECT 1 FROM public.user_plans up WHERE up.user_id = p.id)
  );

-- 3. Mise à jour de purchase_vip_plan pour marquer vip_activated_by = 'paiement'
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

-- 4. Mise à jour sécurisée de admin_activate_vip_plan avec durée, raison et identité admin vérifiée
DROP FUNCTION IF EXISTS public.admin_activate_vip_plan(uuid, text);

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

  v_clean_reason := NULLIF(TRIM(COALESCE(p_reason, '')), '');
  IF v_clean_reason IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'La raison de l''activation VIP est obligatoire.');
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

  -- Résolution vérifiée côté serveur du nom de l'administrateur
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
    'activated_at', v_now,
    'activated_by_admin_name', v_admin_name,
    'reason', v_clean_reason,
    'commissions', v_comm_res
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_activate_vip_plan(uuid, text, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_activate_vip_plan(uuid, text, integer, text, text) TO authenticated;
