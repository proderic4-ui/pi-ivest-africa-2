import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  CheckCircle2,
  Crown,
  MinusCircle,
  PlusCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  VIP_PLANS,
  WITHDRAWAL_FEE_RATE,
  formatDisplayPhone,
  formatFCFA,
  formatShortDate,
  formatXOF,
  isUserAdmin,
  resolveWithdrawalDisplayData,
} from '../constants/config';
import { supabase } from '../lib/supabase';
import { adminActivateVipPlanRpc } from '../lib/supabaseHelpers';
import { Profile, Transaction, VipPlan } from '../types';

function formatRelativeTimeFR(isoDate: string): string {
  try {
    const diffMs = Date.now() - new Date(isoDate).getTime();
    if (!Number.isFinite(diffMs) || diffMs < 60000) return "à l'instant";
    const mins = Math.floor(diffMs / 60000);
    if (mins < 60) return `il y a ${mins} min`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `il y a ${hours} h`;
    const days = Math.floor(hours / 24);
    return `il y a ${days} j`;
  } catch {
    return "à l'instant";
  }
}

function playAdminBellSound(): void {
  try {
    if (typeof window !== 'undefined') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, now);
        osc.frequency.setValueAtTime(1174.66, now + 0.12);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.14, now + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.36);
        setTimeout(() => {
          ctx.close().catch(() => undefined);
        }, 500);
      }
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([180, 90, 180]);
      }
    }
  } catch {
    // Ignore audio context blocks prior to interaction
  }
}

interface AdminDashboardProps {
  currentProfile: Profile;
  onBackToApp: () => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
  onRefreshCurrentUser: () => Promise<void>;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  currentProfile,
  onBackToApp,
  onSuccess,
  onError,
  onRefreshCurrentUser,
}) => {
  const [adminTab, setAdminTab] = useState<'users' | 'withdrawals'>('users');
  const [users, setUsers] = useState<Profile[]>([]);
  const [withdrawals, setWithdrawals] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [balanceInputs, setBalanceInputs] = useState<Record<string, string>>({});
  const [selectedVipByUser, setSelectedVipByUser] = useState<Record<string, string>>({});
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const bellRef = useRef<HTMLDivElement | null>(null);
  const knownPendingIdsRef = useRef<Set<string>>(new Set());
  const initialLoadedRef = useRef(false);

  const hasAccess = isUserAdmin(currentProfile);

  const fetchAdminData = useCallback(
    async (silent = false) => {
      if (!hasAccess) return;
      if (!silent) setLoading(true);
      try {
        const [usersRes, withdrawalsRes] = await Promise.all([
          supabase
            .from('profiles')
            .select('*')
            .order('created_at', { ascending: false }),
          supabase
            .from('transactions')
            .select('*')
            .in('type', ['withdrawal', 'retrait'])
            .order('created_at', { ascending: false }),
        ]);

        if (usersRes.error) {
          if (!silent) onError(usersRes.error.message || 'Erreur lors du chargement des utilisateurs.');
        } else {
          setUsers((usersRes.data ?? []) as Profile[]);
        }

        if (withdrawalsRes.error) {
          if (!silent) onError(withdrawalsRes.error.message || 'Erreur lors du chargement des retraits.');
        } else {
          setWithdrawals((withdrawalsRes.data ?? []) as Transaction[]);
        }
      } catch (err) {
        if (!silent) {
          const msg = err instanceof Error ? err.message : 'Erreur de chargement admin.';
          onError(msg);
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [hasAccess, onError]
  );

  useEffect(() => {
    fetchAdminData();
  }, [fetchAdminData]);

  useEffect(() => {
    if (!hasAccess) return;
    const channel = supabase
      .channel('admin_dash_withdrawals_realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'transactions' },
        () => {
          fetchAdminData(true);
        }
      )
      .subscribe();

    const pollId = setInterval(() => {
      fetchAdminData(true);
    }, 12000);

    return () => {
      clearInterval(pollId);
      supabase.removeChannel(channel);
    };
  }, [hasAccess, fetchAdminData]);

  useEffect(() => {
    if (!notifOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (bellRef.current && !bellRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [notifOpen]);

  const usersById = useMemo(() => {
    const map: Record<string, Profile> = {};
    for (const u of users) {
      map[u.id] = u;
    }
    return map;
  }, [users]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().replace(/\s+/g, '');
    if (!q) return users;
    return users.filter(
      (u) =>
        u.phone.includes(q) ||
        u.country.toLowerCase().includes(q.toLowerCase())
    );
  }, [users, searchQuery]);

  const pendingWithdrawals = useMemo(
    () => withdrawals.filter((w) => w.status === 'pending'),
    [withdrawals]
  );

  const processedWithdrawals = useMemo(
    () => withdrawals.filter((w) => w.status !== 'pending'),
    [withdrawals]
  );

  useEffect(() => {
    if (!hasAccess) return;
    document.title =
      pendingWithdrawals.length > 0
        ? `(${pendingWithdrawals.length}) Nouveau retrait - Admin Pi Invest Africa`
        : 'Pi Invest Africa';
    return () => {
      document.title = 'Pi Invest Africa';
    };
  }, [hasAccess, pendingWithdrawals.length]);

  useEffect(() => {
    if (!hasAccess || loading) return;
    const nextIds = new Set(pendingWithdrawals.map((w) => w.id));
    if (!initialLoadedRef.current) {
      knownPendingIdsRef.current = nextIds;
      initialLoadedRef.current = true;
      return;
    }
    const arrived = pendingWithdrawals.filter((w) => !knownPendingIdsRef.current.has(w.id));
    knownPendingIdsRef.current = nextIds;
    if (arrived.length > 0) {
      playAdminBellSound();
      const first = arrived[0];
      const owner = usersById[first.user_id];
      const who =
        owner?.full_name ||
        owner?.name ||
        (owner?.phone ? formatDisplayPhone(owner.phone) : first.phone_number || 'Utilisateur');
      const wDisplay = resolveWithdrawalDisplayData(first, owner);
      onSuccess(
        `Nouveau retrait : ${who} - ${formatFCFA(first.amount)} (${wDisplay.flag} ${wDisplay.methodAndCountry})`
      );
    }
  }, [hasAccess, loading, pendingWithdrawals, usersById, onSuccess]);

  const handleOpenNotifWithdrawal = (w: Transaction) => {
    setNotifOpen(false);
    setAdminTab('withdrawals');
    setHighlightedId(w.id);
    setTimeout(() => {
      const el = document.getElementById(`dash-withdrawal-${w.id}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
    setTimeout(() => {
      setHighlightedId((curr) => (curr === w.id ? null : curr));
    }, 4500);
  };

  if (!hasAccess) {
    return (
      <div className="min-h-screen bg-[#120624] flex justify-center">
        <div className="w-full max-w-md min-h-screen bg-[#1a0933] md:border-x md:border-white/10 p-6 flex flex-col items-center justify-center text-center space-y-4">
          <XCircle className="w-14 h-14 text-rose-400" />
          <h1 className="text-xl font-extrabold text-white">Accès refusé</h1>
          <p className="text-sm text-purple-200/80">
            Ce tableau de bord est strictement réservé à l’administrateur autorisé.
          </p>
          <button
            type="button"
            onClick={onBackToApp}
            className="min-h-[48px] px-6 rounded-xl bg-[#F5A623] text-[#1a0933] font-bold text-sm"
          >
            Retour à l’application
          </button>
        </div>
      </div>
    );
  }

  const handleAdjustBalance = async (targetUser: Profile, direction: 'credit' | 'debit') => {
    const raw = balanceInputs[targetUser.id] || '';
    const amount = Math.floor(Number(raw));
    if (!Number.isFinite(amount) || amount <= 0) {
      onError('Veuillez saisir un montant valide supérieur à 0 XOF.');
      return;
    }

    const currentBal = Number(targetUser.wallet_balance || 0);
    if (direction === 'debit' && amount > currentBal) {
      onError('Impossible de débiter plus que le solde actuel de cet utilisateur.');
      return;
    }

    const newBalance = direction === 'credit' ? currentBal + amount : currentBal - amount;
    const actionKey = `${direction}_${targetUser.id}`;
    setBusyActionId(actionKey);

    try {
      const { error: updateErr } = await supabase
        .from('profiles')
        .update({ wallet_balance: newBalance })
        .eq('id', targetUser.id);

      if (updateErr) {
        onError(updateErr.message || 'Erreur lors de la mise à jour du solde.');
        return;
      }

      await supabase.from('transactions').insert({
        user_id: targetUser.id,
        type: direction === 'credit' ? 'admin_credit' : 'admin_debit',
        amount,
        net_amount: amount,
        status: 'completed',
        phone_number: targetUser.phone,
        country: targetUser.country,
        description:
          direction === 'credit'
            ? 'Crédit manuel administrateur'
            : 'Débit manuel administrateur',
      });

      setBalanceInputs((prev) => ({ ...prev, [targetUser.id]: '' }));
      await fetchAdminData();
      if (targetUser.id === currentProfile.id) {
        await onRefreshCurrentUser();
      }
      onSuccess(
        `${direction === 'credit' ? 'Crédit' : 'Débit'} de ${formatXOF(amount)} effectué pour ${targetUser.phone}.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur opération solde.';
      onError(msg);
    } finally {
      setBusyActionId(null);
    }
  };

  const handleActivateVipForUser = async (targetUser: Profile) => {
    const planId = selectedVipByUser[targetUser.id] || VIP_PLANS[0].id;
    const plan: VipPlan | undefined = VIP_PLANS.find((p) => p.id === planId);
    if (!plan) return;

    const actionKey = `vip_${targetUser.id}`;
    setBusyActionId(actionKey);

    try {
      const res = await adminActivateVipPlanRpc(supabase, targetUser.id, plan.id);
      if (!res.success) {
        onError(res.error || "Erreur lors de l'attribution du plan VIP.");
        return;
      }

      await fetchAdminData();
      if (targetUser.id === currentProfile.id) {
        await onRefreshCurrentUser();
      }
      onSuccess(`${plan.name} activé avec succès pour ${targetUser.phone}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur activation VIP.';
      onError(msg);
    } finally {
      setBusyActionId(null);
    }
  };

  const handleWithdrawalDecision = async (
    withdrawal: Transaction,
    decision: 'approved' | 'rejected'
  ) => {
    const actionKey = `tx_${decision}_${withdrawal.id}`;
    setBusyActionId(actionKey);

    try {
      const rpcName =
        decision === 'approved'
          ? 'admin_approve_manual_withdrawal'
          : 'admin_reject_manual_withdrawal';
      const { data: rpcData, error: rpcErr } = await supabase.rpc(rpcName, {
        p_tx_id: withdrawal.id,
      });

      if (!rpcErr && rpcData && (rpcData as { success?: boolean }).success) {
        await fetchAdminData(true);
        await onRefreshCurrentUser();
        onSuccess(
          decision === 'approved'
            ? `Retrait de ${formatFCFA(withdrawal.amount)} validé et marqué comme Reçu.`
            : `Retrait refusé et ${formatFCFA(withdrawal.amount)} remboursés sur le solde.`
        );
        return;
      }

      if (rpcData && (rpcData as { success?: boolean }).success === false) {
        onError((rpcData as { error?: string }).error || 'Action impossible sur ce retrait.');
        return;
      }

      const formattedAmt = formatFCFA(withdrawal.amount);
      const { data: updatedRows, error: txUpdateErr } = await supabase
        .from('transactions')
        .update(
          decision === 'approved'
            ? {
                status: 'completed',
                title: `Retrait ${formattedAmt} - Reçu`,
                description: `Retrait ${formattedAmt} - Reçu`,
              }
            : {
                status: 'rejected',
                title: `Retrait ${formattedAmt} - Refusé - Remboursé`,
                description: `Retrait ${formattedAmt} - Refusé - Remboursé sur votre solde`,
              }
        )
        .eq('id', withdrawal.id)
        .eq('status', 'pending')
        .select('id');

      if (txUpdateErr) {
        onError(txUpdateErr.message || 'Impossible de mettre à jour le retrait.');
        return;
      }

      if (!updatedRows || updatedRows.length === 0) {
        onError('Ce retrait a déjà été traité.');
        await fetchAdminData(true);
        return;
      }

      if (decision === 'rejected') {
        const { data: userRow, error: userFetchErr } = await supabase
          .from('profiles')
          .select('wallet_balance, phone, country')
          .eq('id', withdrawal.user_id)
          .single();

        if (!userFetchErr && userRow) {
          const refundedBalance =
            Number(userRow.wallet_balance || 0) + Number(withdrawal.amount || 0);

          await supabase
            .from('profiles')
            .update({ wallet_balance: refundedBalance })
            .eq('id', withdrawal.user_id);

          await supabase.from('transactions').insert({
            user_id: withdrawal.user_id,
            type: 'refund',
            amount: Number(withdrawal.amount || 0),
            net_amount: Number(withdrawal.amount || 0),
            status: 'completed',
            phone_number: userRow.phone,
            country: userRow.country,
            title: `Remboursement retrait refusé (${formattedAmt})`,
            description: `Remboursement retrait refusé (${formattedAmt})`,
          });
        }
      }

      await fetchAdminData(true);
      await onRefreshCurrentUser();
      onSuccess(
        decision === 'approved'
          ? `Retrait de ${formattedAmt} validé et marqué comme Reçu.`
          : `Retrait refusé et ${formattedAmt} remboursés à l'utilisateur.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur traitement retrait.';
      onError(msg);
    } finally {
      setBusyActionId(null);
    }
  };

  const handleBackfillCommissions = async () => {
    setBusyActionId('backfill_commissions');
    try {
      const { data, error } = await supabase.rpc('backfill_missing_vip_commissions');
      if (error) {
        onError(error.message || 'Impossible de recalculer les commissions.');
        return;
      }
      const res = (data ?? {}) as { total_credited?: number; repaired_links?: number };
      const totalCredited = Number(res.total_credited || 0);
      await fetchAdminData();
      await onRefreshCurrentUser();
      onSuccess(
        totalCredited > 0
          ? `Commissions recalculées : +${formatXOF(totalCredited)} crédités.`
          : 'Aucune commission manquée détectée.'
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Erreur recalcul commissions.');
    } finally {
      setBusyActionId(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#120624] flex justify-center">
      <div className="w-full max-w-lg min-h-screen bg-gradient-to-b from-[#1a0933] via-[#240d46] to-[#1a0933] md:border-x md:border-white/10 px-4 pb-10">
        {/* Barre supérieure Admin */}
        <header className="sticky top-0 z-30 -mx-4 px-4 py-3.5 bg-[#1a0933]/95 backdrop-blur-md border-b border-white/10 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBackToApp}
            className="min-h-[42px] px-3 rounded-xl bg-[#3e1b70] border border-white/15 text-white text-xs font-bold flex items-center gap-1.5"
          >
            <ArrowLeft className="w-4 h-4" />
            App
          </button>

          <div className="text-center min-w-0">
            <h1 className="text-sm font-extrabold text-white flex items-center justify-center gap-1.5 truncate">
              <ShieldCheck className="w-4 h-4 text-[#F5A623] shrink-0" />
              Admin Pi Invest Africa
            </h1>
            <p className="text-[11px] text-purple-200/75 font-mono-num">
              {formatDisplayPhone(currentProfile.phone)}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div ref={bellRef} className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((prev) => !prev)}
                className="relative min-h-[42px] min-w-[42px] rounded-xl bg-[#3e1b70] border border-white/15 text-[#F5A623] flex items-center justify-center"
                aria-label="Notifications des demandes de retrait"
              >
                <Bell className={`w-4 h-4 ${pendingWithdrawals.length > 0 ? 'animate-pulse' : ''}`} />
                {pendingWithdrawals.length > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-extrabold flex items-center justify-center ring-2 ring-[#1a0933]">
                    {pendingWithdrawals.length}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-[min(90vw,330px)] rounded-2xl bg-[#240d46] border border-white/15 shadow-2xl z-50 overflow-hidden">
                  <div className="px-3.5 py-2.5 bg-[#3e1b70] flex items-center justify-between">
                    <span className="text-xs font-extrabold text-white">
                      Demandes en cours ({pendingWithdrawals.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="text-purple-200 hover:text-white"
                      aria-label="Fermer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {pendingWithdrawals.length === 0 ? (
                    <p className="p-4 text-center text-xs text-purple-200/75">
                      Aucun retrait en attente.
                    </p>
                  ) : (
                    <div className="max-h-72 overflow-y-auto divide-y divide-white/10">
                      {pendingWithdrawals.map((w) => {
                        const owner = usersById[w.user_id];
                        const wDisplay = resolveWithdrawalDisplayData(w, owner);
                        const who =
                          owner?.full_name ||
                          owner?.name ||
                          (owner?.phone
                            ? formatDisplayPhone(owner.phone, owner.country)
                            : wDisplay.rawReceptionPhone
                            ? `${wDisplay.flag} ${wDisplay.receptionPhone}`
                            : 'Utilisateur');
                        return (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => handleOpenNotifWithdrawal(w)}
                            className="w-full text-left px-3.5 py-2.5 hover:bg-white/10 transition space-y-0.5"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-bold text-white truncate">
                                Nouveau retrait - {who}
                              </span>
                              <span className="px-1.5 py-0.5 rounded-full bg-orange-500/20 border border-orange-400/50 text-orange-300 text-[10px] font-bold shrink-0">
                                En cours
                              </span>
                            </div>
                            <p className="text-xs font-bold text-[#ffb703]">
                              {formatFCFA(w.amount)} · {wDisplay.flag} {wDisplay.methodAndCountry} ·{' '}
                              {formatRelativeTimeFR(w.created_at)}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => fetchAdminData()}
              disabled={loading}
              className="min-h-[42px] min-w-[42px] rounded-xl bg-[#3e1b70] border border-white/15 text-[#F5A623] flex items-center justify-center"
              aria-label="Actualiser les données"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </header>

        {/* Statistiques rapides */}
        <div className="grid grid-cols-2 gap-3 mt-4">
          <div className="rounded-2xl bg-[#3e1b70]/75 border border-white/10 p-3.5">
            <p className="text-xs text-purple-200/80 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-[#F5A623]" />
              Utilisateurs inscrits
            </p>
            <p className="text-2xl font-extrabold font-mono-num text-white mt-1">
              {users.length}
            </p>
          </div>
          <div className="rounded-2xl bg-[#3e1b70]/75 border border-[#F5A623]/30 p-3.5">
            <p className="text-xs text-purple-200/80 flex items-center gap-1.5">
              <Wallet className="w-3.5 h-3.5 text-[#ffb703]" />
              Retraits en attente
            </p>
            <p className="text-2xl font-extrabold font-mono-num text-[#ffb703] mt-1">
              {pendingWithdrawals.length}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={busyActionId === 'backfill_commissions'}
          onClick={handleBackfillCommissions}
          className="w-full mt-3 min-h-[42px] px-4 rounded-xl bg-[#3e1b70] border border-[#F5A623]/35 text-[#ffb703] text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-50"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${busyActionId === 'backfill_commissions' ? 'animate-spin' : ''}`}
          />
          Recalculer commissions manquées
        </button>

        {/* Navigation interne Admin */}
        <div className="grid grid-cols-2 gap-1.5 p-1.5 rounded-2xl bg-[#2d1254] border border-white/10 my-4">
          <button
            type="button"
            onClick={() => setAdminTab('users')}
            className={`min-h-[44px] rounded-xl text-xs font-bold transition-all ${
              adminTab === 'users'
                ? 'bg-[#F5A623] text-[#1a0933]'
                : 'text-purple-200 hover:text-white'
            }`}
          >
            Utilisateurs ({users.length})
          </button>
          <button
            type="button"
            onClick={() => setAdminTab('withdrawals')}
            className={`min-h-[44px] rounded-xl text-xs font-bold transition-all ${
              adminTab === 'withdrawals'
                ? 'bg-[#F5A623] text-[#1a0933]'
                : 'text-purple-200 hover:text-white'
            }`}
          >
            Retraits ({pendingWithdrawals.length} en attente)
          </button>
        </div>

        {/* ONGLET 1 : UTILISATEURS */}
        {adminTab === 'users' && (
          <div className="space-y-4">
            {/* Barre de recherche par numéro */}
            <div className="relative">
              <Search className="w-4 h-4 text-[#F5A623] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher par numéro ou pays..."
                className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-[#2d1254] border border-white/15 text-white placeholder-purple-300/45 text-sm focus:outline-none focus:border-[#F5A623]"
              />
            </div>

            {loading ? (
              <div className="rounded-2xl bg-[#2d1254]/80 p-6 text-center text-xs text-purple-200">
                Chargement des comptes utilisateurs...
              </div>
            ) : filteredUsers.length === 0 ? (
              <div className="rounded-2xl bg-[#2d1254]/80 p-6 text-center text-xs text-purple-200">
                Aucun utilisateur trouvé.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredUsers.map((u) => {
                  const selectedPlanId = selectedVipByUser[u.id] || VIP_PLANS[0].id;
                  return (
                    <div
                      key={u.id}
                      className="rounded-2xl bg-[#3e1b70]/70 border border-white/10 p-4 space-y-3.5"
                    >
                      {/* En-tête utilisateur */}
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-extrabold font-mono-num text-white">
                            {formatDisplayPhone(u.phone)}
                          </p>
                          <p className="text-xs text-purple-200/75 mt-0.5">
                            {u.country} · Inscrit le {formatShortDate(u.created_at)}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-sm font-extrabold font-mono-num text-[#ffb703]">
                            {formatXOF(u.wallet_balance)}
                          </p>
                          <span
                            className={`inline-block text-[11px] font-bold mt-0.5 ${
                              u.has_purchased ? 'text-emerald-300' : 'text-purple-300/70'
                            }`}
                          >
                            {u.has_purchased ? 'VIP Actif' : 'Non VIP'}
                          </span>
                        </div>
                      </div>

                      {/* Créditer (+) / Débiter (-) */}
                      <div className="flex items-center gap-2 pt-2 border-t border-white/10">
                        <input
                          type="number"
                          min="1"
                          step="100"
                          value={balanceInputs[u.id] || ''}
                          onChange={(e) =>
                            setBalanceInputs((prev) => ({ ...prev, [u.id]: e.target.value }))
                          }
                          placeholder="Montant XOF"
                          className="flex-1 min-w-0 min-h-[42px] px-3 rounded-xl bg-[#1a0933] border border-white/15 text-white text-xs font-mono-num focus:outline-none focus:border-[#F5A623]"
                        />
                        <button
                          type="button"
                          disabled={busyActionId === `credit_${u.id}`}
                          onClick={() => handleAdjustBalance(u, 'credit')}
                          className="min-h-[42px] px-3 rounded-xl bg-emerald-500 text-[#0c1d13] font-bold text-xs flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                        >
                          <PlusCircle className="w-3.5 h-3.5" />
                          Créditer
                        </button>
                        <button
                          type="button"
                          disabled={busyActionId === `debit_${u.id}`}
                          onClick={() => handleAdjustBalance(u, 'debit')}
                          className="min-h-[42px] px-3 rounded-xl bg-rose-500 text-white font-bold text-xs flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                        >
                          <MinusCircle className="w-3.5 h-3.5" />
                          Débiter
                        </button>
                      </div>

                      {/* Activer VIP */}
                      <div className="flex items-center gap-2">
                        <select
                          value={selectedPlanId}
                          onChange={(e) =>
                            setSelectedVipByUser((prev) => ({
                              ...prev,
                              [u.id]: e.target.value,
                            }))
                          }
                          aria-label={`Choisir un plan VIP pour ${u.phone}`}
                          className="flex-1 min-w-0 min-h-[42px] px-3 rounded-xl bg-[#1a0933] border border-white/15 text-white text-xs font-semibold focus:outline-none focus:border-[#F5A623]"
                        >
                          {VIP_PLANS.map((vp) => (
                            <option key={vp.id} value={vp.id} className="bg-[#1a0933]">
                              {vp.name} ({formatXOF(vp.price)} · {vp.durationDays}j)
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={busyActionId === `vip_${u.id}`}
                          onClick={() => handleActivateVipForUser(u)}
                          className="min-h-[42px] px-3.5 rounded-xl bg-[#F5A623] text-[#1a0933] font-extrabold text-xs flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                        >
                          <Crown className="w-3.5 h-3.5" />
                          Activer VIP
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ONGLET 2 : DEMANDES DE RETRAIT */}
        {adminTab === 'withdrawals' && (
          <div className="space-y-5">
            <section className="space-y-3">
              <h2 className="text-sm font-bold text-white">
                Demandes de retrait en cours ({pendingWithdrawals.length})
              </h2>

              {pendingWithdrawals.length === 0 ? (
                <div className="rounded-2xl bg-[#2d1254]/80 border border-white/10 p-6 text-center text-xs text-purple-200/80">
                  Aucune demande de retrait en attente pour le moment.
                </div>
              ) : (
                <div className="space-y-3">
                  {pendingWithdrawals.map((w) => {
                    const grossAmt = Number(w.amount || 0);
                    const defaultNet = Math.max(
                      0,
                      grossAmt - Math.round(grossAmt * WITHDRAWAL_FEE_RATE)
                    );
                    const netToSend =
                      w.status === 'pending'
                        ? defaultNet
                        : w.net_amount !== null && w.net_amount !== undefined
                        ? Number(w.net_amount)
                        : defaultNet;
                    const owner = usersById[w.user_id];
                    const wDisplay = resolveWithdrawalDisplayData(w, owner);
                    const ownerName =
                      owner?.full_name ||
                      owner?.name ||
                      `Membre ${wDisplay.pays !== 'Non précisé' ? wDisplay.pays : 'Pi Invest'}`;

                    return (
                      <div
                        id={`dash-withdrawal-${w.id}`}
                        key={w.id}
                        className={`rounded-2xl bg-[#3e1b70]/85 border p-4 space-y-3 transition ${
                          highlightedId === w.id
                            ? 'border-orange-400 ring-2 ring-orange-400/40'
                            : 'border-[#F5A623]/40'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="px-2 py-0.5 rounded-md bg-white/10 text-[10px] font-bold text-white">
                                {wDisplay.flag} Pays : {wDisplay.pays}
                              </span>
                              <span className="px-2 py-0.5 rounded-md bg-[#F5A623]/20 text-[10px] font-bold text-[#ffb703]">
                                Opérateur choisi : {wDisplay.operateur}
                              </span>
                            </div>
                            <p className="text-sm font-extrabold text-white">
                              {wDisplay.flag} {ownerName}
                            </p>
                            <p className="text-xs font-semibold text-[#ffb703]">
                              Méthode : {wDisplay.methodAndCountry}
                            </p>
                            <p className="text-[10px] uppercase tracking-wider text-purple-200/75 font-bold pt-0.5">
                              NUMÉRO DE RÉCEPTION
                            </p>
                            <p className="text-base font-extrabold font-mono-num text-white">
                              {wDisplay.rawReceptionPhone
                                ? `${wDisplay.flag} ${wDisplay.receptionPhone}`
                                : 'Numéro inconnu'}
                            </p>
                            <p className="text-[11px] text-purple-200/75 mt-0.5">
                              Demandé le {formatShortDate(w.created_at)}
                            </p>
                          </div>
                          <div className="text-right shrink-0 space-y-1">
                            <span className="inline-block px-2 py-0.5 rounded-full bg-orange-500/20 border border-orange-400/50 text-orange-300 text-[10px] font-bold">
                              En cours
                            </span>
                            <p className="text-[11px] text-purple-200/75">Montant demandé</p>
                            <p className="text-sm font-bold font-mono-num text-white">
                              {formatFCFA(w.amount)}
                            </p>
                          </div>
                        </div>

                        <div className="rounded-xl bg-[#1a0933] border border-[#F5A623]/40 p-3 flex items-center justify-between">
                          <span className="text-xs font-bold text-amber-100">
                            MONTANT NET (85%) à envoyer :
                          </span>
                          <span className="text-lg font-extrabold font-mono-num text-[#ffb703]">
                            {formatFCFA(netToSend)}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <button
                            type="button"
                            disabled={
                              busyActionId === `tx_approved_${w.id}` ||
                              busyActionId === `tx_rejected_${w.id}`
                            }
                            onClick={() => handleWithdrawalDecision(w, 'approved')}
                            className="min-h-[44px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>Valider le retrait - Marquer comme Reçu</span>
                          </button>

                          <button
                            type="button"
                            disabled={
                              busyActionId === `tx_rejected_${w.id}` ||
                              busyActionId === `tx_approved_${w.id}`
                            }
                            onClick={() => handleWithdrawalDecision(w, 'rejected')}
                            className="min-h-[44px] px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white font-extrabold text-xs flex items-center justify-center gap-1.5 disabled:opacity-50"
                          >
                            <XCircle className="w-4 h-4 shrink-0" />
                            <span>Refuser</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Historique traité */}
            {processedWithdrawals.length > 0 && (
              <section className="space-y-2.5 pt-2">
                <h3 className="text-xs font-bold text-purple-200/80">
                  Derniers retraits traités ({processedWithdrawals.length})
                </h3>
                <div className="rounded-2xl bg-[#2d1254]/75 border border-white/10 divide-y divide-white/10">
                  {processedWithdrawals.slice(0, 15).map((w) => {
                    const owner = usersById[w.user_id];
                    const wDisplay = resolveWithdrawalDisplayData(w, owner);
                    const isPaid =
                      w.status === 'completed' ||
                      w.status === 'approved';
                    return (
                      <div key={w.id} className="p-3.5 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <p className="font-mono-num font-bold text-white">
                            {wDisplay.rawReceptionPhone
                              ? `${wDisplay.flag} ${wDisplay.receptionPhone}`
                              : '-'}
                          </p>
                          <p className="text-purple-200/70">
                            Méthode : {wDisplay.methodAndCountry} · {formatShortDate(w.created_at)}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="font-mono-num font-bold text-white">
                            {formatFCFA(w.amount)}
                          </p>
                          <span
                            className={`font-bold ${
                              isPaid ? 'text-emerald-300' : 'text-red-300'
                            }`}
                          >
                            {isPaid ? 'Reçu' : 'Refusé (Remboursé)'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
