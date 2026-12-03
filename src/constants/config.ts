import { Country, MobileMoneyNetwork, Profile, VipPlan } from '../types';

export const COUNTRIES: Country[] = [
  {
    code: 'BJ',
    name: 'Bénin',
    flag: '🇧🇯',
    dialCode: '+229',
    dialDigits: '229',
  },
  {
    code: 'SN',
    name: 'Sénégal',
    flag: '🇸🇳',
    dialCode: '+221',
    dialDigits: '221',
  },
  {
    code: 'BF',
    name: 'Burkina Faso',
    flag: '🇧🇫',
    dialCode: '+226',
    dialDigits: '226',
  },
  {
    code: 'TG',
    name: 'Togo',
    flag: '🇹🇬',
    dialCode: '+228',
    dialDigits: '228',
  },
  {
    code: 'CI',
    name: "Côte d'Ivoire",
    flag: '🇨🇮',
    dialCode: '+225',
    dialDigits: '225',
  },
  {
    code: 'ML',
    name: 'Mali',
    flag: '🇲🇱',
    dialCode: '+223',
    dialDigits: '223',
  },
];

export const MOBILE_MONEY_NETWORKS: MobileMoneyNetwork[] = [
  'MTN',
  'Moov',
  'Orange Money',
  'Wave',
  'Yas/TMoney',
];

export const WITHDRAWAL_METHODS: MobileMoneyNetwork[] = [
  'SasPay',
  'TMoney',
  'Flooz',
];

export const WITHDRAWAL_COUNTRIES: Country[] = [...COUNTRIES];

export const WITHDRAWAL_OPERATORS_BY_COUNTRY: Record<string, string[]> = {
  BJ: ['MTN Bénin', 'Moov Bénin', 'Celtiis'],
  SN: ['Orange Sénégal', 'Wave Sénégal', 'Free Money', 'Mixx by Yas'],
  BF: ['Orange Burkina', 'Moov Burkina'],
  TG: ['Moov Togo', 'T-Money'],
  CI: [
    "Orange Côte d'Ivoire",
    "MTN Côte d'Ivoire",
    "Wave Côte d'Ivoire",
    "Moov Côte d'Ivoire",
  ],
  ML: ['Orange Mali', 'Moov Mali'],
};

export const ALL_PRODUCT_PLANS: VipPlan[] = [
  {
    id: 'pi_starter',
    name: 'Pi Starter',
    subtitle: 'Mineur Pi Starter',
    price: 3000,
    durationDays: 7,
    dailyIncome: 800,
    totalIncome: 5600,
    badgeText: 'Démarrage rapide',
    available: true,
  },
  {
    id: 'pi_pro',
    name: 'Pi Pro',
    subtitle: 'Mineur Pi Pro',
    price: 6000,
    durationDays: 10,
    dailyIncome: 1500,
    totalIncome: 15000,
    badgeText: 'Le plus choisi',
    available: true,
  },
  {
    id: 'pi_elite',
    name: 'Pi Elite',
    subtitle: 'Nœud Pi Elite',
    price: 10000,
    durationDays: 100,
    dailyIncome: 2500,
    totalIncome: 250000,
    badgeText: 'Rendement maximal',
    available: true,
  },
  {
    id: 'pi_plan_4',
    name: 'Pi Plan 4',
    subtitle: 'Nœud Pi Afrique 4',
    price: 15000,
    durationDays: 100,
    dailyIncome: 3500,
    totalIncome: 350000,
    badgeText: 'Recommandé',
    available: true,
  },
  {
    id: 'pi_plan_5',
    name: 'Pi Plan 5',
    subtitle: 'Nœud Pi Afrique 5',
    price: 30000,
    durationDays: 100,
    dailyIncome: 5500,
    totalIncome: 550000,
    badgeText: 'Expert Pi',
    available: true,
  },
  {
    id: 'pi_plan_6',
    name: 'Pi Plan 6',
    subtitle: 'Nœud Pi Afrique 6',
    price: 50000,
    durationDays: 100,
    dailyIncome: 14000,
    totalIncome: 1400000,
    badgeText: 'Bientôt disponible',
    available: false,
  },
  {
    id: 'pi_plan_7',
    name: 'Pi Plan 7',
    subtitle: 'Nœud Pi Afrique 7',
    price: 100000,
    durationDays: 100,
    dailyIncome: 30000,
    totalIncome: 3000000,
    badgeText: 'Bientôt disponible',
    available: false,
  },
  {
    id: 'pi_plan_8',
    name: 'Pi Plan 8',
    subtitle: 'Nœud Pi Afrique 8',
    price: 200000,
    durationDays: 100,
    dailyIncome: 70000,
    totalIncome: 7000000,
    badgeText: 'Bientôt disponible',
    available: false,
  },
  {
    id: 'pi_plan_9',
    name: 'Pi Plan 9',
    subtitle: 'Nœud Pi Afrique 9',
    price: 500000,
    durationDays: 100,
    dailyIncome: 180000,
    totalIncome: 18000000,
    badgeText: 'Bientôt disponible',
    available: false,
  },
];

export const VIP_PLANS: VipPlan[] = ALL_PRODUCT_PLANS.filter((plan) => plan.available);

export const ADMIN_PHONE_NUMBERS = ['22899221591', '+22899221591', '99221591'];

export const DAILY_POINTAGE_REWARD = 50;
export const WITHDRAWAL_FEE_RATE = 0.15;
export const MIN_WITHDRAWAL_AMOUNT = 1000;
export const MAX_DAILY_WITHDRAWALS = 2;
export const BASE_URL = 'https://www.pi-invest-africa.xyz';
export const APP_URL = BASE_URL;
export const TELEGRAM_SUPPORT_URL = 'https://t.me/SERVICPIAFRICAINVEST';

export function buildFullPhoneNumber(country: Country, rawLocalPhone: string): string {
  const digits = rawLocalPhone.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    return digits.slice(2);
  }
  if (digits.startsWith(country.dialDigits) && digits.length >= country.dialDigits.length + 7) {
    return digits;
  }
  return `${country.dialDigits}${digits}`;
}

export function buildTechnicalEmail(fullPhoneNumber: string): string {
  const cleaned = fullPhoneNumber.replace(/\D/g, '');
  return `${cleaned}@pi-invest-africa.app`;
}

export function isAdminPhone(phone?: string | null): boolean {
  if (!phone) return false;
  const compact = phone.replace(/\s+/g, '').trim();
  const digits = compact.replace(/\D/g, '');
  return ADMIN_PHONE_NUMBERS.includes(compact) || ADMIN_PHONE_NUMBERS.includes(digits);
}

export function isUserAdmin(profile?: Profile | null): boolean {
  if (!profile) return false;
  return (
    profile.is_admin === true ||
    profile.role === 'admin' ||
    isAdminPhone(profile.phone)
  );
}

export function formatXOF(value: number | string | null | undefined): string {
  const numeric = Number(value ?? 0);
  if (Number.isNaN(numeric)) return '0 XOF';
  return `${new Intl.NumberFormat('fr-FR', {
    maximumFractionDigits: 0,
  }).format(Math.round(numeric))} XOF`;
}

export function formatFCFA(value: number | string | null | undefined): string {
  const numeric = Number(value ?? 0);
  if (Number.isNaN(numeric)) return '0 FCFA';
  return `${new Intl.NumberFormat('fr-FR', {
    maximumFractionDigits: 0,
  }).format(Math.round(numeric))} FCFA`;
}

export function getLomeDateKey(input: string | Date = new Date()): string {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Lome',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(d);
  } catch {
    const year = d.getUTCFullYear();
    const month = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
}

export function getTodayLocalDate(): string {
  return getLomeDateKey(new Date());
}

export function formatDisplayPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  const matched = COUNTRIES.find((c) => digits.startsWith(c.dialDigits));
  if (matched) {
    const rest = digits.slice(matched.dialDigits.length);
    return `${matched.flag} +${matched.dialDigits} ${rest}`;
  }
  return `+${digits}`;
}

export function formatShortDate(isoDate: string): string {
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(isoDate));
  } catch {
    return isoDate;
  }
}

export function resolveWithdrawalMethod(tx?: {
  operator?: string | null;
  withdrawal_method?: string | null;
  payment_method?: string | null;
  title?: string | null;
  description?: string | null;
} | null): string | null {
  if (!tx) return null;

  const direct = [tx.operator, tx.withdrawal_method, tx.payment_method]
    .map((v) => String(v || '').trim())
    .find(Boolean);
  if (direct) return direct;

  const allKnownOperators = Object.values(WITHDRAWAL_OPERATORS_BY_COUNTRY).flat();
  const haystack = `${tx.title || ''} ${tx.description || ''}`;
  for (const op of allKnownOperators) {
    if (haystack.includes(op)) {
      return op;
    }
  }

  const titleMatch = String(tx.title || tx.description || '').match(
    /^Retrait\s+[\d\s\u00a0\u202f]+(?:FCFA|XOF)\s*-\s*([^-\n]+?)(?:\s*-\s*(?:En cours|Reçu|Refusé|\+|$))/i
  );
  const extracted = titleMatch?.[1]?.trim();
  if (extracted && !/^(en cours|reçu|refusé|remboursé|\+)/i.test(extracted)) {
    return extracted;
  }

  return null;
}
