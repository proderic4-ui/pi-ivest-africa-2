import { formatFCFA } from '../constants/config';
import { supabase } from './supabase';
import { updateUserBalanceResilient } from './supabaseHelpers';
import { logTransaction } from './transactions';
import { Profile, Transaction, UserPlan } from '../types';

/**
 * Formate une date au format requis par l'application : "23 nov. 2026, 18:15"
 */
export function formatPayoutDateTime(date: Date | string | number | null | undefined): string {
  if (!date) return '';
  try {
    const d = typeof date === 'object' && date instanceof Date ? date : new Date(date);
    if (isNaN(d.getTime())) return '';
    return new Intl.DateTimeFormat('fr-FR', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return '';
  }
}

/**
 * Parse une chaîne de date de façon ultra-tolérante (gère les dates SQL avec espace, etc.)
 */
export function parsePlanTimestamp(dateStr: string | null | undefined): number {
  if (!dateStr) return Date.now();
  const raw = String(dateStr).trim();
  const withT = raw.replace(' ', 'T');
  const parsed = new Date(withT).getTime();
  if (!isNaN(parsed)) return parsed;
  const direct = new Date(raw).getTime();
  return isNaN(direct) ? Date.now() : direct;
}

/**
 * Détermine si le versement d'un jour donné (1 à N) pour un plan a déjà été effectué
 */
export function isDayPaidForPlan(
  planId: string,
  dayIndex: number,
  transactions: Transaction[],
  plan?: UserPlan
): boolean {
  if (plan) {
    if (plan.status !== 'active') return true;
    const durationDays = Math.max(1, Number(plan.duration_days ?? plan.validity_days ?? 7));
    const dbPaidCount =
      plan.days_remaining !== undefined && plan.days_remaining !== null
        ? Math.max(0, durationDays - Number(plan.days_remaining))
        : 0;
    if (dayIndex <= dbPaidCount) {
      return true;
    }
  }

  const receiptRef = `VIP-INC-${planId}-D${dayIndex}`;
  const inTx = transactions.some(
    (tx) => tx.receipt_ref === receiptRef || tx.receipt_ref?.includes(receiptRef)
  );
  if (inTx) return true;

  if (typeof window !== 'undefined') {
    const localFlag =
      window.localStorage.getItem(`pi_vip_paid_${planId}_d${dayIndex}`) ||
      window.localStorage.getItem(`pi_vip_payout_${planId}_d${dayIndex}`);
    if (localFlag === 'true' || localFlag === 'done') return true;
  }

  return false;
}

export interface PlanProgressInfo {
  planId: string;
  planName: string;
  durationDays: number;
  dailyIncome: number;
  totalIncome: number;
  paidDaysCount: number;
  daysRemaining: number;
  totalReceived: number;
  totalExpected: number;
  nextPayoutDate: Date | null;
  nextPayoutDateFormatted: string;
  purchaseDateFormatted: string;
  isCompleted: boolean;
}

/**
 * Calcule l'état d'avancement exact d'un plan VIP en fonction de son historique de versements
 */
export function computePlanProgress(
  plan: UserPlan,
  transactions: Transaction[]
): PlanProgressInfo {
  const durationDays = Math.max(1, Number(plan.duration_days ?? plan.validity_days ?? 7));
  const dailyIncome = Number(plan.daily_income ?? 0);
  const totalExpected = Number(plan.total_income ?? durationDays * dailyIncome);
  const purchaseTime = parsePlanTimestamp(plan.created_at);

  let paidReceiptsCount = 0;
  for (let d = 1; d <= durationDays; d++) {
    if (isDayPaidForPlan(plan.id, d, transactions, plan)) {
      paidReceiptsCount++;
    }
  }

  // Si la colonne days_remaining de la base a déjà décrémenté, on respecte la plus haute progression
  const dbPaidCount =
    plan.days_remaining !== undefined && plan.days_remaining !== null
      ? Math.max(0, durationDays - plan.days_remaining)
      : 0;

  const paidDaysCount = Math.min(durationDays, Math.max(paidReceiptsCount, dbPaidCount));
  const daysRemaining = Math.max(0, durationDays - paidDaysCount);
  const totalReceived = Math.min(totalExpected, paidDaysCount * dailyIncome);
  const isCompleted = daysRemaining <= 0 || plan.status === 'completed';

  let nextPayoutDate: Date | null = null;
  let nextPayoutDateFormatted = 'Terminé';

  if (!isCompleted) {
    const nextDayIndex = paidDaysCount + 1;
    const nextTimestamp = purchaseTime + nextDayIndex * 24 * 60 * 60 * 1000;
    nextPayoutDate = new Date(nextTimestamp);
    nextPayoutDateFormatted = formatPayoutDateTime(nextPayoutDate);
  }

  return {
    planId: plan.id,
    planName: plan.plan_name,
    durationDays,
    dailyIncome,
    totalIncome: totalExpected,
    paidDaysCount,
    daysRemaining,
    totalReceived,
    totalExpected,
    nextPayoutDate,
    nextPayoutDateFormatted,
    purchaseDateFormatted: formatPayoutDateTime(plan.created_at),
    isCompleted,
  };
}

export interface PayoutResult {
  planId: string;
  planName: string;
  amount: number;
  dayIndex: number;
  scheduledDate: string;
}

export interface ProcessDueIncomesResult {
  creditedTotal: number;
  newBalance: number;
  payouts: PayoutResult[];
  updatedTransactions: Transaction[];
  updatedPlans: UserPlan[];
}

let isProcessingVipIncomes = false;

/**
 * Vérifie et crédite automatiquement les revenus quotidiens VIP échus (24h après l'achat ou le versement précédent).
 * Règle stricte :
 * - Date/heure fixe : exactement 24h après l'achat, puis 24h après chaque échéance.
 * - Crédit direct sur le solde retirable (wallet_balance).
 * - Enregistrement immédiat dans l'Historique (type daily_pointage, +X FCFA, date exacte).
 * - Décompte automatique de days_remaining (7/7 -> 6/7 -> ... -> 0/7 -> completed).
 */
export async function processDueVipIncomes(
  userId: string,
  currentProfile: Profile,
  plans: UserPlan[],
  transactions: Transaction[]
): Promise<ProcessDueIncomesResult | null> {
  if (isProcessingVipIncomes || !userId || !currentProfile) return null;
  isProcessingVipIncomes = true;

  try {
    const now = Date.now();
    let runningBalance = Number(currentProfile.wallet_balance ?? currentProfile.balance ?? 0);
    const creditedPayouts: PayoutResult[] = [];
    const updatedTxList = [...transactions];
    const updatedPlansList = [...plans];
    let balanceChanged = false;

    for (let pIdx = 0; pIdx < updatedPlansList.length; pIdx++) {
      const plan = updatedPlansList[pIdx];
      // Ignorer les plans déjà annulés ou terminés
      if (plan.status !== 'active') continue;

      const durationDays = Math.max(1, Number(plan.duration_days ?? plan.validity_days ?? 7));
      const dailyIncome = Number(plan.daily_income ?? 0);
      if (dailyIncome <= 0) continue;

      const purchaseTime = parsePlanTimestamp(plan.created_at);

      for (let d = 1; d <= durationDays; d++) {
        const scheduledTime = purchaseTime + d * 24 * 60 * 60 * 1000;
        const isPaid = isDayPaidForPlan(plan.id, d, updatedTxList, plan);

        if (isPaid) {
          continue;
        }

        // Si l'échéance de 24h n'est pas encore arrivée, on s'arrête là pour ce plan
        if (now < scheduledTime) {
          break;
        }

        // L'échéance de 24h est arrivée et non encore payée : CRÉDITER AUTOMATIQUEMENT !
        const receiptRef = `VIP-INC-${plan.id}-D${d}`;

        // Verrouillage local immédiat pour éviter toute course concurrente
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(`pi_vip_paid_${plan.id}_d${d}`, 'true');
        }

        // 1. Crédit automatique sur le solde retirable (wallet_balance)
        runningBalance += dailyIncome;
        balanceChanged = true;

        const scheduledDateFormatted = formatPayoutDateTime(scheduledTime);
        const scheduledIso = new Date(scheduledTime).toISOString();

        // 2. Enregistrement immédiat dans l'Historique
        const { transaction: newTx } = await logTransaction({
          userId,
          type: 'daily_pointage',
          title: `Revenu quotidien ${plan.plan_name}`,
          description: `Revenu quotidien ${plan.plan_name} - +${formatFCFA(dailyIncome)} - ${scheduledDateFormatted}`,
          amount: dailyIncome,
          status: 'completed',
          phoneNumber: currentProfile.phone,
          country: currentProfile.country,
          receiptRef,
          createdAt: scheduledIso,
        });

        // Insère en tête de la liste locale des transactions
        updatedTxList.unshift(newTx);

        creditedPayouts.push({
          planId: plan.id,
          planName: plan.plan_name,
          amount: dailyIncome,
          dayIndex: d,
          scheduledDate: scheduledDateFormatted,
        });

        // 3. Décompte des jours restants
        const newRemaining = Math.max(0, durationDays - d);
        const newStatus = newRemaining <= 0 ? 'completed' : 'active';

        // Mise à jour de user_plans dans Supabase
        await supabase
          .from('user_plans')
          .update({
            days_remaining: newRemaining,
            status: newStatus,
          })
          .eq('id', plan.id);

        updatedPlansList[pIdx] = {
          ...plan,
          days_remaining: newRemaining,
          status: newStatus,
        };
      }
    }

    if (balanceChanged) {
      // Met à jour le solde dans profiles
      await updateUserBalanceResilient(supabase, userId, runningBalance);

      const creditedTotal = creditedPayouts.reduce((sum, p) => sum + p.amount, 0);

      return {
        creditedTotal,
        newBalance: runningBalance,
        payouts: creditedPayouts,
        updatedTransactions: updatedTxList,
        updatedPlans: updatedPlansList,
      };
    }

    return null;
  } catch (err) {
    console.error('Erreur lors du traitement automatique des revenus VIP :', err);
    return null;
  } finally {
    isProcessingVipIncomes = false;
  }
}
