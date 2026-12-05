import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownUp,
  ArrowLeft,
  ArrowUpRight,
  Award,
  Ban,
  BarChart3,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Menu,
  MinusCircle,
  PlusCircle,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  TrendingUp,
  Trophy,
  User,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  markLocalReferralActive,
  markLocalReferralInactive,
  normalizeInviteCode,
  removeLocalReferralUser,
  resolveUserInviteCode,
} from '../lib/referrals';
import { supabase } from '../lib/supabase';
import {
  adminActivateVipPlanRpc,
  adminResetUserPassword,
  logTransaction,
  updateProfileVipResilient,
  updateUserBalanceResilient,
} from '../lib/supabaseHelpers';
import {
  ADMIN_PHONE_NUMBERS,
  ALL_PRODUCT_PLANS,
  WITHDRAWAL_FEE_RATE,
  findCountryByInput,
  formatDisplayPhone,
  formatFCFA,
  formatXOF,
  resolveWithdrawalDisplayData,
} from '../constants/config';

const ADMIN_VIP_OPTIONS = ALL_PRODUCT_PLANS.map((plan, index) => ({
  id: plan.id,
  label: `VIP ${index + 1} (${new Intl.NumberFormat('fr-FR').format(plan.price)} XOF)`,
  plan_name: plan.name,
  price: plan.price,
  daily_income: plan.dailyIncome,
  total_income: plan.totalIncome,
  duration_days: plan.durationDays,
}));

function isAuthorizedAdminProfile(profile) {
  if (!profile) return false;
  if (profile.is_admin === true || profile.role === 'admin') return true;
  const rawPhone = String(profile.phone || '').replace(/\s+/g, '').trim();
  const digits = rawPhone.replace(/\D/g, '');
  return (
    ADMIN_PHONE_NUMBERS.includes(rawPhone) ||
    ADMIN_PHONE_NUMBERS.includes(digits) ||
    ADMIN_PHONE_NUMBERS.includes(`+${digits}`)
  );
}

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

function extractReceiptRef(tx) {
  if (tx?.receipt_ref) return tx.receipt_ref;
  const desc = String(tx?.description || '');
  const match = desc.match(/REC-PI-[A-Z0-9]{4,}/i);
  return match ? match[0].toUpperCase() : null;
}

function isWithdrawalPaid(tx) {
  const st = String(tx?.status ?? tx?.statut ?? '').toLowerCase().trim();
  return (
    st === 'completed' ||
    st === 'approved' ||
    st === 'paid' ||
    st === 'success' ||
    st === 'validé' ||
    st === 'valide'
  );
}

function getWithdrawalStatusInfo(w) {
  const st = String((w?.status ?? w?.statut) || '').toLowerCase().trim();
  if (
    st === 'completed' ||
    st === 'approved' ||
    st === 'paid' ||
    st === 'success' ||
    st === 'validé' ||
    st === 'valide'
  ) {
    return { label: 'Reçu', key: 'paid', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  }
  if (
    st === 'rejected' ||
    st === 'failed' ||
    st === 'cancelled' ||
    st === 'refusé'
  ) {
    return { label: 'Refusé', key: 'rejected', badgeClass: 'bg-red-50 text-red-600 border-red-200' };
  }
  return { label: 'En cours', key: 'pending', badgeClass: 'bg-orange-50 text-orange-600 border-orange-200' };
}

function formatRelativeTimeFR(isoDate) {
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

function playAdminNotificationSound() {
  try {
    if (typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const now = ctx.currentTime;
        const osc1 = ctx.createOscillator();
        const gain1 = ctx.createGain();
        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(880, now);
        osc1.frequency.setValueAtTime(1174.66, now + 0.12);
        gain1.gain.setValueAtTime(0.001, now);
        gain1.gain.exponentialRampToValueAtTime(0.14, now + 0.03);
        gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        osc1.connect(gain1);
        gain1.connect(ctx.destination);
        osc1.start(now);
        osc1.stop(now + 0.36);
        setTimeout(() => {
          ctx.close().catch(() => undefined);
        }, 500);
      }
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([180, 90, 180]);
      }
    }
  } catch {
    // Ignorer si l'audio est bloqué avant une interaction utilisateur
  }
}

function getUserBalance(user) {
  const raw = user?.wallet_balance ?? user?.balance ?? 0;
  const num = Number(raw);
  return Number.isFinite(num) ? num : 0;
}

const VALIDATED_DEPOSIT_TYPES = new Set(['deposit', 'depot', 'dépôt', 'recharge']);
const VALIDATED_WITHDRAWAL_TYPES = new Set(['withdrawal', 'retrait']);
const DISTRIBUTED_BALANCE_TYPES = new Set([
  'welcome_bonus',
  'bonus',
  'daily_pointage',
  'pointage',
  'commission',
  'admin_credit',
  'refund',
]);
const VALIDATED_TX_STATUSES = new Set([
  'success',
  'completed',
  'approved',
  'paid',
  'validé',
  'valide',
  'validated',
  'succeeded',
]);

function getTxTypeLower(tx) {
  return String(tx?.type || '').toLowerCase().trim();
}

function getTxStatusLower(tx) {
  return String(tx?.status ?? tx?.statut ?? '').toLowerCase().trim();
}

function getTxAmount(tx) {
  const candidates = [tx?.amount, tx?.montant, tx?.net_amount];
  for (const val of candidates) {
    const num = Number(val);
    if (Number.isFinite(num) && num > 0) return num;
  }
  return 0;
}

function isValidatedDepositTx(tx) {
  return VALIDATED_DEPOSIT_TYPES.has(getTxTypeLower(tx)) && VALIDATED_TX_STATUSES.has(getTxStatusLower(tx));
}

function isValidatedWithdrawalTx(tx) {
  return VALIDATED_WITHDRAWAL_TYPES.has(getTxTypeLower(tx)) && VALIDATED_TX_STATUSES.has(getTxStatusLower(tx));
}

function isValidatedDistributedTx(tx) {
  return DISTRIBUTED_BALANCE_TYPES.has(getTxTypeLower(tx)) && VALIDATED_TX_STATUSES.has(getTxStatusLower(tx));
}

function isValidatedCommissionTx(tx) {
  return getTxTypeLower(tx) === 'commission' && VALIDATED_TX_STATUSES.has(getTxStatusLower(tx));
}

async function fetchAllTableRows(table, orderColumn = 'created_at') {
  const PAGE_SIZE = 1000;
  const MAX_PAGES = 50;
  const rows = [];

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const from = page * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    let query = supabase.from(table).select('*').range(from, to);
    if (orderColumn) {
      query = query.order(orderColumn, { ascending: false });
    }

    const { data, error } = await query;
    if (error) {
      return { data: rows.length > 0 ? rows : null, error };
    }
    const batch = Array.isArray(data) ? data : [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) {
      break;
    }
  }

  return { data: rows, error: null };
}

function getLeaderboardPeriodStartMs(period) {
  const now = new Date();
  if (period === 'today') {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  }
  if (period === 'week') {
    const day = now.getDay();
    const diffToMonday = day === 0 ? 6 : day - 1;
    return new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - diffToMonday
    ).getTime();
  }
  if (period === 'month') {
    return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  }
  return null;
}

function csvSafeCell(value) {
  const raw = String(value ?? '');
  const neutralized = /^[\s]*[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function getRankMedal(rank) {
  if (rank === 1) return '🥇';
  if (rank === 2) return '🥈';
  if (rank === 3) return '🥉';
  return null;
}

const VIP_DURATION_OPTIONS = [
  { value: 7, label: '7 jours' },
  { value: 30, label: '30 jours' },
  { value: 90, label: '90 jours' },
  { value: -1, label: 'À vie' },
];

const VIP_REASON_SUGGESTIONS = [
  'Offert lancement',
  'Gagnant concours',
  'Correction bug',
  'Partenaire VIP',
];

function getVipLevelInfo(planId, planName) {
  const idLower = String(planId || '').toLowerCase();
  const nameLower = String(planName || '').toLowerCase();
  const idx = ALL_PRODUCT_PLANS.findIndex(
    (p) =>
      String(p.id).toLowerCase() === idLower ||
      String(p.name).toLowerCase() === nameLower
  );
  if (idx >= 0) {
    return {
      levelLabel: `VIP ${idx + 1}`,
      planName: ALL_PRODUCT_PLANS[idx].name,
      displayLabel: `VIP ${idx + 1} (${ALL_PRODUCT_PLANS[idx].name})`,
    };
  }
  const cleanName = String(planName || planId || 'VIP').trim();
  const vipNumMatch = cleanName.match(/vip\s*(\d+)/i);
  if (vipNumMatch) {
    return {
      levelLabel: `VIP ${vipNumMatch[1]}`,
      planName: cleanName,
      displayLabel: cleanName,
    };
  }
  return {
    levelLabel: cleanName || 'VIP',
    planName: cleanName || 'VIP',
    displayLabel: cleanName || 'VIP',
  };
}

function getDurationLabelFromPlan(plan, fallbackProfile) {
  const explicit = plan?.vip_duration_label || fallbackProfile?.vip_duration_label;
  if (explicit && String(explicit).trim()) return String(explicit).trim();
  const days = Number(plan?.duration_days ?? plan?.validity_days ?? 0);
  if (days >= 36500) return 'À vie';
  if (Number.isFinite(days) && days > 0) return `${days} jours`;
  return 'Standard';
}

function getVipEntryStatus(plan, fallbackProfile) {
  if (plan) {
    if (plan.status === 'cancelled') {
      return { label: 'Résilié', isActive: false };
    }
    if (plan.status === 'completed') {
      return { label: 'Expiré', isActive: false };
    }
    if (plan.days_remaining !== undefined && plan.days_remaining !== null && Number(plan.days_remaining) <= 0) {
      return { label: 'Expiré', isActive: false };
    }
    const days = Number(plan.duration_days ?? plan.validity_days ?? 0);
    const isLifetime =
      String(plan.vip_duration_label || '').toLowerCase() === 'à vie' || days >= 36500;
    if (!isLifetime && days > 0) {
      const activatedMs = new Date(plan.vip_activated_at || plan.created_at || 0).getTime();
      if (Number.isFinite(activatedMs) && activatedMs > 0) {
        const expiresMs = activatedMs + days * 86400000;
        if (Date.now() > expiresMs) {
          return { label: 'Expiré', isActive: false };
        }
      }
    }
    return { label: 'Actif', isActive: true };
  }

  const hasActiveFlag = Boolean(
    fallbackProfile?.has_active_vip ||
      fallbackProfile?.has_purchased ||
      (fallbackProfile?.current_vip && fallbackProfile.current_vip !== 'Aucun') ||
      (fallbackProfile?.vip_name && fallbackProfile.vip_name !== 'Aucun')
  );
  return hasActiveFlag
    ? { label: 'Actif', isActive: true }
    : { label: 'Expiré', isActive: false };
}

/**
 * @param {{
 *   currentProfile?: any,
 *   onBackToApp?: (() => void) | null,
 *   onLogout?: (() => Promise<void>) | null,
 *   onSuccess?: ((msg: string) => void) | null,
 *   onError?: ((msg: string) => void) | null,
 *   onRefreshCurrentUser?: (() => Promise<void>) | null,
 * }} props
 */
export default function Admin({
  currentProfile: propProfile = null,
  onBackToApp = null,
  onLogout = null,
  onSuccess = null,
  onError = null,
  onRefreshCurrentUser = null,
}) {
  const [resolvedProfile, setResolvedProfile] = useState(propProfile);
  const [checkingAuth, setCheckingAuth] = useState(!propProfile);

  const [activeSection, setActiveSection] = useState('dashboard');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState(null);
  const [copiedWithdrawalId, setCopiedWithdrawalId] = useState(null);

  const [users, setUsers] = useState([]);
  const [userPlans, setUserPlans] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [referrals, setReferrals] = useState([]);
  const [dashboardRpcTotals, setDashboardRpcTotals] = useState(null);

  const [userSearch, setUserSearch] = useState('');
  const [userSortBy, setUserSortBy] = useState('recent'); // 'recent' | 'team_desc'
  const [withdrawalFilter, setWithdrawalFilter] = useState('all');

  // Classement Parrainage / Top Inviteurs
  const [leaderboardPeriod, setLeaderboardPeriod] = useState('all'); // 'today' | 'week' | 'month' | 'all'
  const [leaderboardSearch, setLeaderboardSearch] = useState('');
  const [selectedSponsorEntry, setSelectedSponsorEntry] = useState(null);
  const [sponsorDetailShowAll, setSponsorDetailShowAll] = useState(false);

  // Onglet Utilisateurs VIP & Fiche utilisateur (Historique VIP) : 2 onglets ('admin' | 'self')
  const [vipOriginFilter, setVipOriginFilter] = useState('admin'); // 'admin' | 'self'
  const [vipSearch, setVipSearch] = useState('');
  const [userDetailModalUser, setUserDetailModalUser] = useState(null);

  // Modales Actions Utilisateurs
  const [balanceModalUser, setBalanceModalUser] = useState(null);
  const [balanceDirection, setBalanceDirection] = useState('credit');
  const [balanceAmountInput, setBalanceAmountInput] = useState('');

  const [passwordModalUser, setPasswordModalUser] = useState(null);
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [passwordSuccessMsg, setPasswordSuccessMsg] = useState(null);

  const [vipModalUser, setVipModalUser] = useState(null);
  const [selectedVipOptionId, setSelectedVipOptionId] = useState(ADMIN_VIP_OPTIONS[0].id);
  const [selectedVipDurationDays, setSelectedVipDurationDays] = useState(30);
  const [vipActivationReason, setVipActivationReason] = useState('');

  const [deleteModalUser, setDeleteModalUser] = useState(null);

  const [networkModalUser, setNetworkModalUser] = useState(null);
  const [networkModalTab, setNetworkModalTab] = useState(1);

  const [withdrawalHistoryUser, setWithdrawalHistoryUser] = useState(null);
  const [userWithdrawalsModalList, setUserWithdrawalsModalList] = useState([]);
  const [userWithdrawalsModalLoading, setUserWithdrawalsModalLoading] = useState(false);
  const [userWithdrawalsModalFilter, setUserWithdrawalsModalFilter] = useState('all');

  useEffect(() => {
    if (!withdrawalHistoryUser) {
      setUserWithdrawalsModalList([]);
      setUserWithdrawalsModalFilter('all');
      return;
    }
    let active = true;
    async function fetchWithdrawals() {
      setUserWithdrawalsModalLoading(true);
      try {
        const { data, error } = await supabase
          .from('withdrawals')
          .select('*')
          .eq('user_id', withdrawalHistoryUser.id)
          .order('created_at', { ascending: false });

        if (active) {
          if (!error && Array.isArray(data)) {
            setUserWithdrawalsModalList(data);
          } else {
            const fallback = transactions.filter(
              (tx) =>
                tx.user_id === withdrawalHistoryUser.id &&
                (String(tx.type || '').toLowerCase() === 'withdrawal' ||
                  String(tx.type || '').toLowerCase() === 'retrait')
            );
            setUserWithdrawalsModalList(fallback);
          }
        }
      } catch {
        if (active) setUserWithdrawalsModalList([]);
      } finally {
        if (active) setUserWithdrawalsModalLoading(false);
      }
    }
    fetchWithdrawals();
    return () => {
      active = false;
    };
  }, [withdrawalHistoryUser, transactions]);

  const userWithdrawalModalStats = useMemo(() => {
    let totalPaid = 0;
    let totalPending = 0;
    let totalRejected = 0;
    for (const w of userWithdrawalsModalList) {
      const info = getWithdrawalStatusInfo(w);
      const amt = Number(w.amount || w.montant || 0);
      if (info.key === 'paid') totalPaid += amt;
      else if (info.key === 'pending') totalPending += amt;
      else if (info.key === 'rejected') totalRejected += amt;
    }
    return { totalPaid, totalPending, totalRejected };
  }, [userWithdrawalsModalList]);

  const filteredUserWithdrawalsModalList = useMemo(() => {
    if (userWithdrawalsModalFilter === 'pending') {
      return userWithdrawalsModalList.filter((w) => getWithdrawalStatusInfo(w).key === 'pending');
    }
    if (userWithdrawalsModalFilter === 'paid') {
      return userWithdrawalsModalList.filter((w) => getWithdrawalStatusInfo(w).key === 'paid');
    }
    if (userWithdrawalsModalFilter === 'rejected') {
      return userWithdrawalsModalList.filter((w) => getWithdrawalStatusInfo(w).key === 'rejected');
    }
    return userWithdrawalsModalList;
  }, [userWithdrawalsModalList, userWithdrawalsModalFilter]);

  // Centre de notifications retraits temps réel (Cloche 🔔)
  const [notifOpen, setNotifOpen] = useState(false);
  const [highlightedWithdrawalId, setHighlightedWithdrawalId] = useState(null);
  const bellContainerRef = useRef(null);
  const knownPendingIdsRef = useRef(new Set());
  const initialWithdrawalsLoadedRef = useRef(false);

  // Toast local de secours si le composant est monté en standalone
  const [localAlert, setLocalAlert] = useState(null);

  const notifySuccess = useCallback(
    (msg) => {
      if (onSuccess) {
        onSuccess(msg);
      } else {
        setLocalAlert({ type: 'success', message: msg });
        setTimeout(() => setLocalAlert(null), 4000);
      }
    },
    [onSuccess]
  );

  const notifyError = useCallback(
    (msg) => {
      if (onError) {
        onError(msg);
      } else {
        setLocalAlert({ type: 'error', message: msg });
        setTimeout(() => setLocalAlert(null), 5000);
      }
    },
    [onError]
  );

  const redirectToHome = useCallback(() => {
    if (window.location.pathname !== '/') {
      window.history.replaceState({}, '', '/');
    }
    if (onBackToApp) {
      onBackToApp();
    } else {
      window.location.assign('/');
    }
  }, [onBackToApp]);

  // Synchronisation profil & sécurité stricte (22899221591 / +22899221591 / 99221591)
  useEffect(() => {
    let active = true;

    async function verifyAccess() {
      if (propProfile) {
        setResolvedProfile(propProfile);
        setCheckingAuth(false);
        if (!isAuthorizedAdminProfile(propProfile)) {
          redirectToHome();
        }
        return;
      }

      setCheckingAuth(true);
      try {
        const { data: sessionRes } = await supabase.auth.getSession();
        const userId = sessionRes?.session?.user?.id;
        if (!userId) {
          if (active) redirectToHome();
          return;
        }

        const { data: prof } = await supabase
          .from('profiles')
          .select('*')
          .eq('id', userId)
          .maybeSingle();

        if (!active) return;

        if (!prof || !isAuthorizedAdminProfile(prof)) {
          redirectToHome();
          return;
        }

        setResolvedProfile(prof);
      } catch {
        if (active) redirectToHome();
      } finally {
        if (active) setCheckingAuth(false);
      }
    }

    verifyAccess();
    return () => {
      active = false;
    };
  }, [propProfile, redirectToHome]);

  const isAdminAuthorized = isAuthorizedAdminProfile(resolvedProfile);

  const fetchAdminData = useCallback(
    async (options = {}) => {
      if (!isAdminAuthorized) return;
      const silent = Boolean(options?.silent);
      if (!silent) setLoading(true);
      try {
        const [profilesRes, plansRes, txRes, referralsRes, totalsRpcRes] = await Promise.all([
          fetchAllTableRows('profiles', 'created_at'),
          fetchAllTableRows('user_plans', 'created_at'),
          fetchAllTableRows('transactions', 'created_at'),
          fetchAllTableRows('referrals', 'created_at'),
          Promise.resolve(supabase.rpc('get_admin_dashboard_totals')).catch(() => ({
            data: null,
            error: { message: 'RPC indisponible' },
          })),
        ]);

        if (profilesRes.error) {
          if (!silent) {
            notifyError(profilesRes.error.message || 'Erreur lors du chargement des utilisateurs.');
          }
        } else {
          setUsers(profilesRes.data || []);
        }

        if (!plansRes.error && plansRes.data) {
          setUserPlans(plansRes.data);
        }

        if (txRes.error) {
          if (!silent) {
            notifyError(txRes.error.message || 'Erreur lors du chargement des transactions.');
          }
        } else {
          setTransactions(txRes.data || []);
        }

        if (!referralsRes.error && Array.isArray(referralsRes.data)) {
          setReferrals(referralsRes.data);
        }

        if (!totalsRpcRes.error && totalsRpcRes.data && typeof totalsRpcRes.data === 'object') {
          setDashboardRpcTotals(totalsRpcRes.data);
        }
      } catch (err) {
        if (!silent) {
          notifyError(err instanceof Error ? err.message : 'Erreur de chargement admin.');
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [isAdminAuthorized, notifyError]
  );

  useEffect(() => {
    if (isAdminAuthorized) {
      fetchAdminData();
    }
  }, [isAdminAuthorized, fetchAdminData]);

  // Abonnement Supabase Realtime + rafraîchissement automatique pour les nouveaux retraits et parrainages
  useEffect(() => {
    if (!isAdminAuthorized) return;

    const channel = supabase
      .channel('admin_manual_withdrawals_realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'transactions' },
        () => {
          fetchAdminData({ silent: true });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles' },
        () => {
          fetchAdminData({ silent: true });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'referrals' },
        () => {
          fetchAdminData({ silent: true });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'user_plans' },
        () => {
          fetchAdminData({ silent: true });
        }
      )
      .subscribe();

    const pollId = setInterval(() => {
      fetchAdminData({ silent: true });
    }, 12000);

    return () => {
      clearInterval(pollId);
      supabase.removeChannel(channel);
    };
  }, [isAdminAuthorized, fetchAdminData]);

  useEffect(() => {
    if (!notifOpen) return;
    const handleOutsideClick = (event) => {
      if (bellContainerRef.current && !bellContainerRef.current.contains(event.target)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [notifOpen]);

  // Données calculées
  const activePlansByUser = useMemo(() => {
    const map = {};
    for (const plan of userPlans) {
      if (plan.status === 'active' && !map[plan.user_id]) {
        map[plan.user_id] = plan.plan_name;
      }
    }
    return map;
  }, [userPlans]);

  const activeVipCount = useMemo(() => {
    const activeIds = new Set();
    for (const p of userPlans) {
      if (p.status === 'active') activeIds.add(p.user_id);
    }
    for (const u of users) {
      if (u.has_purchased || u.has_active_vip) activeIds.add(u.id);
    }
    return activeIds.size;
  }, [userPlans, users]);

  const clientDepositsXOF = useMemo(() => {
    return transactions
      .filter((tx) => isValidatedDepositTx(tx))
      .reduce((sum, tx) => sum + getTxAmount(tx), 0);
  }, [transactions]);

  const clientWithdrawalsXOF = useMemo(() => {
    return transactions
      .filter((tx) => isValidatedWithdrawalTx(tx))
      .reduce((sum, tx) => sum + getTxAmount(tx), 0);
  }, [transactions]);

  const clientDistributedXOF = useMemo(() => {
    return transactions
      .filter((tx) => isValidatedDistributedTx(tx))
      .reduce((sum, tx) => sum + getTxAmount(tx), 0);
  }, [transactions]);

  const totalDepositsXOF = useMemo(() => {
    const rpcVal = Number(dashboardRpcTotals?.total_deposits);
    if (dashboardRpcTotals && Number.isFinite(rpcVal)) {
      return Math.max(rpcVal, clientDepositsXOF);
    }
    return clientDepositsXOF;
  }, [dashboardRpcTotals, clientDepositsXOF]);

  const totalWithdrawalsXOF = useMemo(() => {
    const rpcVal = Number(dashboardRpcTotals?.total_withdrawals);
    if (dashboardRpcTotals && Number.isFinite(rpcVal)) {
      return Math.max(rpcVal, clientWithdrawalsXOF);
    }
    return clientWithdrawalsXOF;
  }, [dashboardRpcTotals, clientWithdrawalsXOF]);

  const totalDistributedXOF = useMemo(() => {
    const rpcVal = Number(dashboardRpcTotals?.total_distributed);
    if (dashboardRpcTotals && Number.isFinite(rpcVal)) {
      return Math.max(rpcVal, clientDistributedXOF);
    }
    return clientDistributedXOF;
  }, [dashboardRpcTotals, clientDistributedXOF]);

  const allWithdrawals = useMemo(
    () =>
      transactions.filter((tx) =>
        VALIDATED_WITHDRAWAL_TYPES.has(getTxTypeLower(tx))
      ),
    [transactions]
  );

  const pendingWithdrawals = useMemo(
    () =>
      allWithdrawals.filter((w) => {
        const st = getTxStatusLower(w);
        return st === 'pending' || st === 'en_attente';
      }),
    [allWithdrawals]
  );

  const paidWithdrawals = useMemo(
    () => allWithdrawals.filter((w) => isWithdrawalPaid(w)),
    [allWithdrawals]
  );

  const rejectedWithdrawals = useMemo(
    () =>
      allWithdrawals.filter((w) => {
        const st = getTxStatusLower(w);
        return st === 'rejected' || st === 'failed' || st === 'cancelled' || st === 'refusé';
      }),
    [allWithdrawals]
  );

  const pendingRecharges = useMemo(() => {
    return transactions.filter((tx) => {
      const t = String(tx?.type || '').toLowerCase().trim();
      const st = String((tx?.status ?? tx?.statut) || '').toLowerCase().trim();
      const isRechargeType = t === 'recharge' || t === 'deposit' || t === 'depot' || t === 'dépôt';
      const isPending = st === 'pending' || st === 'en_attente';
      const isCompletedManual = st === 'completed_manual' || st === 'manual';
      return isRechargeType && isPending && !isCompletedManual;
    });
  }, [transactions]);

  const filteredWithdrawals = useMemo(() => {
    if (withdrawalFilter === 'pending') return pendingWithdrawals;
    if (withdrawalFilter === 'paid') return paidWithdrawals;
    if (withdrawalFilter === 'rejected') return rejectedWithdrawals;
    return allWithdrawals;
  }, [
    withdrawalFilter,
    allWithdrawals,
    pendingWithdrawals,
    paidWithdrawals,
    rejectedWithdrawals,
  ]);

  const activeVipAmountByUser = useMemo(() => {
    const planPriceByKey = {};
    for (const plan of ALL_PRODUCT_PLANS) {
      planPriceByKey[String(plan.id).toLowerCase()] = Number(plan.price || 0);
      planPriceByKey[String(plan.name).toLowerCase()] = Number(plan.price || 0);
    }

    const map = {};
    for (const plan of userPlans) {
      if (plan.status === 'active') {
        const rawAmount =
          plan.amount ??
          plan.price ??
          planPriceByKey[String(plan.plan_id || '').toLowerCase()] ??
          planPriceByKey[String(plan.plan_name || '').toLowerCase()] ??
          0;
        const val = Number(rawAmount);
        if (Number.isFinite(val) && val > 0) {
          map[plan.user_id] = (map[plan.user_id] || 0) + val;
        }
      }
    }

    for (const u of users) {
      if (!map[u.id]) {
        const vipText = String(u.current_vip || u.vip_name || '').trim();
        const hasFlag = Boolean(u.has_purchased || u.has_active_vip);
        if ((vipText && vipText !== 'Aucun') || hasFlag) {
          const matchedPrice = planPriceByKey[vipText.toLowerCase()];
          map[u.id] = matchedPrice || (hasFlag ? 3000 : 0);
        }
      }
    }

    return map;
  }, [userPlans, users]);

  const referralNetworksByUser = useMemo(() => {
    const aliasesByUser = {};
    const sponsorCodeByUser = {};
    const inviteCodeByUser = {};

    for (const u of users) {
      const resolvedCode = resolveUserInviteCode(u);
      inviteCodeByUser[u.id] = resolvedCode;

      const digits = String(u.phone || '').replace(/\D/g, '');
      const fallbackPia = digits.length >= 4 ? `PIA${digits.slice(-4)}` : '';

      const aliasSet = new Set(
        [
          normalizeInviteCode(resolvedCode),
          normalizeInviteCode(u.invite_code),
          normalizeInviteCode(u.referral_code),
          fallbackPia,
          normalizeInviteCode(u.id),
        ].filter(Boolean)
      );

      aliasesByUser[u.id] = aliasSet;
      sponsorCodeByUser[u.id] = normalizeInviteCode(
        u.referred_by || u.invitation_code || u.sponsor_code
      );
    }

    const networkMap = {};

    for (const u of users) {
      const uAliases = aliasesByUser[u.id] || new Set();
      const visited = new Set([u.id]);

      // Niveau 1 : Filleuls directs (referred_by === invite_code OU sponsor_id === user.id)
      const level1 = users.filter((candidate) => {
        if (visited.has(candidate.id)) return false;
        const cRefCode = sponsorCodeByUser[candidate.id];
        const byCode = Boolean(cRefCode && uAliases.has(cRefCode));
        const byId = Boolean(
          candidate.sponsor_id &&
            (candidate.sponsor_id === u.id ||
              uAliases.has(normalizeInviteCode(candidate.sponsor_id)))
        );
        return byCode || byId;
      });
      level1.forEach((m) => visited.add(m.id));

      const l1Ids = new Set(level1.map((m) => m.id));
      const l1Aliases = new Set();
      level1.forEach((m) => {
        const set = aliasesByUser[m.id];
        if (set) set.forEach((alias) => l1Aliases.add(alias));
      });

      // Niveau 2 : Filleuls des membres du Niveau 1
      const level2 = users.filter((candidate) => {
        if (visited.has(candidate.id)) return false;
        const cRefCode = sponsorCodeByUser[candidate.id];
        const byCode = Boolean(cRefCode && l1Aliases.has(cRefCode));
        const byL1Sponsor = Boolean(candidate.sponsor_id && l1Ids.has(candidate.sponsor_id));
        const byL2Field = Boolean(candidate.sponsor_l2_id && candidate.sponsor_l2_id === u.id);
        return byCode || byL1Sponsor || byL2Field;
      });
      level2.forEach((m) => visited.add(m.id));

      const l2Ids = new Set(level2.map((m) => m.id));
      const l2Aliases = new Set();
      level2.forEach((m) => {
        const set = aliasesByUser[m.id];
        if (set) set.forEach((alias) => l2Aliases.add(alias));
      });

      // Niveau 3 : Filleuls des membres du Niveau 2
      const level3 = users.filter((candidate) => {
        if (visited.has(candidate.id)) return false;
        const cRefCode = sponsorCodeByUser[candidate.id];
        const byCode = Boolean(cRefCode && l2Aliases.has(cRefCode));
        const byL2Sponsor = Boolean(candidate.sponsor_id && l2Ids.has(candidate.sponsor_id));
        const byL3Field = Boolean(candidate.sponsor_l3_id && candidate.sponsor_l3_id === u.id);
        return byCode || byL2Sponsor || byL3Field;
      });

      const sumVolume = (members) =>
        members.reduce((sum, m) => sum + Number(activeVipAmountByUser[m.id] || 0), 0);

      const l1Volume = sumVolume(level1);
      const l2Volume = sumVolume(level2);
      const l3Volume = sumVolume(level3);
      const teamVolume = l1Volume + l2Volume + l3Volume;

      const c1 = Math.round(l1Volume * 0.3);
      const c2 = Math.round(l2Volume * 0.02);
      const c3 = Math.round(l3Volume * 0.01);

      networkMap[u.id] = {
        inviteCode: inviteCodeByUser[u.id],
        level1,
        level2,
        level3,
        totalMembers: level1.length + level2.length + level3.length,
        volumes: {
          1: l1Volume,
          2: l2Volume,
          3: l3Volume,
          total: teamVolume,
        },
        teamVolume,
        commissions: {
          1: c1,
          2: c2,
          3: c3,
          total: c1 + c2 + c3,
        },
      };
    }

    return networkMap;
  }, [users, activeVipAmountByUser]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase().replace(/\s+/g, '');
    const baseList = !q
      ? users
      : users.filter((u) => {
          const phone = String(u.phone || '').toLowerCase();
          const country = String(u.country || '').toLowerCase();
          const inviteCode = String(
            referralNetworksByUser[u.id]?.inviteCode || ''
          ).toLowerCase();
          return phone.includes(q) || country.includes(q) || inviteCode.includes(q);
        });

    if (userSortBy === 'team_desc') {
      return [...baseList].sort((a, b) => {
        const netA = referralNetworksByUser[a.id];
        const netB = referralNetworksByUser[b.id];
        const diffCount = (netB?.totalMembers || 0) - (netA?.totalMembers || 0);
        if (diffCount !== 0) return diffCount;
        const diffVol = (netB?.teamVolume || 0) - (netA?.teamVolume || 0);
        if (diffVol !== 0) return diffVol;
        return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
      });
    }

    return baseList;
  }, [users, userSearch, userSortBy, referralNetworksByUser]);

  const usersById = useMemo(() => {
    const map = {};
    for (const u of users) {
      map[u.id] = u;
    }
    return map;
  }, [users]);

  const validatedDepositsByUser = useMemo(() => {
    const map = {};
    for (const tx of transactions) {
      if (!tx.user_id || !isValidatedDepositTx(tx)) continue;
      const amt = Number(tx.amount || 0);
      if (!Number.isFinite(amt) || amt <= 0) continue;
      if (!map[tx.user_id]) {
        map[tx.user_id] = {
          totalAmount: 0,
          hasDeposited: false,
          isActive2000: false,
          txCount: 0,
        };
      }
      map[tx.user_id].totalAmount += amt;
      map[tx.user_id].hasDeposited = true;
      map[tx.user_id].txCount += 1;
      if (amt >= 2000) {
        map[tx.user_id].isActive2000 = true;
      }
    }
    return map;
  }, [transactions]);

  const commissionTxsByUser = useMemo(() => {
    const map = {};
    for (const tx of transactions) {
      if (!tx.user_id || !isValidatedCommissionTx(tx)) continue;
      const amt = Number(tx.amount || 0);
      if (!Number.isFinite(amt) || amt <= 0) continue;
      if (!map[tx.user_id]) map[tx.user_id] = [];
      map[tx.user_id].push({
        amount: amt,
        createdAtMs: new Date(tx.created_at || 0).getTime() || 0,
      });
    }
    return map;
  }, [transactions]);

  // Liens de parrainage dédupliqués strictement : 1 filleul = 1 parrain unique (table `referrals` + repli `profiles`)
  const deduplicatedReferralEdges = useMemo(() => {
    const aliasToUserId = new Map();
    for (const u of users) {
      const resolvedCode = resolveUserInviteCode(u);
      const digits = String(u.phone || '').replace(/\D/g, '');
      const fallbackPia = digits.length >= 4 ? `PIA${digits.slice(-4)}` : '';
      const candidates = [
        normalizeInviteCode(resolvedCode),
        normalizeInviteCode(u.referral_code),
        normalizeInviteCode(u.invite_code),
        fallbackPia,
        normalizeInviteCode(u.id),
      ].filter(Boolean);

      for (const alias of candidates) {
        if (!aliasToUserId.has(alias)) {
          aliasToUserId.set(alias, u.id);
        }
      }
    }

    const edgeByFilleulId = new Map();

    // 1. Priorité à la table `public.referrals`
    const sortedReferrals = [...referrals].sort(
      (a, b) =>
        new Date(a.date || a.created_at || 0).getTime() -
        new Date(b.date || b.created_at || 0).getTime()
    );
    for (const row of sortedReferrals) {
      const parrainId = row.parrain_id;
      const filleulId = row.filleul_id;
      if (!parrainId || !filleulId || parrainId === filleulId) continue;
      if (!usersById[parrainId] || !usersById[filleulId]) continue;
      if (edgeByFilleulId.has(filleulId)) continue;

      const inviteDate = row.date || row.created_at || usersById[filleulId].created_at;
      const inviteMs = new Date(inviteDate || 0).getTime() || 0;
      edgeByFilleulId.set(filleulId, {
        parrainId,
        filleulId,
        inviteDate,
        inviteMs,
        codeUsed: row.code_utilise || null,
      });
    }

    // 2. Repli depuis `public.profiles` pour les comptes non encore backfillés dans `referrals`
    for (const candidate of users) {
      if (edgeByFilleulId.has(candidate.id)) continue;

      let parrainId = null;
      if (candidate.sponsor_id && candidate.sponsor_id !== candidate.id && usersById[candidate.sponsor_id]) {
        parrainId = candidate.sponsor_id;
      } else {
        const refCode = normalizeInviteCode(
          candidate.referred_by || candidate.invitation_code || candidate.sponsor_code
        );
        if (refCode && aliasToUserId.has(refCode)) {
          const matchedId = aliasToUserId.get(refCode);
          if (matchedId && matchedId !== candidate.id) {
            parrainId = matchedId;
          }
        }
      }

      if (!parrainId || !usersById[parrainId]) continue;

      const inviteDate = candidate.created_at;
      const inviteMs = new Date(inviteDate || 0).getTime() || 0;
      edgeByFilleulId.set(candidate.id, {
        parrainId,
        filleulId: candidate.id,
        inviteDate,
        inviteMs,
        codeUsed:
          candidate.referred_by ||
          candidate.invitation_code ||
          candidate.sponsor_code ||
          null,
      });
    }

    return Array.from(edgeByFilleulId.values());
  }, [referrals, users, usersById]);

  const leaderboardData = useMemo(() => {
    const periodStartMs = getLeaderboardPeriodStartMs(leaderboardPeriod);
    const bySponsorAllTime = new Map();
    const bySponsorPeriod = new Map();

    const buildFilleulItem = (edge) => {
      const filleul = usersById[edge.filleulId];
      const fCountry = findCountryByInput(filleul?.country, filleul?.phone);
      const fDep = validatedDepositsByUser[edge.filleulId] || {
        totalAmount: 0,
        hasDeposited: false,
        isActive2000: false,
        txCount: 0,
      };
      const countryName = filleul?.country || fCountry?.name || 'Zone XOF';
      return {
        id: edge.filleulId,
        displayName:
          filleul?.full_name ||
          filleul?.name ||
          `Membre ${countryName}`,
        displayPhone: formatDisplayPhone(filleul?.phone || '', filleul?.country),
        rawPhone: String(filleul?.phone || ''),
        flag: fCountry?.flag || '🌍',
        countryName,
        inviteDate: edge.inviteDate || filleul?.created_at || null,
        inviteMs: edge.inviteMs || 0,
        hasDeposited: fDep.hasDeposited,
        isActive2000: fDep.isActive2000,
        totalDeposited: fDep.totalAmount,
      };
    };

    for (const edge of deduplicatedReferralEdges) {
      const item = buildFilleulItem(edge);

      if (!bySponsorAllTime.has(edge.parrainId)) {
        bySponsorAllTime.set(edge.parrainId, []);
      }
      bySponsorAllTime.get(edge.parrainId).push(item);

      if (periodStartMs === null || edge.inviteMs >= periodStartMs) {
        if (!bySponsorPeriod.has(edge.parrainId)) {
          bySponsorPeriod.set(edge.parrainId, []);
        }
        bySponsorPeriod.get(edge.parrainId).push(item);
      }
    }

    const entries = [];
    for (const [parrainId, periodFilleuls] of bySponsorPeriod.entries()) {
      const parrain = usersById[parrainId];
      if (!parrain || periodFilleuls.length === 0) continue;

      const sortedPeriodFilleuls = [...periodFilleuls].sort(
        (a, b) => b.inviteMs - a.inviteMs
      );
      const sortedAllFilleuls = [...(bySponsorAllTime.get(parrainId) || periodFilleuls)].sort(
        (a, b) => b.inviteMs - a.inviteMs
      );

      const pCountry = findCountryByInput(parrain.country, parrain.phone);
      const countryName = parrain.country || pCountry?.name || 'Zone XOF';
      const displayName =
        parrain.full_name || parrain.name || `Membre ${countryName}`;
      const displayPhone = formatDisplayPhone(parrain.phone || '', parrain.country);
      const inviteCode = resolveUserInviteCode(parrain);

      const activeInvitesCount = sortedPeriodFilleuls.filter((f) => f.isActive2000).length;
      const totalFilleulDeposits = sortedPeriodFilleuls.reduce(
        (sum, f) => sum + Number(f.totalDeposited || 0),
        0
      );

      const realCommTxs = commissionTxsByUser[parrainId] || [];
      const periodCommSum = realCommTxs
        .filter((c) => periodStartMs === null || c.createdAtMs >= periodStartMs)
        .reduce((sum, c) => sum + c.amount, 0);

      const commissionEarned =
        periodStartMs === null
          ? Math.max(periodCommSum, Number(parrain.total_commissions || 0))
          : periodCommSum;

      const lastInviteMs = sortedPeriodFilleuls[0]?.inviteMs || 0;
      const lastInviteDate = sortedPeriodFilleuls[0]?.inviteDate || null;

      entries.push({
        parrainId,
        parrain,
        displayName,
        displayPhone,
        rawPhone: String(parrain.phone || ''),
        flag: pCountry?.flag || '🌍',
        countryName,
        inviteCode,
        invitesCount: sortedPeriodFilleuls.length,
        activeInvitesCount,
        totalFilleulDeposits,
        commissionEarned,
        lastInviteDate,
        lastInviteMs,
        filleuls: sortedPeriodFilleuls,
        allFilleuls: sortedAllFilleuls,
      });
    }

    entries.sort((a, b) => {
      if (b.invitesCount !== a.invitesCount) return b.invitesCount - a.invitesCount;
      if (b.activeInvitesCount !== a.activeInvitesCount) {
        return b.activeInvitesCount - a.activeInvitesCount;
      }
      if (b.totalFilleulDeposits !== a.totalFilleulDeposits) {
        return b.totalFilleulDeposits - a.totalFilleulDeposits;
      }
      return b.lastInviteMs - a.lastInviteMs;
    });

    return entries.map((entry, idx) => ({
      ...entry,
      rank: idx + 1,
    }));
  }, [
    deduplicatedReferralEdges,
    leaderboardPeriod,
    usersById,
    validatedDepositsByUser,
    commissionTxsByUser,
  ]);

  const filteredLeaderboard = useMemo(() => {
    const q = leaderboardSearch.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    if (!q) return leaderboardData;

    return leaderboardData.filter((entry) => {
      const nameMatch = entry.displayName.toLowerCase().includes(q);
      const phoneMatch =
        entry.displayPhone.toLowerCase().includes(q) ||
        entry.rawPhone.toLowerCase().includes(q) ||
        (qDigits.length >= 2 && entry.rawPhone.replace(/\D/g, '').includes(qDigits));
      const countryMatch = entry.countryName.toLowerCase().includes(q);
      const codeMatch = entry.inviteCode.toLowerCase().includes(q);
      return nameMatch || phoneMatch || countryMatch || codeMatch;
    });
  }, [leaderboardData, leaderboardSearch]);

  const leaderboardSummary = useMemo(() => {
    return filteredLeaderboard.reduce(
      (acc, entry) => {
        acc.sponsorsCount += 1;
        acc.totalInvites += entry.invitesCount;
        acc.totalActiveInvites += entry.activeInvitesCount;
        acc.totalDeposits += entry.totalFilleulDeposits;
        return acc;
      },
      { sponsorsCount: 0, totalInvites: 0, totalActiveInvites: 0, totalDeposits: 0 }
    );
  }, [filteredLeaderboard]);

  const resolvedAdminDisplayName = useMemo(() => {
    if (!resolvedProfile) return 'Administrateur';
    return (
      resolvedProfile.full_name ||
      resolvedProfile.name ||
      (resolvedProfile.phone
        ? `Admin (${formatDisplayPhone(resolvedProfile.phone, resolvedProfile.country)})`
        : 'Administrateur')
    );
  }, [resolvedProfile]);

  // Base complète des activations VIP + séparation stricte des Actifs VIP (vip_active_par_admin)
  const { allVipEntries, vipHistoryByUserId, activeVipUsersList } = useMemo(() => {
    const planTxsByUser = {};
    for (const tx of transactions) {
      if (!tx.user_id) continue;
      if (tx.type === 'plan' || tx.type === 'investment') {
        if (!planTxsByUser[tx.user_id]) planTxsByUser[tx.user_id] = [];
        planTxsByUser[tx.user_id].push(tx);
      }
    }

    const inferOrigin = (row, userObj, isFromPlan) => {
      // 1. Priorité absolue à la colonne explicite vip_active_par_admin
      if (row && typeof row.vip_active_par_admin === 'boolean') {
        return row.vip_active_par_admin ? 'admin' : 'paiement';
      }
      if (!isFromPlan && userObj && typeof userObj.vip_active_par_admin === 'boolean') {
        return userObj.vip_active_par_admin ? 'admin' : 'paiement';
      }

      // 2. Identifiant admin explicite ou nom admin réel (hors marqueur générique historique)
      const adminId = row?.vip_activated_by_admin_id || (!isFromPlan ? userObj?.vip_activated_by_admin_id : null);
      if (adminId) return 'admin';

      const explicitAdminName = String(
        row?.vip_active_par_nom ||
          row?.vip_activated_by_admin_name ||
          (!isFromPlan ? userObj?.vip_active_par_nom || userObj?.vip_activated_by_admin_name : '') ||
          ''
      ).trim();

      const rawSource = String(row?.vip_activated_by || '').toLowerCase().trim();
      if (rawSource === 'paiement' || rawSource === 'auto') {
        return rawSource;
      }
      if (
        rawSource === 'admin' &&
        explicitAdminName &&
        explicitAdminName !== 'Administrateur (historique)'
      ) {
        return 'admin';
      }

      // 3. Vérification dans l'historique des transactions (PLAN-ADMIN-% vs PLAN-%)
      const userTxs = planTxsByUser[userObj?.id || row?.user_id] || [];
      const rowId = row?.id ? String(row.id) : '';
      const rowMs = new Date(row?.vip_active_le || row?.vip_activated_at || row?.created_at || 0).getTime() || 0;

      const matchedTx = userTxs.find((tx) => {
        const ref = String(tx.receipt_ref || '');
        if (rowId && ref === `PLAN-ADMIN-${rowId}`) return true;
        if (rowId && ref === `PLAN-${rowId}`) return true;
        const txMs = new Date(tx.created_at || 0).getTime() || 0;
        return isFromPlan && rowMs > 0 && Math.abs(txMs - rowMs) < 120000;
      });

      if (matchedTx) {
        const ref = String(matchedTx.receipt_ref || '');
        const title = String(matchedTx.title || '').toLowerCase();
        if (ref.startsWith('PLAN-ADMIN-') || title.includes('administrateur')) {
          return 'admin';
        }
        if (ref.startsWith('PLAN-') || title.startsWith('achat ')) {
          return 'paiement';
        }
      }

      if (!isFromPlan && userTxs.some((tx) => String(tx.receipt_ref || '').startsWith('PLAN-ADMIN-'))) {
        return 'admin';
      }

      // Par défaut : false (VIP payé par l'utilisateur lui-même)
      return 'paiement';
    };

    const entries = [];
    const usersWithPlanRows = new Set();

    for (const plan of userPlans) {
      const owner = usersById[plan.user_id];
      if (!owner) continue;
      usersWithPlanRows.add(plan.user_id);

      const source = inferOrigin(plan, owner, true);
      const isAdminOrigin = source === 'admin';
      const levelInfo = getVipLevelInfo(plan.plan_id, plan.plan_name);
      const ownerCountry = findCountryByInput(owner.country, owner.phone);
      const countryName = owner.country || ownerCountry?.name || 'Zone XOF';
      const displayName = owner.full_name || owner.name || `Membre ${countryName}`;
      const displayPhone = formatDisplayPhone(owner.phone || '', owner.country);
      const activatedAt = plan.vip_active_le || plan.vip_activated_at || plan.created_at;
      const activatedMs = new Date(activatedAt || 0).getTime() || 0;
      const durationLabel = getDurationLabelFromPlan(plan, owner);
      const statusInfo = getVipEntryStatus(plan, owner);

      const activatedByLabel = isAdminOrigin
        ? plan.vip_active_par_nom ||
          plan.vip_activated_by_admin_name ||
          owner.vip_active_par_nom ||
          owner.vip_activated_by_admin_name ||
          'Administrateur'
        : source === 'auto'
        ? 'Automatique'
        : 'Achat utilisateur';

      const reasonLabel =
        plan.vip_activation_reason ||
        (isAdminOrigin
          ? owner.vip_activation_reason || 'Activation manuelle admin'
          : 'Achat direct utilisateur');

      entries.push({
        entryId: `plan_${plan.id}`,
        userId: owner.id,
        user: owner,
        plan,
        displayName,
        displayPhone,
        rawPhone: String(owner.phone || ''),
        flag: ownerCountry?.flag || '🌍',
        countryName,
        vipLevel: levelInfo.levelLabel,
        vipPlanName: levelInfo.planName,
        vipDisplay: levelInfo.displayLabel,
        activatedAt,
        activatedMs,
        vipActiveParAdmin: isAdminOrigin,
        activatedBySource: source,
        activatedByAdminId: plan.vip_activated_by_admin_id || owner.vip_activated_by_admin_id || null,
        activatedByLabel,
        reason: reasonLabel,
        durationLabel,
        statusLabel: statusInfo.label,
        isActive: statusInfo.isActive,
      });
    }

    // Repli pour comptes VIP sur `profiles` sans ligne dans `user_plans`
    for (const u of users) {
      if (usersWithPlanRows.has(u.id)) continue;
      const vipText = String(u.current_vip || u.vip_name || '').trim();
      const hasVipFlag = Boolean(
        u.has_purchased || u.has_active_vip || (vipText && vipText !== 'Aucun')
      );
      if (!hasVipFlag) continue;

      const source = inferOrigin(u, u, false);
      const isAdminOrigin = source === 'admin';
      const levelInfo = getVipLevelInfo(null, vipText || 'VIP 1');
      const ownerCountry = findCountryByInput(u.country, u.phone);
      const countryName = u.country || ownerCountry?.name || 'Zone XOF';
      const displayName = u.full_name || u.name || `Membre ${countryName}`;
      const displayPhone = formatDisplayPhone(u.phone || '', u.country);
      const activatedAt = u.vip_active_le || u.vip_activated_at || u.created_at;
      const activatedMs = new Date(activatedAt || 0).getTime() || 0;
      const durationLabel = getDurationLabelFromPlan(null, u);
      const statusInfo = getVipEntryStatus(null, u);

      const activatedByLabel = isAdminOrigin
        ? u.vip_active_par_nom || u.vip_activated_by_admin_name || 'Administrateur'
        : source === 'auto'
        ? 'Automatique'
        : 'Achat utilisateur';

      const reasonLabel =
        u.vip_activation_reason ||
        (isAdminOrigin ? 'Activation manuelle admin' : 'Achat direct utilisateur');

      entries.push({
        entryId: `profile_${u.id}`,
        userId: u.id,
        user: u,
        plan: null,
        displayName,
        displayPhone,
        rawPhone: String(u.phone || ''),
        flag: ownerCountry?.flag || '🌍',
        countryName,
        vipLevel: levelInfo.levelLabel,
        vipPlanName: levelInfo.planName,
        vipDisplay: levelInfo.displayLabel,
        activatedAt,
        activatedMs,
        vipActiveParAdmin: isAdminOrigin,
        activatedBySource: source,
        activatedByAdminId: u.vip_activated_by_admin_id || null,
        activatedByLabel,
        reason: reasonLabel,
        durationLabel,
        statusLabel: statusInfo.label,
        isActive: statusInfo.isActive,
      });
    }

    entries.sort((a, b) => b.activatedMs - a.activatedMs);

    const historyMap = {};
    for (const entry of entries) {
      if (!historyMap[entry.userId]) historyMap[entry.userId] = [];
      historyMap[entry.userId].push(entry);
    }

    // Construire la liste exacte des Actifs VIP (1 ligne par utilisateur compté dans activeVipCount)
    const activeVipIds = new Set();
    for (const p of userPlans) {
      if (p.status === 'active') activeVipIds.add(p.user_id);
    }
    for (const u of users) {
      if (u.has_purchased || u.has_active_vip) activeVipIds.add(u.id);
    }

    const activeUsersList = [];
    for (const uid of activeVipIds) {
      const owner = usersById[uid];
      if (!owner) continue;
      const userEntries = historyMap[uid] || [];
      const activePlanEntry = userEntries.find((item) => item.plan?.status === 'active') || userEntries[0] || null;

      // Règle stricte sur profiles.vip_active_par_admin (true = activé par admin, false/null = acheté par eux-mêmes)
      let isAdminUser = false;
      if (typeof owner.vip_active_par_admin === 'boolean') {
        isAdminUser = owner.vip_active_par_admin;
      } else if (activePlanEntry) {
        isAdminUser = Boolean(activePlanEntry.vipActiveParAdmin);
      } else {
        isAdminUser = inferOrigin(owner, owner, false) === 'admin';
      }

      if (activePlanEntry) {
        activeUsersList.push({
          ...activePlanEntry,
          entryId: `vip_user_${uid}`,
          vipActiveParAdmin: isAdminUser,
          activatedBySource: isAdminUser ? 'admin' : 'paiement',
          activatedAt:
            owner.vip_active_le ||
            activePlanEntry.activatedAt ||
            owner.vip_activated_at ||
            owner.created_at,
          activatedByLabel: isAdminUser
            ? owner.vip_active_par_nom ||
              owner.vip_activated_by_admin_name ||
              activePlanEntry.activatedByLabel ||
              'Administrateur'
            : 'Achat utilisateur',
        });
      } else {
        const vipText = String(owner.current_vip || owner.vip_name || '').trim();
        const levelInfo = getVipLevelInfo(null, vipText || 'VIP 1');
        const ownerCountry = findCountryByInput(owner.country, owner.phone);
        const countryName = owner.country || ownerCountry?.name || 'Zone XOF';
        const displayName = owner.full_name || owner.name || `Membre ${countryName}`;
        const displayPhone = formatDisplayPhone(owner.phone || '', owner.country);
        const activatedAt = owner.vip_active_le || owner.vip_activated_at || owner.created_at;
        const activatedMs = new Date(activatedAt || 0).getTime() || 0;
        const statusInfo = getVipEntryStatus(null, owner);

        activeUsersList.push({
          entryId: `vip_user_${uid}`,
          userId: owner.id,
          user: owner,
          plan: null,
          displayName,
          displayPhone,
          rawPhone: String(owner.phone || ''),
          flag: ownerCountry?.flag || '🌍',
          countryName,
          vipLevel: levelInfo.levelLabel,
          vipPlanName: levelInfo.planName,
          vipDisplay: levelInfo.displayLabel,
          activatedAt,
          activatedMs,
          vipActiveParAdmin: isAdminUser,
          activatedBySource: isAdminUser ? 'admin' : 'paiement',
          activatedByAdminId: owner.vip_activated_by_admin_id || null,
          activatedByLabel: isAdminUser
            ? owner.vip_active_par_nom || owner.vip_activated_by_admin_name || 'Administrateur'
            : 'Achat utilisateur',
          reason:
            owner.vip_activation_reason ||
            (isAdminUser ? 'Activation manuelle admin' : 'Achat direct utilisateur'),
          durationLabel: getDurationLabelFromPlan(null, owner),
          statusLabel: statusInfo.label,
          isActive: statusInfo.isActive,
        });
      }
    }

    activeUsersList.sort(
      (a, b) =>
        (new Date(b.activatedAt || 0).getTime() || 0) -
        (new Date(a.activatedAt || 0).getTime() || 0)
    );

    return {
      allVipEntries: entries,
      vipHistoryByUserId: historyMap,
      activeVipUsersList: activeUsersList,
    };
  }, [userPlans, users, usersById, transactions]);

  const adminManualVipEntries = useMemo(
    () => activeVipUsersList.filter((entry) => entry.vipActiveParAdmin === true),
    [activeVipUsersList]
  );

  const selfPurchasedVipEntries = useMemo(
    () => activeVipUsersList.filter((entry) => !entry.vipActiveParAdmin),
    [activeVipUsersList]
  );

  const filteredVipEntries = useMemo(() => {
    const base =
      vipOriginFilter === 'admin' ? adminManualVipEntries : selfPurchasedVipEntries;

    const q = vipSearch.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    if (!q) return base;

    return base.filter((entry) => {
      return (
        entry.displayName.toLowerCase().includes(q) ||
        entry.displayPhone.toLowerCase().includes(q) ||
        entry.rawPhone.toLowerCase().includes(q) ||
        (qDigits.length >= 2 && entry.rawPhone.replace(/\D/g, '').includes(qDigits)) ||
        entry.countryName.toLowerCase().includes(q) ||
        entry.vipLevel.toLowerCase().includes(q) ||
        entry.vipDisplay.toLowerCase().includes(q) ||
        entry.reason.toLowerCase().includes(q) ||
        entry.activatedByLabel.toLowerCase().includes(q)
      );
    });
  }, [
    adminManualVipEntries,
    selfPurchasedVipEntries,
    vipOriginFilter,
    vipSearch,
  ]);

  // Son, vibration et titre de l'onglet dès qu'un nouveau retrait arrive
  useEffect(() => {
    if (!isAdminAuthorized) return;
    const prevTitle = 'Pi Invest Africa';
    document.title =
      pendingWithdrawals.length > 0
        ? `(${pendingWithdrawals.length}) Nouveau retrait - Admin Pi Invest Africa`
        : prevTitle;

    return () => {
      document.title = prevTitle;
    };
  }, [isAdminAuthorized, pendingWithdrawals.length]);

  useEffect(() => {
    if (!isAdminAuthorized || loading) return;
    const nextIds = new Set(pendingWithdrawals.map((w) => w.id));

    if (!initialWithdrawalsLoadedRef.current) {
      knownPendingIdsRef.current = nextIds;
      initialWithdrawalsLoadedRef.current = true;
      return;
    }

    const newlyArrived = pendingWithdrawals.filter((w) => !knownPendingIdsRef.current.has(w.id));
    knownPendingIdsRef.current = nextIds;

    if (newlyArrived.length > 0) {
      playAdminNotificationSound();
      const first = newlyArrived[0];
      const owner = usersById[first.user_id];
      const who =
        owner?.full_name ||
        owner?.name ||
        (owner?.phone ? formatDisplayPhone(owner.phone) : first.phone_number || 'Utilisateur');
      const wDisplay = resolveWithdrawalDisplayData(first, owner);
      notifySuccess(
        `Nouveau retrait : ${who} - ${formatFCFA(first.amount)} (${wDisplay.flag} ${wDisplay.methodAndCountry})`
      );
    }
  }, [isAdminAuthorized, loading, pendingWithdrawals, usersById, notifySuccess]);

  const handleOpenWithdrawalFromNotification = (withdrawal) => {
    setNotifOpen(false);
    setActiveSection('withdrawals');
    setWithdrawalFilter('pending');
    setHighlightedWithdrawalId(withdrawal.id);
    setTimeout(() => {
      const el = document.getElementById(`withdrawal-card-${withdrawal.id}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 80);
    setTimeout(() => {
      setHighlightedWithdrawalId((curr) => (curr === withdrawal.id ? null : curr));
    }, 4500);
  };

  const getUserVipLabel = (u) => {
    const vipText = u.current_vip || u.vip_name;
    if (vipText && vipText !== 'Aucun') return vipText;
    if (activePlansByUser[u.id]) return activePlansByUser[u.id];
    return u.has_purchased || u.has_active_vip ? 'VIP Actif' : 'Aucun';
  };

  // Copier le numéro Mobile Money du destinataire en 1 clic
  const handleCopyRecipientPhone = async (withdrawal) => {
    const owner = usersById[withdrawal.user_id];
    const wDisplay = resolveWithdrawalDisplayData(withdrawal, owner);
    if (!wDisplay.rawReceptionPhone) {
      notifyError('Aucun numéro disponible à copier.');
      return;
    }
    const normalized = wDisplay.receptionPhone.replace(/\s+/g, '');
    try {
      await navigator.clipboard.writeText(normalized);
      setCopiedWithdrawalId(withdrawal.id);
      notifySuccess(`Numéro copié : ${wDisplay.receptionPhone}`);
      setTimeout(() => {
        setCopiedWithdrawalId((curr) => (curr === withdrawal.id ? null : curr));
      }, 2000);
    } catch {
      notifySuccess(`Numéro à payer : ${wDisplay.receptionPhone}`);
    }
  };

  // Actions Utilisateurs
  const handleSubmitBalanceAdjustment = async (e) => {
    e.preventDefault();
    if (!balanceModalUser) return;

    const amount = Math.floor(Number(balanceAmountInput));
    if (!Number.isFinite(amount) || amount <= 0) {
      notifyError('Veuillez saisir un montant XOF valide supérieur à 0.');
      return;
    }

    const currentBal = getUserBalance(balanceModalUser);
    if (balanceDirection === 'debit' && amount > currentBal) {
      notifyError('Impossible de débiter plus que le solde actuel de ce membre.');
      return;
    }

    const newBalance =
      balanceDirection === 'credit' ? currentBal + amount : currentBal - amount;

    setBusyKey(`balance_${balanceModalUser.id}`);
    try {
      const { error: updateErr } = await updateUserBalanceResilient(
        supabase,
        balanceModalUser.id,
        newBalance
      );

      if (updateErr) {
        notifyError(updateErr.message || 'Erreur lors de la mise à jour du solde.');
        return;
      }

      try {
        await logTransaction({
          userId: balanceModalUser.id,
          type: balanceDirection === 'credit' ? 'admin_credit' : 'admin_debit',
          title:
            balanceDirection === 'credit'
              ? 'Crédit manuel administrateur'
              : 'Débit manuel administrateur',
          amount,
          status: 'completed',
          phoneNumber: balanceModalUser.phone,
          country: balanceModalUser.country,
        });
      } catch {
        // Ne pas bloquer la mise à jour du solde si la journalisation échoue
      }

      await fetchAdminData();
      if (resolvedProfile && balanceModalUser.id === resolvedProfile.id && onRefreshCurrentUser) {
        await onRefreshCurrentUser();
      }

      notifySuccess(
        `${balanceDirection === 'credit' ? 'Crédit' : 'Débit'} de ${formatXOF(amount)} effectué.`
      );
      setBalanceModalUser(null);
      setBalanceAmountInput('');
    } catch (err) {
      notifyError(err instanceof Error ? err.message : 'Erreur opération solde.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAdminResetPassword = async (targetUserId, newPassword) => {
    if (!targetUserId) return;
    const cleanPwd = (newPassword || '').trim();
    if (cleanPwd.length < 6) {
      notifyError('Le nouveau mot de passe doit contenir au moins 6 caractères.');
      return;
    }

    setBusyKey(`password_${targetUserId}`);
    setPasswordSuccessMsg(null);

    try {
      const { error } = await adminResetUserPassword(supabase, targetUserId, cleanPwd);
      if (error) {
        notifyError(error.message || 'Impossible de modifier le mot de passe.');
        return;
      }

      setPasswordSuccessMsg('Mot de passe modifié avec succès !');
      notifySuccess('Mot de passe modifié avec succès !');

      // Fermeture douce après confirmation visuelle
      setTimeout(() => {
        setPasswordModalUser(null);
        setNewPasswordInput('');
        setConfirmPasswordInput('');
        setPasswordSuccessMsg(null);
      }, 1200);
    } catch (err) {
      notifyError(err instanceof Error ? err.message : 'Erreur modification mot de passe.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSubmitPasswordUpdate = async (e) => {
    e.preventDefault();
    if (!passwordModalUser) return;
    await handleAdminResetPassword(passwordModalUser.id, newPasswordInput);
  };

  const handleOpenActivateVipModal = (targetUser) => {
    setVipModalUser(targetUser);
    setSelectedVipOptionId(ADMIN_VIP_OPTIONS[0].id);
    setSelectedVipDurationDays(30);
    setVipActivationReason('');
  };

  const handleConfirmActivateVip = async (e) => {
    e.preventDefault();
    if (!vipModalUser) return;

    const chosen = ADMIN_VIP_OPTIONS.find((opt) => opt.id === selectedVipOptionId);
    if (!chosen) return;

    const cleanReason = vipActivationReason.trim();
    if (!cleanReason) {
      notifyError("Veuillez saisir la raison de l'activation VIP.");
      return;
    }

    setBusyKey(`vip_add_${vipModalUser.id}`);
    try {
      const res = await adminActivateVipPlanRpc(supabase, vipModalUser.id, chosen.id, {
        durationDays: selectedVipDurationDays,
        reason: cleanReason,
        adminId: resolvedProfile?.id || null,
        adminName: resolvedAdminDisplayName,
      });
      if (!res.success) {
        notifyError(res.error || "Erreur lors de l'activation du plan VIP.");
        return;
      }

      markLocalReferralActive(vipModalUser.id, chosen.price, chosen.plan_name);

      await fetchAdminData();
      if (resolvedProfile && vipModalUser.id === resolvedProfile.id && onRefreshCurrentUser) {
        await onRefreshCurrentUser();
      }

      const durationText =
        selectedVipDurationDays <= 0 ? 'À vie' : `${selectedVipDurationDays} jours`;
      notifySuccess(
        `${chosen.plan_name} activé (${durationText}) pour ${formatDisplayPhone(vipModalUser.phone)}.`
      );
      setVipModalUser(null);
      setVipActivationReason('');
    } catch (err) {
      notifyError(err instanceof Error ? err.message : 'Erreur activation VIP.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCancelVipForUser = async (targetUser) => {
    setBusyKey(`vip_cancel_${targetUser.id}`);
    try {
      // Conserver l'historique VIP : marquer uniquement les plans actifs comme 'cancelled' sans les supprimer
      await supabase
        .from('user_plans')
        .update({ status: 'cancelled' })
        .eq('user_id', targetUser.id)
        .eq('status', 'active');

      const { error: updateErr } = await updateProfileVipResilient(supabase, targetUser.id, {
        isVipActive: false,
        vipName: 'Aucun',
      });

      if (updateErr) {
        notifyError(updateErr.message || 'Erreur lors de la résiliation VIP.');
        return;
      }

      markLocalReferralInactive(targetUser.id);
      await fetchAdminData();
      if (resolvedProfile && targetUser.id === resolvedProfile.id && onRefreshCurrentUser) {
        await onRefreshCurrentUser();
      }

      notifySuccess(`Plan VIP résilié pour ${formatDisplayPhone(targetUser.phone)}.`);
    } catch (err) {
      notifyError(err instanceof Error ? err.message : 'Erreur résiliation VIP.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmDeleteUser = async () => {
    if (!deleteModalUser) return;
    const targetUserId = deleteModalUser.id;

    if (resolvedProfile && targetUserId === resolvedProfile.id) {
      notifyError('Impossible de supprimer votre propre compte administrateur actif.');
      return;
    }

    setBusyKey(`delete_user_${targetUserId}`);
    try {
      const { error: rpcErr } = await supabase.rpc('admin_delete_user', {
        target_user_id: targetUserId,
      });

      if (rpcErr) {
        // Repli ordonné sans blocage de clé étrangère (user_plans -> transactions -> profiles)
        const { error: plansDelErr } = await supabase
          .from('user_plans')
          .delete()
          .eq('user_id', targetUserId);

        if (plansDelErr) {
          notifyError(plansDelErr.message || 'Impossible de supprimer les plans VIP associés.');
          return;
        }

        const { error: txDelErr } = await supabase
          .from('transactions')
          .delete()
          .eq('user_id', targetUserId);

        if (txDelErr) {
          notifyError(txDelErr.message || 'Impossible de supprimer les transactions associées.');
          return;
        }

        await supabase
          .from('referrals')
          .delete()
          .or(`parrain_id.eq.${targetUserId},filleul_id.eq.${targetUserId}`);

        const { error: profileDeleteErr } = await supabase
          .from('profiles')
          .delete()
          .eq('id', targetUserId);

        if (profileDeleteErr) {
          notifyError(
            profileDeleteErr.message ||
              rpcErr.message ||
              'Impossible de supprimer cet utilisateur (vérifiez schema.sql dans Supabase).'
          );
          return;
        }
      }

      removeLocalReferralUser(targetUserId);
      setUsers((prev) => prev.filter((u) => u.id !== targetUserId));
      setUserPlans((prev) => prev.filter((p) => p.user_id !== targetUserId));
      setTransactions((prev) => prev.filter((t) => t.user_id !== targetUserId));
      setReferrals((prev) =>
        prev.filter((r) => r.parrain_id !== targetUserId && r.filleul_id !== targetUserId)
      );

      setDeleteModalUser(null);
      notifySuccess('Le compte utilisateur a été supprimé avec succès.');
    } catch (err) {
      notifyError(err instanceof Error ? err.message : 'Erreur lors de la suppression du compte.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleExportLeaderboardCsv = () => {
    if (filteredLeaderboard.length === 0) {
      notifyError('Aucune donnée de classement à exporter pour ce filtre.');
      return;
    }

    const headers = [
      'Rang',
      'Nom',
      'Téléphone',
      'Pays',
      'Code Parrain',
      'Invités',
      'Invités Actifs (>=2000 FCFA)',
      'Total Dépôts Filleuls (FCFA)',
      'Commission Gagnée (FCFA)',
      'Dernière Invitation',
    ];

    const lines = [headers.map(csvSafeCell).join(';')];
    for (const entry of filteredLeaderboard) {
      const row = [
        `#${entry.rank}`,
        entry.displayName,
        entry.displayPhone,
        entry.countryName,
        entry.inviteCode,
        entry.invitesCount,
        entry.activeInvitesCount,
        entry.totalFilleulDeposits,
        entry.commissionEarned,
        entry.lastInviteDate ? formatDateTimeFR(entry.lastInviteDate) : '-',
      ];
      lines.push(row.map(csvSafeCell).join(';'));
    }

    const csvContent = `\uFEFF${lines.join('\r\n')}`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `classement-parrainage-${leaderboardPeriod}-${dateStamp}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    notifySuccess('Classement exporté en CSV (Excel).');
  };

  // Actions Recharges (Validation atomique confirm_recharge)
  const handleConfirmRecharge = async (tx) => {
    setBusyKey(`recharge_${tx.id}`);
    try {
      const { data, error } = await supabase.rpc('confirm_recharge', {
        p_transaction_id: tx.id,
      });

      if (error) {
        notifyError(error.message || 'Erreur lors de la validation de la recharge.');
        return;
      }
      if (data && data.success === false) {
        notifyError(data.error || 'Erreur lors de la validation.');
        return;
      }

      notifySuccess(`Recharge de ${formatFCFA(tx.amount || tx.montant || 0)} validée avec succès !`);
      await fetchAdminData({ silent: true });
      if (onRefreshCurrentUser) await onRefreshCurrentUser();
    } catch (err) {
      notifyError(err instanceof Error ? err.message : 'Erreur validation recharge.');
    } finally {
      setBusyKey(null);
    }
  };

  // Actions Retraits manuels (Validation / Refus atomiques)
  const handleMarkWithdrawalSuccess = async (withdrawal) => {
    setBusyKey(`credit_${withdrawal.id}`);

    try {
      const { data: rpcData, error: rpcErr } = await supabase.rpc(
        'admin_approve_manual_withdrawal',
        { p_tx_id: withdrawal.id }
      );

      if (!rpcErr && rpcData && rpcData.success) {
        await fetchAdminData({ silent: true });
        if (onRefreshCurrentUser) await onRefreshCurrentUser();
        notifySuccess(
          `Retrait de ${formatFCFA(withdrawal.amount)} validé et marqué comme Reçu.`
        );
        return;
      }

      if (rpcData && rpcData.success === false && rpcData.error) {
        notifyError(rpcData.error);
        return;
      }

      // Repli si la migration RPC n'a pas encore été exécutée
      const receiptRef = `REC-PI-${Math.floor(1000 + Math.random() * 9000)}`;
      const formattedAmt = formatFCFA(withdrawal.amount);
      const updatedTitle = `Retrait ${formattedAmt} - Reçu`;
      const updatedDesc = `Retrait ${formattedAmt} - Reçu (${receiptRef})`;

      const { error: fullUpdateErr } = await supabase
        .from('transactions')
        .update({
          status: 'completed',
          receipt_ref: receiptRef,
          title: updatedTitle,
          description: updatedDesc,
        })
        .eq('id', withdrawal.id)
        .eq('status', 'pending');

      if (fullUpdateErr) {
        const { error: fallbackErr } = await supabase
          .from('transactions')
          .update({
            status: 'completed',
            description: updatedDesc,
          })
          .eq('id', withdrawal.id)
          .eq('status', 'pending');

        if (fallbackErr) {
          notifyError(fallbackErr.message || 'Impossible de valider le retrait.');
          return;
        }
      }

      await fetchAdminData({ silent: true });
      if (onRefreshCurrentUser) await onRefreshCurrentUser();
      notifySuccess(`Retrait de ${formattedAmt} validé et marqué comme Reçu.`);
    } catch (err) {
      notifyError(err instanceof Error ? err.message : 'Erreur lors de la validation.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRejectWithdrawal = async (withdrawal) => {
    setBusyKey(`reject_${withdrawal.id}`);
    try {
      const { data: rpcData, error: rpcErr } = await supabase.rpc(
        'admin_reject_manual_withdrawal',
        { p_tx_id: withdrawal.id }
      );

      if (!rpcErr && rpcData && rpcData.success) {
        await fetchAdminData({ silent: true });
        if (onRefreshCurrentUser) await onRefreshCurrentUser();
        notifySuccess(
          `Retrait refusé et ${formatFCFA(withdrawal.amount)} remboursés sur le solde de l'utilisateur.`
        );
        return;
      }

      if (rpcData && rpcData.success === false && rpcData.error) {
        notifyError(rpcData.error);
        return;
      }

      // Repli si la migration RPC n'a pas encore été exécutée
      const formattedAmt = formatFCFA(withdrawal.amount);
      const { data: updatedRows, error: txUpdateErr } = await supabase
        .from('transactions')
        .update({
          status: 'rejected',
          title: `Retrait ${formattedAmt} - Refusé - Remboursé`,
          description: `Retrait ${formattedAmt} - Refusé - Remboursé sur votre solde`,
        })
        .eq('id', withdrawal.id)
        .eq('status', 'pending')
        .select('id');

      if (txUpdateErr) {
        notifyError(txUpdateErr.message || 'Impossible de refuser la demande.');
        return;
      }

      if (!updatedRows || updatedRows.length === 0) {
        notifyError('Ce retrait a déjà été traité.');
        await fetchAdminData({ silent: true });
        return;
      }

      const { data: userRow, error: userFetchErr } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', withdrawal.user_id)
        .single();

      if (!userFetchErr && userRow) {
        const refundedBalance =
          getUserBalance(userRow) + Number(withdrawal.amount || 0);

        await updateUserBalanceResilient(supabase, withdrawal.user_id, refundedBalance);

        await logTransaction({
          userId: withdrawal.user_id,
          type: 'refund',
          title: `Remboursement retrait refusé (${formattedAmt})`,
          amount: Number(withdrawal.amount || 0),
          status: 'completed',
          phoneNumber: userRow.phone,
          country: userRow.country,
        });
      }

      await fetchAdminData({ silent: true });
      if (onRefreshCurrentUser) await onRefreshCurrentUser();
      notifySuccess(
        `Retrait refusé et ${formattedAmt} remboursés sur le solde de l'utilisateur.`
      );
    } catch (err) {
      notifyError(err instanceof Error ? err.message : 'Erreur refus retrait.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleBackfillCommissions = async () => {
    setBusyKey('backfill_commissions');
    try {
      const { data, error } = await supabase.rpc('backfill_missing_vip_commissions');
      if (error) {
        notifyError(
          error.message ||
            'Exécutez d’abord la migration SQL dans Supabase avant de recalculer.'
        );
        return;
      }

      const res = data || {};
      const totalCredited = Number(res.total_credited || 0);
      const repairedLinks = Number(res.repaired_links || 0);
      await fetchAdminData();
      if (onRefreshCurrentUser) await onRefreshCurrentUser();

      notifySuccess(
        totalCredited > 0
          ? `Commissions recalculées : +${formatFCFA(totalCredited)} crédités (${repairedLinks} lien(s) réparé(s)).`
          : `Vérification terminée : aucune commission manquée (${repairedLinks} lien(s) vérifié(s)).`
      );
    } catch (err) {
      notifyError(err instanceof Error ? err.message : 'Erreur recalcul commissions.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAdminLogout = async () => {
    setDrawerOpen(false);
    if (onLogout) {
      await onLogout();
      return;
    }
    await supabase.auth.signOut();
    redirectToHome();
  };

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-[#f4f3f8] flex items-center justify-center p-6">
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm px-6 py-5 text-center space-y-2">
          <ShieldCheck className="w-8 h-8 text-[#5B2E91] mx-auto animate-pulse" />
          <p className="text-xs font-semibold text-slate-600">
            Vérification des accès administrateur...
          </p>
        </div>
      </div>
    );
  }

  if (!isAdminAuthorized) {
    return (
      <div className="min-h-screen bg-[#f4f3f8] flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white rounded-3xl border border-slate-100 shadow-sm p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-serif font-bold text-slate-900">Accès refusé</h1>
          <p className="text-xs text-slate-500 leading-relaxed">
            Cet espace est strictement réservé à l&apos;administrateur Pi Invest Africa.
          </p>
          <button
            type="button"
            onClick={redirectToHome}
            className="w-full py-3 rounded-xl bg-[#5B2E91] text-white font-semibold text-xs"
          >
            Retour à l&apos;accueil
          </button>
        </div>
      </div>
    );
  }

  const sectionBreadcrumb =
    activeSection === 'dashboard'
      ? 'Tableau de bord'
      : activeSection === 'users'
      ? 'Utilisateurs'
      : activeSection === 'vip_users'
      ? 'Utilisateurs VIP'
      : activeSection === 'leaderboard'
      ? 'Classement Parrainage'
      : 'Demandes de retrait';

  return (
    <div className="min-h-screen bg-[#f4f3f8] text-slate-900">
      {/* Alerte locale si monté hors App.tsx */}
      {localAlert && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-[60] w-[92%] max-w-md">
          <div
            className={`rounded-2xl px-4 py-3 text-xs font-semibold shadow-lg border ${
              localAlert.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {localAlert.message}
          </div>
        </div>
      )}

      {/* HEADER SUPÉRIEUR */}
      <header className="sticky top-9 z-30 bg-white/95 backdrop-blur-md border-b border-slate-100 shadow-2xs">
        <div className="max-w-3xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="w-10 h-10 rounded-xl bg-[#f4f3f8] hover:bg-purple-50 border border-slate-200/70 flex items-center justify-center text-[#5B2E91] transition shrink-0"
              aria-label="Ouvrir le menu d'administration"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <p className="text-[11px] font-bold text-[#5B2E91] uppercase tracking-wider truncate">
                Pi Invest Africa
              </p>
              <p className="text-xs font-semibold text-slate-600 truncate">
                Administration / {sectionBreadcrumb}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Cloche 🔔 Notifications Retraits en temps réel */}
            <div ref={bellContainerRef} className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((prev) => !prev)}
                className="relative w-10 h-10 rounded-full bg-[#f4f3f8] hover:bg-purple-50 border border-slate-200/80 flex items-center justify-center text-[#5B2E91] transition active:scale-95"
                aria-label="Notifications des demandes de retrait"
              >
                <Bell className={`w-5 h-5 ${pendingWithdrawals.length > 0 ? 'animate-pulse' : ''}`} />
                {pendingWithdrawals.length > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1.5 rounded-full bg-red-600 text-white text-[10px] font-extrabold flex items-center justify-center shadow-sm ring-2 ring-white">
                    {pendingWithdrawals.length}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-[min(92vw,360px)] rounded-2xl bg-white border border-slate-200 shadow-2xl z-50 overflow-hidden">
                  <div className="px-4 py-3 bg-[#5B2E91] text-white flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Bell className="w-4 h-4 text-[#F5A623]" />
                      <span className="text-xs font-extrabold">
                        Notifications retraits ({pendingWithdrawals.length})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="text-white/80 hover:text-white p-0.5"
                      aria-label="Fermer les notifications"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {pendingWithdrawals.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      Aucun retrait en attente pour le moment.
                    </div>
                  ) : (
                    <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                      {pendingWithdrawals.map((w) => {
                        const owner = usersById[w.user_id];
                        const wDisplay = resolveWithdrawalDisplayData(w, owner);
                        const userNameOrPhone =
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
                            onClick={() => handleOpenWithdrawalFromNotification(w)}
                            className="w-full text-left px-4 py-3 hover:bg-purple-50/70 transition space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-extrabold text-slate-900 truncate">
                                Nouveau retrait - {userNameOrPhone}
                              </span>
                              <span className="px-2 py-0.5 rounded-full bg-orange-50 border border-orange-200 text-orange-600 text-[10px] font-bold shrink-0">
                                En cours
                              </span>
                            </div>
                            <p className="text-xs font-bold text-[#5B2E91]">
                              {formatFCFA(w.amount)} · {wDisplay.flag} {wDisplay.methodAndCountry} ·{' '}
                              <span className="font-normal text-slate-500">
                                {formatRelativeTimeFR(w.created_at)}
                              </span>
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="p-2.5 bg-slate-50 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        setActiveSection('withdrawals');
                        setWithdrawalFilter('pending');
                      }}
                      className="w-full py-2 rounded-xl bg-[#5B2E91] hover:bg-[#4A227A] text-white text-xs font-bold transition"
                    >
                      Voir toutes les demandes de retrait
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => fetchAdminData()}
              disabled={loading}
              className="rounded-full px-3.5 sm:px-4 py-2 text-white bg-[#5B2E91] hover:bg-[#4A227A] text-xs font-semibold flex items-center gap-1.5 shadow-sm transition active:scale-95 shrink-0 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Actualiser</span>
            </button>
          </div>
        </div>
      </header>

      {/* MENU DE NAVIGATION LATÉRALE (DRAWER) */}
      {drawerOpen && (
        <div
          onClick={() => setDrawerOpen(false)}
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex"
          role="dialog"
          aria-modal="true"
          aria-label="Menu d'administration"
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            className="w-72 max-w-[82vw] bg-white h-full p-5 flex flex-col justify-between shadow-2xl border-r border-slate-100"
          >
            <div>
              <div className="flex items-center justify-between pb-4 border-b border-slate-100">
                <div>
                  <span className="text-[10px] font-bold tracking-wider uppercase text-[#F5A623] block">
                    ESPACE ADMIN
                  </span>
                  <h2 className="text-lg font-serif font-bold text-slate-900">
                    Pi Invest Africa
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="w-8 h-8 rounded-full bg-purple-50 text-[#5B2E91] flex items-center justify-center hover:bg-purple-100 transition"
                  aria-label="Fermer le menu"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <nav className="mt-4 space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setActiveSection('dashboard');
                    setDrawerOpen(false);
                  }}
                  className={`w-full px-3.5 py-3 rounded-xl text-xs font-semibold flex items-center gap-3 transition ${
                    activeSection === 'dashboard'
                      ? 'bg-[#5B2E91] text-white shadow-sm'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <BarChart3 className="w-4 h-4 shrink-0" />
                  <span>Tableau de bord</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveSection('users');
                    setDrawerOpen(false);
                  }}
                  className={`w-full px-3.5 py-3 rounded-xl text-xs font-semibold flex items-center justify-between transition ${
                    activeSection === 'users'
                      ? 'bg-[#5B2E91] text-white shadow-sm'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Users className="w-4 h-4 shrink-0" />
                    <span>Utilisateurs</span>
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      activeSection === 'users'
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {users.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveSection('withdrawals');
                    setDrawerOpen(false);
                  }}
                  className={`w-full px-3.5 py-3 rounded-xl text-xs font-semibold flex items-center justify-between transition ${
                    activeSection === 'withdrawals'
                      ? 'bg-[#5B2E91] text-white shadow-sm'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <ArrowUpRight className="w-4 h-4 shrink-0" />
                    <span>Demandes de retrait</span>
                  </span>
                  {pendingWithdrawals.length > 0 && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        activeSection === 'withdrawals'
                          ? 'bg-[#F5A623] text-[#1a0933]'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {pendingWithdrawals.length}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveSection('vip_users');
                    setDrawerOpen(false);
                  }}
                  className={`w-full px-3.5 py-3 rounded-xl text-xs font-semibold flex items-center justify-between transition ${
                    activeSection === 'vip_users'
                      ? 'bg-[#5B2E91] text-white shadow-sm'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Crown className="w-4 h-4 shrink-0" />
                    <span>Utilisateurs VIP</span>
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      activeSection === 'vip_users'
                        ? 'bg-white/20 text-white'
                        : 'bg-purple-50 text-[#5B2E91] border border-purple-200'
                    }`}
                  >
                    {activeVipUsersList.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setActiveSection('leaderboard');
                    setDrawerOpen(false);
                  }}
                  className={`w-full px-3.5 py-3 rounded-xl text-xs font-semibold flex items-center justify-between transition ${
                    activeSection === 'leaderboard'
                      ? 'bg-[#5B2E91] text-white shadow-sm'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Trophy className="w-4 h-4 shrink-0" />
                    <span>Top Inviteurs</span>
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      activeSection === 'leaderboard'
                        ? 'bg-white/20 text-white'
                        : 'bg-amber-50 text-amber-700 border border-amber-200'
                    }`}
                  >
                    {leaderboardData.length}
                  </span>
                </button>
              </nav>
            </div>

            <div className="space-y-2.5 pt-4 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  redirectToHome();
                }}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#5B2E91]/30 text-[#5B2E91] hover:bg-purple-50 text-xs font-semibold flex items-center justify-center gap-2 transition"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Retour à l&apos;app</span>
              </button>

              <button
                type="button"
                onClick={handleAdminLogout}
                className="w-full px-3.5 py-2.5 rounded-xl border border-rose-200 bg-rose-50/60 hover:bg-rose-100/70 text-rose-600 text-xs font-semibold flex items-center justify-center gap-2 transition"
              >
                <LogOut className="w-4 h-4" />
                <span>Déconnexion</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* CONTENU PRINCIPAL */}
      <main className="max-w-3xl mx-auto px-4 py-5 pb-16 space-y-5">
        {/* Bandeau d'alerte visible tout en haut lorsqu'un retrait est en attente */}
        {pendingWithdrawals.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setActiveSection('withdrawals');
              setWithdrawalFilter('pending');
            }}
            className="w-full rounded-2xl bg-gradient-to-r from-orange-500 to-amber-500 text-white p-3.5 shadow-md flex items-center justify-between gap-3 text-left transition hover:brightness-105 active:scale-[0.99]"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center shrink-0">
                <Bell className="w-5 h-5 text-white" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-extrabold truncate">
                  {pendingWithdrawals.length} demande
                  {pendingWithdrawals.length > 1 ? 's' : ''} de retrait en attente !
                </p>
                <p className="text-[11px] text-white/90 truncate">
                  Cliquez ici pour ouvrir &laquo; Demandes de retrait &raquo; et payer.
                </p>
              </div>
            </div>
            <span className="px-3 py-1 rounded-full bg-white text-orange-600 text-[11px] font-extrabold shrink-0">
              Traiter
            </span>
          </button>
        )}

        {/* Sélecteur rapide mobile en plus du Drawer */}
        <div className="bg-white rounded-2xl p-1.5 border border-slate-100 shadow-sm grid grid-cols-2 sm:grid-cols-6 gap-1.5">
          {[
            { key: 'withdrawals', label: `Retraits (${pendingWithdrawals.length})` },
            { key: 'recharges', label: `Recharges (${pendingRecharges.length})` },
            { key: 'vip_users', label: `Actifs VIP (${activeVipUsersList.length})` },
            { key: 'leaderboard', label: 'Top Inviteurs' },
            { key: 'users', label: `Utilisateurs (${users.length})` },
            { key: 'dashboard', label: 'Tableau de bord' },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveSection(tab.key)}
              className={`py-2.5 px-2 rounded-xl text-xs font-semibold transition truncate ${
                activeSection === tab.key
                  ? 'bg-[#5B2E91] text-white shadow-xs'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* ================================================================ */}
        {/* VUE 1 : STATISTIQUES (CARTES DU TABLEAU DE BORD)                 */}
        {/* ================================================================ */}
        {activeSection === 'dashboard' && (
          <div className="space-y-4">
            <div className="px-1">
              <h1 className="text-2xl font-serif font-bold text-slate-900">
                Tableau de bord Admin
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Vue d&apos;ensemble en temps réel de la plateforme Pi Invest Africa.
              </p>
            </div>

            <div className="space-y-3.5">
              {/* Carte 1 : Nombre total d'utilisateurs */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => setActiveSection('users')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') setActiveSection('users');
                }}
                className="bg-white rounded-3xl p-5 border border-slate-100 shadow-sm flex items-center justify-between cursor-pointer hover:border-purple-200 transition"
              >
                <div>
                  <p className="text-xs font-medium text-slate-500">
                    Nombre total d&apos;utilisateurs
                  </p>
                  <p className="text-3xl font-extrabold font-mono-num text-slate-900 mt-1.5">
                    {users.length}
                  </p>
                  <p className="text-[11px] text-[#5B2E91] font-semibold mt-1">
                    Comptes enregistrés
                  </p>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-purple-50 border border-purple-100 flex items-center justify-center text-[#5B2E91] shrink-0">
                  <User className="w-6 h-6" />
                </div>
              </div>

              {/* Carte 2 : Actifs VIP */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => setActiveSection('vip_users')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') setActiveSection('vip_users');
                }}
                className="bg-white rounded-3xl p-5 border border-slate-100 shadow-sm flex items-center justify-between cursor-pointer hover:border-amber-200 transition"
              >
                <div>
                  <p className="text-xs font-medium text-slate-500">Actifs VIP</p>
                  <p className="text-3xl font-extrabold font-mono-num text-slate-900 mt-1.5">
                    {activeVipCount}
                  </p>
                  <p className="text-[11px] text-[#F5A623] font-semibold mt-1">
                    Membres avec plan actif
                  </p>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-100 flex items-center justify-center text-[#F5A623] shrink-0">
                  <Award className="w-6 h-6" />
                </div>
              </div>

              {/* Carte 3 : Dépôts totaux (calculés depuis transactions) */}
              <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-sm flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-slate-500">Dépôts totaux</p>
                  <p className="text-3xl font-extrabold font-mono-num text-[#5B2E91] mt-1.5">
                    {formatXOF(totalDepositsXOF)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Somme des dépôts validés (transactions)
                  </p>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-purple-50 border border-purple-100 flex items-center justify-center text-[#5B2E91] shrink-0">
                  <Wallet className="w-6 h-6" />
                </div>
              </div>

              {/* Carte 4 : Retraits totaux (calculés depuis transactions) */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => {
                  setWithdrawalFilter('paid');
                  setActiveSection('withdrawals');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    setWithdrawalFilter('paid');
                    setActiveSection('withdrawals');
                  }
                }}
                className="bg-white rounded-3xl p-5 border border-slate-100 shadow-sm flex items-center justify-between cursor-pointer hover:border-emerald-200 transition"
              >
                <div>
                  <p className="text-xs font-medium text-slate-500">Retraits totaux</p>
                  <p className="text-3xl font-extrabold font-mono-num text-emerald-700 mt-1.5">
                    {formatXOF(totalWithdrawalsXOF)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Somme des retraits validés (transactions)
                  </p>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-700 shrink-0">
                  <ArrowUpRight className="w-6 h-6" />
                </div>
              </div>

              {/* Carte 5 : Solde total distribué (calculé depuis transactions) */}
              <div className="bg-white rounded-3xl p-5 border border-slate-100 shadow-sm flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-slate-500">Solde total distribué</p>
                  <p className="text-3xl font-extrabold font-mono-num text-slate-900 mt-1.5">
                    {formatXOF(totalDistributedXOF)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Bonus, gains VIP, commissions et crédits (transactions)
                  </p>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-100 flex items-center justify-center text-[#F5A623] shrink-0">
                  <TrendingUp className="w-6 h-6" />
                </div>
              </div>

              {/* Carte 6 : Retraits en attente */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => {
                  setWithdrawalFilter('pending');
                  setActiveSection('withdrawals');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    setWithdrawalFilter('pending');
                    setActiveSection('withdrawals');
                  }
                }}
                className="bg-white rounded-3xl p-5 border border-slate-100 shadow-sm flex items-center justify-between cursor-pointer hover:border-amber-200 transition"
              >
                <div>
                  <p className="text-xs font-medium text-slate-500">Retraits en attente</p>
                  <p className="text-3xl font-extrabold font-mono-num text-[#F5A623] mt-1.5">
                    {pendingWithdrawals.length}
                  </p>
                  <p className="text-[11px] text-amber-700 font-semibold mt-1">
                    Demandes à traiter
                  </p>
                </div>
                <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-100 flex items-center justify-center text-[#F5A623] shrink-0">
                  <Clock className="w-6 h-6" />
                </div>
              </div>

              {/* Action Admin : Rattrapage idempotent des commissions VIP */}
              <div className="bg-white rounded-3xl p-5 border border-purple-100 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold text-slate-900">
                    Commissions de parrainage VIP
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                    Répare les liens N1/N2/N3 et crédite de manière unique les commissions VIP manquées sur le solde retirable.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyKey === 'backfill_commissions'}
                  onClick={handleBackfillCommissions}
                  className="min-h-[44px] px-4 rounded-xl bg-[#5B2E91] hover:bg-[#4A227A] text-white text-xs font-bold flex items-center justify-center gap-2 shrink-0 transition disabled:opacity-60"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${busyKey === 'backfill_commissions' ? 'animate-spin' : ''}`}
                  />
                  <span>Recalculer commissions manquées</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ================================================================ */}
        {/* VUE 2 : GESTION DES UTILISATEURS (ACTIONS AVANCÉES)              */}
        {/* ================================================================ */}
        {activeSection === 'users' && (
          <div className="space-y-4">
            <div className="px-1">
              <h1 className="text-2xl font-serif font-bold text-slate-900">
                Gestion des utilisateurs
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Ajustement des soldes, mots de passe et activation / résiliation des plans VIP.
              </p>
            </div>

            {/* Barre de recherche + Bouton de tri Top Leaders */}
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#5B2E91] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Rechercher par téléphone, pays ou code PIA..."
                  className="w-full min-h-[48px] pl-11 pr-4 rounded-2xl bg-white border border-slate-200 text-sm text-slate-900 placeholder-slate-400 shadow-2xs focus:outline-none focus:border-[#5B2E91]"
                />
              </div>

              <button
                type="button"
                onClick={() =>
                  setUserSortBy((prev) => (prev === 'team_desc' ? 'recent' : 'team_desc'))
                }
                className={`min-h-[48px] px-4 rounded-2xl border text-xs font-bold flex items-center justify-center gap-2 shrink-0 transition shadow-2xs ${
                  userSortBy === 'team_desc'
                    ? 'bg-[#5B2E91] text-white border-[#5B2E91] shadow-md'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-[#5B2E91]/40 hover:text-[#5B2E91]'
                }`}
              >
                <ArrowDownUp className="w-4 h-4 shrink-0" />
                <span>
                  {userSortBy === 'team_desc'
                    ? 'Tri actif : Plus grande équipe'
                    : 'Trier par : Plus grande équipe'}
                </span>
              </button>
            </div>

            {loading ? (
              <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-8 text-center text-xs text-slate-500">
                Chargement des comptes utilisateurs...
              </div>
            ) : filteredUsers.length === 0 ? (
              <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-8 text-center space-y-2">
                <Users className="w-8 h-8 text-[#5B2E91]/50 mx-auto" />
                <p className="text-xs font-semibold text-slate-600">
                  Aucun utilisateur trouvé pour cette recherche.
                </p>
              </div>
            ) : (
              <div className="space-y-3.5">
                {filteredUsers.map((u, idx) => {
                  const vipLabel = getUserVipLabel(u);
                  const hasVip = vipLabel !== 'Aucun';
                  const net = referralNetworksByUser[u.id] || {
                    inviteCode: resolveUserInviteCode(u),
                    level1: [],
                    level2: [],
                    level3: [],
                    totalMembers: 0,
                    teamVolume: 0,
                    commissions: { 1: 0, 2: 0, 3: 0, total: 0 },
                  };

                  return (
                    <article
                      key={u.id}
                      className="bg-white rounded-3xl border border-slate-100 shadow-sm p-4 sm:p-5 space-y-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            {userSortBy === 'team_desc' && idx < 3 && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-100 text-amber-800 border border-amber-300">
                                Top #{idx + 1}
                              </span>
                            )}
                            <p className="text-sm font-extrabold font-mono-num text-slate-900">
                              {formatDisplayPhone(u.phone)}
                            </p>
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold font-mono-num bg-purple-50 text-[#5B2E91] border border-purple-200">
                              Code : {net.inviteCode}
                            </span>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                hasVip
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              VIP : {vipLabel}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-1">
                            {(() => {
                              const uCountry = findCountryByInput(u.country, u.phone);
                              const flagPrefix = uCountry?.flag ? `${uCountry.flag} ` : '';
                              return `${flagPrefix}${u.country || uCountry?.name || 'Zone XOF'}`;
                            })()} · Inscrit le {formatDateTimeFR(u.created_at)}
                          </p>
                        </div>

                        <div className="text-right shrink-0">
                          <p className="text-[11px] text-slate-500">Solde actuel</p>
                          <p className="text-base font-extrabold font-mono-num text-[#5B2E91]">
                            {formatXOF(getUserBalance(u))}
                          </p>
                        </div>
                      </div>

                      {/* Bloc Réseau de Parrainage (N1, N2, N3, Total Équipe & Volume VIP) */}
                      <div className="rounded-2xl bg-[#faf9fd] border border-purple-100/90 p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                            <Users className="w-3.5 h-3.5 text-[#5B2E91]" />
                            <span>
                              Total Équipe :{' '}
                              <span className="font-mono-num text-[#5B2E91]">
                                {net.totalMembers}{' '}
                                {net.totalMembers > 1 ? 'membres' : 'membre'}
                              </span>
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
                            <TrendingUp className="w-3.5 h-3.5 text-[#F5A623]" />
                            <span>
                              Volume :{' '}
                              <span className="font-mono-num text-slate-900">
                                {formatFCFA(net.teamVolume)}
                              </span>
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-purple-50 text-[#6B21A8] border border-purple-200 font-mono-num">
                            N1: {net.level1.length}{' '}
                            {net.level1.length > 1 ? 'membres' : 'membre'}
                          </span>
                          <span className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200 font-mono-num">
                            N2: {net.level2.length}{' '}
                            {net.level2.length > 1 ? 'membres' : 'membre'}
                          </span>
                          <span className="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 font-mono-num">
                            N3: {net.level3.length}{' '}
                            {net.level3.length > 1 ? 'membres' : 'membre'}
                          </span>
                        </div>
                      </div>

                      {/* 6 Actions avancées */}
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-3 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => {
                            setNetworkModalUser(u);
                            setNetworkModalTab(1);
                          }}
                          className="px-3 py-2.5 rounded-xl bg-[#5B2E91] hover:bg-[#4A227A] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition shadow-2xs"
                        >
                          <Users className="w-3.5 h-3.5 shrink-0" />
                          <span>Voir le réseau</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setBalanceModalUser(u);
                            setBalanceDirection('credit');
                            setBalanceAmountInput('');
                          }}
                          className="px-3 py-2.5 rounded-xl bg-purple-50 hover:bg-purple-100 text-[#5B2E91] text-xs font-bold flex items-center justify-center gap-1.5 transition"
                        >
                          <Wallet className="w-3.5 h-3.5 shrink-0" />
                          <span>Créditer / Débiter</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setPasswordModalUser(u);
                            setNewPasswordInput('');
                            setConfirmPasswordInput('');
                            setShowPassword(false);
                          }}
                          className="px-3 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 transition"
                        >
                          <KeyRound className="w-3.5 h-3.5 shrink-0" />
                          <span>Mot de passe</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleOpenActivateVipModal(u)}
                          className="px-3 py-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-xs font-bold flex items-center justify-center gap-1.5 transition"
                        >
                          <Crown className="w-3.5 h-3.5 shrink-0" />
                          <span>Activer VIP</span>
                        </button>

                        <button
                          type="button"
                          disabled={!hasVip || busyKey === `vip_cancel_${u.id}`}
                          onClick={() => handleCancelVipForUser(u)}
                          className="px-3 py-2.5 rounded-xl bg-amber-50/70 hover:bg-amber-100 border border-amber-200 text-amber-900 text-xs font-bold flex items-center justify-center gap-1.5 transition disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <Ban className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {busyKey === `vip_cancel_${u.id}`
                              ? 'Résiliation...'
                              : 'Résilier VIP'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setUserDetailModalUser(u)}
                          className="px-3 py-2.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 text-xs font-bold flex items-center justify-center gap-1.5 transition"
                        >
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            Fiche &amp; Historique VIP ({(vipHistoryByUserId[u.id] || []).length})
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setWithdrawalHistoryUser(u)}
                          className="px-3 py-2.5 rounded-xl bg-purple-50 hover:bg-purple-100 border border-purple-200 text-[#5B2E91] text-xs font-bold flex items-center justify-center gap-1.5 transition"
                        >
                          <Wallet className="w-3.5 h-3.5 shrink-0" />
                          <span>Historique retraits</span>
                        </button>

                        <button
                          type="button"
                          disabled={resolvedProfile?.id === u.id}
                          onClick={() => setDeleteModalUser(u)}
                          className="col-span-2 sm:col-span-3 bg-red-50 text-red-600 hover:bg-red-600 hover:text-white border border-red-200 p-2.5 rounded-xl transition flex items-center justify-center space-x-1.5 text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed"
                          title={
                            resolvedProfile?.id === u.id
                              ? 'Compte administrateur actif'
                              : 'Supprimer définitivement ce compte'
                          }
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Supprimer ce compte</span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* VUE 3 : DEMANDES DE RETRAIT MANUEL                               */}
        {/* ================================================================ */}
        {activeSection === 'withdrawals' && (
          <div className="space-y-4">
            <section className="bg-white rounded-3xl border border-slate-100 shadow-sm p-5 space-y-4">
              <div>
                <h1 className="text-xl font-serif font-bold text-slate-900">
                  Demandes de retrait ({pendingWithdrawals.length} en cours)
                </h1>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Vérifiez les informations du client, envoyez le paiement via{' '}
                  <strong>Mobile Money (TMoney / Moov Money / Flooz / Orange Money / MTN MoMo / Wave)</strong>{' '}
                  puis cliquez sur{' '}
                  <strong>&laquo; Valider le retrait - Marquer comme Reçu &raquo;</strong> ou{' '}
                  <strong>&laquo; Refuser &raquo;</strong> (remboursement automatique).
                </p>
              </div>

              {/* Pills de filtrage */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
                {[
                  { key: 'all', label: `Tous (${allWithdrawals.length})` },
                  { key: 'pending', label: `En cours (${pendingWithdrawals.length})` },
                  { key: 'paid', label: `Reçus (${paidWithdrawals.length})` },
                  { key: 'rejected', label: `Refusés (${rejectedWithdrawals.length})` },
                ].map((pill) => {
                  const active = withdrawalFilter === pill.key;
                  return (
                    <button
                      key={pill.key}
                      type="button"
                      onClick={() => setWithdrawalFilter(pill.key)}
                      className={`px-4 py-2 rounded-full text-xs font-semibold whitespace-nowrap transition shrink-0 ${
                        active
                          ? 'bg-[#5B2E91] text-white shadow-sm'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {pill.label}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Liste des demandes de retrait ou État vide */}
            {loading ? (
              <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-8 text-center text-xs text-slate-500">
                Chargement des demandes de retrait...
              </div>
            ) : filteredWithdrawals.length === 0 ? (
              <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-10 text-center space-y-3">
                <div className="w-14 h-14 rounded-full bg-purple-100/80 text-[#5B2E91] flex items-center justify-center mx-auto">
                  <ArrowUpRight className="w-7 h-7" />
                </div>
                <p className="text-sm font-semibold text-slate-700">
                  Aucune demande de retrait dans cette catégorie
                </p>
              </div>
            ) : (
              <div className="space-y-3.5">
                {filteredWithdrawals.map((w) => {
                  const gross = Number(w.amount || 0);
                  const defaultFee = Math.round(gross * WITHDRAWAL_FEE_RATE);
                  const defaultNet = Math.max(0, gross - defaultFee);
                  const netToPay =
                    w.status === 'pending'
                      ? defaultNet
                      : w.net_amount !== null && w.net_amount !== undefined
                      ? Number(w.net_amount)
                      : defaultNet;
                  const feeAmount = Math.max(0, gross - netToPay);
                  const paid = isWithdrawalPaid(w);
                  const rejected = w.status === 'rejected';
                  const receiptCode = extractReceiptRef(w);
                  const owner = usersById[w.user_id];
                  const isCopied = copiedWithdrawalId === w.id;
                  const isHighlighted = highlightedWithdrawalId === w.id;
                  const wDisplay = resolveWithdrawalDisplayData(w, owner);
                  const ownerName =
                    owner?.full_name ||
                    owner?.name ||
                    `Membre ${wDisplay.pays !== 'Non précisé' ? wDisplay.pays : 'Pi Invest'}`;
                  const ownerPhone = owner?.phone
                    ? formatDisplayPhone(owner.phone, owner.country || wDisplay.pays)
                    : wDisplay.rawReceptionPhone
                    ? `${wDisplay.flag} ${wDisplay.receptionPhone}`
                    : 'Inconnu';

                  return (
                    <article
                      id={`withdrawal-card-${w.id}`}
                      key={w.id}
                      className={`bg-white rounded-3xl border shadow-sm p-4 sm:p-5 space-y-4 transition ${
                        isHighlighted
                          ? 'border-orange-400 ring-2 ring-orange-200'
                          : 'border-slate-100'
                      }`}
                    >
                      {/* En-tête : Pays, Opérateur choisi, Utilisateur, Méthode, Date/heure, Badge statut */}
                      <div className="flex items-start justify-between gap-2 flex-wrap">
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-purple-50 border border-purple-200 text-[11px] font-bold text-[#5B2E91]">
                              <span>{wDisplay.flag}</span>
                              <span>Pays : {wDisplay.pays}</span>
                            </span>
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-800">
                              Opérateur choisi : {wDisplay.operateur}
                            </span>
                          </div>
                          <p className="text-sm font-extrabold text-slate-900 pt-0.5">
                            {wDisplay.flag} {ownerName}
                          </p>
                          <p className="text-xs font-mono-num font-semibold text-slate-600">
                            Tél. compte : {ownerPhone}
                          </p>
                          <p className="text-xs font-bold text-[#5B2E91]">
                            Méthode : {wDisplay.methodAndCountry}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            Demandé le {formatDateTimeFR(w.created_at)}
                            {receiptCode ? ` · Réf : ${receiptCode}` : ''}
                          </p>
                        </div>

                        <div>
                          {paid && (
                            <span className="px-3 py-1 rounded-full bg-emerald-50 border border-emerald-300 text-emerald-700 text-[11px] font-bold">
                              Reçu
                            </span>
                          )}
                          {rejected && (
                            <span className="px-3 py-1 rounded-full bg-red-50 border border-red-300 text-red-600 text-[11px] font-bold">
                              Refusé
                            </span>
                          )}
                          {!paid && !rejected && (
                            <span className="px-3 py-1 rounded-full bg-orange-50 border border-orange-300 text-orange-600 text-[11px] font-bold">
                              En cours
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Numéro pour recevoir l'argent + bouton Copier en 1 clic */}
                      <div className="rounded-2xl bg-[#f4f3f8] border border-purple-100/80 p-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                            NUMÉRO DE RÉCEPTION ({wDisplay.operateur})
                          </p>
                          <p className="text-base sm:text-lg font-extrabold font-mono-num text-slate-900 mt-0.5 truncate">
                            {wDisplay.rawReceptionPhone
                              ? `${wDisplay.flag} ${wDisplay.receptionPhone}`
                              : 'Numéro inconnu'}
                          </p>
                        </div>

                        {wDisplay.rawReceptionPhone && (
                          <button
                            type="button"
                            onClick={() => handleCopyRecipientPhone(w)}
                            className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shrink-0 transition active:scale-95 ${
                              isCopied
                                ? 'bg-emerald-600 text-white'
                                : 'bg-[#5B2E91] hover:bg-[#4A227A] text-white'
                            }`}
                          >
                            {isCopied ? (
                              <>
                                <Check className="w-3.5 h-3.5" />
                                <span>Copié</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Copier</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {/* Détails financiers : Montant demandé / Frais 15% / MONTANT NET À ENVOYER */}
                      <div className="rounded-2xl bg-[#faf9fd] border border-slate-100 p-3.5 space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-500">Montant demandé</span>
                          <span className="font-bold font-mono-num text-slate-900">
                            {formatFCFA(gross)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-500">Frais 15 % déduits</span>
                          <span className="font-semibold font-mono-num text-rose-600">
                            - {formatFCFA(feeAmount)}
                          </span>
                        </div>
                        <div className="pt-2.5 border-t border-slate-200/70 flex items-center justify-between gap-2">
                          <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wide">
                            MONTANT NET À ENVOYER
                          </span>
                          <span className="text-2xl font-black font-mono-num text-[#F5A623]">
                            {formatFCFA(netToPay)}
                          </span>
                        </div>
                      </div>

                      {/* BOUTONS D'ACTION ADMIN */}
                      {w.status === 'pending' && (
                        <div className="space-y-2.5 pt-1">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <button
                              type="button"
                              disabled={busyKey === `credit_${w.id}` || busyKey === `reject_${w.id}`}
                              onClick={() => handleMarkWithdrawalSuccess(w)}
                              className="py-3.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition active:scale-[0.99] disabled:opacity-50"
                            >
                              <CheckCircle2 className="w-4 h-4 shrink-0" />
                              <span>
                                {busyKey === `credit_${w.id}`
                                  ? 'Validation...'
                                  : 'Valider le retrait - Marquer comme Reçu'}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={busyKey === `reject_${w.id}` || busyKey === `credit_${w.id}`}
                              onClick={() => handleRejectWithdrawal(w)}
                              className="py-3.5 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-sm transition active:scale-[0.99] disabled:opacity-50"
                            >
                              <XCircle className="w-4 h-4 shrink-0" />
                              <span>
                                {busyKey === `reject_${w.id}` ? 'Traitement...' : 'Refuser'}
                              </span>
                            </button>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* VUE RECHARGES EN ATTENTE                                          */}
        {/* ================================================================ */}
        {activeSection === 'recharges' && (
          <div className="space-y-4">
            <section className="bg-white rounded-3xl border border-slate-100 shadow-sm p-5 space-y-4">
              <div>
                <h1 className="text-xl font-serif font-bold text-slate-900">
                  Recharges en attente ({pendingRecharges.length})
                </h1>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Validez les recharges des utilisateurs. Chaque clic sur <strong>&laquo; Valider &raquo;</strong> crédite automatiquement le solde de l&apos;utilisateur de manière atomique. Pas de bouton &laquo; Tout valider &raquo;.
                </p>
              </div>
            </section>

            {loading ? (
              <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-8 text-center text-xs text-slate-500">
                Chargement des recharges...
              </div>
            ) : pendingRecharges.length === 0 ? (
              <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-10 text-center space-y-3">
                <div className="w-14 h-14 rounded-full bg-emerald-100/80 text-emerald-700 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-7 h-7" />
                </div>
                <p className="text-sm font-semibold text-slate-700">
                  Aucune recharge en attente de validation
                </p>
              </div>
            ) : (
              <div className="space-y-3.5">
                {pendingRecharges.map((tx) => {
                  const owner = usersById[tx.user_id];
                  const gross = Number(tx.amount || tx.montant || 0);
                  const ownerName = owner?.full_name || owner?.name || 'Utilisateur';
                  const ownerPhone = owner?.phone ? formatDisplayPhone(owner.phone, owner.country) : tx.phone_number || 'Inconnu';
                  const refCode = tx.reference || tx.sonarapay_reference || tx.saspay_payment_id || tx.id;

                  return (
                    <article
                      key={tx.id}
                      className="bg-white rounded-3xl border border-slate-100 shadow-sm p-4 sm:p-5 flex items-center justify-between gap-4 flex-wrap"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="px-2.5 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-700">
                            Recharge Mobile Money
                          </span>
                          <span className="px-2.5 py-0.5 rounded-lg bg-orange-50 border border-orange-200 text-[11px] font-bold text-orange-600">
                            En attente
                          </span>
                        </div>
                        <p className="text-sm font-extrabold text-slate-900 truncate">
                          {ownerName}
                        </p>
                        <p className="text-xs font-mono-num font-semibold text-slate-600">
                          Tél : {ownerPhone}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          Demandée le {formatDateTimeFR(tx.created_at)} · Réf : {refCode}
                        </p>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            Montant
                          </p>
                          <p className="text-xl font-black font-mono-num text-emerald-600">
                            {formatFCFA(gross)}
                          </p>
                        </div>

                        <button
                          type="button"
                          disabled={busyKey === `recharge_${tx.id}`}
                          onClick={() => handleConfirmRecharge(tx)}
                          className="py-3 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm transition active:scale-[0.99] disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>
                            {busyKey === `recharge_${tx.id}` ? 'Validation...' : 'Valider'}
                          </span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* VUE 4 : CLASSEMENT PARRAINAGE / TOP INVITEURS                    */}
        {/* ================================================================ */}
        {activeSection === 'leaderboard' && (
          <div className="space-y-4">
            <section className="bg-white rounded-3xl border border-slate-100 shadow-sm p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Trophy className="w-5 h-5 text-[#F5A623] shrink-0" />
                    <h1 className="text-xl font-serif font-bold text-slate-900">
                      Classement Parrainage — Top Inviteurs
                    </h1>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Parrains triés du plus grand nombre de filleuls au plus petit. Cliquez sur un parrain pour voir ses filleuls.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleExportLeaderboardCsv}
                  className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-xs shrink-0 transition active:scale-[0.99]"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>Exporter</span>
                </button>
              </div>

              {/* Résumé KPI */}
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-2xl bg-[#faf9fd] border border-purple-100 p-3">
                  <p className="text-[10px] font-semibold uppercase text-slate-500">
                    Top Parrains
                  </p>
                  <p className="text-lg font-extrabold font-mono-num text-[#5B2E91] mt-0.5">
                    {leaderboardSummary.sponsorsCount}
                  </p>
                </div>
                <div className="rounded-2xl bg-[#faf9fd] border border-purple-100 p-3">
                  <p className="text-[10px] font-semibold uppercase text-slate-500">
                    Total Invités
                  </p>
                  <p className="text-lg font-extrabold font-mono-num text-slate-900 mt-0.5">
                    {leaderboardSummary.totalInvites}{' '}
                    <span className="text-[11px] font-bold text-emerald-700">
                      ({leaderboardSummary.totalActiveInvites} actifs)
                    </span>
                  </p>
                </div>
                <div className="rounded-2xl bg-[#faf9fd] border border-purple-100 p-3">
                  <p className="text-[10px] font-semibold uppercase text-slate-500">
                    Dépôts Filleuls
                  </p>
                  <p className="text-sm sm:text-base font-extrabold font-mono-num text-[#F5A623] mt-0.5 truncate">
                    {formatFCFA(leaderboardSummary.totalDeposits)}
                  </p>
                </div>
              </div>

              {/* Filtres de période */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
                {[
                  { key: 'today', label: "Aujourd'hui" },
                  { key: 'week', label: 'Cette semaine' },
                  { key: 'month', label: 'Ce mois' },
                  { key: 'all', label: 'Tout le temps' },
                ].map((pill) => {
                  const active = leaderboardPeriod === pill.key;
                  return (
                    <button
                      key={pill.key}
                      type="button"
                      onClick={() => setLeaderboardPeriod(pill.key)}
                      className={`px-4 py-2 rounded-full text-xs font-semibold whitespace-nowrap transition shrink-0 ${
                        active
                          ? 'bg-[#5B2E91] text-white shadow-sm'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {pill.label}
                    </button>
                  );
                })}
              </div>

              {/* Barre de recherche par nom ou téléphone */}
              <div className="relative">
                <Search className="w-4 h-4 text-[#5B2E91] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={leaderboardSearch}
                  onChange={(e) => setLeaderboardSearch(e.target.value)}
                  placeholder="Rechercher par nom, téléphone ou code parrain..."
                  className="w-full min-h-[46px] pl-11 pr-4 rounded-2xl bg-[#f4f3f8] border border-slate-200 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#5B2E91]"
                />
              </div>
            </section>

            {/* Liste du classement */}
            {loading ? (
              <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-8 text-center text-xs text-slate-500">
                Chargement du classement parrainage...
              </div>
            ) : filteredLeaderboard.length === 0 ? (
              <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-10 text-center space-y-2.5">
                <Trophy className="w-9 h-9 text-[#F5A623]/60 mx-auto" />
                <p className="text-sm font-semibold text-slate-700">
                  Aucun parrain trouvé pour cette période ou cette recherche.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredLeaderboard.map((entry) => {
                  const medal = getRankMedal(entry.rank);
                  const isTop3 = entry.rank <= 3;

                  return (
                    <article
                      key={entry.parrainId}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        setSelectedSponsorEntry(entry);
                        setSponsorDetailShowAll(false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedSponsorEntry(entry);
                          setSponsorDetailShowAll(false);
                        }
                      }}
                      className={`bg-white rounded-3xl border shadow-sm p-4 sm:p-5 space-y-3.5 cursor-pointer transition hover:border-[#5B2E91]/45 hover:shadow-md ${
                        entry.rank === 1
                          ? 'border-amber-300 ring-1 ring-amber-200/70'
                          : isTop3
                          ? 'border-purple-200'
                          : 'border-slate-100'
                      }`}
                    >
                      {/* En-tête : Rang + Médaille, Nom + Téléphone + Pays avec drapeau, Nombre d'invités */}
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div className="flex items-start gap-3 min-w-0">
                          <div
                            className={`w-11 h-11 rounded-2xl flex flex-col items-center justify-center shrink-0 font-extrabold font-mono-num border ${
                              entry.rank === 1
                                ? 'bg-amber-50 border-amber-300 text-amber-800'
                                : entry.rank === 2
                                ? 'bg-slate-100 border-slate-300 text-slate-700'
                                : entry.rank === 3
                                ? 'bg-orange-50 border-orange-200 text-orange-800'
                                : 'bg-[#f4f3f8] border-slate-200 text-[#5B2E91]'
                            }`}
                          >
                            {medal ? (
                              <span className="text-lg leading-none">{medal}</span>
                            ) : (
                              <span className="text-xs">#{entry.rank}</span>
                            )}
                            {medal && (
                              <span className="text-[9px] leading-none mt-0.5">
                                #{entry.rank}
                              </span>
                            )}
                          </div>

                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-extrabold font-mono-num text-[#5B2E91]">
                                #{entry.rank} {medal || ''}
                              </span>
                              <p className="text-sm font-extrabold text-slate-900 truncate">
                                {entry.displayName}
                              </p>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold font-mono-num bg-purple-50 text-[#5B2E91] border border-purple-200">
                                {entry.inviteCode}
                              </span>
                            </div>
                            <p className="text-xs font-mono-num font-semibold text-slate-700 mt-0.5">
                              {entry.displayPhone} · {entry.flag} {entry.countryName}
                            </p>
                            <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1">
                              <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
                              <span>
                                Dernière invitation :{' '}
                                {entry.lastInviteDate
                                  ? formatDateTimeFR(entry.lastInviteDate)
                                  : '-'}
                              </span>
                            </p>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#5B2E91] text-white text-xs font-extrabold font-mono-num shadow-2xs">
                            {entry.invitesCount}{' '}
                            {entry.invitesCount > 1 ? 'invités' : 'invité'}
                          </span>
                          <p className="text-[11px] font-bold text-emerald-700 mt-1 font-mono-num">
                            {entry.activeInvitesCount}{' '}
                            {entry.activeInvitesCount > 1 ? 'actifs' : 'actif'} (≥ 2 000 F)
                          </p>
                        </div>
                      </div>

                      {/* Indicateurs chiffrés */}
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 rounded-2xl bg-[#faf9fd] border border-slate-100 p-3">
                        <div>
                          <p className="text-[10px] text-slate-500 font-semibold uppercase">
                            Total dépôts filleuls
                          </p>
                          <p className="text-xs sm:text-sm font-extrabold font-mono-num text-slate-900 mt-0.5">
                            {formatFCFA(entry.totalFilleulDeposits)}
                          </p>
                        </div>

                        <div>
                          <p className="text-[10px] text-slate-500 font-semibold uppercase">
                            Commission gagnée
                          </p>
                          <p className="text-xs sm:text-sm font-extrabold font-mono-num text-emerald-700 mt-0.5">
                            {formatFCFA(entry.commissionEarned)}
                          </p>
                        </div>

                        <div className="col-span-2 sm:col-span-1 flex sm:justify-end items-center">
                          <span className="inline-flex items-center gap-1 text-xs font-bold text-[#5B2E91]">
                            <Users className="w-3.5 h-3.5" />
                            <span>Voir les {entry.filleuls.length} filleuls →</span>
                          </span>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* VUE 5 : ACTIFS VIP — 2 ONGLETS SÉPARÉS (ADMIN vs ACHETÉS)        */}
        {/* ================================================================ */}
        {activeSection === 'vip_users' && (
          <div className="space-y-4">
            <section className="bg-white rounded-3xl border border-slate-100 shadow-sm p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Crown className="w-5 h-5 text-[#F5A623] shrink-0" />
                    <h1 className="text-xl font-serif font-bold text-slate-900">
                      Actifs VIP ({activeVipUsersList.length})
                    </h1>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    2 listes séparées : VIP activés manuellement par vous et VIP achetés par les membres eux-mêmes.
                  </p>
                </div>

                <div className="rounded-2xl bg-purple-50 border border-purple-200 px-3.5 py-2 text-[11px] font-bold text-[#5B2E91] shrink-0">
                  <span className="font-mono-num font-extrabold">{adminManualVipEntries.length}</span> activés par moi ·{' '}
                  <span className="font-mono-num font-extrabold">{selfPurchasedVipEntries.length}</span> achetés par eux-mêmes
                </div>
              </div>

              {/* 2 Onglets en haut */}
              <div className="grid grid-cols-2 gap-2">
                {[
                  {
                    key: 'admin',
                    label: `VIP activés par moi (${adminManualVipEntries.length})`,
                  },
                  {
                    key: 'self',
                    label: `VIP achetés par eux-mêmes (${selfPurchasedVipEntries.length})`,
                  },
                ].map((tab) => {
                  const active = vipOriginFilter === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setVipOriginFilter(tab.key)}
                      className={`py-3 px-3 rounded-2xl text-xs font-bold border transition text-center ${
                        active
                          ? 'bg-[#5B2E91] text-white border-[#5B2E91] shadow-sm'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* Barre de recherche VIP */}
              <div className="relative">
                <Search className="w-4 h-4 text-[#5B2E91] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={vipSearch}
                  onChange={(e) => setVipSearch(e.target.value)}
                  placeholder="Rechercher par nom, téléphone, pays ou niveau VIP..."
                  className="w-full min-h-[46px] pl-11 pr-4 rounded-2xl bg-[#f4f3f8] border border-slate-200 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#5B2E91]"
                />
              </div>
            </section>

            {/* Liste des VIP de l'onglet actif */}
            {loading ? (
              <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-8 text-center text-xs text-slate-500">
                Chargement des utilisateurs VIP...
              </div>
            ) : filteredVipEntries.length === 0 ? (
              <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-10 text-center space-y-2.5">
                <Crown className="w-9 h-9 text-[#F5A623]/60 mx-auto" />
                <p className="text-sm font-semibold text-slate-700">
                  {vipOriginFilter === 'admin'
                    ? 'Aucun VIP activé manuellement par admin trouvé.'
                    : 'Aucun VIP acheté directement par les utilisateurs trouvé.'}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredVipEntries.map((entry) => {
                  const isAdminOrigin = entry.vipActiveParAdmin === true;
                  return (
                    <article
                      key={entry.entryId}
                      className="bg-white rounded-3xl border border-slate-100 hover:border-[#5B2E91]/35 shadow-sm p-4 sm:p-5 space-y-3 transition"
                    >
                      {/* En-tête : Nom + Téléphone + Pays + Niveau VIP + Statut + Bouton Voir */}
                      <div className="flex items-start justify-between gap-3 flex-wrap">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-extrabold text-slate-900 truncate">
                              {entry.displayName}
                            </p>
                            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-purple-50 text-[#5B2E91] border border-purple-200">
                              {entry.vipLevel}
                            </span>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                                entry.isActive
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-slate-100 text-slate-600 border-slate-200'
                              }`}
                            >
                              {entry.statusLabel}
                            </span>
                          </div>
                          <p className="text-xs font-mono-num font-semibold text-slate-700">
                            {entry.displayPhone} · {entry.flag} {entry.countryName}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => setUserDetailModalUser(entry.user)}
                          className="min-h-[38px] px-4 rounded-xl bg-[#5B2E91] hover:bg-[#4A227A] text-white text-xs font-bold flex items-center gap-1.5 shrink-0 transition"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Voir</span>
                        </button>
                      </div>

                      {/* Ligne synthétique : Pays | Niveau VIP | Date d'activation | Origine */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 rounded-2xl bg-[#faf9fd] border border-slate-100 p-3 text-xs">
                        <div>
                          <span className="text-[10px] font-semibold uppercase text-slate-500 block">
                            Pays
                          </span>
                          <span className="font-bold text-slate-800">
                            {entry.flag} {entry.countryName}
                          </span>
                        </div>

                        <div>
                          <span className="text-[10px] font-semibold uppercase text-slate-500 block">
                            Niveau VIP
                          </span>
                          <span className="font-bold text-[#5B2E91]">
                            {entry.vipDisplay}
                          </span>
                        </div>

                        <div>
                          <span className="text-[10px] font-semibold uppercase text-slate-500 block">
                            Date d&apos;activation
                          </span>
                          <span className="font-mono-num font-bold text-slate-800">
                            {formatDateTimeFR(entry.activatedAt)}
                          </span>
                        </div>

                        <div>
                          <span className="text-[10px] font-semibold uppercase text-slate-500 block">
                            {isAdminOrigin ? 'Activé par' : 'Origine'}
                          </span>
                          <span
                            className={`font-bold ${
                              isAdminOrigin ? 'text-amber-700' : 'text-sky-700'
                            }`}
                          >
                            {entry.activatedByLabel}
                          </span>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </main>

      {/* ================================================================== */}
      {/* POP-UP 1 : CRÉDITER / DÉBITER LE SOLDE XOF                         */}
      {/* ================================================================== */}
      {balanceModalUser && (
        <div
          onClick={() => setBalanceModalUser(null)}
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-serif font-bold text-slate-900">
                Ajuster le solde XOF
              </h3>
              <button
                type="button"
                onClick={() => setBalanceModalUser(null)}
                className="w-8 h-8 rounded-full bg-purple-50 text-[#5B2E91] flex items-center justify-center"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-2xl bg-[#f4f3f8] p-3.5 flex items-center justify-between text-xs">
              <span className="font-mono-num font-bold text-slate-800">
                {formatDisplayPhone(balanceModalUser.phone)}
              </span>
              <span className="font-mono-num font-extrabold text-[#5B2E91]">
                {formatXOF(getUserBalance(balanceModalUser))}
              </span>
            </div>

            <form onSubmit={handleSubmitBalanceAdjustment} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setBalanceDirection('credit')}
                  className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition ${
                    balanceDirection === 'credit'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                >
                  <PlusCircle className="w-4 h-4" />
                  Créditer (+)
                </button>
                <button
                  type="button"
                  onClick={() => setBalanceDirection('debit')}
                  className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition ${
                    balanceDirection === 'debit'
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-slate-50 text-slate-700 border-slate-200'
                  }`}
                >
                  <MinusCircle className="w-4 h-4" />
                  Débiter (-)
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Montant (XOF)
                </label>
                <input
                  type="number"
                  min="1"
                  step="50"
                  required
                  value={balanceAmountInput}
                  onChange={(e) => setBalanceAmountInput(e.target.value)}
                  placeholder="Ex: 5000"
                  className="w-full min-h-[46px] px-4 rounded-xl bg-[#f4f3f8] border border-slate-200 text-sm font-mono-num focus:outline-none focus:border-[#5B2E91]"
                />
              </div>

              <button
                type="submit"
                disabled={busyKey === `balance_${balanceModalUser.id}`}
                className="w-full py-3.5 rounded-xl bg-[#5B2E91] hover:bg-[#4A227A] text-white font-bold text-sm transition disabled:opacity-50"
              >
                {busyKey === `balance_${balanceModalUser.id}`
                  ? 'Enregistrement...'
                  : 'Valider la modification'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* POP-UP 2 : MODIFIER LE MOT DE PASSE                                */}
      {/* ================================================================== */}
      {passwordModalUser && (
        <div
          onClick={() => setPasswordModalUser(null)}
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-serif font-bold text-slate-900">
                Modifier le mot de passe
              </h3>
              <button
                type="button"
                onClick={() => setPasswordModalUser(null)}
                className="w-8 h-8 rounded-full bg-purple-50 text-[#5B2E91] flex items-center justify-center"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-2xl bg-[#f4f3f8] p-3 text-xs text-slate-600">
              Compte ciblé :{' '}
              <span className="font-mono-num font-bold text-[#5B2E91]">
                {formatDisplayPhone(passwordModalUser.phone)}
              </span>
            </div>

            {passwordSuccessMsg && (
              <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5 text-xs text-emerald-800 font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>{passwordSuccessMsg}</span>
              </div>
            )}

            <form onSubmit={handleSubmitPasswordUpdate} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Nouveau mot de passe
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={newPasswordInput}
                    onChange={(e) => {
                      setNewPasswordInput(e.target.value);
                      if (passwordSuccessMsg) setPasswordSuccessMsg(null);
                    }}
                    placeholder="Saisissez le nouveau mot de passe"
                    className="w-full min-h-[48px] pl-4 pr-11 rounded-xl bg-[#f4f3f8] border border-slate-200 text-sm font-medium focus:outline-none focus:border-[#5B2E91]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
                    aria-label="Afficher ou masquer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={busyKey === `password_${passwordModalUser.id}`}
                className="w-full py-3.5 rounded-xl bg-[#5B2E91] hover:bg-[#4A227A] text-white font-bold text-sm transition disabled:opacity-50 shadow-md"
              >
                {busyKey === `password_${passwordModalUser.id}`
                  ? 'Enregistrement...'
                  : 'Enregistrer'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* POP-UP 3 : ACTIVER VIP (NIVEAU + DURÉE + RAISON OBLIGATOIRE)       */}
      {/* ================================================================== */}
      {vipModalUser && (
        <div
          onClick={() => setVipModalUser(null)}
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90vh] flex flex-col bg-white rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between shrink-0">
              <h3 className="text-lg font-serif font-bold text-slate-900">
                Activer un plan VIP
              </h3>
              <button
                type="button"
                onClick={() => setVipModalUser(null)}
                className="w-8 h-8 rounded-full bg-purple-50 text-[#5B2E91] flex items-center justify-center"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-2xl bg-[#f4f3f8] p-3 text-xs text-slate-600 space-y-1 shrink-0">
              <p>
                Utilisateur :{' '}
                <span className="font-mono-num font-bold text-[#5B2E91]">
                  {formatDisplayPhone(vipModalUser.phone)}
                </span>
              </p>
              <p className="text-[11px] text-slate-500">
                Activé par :{' '}
                <strong className="text-slate-800">{resolvedAdminDisplayName}</strong> (date et heure enregistrées automatiquement)
              </p>
            </div>

            <form
              onSubmit={handleConfirmActivateVip}
              className="space-y-4 overflow-y-auto pr-1 flex-1"
            >
              {/* 1. Niveau VIP */}
              <div>
                <p className="text-xs font-bold text-slate-800 mb-2">
                  1. Niveau VIP
                </p>
                <div className="space-y-2 max-h-[28vh] overflow-y-auto pr-0.5">
                  {ADMIN_VIP_OPTIONS.map((opt) => {
                    const selected = selectedVipOptionId === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSelectedVipOptionId(opt.id)}
                        className={`w-full p-3 rounded-2xl border text-left flex items-center justify-between transition ${
                          selected
                            ? 'bg-purple-50 border-[#5B2E91] shadow-2xs'
                            : 'bg-white border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <div>
                          <p className="text-xs font-extrabold text-slate-900">
                            {opt.label} — {opt.plan_name}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            +{formatXOF(opt.daily_income)}/jour
                          </p>
                        </div>
                        <Crown
                          className={`w-4 h-4 shrink-0 ${
                            selected ? 'text-[#F5A623]' : 'text-slate-300'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 2. Durée */}
              <div>
                <p className="text-xs font-bold text-slate-800 mb-2">
                  2. Durée
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {VIP_DURATION_OPTIONS.map((dur) => {
                    const active = selectedVipDurationDays === dur.value;
                    return (
                      <button
                        key={dur.value}
                        type="button"
                        onClick={() => setSelectedVipDurationDays(dur.value)}
                        className={`py-2.5 px-2 rounded-xl text-xs font-bold border transition ${
                          active
                            ? 'bg-[#5B2E91] text-white border-[#5B2E91] shadow-xs'
                            : 'bg-[#f4f3f8] text-slate-700 border-slate-200 hover:border-[#5B2E91]/40'
                        }`}
                      >
                        {dur.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. Raison (obligatoire) */}
              <div>
                <label
                  htmlFor="vip-activation-reason"
                  className="block text-xs font-bold text-slate-800 mb-1.5"
                >
                  3. Raison de l&apos;activation <span className="text-rose-600">*</span>
                </label>
                <input
                  id="vip-activation-reason"
                  type="text"
                  required
                  value={vipActivationReason}
                  onChange={(e) => setVipActivationReason(e.target.value)}
                  placeholder='Ex: Offert lancement, Gagnant concours, Correction bug...'
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#f4f3f8] border border-slate-200 text-sm text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#5B2E91]"
                />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {VIP_REASON_SUGGESTIONS.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      onClick={() => setVipActivationReason(suggestion)}
                      className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-purple-50 text-slate-700 hover:text-[#5B2E91] text-[11px] font-semibold transition"
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={
                  busyKey === `vip_add_${vipModalUser.id}` || !vipActivationReason.trim()
                }
                className="w-full py-3.5 rounded-xl bg-[#5B2E91] hover:bg-[#4A227A] text-white font-bold text-sm transition disabled:opacity-50"
              >
                {busyKey === `vip_add_${vipModalUser.id}`
                  ? 'Activation en cours...'
                  : 'Confirmer et activer le VIP'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ================================================================== */}
      {/* POP-UP 4 : MODALE DE SÉCURITÉ — SUPPRESSION DÉFINITIVE DE COMPTE   */}
      {/* ================================================================== */}
      {deleteModalUser && (
        <div
          onClick={() => {
            if (busyKey !== `delete_user_${deleteModalUser.id}`) {
              setDeleteModalUser(null);
            }
          }}
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-user-modal-title"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-red-100 space-y-4 animate-in fade-in zoom-in-95 duration-200"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-red-50 border border-red-200 flex items-center justify-center text-red-600 shrink-0">
                  <AlertTriangle className="w-6 h-6" />
                </div>
                <h3
                  id="delete-user-modal-title"
                  className="text-red-600 font-bold text-lg leading-snug"
                >
                  Supprimer définitivement ce compte ?
                </h3>
              </div>

              <button
                type="button"
                disabled={busyKey === `delete_user_${deleteModalUser.id}`}
                onClick={() => setDeleteModalUser(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center shrink-0 transition"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed bg-red-50/70 border border-red-100 rounded-2xl p-3.5">
              Attention : Cette action est irréversible. Le solde, les VIP actifs, les gains et
              l&apos;historique de parrainage de cet utilisateur seront totalement effacés.
            </p>

            {/* Vérification des informations de l'utilisateur */}
            <div className="rounded-2xl bg-[#f4f3f8] border border-slate-200/70 p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Numéro de téléphone</span>
                <span className="font-mono-num font-bold text-slate-900">
                  {formatDisplayPhone(deleteModalUser.phone)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Nom / Profil</span>
                <span className="font-semibold text-slate-800">
                  {deleteModalUser.full_name ||
                    deleteModalUser.name ||
                    `Membre ${deleteModalUser.country || 'Pi Invest'}`}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/70">
                <span className="text-slate-500 font-semibold">Solde actuel</span>
                <span className="font-mono-num font-extrabold text-[#5B2E91]">
                  {formatXOF(getUserBalance(deleteModalUser))}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={busyKey === `delete_user_${deleteModalUser.id}`}
                onClick={() => setDeleteModalUser(null)}
                className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold py-2.5 px-4 rounded-xl text-xs transition"
              >
                Annuler
              </button>

              <button
                type="button"
                disabled={busyKey === `delete_user_${deleteModalUser.id}`}
                onClick={handleConfirmDeleteUser}
                className="flex-1 bg-red-600 hover:bg-red-700 text-white font-bold py-2.5 px-4 rounded-xl text-xs transition shadow-sm disabled:opacity-50"
              >
                {busyKey === `delete_user_${deleteModalUser.id}`
                  ? 'Suppression...'
                  : 'Supprimer définitivement'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ================================================================== */}
      {/* POP-UP 5 : INSPECTION DÉTAILLÉE DU RÉSEAU ("VOIR LE RÉSEAU")       */}
      {/* ================================================================== */}
      {networkModalUser && (() => {
        const net = referralNetworksByUser[networkModalUser.id] || {
          inviteCode: resolveUserInviteCode(networkModalUser),
          level1: [],
          level2: [],
          level3: [],
          totalMembers: 0,
          volumes: { 1: 0, 2: 0, 3: 0, total: 0 },
          teamVolume: 0,
          commissions: { 1: 0, 2: 0, 3: 0, total: 0 },
        };

        const rateMap = { 1: 0.3, 2: 0.02, 3: 0.01 };
        const rateLabelMap = { 1: '30%', 2: '2%', 3: '1%' };
        const activeRate = rateMap[networkModalTab] || 0.3;
        const activeMembers =
          networkModalTab === 1
            ? net.level1
            : networkModalTab === 2
            ? net.level2
            : net.level3;
        const activeCommissionTotal = net.commissions[networkModalTab] || 0;
        const activeVolumeTotal = net.volumes[networkModalTab] || 0;

        return (
          <div
            onClick={() => setNetworkModalUser(null)}
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="network-modal-title"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden"
            >
              {/* En-tête violet */}
              <div className="bg-gradient-to-r from-[#5B2E91] to-[#7438B8] text-white p-5 space-y-3 shrink-0">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 id="network-modal-title" className="text-lg font-serif font-bold">
                        Réseau de parrainage
                      </h3>
                      <span className="px-2.5 py-0.5 rounded-full bg-white/15 border border-white/25 text-[11px] font-mono-num font-bold text-[#F5A623]">
                        {net.inviteCode}
                      </span>
                    </div>
                    <p className="text-xs text-purple-100 mt-1 font-mono-num">
                      Leader : {formatDisplayPhone(networkModalUser.phone)}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setNetworkModalUser(null)}
                    className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0 transition"
                    aria-label="Fermer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Résumé global du réseau */}
                <div className="grid grid-cols-3 gap-2 pt-1">
                  <div className="rounded-2xl bg-white/10 border border-white/15 p-2.5">
                    <p className="text-[10px] text-purple-200 uppercase font-semibold">
                      Total Équipe
                    </p>
                    <p className="text-sm sm:text-base font-extrabold font-mono-num mt-0.5">
                      {net.totalMembers} {net.totalMembers > 1 ? 'membres' : 'membre'}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-white/10 border border-white/15 p-2.5">
                    <p className="text-[10px] text-purple-200 uppercase font-semibold">
                      Volume VIP
                    </p>
                    <p className="text-sm sm:text-base font-extrabold font-mono-num mt-0.5">
                      {formatFCFA(net.teamVolume)}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-white/10 border border-white/15 p-2.5">
                    <p className="text-[10px] text-purple-200 uppercase font-semibold">
                      Commissions totales
                    </p>
                    <p className="text-sm sm:text-base font-extrabold font-mono-num text-[#F5A623] mt-0.5">
                      {formatFCFA(net.commissions.total)}
                    </p>
                  </div>
                </div>
              </div>

              {/* Onglets Niveau 1 / Niveau 2 / Niveau 3 */}
              <div className="p-4 border-b border-slate-100 bg-[#faf9fd] shrink-0 space-y-3">
                <div className="grid grid-cols-3 gap-2">
                  {[
                    {
                      level: 1,
                      label: 'Niveau 1',
                      count: net.level1.length,
                      rate: '30%',
                      comm: net.commissions[1],
                    },
                    {
                      level: 2,
                      label: 'Niveau 2',
                      count: net.level2.length,
                      rate: '2%',
                      comm: net.commissions[2],
                    },
                    {
                      level: 3,
                      label: 'Niveau 3',
                      count: net.level3.length,
                      rate: '1%',
                      comm: net.commissions[3],
                    },
                  ].map((tab) => {
                    const isActive = networkModalTab === tab.level;
                    return (
                      <button
                        key={tab.level}
                        type="button"
                        onClick={() => setNetworkModalTab(tab.level)}
                        className={`p-2.5 rounded-2xl border text-left transition ${
                          isActive
                            ? 'bg-[#5B2E91] text-white border-[#5B2E91] shadow-sm'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-[#5B2E91]/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-extrabold">{tab.label}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold font-mono-num ${
                              isActive
                                ? 'bg-white/20 text-[#F5A623]'
                                : 'bg-purple-50 text-[#5B2E91]'
                            }`}
                          >
                            {tab.rate}
                          </span>
                        </div>
                        <p
                          className={`text-[11px] font-semibold mt-1 font-mono-num ${
                            isActive ? 'text-purple-100' : 'text-slate-500'
                          }`}
                        >
                          {tab.count} {tab.count > 1 ? 'membres' : 'membre'}
                        </p>
                        <p
                          className={`text-[11px] font-extrabold font-mono-num mt-0.5 ${
                            isActive ? 'text-[#F5A623]' : 'text-emerald-700'
                          }`}
                        >
                          +{formatFCFA(tab.comm)}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {/* Bandeau commissions générées pour le niveau sélectionné */}
                <div className="rounded-2xl bg-white border border-purple-100 px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap text-xs">
                  <div>
                    <span className="text-slate-500">
                      Commissions Niveau {networkModalTab} ({rateLabelMap[networkModalTab]}) :{' '}
                    </span>
                    <span className="font-extrabold font-mono-num text-[#5B2E91]">
                      {formatFCFA(activeCommissionTotal)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">Volume VIP N{networkModalTab} : </span>
                    <span className="font-bold font-mono-num text-slate-800">
                      {formatFCFA(activeVolumeTotal)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Liste des filleuls du niveau actif */}
              <div className="p-4 overflow-y-auto flex-1 space-y-2.5 bg-white">
                {activeMembers.length === 0 ? (
                  <div className="rounded-2xl bg-[#f4f3f8] border border-slate-100 p-8 text-center space-y-2">
                    <Users className="w-8 h-8 text-[#5B2E91]/40 mx-auto" />
                    <p className="text-xs font-semibold text-slate-600">
                      Aucun filleul enregistré au Niveau {networkModalTab} pour ce compte.
                    </p>
                  </div>
                ) : (
                  activeMembers.map((member) => {
                    const mVipLabel = getUserVipLabel(member);
                    const mHasVip = mVipLabel !== 'Aucun';
                    const mVipVolume = Number(activeVipAmountByUser[member.id] || 0);
                    const mCommission = Math.round(mVipVolume * activeRate);

                    return (
                      <div
                        key={member.id}
                        className="rounded-2xl border border-slate-100 bg-[#faf9fd] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-extrabold font-mono-num text-slate-900">
                              {formatDisplayPhone(member.phone)}
                            </p>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                mHasVip
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : 'bg-slate-100 text-slate-500'
                              }`}
                            >
                              {mHasVip ? `VIP : ${mVipLabel}` : 'VIP : Aucun'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500">
                            Inscrit le {formatDateTimeFR(member.created_at)}
                          </p>
                        </div>

                        <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1 shrink-0 border-t sm:border-t-0 pt-2 sm:pt-0 border-slate-200/70">
                          <p className="text-xs font-extrabold font-mono-num text-[#5B2E91]">
                            Solde : {formatXOF(getUserBalance(member))}
                          </p>
                          {mVipVolume > 0 ? (
                            <p className="text-[11px] font-bold font-mono-num text-emerald-700">
                              VIP {formatFCFA(mVipVolume)} · Comm. +{formatFCFA(mCommission)}
                            </p>
                          ) : (
                            <p className="text-[11px] text-slate-400">Pas de VIP actif</p>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ================================================================== */}
      {/* POP-UP 6 : FICHE PARRAIN — LISTE DÉTAILLÉE DES FILLEULS            */}
      {/* ================================================================== */}
      {selectedSponsorEntry && (() => {
        const currentEntry =
          leaderboardData.find((e) => e.parrainId === selectedSponsorEntry.parrainId) ||
          selectedSponsorEntry;
        const medal = getRankMedal(currentEntry.rank);
        const visibleFilleuls =
          sponsorDetailShowAll && leaderboardPeriod !== 'all'
            ? currentEntry.allFilleuls || currentEntry.filleuls
            : currentEntry.filleuls || [];

        return (
          <div
            onClick={() => setSelectedSponsorEntry(null)}
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sponsor-filleuls-modal-title"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden"
            >
              {/* En-tête fiche parrain */}
              <div className="bg-gradient-to-r from-[#5B2E91] to-[#7438B8] text-white p-5 space-y-3 shrink-0">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="px-2.5 py-0.5 rounded-full bg-[#F5A623] text-[#1a0933] text-xs font-extrabold font-mono-num">
                        #{currentEntry.rank} {medal || ''}
                      </span>
                      <h3
                        id="sponsor-filleuls-modal-title"
                        className="text-lg font-serif font-bold"
                      >
                        {currentEntry.displayName}
                      </h3>
                      <span className="px-2.5 py-0.5 rounded-full bg-white/15 border border-white/25 text-[11px] font-mono-num font-bold text-[#F5A623]">
                        {currentEntry.inviteCode}
                      </span>
                    </div>
                    <p className="text-xs text-purple-100 mt-1 font-mono-num">
                      {currentEntry.displayPhone} · {currentEntry.flag}{' '}
                      {currentEntry.countryName}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSelectedSponsorEntry(null)}
                    className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0 transition"
                    aria-label="Fermer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  <div className="rounded-2xl bg-white/10 border border-white/15 p-2.5">
                    <p className="text-[10px] text-purple-200 uppercase font-semibold">
                      Invités
                    </p>
                    <p className="text-sm font-extrabold font-mono-num mt-0.5">
                      {currentEntry.invitesCount}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-white/10 border border-white/15 p-2.5">
                    <p className="text-[10px] text-purple-200 uppercase font-semibold">
                      Actifs (≥ 2000)
                    </p>
                    <p className="text-sm font-extrabold font-mono-num text-emerald-300 mt-0.5">
                      {currentEntry.activeInvitesCount}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-white/10 border border-white/15 p-2.5">
                    <p className="text-[10px] text-purple-200 uppercase font-semibold">
                      Dépôts filleuls
                    </p>
                    <p className="text-sm font-extrabold font-mono-num mt-0.5">
                      {formatFCFA(currentEntry.totalFilleulDeposits)}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-white/10 border border-white/15 p-2.5">
                    <p className="text-[10px] text-purple-200 uppercase font-semibold">
                      Commissions
                    </p>
                    <p className="text-sm font-extrabold font-mono-num text-[#F5A623] mt-0.5">
                      {formatFCFA(currentEntry.commissionEarned)}
                    </p>
                  </div>
                </div>
              </div>

              {/* Barre de contrôle filleuls */}
              <div className="px-4 py-3 border-b border-slate-100 bg-[#faf9fd] flex items-center justify-between gap-2 flex-wrap shrink-0">
                <p className="text-xs font-bold text-slate-700">
                  Liste des filleuls ({visibleFilleuls.length})
                </p>

                {leaderboardPeriod !== 'all' &&
                  (currentEntry.allFilleuls?.length || 0) > currentEntry.filleuls.length && (
                    <button
                      type="button"
                      onClick={() => setSponsorDetailShowAll((prev) => !prev)}
                      className="px-3 py-1.5 rounded-full bg-white border border-purple-200 text-[#5B2E91] text-[11px] font-bold hover:bg-purple-50 transition"
                    >
                      {sponsorDetailShowAll
                        ? `Voir la période (${currentEntry.filleuls.length})`
                        : `Voir tout le temps (${currentEntry.allFilleuls.length})`}
                    </button>
                  )}
              </div>

              {/* Liste des filleuls : nom, téléphone, date d'inscription, a-t-il déposé (oui/non), montant déposé */}
              <div className="p-4 overflow-y-auto flex-1 space-y-2.5 bg-white">
                {visibleFilleuls.length === 0 ? (
                  <div className="rounded-2xl bg-[#f4f3f8] border border-slate-100 p-8 text-center space-y-2">
                    <Users className="w-8 h-8 text-[#5B2E91]/40 mx-auto" />
                    <p className="text-xs font-semibold text-slate-600">
                      Aucun filleul enregistré pour ce parrain sur cette période.
                    </p>
                  </div>
                ) : (
                  visibleFilleuls.map((filleul) => (
                    <div
                      key={filleul.id}
                      className="rounded-2xl border border-slate-100 bg-[#faf9fd] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-extrabold text-slate-900 truncate">
                            {filleul.flag} {filleul.displayName}
                          </p>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                              filleul.hasDeposited
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-slate-100 text-slate-500 border-slate-200'
                            }`}
                          >
                            A déposé : {filleul.hasDeposited ? 'Oui' : 'Non'}
                          </span>
                          {filleul.isActive2000 && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                              Actif ≥ 2 000 F
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-mono-num font-semibold text-slate-700">
                          {filleul.displayPhone} · {filleul.countryName}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Inscrit le {formatDateTimeFR(filleul.inviteDate)}
                        </p>
                      </div>

                      <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1 shrink-0 border-t sm:border-t-0 pt-2 sm:pt-0 border-slate-200/70">
                        <p className="text-[10px] font-semibold uppercase text-slate-500">
                          Montant déposé
                        </p>
                        <p
                          className={`text-sm font-extrabold font-mono-num ${
                            filleul.totalDeposited > 0
                              ? 'text-[#5B2E91]'
                              : 'text-slate-400'
                          }`}
                        >
                          {formatFCFA(filleul.totalDeposited)}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ================================================================== */}
      {/* POP-UP 7 : FICHE UTILISATEUR + SECTION HISTORIQUE VIP              */}
      {/* ================================================================== */}
      {userDetailModalUser && (() => {
        const liveUser = usersById[userDetailModalUser.id] || userDetailModalUser;
        const uCountry = findCountryByInput(liveUser.country, liveUser.phone);
        const countryName = liveUser.country || uCountry?.name || 'Zone XOF';
        const displayName = liveUser.full_name || liveUser.name || `Membre ${countryName}`;
        const displayPhone = formatDisplayPhone(liveUser.phone || '', liveUser.country);
        const currentVipLabel = getUserVipLabel(liveUser);
        const userVipHistory = vipHistoryByUserId[liveUser.id] || [];

        return (
          <div
            onClick={() => setUserDetailModalUser(null)}
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="user-detail-vip-history-title"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden"
            >
              {/* En-tête fiche utilisateur */}
              <div className="bg-gradient-to-r from-[#5B2E91] to-[#7438B8] text-white p-5 space-y-3 shrink-0">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3
                        id="user-detail-vip-history-title"
                        className="text-lg font-serif font-bold"
                      >
                        {uCountry?.flag || '🌍'} {displayName}
                      </h3>
                      <span className="px-2.5 py-0.5 rounded-full bg-[#F5A623] text-[#1a0933] text-[11px] font-extrabold">
                        VIP : {currentVipLabel}
                      </span>
                    </div>
                    <p className="text-xs text-purple-100 mt-1 font-mono-num">
                      {displayPhone} · {countryName} · Inscrit le{' '}
                      {formatDateTimeFR(liveUser.created_at)}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setUserDetailModalUser(null)}
                    className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0 transition"
                    aria-label="Fermer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <div className="rounded-2xl bg-white/10 border border-white/15 p-2.5">
                    <p className="text-[10px] text-purple-200 uppercase font-semibold">
                      Solde actuel
                    </p>
                    <p className="text-sm font-extrabold font-mono-num mt-0.5">
                      {formatXOF(getUserBalance(liveUser))}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-white/10 border border-white/15 p-2.5">
                    <p className="text-[10px] text-purple-200 uppercase font-semibold">
                      Code parrain
                    </p>
                    <p className="text-sm font-extrabold font-mono-num text-[#F5A623] mt-0.5">
                      {resolveUserInviteCode(liveUser)}
                    </p>
                  </div>
                  <div className="col-span-2 sm:col-span-1 rounded-2xl bg-white/10 border border-white/15 p-2.5 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-[10px] text-purple-200 uppercase font-semibold">
                        Activations VIP
                      </p>
                      <p className="text-sm font-extrabold font-mono-num mt-0.5">
                        {userVipHistory.length}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleOpenActivateVipModal(liveUser)}
                      className="px-3 py-1.5 rounded-xl bg-[#F5A623] hover:brightness-105 text-[#1a0933] text-[11px] font-extrabold shrink-0 transition"
                    >
                      + Activer VIP
                    </button>
                  </div>
                </div>
              </div>

              {/* Section Historique VIP */}
              <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-3 bg-white">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Crown className="w-4 h-4 text-[#F5A623]" />
                    <h4 className="text-sm font-extrabold text-slate-900">
                      Historique VIP ({userVipHistory.length})
                    </h4>
                  </div>
                  {currentVipLabel !== 'Aucun' && (
                    <button
                      type="button"
                      disabled={busyKey === `vip_cancel_${liveUser.id}`}
                      onClick={() => handleCancelVipForUser(liveUser)}
                      className="px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 text-[11px] font-bold transition disabled:opacity-50"
                    >
                      {busyKey === `vip_cancel_${liveUser.id}`
                        ? 'Résiliation...'
                        : 'Résilier VIP actif'}
                    </button>
                  )}
                </div>

                {userVipHistory.length === 0 ? (
                  <div className="rounded-2xl bg-[#f4f3f8] border border-slate-100 p-8 text-center space-y-2">
                    <Crown className="w-8 h-8 text-slate-300 mx-auto" />
                    <p className="text-xs font-semibold text-slate-600">
                      Aucune activation VIP enregistrée pour cet utilisateur.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {userVipHistory.map((item) => {
                      const isAdminAct = item.activatedBySource === 'admin';
                      return (
                        <div
                          key={item.entryId}
                          className="rounded-2xl border border-slate-100 bg-[#faf9fd] p-3.5 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="px-2.5 py-0.5 rounded-full bg-purple-50 text-[#5B2E91] border border-purple-200 text-xs font-extrabold">
                                {item.vipDisplay}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                  isAdminAct
                                    ? 'bg-amber-50 text-amber-800 border-amber-300'
                                    : 'bg-sky-50 text-sky-700 border-sky-200'
                                }`}
                              >
                                {isAdminAct ? 'Manuel (Admin)' : 'Payé / Auto'}
                              </span>
                              <span className="text-[11px] font-semibold text-slate-600">
                                Durée : {item.durationLabel}
                              </span>
                            </div>

                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                                item.isActive
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-slate-100 text-slate-600 border-slate-200'
                              }`}
                            >
                              {item.statusLabel}
                            </span>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs pt-1 border-t border-slate-200/70">
                            <div>
                              <span className="text-[10px] font-semibold uppercase text-slate-500 block">
                                Qui a activé
                              </span>
                              <span className="font-bold text-[#5B2E91]">
                                {item.activatedByLabel}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] font-semibold uppercase text-slate-500 block">
                                Quand
                              </span>
                              <span className="font-mono-num font-semibold text-slate-800">
                                {formatDateTimeFR(item.activatedAt)}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] font-semibold uppercase text-slate-500 block">
                                Raison
                              </span>
                              <span className="font-semibold text-slate-800">
                                {item.reason}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}
      {/* MODAL : HISTORIQUE RETRAITS UTILISATEUR */}
      {withdrawalHistoryUser && (() => {
        const liveUser = usersById[withdrawalHistoryUser.id] || withdrawalHistoryUser;
        const uCountry = findCountryByInput(liveUser.country, liveUser.phone);
        const countryName = liveUser.country || uCountry?.name || 'Zone XOF';
        const displayName = liveUser.full_name || liveUser.name || `Membre ${countryName}`;
        const displayPhone = formatDisplayPhone(liveUser.phone || '', liveUser.country);

        return (
          <div
            onClick={() => setWithdrawalHistoryUser(null)}
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="user-withdrawal-history-title"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-xl max-h-[90vh] flex flex-col bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden"
            >
              <div className="bg-gradient-to-r from-[#5B2E91] to-[#7438B8] text-white p-5 space-y-3 shrink-0">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 id="user-withdrawal-history-title" className="text-lg font-serif font-bold">
                      {uCountry?.flag || '🌍'} Retraits de {displayName}
                    </h3>
                    <p className="text-xs text-purple-100 mt-0.5 font-mono-num">
                      {displayPhone} · {countryName}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setWithdrawalHistoryUser(null)}
                    className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0 transition"
                    aria-label="Fermer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* 3 petits cadres en haut */}
                <div className="grid grid-cols-3 gap-2 pt-1">
                  <div className="rounded-2xl bg-white/10 border border-white/15 p-2.5 text-center">
                    <p className="text-[10px] text-purple-200 uppercase font-semibold">Total Reçu</p>
                    <p className="text-sm font-black font-mono-num text-emerald-300 mt-0.5">
                      {formatFCFA(userWithdrawalModalStats.totalPaid)}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-white/10 border border-white/15 p-2.5 text-center">
                    <p className="text-[10px] text-purple-200 uppercase font-semibold">Total En cours</p>
                    <p className="text-sm font-black font-mono-num text-amber-300 mt-0.5">
                      {formatFCFA(userWithdrawalModalStats.totalPending)}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-white/10 border border-white/15 p-2.5 text-center">
                    <p className="text-[10px] text-purple-200 uppercase font-semibold">Total Refusé</p>
                    <p className="text-sm font-black font-mono-num text-rose-300 mt-0.5">
                      {formatFCFA(userWithdrawalModalStats.totalRejected)}
                    </p>
                  </div>
                </div>
              </div>

              {/* Corps de la modale */}
              <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4 bg-white">
                {/* Filtre en haut : Tous / En cours / Reçu / Refusé */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                  {[
                    { key: 'all', label: `Tous (${userWithdrawalsModalList.length})` },
                    { key: 'pending', label: 'En cours' },
                    { key: 'paid', label: 'Reçu' },
                    { key: 'rejected', label: 'Refusé' },
                  ].map((pill) => {
                    const active = userWithdrawalsModalFilter === pill.key;
                    return (
                      <button
                        key={pill.key}
                        type="button"
                        onClick={() => setUserWithdrawalsModalFilter(pill.key)}
                        className={`px-3 py-1.5 rounded-full text-xs font-semibold transition shrink-0 ${
                          active
                            ? 'bg-[#5B2E91] text-white shadow-xs'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {pill.label}
                      </button>
                    );
                  })}
                </div>

                {/* Liste des retraits */}
                {userWithdrawalsModalLoading ? (
                  <div className="rounded-2xl bg-[#f4f3f8] border border-slate-100 p-8 text-center text-xs text-slate-500">
                    Chargement des retraits...
                  </div>
                ) : filteredUserWithdrawalsModalList.length === 0 ? (
                  <div className="rounded-2xl bg-[#f4f3f8] border border-slate-100 p-8 text-center space-y-2">
                    <ArrowUpRight className="w-8 h-8 text-slate-300 mx-auto" />
                    <p className="text-xs font-semibold text-slate-600">
                      Aucun retrait trouvé dans cette catégorie pour cet utilisateur.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {filteredUserWithdrawalsModalList.map((w) => {
                      const statusInfo = getWithdrawalStatusInfo(w);
                      const amt = Number(w.amount || w.montant || 0);
                      const method = w.method || w.operator || w.operateur || w.payment_method || 'Wave / Orange Money';
                      const phone = w.phone || w.phone_number || w.reception_phone || liveUser.phone || 'Non renseigné';
                      const dateStr = formatDateTimeFR(w.created_at);

                      return (
                        <div
                          key={w.id || Math.random()}
                          className="rounded-2xl border border-slate-100 bg-[#faf9fd] p-3.5 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="px-2.5 py-0.5 rounded-full bg-purple-50 text-[#5B2E91] border border-purple-200 text-xs font-extrabold font-mono-num">
                                {formatFCFA(amt)}
                              </span>
                              <span className="px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-bold">
                                {method}
                              </span>
                            </div>
                            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${statusInfo.badgeClass}`}>
                              {statusInfo.label}
                            </span>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1 border-t border-slate-200/75">
                            <div>
                              <span className="text-[10px] font-semibold uppercase text-slate-500 block">
                                Numéro
                              </span>
                              <span className="font-mono-num font-semibold text-slate-900">
                                {phone}
                              </span>
                            </div>
                            <div>
                              <span className="text-[10px] font-semibold uppercase text-slate-500 block">
                                Date
                              </span>
                              <span className="font-mono-num font-semibold text-slate-800">
                                {dateStr}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Bouton Fermer */}
              <div className="p-4 bg-slate-50 border-t border-slate-100 flex justify-end shrink-0">
                <button
                  type="button"
                  onClick={() => setWithdrawalHistoryUser(null)}
                  className="px-5 py-2.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-bold transition"
                >
                  Fermer
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
