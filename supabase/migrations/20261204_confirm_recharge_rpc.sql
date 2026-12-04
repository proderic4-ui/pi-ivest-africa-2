-- ============================================================================
-- PI INVEST AFRICA — FONCTION SQL CONFIRM_RECHARGE (VALIDATION MANUELLE ADMIN)
-- Fichier : supabase/migrations/20261204_confirm_recharge_rpc.sql
-- ============================================================================

CREATE OR REPLACE FUNCTION public.confirm_recharge(p_transaction_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx public.transactions%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_new_balance numeric;
  v_amt numeric;
  v_status text;
BEGIN
  IF NOT public.is_pi_admin() THEN
    RAISE EXCEPTION 'Accès refusé : administrateur requis.';
  END IF;

  SELECT * INTO v_tx
  FROM public.transactions
  WHERE id = p_transaction_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Transaction introuvable.');
  END IF;

  IF LOWER(TRIM(COALESCE(v_tx.type, ''))) NOT IN ('recharge', 'deposit', 'depot', 'dépôt') THEN
    RETURN jsonb_build_object('success', false, 'error', 'Type de transaction invalide.');
  END IF;

  v_status := LOWER(TRIM(COALESCE(v_tx.status, v_tx.statut, '')));
  IF v_status <> 'pending' THEN
    RETURN jsonb_build_object('success', false, 'error', 'La transaction n est pas en attente (pending).');
  END IF;

  v_amt := COALESCE(v_tx.amount, v_tx.montant, 0);
  IF v_amt <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Montant de recharge invalide.');
  END IF;

  -- 1. Mettre à jour la transaction à completed
  UPDATE public.transactions
  SET status = 'completed', statut = 'completed'
  WHERE id = p_transaction_id;

  -- 2. Mettre à jour le solde de l'utilisateur
  SELECT * INTO v_profile
  FROM public.profiles
  WHERE id = v_tx.user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Utilisateur introuvable.');
  END IF;

  v_new_balance := COALESCE(v_profile.balance, v_profile.wallet_balance, v_profile.solde, 0) + v_amt;

  UPDATE public.profiles
  SET
    balance = v_new_balance,
    wallet_balance = v_new_balance,
    solde = v_new_balance
  WHERE id = v_tx.user_id;

  RETURN jsonb_build_object(
    'success', true,
    'transaction_id', v_tx.id,
    'user_id', v_tx.user_id,
    'amount', v_amt,
    'new_balance', v_new_balance
  );
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_recharge(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_recharge(uuid) TO authenticated;
