import { SupabaseClient } from '@supabase/supabase-js';
import {
  normalizeInviteCode,
  readRegistry,
  REFERRAL_UPDATE_EVENT,
} from './referrals';
import { TRANSACTIONS_UPDATE_EVENT } from './transactions';
export { logTransaction, fetchMergedUserTransactions, TRANSACTIONS_UPDATE_EVENT } from './transactions';
export type { LogTransactionInput } from './transactions';

export interface UserPlanInsertInput {
  user_id: string;
  plan_id: string;
  plan_name: string;
  amount: number;
  daily_income: number;
  total_income: number;
  duration_days: number;
  days_remaining?: number;
  status?: 'active' | 'completed' | 'cancelled';
  created_at?: string;
}

function extractMissingColumn(errorMessage?: string | null): string | null {
  if (!errorMessage) return null;
  // PostgREST: "Could not find the 'price' column of 'user_plans' in the schema cache"
  const pgrstMatch = errorMessage.match(/Could not find the ['"]([a-zA-Z0-9_]+)['"] column/i);
  if (pgrstMatch?.[1]) return pgrstMatch[1];

  // Postgres: column "current_vip" of relation "profiles" does not exist
  const pgMatch = errorMessage.match(/column\s+"([a-zA-Z0-9_]+)"\s+of relation/i);
  if (pgMatch?.[1]) return pgMatch[1];

  return null;
}

function extractNotNullColumn(errorMessage?: string | null): string | null {
  if (!errorMessage) return null;
  const match = errorMessage.match(/null value in column\s+"([a-zA-Z0-9_]+)"/i);
  return match?.[1] ?? null;
}

/**
 * Insère un plan VIP dans `user_plans` SANS envoyer `price` par défaut
 * et en s'adaptant automatiquement aux colonnes exactes présentes dans Supabase.
 */
export async function insertUserPlanResilient(
  supabase: SupabaseClient,
  input: UserPlanInsertInput
): Promise<{ error: { message: string } | null }> {
  const payload: Record<string, unknown> = {
    user_id: input.user_id,
    plan_id: input.plan_id,
    plan_name: input.plan_name,
    daily_income: Number(input.daily_income),
    validity_days: Number(input.duration_days),
    duration_days: Number(input.duration_days),
    days_remaining: Number(input.days_remaining ?? input.duration_days),
    total_income: Number(input.total_income),
    status: input.status ?? 'active',
    created_at: input.created_at ?? new Date().toISOString(),
  };

  const fallbackValues: Record<string, unknown> = {
    amount: Number(input.amount),
    price: Number(input.amount),
    validity_days: Number(input.duration_days),
    duration_days: Number(input.duration_days),
    days_remaining: Number(input.days_remaining ?? input.duration_days),
    total_income: Number(input.total_income),
    daily_income: Number(input.daily_income),
    status: input.status ?? 'active',
    created_at: input.created_at ?? new Date().toISOString(),
  };

  const strippedKeys = new Set<string>();
  let lastError: { message: string } | null = null;

  for (let attempt = 0; attempt < 10; attempt++) {
    const { error } = await supabase.from('user_plans').insert(payload);
    if (!error) {
      return { error: null };
    }

    lastError = { message: error.message };
    const missingCol = extractMissingColumn(error.message);
    if (missingCol && missingCol in payload) {
      delete payload[missingCol];
      strippedKeys.add(missingCol);
      continue;
    }

    const requiredCol = extractNotNullColumn(error.message);
    if (requiredCol && !strippedKeys.has(requiredCol) && requiredCol in fallbackValues) {
      payload[requiredCol] = fallbackValues[requiredCol];
      continue;
    }

    break;
  }

  return { error: lastError };
}

/**
 * Met à jour le statut VIP d'un utilisateur dans `profiles`
 * (`has_purchased`, `has_active_vip`, `vip_name`, `current_vip`) sans planter si
 * certaines colonnes optionnelles n'existent pas dans la base.
 */
export async function updateProfileVipResilient(
  supabase: SupabaseClient,
  userId: string,
  options: { isVipActive: boolean; vipName: string }
): Promise<{ error: { message: string } | null }> {
  const payload: Record<string, unknown> = {
    has_purchased: options.isVipActive,
    has_active_vip: options.isVipActive,
    vip_name: options.vipName,
    current_vip: options.vipName,
  };

  let lastError: { message: string } | null = null;

  for (let attempt = 0; attempt < 6; attempt++) {
    if (Object.keys(payload).length === 0) break;

    const { error } = await supabase.from('profiles').update(payload).eq('id', userId);
    if (!error) {
      return { error: null };
    }

    lastError = { message: error.message };
    const missingCol = extractMissingColumn(error.message);
    if (missingCol && missingCol in payload) {
      delete payload[missingCol];
      continue;
    }
    break;
  }

  return { error: lastError };
}

/**
 * Sauvegarde de manière fiable le code parrain (`invitation_code` / `referred_by` / `sponsor_code`)
 * et le code personnel (`referral_code` / `invite_code`) dans `profiles`, toujours en MAJUSCULES.
 */
export async function saveUserReferralFieldsResilient(
  supabase: SupabaseClient,
  userId: string,
  options: {
    invitationCode?: string | null;
    ownReferralCode?: string | null;
    sponsorId?: string | null;
    sponsorL2Id?: string | null;
    sponsorL3Id?: string | null;
    password?: string | null;
  }
): Promise<void> {
  const cleanSponsor = (options.invitationCode ?? '').trim().toUpperCase();
  const cleanOwn = (options.ownReferralCode ?? '').trim().toUpperCase();

  const payload: Record<string, unknown> = {};
  if (cleanSponsor) {
    payload.invitation_code = cleanSponsor;
    payload.referred_by = cleanSponsor;
    payload.sponsor_code = cleanSponsor;
  }
  if (cleanOwn) {
    payload.referral_code = cleanOwn;
    payload.invite_code = cleanOwn;
  }
  if (options.sponsorId) {
    payload.sponsor_id = options.sponsorId;
  }
  if (options.sponsorL2Id) {
    payload.sponsor_l2_id = options.sponsorL2Id;
  }
  if (options.sponsorL3Id) {
    payload.sponsor_l3_id = options.sponsorL3Id;
  }
  if (options.password && options.password.trim()) {
    payload.password = options.password.trim();
  }

  if (Object.keys(payload).length === 0) return;

  let emptyRetries = 0;
  for (let attempt = 0; attempt < 10; attempt++) {
    if (Object.keys(payload).length === 0) break;

    const { data, error } = await supabase
      .from('profiles')
      .update(payload)
      .eq('id', userId)
      .select('id');

    if (!error) {
      if (Array.isArray(data) && data.length > 0) return;
      if (emptyRetries < 3) {
        emptyRetries += 1;
        await new Promise((resolve) => setTimeout(resolve, 250));
        continue;
      }
      return;
    }

    const missingCol = extractMissingColumn(error.message);
    if (missingCol && missingCol in payload) {
      delete payload[missingCol];
      continue;
    }
    break;
  }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Enregistre de façon idempotente un lien parrain -> filleul dans `public.referrals`
 * (`parrain_id`, `filleul_id`, `code_utilise`, `date`, `created_at`).
 * Ne bloque jamais l'inscription si la table n'existe pas encore ou si le lien existe déjà.
 */
export async function recordReferralLinkResilient(
  supabase: SupabaseClient,
  options: {
    parrainId?: string | null;
    filleulId?: string | null;
    codeUtilise?: string | null;
    date?: string | null;
  }
): Promise<void> {
  const parrainId = (options.parrainId || '').trim();
  const filleulId = (options.filleulId || '').trim();
  if (
    !parrainId ||
    !filleulId ||
    parrainId === filleulId ||
    !UUID_REGEX.test(parrainId) ||
    !UUID_REGEX.test(filleulId)
  ) {
    return;
  }

  const timestamp = options.date || new Date().toISOString();
  const cleanCode = (options.codeUtilise || '').trim().toUpperCase() || null;

  const payload: Record<string, unknown> = {
    parrain_id: parrainId,
    filleul_id: filleulId,
    code_utilise: cleanCode,
    date: timestamp,
    created_at: timestamp,
  };

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const { error } = await supabase.from('referrals').insert(payload);
      if (!error) return;

      const msg = String(error.message || '');
      const code = String((error as { code?: string }).code || '');
      // Doublon déjà enregistré (UNIQUE filleul_id) ou table pas encore migrée
      if (
        code === '23505' ||
        code === '42P01' ||
        code === 'PGRST205' ||
        msg.toLowerCase().includes('duplicate key') ||
        msg.toLowerCase().includes('does not exist') ||
        msg.toLowerCase().includes('schema cache')
      ) {
        const missingCol = extractMissingColumn(msg);
        if (missingCol && missingCol in payload && missingCol !== 'parrain_id' && missingCol !== 'filleul_id') {
          delete payload[missingCol];
          continue;
        }
        return;
      }

      const missingCol = extractMissingColumn(msg);
      if (missingCol && missingCol in payload && missingCol !== 'parrain_id' && missingCol !== 'filleul_id') {
        delete payload[missingCol];
        continue;
      }
      return;
    } catch {
      return;
    }
  }
}

/**
 * Met à jour le solde (`wallet_balance` ou `balance`) avec valeur numérique stricte.
 */
export async function updateUserBalanceResilient(
  supabase: SupabaseClient,
  userId: string,
  nextBalance: number,
  extraFields: Record<string, unknown> = {}
): Promise<{ error: { message: string } | null }> {
  const numericBalance = Math.max(0, Math.round(Number(nextBalance)));
  const payload: Record<string, unknown> = {
    wallet_balance: numericBalance,
    ...extraFields,
  };

  let lastError: { message: string } | null = null;

  for (let attempt = 0; attempt < 8; attempt++) {
    if (Object.keys(payload).length === 0) break;

    const { error } = await supabase.from('profiles').update(payload).eq('id', userId);
    if (!error) {
      return { error: null };
    }

    lastError = { message: error.message };
    const missingCol = extractMissingColumn(error.message);
    if (missingCol && missingCol in payload) {
      delete payload[missingCol];
      continue;
    }
    break;
  }

  return { error: lastError };
}

/**
 * Recherche le parrain et sa lignée (Niveaux 1, 2 et 3) à partir d'un code d'invitation,
 * numéro de téléphone (PIAxxxx -> 4 derniers chiffres), ou ID.
 */
export interface SponsorHierarchyResult {
  sponsorId: string | null;
  sponsorL2Id: string | null;
  sponsorL3Id: string | null;
  sponsorCode: string | null;
}

export async function findSponsorHierarchy(
  supabase: SupabaseClient,
  rawCode?: string | null
): Promise<SponsorHierarchyResult> {
  const clean = normalizeInviteCode(rawCode);
  if (!clean) {
    return { sponsorId: null, sponsorL2Id: null, sponsorL3Id: null, sponsorCode: null };
  }

  type CandidateProfile = {
    id: string;
    phone: string;
    referral_code?: string | null;
    invite_code?: string | null;
    invitation_code?: string | null;
    sponsor_code?: string | null;
    sponsor_id?: string | null;
    sponsor_l2_id?: string | null;
    referred_by?: string | null;
  };

  const findProfile = async (targetCode: string): Promise<CandidateProfile | null> => {
    const norm = normalizeInviteCode(targetCode);
    if (!norm) return null;

    // 1. Recherche directe sur referral_code
    try {
      const { data: byRef } = await supabase
        .from('profiles')
        .select('id, phone, referral_code, invite_code, invitation_code, sponsor_code, sponsor_id, sponsor_l2_id, referred_by')
        .ilike('referral_code', norm)
        .maybeSingle();
      if (byRef) return byRef as CandidateProfile;
    } catch {
      // ignore
    }

    // 2. Recherche sur invite_code si présent
    try {
      const { data: byInv, error: invErr } = await supabase
        .from('profiles')
        .select('id, phone, referral_code, invite_code, invitation_code, sponsor_code, sponsor_id, sponsor_l2_id, referred_by')
        .ilike('invite_code', norm)
        .maybeSingle();
      if (!invErr && byInv) return byInv as CandidateProfile;
    } catch {
      // ignore
    }

    // 3. Recherche sur ID direct (si UUID)
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(norm)) {
      try {
        const { data: byId } = await supabase
          .from('profiles')
          .select('id, phone, referral_code, invite_code, invitation_code, sponsor_code, sponsor_id, sponsor_l2_id, referred_by')
          .eq('id', norm)
          .maybeSingle();
        if (byId) return byId as CandidateProfile;
      } catch {
        // ignore
      }
    }

    // 4. Si le code est de la forme PIAxxxx (ex: PIA1591), chercher par les 4 derniers chiffres du téléphone
    if (norm.startsWith('PIA')) {
      const digits = norm.replace(/\D/g, '');
      if (digits.length >= 4) {
        try {
          const { data: byPhone } = await supabase
            .from('profiles')
            .select('id, phone, referral_code, invite_code, invitation_code, sponsor_code, sponsor_id, sponsor_l2_id, referred_by')
            .ilike('phone', `%${digits}`)
            .maybeSingle();
          if (byPhone) return byPhone as CandidateProfile;
        } catch {
          // ignore
        }
      }
    }

    // 5. Fallback registre local (localStorage)
    const localNodes = readRegistry();
    const localMatch = localNodes.find((n) => {
      if (normalizeInviteCode(n.inviteCode) === norm) return true;
      if (normalizeInviteCode(n.id) === norm) return true;
      if (norm.startsWith('PIA')) {
        const cleanDigits = (n.phone || '').replace(/\D/g, '');
        return cleanDigits.endsWith(norm.replace(/\D/g, ''));
      }
      return false;
    });

    if (localMatch) {
      return {
        id: localMatch.id,
        phone: localMatch.phone,
        referral_code: localMatch.inviteCode,
        invite_code: localMatch.inviteCode,
        invitation_code: localMatch.referredByCode,
        sponsor_code: localMatch.referredByCode,
        sponsor_id: localMatch.sponsorId || null,
        sponsor_l2_id: localMatch.sponsorL2Id || null,
        referred_by: localMatch.referredByCode,
      };
    }

    return null;
  };

  const sp1 = await findProfile(clean);
  if (!sp1) {
    return { sponsorId: null, sponsorL2Id: null, sponsorL3Id: null, sponsorCode: clean };
  }

  const sponsorId = sp1.id;
  const sponsorCode = sp1.referral_code || clean;
  let sponsorL2Id = sp1.sponsor_id || null;
  let sponsorL3Id = sp1.sponsor_l2_id || null;

  // Si sp1 n'avait pas encore sponsor_id renseigné mais a referred_by, remonter la lignée
  if (!sponsorL2Id && sp1.referred_by && normalizeInviteCode(sp1.referred_by) !== clean) {
    const sp2 = await findProfile(sp1.referred_by);
    if (sp2 && sp2.id !== sponsorId) {
      sponsorL2Id = sp2.id;
      if (sp2.sponsor_id && sp2.sponsor_id !== sponsorId) {
        sponsorL3Id = sp2.sponsor_id;
      } else if (sp2.referred_by) {
        const sp3 = await findProfile(sp2.referred_by);
        if (sp3 && sp3.id !== sponsorId && sp3.id !== sponsorL2Id) {
          sponsorL3Id = sp3.id;
        }
      }
    }
  }

  return {
    sponsorId,
    sponsorL2Id,
    sponsorL3Id,
    sponsorCode,
  };
}

/**
 * Fonction dédiée d'administration pour réinitialiser le mot de passe d'un utilisateur.
 * Met à jour directement la table `profiles` (colonne `password` ou `password_hash`),
 * synchronise `auth.updateUser` si l'utilisateur ciblé est le compte courant,
 * et appelle la fonction RPC `admin_update_user_password` pour `auth.users`.
 */
export async function adminResetUserPassword(
  supabase: SupabaseClient,
  targetUserId: string,
  newPassword: string
): Promise<{ error: { message: string } | null }> {
  const cleanPassword = (newPassword || '').trim();
  if (cleanPassword.length < 6) {
    return { error: { message: 'Le mot de passe doit contenir au moins 6 caractères.' } };
  }

  let profileSuccess = false;
  let authSuccess = false;
  let lastErrorMsg = '';

  // 1. Mise à jour directe dans la table profiles (colonne password ou password_hash)
  try {
    const { error: profErr } = await supabase
      .from('profiles')
      .update({ password: cleanPassword })
      .eq('id', targetUserId);

    if (!profErr) {
      profileSuccess = true;
    } else {
      const missing = extractMissingColumn(profErr.message);
      if (missing === 'password') {
        const { error: hashErr } = await supabase
          .from('profiles')
          .update({ password_hash: cleanPassword })
          .eq('id', targetUserId);
        if (!hashErr) {
          profileSuccess = true;
        }
      } else {
        lastErrorMsg = profErr.message;
      }
    }
  } catch (err) {
    if (err instanceof Error) lastErrorMsg = err.message;
  }

  // 2. Si c'est l'utilisateur admin lui-même actuellement connecté
  try {
    const { data: curUser } = await supabase.auth.getUser();
    if (curUser?.user?.id === targetUserId) {
      const { error: selfAuthErr } = await supabase.auth.updateUser({
        password: cleanPassword,
      });
      if (!selfAuthErr) {
        authSuccess = true;
      }
    }
  } catch {
    // ignore
  }

  // 3. Appel de la fonction RPC admin_update_user_password (pour auth.users si activée)
  try {
    const { error: rpcErr } = await supabase.rpc('admin_update_user_password', {
      target_user_id: targetUserId,
      new_password: cleanPassword,
    });
    if (!rpcErr) {
      authSuccess = true;
    } else if (rpcErr.message && !lastErrorMsg) {
      lastErrorMsg = rpcErr.message;
    }
  } catch (err) {
    if (err instanceof Error && !lastErrorMsg) lastErrorMsg = err.message;
  }

  if (profileSuccess || authSuccess) {
    return { error: null };
  }

  return {
    error: {
      message:
        lastErrorMsg ||
        'Impossible de modifier le mot de passe. Vérifiez les droits administrateur ou la configuration SQL.',
    },
  };
}

export interface VipPurchaseRpcResult {
  success: boolean;
  userPlanId?: string;
  planName?: string;
  newBalance?: number;
  error?: string;
  code?: string;
}

/**
 * Achat atomique d'un plan VIP côté serveur (débit wallet_balance + création user_plans
 * + déblocage has_purchased + transaction + paiement unique des commissions N1/N2/N3).
 */
export async function purchaseVipPlanRpc(
  supabase: SupabaseClient,
  planId: string
): Promise<VipPurchaseRpcResult> {
  const { data, error } = await supabase.rpc('purchase_vip_plan', {
    p_plan_id: planId,
  });

  if (error) {
    return {
      success: false,
      error: error.message || "Erreur lors de l'activation du plan VIP.",
    };
  }

  const parsed = (data ?? {}) as {
    success?: boolean;
    user_plan_id?: string;
    plan_name?: string;
    new_balance?: number;
    error?: string;
    code?: string;
  };

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error || "Impossible d'activer ce plan VIP.",
      code: parsed.code,
    };
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(REFERRAL_UPDATE_EVENT));
    window.dispatchEvent(new CustomEvent(TRANSACTIONS_UPDATE_EVENT));
  }

  return {
    success: true,
    userPlanId: parsed.user_plan_id,
    planName: parsed.plan_name,
    newBalance: parsed.new_balance !== undefined ? Number(parsed.new_balance) : undefined,
  };
}

export interface AdminActivateVipOptions {
  durationDays?: number | null;
  reason?: string;
  adminId?: string | null;
  adminName?: string | null;
}

async function applyResilientTableUpdate(
  supabase: SupabaseClient,
  table: 'profiles' | 'user_plans',
  rowId: string,
  initialPayload: Record<string, unknown>
): Promise<void> {
  const payload = { ...initialPayload };
  for (let attempt = 0; attempt < 10; attempt++) {
    if (Object.keys(payload).length === 0) return;
    const { error } = await supabase.from(table).update(payload).eq('id', rowId);
    if (!error) return;
    const missingCol = extractMissingColumn(error.message);
    if (missingCol && missingCol in payload) {
      delete payload[missingCol];
      continue;
    }
    return;
  }
}

/**
 * Activation VIP atomique par un administrateur vérifié côté serveur
 * (création user_plans + déblocage has_purchased + traçabilité admin/durée/raison + commissions).
 */
export async function adminActivateVipPlanRpc(
  supabase: SupabaseClient,
  targetUserId: string,
  planId: string,
  options: AdminActivateVipOptions = {}
): Promise<VipPurchaseRpcResult> {
  const cleanReason = (options.reason || '').trim();
  if (!cleanReason) {
    return {
      success: false,
      error: "La raison de l'activation VIP est obligatoire.",
    };
  }

  const durationDays =
    typeof options.durationDays === 'number' && Number.isFinite(options.durationDays)
      ? options.durationDays
      : null;

  const cleanAdminName = (options.adminName || '').trim() || 'Administrateur';
  const nowIso = new Date().toISOString();
  const effectiveDays =
    durationDays === null ? null : durationDays <= 0 || durationDays >= 36500 ? 36500 : durationDays;
  const durationLabel =
    effectiveDays === null
      ? null
      : effectiveDays >= 36500
      ? 'À vie'
      : `${effectiveDays} jours`;

  let { data, error } = await supabase.rpc('admin_activate_vip_plan', {
    p_target_user_id: targetUserId,
    p_plan_id: planId,
    p_duration_days: durationDays,
    p_reason: cleanReason,
    p_admin_name: cleanAdminName,
  });

  let usedLegacySignature = false;
  if (
    error &&
    (error.message?.toLowerCase().includes('could not find the function') ||
      (error as { code?: string }).code === 'PGRST202')
  ) {
    usedLegacySignature = true;
    const legacyRes = await supabase.rpc('admin_activate_vip_plan', {
      p_target_user_id: targetUserId,
      p_plan_id: planId,
    });
    data = legacyRes.data;
    error = legacyRes.error;
  }

  if (error) {
    return {
      success: false,
      error: error.message || "Erreur lors de l'activation VIP.",
    };
  }

  const parsed = (data ?? {}) as {
    success?: boolean;
    user_plan_id?: string;
    plan_name?: string;
    vip_active_par_admin?: boolean;
    error?: string;
  };

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error || "Impossible d'activer ce plan VIP.",
    };
  }

  // Enrichissement résilient si le schéma utilise une ancienne signature (2-arg ou avant migration 20261203)
  if (usedLegacySignature || parsed.vip_active_par_admin !== true) {
    const trackingPayload: Record<string, unknown> = {
      vip_active_par_admin: true,
      vip_active_le: nowIso,
      vip_active_par_nom: cleanAdminName,
      vip_activated_by: 'admin',
      vip_activated_by_admin_id: options.adminId || null,
      vip_activated_by_admin_name: cleanAdminName,
      vip_activation_reason: cleanReason,
      vip_activated_at: nowIso,
    };
    if (durationLabel) {
      trackingPayload.vip_duration_label = durationLabel;
    }

    await applyResilientTableUpdate(supabase, 'profiles', targetUserId, trackingPayload);

    if (parsed.user_plan_id) {
      const planPayload: Record<string, unknown> = { ...trackingPayload };
      if (effectiveDays !== null) {
        planPayload.duration_days = effectiveDays;
        planPayload.validity_days = effectiveDays;
        planPayload.days_remaining = effectiveDays;
      }
      await applyResilientTableUpdate(supabase, 'user_plans', parsed.user_plan_id, planPayload);
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(REFERRAL_UPDATE_EVENT));
    window.dispatchEvent(new CustomEvent(TRANSACTIONS_UPDATE_EVENT));
  }

  return {
    success: true,
    userPlanId: parsed.user_plan_id,
    planName: parsed.plan_name,
  };
}


