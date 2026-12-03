import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, Clock, Copy, Share2, Sprout, Users } from 'lucide-react';
import { ALL_PRODUCT_PLANS, formatFCFA, formatShortDate, isUserAdmin } from '../constants/config';
import {
  REFERRAL_UPDATE_EVENT,
  ReferralMemberView,
  buildOfficialInviteLink,
  getLocalReferralTree,
  maskReferralPhone,
  mergeReferralLists,
  normalizeInviteCode,
  resolveUserInviteCode,
  syncProfileToLocalReferrals,
} from '../lib/referrals';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { Profile } from '../types';

interface TeamTabProps {
  profile: Profile;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

interface NetworkRpcRow {
  id: string;
  phone: string;
  has_purchased: boolean;
  referral_code: string | null;
  invitation_code: string | null;
  created_at: string;
  vip_amount: number | string | null;
  level: number;
}

const LEVEL_RATES: Record<1 | 2 | 3, number> = {
  1: 0.3,
  2: 0.02,
  3: 0.01,
};

async function copyTextSafely(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback textarea ci-dessous
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function resolveCatalogVipPrice(planRef?: string | null): number {
  const raw = (planRef || '').trim().toLowerCase();
  if (!raw || raw === 'aucun' || raw === 'none') return 0;

  const matched = ALL_PRODUCT_PLANS.find(
    (p) => p.id.toLowerCase() === raw || p.name.toLowerCase() === raw
  );
  if (matched) return matched.price;

  if (raw.includes('starter') || raw === 'vip 1' || raw === 'vip1') return 3000;
  if (raw.includes('pro') || raw === 'vip 2' || raw === 'vip2') return 6000;
  if (raw.includes('elite') || raw === 'vip 3' || raw === 'vip3') return 10000;
  if (raw.includes('plan 4') || raw === 'vip 4' || raw === 'vip4') return 15000;
  if (raw.includes('plan 5') || raw === 'vip 5' || raw === 'vip5') return 30000;
  return 0;
}

function computeMemberCommission(member: ReferralMemberView, level: 1 | 2 | 3): number {
  if (!member.has_purchased || !member.vip_amount || member.vip_amount <= 0) return 0;
  return Math.round(Number(member.vip_amount) * LEVEL_RATES[level]);
}

export const TeamTab: React.FC<TeamTabProps> = ({ profile, onNotify }) => {
  const [selectedLevel, setSelectedLevel] = useState<1 | 2 | 3>(1);
  const [level1Members, setLevel1Members] = useState<ReferralMemberView[]>([]);
  const [level2Members, setLevel2Members] = useState<ReferralMemberView[]>([]);
  const [level3Members, setLevel3Members] = useState<ReferralMemberView[]>([]);
  const [commissionEarnings, setCommissionEarnings] = useState<{ 1: number; 2: number; 3: number }>({
    1: 0,
    2: 0,
    3: 0,
  });
  const [creditedByBuyerId, setCreditedByBuyerId] = useState<Record<string, number>>({});
  const [loadingNetwork, setLoadingNetwork] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const fetchingNetworkRef = useRef(false);
  const hasLoadedNetworkRef = useRef(false);

  useEffect(() => {
    hasLoadedNetworkRef.current = false;
  }, [profile.id]);

  const inviteCode = resolveUserInviteCode(profile);
  const inviteLink = buildOfficialInviteLink(inviteCode);

  const fetchReferrals = useCallback(async () => {
    if (fetchingNetworkRef.current) return;
    fetchingNetworkRef.current = true;
    if (!hasLoadedNetworkRef.current) {
      setLoadingNetwork(true);
    }
    try {
      // Sync silencieuse (emitEvent = false) pour éviter toute boucle d'événements
      syncProfileToLocalReferrals(profile, [], false);
      const localTree = getLocalReferralTree(profile);

      let remoteL1: ReferralMemberView[] = [];
      let remoteL2: ReferralMemberView[] = [];
      let remoteL3: ReferralMemberView[] = [];

      const userCode = normalizeInviteCode(
        (profile as { invite_code?: string | null }).invite_code ||
          profile.referral_code ||
          inviteCode ||
          'PIA1591'
      );
      const userId = profile.id;
      const ownDigits = (profile.phone || '').replace(/\D/g, '');
      const fallbackPiaCode = ownDigits.length >= 4 ? `PIA${ownDigits.slice(-4)}` : 'PIA1591';
      const rootCodes = Array.from(
        new Set(
          [userCode, inviteCode, profile.referral_code, fallbackPiaCode, userId]
            .map((c) => normalizeInviteCode(c))
            .filter(Boolean)
        )
      );

      if (isSupabaseConfigured) {
        // 1. Appel RPC get_my_referral_network (si présent dans le schéma SQL)
        try {
          const { data: rpcData, error: rpcErr } = await supabase.rpc('get_my_referral_network', {
            root_code: userCode,
          });

          if (!rpcErr && Array.isArray(rpcData)) {
            const rows = rpcData as NetworkRpcRow[];
            const mapRow = (row: NetworkRpcRow): ReferralMemberView => ({
              id: row.id,
              phone: row.phone,
              has_purchased: Boolean(row.has_purchased),
              referral_code: row.referral_code,
              created_at: row.created_at,
              vip_amount: Number(row.vip_amount || 0),
            });
            remoteL1 = rows.filter((r) => r.level === 1).map(mapRow);
            remoteL2 = rows.filter((r) => r.level === 2).map(mapRow);
            remoteL3 = rows.filter((r) => r.level === 3).map(mapRow);
          }
        } catch {
          // ignore
        }

        type RawProfileRow = {
          id: string;
          phone: string;
          has_purchased?: boolean;
          has_active_vip?: boolean;
          vip_name?: string | null;
          current_vip?: string | null;
          referral_code?: string | null;
          invite_code?: string | null;
          invitation_code?: string | null;
          referred_by?: string | null;
          sponsor_code?: string | null;
          sponsor_id?: string | null;
          sponsor_l2_id?: string | null;
          sponsor_l3_id?: string | null;
          created_at: string;
        };

        const toView = (m: RawProfileRow): ReferralMemberView => {
          const digits = (m.phone || '').replace(/\D/g, '');
          const derivedCode =
            normalizeInviteCode(m.referral_code || m.invite_code) ||
            (digits.length >= 4 ? `PIA${digits.slice(-4)}` : null);
          const active = Boolean(m.has_purchased || m.has_active_vip);
          const inferredPrice = active
            ? resolveCatalogVipPrice(m.current_vip || m.vip_name)
            : 0;
          return {
            id: m.id,
            phone: m.phone,
            has_purchased: active,
            referral_code: derivedCode,
            created_at: m.created_at,
            vip_amount: inferredPrice,
          };
        };

        const getSponsorCode = (m: RawProfileRow): string =>
          normalizeInviteCode(m.referred_by || m.invitation_code || m.sponsor_code);

        const getMemberCodes = (m: RawProfileRow): string[] => {
          const digits = (m.phone || '').replace(/\D/g, '');
          const pia = digits.length >= 4 ? `PIA${digits.slice(-4)}` : '';
          return Array.from(
            new Set(
              [m.referral_code, m.invite_code, pia, m.id]
                .map((c) => normalizeInviteCode(c))
                .filter(Boolean)
            )
          );
        };

        if (isUserAdmin(profile)) {
          const { data: allProfiles } = await supabase
            .from('profiles')
            .select('*')
            .order('created_at', { ascending: false });

          if (Array.isArray(allProfiles)) {
            const allRows = allProfiles as RawProfileRow[];
            const seen = new Set<string>([profile.id]);

            const l1Rows = allRows.filter((m) => {
              if (seen.has(m.id)) return false;
              const sponsor = getSponsorCode(m);
              const isDirectSponsorId = Boolean(m.sponsor_id && m.sponsor_id === userId);
              const isDirectCode = Boolean(
                sponsor && (rootCodes.includes(sponsor) || sponsor === userId.toUpperCase())
              );
              return isDirectSponsorId || isDirectCode;
            });
            l1Rows.forEach((m) => seen.add(m.id));
            const l1Ids = new Set(l1Rows.map((m) => m.id));
            const l1Codes = new Set(l1Rows.flatMap(getMemberCodes));

            const l2Rows = allRows.filter((m) => {
              if (seen.has(m.id)) return false;
              const isL2Direct = Boolean(m.sponsor_l2_id && m.sponsor_l2_id === userId);
              const isL2FromL1 = Boolean(m.sponsor_id && l1Ids.has(m.sponsor_id));
              const isL2Code = Boolean(l1Codes.has(getSponsorCode(m)));
              return isL2Direct || isL2FromL1 || isL2Code;
            });
            l2Rows.forEach((m) => seen.add(m.id));
            const l2Ids = new Set(l2Rows.map((m) => m.id));
            const l2Codes = new Set(l2Rows.flatMap(getMemberCodes));

            const l3Rows = allRows.filter((m) => {
              if (seen.has(m.id)) return false;
              const isL3Direct = Boolean(m.sponsor_l3_id && m.sponsor_l3_id === userId);
              const isL3FromL2 = Boolean(m.sponsor_id && l2Ids.has(m.sponsor_id));
              const isL3Code = Boolean(l2Codes.has(getSponsorCode(m)));
              return isL3Direct || isL3FromL2 || isL3Code;
            });

            remoteL1 = mergeReferralLists(remoteL1, l1Rows.map(toView));
            remoteL2 = mergeReferralLists(remoteL2, l2Rows.map(toView));
            remoteL3 = mergeReferralLists(remoteL3, l3Rows.map(toView));
          }
        } else {
          // Requête directe robuste sur profiles pour non-administrateurs
          const queryByParentRefs = async (
            codes: string[],
            primaryCode: string,
            primaryId?: string
          ): Promise<RawProfileRow[]> => {
            const collected = new Map<string, RawProfileRow>();
            const variants = Array.from(
              new Set(
                codes
                  .flatMap((c) => [c, c.toUpperCase(), c.toLowerCase()])
                  .filter(Boolean)
              )
            );

            for (const col of ['referred_by', 'invitation_code', 'sponsor_code'] as const) {
              if (primaryId) {
                try {
                  const { data: orData, error: orErr } = await supabase
                    .from('profiles')
                    .select('*')
                    .or(`${col}.eq.${primaryCode},${col}.eq.${primaryId}`)
                    .neq('id', profile.id)
                    .order('created_at', { ascending: false });

                  if (!orErr && Array.isArray(orData)) {
                    for (const row of orData as RawProfileRow[]) {
                      collected.set(row.id, row);
                    }
                  }
                } catch {
                  // ignore
                }
              }

              if (variants.length > 0) {
                try {
                  const { data: inData, error: inErr } = await supabase
                    .from('profiles')
                    .select('*')
                    .in(col, variants)
                    .neq('id', profile.id)
                    .order('created_at', { ascending: false });

                  if (!inErr && Array.isArray(inData)) {
                    for (const row of inData as RawProfileRow[]) {
                      collected.set(row.id, row);
                    }
                  }
                } catch {
                  // ignore
                }
              }
            }

            return Array.from(collected.values());
          };

          // 1. Niveau 1 (sponsor_id == userId OU code parrain direct)
          const l1Map = new Map<string, RawProfileRow>();
          try {
            const { data: bySponsorId } = await supabase
              .from('profiles')
              .select('*')
              .eq('sponsor_id', userId);
            if (Array.isArray(bySponsorId)) {
              for (const r of bySponsorId as RawProfileRow[]) {
                if (r.id !== userId) l1Map.set(r.id, r);
              }
            }
          } catch {
            // ignore
          }

          const l1FromRefs = await queryByParentRefs(rootCodes, userCode, userId);
          for (const r of l1FromRefs) {
            if (r.id !== userId) l1Map.set(r.id, r);
          }

          const l1Rows = Array.from(l1Map.values());
          remoteL1 = mergeReferralLists(remoteL1, l1Rows.map(toView));

          const l1Ids = Array.from(l1Map.keys());
          const l1Codes = Array.from(new Set(l1Rows.flatMap(getMemberCodes)));

          // 2. Niveau 2 (sponsor_l2_id == userId OU sponsor_id dans Niveau 1)
          const l2Map = new Map<string, RawProfileRow>();
          try {
            const { data: bySponsorL2 } = await supabase
              .from('profiles')
              .select('*')
              .eq('sponsor_l2_id', userId);
            if (Array.isArray(bySponsorL2)) {
              for (const r of bySponsorL2 as RawProfileRow[]) {
                if (r.id !== userId && !l1Map.has(r.id)) l2Map.set(r.id, r);
              }
            }
          } catch {
            // ignore
          }

          if (l1Ids.length > 0) {
            try {
              const { data: byL1Sponsor } = await supabase
                .from('profiles')
                .select('*')
                .in('sponsor_id', l1Ids);
              if (Array.isArray(byL1Sponsor)) {
                for (const r of byL1Sponsor as RawProfileRow[]) {
                  if (r.id !== userId && !l1Map.has(r.id)) l2Map.set(r.id, r);
                }
              }
            } catch {
              // ignore
            }
          }

          if (l1Codes.length > 0) {
            const l2FromRefs = await queryByParentRefs(l1Codes, l1Codes[0]);
            for (const r of l2FromRefs) {
              if (r.id !== userId && !l1Map.has(r.id)) l2Map.set(r.id, r);
            }
          }

          const l2Rows = Array.from(l2Map.values());
          remoteL2 = mergeReferralLists(remoteL2, l2Rows.map(toView));

          const l2Ids = Array.from(l2Map.keys());
          const l2Codes = Array.from(new Set(l2Rows.flatMap(getMemberCodes)));

          // 3. Niveau 3 (sponsor_l3_id == userId OU sponsor_id dans Niveau 2)
          const l3Map = new Map<string, RawProfileRow>();
          try {
            const { data: bySponsorL3 } = await supabase
              .from('profiles')
              .select('*')
              .eq('sponsor_l3_id', userId);
            if (Array.isArray(bySponsorL3)) {
              for (const r of bySponsorL3 as RawProfileRow[]) {
                if (r.id !== userId && !l1Map.has(r.id) && !l2Map.has(r.id)) {
                  l3Map.set(r.id, r);
                }
              }
            }
          } catch {
            // ignore
          }

          if (l2Ids.length > 0) {
            try {
              const { data: byL2Sponsor } = await supabase
                .from('profiles')
                .select('*')
                .in('sponsor_id', l2Ids);
              if (Array.isArray(byL2Sponsor)) {
                for (const r of byL2Sponsor as RawProfileRow[]) {
                  if (r.id !== userId && !l1Map.has(r.id) && !l2Map.has(r.id)) {
                    l3Map.set(r.id, r);
                  }
                }
              }
            } catch {
              // ignore
            }
          }

          if (l2Codes.length > 0) {
            const l3FromRefs = await queryByParentRefs(l2Codes, l2Codes[0]);
            for (const r of l3FromRefs) {
              if (r.id !== userId && !l1Map.has(r.id) && !l2Map.has(r.id)) {
                l3Map.set(r.id, r);
              }
            }
          }

          const l3Rows = Array.from(l3Map.values());
          remoteL3 = mergeReferralLists(remoteL3, l3Rows.map(toView));
        }

        // Associer le montant exact des plans VIP (active & completed, amount ou price)
        const allFetchedIds = Array.from(
          new Set([...remoteL1, ...remoteL2, ...remoteL3].map((m) => m.id))
        );
        if (allFetchedIds.length > 0) {
          try {
            const { data: plans } = await supabase
              .from('user_plans')
              .select('*')
              .in('user_id', allFetchedIds)
              .in('status', ['active', 'completed']);

            if (Array.isArray(plans) && plans.length > 0) {
              const planSums = new Map<string, number>();
              for (const rawPlan of plans as Array<Record<string, unknown>>) {
                const uid = String(rawPlan.user_id || '');
                if (!uid) continue;
                const price = Number(
                  rawPlan.amount ??
                    rawPlan.price ??
                    resolveCatalogVipPrice(String(rawPlan.plan_id || rawPlan.plan_name || ''))
                );
                if (price > 0) {
                  planSums.set(uid, (planSums.get(uid) || 0) + price);
                }
              }

              const attachVipAmount = (list: ReferralMemberView[]) =>
                list.map((m) => {
                  const sum = planSums.get(m.id);
                  if (sum && sum > 0) {
                    return { ...m, vip_amount: Math.max(m.vip_amount, sum), has_purchased: true };
                  }
                  return m;
                });

              remoteL1 = attachVipAmount(remoteL1);
              remoteL2 = attachVipAmount(remoteL2);
              remoteL3 = attachVipAmount(remoteL3);
            }
          } catch {
            // ignore
          }
        }

        // Récupérer le cumul réel des commissions versées (referral_commission_payouts + transactions)
        const buyerCommissionMap: Record<string, number> = {};
        const payoutVipMap = new Map<string, number>();
        const payoutTotals = { 1: 0, 2: 0, 3: 0 };
        const seenPlanLevelKeys = new Set<string>();

        try {
          const { data: payouts } = await supabase
            .from('referral_commission_payouts')
            .select('user_plan_id, level, buyer_id, vip_amount, commission_amount')
            .eq('sponsor_id', profile.id);

          if (Array.isArray(payouts)) {
            for (const p of payouts as Array<{
              user_plan_id: string;
              level: number;
              buyer_id: string;
              vip_amount: number | string;
              commission_amount: number | string;
            }>) {
              const lvl = Number(p.level) as 1 | 2 | 3;
              const comm = Number(p.commission_amount || 0);
              const vipAmt = Number(p.vip_amount || 0);
              if (lvl === 1 || lvl === 2 || lvl === 3) {
                payoutTotals[lvl] += comm;
              }
              if (p.buyer_id) {
                buyerCommissionMap[p.buyer_id] = (buyerCommissionMap[p.buyer_id] || 0) + comm;
                if (vipAmt > 0) {
                  payoutVipMap.set(p.buyer_id, Math.max(payoutVipMap.get(p.buyer_id) || 0, vipAmt));
                }
              }
              if (p.user_plan_id) {
                seenPlanLevelKeys.add(`COMM-VIP-${p.user_plan_id}-L${lvl}`.toUpperCase());
              }
            }
          }
        } catch {
          // Table referral_commission_payouts peut ne pas encore être déployée
        }

        if (payoutVipMap.size > 0) {
          const enrichFromPayouts = (list: ReferralMemberView[]) =>
            list.map((m) => {
              const pv = payoutVipMap.get(m.id);
              if (pv && pv > 0) {
                return { ...m, vip_amount: Math.max(m.vip_amount, pv), has_purchased: true };
              }
              return m;
            });
          remoteL1 = enrichFromPayouts(remoteL1);
          remoteL2 = enrichFromPayouts(remoteL2);
          remoteL3 = enrichFromPayouts(remoteL3);
        }

        try {
          const { data: commTx } = await supabase
            .from('transactions')
            .select('*')
            .eq('user_id', profile.id);

          const txTotals = { 1: 0, 2: 0, 3: 0 };
          const allMembers = [...remoteL1, ...remoteL2, ...remoteL3];

          if (Array.isArray(commTx)) {
            for (const tx of commTx) {
              const txType = String(tx.type || '').toLowerCase();
              const refUpper = String(tx.receipt_ref || '').toUpperCase();
              const label = `${tx.title || ''} ${tx.description || ''} ${tx.receipt_ref || ''}`;
              const labelLower = label.toLowerCase();
              if (
                txType !== 'commission' &&
                !labelLower.includes('commission parrainage') &&
                !labelLower.includes('commission niveau')
              ) {
                continue;
              }
              const amt = Number(tx.amount || 0);
              let lvl: 1 | 2 | 3 = 1;
              if (
                labelLower.includes('niveau 2') ||
                labelLower.includes(' n2') ||
                labelLower.includes('comm_l2_') ||
                labelLower.includes('comm_sync_n2') ||
                refUpper.endsWith('-L2')
              ) {
                lvl = 2;
              } else if (
                labelLower.includes('niveau 3') ||
                labelLower.includes(' n3') ||
                labelLower.includes('comm_l3_') ||
                labelLower.includes('comm_sync_n3') ||
                refUpper.endsWith('-L3')
              ) {
                lvl = 3;
              }
              txTotals[lvl] += amt;

              // Si la ligne n'est pas déjà couverte par referral_commission_payouts, associer par mobile masqué / id
              if (!seenPlanLevelKeys.has(refUpper)) {
                const matchedMember = allMembers.find((m) => {
                  const masked = maskReferralPhone(m.phone);
                  return (
                    (m.id && label.includes(m.id)) ||
                    (masked && label.includes(masked))
                  );
                });
                if (matchedMember) {
                  buyerCommissionMap[matchedMember.id] =
                    (buyerCommissionMap[matchedMember.id] || 0) + amt;
                }
              }
            }
          }

          setCommissionEarnings({
            1: Math.max(payoutTotals[1], txTotals[1]),
            2: Math.max(payoutTotals[2], txTotals[2]),
            3: Math.max(payoutTotals[3], txTotals[3]),
          });
          setCreditedByBuyerId(buyerCommissionMap);
        } catch {
          setCommissionEarnings(payoutTotals);
          setCreditedByBuyerId(buyerCommissionMap);
        }
      }

      setLevel1Members(mergeReferralLists(remoteL1, localTree.level1));
      setLevel2Members(mergeReferralLists(remoteL2, localTree.level2));
      setLevel3Members(mergeReferralLists(remoteL3, localTree.level3));
      hasLoadedNetworkRef.current = true;
    } catch {
      const localTree = getLocalReferralTree(profile);
      setLevel1Members(localTree.level1);
      setLevel2Members(localTree.level2);
      setLevel3Members(localTree.level3);
    } finally {
      fetchingNetworkRef.current = false;
      setLoadingNetwork(false);
    }
  }, [inviteCode, profile]);

  useEffect(() => {
    fetchReferrals();
  }, [fetchReferrals]);

  useEffect(() => {
    const refreshLocal = () => {
      fetchReferrals();
    };

    window.addEventListener('storage', refreshLocal);
    window.addEventListener(REFERRAL_UPDATE_EVENT, refreshLocal);

    let channel: ReturnType<typeof supabase.channel> | null = null;
    if (isSupabaseConfigured) {
      channel = supabase
        .channel(`team_network_sync_${profile.id}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'profiles' },
          refreshLocal
        )
        .subscribe();
    }

    return () => {
      window.removeEventListener('storage', refreshLocal);
      window.removeEventListener(REFERRAL_UPDATE_EVENT, refreshLocal);
      if (channel) {
        supabase.removeChannel(channel);
      }
    };
  }, [fetchReferrals, profile.id]);

  const handleCopyCode = async () => {
    const copied = await copyTextSafely(inviteCode);
    if (copied) {
      setCopiedCode(true);
      onNotify('success', 'Copié !');
      setTimeout(() => setCopiedCode(false), 2500);
    } else {
      onNotify('info', `Code : ${inviteCode}`);
    }
  };

  const handleCopyLink = async () => {
    const copied = await copyTextSafely(inviteLink);
    if (copied) {
      setCopiedLink(true);
      onNotify('success', 'Lien copié !');
      setTimeout(() => setCopiedLink(false), 2500);
    } else {
      onNotify('info', inviteLink);
    }
  };

  const level1Count = level1Members.length;
  const level2Count = level2Members.length;
  const level3Count = level3Members.length;

  const calculatedL1 = level1Members.reduce(
    (sum, m) => sum + computeMemberCommission(m, 1),
    0
  );
  const calculatedL2 = level2Members.reduce(
    (sum, m) => sum + computeMemberCommission(m, 2),
    0
  );
  const calculatedL3 = level3Members.reduce(
    (sum, m) => sum + computeMemberCommission(m, 3),
    0
  );

  // Commissions réellement perçues et créditées dans le solde retirable (transactions vérifiées)
  const level1Earnings = commissionEarnings[1] || 0;
  const level2Earnings = commissionEarnings[2] || 0;
  const level3Earnings = commissionEarnings[3] || 0;

  const activeMembers =
    selectedLevel === 1
      ? level1Members
      : selectedLevel === 2
      ? level2Members
      : level3Members;

  const activeRatePercent = selectedLevel === 1 ? 30 : selectedLevel === 2 ? 2 : 1;

  return (
    <div className="bg-[#F6F5FA] min-h-screen">
      {/* 1. EN-TÊTE DE LA PAGE */}
      <header className="px-5 pt-6 pb-2">
        <div className="w-11 h-11 rounded-xl bg-[#6B21A8] flex items-center justify-center text-white shadow-sm mb-3">
          <Users className="w-5 h-5" />
        </div>
        <h1 className="text-2xl font-serif font-bold text-gray-900 leading-tight mb-1">
          Mon Réseau Pi
        </h1>
        <p className="text-xs text-gray-500 leading-relaxed max-w-sm">
          Parrainez vos proches et percevez des gains automatiques sur 3 niveaux.
        </p>
      </header>

      {/* 2. CARTE BLANCHE D'INVITATION */}
      <section className="bg-white rounded-2xl p-4 mx-4 mt-3 shadow-sm border border-gray-100">
        <div className="flex items-center justify-between mb-3 gap-2">
          <div>
            <span className="text-xs text-gray-500 block mb-0.5">
              Code d&apos;invitation unique
            </span>
            <span className="text-2xl font-black text-[#6B21A8] tracking-wider font-mono-num">
              {inviteCode}
            </span>
          </div>

          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#6B21A8] text-[#FACC15] text-xs font-semibold shadow-sm shrink-0">
            <span aria-hidden="true">🎁</span>
            3 Niveaux
          </span>
        </div>

        <div className="bg-[#F7F7FA] border border-gray-200/80 rounded-xl p-2.5 mb-3">
          <span className="text-[10px] text-gray-500 block mb-0.5">
            Lien d&apos;invitation officiel
          </span>
          <p className="text-xs text-gray-700 font-mono truncate select-all">{inviteLink}</p>
        </div>

        <button
          type="button"
          onClick={handleCopyCode}
          className={`w-full py-3 rounded-xl text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-sm transition mb-2 ${
            copiedCode
              ? 'bg-emerald-600 hover:bg-emerald-700'
              : 'bg-[#6B21A8] hover:bg-[#581C87]'
          }`}
        >
          {copiedCode ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
          {copiedCode ? 'Copié !' : 'Copier le code'}
        </button>

        <button
          type="button"
          onClick={handleCopyLink}
          className={`w-full py-3 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 shadow-sm transition ${
            copiedLink
              ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
              : 'bg-[#EAB308] hover:bg-[#CA8A04] text-white'
          }`}
        >
          {copiedLink ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
          {copiedLink ? 'Lien copié !' : "Copier le lien d'invitation"}
        </button>
      </section>

      {/* 3. GRILLE DES 3 NIVEAUX DE COMMISSIONS */}
      <section className="grid grid-cols-3 gap-2.5 mx-4 mt-4">
        <button
          type="button"
          onClick={() => setSelectedLevel(1)}
          className={`text-left bg-white rounded-2xl p-3 shadow-sm border transition ${
            selectedLevel === 1 ? 'border-[#6B21A8] ring-1 ring-[#6B21A8]/20' : 'border-gray-100'
          }`}
        >
          <div className="flex items-center">
            <span className="text-xs font-bold text-gray-800">Niveau 1</span>
            <span className="text-xs font-bold text-[#EAB308] ml-auto">30%</span>
          </div>
          <span className="text-xs font-bold text-gray-900 mt-2 block tabular-nums">
            {level1Count} {level1Count > 1 ? 'membres' : 'membre'}
          </span>
          <span className="text-xs text-gray-500 tabular-nums block">
            {formatFCFA(level1Earnings)}
            {calculatedL1 > level1Earnings && (
              <span className="text-amber-600 font-semibold block text-[10px]">
                +{formatFCFA(calculatedL1 - level1Earnings)} en attente
              </span>
            )}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setSelectedLevel(2)}
          className={`text-left bg-white rounded-2xl p-3 shadow-sm border transition ${
            selectedLevel === 2 ? 'border-[#6B21A8] ring-1 ring-[#6B21A8]/20' : 'border-gray-100'
          }`}
        >
          <div className="flex items-center">
            <span className="text-xs font-bold text-gray-800">Niveau 2</span>
            <span className="text-xs font-bold text-[#EAB308] ml-auto">2%</span>
          </div>
          <span className="text-xs font-bold text-gray-900 mt-2 block tabular-nums">
            {level2Count} {level2Count > 1 ? 'membres' : 'membre'}
          </span>
          <span className="text-xs text-gray-500 tabular-nums block">
            {formatFCFA(level2Earnings)}
            {calculatedL2 > level2Earnings && (
              <span className="text-amber-600 font-semibold block text-[10px]">
                +{formatFCFA(calculatedL2 - level2Earnings)} en attente
              </span>
            )}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setSelectedLevel(3)}
          className={`text-left bg-white rounded-2xl p-3 shadow-sm border transition ${
            selectedLevel === 3 ? 'border-[#EAB308] ring-1 ring-[#EAB308]/30' : 'border-gray-100'
          }`}
        >
          <div className="flex items-center">
            <span className="text-xs font-bold text-gray-800">Niveau 3</span>
            <span className="text-xs font-bold text-[#EAB308] ml-auto">1%</span>
          </div>
          <span className="text-xs font-bold text-gray-900 mt-2 block tabular-nums">
            {level3Count} {level3Count > 1 ? 'membres' : 'membre'}
          </span>
          <span className="text-xs text-gray-500 tabular-nums block">
            {formatFCFA(level3Earnings)}
            {calculatedL3 > level3Earnings && (
              <span className="text-amber-600 font-semibold block text-[10px]">
                +{formatFCFA(calculatedL3 - level3Earnings)} en attente
              </span>
            )}
          </span>
        </button>
      </section>

      {/* 4. SECTION HISTORIQUE DES FILLEULS */}
      <section className="mx-4 mt-5 pb-24">
        <h2 className="text-base font-bold text-gray-900 mb-3">Historique des filleuls</h2>

        <div className="bg-white p-1 rounded-xl shadow-sm border border-gray-100 grid grid-cols-3 gap-1 mb-3">
          {([1, 2, 3] as const).map((lvl) => {
            const isActive = selectedLevel === lvl;
            const count =
              lvl === 1 ? level1Count : lvl === 2 ? level2Count : level3Count;
            return (
              <button
                key={lvl}
                type="button"
                onClick={() => setSelectedLevel(lvl)}
                className={`min-h-[38px] rounded-lg text-xs transition-all ${
                  isActive
                    ? 'bg-[#6B21A8] text-white font-semibold shadow-sm'
                    : 'text-gray-600 font-medium hover:text-gray-900'
                }`}
              >
                Niveau {lvl} ({count})
              </button>
            );
          })}
        </div>

        {loadingNetwork && activeMembers.length === 0 ? (
          <div className="bg-white rounded-2xl p-8 text-center shadow-sm border border-gray-100 text-xs text-gray-500">
            Chargement de votre réseau...
          </div>
        ) : activeMembers.length === 0 ? (
          <div className="bg-white rounded-2xl p-8 text-center shadow-sm border border-gray-100">
            <div className="w-16 h-16 rounded-full bg-purple-50 mx-auto flex items-center justify-center relative mb-3.5">
              <Sprout className="w-7 h-7 text-[#6B21A8]" />
              <span className="w-6 h-6 rounded-full bg-[#EAB308] text-white flex items-center justify-center absolute -bottom-1 -right-1 shadow-sm">
                <Share2 className="w-3 h-3" />
              </span>
            </div>
            <h3 className="text-sm font-bold text-gray-900 mb-1.5">
              Aucun filleul au Niveau {selectedLevel}
            </h3>
            <p className="text-xs text-gray-500 max-w-xs mx-auto leading-relaxed">
              Aucun pionnier dans ce niveau pour le moment. Partagez votre lien pour commencer à
              bâtir votre équipe.
            </p>
          </div>
        ) : (
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 divide-y divide-gray-100">
            {activeMembers.map((member) => {
              const creditedComm = creditedByBuyerId[member.id] || 0;
              const expectedComm = computeMemberCommission(member, selectedLevel);
              const commission = creditedComm > 0 ? creditedComm : expectedComm;
              return (
                <div
                  key={`${member.id}_${member.phone}`}
                  className="p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-bold font-mono-num text-gray-900">
                      {maskReferralPhone(member.phone)}
                    </p>
                    <p className="text-[11px] text-gray-500 mt-0.5">
                      Inscrit le {formatShortDate(member.created_at)}
                    </p>
                  </div>

                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold ${
                        member.has_purchased
                          ? 'bg-emerald-50 text-[#15803D] border border-emerald-200'
                          : 'bg-amber-50 text-[#CA8A04] border border-amber-200'
                      }`}
                    >
                      {member.has_purchased ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Actif {member.vip_amount > 0 ? `(${formatFCFA(member.vip_amount)})` : ''}
                        </>
                      ) : (
                        <>
                          <Clock className="w-3.5 h-3.5" />
                          Inscrit (sans VIP)
                        </>
                      )}
                    </span>

                    <span
                      className={`text-[11px] font-bold tabular-nums ${
                        commission > 0 ? 'text-[#6B21A8]' : 'text-gray-400'
                      }`}
                    >
                      {commission > 0
                        ? `${formatFCFA(commission)} (${activeRatePercent}% à l'achat VIP)`
                        : `0 FCFA (${activeRatePercent}% à l'achat VIP)`}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
