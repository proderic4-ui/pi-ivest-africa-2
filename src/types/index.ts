export type TabKey = 'home' | 'product' | 'team' | 'mine';

export type MobileMoneyNetwork =
  | 'SasPay'
  | 'TMoney'
  | 'Flooz'
  | 'Moov Money'
  | 'MTN MoMo'
  | 'MTN'
  | 'Moov'
  | 'Orange Money'
  | 'Wave'
  | 'Airtel'
  | 'Yas/TMoney';

export interface Country {
  code: string;
  name: string;
  flag: string;
  dialCode: string;
  dialDigits: string;
}

export interface VipPlan {
  id: string;
  name: string;
  subtitle: string;
  price: number;
  durationDays: number;
  dailyIncome: number;
  totalIncome: number;
  badgeText: string;
  available: boolean;
}

export interface Profile {
  id: string;
  phone: string;
  full_name?: string | null;
  name?: string | null;
  country: string;
  wallet_balance: number;
  balance?: number;
  solde?: number;
  total_commissions?: number | null;
  has_purchased: boolean;
  has_active_vip?: boolean;
  vip_name?: string | null;
  current_vip?: string | null;
  vip_activated_by?: 'admin' | 'auto' | 'paiement' | string | null;
  vip_activated_by_admin_id?: string | null;
  vip_activated_by_admin_name?: string | null;
  vip_activation_reason?: string | null;
  vip_activated_at?: string | null;
  vip_duration_label?: string | null;
  vip_active_par_admin?: boolean | null;
  vip_active_le?: string | null;
  vip_active_par_nom?: string | null;
  is_admin: boolean;
  role?: string | null;
  invitation_code: string | null;
  referred_by?: string | null;
  sponsor_code?: string | null;
  sponsor_id?: string | null;
  sponsor_l2_id?: string | null;
  sponsor_l3_id?: string | null;
  password?: string | null;
  referral_code: string | null;
  last_pointage_date: string | null;
  created_at: string;
}

export interface UserPlan {
  id: string;
  user_id: string;
  plan_id: string;
  plan_name: string;
  price?: number;
  amount?: number;
  daily_income: number;
  total_income: number;
  duration_days?: number;
  validity_days?: number;
  days_remaining?: number;
  status: 'active' | 'completed' | 'cancelled';
  vip_activated_by?: 'admin' | 'auto' | 'paiement' | string | null;
  vip_activated_by_admin_id?: string | null;
  vip_activated_by_admin_name?: string | null;
  vip_activation_reason?: string | null;
  vip_activated_at?: string | null;
  vip_duration_label?: string | null;
  vip_active_par_admin?: boolean | null;
  vip_active_le?: string | null;
  vip_active_par_nom?: string | null;
  created_at: string;
}

export type TransactionType =
  | 'welcome_bonus'
  | 'daily_pointage'
  | 'investment'
  | 'withdrawal'
  | 'deposit'
  | 'admin_credit'
  | 'admin_debit'
  | 'refund'
  | 'commission'
  | 'pointage'
  | 'recharge'
  | 'retrait'
  | 'plan'
  | 'bonus'
  | string;

export type TransactionStatus =
  | 'pending'
  | 'en_attente'
  | 'validé'
  | 'paid'
  | 'failed'
  | 'completed'
  | 'approved'
  | 'rejected'
  | string;

export interface Transaction {
  id: string;
  user_id: string;
  type: TransactionType;
  title?: string | null;
  amount: number;
  net_amount?: number | null;
  montant?: number | null;
  status: TransactionStatus;
  statut?: TransactionStatus;
  receipt_ref?: string | null;
  reference?: string | null;
  sonarapay_reference?: string | null;
  saspay_payment_id?: string | null;
  phone_number?: string | null;
  country?: string | null;
  payment_method?: string | null;
  operator?: string | null;
  withdrawal_method?: string | null;
  pays?: string | null;
  methode_paiement?: string | null;
  operateur?: string | null;
  numero_reception?: string | null;
  description?: string | null;
  created_at: string;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  message: string;
}
