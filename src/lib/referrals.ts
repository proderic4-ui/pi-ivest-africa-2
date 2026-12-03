import { BASE_URL, COUNTRIES } from '../constants/config';
import { Profile, UserPlan } from '../types';

export const OFFICIAL_REGISTER_BASE_URL = `${BASE_URL}/register?ref=`;
const REFERRAL_STORAGE_KEY = 'pi_invest_referral_network_v1';
const PENDING_REF_STORAGE_KEY = 'pending_ref';
export const REFERRAL_UPDATE_EVENT = 'pi-referrals-updated';

export interface LocalReferralNode {
  id: string;
  phone: string;
  country: string;
  inviteCode: string;
  referredByCode: string | null;
  sponsorId?: string | null;
  sponsorL2Id?: string | null;
  sponsorL3Id?: string | null;
  createdAt: string;
  hasPurchased: boolean;
  vipAmount: number;
  vipName?: string | null;
}

export interface ReferralMemberView {
  id: string;
  phone: string;
  has_purchased: boolean;
  referral_code: string | null;
  created_at: string;
  vip_amount: number;
}

export interface ReferralTreeResult {
  level1: ReferralMemberView[];
  level2: ReferralMemberView[];
  level3: ReferralMemberView[];
}

export function normalizeInviteCode(code?: string | null): string {
  return (code ?? '').trim().toUpperCase();
}

export function resolveUserInviteCode(
  profile?: Partial<Pick<Profile, 'id' | 'phone' | 'referral_code'> & { invite_code?: string | null }> | null
): string {
  if (profile?.invite_code && profile.invite_code.trim()) {
    return profile.invite_code.trim().toUpperCase();
  }
  if (profile?.referral_code && profile.referral_code.trim()) {
    return profile.referral_code.trim().toUpperCase();
  }
  const digits = (profile?.phone ?? '').replace(/\D/g, '');
  if (digits.length >= 4) {
    return `PIA${digits.slice(-4)}`;
  }
  return 'PIA1591';
}

export function buildOfficialInviteLink(inviteCode?: string | null): string {
  const clean = normalizeInviteCode(inviteCode) || 'PIA1591';
  return `${OFFICIAL_REGISTER_BASE_URL}${encodeURIComponent(clean)}`;
}

export function maskReferralPhone(rawPhone: string): string {
  const digits = (rawPhone || '').replace(/\D/g, '');
  if (digits.length < 6) {
    return digits ? `+${digits}` : '+228 ** **** **';
  }
  const matchedCountry = COUNTRIES.find((c) => digits.startsWith(c.dialDigits));
  const dialCode = matchedCountry ? matchedCountry.dialDigits : digits.slice(0, 3);
  const localDigits = digits.slice(dialCode.length);

  if (localDigits.length >= 4) {
    const firstTwo = localDigits.slice(0, 2);
    const lastTwo = localDigits.slice(-2);
    return `+${dialCode} ${firstTwo} **** ${lastTwo}`;
  }

  return `+${dialCode} ${localDigits.slice(0, 1)} **** ${localDigits.slice(-1)}`;
}

export function getReferralCodeFromUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    const refCode = params.get('ref') || params.get('code');
    if (refCode && refCode.trim()) {
      const normalized = normalizeInviteCode(refCode);
      try {
        window.localStorage.setItem(PENDING_REF_STORAGE_KEY, normalized);
      } catch {
        // ignore storage errors
      }
      return normalized;
    }
    try {
      return normalizeInviteCode(window.localStorage.getItem(PENDING_REF_STORAGE_KEY));
    } catch {
      return '';
    }
  } catch {
    return '';
  }
}

export function clearPendingReferralCode(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(PENDING_REF_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function readRegistry(): LocalReferralNode[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(REFERRAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LocalReferralNode[]) : [];
  } catch {
    return [];
  }
}

function writeRegistry(nodes: LocalReferralNode[], emitEvent = true): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(REFERRAL_STORAGE_KEY, JSON.stringify(nodes));
    if (emitEvent) {
      window.dispatchEvent(new CustomEvent(REFERRAL_UPDATE_EVENT));
    }
  } catch {
    // ignore storage quota errors
  }
}

function findMatchingIndex(nodes: LocalReferralNode[], id?: string, phone?: string): number {
  const cleanDigits = (phone ?? '').replace(/\D/g, '');
  return nodes.findIndex((n) => {
    if (id && n.id === id) return true;
    if (cleanDigits && n.phone.replace(/\D/g, '') === cleanDigits) return true;
    return false;
  });
}

export function registerLocalReferral(input: {
  id: string;
  phone: string;
  country: string;
  inviteCode?: string | null;
  referredByCode?: string | null;
  sponsorId?: string | null;
  sponsorL2Id?: string | null;
  sponsorL3Id?: string | null;
  createdAt?: string;
}): LocalReferralNode {
  const nodes = readRegistry();
  const cleanPhone = input.phone.replace(/\D/g, '');
  const fallbackCode = cleanPhone.length >= 4 ? `PIA${cleanPhone.slice(-4)}` : 'PIA1591';
  const ownInviteCode = normalizeInviteCode(input.inviteCode) || fallbackCode;
  const parentCode = normalizeInviteCode(input.referredByCode) || null;
  const nowIso = input.createdAt || new Date().toISOString();

  const existingIdx = findMatchingIndex(nodes, input.id, cleanPhone);
  const nextNode: LocalReferralNode = {
    id: input.id,
    phone: cleanPhone || input.phone,
    country: input.country || 'Togo',
    inviteCode: ownInviteCode,
    referredByCode:
      parentCode && parentCode !== ownInviteCode
        ? parentCode
        : existingIdx >= 0
        ? nodes[existingIdx].referredByCode
        : null,
    sponsorId: input.sponsorId ?? (existingIdx >= 0 ? nodes[existingIdx].sponsorId : null),
    sponsorL2Id: input.sponsorL2Id ?? (existingIdx >= 0 ? nodes[existingIdx].sponsorL2Id : null),
    sponsorL3Id: input.sponsorL3Id ?? (existingIdx >= 0 ? nodes[existingIdx].sponsorL3Id : null),
    createdAt: existingIdx >= 0 ? nodes[existingIdx].createdAt || nowIso : nowIso,
    hasPurchased: existingIdx >= 0 ? nodes[existingIdx].hasPurchased : false,
    vipAmount: existingIdx >= 0 ? nodes[existingIdx].vipAmount : 0,
    vipName: existingIdx >= 0 ? nodes[existingIdx].vipName ?? null : null,
  };

  if (existingIdx >= 0) {
    nodes[existingIdx] = nextNode;
  } else {
    nodes.unshift(nextNode);
  }

  writeRegistry(nodes);
  return nextNode;
}

export function syncProfileToLocalReferrals(
  profile: Profile,
  plans: UserPlan[] = [],
  emitEvent = false
): LocalReferralNode {
  const nodes = readRegistry();
  const cleanPhone = (profile.phone || '').replace(/\D/g, '');
  const resolvedCode = resolveUserInviteCode(profile);
  const activePlanTotal = plans
    .filter((p) => p.status === 'active')
    .reduce((sum, p) => {
      const planRec = p as unknown as { price?: number; amount?: number };
      return sum + Number(planRec.price ?? planRec.amount ?? 0);
    }, 0);

  const existingIdx = findMatchingIndex(nodes, profile.id, cleanPhone);
  const existing = existingIdx >= 0 ? nodes[existingIdx] : null;

  const referredBy =
    normalizeInviteCode(profile.invitation_code || profile.referred_by || profile.sponsor_code) ||
    existing?.referredByCode ||
    null;

  const hasPurchased = Boolean(
    profile.has_purchased ||
      profile.has_active_vip ||
      activePlanTotal > 0 ||
      existing?.hasPurchased
  );
  const vipAmount = Math.max(activePlanTotal, existing?.vipAmount ?? 0);

  const nextNode: LocalReferralNode = {
    id: profile.id,
    phone: cleanPhone || profile.phone,
    country: profile.country || existing?.country || 'Togo',
    inviteCode: resolvedCode,
    referredByCode: referredBy && referredBy !== resolvedCode ? referredBy : null,
    sponsorId: profile.sponsor_id || existing?.sponsorId || null,
    sponsorL2Id: profile.sponsor_l2_id || existing?.sponsorL2Id || null,
    sponsorL3Id: profile.sponsor_l3_id || existing?.sponsorL3Id || null,
    createdAt: profile.created_at || existing?.createdAt || new Date().toISOString(),
    hasPurchased,
    vipAmount,
    vipName: profile.current_vip ?? profile.vip_name ?? existing?.vipName ?? null,
  };

  // Si l'utilisateur utilisait auparavant son code fallback PIAxxxx avant la synchro Supabase,
  // migrer les éventuels filleuls ayant saisi cet ancien code vers le code final.
  const fallbackPiaCode = cleanPhone.length >= 4 ? `PIA${cleanPhone.slice(-4)}` : null;
  if (existing && existing.inviteCode && existing.inviteCode !== resolvedCode) {
    for (const node of nodes) {
      if (normalizeInviteCode(node.referredByCode) === normalizeInviteCode(existing.inviteCode)) {
        node.referredByCode = resolvedCode;
      }
    }
  }
  if (fallbackPiaCode && fallbackPiaCode !== resolvedCode) {
    for (const node of nodes) {
      if (normalizeInviteCode(node.referredByCode) === fallbackPiaCode) {
        node.referredByCode = resolvedCode;
      }
    }
  }

  if (existingIdx >= 0) {
    nodes[existingIdx] = nextNode;
  } else {
    nodes.unshift(nextNode);
  }

  writeRegistry(nodes, emitEvent);
  return nextNode;
}

export function markLocalReferralActive(
  userId: string,
  vipAmount: number,
  vipName?: string | null
): void {
  const nodes = readRegistry();
  const idx = nodes.findIndex((n) => n.id === userId);
  if (idx < 0) return;

  nodes[idx] = {
    ...nodes[idx],
    hasPurchased: true,
    vipAmount: Math.max(Number(vipAmount || 0), Number(nodes[idx].vipAmount || 0)),
    vipName: vipName ?? nodes[idx].vipName ?? null,
  };
  writeRegistry(nodes);
}

export function markLocalReferralInactive(userId: string): void {
  const nodes = readRegistry();
  const idx = nodes.findIndex((n) => n.id === userId);
  if (idx < 0) return;

  nodes[idx] = {
    ...nodes[idx],
    hasPurchased: false,
    vipAmount: 0,
    vipName: 'Aucun',
  };
  writeRegistry(nodes);
}

export function removeLocalReferralUser(userId: string): void {
  const nodes = readRegistry();
  const next = nodes.filter((n) => n.id !== userId);
  if (next.length !== nodes.length) {
    writeRegistry(next);
  }
}

function toMemberView(node: LocalReferralNode): ReferralMemberView {
  return {
    id: node.id,
    phone: node.phone,
    has_purchased: Boolean(node.hasPurchased),
    referral_code: node.inviteCode,
    created_at: node.createdAt,
    vip_amount: Number(node.vipAmount || 0),
  };
}

export function getLocalReferralTree(
  rootProfile: Pick<Profile, 'id' | 'phone' | 'referral_code'> & { invite_code?: string | null }
): ReferralTreeResult {
  const nodes = readRegistry();
  const rootCode = resolveUserInviteCode(rootProfile);
  const digits = (rootProfile.phone || '').replace(/\D/g, '');
  const fallbackPia = digits.length >= 4 ? `PIA${digits.slice(-4)}` : null;

  const rootCodes = new Set<string>([rootCode, normalizeInviteCode(rootProfile.id)]);
  if (fallbackPia) rootCodes.add(fallbackPia);

  const visitedIds = new Set<string>([rootProfile.id]);

  const level1Nodes = nodes.filter((n) => {
    if (visitedIds.has(n.id)) return false;
    const refBy = normalizeInviteCode(n.referredByCode);
    const isDirectRef = Boolean(refBy && rootCodes.has(refBy));
    const isDirectSponsor = Boolean(
      n.sponsorId && (n.sponsorId === rootProfile.id || rootCodes.has(normalizeInviteCode(n.sponsorId)))
    );
    return isDirectRef || isDirectSponsor;
  });
  level1Nodes.forEach((n) => visitedIds.add(n.id));

  const l1Codes = new Set(
    level1Nodes
      .flatMap((n) => [normalizeInviteCode(n.inviteCode), normalizeInviteCode(n.id)])
      .filter(Boolean)
  );

  const level2Nodes = nodes.filter((n) => {
    if (visitedIds.has(n.id)) return false;
    const refBy = normalizeInviteCode(n.referredByCode);
    const isRefMatch = Boolean(refBy && l1Codes.has(refBy));
    const isSponsorL2Match = Boolean(n.sponsorL2Id && n.sponsorL2Id === rootProfile.id);
    const isSponsorChild = Boolean(n.sponsorId && level1Nodes.some((l1) => l1.id === n.sponsorId));
    return isRefMatch || isSponsorL2Match || isSponsorChild;
  });
  level2Nodes.forEach((n) => visitedIds.add(n.id));

  const l2Codes = new Set(
    level2Nodes
      .flatMap((n) => [normalizeInviteCode(n.inviteCode), normalizeInviteCode(n.id)])
      .filter(Boolean)
  );

  const level3Nodes = nodes.filter((n) => {
    if (visitedIds.has(n.id)) return false;
    const refBy = normalizeInviteCode(n.referredByCode);
    const isRefMatch = Boolean(refBy && l2Codes.has(refBy));
    const isSponsorL3Match = Boolean(n.sponsorL3Id && n.sponsorL3Id === rootProfile.id);
    const isSponsorChild = Boolean(n.sponsorId && level2Nodes.some((l2) => l2.id === n.sponsorId));
    return isRefMatch || isSponsorL3Match || isSponsorChild;
  });

  const byNewest = (a: LocalReferralNode, b: LocalReferralNode) =>
    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();

  return {
    level1: level1Nodes.sort(byNewest).map(toMemberView),
    level2: level2Nodes.sort(byNewest).map(toMemberView),
    level3: level3Nodes.sort(byNewest).map(toMemberView),
  };
}

export function mergeReferralLists(
  remote: ReferralMemberView[],
  local: ReferralMemberView[]
): ReferralMemberView[] {
  const map = new Map<string, ReferralMemberView>();

  const normalizeKey = (m: ReferralMemberView) => {
    const digits = (m.phone || '').replace(/\D/g, '');
    return digits || m.id;
  };

  for (const item of local) {
    map.set(normalizeKey(item), item);
  }

  for (const item of remote) {
    const key = normalizeKey(item);
    const prev = map.get(key);
    if (!prev) {
      map.set(key, item);
    } else {
      map.set(key, {
        ...prev,
        ...item,
        has_purchased: Boolean(item.has_purchased || prev.has_purchased),
        vip_amount: Math.max(Number(item.vip_amount || 0), Number(prev.vip_amount || 0)),
        referral_code: item.referral_code || prev.referral_code,
        created_at: item.created_at || prev.created_at,
      });
    }
  }

  return Array.from(map.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}
