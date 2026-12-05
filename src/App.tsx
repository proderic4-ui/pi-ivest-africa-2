/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Session } from '@supabase/supabase-js';
import Admin from './pages/Admin.jsx';
import { AuthScreen } from './components/AuthScreen';
import { BottomNav } from './components/BottomNav';
import { HomeTab } from './components/HomeTab';
import { PiLogo } from './components/PiLogo';
import { ProductTab } from './components/ProductTab';
import { ProfileTab } from './components/ProfileTab';
import { RechargeModal } from './components/RechargeModal';
import { TeamTab } from './components/TeamTab';
import { ToastContainer } from './components/Toast';
import { TopWarningBanner } from './components/TopWarningBanner';
import { DepositPhoneWarningModal } from './components/DepositPhoneWarningModal';
import { WelcomeInfoModal } from './components/WelcomeInfoModal';
import { WithdrawModal } from './components/WithdrawModal';
import { formatFCFA, isUserAdmin } from './constants/config';
import { syncProfileToLocalReferrals } from './lib/referrals';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { processDueVipIncomes } from './lib/vipIncome';
import {
  findSponsorHierarchy,
  recordReferralLinkResilient,
  saveUserReferralFieldsResilient,
} from './lib/supabaseHelpers';
import { TRANSACTIONS_UPDATE_EVENT, fetchMergedUserTransactions } from './lib/transactions';
import { Profile, TabKey, ToastMessage, Transaction, UserPlan } from './types';

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [profile, setProfile] = useState<Profile | null>(null);
  const [userPlans, setUserPlans] = useState<UserPlan[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [dataLoading, setDataLoading] = useState(false);

  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [isAdminRoute, setIsAdminRoute] = useState<boolean>(
    () => window.location.pathname === '/admin'
  );
  const [isRegisterRoute, setIsRegisterRoute] = useState<boolean>(
    () => window.location.pathname === '/register'
  );
  const [showModal, setShowModal] = useState(true);
  const [showSignupDepositPopup, setShowSignupDepositPopup] = useState(false);
  const [showWithdrawModal, setShowWithdrawModal] = useState(false);
  const [showRechargeModal, setShowRechargeModal] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const pushToast = useCallback(
    (type: 'success' | 'error' | 'info', message: string) => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, { id, type, message }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 4500);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleSuccessToast = useCallback(
    (msg: string) => {
      pushToast('success', msg);
    },
    [pushToast]
  );

  const handleErrorToast = useCallback(
    (msg: string) => {
      pushToast('error', msg);
    },
    [pushToast]
  );

  const loadingUserDataRef = useRef(false);
  const pendingRealtimeRefreshRef = useRef(false);
  const withdrawalStatusMapRef = useRef<Map<string, string>>(new Map());
  const withdrawalStatusOwnerRef = useRef<string | null>(null);
  const notifiedDepositsRef = useRef<Set<string>>(new Set());

  const navigateRoute = useCallback((path: '/' | '/admin' | '/register') => {
    if (window.location.pathname !== path || (path === '/' && window.location.search)) {
      window.history.pushState({}, '', path);
    }
    setIsAdminRoute(path === '/admin');
    setIsRegisterRoute(path === '/register');
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setIsAdminRoute(window.location.pathname === '/admin');
      setIsRegisterRoute(window.location.pathname === '/register');
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const loadUserData = useCallback(
    async (userId: string) => {
      if (!isSupabaseConfigured) return;
      if (loadingUserDataRef.current) {
        pendingRealtimeRefreshRef.current = true;
        return;
      }
      loadingUserDataRef.current = true;
      setDataLoading(true);
      try {
        let fetchedProfile: Profile | null = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          const { data: profileData, error: profileError } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', userId)
            .maybeSingle();

          if (profileError) {
            throw profileError;
          }
          if (profileData) {
            fetchedProfile = profileData as Profile;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 350));
        }

        const [plansRes, mergedTx] = await Promise.all([
          supabase
            .from('user_plans')
            .select('*')
            .eq('user_id', userId)
            .order('created_at', { ascending: false }),
          fetchMergedUserTransactions(userId),
        ]);

        let nextPlans = !plansRes.error && plansRes.data ? (plansRes.data as UserPlan[]) : [];
        let latestTransactions = mergedTx;

        if (fetchedProfile) {

          const existingSponsor = (
            fetchedProfile.invitation_code ||
            fetchedProfile.referred_by ||
            fetchedProfile.sponsor_code ||
            ''
          )
            .trim()
            .toUpperCase();

          let healedSponsor = existingSponsor;
          let resolvedSponsorId = fetchedProfile.sponsor_id || null;
          if (!healedSponsor) {
            const { data: userRes } = await supabase.auth.getUser();
            const meta = userRes?.user?.user_metadata as Record<string, unknown> | undefined;
            const metaSponsor = String(
              meta?.invitation_code || meta?.referred_by || meta?.sponsor_code || ''
            )
              .trim()
              .toUpperCase();
            if (metaSponsor) {
              healedSponsor = metaSponsor;
              const hierarchy = await findSponsorHierarchy(supabase, metaSponsor).catch(() => null);
              if (hierarchy?.sponsorId) {
                resolvedSponsorId = hierarchy.sponsorId;
              }
              await saveUserReferralFieldsResilient(supabase, userId, {
                invitationCode: metaSponsor,
                sponsorId: hierarchy?.sponsorId || null,
                sponsorL2Id: hierarchy?.sponsorL2Id || null,
                sponsorL3Id: hierarchy?.sponsorL3Id || null,
              });
            }
          } else if (!resolvedSponsorId) {
            const hierarchy = await findSponsorHierarchy(supabase, healedSponsor).catch(() => null);
            if (hierarchy?.sponsorId) {
              resolvedSponsorId = hierarchy.sponsorId;
              await saveUserReferralFieldsResilient(supabase, userId, {
                sponsorId: hierarchy.sponsorId,
                sponsorL2Id: hierarchy.sponsorL2Id,
                sponsorL3Id: hierarchy.sponsorL3Id,
              });
            }
          }

          if (resolvedSponsorId && resolvedSponsorId !== userId) {
            void recordReferralLinkResilient(supabase, {
              parrainId: resolvedSponsorId,
              filleulId: userId,
              codeUtilise: healedSponsor || null,
              date: fetchedProfile.created_at || new Date().toISOString(),
            });
          }

          const cleanDigits = String(fetchedProfile.phone || '').replace(/\D/g, '');
          const ownCode =
            (fetchedProfile.referral_code || '').trim().toUpperCase() ||
            (cleanDigits.length >= 4 ? `PIA${cleanDigits.slice(-4)}` : 'PIA1591');

          if (!fetchedProfile.referral_code) {
            await saveUserReferralFieldsResilient(supabase, userId, {
              ownReferralCode: ownCode,
            });
          }

          const syncedBalance = Number(
            fetchedProfile.wallet_balance ?? fetchedProfile.balance ?? fetchedProfile.solde ?? 0
          );

          const normalizedProfile: Profile = {
            ...fetchedProfile,
            wallet_balance: syncedBalance,
            balance: syncedBalance,
            has_purchased: Boolean(
              fetchedProfile.has_purchased ||
                fetchedProfile.has_active_vip ||
                nextPlans.some((p) => p.status === 'active')
            ),
            vip_name: fetchedProfile.current_vip || fetchedProfile.vip_name || 'Aucun',
            invitation_code: healedSponsor || fetchedProfile.invitation_code,
            referral_code: ownCode,
          };

          // Traitement automatique des revenus quotidiens VIP échus (toutes les 24h exactes)
          if (nextPlans.length > 0) {
            const vipResult = await processDueVipIncomes(
              userId,
              normalizedProfile,
              nextPlans,
              latestTransactions
            );

            if (vipResult) {
              normalizedProfile.wallet_balance = vipResult.newBalance;
              normalizedProfile.balance = vipResult.newBalance;
              nextPlans = vipResult.updatedPlans;
              latestTransactions = vipResult.updatedTransactions;

              for (const payout of vipResult.payouts) {
                pushToast(
                  'success',
                  `Revenu quotidien ${payout.planName} : +${formatFCFA(payout.amount)} crédités sur votre solde retirable !`
                );
              }
            }
          }

          setProfile(normalizedProfile);
          syncProfileToLocalReferrals(normalizedProfile, nextPlans);
        }
        if (!plansRes.error && plansRes.data) {
          setUserPlans(nextPlans);
        }
        setTransactions(latestTransactions);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erreur lors du chargement du profil.';
        pushToast('error', msg);
      } finally {
        loadingUserDataRef.current = false;
        setDataLoading(false);
        if (pendingRealtimeRefreshRef.current) {
          pendingRealtimeRefreshRef.current = false;
          void loadUserData(userId);
        }
      }
    },
    [pushToast]
  );

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setAuthReady(true);
      return;
    }

    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setSession(data.session ?? null);
      setAuthReady(true);
      if (data.session?.user) {
        loadUserData(data.session.user.id);
      }
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;
      if (event === 'SIGNED_OUT') {
        setSession(null);
        setProfile(null);
        setUserPlans([]);
        setTransactions([]);
        notifiedDepositsRef.current.clear();
        return;
      }
      if (nextSession?.user) {
        setSession(nextSession);
        setAuthReady(true);
        loadUserData(nextSession.user.id);
      } else if (event !== 'INITIAL_SESSION') {
        setSession(null);
      }
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [loadUserData]);

  const handleDepositConfirmed = useCallback(
    (creditedAmount: number, newBalance?: number | null, transactionId?: string | null) => {
      if (transactionId) {
        notifiedDepositsRef.current.add(transactionId);
      }
      setProfile((prev) => {
        if (!prev) return prev;
        const currentBal = Number(prev.wallet_balance ?? prev.balance ?? prev.solde ?? 0);
        const resolvedNext =
          typeof newBalance === 'number' && Number.isFinite(newBalance)
            ? newBalance
            : currentBal + Math.max(0, Number(creditedAmount || 0));
        return {
          ...prev,
          wallet_balance: resolvedNext,
          balance: resolvedNext,
          solde: resolvedNext,
        };
      });
    },
    []
  );

  const handleRefreshData = useCallback(async () => {
    if (session?.user) {
      await loadUserData(session.user.id);
    }
  }, [session, loadUserData]);

  const handleSelectTab = useCallback(
    (tab: TabKey) => {
      setActiveTab(tab);
      if (session?.user && (tab === 'home' || tab === 'team' || tab === 'mine')) {
        void loadUserData(session.user.id);
      }
    },
    [session?.user, loadUserData]
  );

  useEffect(() => {
    if (!isSupabaseConfigured || !session?.user?.id) return;
    const userId = session.user.id;

    const channel = supabase
      .channel(`user_live_sync_${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'transactions',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const nextRow = payload.new as Partial<Transaction> | undefined;
          const oldRow = payload.old as Partial<Transaction> | undefined;
          const txType = String(nextRow?.type || '').toLowerCase();
          const nextStatus = String(nextRow?.status || '').toLowerCase();
          const oldStatus = String(oldRow?.status || '').toLowerCase();

          if (
            nextRow?.id &&
            (txType === 'recharge' || txType === 'deposit') &&
            ['success', 'validé', 'valide', 'completed', 'paid', 'approved'].includes(nextStatus) &&
            (!oldStatus || ['pending', 'en_attente'].includes(oldStatus)) &&
            !notifiedDepositsRef.current.has(nextRow.id)
          ) {
            notifiedDepositsRef.current.add(nextRow.id);
            const amt = Number(nextRow.amount || 0);
            if (amt > 0) {
              pushToast('success', `Dépôt reçu : + ${formatFCFA(amt)}`);
            }
          }
          loadUserData(userId);
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'profiles',
          filter: `id=eq.${userId}`,
        },
        (payload) => {
          const nextProfileRow = payload.new as Partial<Profile> | undefined;
          if (nextProfileRow) {
            const rawBal =
              nextProfileRow.wallet_balance ?? nextProfileRow.balance ?? nextProfileRow.solde;
            if (rawBal !== undefined && rawBal !== null && Number.isFinite(Number(rawBal))) {
              const liveBalance = Number(rawBal);
              setProfile((prev) =>
                prev
                  ? {
                      ...prev,
                      ...nextProfileRow,
                      wallet_balance: liveBalance,
                      balance: liveBalance,
                      solde: liveBalance,
                    }
                  : prev
              );
            }
          }
          loadUserData(userId);
        }
      )
      .subscribe();

    const onLocalTxUpdate = () => {
      fetchMergedUserTransactions(userId).then((merged) => {
        setTransactions(merged);
      });
    };
    window.addEventListener(TRANSACTIONS_UPDATE_EVENT, onLocalTxUpdate);

    return () => {
      window.removeEventListener(TRANSACTIONS_UPDATE_EVENT, onLocalTxUpdate);
      supabase.removeChannel(channel);
    };
  }, [session?.user?.id, loadUserData, pushToast]);

  // Notification temps réel côté utilisateur lorsque l'admin valide ("Reçu") ou refuse un retrait
  useEffect(() => {
    const userId = profile?.id ?? null;
    if (!userId) {
      withdrawalStatusMapRef.current.clear();
      withdrawalStatusOwnerRef.current = null;
      return;
    }

    const withdrawals = transactions.filter(
      (tx) => tx.type === 'withdrawal' || tx.type === 'retrait'
    );

    const resolveStage = (tx: Transaction) => {
      if (
        tx.status === 'completed' ||
        tx.status === 'approved'
      ) {
        return 'recu';
      }
      if (tx.status === 'rejected') return 'refuse';
      return 'pending';
    };

    if (withdrawalStatusOwnerRef.current !== userId) {
      const initialMap = new Map<string, string>();
      for (const tx of withdrawals) {
        initialMap.set(tx.id, resolveStage(tx));
      }
      withdrawalStatusMapRef.current = initialMap;
      withdrawalStatusOwnerRef.current = userId;
      return;
    }

    const prevMap = withdrawalStatusMapRef.current;
    const nextMap = new Map<string, string>();

    for (const tx of withdrawals) {
      const nextStage = resolveStage(tx);
      nextMap.set(tx.id, nextStage);
      const prevStage = prevMap.get(tx.id);

      if (prevStage === 'pending' && nextStage === 'recu') {
        pushToast(
          'success',
          `Votre retrait de ${formatFCFA(tx.amount)} a été reçu`
        );
      } else if (prevStage === 'pending' && nextStage === 'refuse') {
        pushToast(
          'error',
          `Votre retrait de ${formatFCFA(tx.amount)} a été refusé et remboursé sur votre solde.`
        );
      }
    }

    withdrawalStatusMapRef.current = nextMap;
  }, [profile?.id, transactions, pushToast]);

  // Vérification périodique en direct (toutes les 15s) des échéances VIP de 24h fixes
  useEffect(() => {
    if (!session?.user?.id || !profile) return;
    const userId = session.user.id;

    const intervalId = setInterval(async () => {
      const activePlans = userPlans.filter((p) => p.status === 'active');
      if (activePlans.length === 0) return;

      const result = await processDueVipIncomes(userId, profile, userPlans, transactions);
      if (result) {
        setProfile((prev) =>
          prev
            ? { ...prev, wallet_balance: result.newBalance, balance: result.newBalance }
            : null
        );
        setUserPlans(result.updatedPlans);
        setTransactions(result.updatedTransactions);
        for (const payout of result.payouts) {
          pushToast(
            'success',
            `Revenu quotidien ${payout.planName} : +${formatFCFA(payout.amount)} crédités sur votre solde retirable !`
          );
        }
      }
    }, 15000);

    return () => clearInterval(intervalId);
  }, [session?.user?.id, profile, userPlans, transactions, pushToast]);

  const handleLogout = async () => {
    await supabase.auth.signOut();
    setProfile(null);
    setUserPlans([]);
    setTransactions([]);
    setActiveTab('home');
    navigateRoute('/');
    pushToast('info', 'Vous avez été déconnecté.');
  };

  useEffect(() => {
    if (!session?.user) return;

    const INACTIVITY_LIMIT_MS = 15 * 60 * 1000; // 15 minutes
    let timeoutId: NodeJS.Timeout;

    const performAutoLogout = async () => {
      await supabase.auth.signOut();
      setProfile(null);
      setUserPlans([]);
      setTransactions([]);
      setActiveTab('home');
      navigateRoute('/');
      pushToast('error', 'Session expirée, veuillez vous reconnecter');
    };

    const resetTimer = () => {
      if (timeoutId) clearTimeout(timeoutId);
      timeoutId = setTimeout(performAutoLogout, INACTIVITY_LIMIT_MS);
    };

    const events = ['mousedown', 'keydown', 'touchstart', 'mousemove', 'scroll'];
    events.forEach((event) => {
      window.addEventListener(event, resetTimer, { passive: true });
    });

    resetTimer();

    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      events.forEach((event) => {
        window.removeEventListener(event, resetTimer);
      });
    };
  }, [session?.user, pushToast, navigateRoute]);

  useEffect(() => {
    if (
      session?.user &&
      (isRegisterRoute ||
        window.location.pathname === '/dashboard' ||
        window.location.search.includes('ref=') ||
        window.location.search.includes('code='))
    ) {
      navigateRoute('/');
    }
  }, [session?.user, isRegisterRoute, navigateRoute]);

  useEffect(() => {
    if (isAdminRoute && profile && !isUserAdmin(profile)) {
      navigateRoute('/');
    }
  }, [isAdminRoute, profile, navigateRoute]);

  useEffect(() => {
    if (!profile?.id) return;
    try {
      const pending = window.localStorage.getItem('pi_pending_signup_deposit_popup');
      const alreadyShown = window.localStorage.getItem(
        `pi_signup_deposit_popup_shown_${profile.id}`
      );
      if (pending && !alreadyShown) {
        window.localStorage.setItem(
          `pi_signup_deposit_popup_shown_${profile.id}`,
          '1'
        );
        window.localStorage.removeItem('pi_pending_signup_deposit_popup');
        setShowModal(false);
        setShowSignupDepositPopup(true);
      } else if (pending && alreadyShown) {
        window.localStorage.removeItem('pi_pending_signup_deposit_popup');
      }
    } catch {
      // ignore storage errors
    }
  }, [profile?.id]);

  if (!authReady) {
    return (
      <div className="min-h-screen flex flex-col bg-[#F6F5FA]">
        <TopWarningBanner />
        <div className="flex-1 flex items-center justify-center">
          <div className="flex flex-col items-center gap-3">
            <PiLogo size={56} />
            <p className="text-sm font-semibold text-[#5B2E91]">Chargement de Pi Invest Africa...</p>
          </div>
        </div>
      </div>
    );
  }

  if (!session || !session.user) {
    return (
      <div className="min-h-screen flex flex-col">
        <TopWarningBanner />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        {!isRegisterRoute && (
          <WelcomeInfoModal isOpen={showModal} onClose={() => setShowModal(false)} />
        )}
        <AuthScreen
          initialMode="signup"
          onSuccess={(msg) => pushToast('success', msg)}
          onError={(msg) => pushToast('error', msg)}
          onAuthComplete={async () => {
            if (isRegisterRoute || window.location.search.includes('ref=') || window.location.search.includes('code=')) {
              navigateRoute('/');
            }
            await handleRefreshData();
          }}
        />
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="min-h-screen bg-[#F6F5FA] flex flex-col">
        <TopWarningBanner />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        <div className="flex-1 flex justify-center">
          <div className="w-full max-w-md min-h-screen bg-[#F6F5FA] md:border-x md:border-gray-200 p-6 flex flex-col items-center justify-center text-center space-y-4">
            <PiLogo size={56} />
            <h1 className="text-lg font-extrabold text-gray-900">Initialisation du profil...</h1>
            <p className="text-xs text-gray-500 max-w-xs leading-relaxed">
              {dataLoading
                ? 'Récupération de votre portefeuille et de votre bonus de bienvenue...'
                : 'Profil introuvable dans la table profiles. Vérifiez que le script schema.sql a bien été exécuté dans Supabase.'}
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={handleRefreshData}
                className="min-h-[44px] px-4 rounded-xl bg-[#5B2E91] text-white font-bold text-xs"
              >
                Réessayer
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="min-h-[44px] px-4 rounded-xl bg-white border border-gray-200 text-gray-700 font-semibold text-xs"
              >
                Déconnexion
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (isAdminRoute && isUserAdmin(profile)) {
    return (
      <div className="min-h-screen flex flex-col">
        <TopWarningBanner />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        <Admin
          currentProfile={profile}
          onBackToApp={() => navigateRoute('/')}
          onLogout={handleLogout}
          onSuccess={handleSuccessToast}
          onError={handleErrorToast}
          onRefreshCurrentUser={handleRefreshData}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#E9E7F2] flex flex-col">
      <TopWarningBanner />
      <div className="flex-1 flex justify-center">
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        <WelcomeInfoModal
          isOpen={showModal && !showSignupDepositPopup}
          onClose={() => setShowModal(false)}
        />
        <DepositPhoneWarningModal
          isOpen={showSignupDepositPopup}
          onClose={() => setShowSignupDepositPopup(false)}
        />

      <div className="w-full max-w-md min-h-screen bg-[#F6F5FA] md:border-x md:border-gray-200 shadow-sm">
        {activeTab === 'home' && (
          <HomeTab
            profile={profile}
            activePlans={userPlans}
            onNavigateTab={handleSelectTab}
            onOpenRecharge={() => setShowRechargeModal(true)}
            onOpenWithdraw={() => setShowWithdrawModal(true)}
            onSuccess={handleSuccessToast}
            onError={handleErrorToast}
            onNotify={pushToast}
            onRefreshData={handleRefreshData}
          />
        )}

        {activeTab === 'product' && (
          <ProductTab
            profile={profile}
            userPlans={userPlans}
            transactions={transactions}
            onSuccess={handleSuccessToast}
            onError={handleErrorToast}
            onOpenRecharge={() => setShowRechargeModal(true)}
            onRefreshData={handleRefreshData}
          />
        )}

        {activeTab === 'team' && (
          <TeamTab
            profile={profile}
            onNotify={pushToast}
          />
        )}

        {activeTab === 'mine' && (
          <ProfileTab
            profile={profile}
            transactions={transactions}
            onOpenAdmin={() => navigateRoute('/admin')}
            onOpenRecharge={() => setShowRechargeModal(true)}
            onOpenWithdraw={() => setShowWithdrawModal(true)}
            onRefreshData={handleRefreshData}
            onLogout={handleLogout}
            onNotify={pushToast}
          />
        )}
      </div>

      <BottomNav activeTab={activeTab} onSelectTab={handleSelectTab} />

      <RechargeModal
        isOpen={showRechargeModal}
        profile={profile}
        onClose={() => setShowRechargeModal(false)}
        onNotify={pushToast}
        onRefreshData={handleRefreshData}
        onDepositConfirmed={handleDepositConfirmed}
      />

      <WithdrawModal
        isOpen={showWithdrawModal}
        profile={profile}
        transactions={transactions}
        onClose={() => setShowWithdrawModal(false)}
        onGoToInvest={() => setActiveTab('product')}
        onSuccess={handleSuccessToast}
        onError={handleErrorToast}
        onRefreshData={handleRefreshData}
      />
      </div>
    </div>
  );
}
