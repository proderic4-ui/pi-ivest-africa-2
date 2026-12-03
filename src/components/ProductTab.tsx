import React, { useState } from 'react';
import { Calendar, CheckCircle2, Clock, Cpu } from 'lucide-react';
import { ALL_PRODUCT_PLANS, formatFCFA, formatShortDate } from '../constants/config';
import { markLocalReferralActive } from '../lib/referrals';
import { supabase } from '../lib/supabase';
import { computePlanProgress } from '../lib/vipIncome';
import {
  purchaseVipPlanRpc,
} from '../lib/supabaseHelpers';
import { Profile, Transaction, UserPlan, VipPlan } from '../types';

const HERO_BANNER_IMAGE = '/src/assets/images/product_hero_banner_1795221675405.jpg';

const PLAN_IMAGES: Record<string, string> = {
  pi_starter: '/src/assets/images/pi_starter_1795221678760.jpg',
  pi_pro: '/src/assets/images/pi_pro_1795221678481.jpg',
  pi_elite: '/src/assets/images/pi_elite_1795221678032.jpg',
  pi_plan_4: '/src/assets/images/pi_plan_4_1795221678352.jpg',
  pi_plan_5: '/src/assets/images/pi_plan_5_1795221678644.jpg',
  pi_plan_6: '/src/assets/images/pi_plan_6_1795221678383.jpg',
  pi_plan_7: '/src/assets/images/pi_plan_7_1795221678986.jpg',
  pi_plan_8: '/src/assets/images/pi_plan_8_1795221678324.jpg',
  pi_plan_9: '/src/assets/images/pi_plan_9_1795221679053.jpg',
};

interface ProductTabProps {
  profile: Profile;
  userPlans: UserPlan[];
  transactions: Transaction[];
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
  onOpenRecharge: () => void;
  onRefreshData: () => Promise<void>;
}

export const ProductTab: React.FC<ProductTabProps> = ({
  profile,
  userPlans,
  transactions,
  onSuccess,
  onError,
  onOpenRecharge,
  onRefreshData,
}) => {
  const [purchasingPlanId, setPurchasingPlanId] = useState<string | null>(null);
  const [showMyPlans, setShowMyPlans] = useState(true);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const activePlans = userPlans.filter((p) => p.status === 'active');

  const pointageAndMiningIncome = transactions
    .filter((tx) => tx.type === 'daily_pointage' || tx.type === 'pointage')
    .reduce((sum, tx) => sum + Number(tx.amount || 0), 0);

  const totalRevenues = Math.max(
    pointageAndMiningIncome,
    Math.max(0, Number(profile.wallet_balance || 0) - 1000)
  );

  const handleBuyPlan = async (plan: VipPlan) => {
    if (!plan.available) return;

    const currentBalance = Number(profile.wallet_balance || 0);
    if (currentBalance < plan.price) {
      onError(
        `Solde insuffisant (${formatFCFA(currentBalance)}). Veuillez cliquer sur "Recharger" pour créditer ${formatFCFA(plan.price)} et activer ${plan.name}.`
      );
      onOpenRecharge();
      return;
    }

    setPurchasingPlanId(plan.id);
    try {
      const res = await purchaseVipPlanRpc(supabase, plan.id);
      if (!res.success) {
        onError(res.error || "Erreur lors de l'achat du plan.");
        if (res.code === 'insufficient_balance') {
          onOpenRecharge();
        }
        return;
      }

      markLocalReferralActive(profile.id, plan.price, plan.name);

      await onRefreshData();
      setShowMyPlans(true);
      onSuccess(`Félicitations ! Le plan ${plan.name} a été activé avec succès.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erreur lors de l'achat du plan.";
      onError(msg);
    } finally {
      setPurchasingPlanId(null);
    }
  };

  return (
    <div className="bg-[#F6F5FA] min-h-screen">
      {/* 1. BANNIÈRE SUPÉRIEURE AVEC VRAIE PHOTO 3D */}
      <header className="relative h-52 w-full overflow-hidden bg-[#2D124D]">
        {!failedImages.hero ? (
          <img
            src={HERO_BANNER_IMAGE}
            alt="Plans de minage Pi Network en 3D"
            className="w-full h-full object-cover object-center"
            referrerPolicy="no-referrer"
            onError={() =>
              setFailedImages((prev) => ({
                ...prev,
                hero: true,
              }))
            }
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-[#5B2E91] via-[#3B1B63] to-[#1a0933]" />
        )}
        <div
          className="bg-gradient-to-b from-purple-950/40 via-transparent to-purple-950/70 absolute inset-0"
          aria-hidden="true"
        />
        <span className="absolute top-4 left-4 z-10 px-3.5 py-1 rounded-full bg-[#4A227A]/80 backdrop-blur-sm border border-amber-400/50 text-white text-xs font-medium">
          Plans de minage Pi Network
        </span>
      </header>

      {/* 2. CARTE BLANCHE SUPERPOSÉE (RÉSUMÉ PRODUITS & REVENUS) */}
      <section className="bg-white rounded-2xl shadow-sm border border-gray-100 mx-4 -mt-8 p-4 grid grid-cols-2 divide-x divide-gray-200 relative z-20">
        <button
          type="button"
          onClick={() => {
            if (activePlans.length > 0) {
              setShowMyPlans((prev) => !prev);
            }
          }}
          className="flex flex-col items-center justify-center text-center focus:outline-none"
        >
          <span className="text-lg font-bold text-[#5B2E91] tabular-nums">
            {activePlans.length}
          </span>
          <span className="text-xs text-gray-500 mt-0.5">Mon produit</span>
        </button>

        <div className="flex flex-col items-center justify-center text-center">
          <span className="text-lg font-bold text-gray-900 tabular-nums">
            {formatFCFA(totalRevenues)}
          </span>
          <span className="text-xs text-gray-500 mt-0.5">Mes revenus</span>
        </div>
      </section>

      {/* Liste dépliable des plans actifs si l'utilisateur clique sur "Mon produit" */}
      {showMyPlans && activePlans.length > 0 && (
        <section className="mx-4 mt-3 space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-bold text-[#5B2E91]">
              Mes produits en cours ({activePlans.length})
            </h2>
            <button
              type="button"
              onClick={() => setShowMyPlans(false)}
              className="text-[11px] font-semibold text-gray-500 hover:text-gray-800"
            >
              Masquer
            </button>
          </div>

          {activePlans.map((plan) => {
            const progress = computePlanProgress(plan, transactions);
            const percent = Math.min(
              100,
              Math.round((progress.paidDaysCount / progress.durationDays) * 100)
            );

            return (
              <div
                key={plan.id}
                className="bg-white rounded-2xl p-4 shadow-sm border border-purple-100 space-y-3"
              >
                {/* En-tête : Nom du plan, badge Actif et Revenu/j */}
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-purple-50 border border-purple-100 flex items-center justify-center shrink-0">
                      <Cpu className="w-5 h-5 text-[#5B2E91]" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="text-sm font-bold text-gray-900 truncate">
                          {plan.plan_name}
                        </p>
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-[#15803D] bg-emerald-50 border border-emerald-100 px-2 py-0.5 rounded-full">
                          <CheckCircle2 className="w-3 h-3" />
                          Actif
                        </span>
                      </div>
                      <p className="text-[11px] text-gray-500 mt-0.5">
                        Acheté le : <span className="font-medium text-gray-700">{progress.purchaseDateFormatted}</span>
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-xs font-bold text-[#15803D] tabular-nums">
                      +{formatFCFA(progress.dailyIncome)}/j
                    </p>
                    <span className="text-[10px] font-semibold text-purple-700 bg-purple-50 px-2 py-0.5 rounded-full inline-block mt-0.5">
                      24h fixe
                    </span>
                  </div>
                </div>

                {/* Barre de décompte des jours restants */}
                <div className="bg-[#FAF9FD] p-2.5 rounded-xl border border-purple-50 space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-gray-800 flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-[#5B2E91]" />
                      <span className="tabular-nums">
                        {progress.daysRemaining} / {progress.durationDays} jours restants
                      </span>
                    </span>
                    <span className="text-[11px] font-bold text-[#5B2E91] tabular-nums">
                      {progress.paidDaysCount}/{progress.durationDays} versés ({percent}%)
                    </span>
                  </div>
                  <div className="w-full bg-gray-200 h-1.5 rounded-full overflow-hidden">
                    <div
                      className="bg-[#5B2E91] h-full rounded-full transition-all duration-500"
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                </div>

                {/* Détails : Prochaine date de paiement & Total reçu */}
                <div className="space-y-1.5 pt-0.5">
                  <div className="bg-[#F8F9FA] rounded-xl px-3 py-2 border border-gray-100 flex items-center justify-between gap-2">
                    <span className="text-gray-500 text-[11px] flex items-center gap-1.5 shrink-0">
                      <Clock className="w-3.5 h-3.5 text-amber-500" />
                      Prochaine date de paiement :
                    </span>
                    <span className="font-bold text-gray-900 tabular-nums text-[11px] truncate">
                      {progress.nextPayoutDateFormatted}
                    </span>
                  </div>

                  <div className="bg-[#F8F9FA] rounded-xl px-3 py-2 border border-gray-100 flex items-center justify-between gap-2">
                    <span className="text-gray-500 text-[11px] shrink-0">
                      Total déjà reçu / Total à recevoir :
                    </span>
                    <span className="font-bold text-[#15803D] tabular-nums text-[11px] truncate">
                      {formatFCFA(progress.totalReceived)} / {formatFCFA(progress.totalExpected)}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* 3. LISTE EXACTE DES 9 PLANS D'INVESTISSEMENT */}
      <section className="space-y-3 mx-4 mt-4 pb-24">
        {ALL_PRODUCT_PLANS.map((plan) => {
          const isBusy = purchasingPlanId === plan.id;
          const imageSrc = PLAN_IMAGES[plan.id] ?? HERO_BANNER_IMAGE;
          const hasFailed = failedImages[plan.id] === true;

          return (
            <article
              key={plan.id}
              className="bg-white rounded-2xl p-3.5 shadow-sm border border-gray-100 flex items-center gap-3.5"
            >
              {/* Photo 3D carrée à gauche sans texte à l'intérieur */}
              <div className="w-20 h-20 rounded-2xl overflow-hidden bg-gray-100 shrink-0 shadow-sm relative">
                {!hasFailed ? (
                  <img
                    src={imageSrc}
                    alt={plan.name}
                    className="w-full h-full object-cover"
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedImages((prev) => ({
                        ...prev,
                        [plan.id]: true,
                      }))
                    }
                  />
                ) : (
                  <div className="w-full h-full bg-gradient-to-br from-[#5B2E91] to-[#3B1B63] flex items-center justify-center">
                    <Cpu className="w-8 h-8 text-[#F5A623]" />
                  </div>
                )}
              </div>

              {/* Bloc informations à droite */}
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <h2 className="text-base font-bold text-gray-900 truncate">{plan.name}</h2>

                  {plan.available ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleBuyPlan(plan)}
                      className="bg-[#5B2E91] hover:bg-[#4A227A] text-white text-xs font-semibold px-4 py-2 rounded-full transition shrink-0 disabled:opacity-60"
                    >
                      {isBusy ? 'Achat...' : 'Acheter'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled
                      className="bg-[#4F4F4F] text-white text-xs font-medium px-3.5 py-2 rounded-full cursor-not-allowed shrink-0"
                    >
                      Bientôt disponible
                    </button>
                  )}
                </div>

                <div className="space-y-0.5 text-xs text-gray-600 tabular-nums">
                  <p>Prix: {formatFCFA(plan.price)}</p>
                  <p>Période de validité: {plan.durationDays} jours</p>
                  <p>Revenu quotidien: {formatFCFA(plan.dailyIncome)}</p>
                </div>

                <p className="text-xs font-bold text-[#4A1D7C] mt-1 tabular-nums">
                  Revenu total: {formatFCFA(plan.totalIncome)}
                </p>
              </div>
            </article>
          );
        })}
      </section>
    </div>
  );
};
