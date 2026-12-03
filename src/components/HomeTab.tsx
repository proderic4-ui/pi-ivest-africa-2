import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Award,
  Banknote,
  ChevronRight,
  FileText,
  Gift,
  History,
  Package,
  Send,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import {
  DAILY_POINTAGE_REWARD,
  TELEGRAM_SUPPORT_URL,
  formatFCFA,
  formatXOF,
  getTodayLocalDate,
  resolveWithdrawalDisplayData,
} from '../constants/config';
import { supabase } from '../lib/supabase';
import {
  TRANSACTIONS_UPDATE_EVENT,
  fetchMergedUserTransactions,
} from '../lib/transactions';
import { Profile, TabKey, Transaction, UserPlan } from '../types';

interface HomeTabProps {
  profile: Profile;
  activePlans: UserPlan[];
  onNavigateTab: (tab: TabKey) => void;
  onOpenRecharge: () => void;
  onOpenWithdraw: () => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
  onRefreshData: () => Promise<void>;
}

type HistoryFilter = 'all' | 'pointages' | 'recharges' | 'retraits' | 'plans';

function formatDateTimeDDMMYYYY(isoDate: string): string {
  try {
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) return isoDate;
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${day}/${month}/${year} ${hours}:${minutes}`;
  } catch {
    return isoDate;
  }
}

export const HomeTab: React.FC<HomeTabProps> = ({
  profile,
  activePlans,
  onNavigateTab,
  onOpenRecharge,
  onOpenWithdraw,
  onSuccess,
  onError,
  onRefreshData,
}) => {
  const [claiming, setClaiming] = useState(false);
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');
  const [historyTransactions, setHistoryTransactions] = useState<Transaction[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const onErrorRef = useRef(onError);
  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  const fetchingHistoryRef = useRef(false);
  const hasLoadedHistoryRef = useRef(false);

  useEffect(() => {
    hasLoadedHistoryRef.current = false;
  }, [profile.id]);

  const fetchUserTransactions = useCallback(async () => {
    if (fetchingHistoryRef.current) return;
    fetchingHistoryRef.current = true;
    if (!hasLoadedHistoryRef.current) {
      setLoadingHistory(true);
    }
    try {
      const merged = await fetchMergedUserTransactions(profile.id);
      setHistoryTransactions(merged);
      hasLoadedHistoryRef.current = true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erreur de chargement de l'historique.";
      onErrorRef.current(msg);
    } finally {
      fetchingHistoryRef.current = false;
      setLoadingHistory(false);
    }
  }, [profile.id]);

  useEffect(() => {
    void fetchUserTransactions();

    const onLocalTxUpdate = () => {
      void fetchUserTransactions();
    };

    window.addEventListener(TRANSACTIONS_UPDATE_EVENT, onLocalTxUpdate);
    window.addEventListener('storage', onLocalTxUpdate);

    const channel = supabase
      .channel(`home_tx_${profile.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'transactions',
          filter: `user_id=eq.${profile.id}`,
        },
        () => {
          void fetchUserTransactions();
        }
      )
      .subscribe();

    return () => {
      window.removeEventListener(TRANSACTIONS_UPDATE_EVENT, onLocalTxUpdate);
      window.removeEventListener('storage', onLocalTxUpdate);
      supabase.removeChannel(channel);
    };
  }, [profile.id, fetchUserTransactions]);

  const today = getTodayLocalDate();
  const pointageRefToday = `POINTAGE-${profile.id}-${today}`;
  const hasPointageTxToday = historyTransactions.some(
    (t) =>
      t.type === 'pointage' &&
      (t.receipt_ref === pointageRefToday ||
        (t.created_at && t.created_at.startsWith(today)))
  );
  const alreadyClaimedToday =
    String(profile.last_pointage_date || '').slice(0, 10) === today || hasPointageTxToday;

  const walletBalance = Number(profile.wallet_balance ?? profile.balance ?? 0);
  const withdrawableAmount = profile.has_purchased
    ? walletBalance
    : Math.max(0, walletBalance - 1000);

  const investedCapital = activePlans
    .filter((plan) => plan.status === 'active')
    .reduce((sum, plan) => sum + Number(plan.price ?? plan.amount ?? 0), 0);

  const handleDailyPointage = async () => {
    if (alreadyClaimedToday || claiming) return;

    setClaiming(true);
    try {
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('execute_daily_pointage');
      if (rpcErr) {
        onError(rpcErr.message || 'Impossible de valider le pointage quotidien.');
        return;
      }

      const resObj = (rpcRes ?? {}) as {
        success?: boolean;
        already_claimed?: boolean;
        message?: string;
        error?: string;
      };

      if (!resObj.success) {
        if (resObj.already_claimed) {
          await onRefreshData();
        }
        onError(resObj.message || resObj.error || 'Pointage déjà effectué aujourd’hui.');
        return;
      }

      await onRefreshData();
      onSuccess(`Pointage validé ! +${formatXOF(DAILY_POINTAGE_REWARD)} ajoutés à votre solde retirable.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur lors du pointage.';
      onError(msg);
    } finally {
      setClaiming(false);
    }
  };

  return (
    <div className="bg-[#F6F5FA] min-h-screen pb-4">
      {/* A. BANNIÈRE SUPÉRIEURE (HERO BANNER PLEINE LARGEUR EN HAUT) */}
      <header className="bg-gradient-to-br from-[#5B2E91] via-[#4A227A] to-[#633948] px-5 pt-8 pb-7 text-white">
        <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-purple-950/40 border border-amber-400/40 text-xs mb-3">
          <span className="text-[#F5A623] font-semibold">Pi Invest Africa</span>
          <span className="text-white" aria-hidden="true">•</span>
          <span className="text-white">Blockchain &amp; Minage Décentralisé</span>
        </div>
        <h1 className="text-2xl font-serif font-bold text-white mb-1">
          Investissez dans le réseau Pi
        </h1>
        <p className="text-sm text-purple-100/90">Cycle Pi Network</p>
      </header>

      {/* B. CARTE DES 5 BOUTONS D'ACTION RAPIDE */}
      <section className="grid grid-cols-5 gap-1.5 bg-white rounded-2xl p-3.5 mx-4 mt-4 shadow-sm border border-gray-100 text-center">
        <button
          type="button"
          onClick={onOpenRecharge}
          className="flex flex-col items-center justify-start group focus:outline-none"
        >
          <div className="w-11 h-11 rounded-full bg-purple-50 border border-purple-100 flex items-center justify-center mx-auto mb-1.5 transition active:scale-95">
            <Wallet className="w-5 h-5 text-[#5B2E91]" />
          </div>
          <span className="text-[11px] font-medium text-gray-800 leading-tight">Recharger</span>
        </button>

        <button
          type="button"
          onClick={onOpenWithdraw}
          className="flex flex-col items-center justify-start group focus:outline-none"
        >
          <div className="w-11 h-11 rounded-full bg-amber-50 border border-amber-100 flex items-center justify-center mx-auto mb-1.5 transition active:scale-95">
            <Banknote className="w-5 h-5 text-[#F5A623]" />
          </div>
          <span className="text-[11px] font-medium text-gray-800 leading-tight">Retirer</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setHistoryFilter('all');
            setShowHistoryModal(true);
          }}
          className="flex flex-col items-center justify-start group focus:outline-none"
        >
          <div className="w-11 h-11 rounded-full bg-purple-50 border border-purple-100 flex items-center justify-center mx-auto mb-1.5 transition active:scale-95">
            <History className="w-5 h-5 text-[#5B2E91]" />
          </div>
          <span className="text-[11px] font-medium text-gray-800 leading-tight">Historique</span>
        </button>

        <a
          href={TELEGRAM_SUPPORT_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="flex flex-col items-center justify-start group focus:outline-none"
        >
          <div className="w-11 h-11 rounded-full bg-[#0088cc] hover:bg-[#0077b5] text-white shadow-md flex items-center justify-center mx-auto mb-1.5 transition active:scale-95">
            <Send className="w-5 h-5" />
          </div>
          <span className="text-[11px] font-medium text-gray-800 leading-tight">
            Service client
          </span>
        </a>

        <button
          type="button"
          onClick={() => setShowRulesModal(true)}
          className="flex flex-col items-center justify-start group focus:outline-none"
        >
          <div className="w-11 h-11 rounded-full bg-purple-50 border border-purple-100 flex items-center justify-center mx-auto mb-1.5 transition active:scale-95">
            <FileText className="w-5 h-5 text-[#5B2E91]" />
          </div>
          <span className="text-[11px] font-medium text-gray-800 leading-tight">Règles</span>
        </button>
      </section>

      {/* C. GRILLE 2x2 DES SOLDES */}
      <section className="grid grid-cols-2 gap-3 mx-4 mt-3">
        <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100">
          <p className="text-xs text-gray-500 mb-1">Solde total</p>
          <p className="text-xl font-bold text-[#4A1D7C] mb-1 tabular-nums">
            {formatXOF(walletBalance)}
          </p>
          <p className="text-[11px] text-gray-500">Inclus bonus 1 000 XOF</p>
        </div>

        <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100">
          <p className="text-xs text-gray-500 mb-1">Bonus de bienvenue</p>
          <p className="text-xl font-bold text-[#F5A623] mb-1 tabular-nums">1 000 XOF</p>
          <p className="text-[11px] text-gray-500">
            {profile.has_purchased ? 'Bonus débloqué' : 'Bloqué avant 1er VIP'}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100">
          <p className="text-xs text-gray-500 mb-1">Montant retirable</p>
          <p className="text-xl font-bold text-[#15803D] mb-1 tabular-nums">
            {formatXOF(withdrawableAmount)}
          </p>
          <p className="text-[11px] text-[#15803D]">
            {profile.has_purchased ? 'Retirable immédiatement' : 'Hors bonus bloqué'}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100">
          <p className="text-xs text-gray-500 mb-1">Capital investi</p>
          <p className="text-xl font-bold text-[#4A1D7C] mb-1 tabular-nums">
            {formatXOF(investedCapital)}
          </p>
          <button
            type="button"
            onClick={() => onNavigateTab('product')}
            className="text-[11px] font-semibold text-[#4A1D7C] flex items-center hover:underline"
          >
            Voir les produits &gt;
          </button>
        </div>
      </section>

      {/* D. CARTE POINTAGE JOURNALIER DIRECTEMENT SUR L'ACCUEIL */}
      <section className="bg-white rounded-2xl p-4 mx-4 mt-3 shadow-sm border border-gray-100">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-xl bg-amber-50 border border-amber-100 flex items-center justify-center shrink-0">
            <Award className="w-5 h-5 text-[#F5A623]" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-gray-900">
              Pointage journalier (+50 XOF / jour)
            </h2>
            <p className="text-xs text-gray-500 mt-0.5 leading-relaxed">
              Cliquez une fois par jour pour recevoir immédiatement +50 XOF sur votre solde.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={alreadyClaimedToday || claiming}
          onClick={handleDailyPointage}
          className={`w-full mt-3.5 py-3 rounded-xl font-semibold text-sm transition ${
            alreadyClaimedToday
              ? 'bg-gray-200 text-gray-500 cursor-not-allowed'
              : 'bg-[#5B2E91] text-white hover:bg-[#4A227A] active:scale-[0.99]'
          }`}
        >
          {alreadyClaimedToday
            ? "Déjà pointé aujourd'hui (+50 FCFA reçus)"
            : claiming
            ? 'Validation en cours...'
            : 'Pointer +50 FCFA'}
        </button>
      </section>

      {/* E. CARTE CENTRE DES TÂCHES */}
      <section
        role="button"
        tabIndex={0}
        onClick={() => onNavigateTab('team')}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onNavigateTab('team');
          }
        }}
        className="bg-white rounded-2xl p-4 mx-4 mt-3 shadow-sm border border-gray-100 flex items-center justify-between gap-3 cursor-pointer hover:bg-gray-50/70 transition-colors"
      >
        <div className="w-11 h-11 rounded-xl bg-purple-50 flex items-center justify-center shrink-0">
          <Gift className="w-5 h-5 text-[#5B2E91]" />
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="text-sm font-bold text-gray-900">Centre des tâches &gt;</h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Missions d&apos;invitation et d&apos;équipe : débloquez vos récompenses
          </p>
        </div>
        <ChevronRight className="w-5 h-5 text-[#5B2E91] shrink-0" />
      </section>

      {/* F. BARRE DE RÉASSURANCE EN BAS */}
      <section className="bg-white rounded-2xl py-3 px-4 mx-4 mt-3 mb-24 shadow-sm border border-gray-100 flex items-center justify-around">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#5B2E91]" />
          <span className="text-xs font-medium text-gray-800">Blockchain sécurisée</span>
        </div>
        <div className="flex items-center gap-2">
          <Award className="w-4 h-4 text-[#F5A623]" />
          <span className="text-xs font-medium text-gray-800">Minage automatisé</span>
        </div>
      </section>

      {/* MODAL RÈGLES (BOTTOM SHEET) */}
      {showRulesModal && (
        <div
          onClick={() => setShowRulesModal(false)}
          className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-end justify-center transition-opacity"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rules-modal-title"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-md rounded-t-[28px] p-5 shadow-2xl relative animate-in slide-in-from-bottom duration-200"
          >
            <div className="w-12 h-1.5 bg-gray-300 rounded-full mx-auto mb-4" />

            <div className="flex items-center justify-between mb-4">
              <h3 id="rules-modal-title" className="text-lg font-bold text-gray-900">
                Règles de la plateforme
              </h3>
              <button
                type="button"
                onClick={() => setShowRulesModal(false)}
                className="w-8 h-8 rounded-full bg-purple-50 hover:bg-purple-100 flex items-center justify-center text-[#5B2E91] transition"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-[#F8F7FC] border border-purple-100/60 rounded-2xl p-4 text-xs text-gray-700 leading-relaxed space-y-3.5">
              <p className="flex items-start gap-2">
                <span className="text-gray-900 font-bold shrink-0" aria-hidden="true">
                  •
                </span>
                <span>
                  Bonus de bienvenue : 1 000 XOF attribués une seule fois à l&apos;inscription
                  (retrait strictement bloqué tant qu&apos;aucun plan VIP n&apos;est acheté).
                </span>
              </p>

              <p className="flex items-start gap-2">
                <span className="text-gray-900 font-bold shrink-0" aria-hidden="true">
                  •
                </span>
                <span>
                  Pointage journalier : +50 XOF par jour calendaire ajoutés directement au solde.
                </span>
              </p>

              <p className="flex items-start gap-2">
                <span className="text-gray-900 font-bold shrink-0" aria-hidden="true">
                  •
                </span>
                <span>
                  Montant minimum de recharge : 2 000 XOF (0 % de frais client, 100 % crédité).
                </span>
              </p>

              <p className="flex items-start gap-2">
                <span className="text-gray-900 font-bold shrink-0" aria-hidden="true">
                  •
                </span>
                <span>
                  Retraits : montant minimum de 1 000 FCFA (15 % de frais appliqués lors du
                  retrait), accessibles après activation d&apos;un plan VIP.
                </span>
              </p>

              <p className="flex items-start gap-2">
                <span className="text-gray-900 font-bold shrink-0" aria-hidden="true">
                  •
                </span>
                <span>
                  Commissions de parrainage à 3 niveaux : 30 %, 2 % et 1 % sur les plans Pi activés.
                </span>
              </p>

              <p className="flex items-start gap-2">
                <span className="text-gray-900 font-bold shrink-0" aria-hidden="true">
                  •
                </span>
                <span>
                  Rendements journaliers issus du minage selon le plan Pi activé (Cycle Pi Network).
                </span>
              </p>
            </div>
          </div>
        </div>
      )}

      {/* MODAL HISTORIQUE DES TRANSACTIONS (BOTTOM SHEET) */}
      {showHistoryModal && (
        <div
          onClick={() => setShowHistoryModal(false)}
          className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-end justify-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="history-modal-title"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-md rounded-t-[28px] p-5 max-h-[80vh] flex flex-col shadow-2xl relative animate-in slide-in-from-bottom duration-200"
          >
            <div className="w-12 h-1.5 bg-gray-300 rounded-full mx-auto mb-3 shrink-0" />

            <div className="flex items-center justify-between mb-3 shrink-0">
              <h3 id="history-modal-title" className="text-lg font-bold text-gray-900">
                Historique des transactions
              </h3>
              <button
                type="button"
                onClick={() => setShowHistoryModal(false)}
                className="w-8 h-8 rounded-full bg-purple-50 hover:bg-purple-100 flex items-center justify-center text-[#5B2E91] transition"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-2 shrink-0 no-scrollbar">
              {(
                [
                  { key: 'all', label: 'Tous' },
                  { key: 'pointages', label: 'Pointages' },
                  { key: 'recharges', label: 'Recharges' },
                  { key: 'retraits', label: 'Retraits' },
                  { key: 'plans', label: 'Plans' },
                ] as const
              ).map((tab) => {
                const isSelected = historyFilter === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setHistoryFilter(tab.key)}
                    className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition shrink-0 ${
                      isSelected
                        ? 'bg-[#5B2E91] text-white shadow-xs'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="overflow-y-auto space-y-2.5 flex-1 pr-0.5 mt-2">
              {loadingHistory ? (
                <div className="bg-[#F9F8FD] rounded-xl p-8 text-center border border-gray-100 text-xs text-gray-500">
                  Chargement des transactions...
                </div>
              ) : (() => {
                const filteredTransactions = historyTransactions.filter((tx) => {
                  const t = String(tx.type || '').toLowerCase();
                  if (historyFilter === 'all') return true;
                  if (historyFilter === 'pointages') {
                    return t === 'daily_pointage' || t === 'pointage';
                  }
                  if (historyFilter === 'recharges') {
                    return (
                      t === 'deposit' ||
                      t === 'recharge' ||
                      t === 'admin_credit' ||
                      t === 'commission' ||
                      t === 'welcome_bonus' ||
                      t === 'bonus' ||
                      t === 'refund'
                    );
                  }
                  if (historyFilter === 'retraits') {
                    return t === 'withdrawal' || t === 'retrait' || t === 'admin_debit';
                  }
                  if (historyFilter === 'plans') {
                    return t === 'investment' || t === 'plan';
                  }
                  return true;
                });

                if (filteredTransactions.length === 0) {
                  return (
                    <div className="bg-[#F9F8FD] rounded-2xl p-8 text-center border border-gray-100">
                      <div className="w-12 h-12 rounded-full bg-purple-50 border border-purple-100 flex items-center justify-center mx-auto mb-3">
                        <History className="w-5 h-5 text-[#5B2E91]" />
                      </div>
                      <p className="text-xs font-medium text-gray-600">
                        Aucune transaction enregistrée pour le moment.
                      </p>
                    </div>
                  );
                }

                return filteredTransactions.map((tx) => {
                  const t = String(tx.type || '').toLowerCase();
                  const isPointage =
                    t === 'daily_pointage' || t === 'pointage' || t === 'welcome_bonus' || t === 'bonus';
                  const isRecharge =
                    t === 'deposit' ||
                    t === 'recharge' ||
                    t === 'admin_credit' ||
                    t === 'commission' ||
                    t === 'refund';
                  const isWithdrawal = t === 'withdrawal' || t === 'retrait' || t === 'admin_debit';
                  const isPlan = t === 'investment' || t === 'plan';

                  let defaultTitle = 'Opération';
                  if (t === 'daily_pointage' || t === 'pointage') defaultTitle = 'Pointage journalier';
                  else if (t === 'welcome_bonus' || t === 'bonus') defaultTitle = 'Bonus de bienvenue';
                  else if (t === 'deposit' || t === 'recharge') defaultTitle = 'Recharge Mobile Money';
                  else if (t === 'admin_credit') defaultTitle = 'Crédit compte';
                  else if (t === 'commission') defaultTitle = 'Commission parrainage';
                  else if (t === 'withdrawal' || t === 'retrait') defaultTitle = 'Retrait Mobile Money';
                  else if (t === 'admin_debit') defaultTitle = 'Débit compte';
                  else if (t === 'refund') defaultTitle = 'Remboursement';
                  else if (t === 'investment' || t === 'plan') defaultTitle = 'Activation VIP';

                  const title = tx.title || tx.description || defaultTitle;

                  let iconCircleClass = 'bg-purple-50 border-purple-100';
                  let iconEl = <Package className="w-4 h-4 text-[#5B2E91]" />;
                  let amountText = `+${formatFCFA(tx.amount)}`;
                  let amountClass = 'text-[#15803D]';

                  if (isPointage) {
                    iconCircleClass = 'bg-amber-50 border-amber-100';
                    iconEl = <Award className="w-4 h-4 text-[#F5A623]" />;
                    amountText = `+${formatFCFA(tx.amount)}`;
                    amountClass = 'text-[#15803D]';
                  } else if (isRecharge) {
                    iconCircleClass = 'bg-emerald-50 border-emerald-100';
                    iconEl = <ArrowDownLeft className="w-4 h-4 text-[#15803D]" />;
                    amountText = `+${formatFCFA(tx.amount)}`;
                    amountClass = 'text-[#15803D]';
                  } else if (isWithdrawal) {
                    iconCircleClass = 'bg-red-50 border-red-100';
                    iconEl = <ArrowUpRight className="w-4 h-4 text-red-600" />;
                    amountText = `-${formatXOF(tx.amount)}`;
                    amountClass = 'text-red-600';
                  } else if (isPlan) {
                    iconCircleClass = 'bg-purple-50 border-purple-100';
                    iconEl = <Package className="w-4 h-4 text-[#5B2E91]" />;
                    amountText = `-${formatFCFA(tx.amount)}`;
                    amountClass = 'text-[#5B2E91]';
                  }

                  const grossAmount = Number(tx.amount || 0);
                  const netAmount =
                    tx.net_amount !== null && tx.net_amount !== undefined
                      ? Number(tx.net_amount)
                      : Math.max(0, grossAmount - Math.round(grossAmount * 0.15));

                  const isWithdrawalTx = t === 'withdrawal' || t === 'retrait';
                  const isWithdrawalCompleted =
                    isWithdrawalTx &&
                    (tx.status === 'completed' ||
                      tx.status === 'approved');

                  let displayTitle = title;
                  let statusLabel = 'Validé';
                  let statusClass = 'bg-emerald-50 text-[#15803D]';
                  let withdrawalSubnote: string | null = null;

                  if (isWithdrawalTx) {
                    const wMeta = resolveWithdrawalDisplayData(tx, profile);
                    if (tx.status === 'pending') {
                      displayTitle =
                        tx.title ||
                        `Retrait ${formatFCFA(grossAmount)}${
                          wMeta.methodePaiement !== 'Non précisé' ? ` - ${wMeta.methodePaiement}` : ''
                        }${wMeta.pays !== 'Non précisé' ? ` - ${wMeta.pays}` : ''} - En cours`;
                      statusLabel = 'En cours';
                      statusClass = 'bg-orange-50 border border-orange-300 text-orange-600';
                      withdrawalSubnote = `Retrait ${formatFCFA(grossAmount)}${
                        wMeta.pays !== 'Non précisé' ? ` · ${wMeta.flag} ${wMeta.pays}` : ''
                      }${wMeta.methodePaiement !== 'Non précisé' ? ` · ${wMeta.methodePaiement}` : ''}${
                        wMeta.rawReceptionPhone ? ` · ${wMeta.receptionPhone}` : ''
                      } · En cours · Net à recevoir : ${formatFCFA(netAmount)}`;
                    } else if (tx.status === 'rejected') {
                      displayTitle = `Retrait ${formatFCFA(grossAmount)} - Refusé - Remboursé`;
                      statusLabel = 'Refusé';
                      statusClass = 'bg-red-50 border border-red-300 text-red-600';
                      withdrawalSubnote = `${formatFCFA(grossAmount)} remboursés sur votre solde retirable`;
                    } else if (isWithdrawalCompleted) {
                      displayTitle = `Retrait ${formatFCFA(grossAmount)} - Reçu`;
                      statusLabel = 'Reçu';
                      statusClass = 'bg-emerald-100 border border-emerald-300 text-[#15803D]';
                      withdrawalSubnote = `Montant net payé : ${formatFCFA(netAmount)} sur votre compte`;
                    }
                  } else if (tx.status === 'pending' || tx.status === 'en_attente') {
                    statusLabel = 'En cours';
                    statusClass = 'bg-orange-50 border border-orange-200 text-orange-600';
                  } else if (tx.status === 'rejected' || tx.status === 'failed') {
                    statusLabel = tx.status === 'failed' ? 'Échoué' : 'Refusé';
                    statusClass = 'bg-red-50 text-red-600';
                  }

                  const wHistoryMeta = isWithdrawalTx
                    ? resolveWithdrawalDisplayData(tx, profile)
                    : null;

                  return (
                    <div
                      key={tx.id}
                      className="bg-[#F9F8FD] rounded-xl p-3.5 border border-gray-100 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className={`w-9 h-9 rounded-full border flex items-center justify-center shrink-0 ${iconCircleClass}`}
                          >
                            {iconEl}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-gray-900 leading-snug break-words">
                              {displayTitle}
                            </p>
                            {tx.description &&
                              tx.description.trim() !== displayTitle.trim() && (
                                <p className="text-[11px] text-gray-600 mt-0.5 leading-snug break-words">
                                  {tx.description}
                                </p>
                              )}
                            <p className="text-[11px] text-gray-500 mt-0.5 tabular-nums">
                              {formatDateTimeDDMMYYYY(tx.created_at)}
                              {wHistoryMeta && wHistoryMeta.pays !== 'Non précisé'
                                ? ` · ${wHistoryMeta.flag} ${wHistoryMeta.pays}`
                                : ''}
                              {wHistoryMeta && wHistoryMeta.methodePaiement !== 'Non précisé'
                                ? ` · ${wHistoryMeta.methodePaiement}`
                                : !isWithdrawalTx && tx.payment_method
                                ? ` · ${tx.payment_method}`
                                : ''}
                              {wHistoryMeta && wHistoryMeta.rawReceptionPhone
                                ? ` · ${wHistoryMeta.receptionPhone}`
                                : ''}
                            </p>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <p className={`text-xs font-bold tabular-nums ${amountClass}`}>
                            {amountText}
                          </p>
                          <span
                            className={`inline-block mt-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${statusClass}`}
                          >
                            {statusLabel}
                          </span>
                        </div>
                      </div>

                      {withdrawalSubnote && (
                        <p
                          className={`text-[11px] font-semibold px-2.5 py-1.5 rounded-lg ${
                            isWithdrawalCompleted
                              ? 'bg-emerald-50 text-[#15803D]'
                              : tx.status === 'rejected'
                              ? 'bg-red-50 text-red-600'
                              : 'bg-orange-50 text-orange-700'
                          }`}
                        >
                          {withdrawalSubnote}
                        </p>
                      )}
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
