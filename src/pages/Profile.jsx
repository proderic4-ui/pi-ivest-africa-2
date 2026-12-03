import React, { useCallback, useEffect, useState } from 'react';
import { ArrowUpRight, History, RefreshCw } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatXOF, resolveWithdrawalDisplayData } from '../constants/config';
import { ProfileTab } from '../components/ProfileTab';

function formatDateTimeFR(isoDate) {
  try {
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) return isoDate || '-';
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${day}/${month}/${year} ${hours}:${minutes}`;
  } catch {
    return isoDate || '-';
  }
}

/**
 * Composant autonome d'affichage de l'historique des retraits côté client
 * @param {{
 *   userId?: string,
 *   transactions?: any[],
 *   onRefresh?: (() => Promise<void>) | null,
 * }} props
 */
export function WithdrawalHistoryList({
  userId = '',
  transactions: externalTransactions = null,
  onRefresh = null,
}) {
  const [localTransactions, setLocalTransactions] = useState([]);
  const [loading, setLoading] = useState(!externalTransactions);

  const fetchWithdrawals = useCallback(async () => {
    if (!userId) return;
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('transactions')
        .select('*')
        .eq('user_id', userId)
        .eq('type', 'withdrawal')
        .order('created_at', { ascending: false });

      if (!error && data) {
        setLocalTransactions(data);
      }
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    if (externalTransactions) return;
    fetchWithdrawals();

    if (!userId) return;
    const channel = supabase
      .channel(`profile_withdrawals_${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'transactions',
          filter: `user_id=eq.${userId}`,
        },
        () => {
          fetchWithdrawals();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, externalTransactions, fetchWithdrawals]);

  const withdrawals = (externalTransactions || localTransactions).filter(
    (tx) => tx.type === 'withdrawal'
  );

  const handleRefreshClick = async () => {
    if (onRefresh) {
      await onRefresh();
    } else {
      await fetchWithdrawals();
    }
  };

  return (
    <section className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-purple-50 flex items-center justify-center text-[#5B2E91]">
            <History className="w-4 h-4" />
          </div>
          <h2 className="text-sm font-bold text-gray-900">Historique des retraits</h2>
        </div>

        <button
          type="button"
          onClick={handleRefreshClick}
          className="px-2.5 py-1.5 rounded-full bg-purple-50 hover:bg-purple-100 text-[#5B2E91] text-[11px] font-semibold flex items-center gap-1 transition"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          <span>Actualiser</span>
        </button>
      </div>

      {loading ? (
        <div className="rounded-xl bg-[#F9F8FD] p-6 text-center text-xs text-gray-500">
          Chargement de vos retraits...
        </div>
      ) : withdrawals.length === 0 ? (
        <div className="rounded-xl bg-[#F9F8FD] p-6 text-center space-y-2 border border-gray-100">
          <ArrowUpRight className="w-6 h-6 text-[#5B2E91]/60 mx-auto" />
          <p className="text-xs font-medium text-gray-500">
            Aucune demande de retrait enregistrée pour le moment.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {withdrawals.map((tx) => {
            const grossAmount = Number(tx.amount || 0);
            const netAmount =
              tx.net_amount !== null && tx.net_amount !== undefined
                ? Number(tx.net_amount)
                : Math.max(0, grossAmount - Math.round(grossAmount * 0.15));

            const isPending = tx.status === 'pending';
            const isRejected = tx.status === 'rejected';
            const isCompleted =
              tx.status === 'completed' ||
              tx.status === 'approved';

            let badgeLabel = 'Retrait en cours ⏳';
            let badgeClass = 'bg-amber-50 border border-amber-200 text-amber-700';
            let infoLine = `Demandé : ${formatXOF(grossAmount)} · Net à recevoir : ${formatXOF(netAmount)}`;
            let infoBgClass = 'bg-amber-50 text-amber-800';

            if (isCompleted) {
              badgeLabel = 'Retrait réussi ✅';
              badgeClass = 'bg-emerald-100 border border-emerald-300 text-[#15803D]';
              infoLine = `Montant reçu : ${formatXOF(netAmount)} sur votre compte Mobile Money`;
              infoBgClass = 'bg-emerald-50 text-[#15803D]';
            } else if (isRejected) {
              badgeLabel = 'Retrait rejeté (Fonds recrédités) ❌';
              badgeClass = 'bg-rose-50 border border-rose-200 text-rose-700';
              infoLine = `${formatXOF(grossAmount)} recrédités sur votre solde`;
              infoBgClass = 'bg-rose-50 text-rose-700';
            }

            return (
              <div
                key={tx.id}
                className="bg-[#F9F8FD] rounded-xl p-3.5 border border-gray-100 space-y-2"
              >
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-full bg-red-50 border border-red-100 flex items-center justify-center shrink-0">
                      <ArrowUpRight className="w-4 h-4 text-red-600" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-gray-900 truncate">
                        Retrait Mobile Money
                      </p>
                      {(() => {
                        const wMeta = resolveWithdrawalDisplayData(tx);
                        return (
                          <p className="text-[11px] text-gray-500 mt-0.5 tabular-nums">
                            {formatDateTimeFR(tx.created_at)}
                            {wMeta.pays !== 'Non précisé' ? ` · ${wMeta.flag} ${wMeta.pays}` : ''}
                            {wMeta.methodePaiement !== 'Non précisé'
                              ? ` · ${wMeta.methodePaiement}`
                              : ''}
                            {wMeta.rawReceptionPhone ? ` · ${wMeta.receptionPhone}` : ''}
                          </p>
                        );
                      })()}
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <p className="text-xs font-bold text-red-600 tabular-nums">
                      -{formatXOF(grossAmount)}
                    </p>
                    <span
                      className={`inline-block mt-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${badgeClass}`}
                    >
                      {badgeLabel}
                    </span>
                  </div>
                </div>

                {(isPending || isCompleted || isRejected) && (
                  <p className={`text-[11px] font-semibold px-2.5 py-1.5 rounded-lg ${infoBgClass}`}>
                    {infoLine}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/**
 * Page Profil complète avec historique des retraits temps réel
 * @param {{
 *   profile: any,
 *   transactions: any[],
 *   onOpenAdmin: () => void,
 *   onOpenRecharge: () => void,
 *   onOpenWithdraw: () => void,
 *   onRefreshData: () => Promise<void>,
 *   onLogout: () => Promise<void>,
 *   onNotify: (type: 'success' | 'error' | 'info', message: string) => void,
 * }} props
 */
export default function Profile(props) {
  return <ProfileTab {...props} />;
}
