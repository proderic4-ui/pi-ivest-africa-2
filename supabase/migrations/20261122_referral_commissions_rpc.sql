-- ============================================================================
-- PI INVEST AFRICA — COMMISSIONS PARRAINAGE & CRÉDIT SOLDE PARRAIN (N1/N2/N3)
-- ============================================================================

-- 1. Colonnes de compatibilité sur public.profiles (si absentes)
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS wallet_balance numeric NOT NULL DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS balance numeric NOT NULL DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS total_commissions numeric NOT NULL DEFAULT 0;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS invite_code text;

-- Synchroniser wallet_balance et balance existants
UPDATE public.profiles
SET
  wallet_balance = GREATEST(COALESCE(wallet_balance, 0), COALESCE(balance, 0)),
  balance = GREATEST(COALESCE(wallet_balance, 0), COALESCE(balance, 0))
WHERE COALESCE(wallet_balance, 0) <> COALESCE(balance, 0);

-- 2. Fonction SECURITY DEFINER pour créditer les parrains N1 (30%), N2 (2%), N3 (1%)
-- même lorsque l'acheteur active un VIP depuis sa propre session (contourne RLS en toute sécurité).
CREATE OR REPLACE FUNCTION public.credit_vip_commissions(
  buyer_user_id uuid,
  vip_price numeric,
  vip_name text DEFAULT 'VIP'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_buyer public.profiles%ROWTYPE;
  v_sp1 public.profiles%ROWTYPE;
  v_sp2 public.profiles%ROWTYPE;
  v_sp3 public.profiles%ROWTYPE;
  v_comm1 numeric := ROUND(GREATEST(vip_price, 0) * 0.30);
  v_comm2 numeric := ROUND(GREATEST(vip_price, 0) * 0.02);
  v_comm3 numeric := ROUND(GREATEST(vip_price, 0) * 0.01);
  v_credited1 numeric := 0;
  v_credited2 numeric := 0;
  v_credited3 numeric := 0;
BEGIN
  IF vip_price IS NULL OR vip_price <= 0 OR buyer_user_id IS NULL THEN
    RETURN jsonb_build_object('l1', 0, 'l2', 0, 'l3', 0);
  END IF;

  SELECT * INTO v_buyer FROM public.profiles WHERE id = buyer_user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('l1', 0, 'l2', 0, 'l3', 0);
  END IF;

  -- Résolution Parrain Niveau 1
  IF v_buyer.sponsor_id IS NOT NULL AND v_buyer.sponsor_id <> buyer_user_id THEN
    SELECT * INTO v_sp1 FROM public.profiles WHERE id = v_buyer.sponsor_id;
  ELSIF COALESCE(v_buyer.referred_by, v_buyer.invitation_code, v_buyer.sponsor_code) IS NOT NULL THEN
    SELECT * INTO v_sp1 FROM public.profiles
    WHERE id <> buyer_user_id
      AND (
        UPPER(COALESCE(referral_code, '')) = UPPER(COALESCE(v_buyer.referred_by, v_buyer.invitation_code, v_buyer.sponsor_code))
        OR UPPER(COALESCE(invite_code, '')) = UPPER(COALESCE(v_buyer.referred_by, v_buyer.invitation_code, v_buyer.sponsor_code))
      )
    LIMIT 1;
  END IF;

  IF v_sp1.id IS NOT NULL AND v_comm1 > 0 THEN
    UPDATE public.profiles
    SET
      wallet_balance = COALESCE(wallet_balance, balance, 0) + v_comm1,
      balance = COALESCE(balance, wallet_balance, 0) + v_comm1,
      total_commissions = COALESCE(total_commissions, 0) + v_comm1
    WHERE id = v_sp1.id;

    INSERT INTO public.transactions (user_id, type, title, description, amount, net_amount, status, phone_number, country)
    VALUES (v_sp1.id, 'commission', 'Commission parrainage Niveau 1 (30%)', 'Commission parrainage N1 (30%)', v_comm1, v_comm1, 'completed', v_sp1.phone, COALESCE(v_sp1.country, 'Togo'));

    v_credited1 := v_comm1;
  END IF;

  -- Résolution Parrain Niveau 2
  IF v_buyer.sponsor_l2_id IS NOT NULL AND v_buyer.sponsor_l2_id <> buyer_user_id THEN
    SELECT * INTO v_sp2 FROM public.profiles WHERE id = v_buyer.sponsor_l2_id;
  ELSIF v_sp1.sponsor_id IS NOT NULL AND v_sp1.sponsor_id <> buyer_user_id THEN
    SELECT * INTO v_sp2 FROM public.profiles WHERE id = v_sp1.sponsor_id;
  ELSIF v_sp1.id IS NOT NULL AND COALESCE(v_sp1.referred_by, v_sp1.invitation_code, v_sp1.sponsor_code) IS NOT NULL THEN
    SELECT * INTO v_sp2 FROM public.profiles
    WHERE id <> buyer_user_id AND id <> v_sp1.id
      AND (
        UPPER(COALESCE(referral_code, '')) = UPPER(COALESCE(v_sp1.referred_by, v_sp1.invitation_code, v_sp1.sponsor_code))
        OR UPPER(COALESCE(invite_code, '')) = UPPER(COALESCE(v_sp1.referred_by, v_sp1.invitation_code, v_sp1.sponsor_code))
      )
    LIMIT 1;
  END IF;

  IF v_sp2.id IS NOT NULL AND v_sp2.id <> v_sp1.id AND v_comm2 > 0 THEN
    UPDATE public.profiles
    SET
      wallet_balance = COALESCE(wallet_balance, balance, 0) + v_comm2,
      balance = COALESCE(balance, wallet_balance, 0) + v_comm2,
      total_commissions = COALESCE(total_commissions, 0) + v_comm2
    WHERE id = v_sp2.id;

    INSERT INTO public.transactions (user_id, type, title, description, amount, net_amount, status, phone_number, country)
    VALUES (v_sp2.id, 'commission', 'Commission parrainage Niveau 2 (2%)', 'Commission parrainage N2 (2%)', v_comm2, v_comm2, 'completed', v_sp2.phone, COALESCE(v_sp2.country, 'Togo'));

    v_credited2 := v_comm2;
  END IF;

  -- Résolution Parrain Niveau 3
  IF v_buyer.sponsor_l3_id IS NOT NULL AND v_buyer.sponsor_l3_id <> buyer_user_id THEN
    SELECT * INTO v_sp3 FROM public.profiles WHERE id = v_buyer.sponsor_l3_id;
  ELSIF v_sp2.sponsor_id IS NOT NULL AND v_sp2.sponsor_id <> buyer_user_id THEN
    SELECT * INTO v_sp3 FROM public.profiles WHERE id = v_sp2.sponsor_id;
  ELSIF v_sp2.id IS NOT NULL AND COALESCE(v_sp2.referred_by, v_sp2.invitation_code, v_sp2.sponsor_code) IS NOT NULL THEN
    SELECT * INTO v_sp3 FROM public.profiles
    WHERE id <> buyer_user_id AND id <> v_sp1.id AND id <> v_sp2.id
      AND (
        UPPER(COALESCE(referral_code, '')) = UPPER(COALESCE(v_sp2.referred_by, v_sp2.invitation_code, v_sp2.sponsor_code))
        OR UPPER(COALESCE(invite_code, '')) = UPPER(COALESCE(v_sp2.referred_by, v_sp2.invitation_code, v_sp2.sponsor_code))
      )
    LIMIT 1;
  END IF;

  IF v_sp3.id IS NOT NULL AND v_sp3.id <> v_sp1.id AND v_sp3.id <> v_sp2.id AND v_comm3 > 0 THEN
    UPDATE public.profiles
    SET
      wallet_balance = COALESCE(wallet_balance, balance, 0) + v_comm3,
      balance = COALESCE(balance, wallet_balance, 0) + v_comm3,
      total_commissions = COALESCE(total_commissions, 0) + v_comm3
    WHERE id = v_sp3.id;

    INSERT INTO public.transactions (user_id, type, title, description, amount, net_amount, status, phone_number, country)
    VALUES (v_sp3.id, 'commission', 'Commission parrainage Niveau 3 (1%)', 'Commission parrainage N3 (1%)', v_comm3, v_comm3, 'completed', v_sp3.phone, COALESCE(v_sp3.country, 'Togo'));

    v_credited3 := v_comm3;
  END IF;

  RETURN jsonb_build_object('l1', v_credited1, 'l2', v_credited2, 'l3', v_credited3);
END;
$$;
