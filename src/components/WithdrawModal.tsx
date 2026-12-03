import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Globe,
  Lock,
  Phone,
  X,
  XCircle,
} from 'lucide-react';
import {
  MAX_DAILY_WITHDRAWALS,
  MIN_WITHDRAWAL_AMOUNT,
  WITHDRAWAL_COUNTRIES,
  WITHDRAWAL_FEE_RATE,
  WITHDRAWAL_OPERATORS_BY_COUNTRY,
  buildFullPhoneNumber,
  formatFCFA,
  formatReceptionPhone,
  formatXOF,
  getLomeDateKey,
  resolveWithdrawalDisplayData,
} from '../constants/config';
import { supabase } from '../lib/supabase';
import { writeLocalTransaction } from '../lib/transactions';
import { Profile, Transaction } from '../types';

const DAILY_LIMIT_REACHED_MESSAGE =
  "Limite atteinte : vous avez déjà fait vos 2 retraits du jour. Vous pourrez refaire un retrait demain.";

function isCountedWithdrawalStatus(tx: Transaction): boolean {
  const status = String(tx.status || '').toLowerCase().trim();
  if (status === 'rejected' || status === 'failed' || status === 'cancelled') {
    return false;
  }
  return status === 'pending' || status === 'completed' || status === 'approved';
}

interface WithdrawModalProps {
  isOpen: boolean;
  profile: Profile;
  transactions?: Transaction[];
  onClose: () => void;
  onGoToInvest: () => void;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
  onRefreshData: () => Promise<void>;
}

function formatWithdrawDateTime(isoDate: string): string {
  try {
    const d = new Date(isoDate);
    if (Number.isNaN(d.getTime())) return isoDate;
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    return `${day}/${month}/${year} à ${hours}:${minutes}`;
  } catch {
    return isoDate;
  }
}

function formatWithdrawPhoneShort(raw?: string | null): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '-';
  if (digits.length >= 8) {
    const tail = digits.slice(-8);
    return `${tail.slice(0, 2)} ${tail.slice(2, 4)} ${tail.slice(4, 6)} ${tail.slice(6, 8)}`;
  }
  return `+${digits}`;
}

export const WithdrawModal: React.FC<WithdrawModalProps> = ({
  isOpen,
  profile,
  transactions = [],
  onClose,
  onGoToInvest,
  onSuccess,
  onError,
  onRefreshData,
}) => {
  const [selectedCountryCode, setSelectedCountryCode] = useState<string>('');
  const [operator, setOperator] = useState<string>('');
  const [receivePhone, setReceivePhone] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submittedMessage, setSubmittedMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [serverDailyCount, setServerDailyCount] = useState<number | null>(null);
  const [serverLomeDate, setServerLomeDate] = useState<string | null>(null);
  const [savedQuickAccount, setSavedQuickAccount] = useState<{
    countryCode: string;
    countryName: string;
    flag: string;
    operator: string;
    phone: string;
  } | null>(null);

  const selectedCountry = useMemo(
    () => WITHDRAWAL_COUNTRIES.find((c) => c.code === selectedCountryCode) ?? null,
    [selectedCountryCode]
  );

  const availableOperators = useMemo(
    () => (selectedCountry ? WITHDRAWAL_OPERATORS_BY_COUNTRY[selectedCountry.code] ?? [] : []),
    [selectedCountry]
  );

  useEffect(() => {
    if (!isOpen) {
      setSelectedCountryCode('');
      setOperator('');
      setReceivePhone('');
      setAmountInput('');
      setFormError(null);
      setSubmittedMessage(null);
      return;
    }

    try {
      const savedRaw = localStorage.getItem(`pi_withdraw_account_${profile.id}`);
      if (!savedRaw) {
        setSavedQuickAccount(null);
        return;
      }
      const saved = JSON.parse(savedRaw) as {
        countryCode?: string;
        operator?: string;
        network?: string;
        phone?: string;
      };
      const matchedCountry = WITHDRAWAL_COUNTRIES.find((c) => c.code === saved.countryCode);
      const savedOp = String(saved.operator || saved.network || '').trim();
      const opsForCountry = matchedCountry
        ? WITHDRAWAL_OPERATORS_BY_COUNTRY[matchedCountry.code] ?? []
        : [];
      if (
        matchedCountry &&
        savedOp &&
        !/saspay/i.test(savedOp) &&
        opsForCountry.includes(savedOp) &&
        saved.phone
      ) {
        setSavedQuickAccount({
          countryCode: matchedCountry.code,
          countryName: matchedCountry.name,
          flag: matchedCountry.flag,
          operator: savedOp,
          phone: saved.phone,
        });
      } else {
        setSavedQuickAccount(null);
      }
    } catch {
      setSavedQuickAccount(null);
    }
  }, [isOpen, profile.id]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const syncServerDailyLimit = async () => {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const accessToken = sessionData.session?.access_token || '';
        if (accessToken) {
          const res = await fetch('/api/withdrawals/request', {
            method: 'GET',
            headers: {
              Accept: 'application/json',
              Authorization: `Bearer ${accessToken}`,
            },
          });
          if (res.ok) {
            const payload = (await res.json()) as {
              daily_count?: number;
              lome_date?: string;
            };
            if (!cancelled && typeof payload.daily_count === 'number') {
              setServerDailyCount(payload.daily_count);
              if (payload.lome_date) setServerLomeDate(payload.lome_date);
              return;
            }
          }
        }
      } catch {
        // Fallback vers RPC SQL ci-dessous
      }

      try {
        const { data: rpcStatus, error: rpcErr } = await supabase.rpc('get_today_withdrawal_count');
        if (!cancelled && !rpcErr && rpcStatus && typeof rpcStatus === 'object') {
          const obj = rpcStatus as { success?: boolean; count?: number; lome_date?: string };
          if (obj.success && typeof obj.count === 'number') {
            setServerDailyCount(obj.count);
            if (obj.lome_date) setServerLomeDate(obj.lome_date);
          }
        }
      } catch {
        // Ignorer si la fonction SQL n'est pas encore déployée
      }
    };

    void syncServerDailyLimit();
    return () => {
      cancelled = true;
    };
  }, [isOpen, transactions.length, profile.id]);

  const grossAmount = useMemo(() => {
    const parsed = Number(amountInput);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    return Math.floor(parsed);
  }, [amountInput]);

  const feeAmount = Math.round(grossAmount * WITHDRAWAL_FEE_RATE);
  const netAmount = Math.max(0, grossAmount - feeAmount);

  const walletBalance = Number(profile.wallet_balance ?? profile.balance ?? 0);
  const isVipUnlocked = Boolean(profile.has_purchased || profile.has_active_vip);
  const withdrawableBalance = isVipUnlocked
    ? walletBalance
    : Math.max(0, walletBalance - 1000);

  const userWithdrawals = useMemo(() => {
    return transactions
      .filter((tx) => {
        const t = String(tx.type || '').toLowerCase();
        return t === 'withdrawal' || t === 'retrait';
      })
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }, [transactions]);

  const localTodayWithdrawalsCount = useMemo(() => {
    const lomeToday = serverLomeDate || getLomeDateKey(new Date());
    return userWithdrawals.filter((w) => {
      if (!isCountedWithdrawalStatus(w)) return false;
      return getLomeDateKey(w.created_at) === lomeToday;
    }).length;
  }, [userWithdrawals, serverLomeDate]);

  const todayWithdrawalsCount =
    serverDailyCount !== null ? serverDailyCount : localTodayWithdrawalsCount;
  const isDailyLimitReached = todayWithdrawalsCount >= MAX_DAILY_WITHDRAWALS;

  const hasPendingWithdrawal = useMemo(
    () => userWithdrawals.some((w) => w.status === 'pending'),
    [userWithdrawals]
  );

  if (!isOpen) return null;

  const handleWithdrawal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    setSubmittedMessage(null);

    if (!isVipUnlocked) {
      const msg = 'Veuillez activer au moins un plan VIP avant de demander un retrait.';
      setFormError(msg);
      onError(msg);
      return;
    }

    if (isDailyLimitReached) {
      setFormError(DAILY_LIMIT_REACHED_MESSAGE);
      onError(DAILY_LIMIT_REACHED_MESSAGE);
      return;
    }

    if (hasPendingWithdrawal) {
      const msg =
        "Vous avez déjà un retrait en cours de traitement. Attendez sa validation avant d'en lancer un nouveau.";
      setFormError(msg);
      onError(msg);
      return;
    }

    if (!selectedCountry) {
      const msg = 'Veuillez choisir votre pays de réception.';
      setFormError(msg);
      onError(msg);
      return;
    }

    const chosenOperator = String(operator || '').trim();
    if (!chosenOperator || !availableOperators.includes(chosenOperator)) {
      const msg = 'Veuillez choisir votre moyen de paiement.';
      setFormError(msg);
      onError(msg);
      return;
    }

    const cleanDigits = receivePhone.replace(/\D/g, '');
    if (cleanDigits.length < 7) {
      const msg = 'Veuillez saisir un numéro de téléphone valide pour recevoir l’argent.';
      setFormError(msg);
      onError(msg);
      return;
    }

    if (grossAmount < MIN_WITHDRAWAL_AMOUNT) {
      const msg = 'Retrait minimum 1 000 FCFA';
      setFormError(msg);
      onError(msg);
      return;
    }

    if (grossAmount > withdrawableBalance) {
      const msg = 'Solde retirable insuffisant pour ce montant de retrait.';
      setFormError(msg);
      onError(msg);
      return;
    }

    const pays = selectedCountry.name;
    const operateur = chosenOperator;
    const methodePaiement = chosenOperator;
    const numeroReception = formatReceptionPhone(selectedCountry, cleanDigits);
    const fullReceivePhone = buildFullPhoneNumber(selectedCountry, cleanDigits);

    setSubmitting(true);
    try {
      let handledViaServer = false;

      // 1. Appel autoritaire côté serveur (/api/withdrawals/request) avec vérification Lomé + verrou anti double-clic
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        let accessToken = sessionData.session?.access_token || '';
        if (!accessToken) {
          const { data: refreshed } = await supabase.auth.refreshSession();
          accessToken = refreshed.session?.access_token || '';
        }

        if (accessToken) {
          const apiRes = await fetch('/api/withdrawals/request', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
              Authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify({
              amount: grossAmount,
              pays,
              operateur,
              methode_paiement: methodePaiement,
              numero_reception: numeroReception,
              method: methodePaiement,
              operator: operateur,
              withdrawal_method: methodePaiement,
              payment_method: methodePaiement,
              phone: numeroReception,
              country: pays,
            }),
          });

          if (apiRes.status !== 404) {
            handledViaServer = true;
            const apiData = (await apiRes.json().catch(() => null)) as {
              success?: boolean;
              code?: string;
              error?: string;
              daily_count?: number;
              lome_date?: string;
              transaction?: Transaction;
            } | null;

            if (typeof apiData?.daily_count === 'number') {
              setServerDailyCount(apiData.daily_count);
            }
            if (apiData?.lome_date) {
              setServerLomeDate(apiData.lome_date);
            }

            if (!apiRes.ok || !apiData?.success) {
              const msg =
                apiData?.code === 'daily_limit_reached'
                  ? DAILY_LIMIT_REACHED_MESSAGE
                  : apiData?.error || "Impossible d'envoyer la demande de retrait.";
              setFormError(msg);
              onError(msg);
              return;
            }

            if (apiData.transaction) {
              writeLocalTransaction(apiData.transaction);
            }
          }
        }
      } catch {
        // Repli ci-dessous si l'endpoint HTTP serveur est indisponible
      }

      if (!handledViaServer) {
        // 2. Appel atomique côté base via RPC sécurisé (verrouille le solde & vérifie la limite Lomé)
        let rpcRes = await supabase.rpc('request_manual_withdrawal', {
          p_amount: grossAmount,
          p_method: methodePaiement,
          p_phone: fullReceivePhone,
          p_country: pays,
          p_operateur: operateur,
          p_methode_paiement: methodePaiement,
          p_numero_reception: numeroReception,
        });

        if (
          rpcRes.error &&
          (rpcRes.error.code === '42883' ||
            rpcRes.error.code === 'PGRST202' ||
            rpcRes.error.message.toLowerCase().includes('could not find the function'))
        ) {
          rpcRes = await supabase.rpc('request_manual_withdrawal', {
            p_amount: grossAmount,
            p_method: methodePaiement,
            p_phone: fullReceivePhone,
            p_country: pays,
          });
        }

        const { data: rpcData, error: rpcError } = rpcRes;
        const rpcErrMsg = String(
          rpcError?.message || (rpcData as { error?: string } | null)?.error || ''
        );
        const rpcNeedsFallback =
          (rpcError &&
            (rpcError.code === '42883' ||
              rpcError.code === 'PGRST202' ||
              rpcError.message.toLowerCase().includes('does not exist') ||
              rpcError.message.toLowerCase().includes('could not find the function'))) ||
          /receipt_status|méthode de retrait invalide/i.test(rpcErrMsg);

        if (rpcError && !rpcNeedsFallback) {
          const msg = rpcError.message || "Impossible d'envoyer la demande de retrait.";
          setFormError(msg);
          onError(msg);
          return;
        }

        if (!rpcNeedsFallback && rpcData) {
          const resObj = rpcData as {
            success?: boolean;
            code?: string;
            error?: string;
            daily_count?: number;
            lome_date?: string;
            transaction?: Transaction;
          };

          if (typeof resObj.daily_count === 'number') {
            setServerDailyCount(resObj.daily_count);
          }
          if (resObj.lome_date) {
            setServerLomeDate(resObj.lome_date);
          }

          if (!resObj.success) {
            const msg =
              resObj.code === 'daily_limit_reached'
                ? DAILY_LIMIT_REACHED_MESSAGE
                : resObj.error || 'Retrait refusé.';
            setFormError(msg);
            onError(msg);
            return;
          }

          if (resObj.transaction) {
            writeLocalTransaction({
              ...resObj.transaction,
              pays,
              methode_paiement: methodePaiement,
              operateur,
              numero_reception: numeroReception,
            });
          }
        } else {
          // 3. Repli sécurisé avec vérification en base des retraits du jour (Africa/Lome)
          const lomeToday = getLomeDateKey(new Date());
          const { data: liveWithdrawals } = await supabase
            .from('transactions')
            .select('id, type, status, created_at')
            .eq('user_id', profile.id)
            .in('type', ['withdrawal', 'retrait']);

          const liveRows = Array.isArray(liveWithdrawals)
            ? (liveWithdrawals as Transaction[])
            : [];
          const liveTodayCount = liveRows.filter(
            (w) => isCountedWithdrawalStatus(w) && getLomeDateKey(w.created_at) === lomeToday
          ).length;

          if (liveTodayCount >= MAX_DAILY_WITHDRAWALS) {
            setServerDailyCount(liveTodayCount);
            setFormError(DAILY_LIMIT_REACHED_MESSAGE);
            onError(DAILY_LIMIT_REACHED_MESSAGE);
            return;
          }

          if (liveRows.some((w) => String(w.status || '').toLowerCase() === 'pending')) {
            const msg =
              "Vous avez déjà un retrait en cours de traitement. Attendez sa validation avant d'en lancer un nouveau.";
            setFormError(msg);
            onError(msg);
            return;
          }

          const newBalance = walletBalance - grossAmount;
          const { error: balanceError } = await supabase
            .from('profiles')
            .update({ wallet_balance: newBalance })
            .eq('id', profile.id)
            .gte('wallet_balance', grossAmount);

          if (balanceError) {
            const msg = balanceError.message || 'Impossible de bloquer le montant sur votre solde.';
            setFormError(msg);
            onError(msg);
            return;
          }

          const fallbackPayload: Record<string, unknown> = {
            user_id: profile.id,
            type: 'withdrawal',
            status: 'pending',
            amount: grossAmount,
            net_amount: netAmount,
            pays,
            methode_paiement: methodePaiement,
            operateur,
            numero_reception: numeroReception,
            phone_number: numeroReception,
            country: pays,
            payment_method: methodePaiement,
            operator: operateur,
            withdrawal_method: methodePaiement,
            title: `Retrait ${formatFCFA(grossAmount)} - ${methodePaiement} - ${pays} - En cours`,
            description: `Retrait ${formatFCFA(grossAmount)} - ${methodePaiement} (${pays}) - ${numeroReception} - En cours`,
          };

          let insertedTx: Transaction[] | null = null;
          let txError: { message: string } | null = null;

          for (let attempt = 0; attempt < 10; attempt++) {
            const res = await supabase.from('transactions').insert(fallbackPayload).select('*');
            if (!res.error) {
              insertedTx = (res.data ?? null) as Transaction[] | null;
              txError = null;
              break;
            }
            txError = { message: res.error.message };
            const colMatch = res.error.message.match(/Could not find the ['"]([a-zA-Z0-9_]+)['"] column/i);
            if (colMatch?.[1] && colMatch[1] in fallbackPayload) {
              delete fallbackPayload[colMatch[1]];
              continue;
            }
            break;
          }

          if (txError) {
            await supabase
              .from('profiles')
              .update({ wallet_balance: walletBalance })
              .eq('id', profile.id);
            const msg = txError.message || "Erreur lors de l'enregistrement du retrait.";
            setFormError(msg);
            onError(msg);
            return;
          }

          if (Array.isArray(insertedTx) && insertedTx[0]) {
            writeLocalTransaction({
              ...insertedTx[0],
              pays,
              methode_paiement: methodePaiement,
              operateur,
              numero_reception: numeroReception,
            });
          }
        }
      }

      await onRefreshData();
      const confirmMsg = 'Demande envoyée. Votre retrait est en cours.';
      setSubmittedMessage(confirmMsg);
      onSuccess(confirmMsg);
      setAmountInput('');
      setFormError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur lors du retrait.';
      setFormError(msg);
      onError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="withdraw-modal-title"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-5 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h2 id="withdraw-modal-title" className="text-lg font-extrabold text-gray-900 flex items-center gap-2">
            <ArrowUpRight className="w-5 h-5 text-[#5B2E91]" />
            Retrait
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-gray-500 hover:bg-gray-100"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Solde retirable */}
        <div className="rounded-2xl bg-[#F6F5FA] border border-gray-200 p-3.5 flex items-center justify-between">
          <span className="text-xs font-medium text-gray-600">Solde retirable</span>
          <span className="text-base font-extrabold font-mono-num text-[#5B2E91]">
            {formatFCFA(withdrawableBalance)}
          </span>
        </div>

        {/* Limite quotidienne de retraits (remise à zéro à 00:00 heure de Lomé) */}
        <div className="rounded-xl bg-[#F6F5FA] border border-gray-200/80 px-3.5 py-2 space-y-0.5">
          <p className="text-[11px] font-bold text-gray-800">
            Retraits aujourd&apos;hui : {todayWithdrawalsCount} / {MAX_DAILY_WITHDRAWALS}
          </p>
          <p
            className={`text-[11px] font-medium ${
              isDailyLimitReached ? 'text-red-600 font-semibold' : 'text-gray-500'
            }`}
          >
            {todayWithdrawalsCount === 0
              ? "Il vous reste 2 retraits aujourd'hui"
              : todayWithdrawalsCount === 1
              ? "Il vous reste 1 retrait aujourd'hui"
              : "Vous avez atteint la limite de 2 retraits pour aujourd'hui. Revenez demain."}
          </p>
        </div>

        {submittedMessage && (
          <div
            role="status"
            className="rounded-2xl bg-orange-50 border border-orange-300 px-3.5 py-3 text-xs font-bold text-orange-800 flex items-start gap-2.5"
          >
            <Clock className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" />
            <span>{submittedMessage}</span>
          </div>
        )}

        {!isVipUnlocked ? (
          <div className="rounded-2xl bg-[#F6F5FA] border border-amber-200 p-5 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-100 flex items-center justify-center mx-auto">
              <Lock className="w-6 h-6 text-[#F5A623]" />
            </div>
            <h3 className="text-base font-bold text-gray-900">Retrait verrouillé</h3>
            <p className="text-xs text-gray-600 leading-relaxed">
              Votre bonus de bienvenue de 1 000 FCFA et votre portefeuille deviennent retirables
              dès que vous activez au moins <span className="font-bold text-[#5B2E91]">1 plan VIP</span>.
            </p>
            <button
              type="button"
              onClick={() => {
                onClose();
                onGoToInvest();
              }}
              className="w-full min-h-[48px] rounded-xl bg-[#5B2E91] text-white font-bold text-sm hover:bg-[#4A227A] transition-colors"
            >
              Activer un Plan VIP maintenant
            </button>
          </div>
        ) : (
          <form onSubmit={handleWithdrawal} noValidate className="space-y-4">
            {hasPendingWithdrawal && !submittedMessage && (
              <div className="rounded-2xl bg-orange-50 border border-orange-300 px-3.5 py-3 text-xs font-bold text-orange-800 flex items-start gap-2">
                <Clock className="w-4 h-4 text-orange-600 shrink-0 mt-0.5" />
                <span>
                  Un retrait est actuellement <span className="text-orange-600 font-extrabold">En cours</span>.
                  Vous pourrez lancer un nouveau retrait dès que celui-ci sera validé ou refusé.
                </span>
              </div>
            )}

            {formError && (
              <div
                role="alert"
                className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-bold text-red-700 flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            {savedQuickAccount && (
              <button
                type="button"
                disabled={hasPendingWithdrawal || submitting}
                onClick={() => {
                  setSelectedCountryCode(savedQuickAccount.countryCode);
                  setOperator(savedQuickAccount.operator);
                  setReceivePhone(savedQuickAccount.phone);
                  if (formError) setFormError(null);
                }}
                className="w-full rounded-xl bg-purple-50 hover:bg-purple-100 border border-purple-200 px-3 py-2 text-left text-[11px] font-bold text-[#5B2E91] transition disabled:opacity-50"
              >
                Pré-remplir avec mon compte enregistré : {savedQuickAccount.flag}{' '}
                {savedQuickAccount.operator} ({savedQuickAccount.countryName}) ·{' '}
                {formatWithdrawPhoneShort(savedQuickAccount.phone)}
              </button>
            )}

            {/* 1. Pays de réception (obligatoire en premier) */}
            <div>
              <label
                htmlFor="withdraw-country"
                className="block text-xs font-semibold text-gray-700 mb-1.5"
              >
                1. Pays de réception
              </label>
              <div className="relative">
                <Globe className="w-4 h-4 text-[#5B2E91] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  id="withdraw-country"
                  required
                  disabled={hasPendingWithdrawal || submitting}
                  value={selectedCountryCode}
                  onChange={(e) => {
                    const nextCode = e.target.value;
                    setSelectedCountryCode(nextCode);
                    setOperator('');
                    if (formError) setFormError(null);
                  }}
                  className="w-full min-h-[48px] pl-10 pr-4 rounded-xl bg-[#F6F5FA] border border-gray-200 text-gray-900 text-sm font-medium focus:outline-none focus:border-[#5B2E91] disabled:opacity-60"
                >
                  <option value="">-- Choisir votre pays --</option>
                  {WITHDRAWAL_COUNTRIES.map((country) => (
                    <option key={country.code} value={country.code}>
                      {country.flag} {country.name} ({country.dialCode})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* 2. Moyen de paiement / Opérateur */}
            <div>
              <label
                htmlFor="withdraw-operator"
                className="block text-xs font-semibold text-gray-700 mb-1.5"
              >
                2. Moyen de paiement / Opérateur
              </label>
              <select
                id="withdraw-operator"
                required
                disabled={hasPendingWithdrawal || submitting || !selectedCountry}
                value={operator}
                onChange={(e) => {
                  setOperator(e.target.value);
                  if (formError) setFormError(null);
                }}
                className="w-full min-h-[48px] px-4 rounded-xl bg-[#F6F5FA] border border-gray-200 text-gray-900 text-sm font-medium focus:outline-none focus:border-[#5B2E91] disabled:opacity-60"
              >
                <option value="">
                  {selectedCountry
                    ? `-- Choisir votre moyen de paiement (${selectedCountry.name}) --`
                    : "-- Choisissez d'abord votre pays --"}
                </option>
                {availableOperators.map((op) => (
                  <option key={op} value={op}>
                    {op}
                  </option>
                ))}
              </select>
            </div>

            {/* 3. Numéro de téléphone pour recevoir l'argent */}
            <div>
              <label
                htmlFor="withdraw-phone"
                className="block text-xs font-semibold text-gray-700 mb-1.5"
              >
                3. Numéro de réception
              </label>
              <div className="flex items-stretch rounded-xl bg-[#F6F5FA] border border-gray-200 focus-within:border-[#5B2E91] overflow-hidden">
                <div className="px-3 flex items-center gap-1 bg-purple-50 border-r border-gray-200 text-xs font-mono-num font-bold text-[#5B2E91] shrink-0">
                  <span>{selectedCountry ? selectedCountry.flag : '🌍'}</span>
                  <span>{selectedCountry ? selectedCountry.dialCode : '+--'}</span>
                </div>
                <input
                  id="withdraw-phone"
                  type="tel"
                  inputMode="numeric"
                  required
                  disabled={hasPendingWithdrawal || submitting || !selectedCountry}
                  value={receivePhone}
                  onChange={(e) => {
                    setReceivePhone(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder={selectedCountry ? 'Ex: 90 00 00 00' : 'Choisissez un pays'}
                  className="w-full min-h-[48px] px-3 bg-transparent text-gray-900 placeholder-gray-400 text-sm font-mono-num focus:outline-none disabled:opacity-60"
                />
                <div className="pr-3 flex items-center text-gray-400">
                  <Phone className="w-4 h-4" />
                </div>
              </div>
            </div>

            {/* 4. Montant à retirer */}
            <div>
              <label
                htmlFor="withdraw-amount"
                className="block text-xs font-semibold text-gray-700 mb-1.5"
              >
                4. Montant à retirer (FCFA)
              </label>
              <input
                id="withdraw-amount"
                type="number"
                min={MIN_WITHDRAWAL_AMOUNT}
                max={withdrawableBalance}
                step="100"
                required
                disabled={hasPendingWithdrawal || submitting}
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="Ex: 5000"
                className={`w-full min-h-[48px] px-4 rounded-xl bg-[#F6F5FA] border text-gray-900 placeholder-gray-400 text-sm font-mono-num focus:outline-none disabled:opacity-60 ${
                  formError && grossAmount < MIN_WITHDRAWAL_AMOUNT
                    ? 'border-red-400 focus:border-red-500'
                    : 'border-gray-200 focus:border-[#5B2E91]'
                }`}
              />
              <p className="mt-1.5 text-[11px] font-semibold text-[#5B2E91]">
                Retrait minimum : 1 000 FCFA
              </p>
              <div className="mt-2 rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs font-semibold text-gray-800 font-mono-num">
                Frais (15%) : {formatXOF(feeAmount)} | Net à recevoir :{' '}
                <span className="text-[#15803D] font-extrabold">{formatFCFA(netAmount)}</span>
              </div>
            </div>

            {(!selectedCountry || !operator) && !hasPendingWithdrawal && !isDailyLimitReached && (
              <p className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                Veuillez sélectionner votre pays et votre moyen de paiement pour activer le retrait.
              </p>
            )}

            <div
              onClick={() => {
                if (isDailyLimitReached) {
                  setFormError(DAILY_LIMIT_REACHED_MESSAGE);
                  onError(DAILY_LIMIT_REACHED_MESSAGE);
                }
              }}
            >
              <button
                type="submit"
                disabled={
                  submitting ||
                  hasPendingWithdrawal ||
                  isDailyLimitReached ||
                  !selectedCountry ||
                  !operator
                }
                className={`w-full min-h-[50px] rounded-xl font-bold text-sm shadow-sm transition-colors ${
                  isDailyLimitReached || !selectedCountry || !operator
                    ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                    : 'bg-[#5B2E91] text-white hover:bg-[#4A227A] disabled:opacity-50 disabled:cursor-not-allowed'
                }`}
              >
                {submitting ? 'Envoi de la demande...' : 'Lancer le retrait'}
              </button>
            </div>
          </form>
        )}

        {/* Suivi en temps réel des retraits de l'utilisateur (Orange / Vert / Rouge) */}
        {userWithdrawals.length > 0 && (
          <div className="pt-3 border-t border-gray-100 space-y-2.5">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-gray-600">
              Suivi de mes retraits ({userWithdrawals.length})
            </h3>
            <div className="space-y-2">
              {userWithdrawals.slice(0, 6).map((w) => {
                const isReceived =
                  w.status === 'completed' || w.status === 'approved';
                const isRejected = w.status === 'rejected';
                const isPending = !isReceived && !isRejected;

                const statusBadge = isReceived ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-100 border border-emerald-300 text-[#15803D] text-[10px] font-extrabold shrink-0">
                    <CheckCircle2 className="w-3 h-3" />
                    Reçu
                  </span>
                ) : isRejected ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-red-50 border border-red-300 text-red-600 text-[10px] font-extrabold shrink-0">
                    <XCircle className="w-3 h-3" />
                    Refusé
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-orange-50 border border-orange-300 text-orange-600 text-[10px] font-extrabold shrink-0">
                    <Clock className="w-3 h-3" />
                    En cours
                  </span>
                );

                const statusLabel = isReceived
                  ? 'Reçu'
                  : isRejected
                  ? 'Refusé - Remboursé'
                  : 'En cours';

                const displayMeta = resolveWithdrawalDisplayData(w, profile);
                const metaParts = [
                  displayMeta.pays !== 'Non précisé' ? `${displayMeta.flag} ${displayMeta.pays}` : '',
                  displayMeta.methodePaiement !== 'Non précisé' ? displayMeta.methodePaiement : '',
                  displayMeta.rawReceptionPhone
                    ? formatWithdrawPhoneShort(displayMeta.rawReceptionPhone)
                    : '',
                ].filter(Boolean);

                const lineText = `Retrait ${formatFCFA(w.amount)}${
                  metaParts.length > 0 ? ` · ${metaParts.join(' · ')}` : ''
                } · ${statusLabel} · ${formatWithdrawDateTime(w.created_at)}`;

                return (
                  <div
                    key={w.id}
                    className={`rounded-xl p-3 border text-xs space-y-1 ${
                      isReceived
                        ? 'bg-emerald-50/60 border-emerald-200'
                        : isRejected
                        ? 'bg-red-50/60 border-red-200'
                        : 'bg-orange-50/70 border-orange-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-bold text-gray-900 leading-snug break-words">
                        {lineText}
                      </p>
                      {statusBadge}
                    </div>
                    {isPending && (
                      <p className="text-[11px] font-medium text-orange-700">
                        Montant bloqué · En cours de traitement
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
