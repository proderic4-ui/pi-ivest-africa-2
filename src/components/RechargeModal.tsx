import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  COUNTRIES,
  TELEGRAM_SUPPORT_URL,
  buildFullPhoneNumber,
  formatFCFA,
  formatXOF,
  isAdminPhone,
} from '../constants/config';
import { supabase } from '../lib/supabase';
import { Profile } from '../types';
import { DEPOSIT_PHONE_WARNING_TEXT } from './TopWarningBanner';

interface RechargeModalProps {
  isOpen: boolean;
  profile: Profile;
  onClose: () => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
  onRefreshData?: () => Promise<void>;
  onDepositConfirmed?: (
    creditedAmount: number,
    newBalance?: number | null,
    transactionId?: string | null
  ) => void;
}

const OPERATORS_BY_COUNTRY: Record<string, Array<{ code: string; label: string }>> = {
  TG: [
    { code: 'togocel', label: 'Yas / TMoney (Togocel)' },
    { code: 'moov_tg', label: 'Moov Money (Flooz)' },
  ],
  BJ: [
    { code: 'mtn_bj', label: 'MTN Mobile Money' },
    { code: 'moov_bj', label: 'Moov Money BJ' },
    { code: 'celtiis_bj', label: 'Celtiis Cash BJ' },
  ],
  CI: [
    { code: 'mtn_ci', label: 'MTN MoMo CI' },
    { code: 'moov_ci', label: 'Moov Money CI' },
    { code: 'orange_ci', label: 'Orange Money CI' },
    { code: 'wave_ci', label: 'Wave CI' },
  ],
  SN: [
    { code: 'orange_sn', label: 'Orange Money SN' },
    { code: 'freemoney_sn', label: 'Free Money SN' },
    { code: 'wizall_sn', label: 'Wizall SN' },
    { code: 'wave_sn', label: 'Wave SN' },
  ],
  BF: [
    { code: 'moov_bf', label: 'Moov Money BF' },
    { code: 'orange_bf', label: 'Orange Money BF' },
  ],
  ML: [
    { code: 'orange_ml', label: 'Orange Money ML' },
    { code: 'moov_ml', label: 'Moov Money ML' },
    { code: 'mobi_cash_ml', label: 'Mobi Cash ML' },
  ],
};

const SONARAPAY_COUNTRIES = COUNTRIES.filter((c) => ['BJ', 'TG', 'CI'].includes(c.code));

const SONARAPAY_OPERATORS_BY_COUNTRY: Record<string, Array<{ code: string; label: string }>> = {
  BJ: [
    { code: 'mtn_bj', label: 'MTN (Bénin)' },
    { code: 'moov_bj', label: 'Moov (Bénin)' },
  ],
  TG: [
    { code: 'mixx_tg', label: 'Mixx (Togo)' },
    { code: 'moov_tg', label: 'Moov (Togo)' },
  ],
  CI: [
    { code: 'mtn_ci', label: "MTN (Côte d'Ivoire)" },
    { code: 'moov_ci', label: "Moov (Côte d'Ivoire)" },
    { code: 'orange_ci', label: "Orange (Côte d'Ivoire)" },
    { code: 'wave_ci', label: "Wave (Côte d'Ivoire)" },
  ],
};

function stripCountryDialPrefix(countryCode: string, rawDigits: string): string {
  const country = COUNTRIES.find((c) => c.code === countryCode);
  if (!country) return rawDigits;
  if (rawDigits.startsWith(country.dialDigits) && rawDigits.length > country.dialDigits.length + 6) {
    return rawDigits.slice(country.dialDigits.length);
  }
  return rawDigits;
}

export function detectOperatorFromPhone(countryCode: string, rawPhone: string): string | null {
  const digits = stripCountryDialPrefix(countryCode, rawPhone.replace(/\D/g, ''));
  if (digits.length < 2) return null;

  switch (countryCode) {
    case 'TG': {
      const p2 = digits.slice(0, 2);
      if (['90', '91', '92', '93', '70', '71'].includes(p2)) return 'togocel';
      if (['96', '97', '98', '99', '78', '79'].includes(p2)) return 'moov_tg';
      return null;
    }
    case 'BJ': {
      // Numérotation Bénin à 10 chiffres commençant par 01
      const local = digits.startsWith('01') && digits.length >= 4 ? digits.slice(2) : digits;
      const p2 = local.slice(0, 2);
      if (['40', '41', '42', '46', '48', '49'].includes(p2)) return 'celtiis_bj';
      if (['50', '51', '52', '53', '54', '56', '57', '59', '61', '62', '66', '67', '69', '90', '91', '96', '97'].includes(p2)) {
        return 'mtn_bj';
      }
      if (['55', '58', '60', '63', '64', '65', '68', '94', '95', '98', '99'].includes(p2)) {
        return 'moov_bj';
      }
      return null;
    }
    case 'CI': {
      const p2 = digits.slice(0, 2);
      if (p2 === '01') return 'moov_ci';
      if (p2 === '05') return 'mtn_ci';
      if (p2 === '07') return 'orange_ci';
      return null;
    }
    case 'BF': {
      const p2 = digits.slice(0, 2);
      if (['01', '02', '03', '50', '51', '52', '53', '60', '61', '62', '63', '70', '71', '72', '73'].includes(p2)) {
        return 'moov_bf';
      }
      if (['05', '06', '07', '54', '55', '56', '57', '64', '65', '66', '67', '74', '75', '76', '77'].includes(p2)) {
        return 'orange_bf';
      }
      return null;
    }
    case 'ML': {
      const p2 = digits.slice(0, 2);
      if (['70', '71', '72', '73', '74', '75', '76', '77', '78', '79', '82', '83', '89', '90', '91', '92', '93', '94'].includes(p2)) {
        return 'orange_ml';
      }
      if (['60', '61', '62', '63', '64', '65', '66', '67', '68', '69', '98', '99'].includes(p2)) {
        return 'moov_ml';
      }
      return null;
    }
    case 'SN': {
      const p2 = digits.slice(0, 2);
      if (['77', '78'].includes(p2)) return 'orange_sn';
      if (p2 === '76') return 'freemoney_sn';
      return null;
    }
    default:
      return null;
  }
}

function generateIdempotencyUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function formatBackendErrorMessage(
  status: number,
  data: Record<string, unknown> | null,
  rawText: string
): string {
  if (data) {
    if (data.code === 'missing_saspay_secret_key') {
      return 'Clé SasPay manquante, vérifiez la configuration';
    }
    if (typeof data.error === 'string' && data.error.trim()) {
      return data.error.trim();
    }
    if (typeof data.message === 'string' && data.message.trim()) {
      return data.message.trim();
    }
    const detail = data.detail as Record<string, unknown> | string | undefined;
    if (typeof detail === 'string' && detail.trim()) {
      return detail.trim();
    }
    if (detail && typeof detail === 'object') {
      const nestedErr = detail.error as Record<string, unknown> | string | undefined;
      if (typeof nestedErr === 'string' && nestedErr.trim()) return nestedErr.trim();
      if (
        nestedErr &&
        typeof nestedErr === 'object' &&
        typeof nestedErr.detail === 'string' &&
        nestedErr.detail.trim()
      ) {
        return nestedErr.detail.trim();
      }
      if (nestedErr && typeof nestedErr === 'object' && typeof nestedErr.message === 'string') {
        return nestedErr.message;
      }
      if (typeof detail.message === 'string' && detail.message.trim()) {
        return detail.message.trim();
      }
    }
  }
  const cleanedRaw = rawText.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (cleanedRaw) {
    return `Erreur serveur (${status}) : ${cleanedRaw.slice(0, 220)}`;
  }
  return `Erreur serveur (HTTP ${status}) lors de l'initiation du paiement.`;
}

type PaymentFlowStep = 'form' | 'waiting' | 'success' | 'failed';

type PaymentProvider = 'saspay' | 'sonarapay';

export const RechargeModal: React.FC<RechargeModalProps> = ({
  isOpen,
  profile,
  onClose,
  onNotify,
  onRefreshData,
  onDepositConfirmed,
}) => {
  const defaultCountry = COUNTRIES.find((c) => c.code === 'TG') ?? COUNTRIES[3];

  const matchedUserCountry = useMemo(() => {
    const digits = String(profile.phone || '').replace(/\D/g, '');
    if (!digits || isAdminPhone(profile.phone)) return defaultCountry;
    return COUNTRIES.find((c) => digits.startsWith(c.dialDigits)) ?? defaultCountry;
  }, [profile.phone, defaultCountry]);

  const initialPhoneInput = useMemo(() => {
    if (!profile.phone || isAdminPhone(profile.phone)) return '';
    const digits = String(profile.phone).replace(/\D/g, '');
    return digits.startsWith(matchedUserCountry.dialDigits)
      ? digits.slice(matchedUserCountry.dialDigits.length)
      : digits;
  }, [profile.phone, matchedUserCountry.dialDigits]);

  const [mode, setMode] = useState<'mobile_money' | 'support'>('mobile_money');
  const [provider, setProvider] = useState<PaymentProvider>('saspay');
  const [step, setStep] = useState<PaymentFlowStep>('form');
  const [amount, setAmount] = useState<string>('5000');
  const [countryCode, setCountryCode] = useState<string>(matchedUserCountry.code);
  const [phoneInput, setPhoneInput] = useState<string>(initialPhoneInput);
  const [operatorCode, setOperatorCode] = useState<string>(
    () =>
      detectOperatorFromPhone(matchedUserCountry.code, initialPhoneInput) ||
      (OPERATORS_BY_COUNTRY[matchedUserCountry.code]?.[0]?.code ?? 'togocel')
  );
  const [autoDetectedOperator, setAutoDetectedOperator] = useState<boolean>(() =>
    Boolean(detectOperatorFromPhone(matchedUserCountry.code, initialPhoneInput))
  );

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [needsPrepaymentOtp, setNeedsPrepaymentOtp] = useState(false);
  const [prepaymentOtp, setPrepaymentOtp] = useState('');

  // État d'attente Direct Push (SASPay / SonaraPay)
  const [activeProvider, setActiveProvider] = useState<PaymentProvider>('saspay');
  const [activePaymentId, setActivePaymentId] = useState<string | null>(null);
  const [activeReference, setActiveReference] = useState<string | null>(null);
  const [sonaraPaymentUrl, setSonaraPaymentUrl] = useState<string>('');
  const [paidAmount, setPaidAmount] = useState<number>(0);
  const [pushInstructions, setPushInstructions] = useState<string>('');
  const [postOtpRequired, setPostOtpRequired] = useState(false);
  const [postOtpValue, setPostOtpValue] = useState('');
  const [confirmingOtp, setConfirmingOtp] = useState(false);
  const [verifyingNow, setVerifyingNow] = useState(false);
  const [pollCount, setPollCount] = useState(0);

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isCheckingRef = useRef(false);

  const availableCountries = useMemo(
    () => (provider === 'sonarapay' ? SONARAPAY_COUNTRIES : COUNTRIES),
    [provider]
  );

  const selectedCountry = useMemo(
    () => availableCountries.find((c) => c.code === countryCode) ?? defaultCountry,
    [availableCountries, countryCode, defaultCountry]
  );

  const availableOperators = useMemo(
    () =>
      provider === 'sonarapay'
        ? SONARAPAY_OPERATORS_BY_COUNTRY[countryCode] ?? SONARAPAY_OPERATORS_BY_COUNTRY.TG
        : OPERATORS_BY_COUNTRY[countryCode] ?? OPERATORS_BY_COUNTRY.TG,
    [provider, countryCode]
  );

  const selectedOperatorLabel = useMemo(
    () => availableOperators.find((op) => op.code === operatorCode)?.label || operatorCode,
    [availableOperators, operatorCode]
  );

  const clearPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    isCheckingRef.current = false;
  }, []);

  const getAccessToken = useCallback(async () => {
    const { data: sessionData } = await supabase.auth.getSession();
    let accessToken = sessionData.session?.access_token || '';
    if (!accessToken) {
      const { data: refreshed } = await supabase.auth.refreshSession();
      accessToken = refreshed.session?.access_token || '';
    }
    return accessToken;
  }, []);

  const resolveDetectedOperator = useCallback(
    (targetProvider: PaymentProvider, targetCountry: string, rawPhone: string): string | null => {
      const detected = detectOperatorFromPhone(targetCountry, rawPhone);
      if (!detected) return null;
      if (targetProvider === 'sonarapay') {
        const mapped = detected === 'togocel' ? 'mixx_tg' : detected;
        const allowed = SONARAPAY_OPERATORS_BY_COUNTRY[targetCountry] ?? [];
        return allowed.some((op) => op.code === mapped) ? mapped : null;
      }
      const allowed = OPERATORS_BY_COUNTRY[targetCountry] ?? [];
      return allowed.some((op) => op.code === detected) ? detected : null;
    },
    []
  );

  useEffect(() => {
    const exists = availableOperators.some((op) => op.code === operatorCode);
    if (!exists && availableOperators.length > 0) {
      const detected = resolveDetectedOperator(provider, countryCode, phoneInput);
      setOperatorCode(detected || availableOperators[0].code);
      setAutoDetectedOperator(Boolean(detected));
    }
  }, [availableOperators, operatorCode, provider, countryCode, phoneInput, resolveDetectedOperator]);

  useEffect(() => {
    if (!isOpen) {
      clearPolling();
      setStep('form');
      setErrorMessage(null);
      setActivePaymentId(null);
      setActiveReference(null);
      setSonaraPaymentUrl('');
      setNeedsPrepaymentOtp(false);
      setPrepaymentOtp('');
      setPostOtpRequired(false);
      setPostOtpValue('');
      setPushInstructions('');
      setPollCount(0);
    } else {
      setErrorMessage(null);
    }
  }, [isOpen, clearPolling]);

  useEffect(() => {
    return () => {
      clearPolling();
    };
  }, [clearPolling]);

  const handleProviderChange = (nextProvider: PaymentProvider) => {
    setProvider(nextProvider);
    setErrorMessage(null);
    setNeedsPrepaymentOtp(false);
    setPrepaymentOtp('');

    const nextCountry =
      nextProvider === 'sonarapay' && !['BJ', 'TG', 'CI'].includes(countryCode)
        ? 'TG'
        : countryCode;
    if (nextCountry !== countryCode) {
      setCountryCode(nextCountry);
    }

    const detected = resolveDetectedOperator(nextProvider, nextCountry, phoneInput);
    const list =
      nextProvider === 'sonarapay'
        ? SONARAPAY_OPERATORS_BY_COUNTRY[nextCountry] ?? SONARAPAY_OPERATORS_BY_COUNTRY.TG
        : OPERATORS_BY_COUNTRY[nextCountry] ?? OPERATORS_BY_COUNTRY.TG;
    setOperatorCode(detected || list[0]?.code || (nextProvider === 'sonarapay' ? 'mixx_tg' : 'togocel'));
    setAutoDetectedOperator(Boolean(detected));
  };

  const handlePhoneChange = (nextValue: string) => {
    setPhoneInput(nextValue);
    const detected = resolveDetectedOperator(provider, countryCode, nextValue);
    if (detected) {
      setOperatorCode(detected);
      setAutoDetectedOperator(true);
    } else {
      setAutoDetectedOperator(false);
    }
  };

  const handleCountryChange = (nextCountry: string) => {
    setCountryCode(nextCountry);
    setNeedsPrepaymentOtp(false);
    setPrepaymentOtp('');
    const detected = resolveDetectedOperator(provider, nextCountry, phoneInput);
    const list =
      provider === 'sonarapay'
        ? SONARAPAY_OPERATORS_BY_COUNTRY[nextCountry] ?? SONARAPAY_OPERATORS_BY_COUNTRY.TG
        : OPERATORS_BY_COUNTRY[nextCountry] ?? OPERATORS_BY_COUNTRY.TG;
    const fallbackOp = list[0]?.code ?? (provider === 'sonarapay' ? 'mixx_tg' : 'togocel');
    setOperatorCode(detected || fallbackOp);
    setAutoDetectedOperator(Boolean(detected));
  };

  const handleConfirmSuccess = useCallback(
    async (
      creditedAmount: number,
      newBalance?: number | null,
      transactionId?: string | null
    ) => {
      clearPolling();
      const finalAmt = Math.max(0, Math.round(Number(creditedAmount || amount || 0)));
      setPaidAmount(finalAmt);
      setStep('success');
      if (onDepositConfirmed) {
        onDepositConfirmed(finalAmt, newBalance ?? null, transactionId ?? activePaymentId);
      }
      if (onRefreshData) {
        void onRefreshData();
      }
      onNotify('success', `Dépôt reçu : + ${formatFCFA(finalAmt)}`);
    },
    [activePaymentId, amount, clearPolling, onDepositConfirmed, onNotify, onRefreshData]
  );

  const checkDirectPaymentStatus = useCallback(
    async (refOrId: string, isManual = false) => {
      if (!refOrId || isCheckingRef.current) return;
      isCheckingRef.current = true;
      if (isManual) setVerifyingNow(true);

      try {
        const accessToken = await getAccessToken();
        const headers: Record<string, string> = {
          Accept: 'application/json',
        };
        if (accessToken) {
          headers.Authorization = `Bearer ${accessToken}`;
        }

        const params = new URLSearchParams({ reference: refOrId });
        if (activePaymentId) {
          params.set('transaction_id', activePaymentId);
        }

        const res = await fetch(`/api/check-deposit?${params.toString()}`, {
          method: 'GET',
          headers,
        });

        const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        if (res.ok && data) {
          const nextStatus = String(data.status || 'pending').toLowerCase();
          const isPaid =
            Boolean(data.paid) ||
            ['success', 'validé', 'valide', 'completed', 'paid', 'approved'].includes(nextStatus);

          if (isPaid) {
            const finalAmt = Number(data.credited_amount || data.amount || amount || 0);
            const newBalance =
              data.new_balance !== undefined && data.new_balance !== null
                ? Number(data.new_balance)
                : null;
            const txId = typeof data.transaction_id === 'string' ? data.transaction_id : null;
            await handleConfirmSuccess(finalAmt, newBalance, txId);
            return;
          }

          if (['failed', 'rejected', 'cancelled', 'expired'].includes(nextStatus)) {
            clearPolling();
            setStep('failed');
            onNotify('error', 'Paiement annulé / expiré, réessayez');
            return;
          }

          if (isManual) {
            onNotify('info', 'Paiement toujours en attente de confirmation opérateur.');
          }
          return;
        }

        // Repli lecture directe Supabase en cas d'indisponibilité API
        const { data: txRow, error: txErr } = await supabase
          .from('transactions')
          .select('id, status, amount')
          .or(
            `receipt_ref.eq.${refOrId},id.eq.${activePaymentId || '00000000-0000-0000-0000-000000000000'}`
          )
          .limit(1)
          .maybeSingle();

        if (txErr) {
          if (isManual) {
            onNotify('error', txErr.message || 'Impossible de vérifier le dépôt.');
          }
          return;
        }

        const fallbackStatus = String(txRow?.status || 'pending').toLowerCase();
        if (['success', 'validé', 'valide', 'completed', 'paid', 'approved'].includes(fallbackStatus)) {
          await handleConfirmSuccess(Number(txRow?.amount || amount || 0), null, txRow?.id || null);
        } else if (['failed', 'rejected', 'cancelled', 'expired'].includes(fallbackStatus)) {
          clearPolling();
          setStep('failed');
          onNotify('error', 'Paiement annulé / expiré, réessayez');
        }
      } catch {
        // Ignorer les erreurs réseau transitoires pendant le polling
      } finally {
        isCheckingRef.current = false;
        if (isManual) setVerifyingNow(false);
      }
    },
    [activePaymentId, amount, clearPolling, getAccessToken, handleConfirmSuccess, onNotify]
  );

  // Polling automatique toutes les 5 secondes pendant 3 minutes (36 vérifications)
  useEffect(() => {
    const pollingRef = activeReference || activePaymentId;
    if (!isOpen || step !== 'waiting' || !pollingRef) {
      clearPolling();
      return;
    }

    setPollCount(0);
    const MAX_POLLS = 12; // 2 minutes (12 * 10s)
    let ticks = 0;

    pollTimerRef.current = setInterval(() => {
      ticks += 1;
      setPollCount(ticks);
      if (ticks >= MAX_POLLS) {
        clearPolling();
        setStep('failed');
        onNotify('error', 'Paiement annulé / expiré, réessayez');
        return;
      }
      void checkDirectPaymentStatus(pollingRef, false);
    }, 10000);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && pollingRef) {
        void checkDirectPaymentStatus(pollingRef, false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      clearPolling();
    };
  }, [isOpen, step, activeReference, activePaymentId, checkDirectPaymentStatus, clearPolling, onNotify]);

  const handlePayNow = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const rawNum = Number(String(amount).trim());
    if (!Number.isFinite(rawNum) || rawNum < 2000) {
      const msg = 'Le dépôt minimum est de 2 000 FCFA';
      setErrorMessage(msg);
      onNotify('error', msg);
      return;
    }
    if (rawNum > 1000000) {
      const msg = 'Le dépôt maximum est de 1 000 000 FCFA';
      setErrorMessage(msg);
      onNotify('error', msg);
      return;
    }
    if (!Number.isInteger(rawNum) || rawNum % 100 !== 0) {
      const msg = 'Veuillez entrer un montant multiple de 100';
      setErrorMessage(msg);
      onNotify('error', msg);
      return;
    }
    const numericAmount = rawNum;

    const fullPhoneDigits = buildFullPhoneNumber(selectedCountry, phoneInput).replace(/\D/g, '');
    if (!fullPhoneDigits || fullPhoneDigits.length < 8) {
      const msg = 'Veuillez saisir un numéro Mobile Money valide.';
      setErrorMessage(msg);
      onNotify('error', msg);
      return;
    }

    if (provider === 'saspay' && needsPrepaymentOtp && !prepaymentOtp.trim()) {
      const msg = 'Veuillez saisir le code OTP généré sur votre téléphone.';
      setErrorMessage(msg);
      onNotify('error', msg);
      return;
    }

    setSubmitting(true);

    try {
      const accessToken = await getAccessToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }

      if (provider === 'sonarapay') {
        const response = await fetch('/api/sonarapay/create', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            amount: numericAmount,
            countryCode,
            operatorId: operatorCode,
            customerPhone: `+${fullPhoneDigits}`,
            customerName: profile.full_name || profile.name || 'Client Pi Invest',
            reference: `commande-${Date.now()}-${generateIdempotencyUuid().slice(0, 8)}`,
          }),
        });

        const rawText = await response.text().catch(() => '');
        let data: Record<string, unknown> | null = null;
        if (rawText) {
          try {
            data = JSON.parse(rawText) as Record<string, unknown>;
          } catch {
            data = null;
          }
        }

        if (!response.ok) {
          const realBackendError = formatBackendErrorMessage(response.status, data, rawText);
          setErrorMessage(realBackendError);
          onNotify('error', realBackendError);
          return;
        }

        const txId = typeof data?.transaction_id === 'string' ? data.transaction_id : '';
        const sonaraRef =
          typeof data?.reference === 'string' && data.reference.trim()
            ? data.reference.trim()
            : txId;
        if (!txId && !sonaraRef) {
          const msg = 'Réponse SonaraPay incomplète : transaction introuvable.';
          setErrorMessage(msg);
          onNotify('error', msg);
          return;
        }

        setActiveProvider('sonarapay');
        setActivePaymentId(txId || sonaraRef);
        setActiveReference(sonaraRef);
        setSonaraPaymentUrl(typeof data?.payment_url === 'string' ? data.payment_url : '');
        setPushInstructions(typeof data?.instructions === 'string' ? data.instructions : '');
        setPostOtpRequired(false);
        setPostOtpValue('');
        setStep('waiting');
        if (onRefreshData) {
          void onRefreshData();
        }
        onNotify('info', 'Paiement SonaraPay initié. Confirmez la transaction sur votre téléphone.');
        return;
      }

      const response = await fetch('/api/saspay/direct-pay', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          amount: numericAmount,
          currency: 'XOF',
          country: countryCode,
          operator: operatorCode,
          phone: `+${fullPhoneDigits}`,
          otp: needsPrepaymentOtp ? prepaymentOtp.trim() : undefined,
          idempotency_key: generateIdempotencyUuid(),
          user_id: profile.id,
          plan_id: null,
        }),
      });

      const rawText = await response.text().catch(() => '');
      let data: Record<string, unknown> | null = null;
      if (rawText) {
        try {
          data = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          data = null;
        }
      }

      if (!response.ok) {
        const realBackendError = formatBackendErrorMessage(response.status, data, rawText);
        setErrorMessage(realBackendError);
        onNotify('error', realBackendError);
        return;
      }

      // Cas 1 : opérateur/pays nécessitant un OTP pré-paiement (ex. Orange Money CI/BF #144*82#)
      if (data?.needs_otp) {
        setNeedsPrepaymentOtp(true);
        const otpMsg =
          (typeof data.message === 'string' && data.message) ||
          'Composez le code USSD pour générer un OTP et saisissez-le ci-dessous.';
        setErrorMessage(otpMsg);
        onNotify('info', otpMsg);
        return;
      }

      // Cas 2 : SasPay Direct indisponible pour cet opérateur (jamais de redirection checkout.saspay.me)
      if (data?.direct_unavailable) {
        const msg =
          (typeof data.error === 'string' && data.error) ||
          "Le paiement direct n'est pas disponible pour cet opérateur. Utilisez Via Support.";
        setErrorMessage(msg);
        onNotify('info', msg);
        return;
      }

      const paymentId = typeof data?.payment_id === 'string' ? data.payment_id : '';
      const saspayRef =
        typeof data?.reference === 'string' && data.reference.trim()
          ? data.reference.trim()
          : paymentId;
      if (!paymentId) {
        const msg = 'Réponse serveur incomplète : identifiant de paiement manquant.';
        setErrorMessage(msg);
        onNotify('error', msg);
        return;
      }

      // Push USSD envoyé directement sur le téléphone de l'utilisateur
      setActiveProvider('saspay');
      setSonaraPaymentUrl('');
      setActivePaymentId(paymentId);
      setActiveReference(saspayRef);
      setPushInstructions(typeof data?.instructions === 'string' ? data.instructions : '');
      setPostOtpRequired(Boolean(data?.otp_required));
      setPostOtpValue('');
      setNeedsPrepaymentOtp(false);
      setPrepaymentOtp('');
      setStep('waiting');
      onNotify('info', 'Vérifiez votre téléphone et validez avec votre code secret.');
    } catch (err) {
      const realErr =
        err instanceof Error && err.message
          ? `Erreur réseau : ${err.message}`
          : 'Impossible de contacter le serveur de paiement.';
      setErrorMessage(realErr);
      onNotify('error', realErr);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmPostOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePaymentId || !postOtpValue.trim()) return;
    setConfirmingOtp(true);
    try {
      const accessToken = await getAccessToken();
      const res = await fetch('/api/saspay/confirm-otp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({
          payment_id: activePaymentId,
          otp: postOtpValue.trim(),
        }),
      });
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok) {
        onNotify('error', formatBackendErrorMessage(res.status, data, ''));
        return;
      }
      const nextStatus = String(data?.status || 'pending').toLowerCase();
      if (['paid', 'success', 'validé', 'completed'].includes(nextStatus)) {
        const finalAmt = Math.floor(Number(data?.credited_amount || data?.amount || amount || 0));
        const newBalance =
          data?.new_balance !== undefined && data?.new_balance !== null
            ? Number(data.new_balance)
            : null;
        await handleConfirmSuccess(finalAmt, newBalance, activePaymentId);
      } else if (nextStatus === 'failed') {
        clearPolling();
        setStep('failed');
        onNotify('error', 'Paiement annulé / expiré, réessayez');
      } else {
        setPostOtpRequired(false);
        onNotify('info', 'Code OTP transmis, vérification automatique en cours...');
      }
    } finally {
      setConfirmingOtp(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="recharge-modal-title"
    >
      <div className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white p-5 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <h3
            id="recharge-modal-title"
            className="text-lg font-bold text-gray-900 flex items-center gap-2"
          >
            <Wallet className="w-5 h-5 text-[#5B2E91]" />
            Recharger votre compte
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-gray-500 hover:bg-gray-100"
            aria-label="Fermer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sélecteur : Paiement Mobile Money Direct vs Support */}
        <div className="grid grid-cols-2 gap-2 p-1 rounded-2xl bg-[#F6F5FA] border border-gray-200/80">
          <button
            type="button"
            onClick={() => {
              setMode('mobile_money');
              setErrorMessage(null);
            }}
            className={`py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition ${
              mode === 'mobile_money'
                ? 'bg-[#5B2E91] text-white shadow-sm'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>Mobile Money</span>
          </button>

          <button
            type="button"
            onClick={() => {
              clearPolling();
              setMode('support');
              setErrorMessage(null);
            }}
            className={`py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition ${
              mode === 'support'
                ? 'bg-[#5B2E91] text-white shadow-sm'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            <span>Via Support</span>
          </button>
        </div>

        {mode === 'support' ? (
          <div className="space-y-4">
            <div className="rounded-2xl bg-[#F6F5FA] border border-purple-100 p-5 text-center space-y-4">
              <p className="leading-relaxed text-xs text-gray-600">
                Besoin d&apos;assistance ou d&apos;une recharge manuelle ? Contactez directement
                notre équipe officielle sur Telegram.
              </p>

              <div
                role="note"
                className="rounded-xl bg-yellow-50 border-2 border-yellow-400 p-3 text-xs font-bold text-yellow-950 text-left leading-snug"
              >
                {DEPOSIT_PHONE_WARNING_TEXT}
              </div>

              <a
                href={TELEGRAM_SUPPORT_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[50px] px-4 rounded-2xl bg-[#0088cc] hover:bg-[#0077b5] text-white font-bold text-sm flex items-center justify-center gap-2.5 shadow-lg shadow-[#0088cc]/25 transition active:scale-[0.98]"
              >
                <Send className="w-4 h-4 shrink-0" />
                <span>Contacter le Support pour recharger</span>
              </a>
            </div>
          </div>
        ) : step === 'waiting' ? (
          <div className="py-4 space-y-4 text-center">
            <div className="w-16 h-16 rounded-2xl bg-purple-100 text-[#5B2E91] flex items-center justify-center mx-auto shadow-sm">
              <Loader2 className="w-8 h-8 animate-spin" />
            </div>

            <div className="space-y-1.5 px-2">
              <h4 className="text-base font-extrabold text-gray-900">
                En attente de confirmation...
              </h4>
              <p className="text-xs font-semibold text-[#5B2E91] leading-relaxed">
                En attente de confirmation... Restez sur cette page, votre solde va se mettre à jour tout seul.
              </p>
              {pushInstructions && (
                <p className="text-[11px] text-gray-600 bg-[#F6F5FA] border border-gray-200 rounded-xl p-2.5">
                  {pushInstructions}
                </p>
              )}
            </div>

            <div className="rounded-2xl bg-[#F6F5FA] border border-purple-100 p-3.5 text-left space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-gray-500">Montant</span>
                <span className="font-mono-num font-black text-gray-900">
                  {formatXOF(Math.floor(Number(amount) || 0))}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-500">Opérateur</span>
                <span className="font-bold text-gray-800">{selectedOperatorLabel}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-500">Numéro</span>
                <span className="font-mono-num font-bold text-gray-800">
                  {selectedCountry.dialCode} {phoneInput}
                </span>
              </div>
            </div>

            {activeProvider === 'sonarapay' && sonaraPaymentUrl && (
              <a
                href={sonaraPaymentUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[46px] px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#2D124D] font-extrabold text-xs flex items-center justify-center gap-2 shadow-sm transition"
              >
                <span>Finaliser le paiement sur SonaraPay</span>
              </a>
            )}

            {postOtpRequired && (
              <form onSubmit={handleConfirmPostOtp} className="space-y-2 text-left">
                <label className="block text-xs font-semibold text-gray-700">
                  Code OTP reçu par SMS
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    value={postOtpValue}
                    onChange={(e) => setPostOtpValue(e.target.value)}
                    placeholder="Entrez le code OTP"
                    className="flex-1 min-h-[44px] px-3 rounded-xl bg-[#F6F5FA] border border-gray-200 text-sm font-mono-num font-bold text-gray-900 focus:outline-none focus:border-[#5B2E91]"
                  />
                  <button
                    type="submit"
                    disabled={confirmingOtp || !postOtpValue.trim()}
                    className="px-4 min-h-[44px] rounded-xl bg-[#5B2E91] text-white text-xs font-bold disabled:opacity-50"
                  >
                    {confirmingOtp ? 'Envoi...' : 'Valider'}
                  </button>
                </div>
              </form>
            )}

            <p className="text-[11px] text-gray-400">
              Vérification automatique toutes les 10 secondes pendant 2 minutes ({Math.min(12, pollCount)}/12)
            </p>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  const targetRef = activeReference || activePaymentId;
                  if (targetRef) void checkDirectPaymentStatus(targetRef, true);
                }}
                disabled={verifyingNow}
                className="min-h-[44px] rounded-xl bg-[#5B2E91] text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                {verifyingNow ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>J&apos;ai payé, vérifier</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  clearPolling();
                  setStep('form');
                  setActivePaymentId(null);
                  setActiveReference(null);
                }}
                className="min-h-[44px] rounded-xl bg-gray-100 text-gray-700 text-xs font-bold hover:bg-gray-200"
              >
                Annuler
              </button>
            </div>
          </div>
        ) : step === 'success' ? (
          <div className="py-5 space-y-4 text-center">
            <div className="w-16 h-16 rounded-2xl bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-9 h-9" />
            </div>
            <div className="space-y-2 px-2">
              <div className="inline-flex items-center justify-center px-4 py-2 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-extrabold text-sm">
                Dépôt reçu : + {formatFCFA(paidAmount || Math.floor(Number(amount) || 0))}
              </div>
              <p className="text-xs text-gray-600">
                Votre solde a été crédité automatiquement sans rechargement de page.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[48px] rounded-2xl bg-[#5B2E91] text-white font-bold text-sm"
            >
              Terminer
            </button>
          </div>
        ) : step === 'failed' ? (
          <div className="py-5 space-y-4 text-center">
            <div className="w-16 h-16 rounded-2xl bg-red-100 text-red-600 flex items-center justify-center mx-auto">
              <XCircle className="w-9 h-9" />
            </div>
            <div className="space-y-1 px-2">
              <h4 className="text-base font-extrabold text-red-700">
                Paiement annulé / expiré, réessayez
              </h4>
              <p className="text-xs text-gray-500">
                La validation sur votre téléphone n&apos;a pas abouti ou a expiré. Aucun montant
                n&apos;a été ajouté.
              </p>
            </div>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  setStep('form');
                  setActivePaymentId(null);
                  setActiveReference(null);
                  setErrorMessage(null);
                }}
                className="w-full min-h-[46px] rounded-2xl bg-[#5B2E91] text-white font-bold text-sm"
              >
                Réessayer
              </button>
              <button
                type="button"
                onClick={() => setMode('support')}
                className="w-full min-h-[44px] rounded-2xl bg-[#F6F5FA] border border-gray-200 text-xs font-bold text-gray-700"
              >
                Recharger Via Support
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handlePayNow} noValidate className="space-y-3.5">
            {/* Choix du moyen de paiement : SASPay / SonaraPay */}
            <div>
              <p className="text-xs font-semibold text-gray-700 mb-1.5">
                Moyen de paiement
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleProviderChange('saspay')}
                  className={`min-h-[44px] px-3 rounded-xl text-xs font-extrabold border transition flex items-center justify-center gap-1.5 ${
                    provider === 'saspay'
                      ? 'bg-[#5B2E91] text-white border-[#5B2E91] shadow-sm'
                      : 'bg-[#F6F5FA] text-gray-700 border-gray-200 hover:border-[#5B2E91]/40'
                  }`}
                >
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>SASPay</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleProviderChange('sonarapay')}
                  className={`min-h-[44px] px-3 rounded-xl text-xs font-extrabold border transition flex items-center justify-center gap-1.5 ${
                    provider === 'sonarapay'
                      ? 'bg-[#5B2E91] text-white border-[#5B2E91] shadow-sm'
                      : 'bg-[#F6F5FA] text-gray-700 border-gray-200 hover:border-[#5B2E91]/40'
                  }`}
                >
                  <Wallet className="w-4 h-4 shrink-0" />
                  <span>SonaraPay</span>
                </button>
              </div>
            </div>

            {/* Bannière du fournisseur actif */}
            <div className="rounded-2xl bg-gradient-to-r from-[#5B2E91] to-[#3B1B63] text-white px-4 py-3 flex items-center justify-between gap-3 border border-amber-400/40 shadow-sm">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5 text-amber-300" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-extrabold tracking-tight text-white">
                    {provider === 'sonarapay' ? 'Paiement ' : 'Paiement direct '}
                    <span className="text-amber-300">
                      {provider === 'sonarapay' ? 'SonaraPay' : 'SASPay'}
                    </span>
                  </p>
                  <p className="text-[11px] text-purple-100/90 leading-snug">
                    {provider === 'sonarapay'
                      ? 'Bénin, Togo & Côte d’Ivoire (MTN, Moov, Orange, Wave, Mixx)'
                      : 'Confirmation directe par code secret sur votre téléphone'}
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-lg bg-amber-400 text-[#2D124D] text-[11px] font-black tracking-wide shrink-0">
                {provider === 'sonarapay' ? 'SonaraPay' : 'Direct'}
              </span>
            </div>

            {errorMessage && (
              <div
                role="alert"
                className="rounded-2xl bg-red-50 border border-red-200 p-3.5 text-xs text-red-800 flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <div className="space-y-1.5 min-w-0">
                  <p className="font-bold text-red-900 break-words">{errorMessage}</p>
                  <button
                    type="button"
                    onClick={() => setMode('support')}
                    className="text-[11px] font-bold text-[#5B2E91] underline"
                  >
                    Passer par Via Support
                  </button>
                </div>
              </div>
            )}

            {/* Montant à recharger */}
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Montant à recharger (minimum 2 000 FCFA · palier de 100 FCFA)
              </label>
              <input
                type="number"
                min={2000}
                max={1000000}
                step={100}
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setErrorMessage(null);
                }}
                className="w-full min-h-[46px] px-4 rounded-xl bg-[#F6F5FA] border border-gray-200 text-sm font-mono-num font-bold text-gray-900 focus:outline-none focus:border-[#5B2E91]"
              />
              <div className="grid grid-cols-3 gap-1.5 mt-2">
                {[2000, 5000, 10000, 20000, 50000, 100000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setAmount(String(preset));
                      setErrorMessage(null);
                    }}
                    className={`py-2 rounded-lg text-[11px] font-bold font-mono-num border transition ${
                      Number(amount) === preset
                        ? 'bg-[#5B2E91] text-white border-[#5B2E91]'
                        : 'bg-[#F6F5FA] text-gray-700 border-gray-200'
                    }`}
                  >
                    {new Intl.NumberFormat('fr-FR').format(preset)}
                  </button>
                ))}
              </div>
            </div>

            {/* Pays */}
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">Pays</label>
              <select
                value={selectedCountry.code}
                onChange={(e) => handleCountryChange(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#F6F5FA] border border-gray-200 text-xs font-semibold text-gray-900 focus:outline-none focus:border-[#5B2E91]"
              >
                {availableCountries.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.flag} {c.name} ({c.dialCode})
                  </option>
                ))}
              </select>
            </div>

            {/* Numéro de téléphone */}
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Numéro de téléphone
              </label>
              <div className="flex items-stretch rounded-xl bg-[#F6F5FA] border border-gray-200 overflow-hidden focus-within:border-[#5B2E91]">
                <span className="px-3 flex items-center bg-purple-50 border-r border-gray-200 text-xs font-mono-num font-bold text-[#5B2E91]">
                  {selectedCountry.flag} {selectedCountry.dialCode}
                </span>
                <input
                  type="tel"
                  inputMode="numeric"
                  value={phoneInput}
                  onChange={(e) => handlePhoneChange(e.target.value)}
                  placeholder="Entrez votre numéro Mobile Money"
                  className="w-full min-h-[44px] px-3 bg-transparent text-sm font-mono-num text-gray-900 focus:outline-none"
                />
              </div>
            </div>

            {/* Opérateur Mobile Money (déduit du préfixe + choix compact) */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-gray-700">
                  Opérateur Mobile Money
                </label>
                {autoDetectedOperator && (
                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                    Détecté via préfixe
                  </span>
                )}
              </div>
              <select
                value={operatorCode}
                onChange={(e) => {
                  setOperatorCode(e.target.value);
                  setAutoDetectedOperator(false);
                }}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#F6F5FA] border border-gray-200 text-xs font-semibold text-gray-900 focus:outline-none focus:border-[#5B2E91]"
              >
                {availableOperators.map((op) => (
                  <option key={op.code} value={op.code}>
                    {op.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Champ OTP pré-paiement si exigé par l'opérateur (SASPay uniquement) */}
            {provider === 'saspay' && needsPrepaymentOtp && (
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Code OTP généré sur votre téléphone
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={prepaymentOtp}
                  onChange={(e) => setPrepaymentOtp(e.target.value)}
                  placeholder="Ex: 123456"
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F6F5FA] border border-purple-300 text-sm font-mono-num font-bold text-gray-900 focus:outline-none focus:border-[#5B2E91]"
                />
              </div>
            )}

            {/* Total à payer */}
            <div className="rounded-2xl bg-[#F6F5FA] border border-purple-100 p-3.5 flex items-center justify-between text-xs font-mono-num">
              <span className="font-extrabold text-gray-900 uppercase tracking-wide">
                Total à payer
              </span>
              <span className="text-base font-black text-[#5B2E91]">
                {formatXOF(Math.max(0, Math.floor(Number(amount) || 0)))}
              </span>
            </div>

            <div
              role="note"
              className="rounded-2xl bg-yellow-50 border-2 border-yellow-400 p-3 text-xs font-bold text-yellow-950 leading-snug"
            >
              {DEPOSIT_PHONE_WARNING_TEXT}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[48px] rounded-2xl bg-[#5B2E91] hover:bg-[#4A227A] text-white font-bold text-sm flex items-center justify-center gap-2 shadow-md transition disabled:opacity-60"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Envoi de la demande sur votre téléphone...</span>
                </>
              ) : (
                <>
                  <Wallet className="w-4 h-4" />
                  <span>Recharger</span>
                </>
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
