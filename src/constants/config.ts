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
  {
    code: 'NE',
    name: 'Niger',
    flag: '🇳🇪',
    dialCode: '+227',
    dialDigits: '227',
  },
];

export const MOBILE_MONEY_NETWORKS: MobileMoneyNetwork[] = [
  'TMoney',
  'Moov Money',
  'Flooz',
  'MTN MoMo',
  'Orange Money',
  'Wave',
  'Airtel',
];

export const WITHDRAWAL_METHODS: MobileMoneyNetwork[] = [
  'TMoney',
  'Moov Money',
  'Flooz',
  'Orange Money',
  'MTN MoMo',
  'Wave',
  'Airtel',
];

export const WITHDRAWAL_COUNTRIES: Country[] = [...COUNTRIES];

export const WITHDRAWAL_OPERATORS_BY_COUNTRY: Record<string, string[]> = {
  TG: ['TMoney', 'Moov Money', 'Flooz'],
  BJ: ['MTN MoMo', 'Moov Money', 'Flooz', 'Celtiis'],
  CI: ['Orange Money', 'MTN MoMo', 'Moov Money', 'Wave'],
  SN: ['Orange Money', 'Wave', 'Free Money', 'Mixx by Yas'],
  BF: ['Orange Money', 'Moov Money'],
  ML: ['Orange Money', 'Moov Money'],
  NE: ['Airtel', 'Moov Money', 'Zamani'],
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

export function normalizeCountryKey(value?: string | null): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

export function findCountryByInput(
  countryInput?: string | null,
  phoneInput?: string | null
): Country | null {
  const rawCountry = String(countryInput || '').trim();
  if (rawCountry) {
    const upper = rawCountry.toUpperCase();
    const byCode = COUNTRIES.find((c) => c.code === upper);
    if (byCode) return byCode;

    const norm = normalizeCountryKey(rawCountry);
    const byName = COUNTRIES.find((c) => normalizeCountryKey(c.name) === norm);
    if (byName) return byName;
  }

  const digits = String(phoneInput || '').replace(/\D/g, '');
  if (digits) {
    const clean = digits.startsWith('00') ? digits.slice(2) : digits;
    const byPhone = COUNTRIES.find(
      (c) => clean.startsWith(c.dialDigits) && clean.length >= c.dialDigits.length + 7
    );
    if (byPhone) return byPhone;
  }

  return null;
}

export function formatReceptionPhone(country: Country, rawPhone: string): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  const without00 = digits.startsWith('00') ? digits.slice(2) : digits;
  const localDigits =
    without00.startsWith(country.dialDigits) && without00.length >= country.dialDigits.length + 7
      ? without00.slice(country.dialDigits.length)
      : without00;
  return `${country.dialCode} ${localDigits}`;
}

export function formatDisplayPhone(phone: string, fallbackCountry?: string | null): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  const clean = digits.startsWith('00') ? digits.slice(2) : digits;
  const matched = COUNTRIES.find(
    (c) => clean.startsWith(c.dialDigits) && clean.length >= c.dialDigits.length + 7
  );
  if (matched) {
    const rest = clean.slice(matched.dialDigits.length);
    return `${matched.flag} +${matched.dialDigits} ${rest}`;
  }
  const fallbackObj = findCountryByInput(fallbackCountry, null);
  if (fallbackObj) {
    return `${fallbackObj.flag} ${fallbackObj.dialCode} ${clean}`;
  }
  return `+${clean}`;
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

const LEGACY_KNOWN_OPERATORS = [
  'MTN Bénin',
  'Moov Bénin',
  'Orange Sénégal',
  'Wave Sénégal',
  'Orange Burkina',
  'Moov Burkina',
  'Moov Togo',
  'T-Money',
  "Orange Côte d'Ivoire",
  "MTN Côte d'Ivoire",
  "Wave Côte d'Ivoire",
  "Moov Côte d'Ivoire",
  'Orange Mali',
  'Moov Mali',
];

export function resolveWithdrawalMethod(tx?: {
  operateur?: string | null;
  operator?: string | null;
  methode_paiement?: string | null;
  withdrawal_method?: string | null;
  payment_method?: string | null;
  title?: string | null;
  description?: string | null;
} | null): string | null {
  if (!tx) return null;

  const direct = [
    tx.operateur,
    tx.operator,
    tx.methode_paiement,
    tx.withdrawal_method,
    tx.payment_method,
  ]
    .map((v) => String(v || '').trim())
    .find(Boolean);
  if (direct) return direct;

  const allKnownOperators = [
    ...Object.values(WITHDRAWAL_OPERATORS_BY_COUNTRY).flat(),
    ...LEGACY_KNOWN_OPERATORS,
  ];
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

export interface WithdrawalDisplayData {
  pays: string;
  flag: string;
  operateur: string;
  methodePaiement: string;
  methodAndCountry: string;
  receptionPhone: string;
  rawReceptionPhone: string;
}

export function resolveWithdrawalDisplayData(
  tx?: {
    pays?: string | null;
    country?: string | null;
    operateur?: string | null;
    operator?: string | null;
    methode_paiement?: string | null;
    withdrawal_method?: string | null;
    payment_method?: string | null;
    numero_reception?: string | null;
    phone_number?: string | null;
    title?: string | null;
    description?: string | null;
  } | null,
  owner?: {
    country?: string | null;
    phone?: string | null;
  } | null
): WithdrawalDisplayData {
  const rawPhone = String(tx?.numero_reception || tx?.phone_number || '').trim();
  const explicitPays = String(tx?.pays || tx?.country || '').trim();
  const phoneMatchedCountry = findCountryByInput(null, rawPhone);
  const resolvedCountryObj =
    findCountryByInput(explicitPays, null) ||
    phoneMatchedCountry ||
    findCountryByInput(owner?.country, owner?.phone);

  const pays =
    explicitPays ||
    resolvedCountryObj?.name ||
    String(owner?.country || '').trim() ||
    'Non précisé';

  const flag = resolvedCountryObj?.flag || '🌍';

  const resolvedOp =
    String(
      tx?.operateur ||
        tx?.operator ||
        tx?.withdrawal_method ||
        tx?.methode_paiement ||
        tx?.payment_method ||
        resolveWithdrawalMethod(tx) ||
        ''
    ).trim() || 'Non précisé';

  const rawMethode =
    String(
      tx?.methode_paiement ||
        tx?.payment_method ||
        tx?.withdrawal_method ||
        (resolvedOp !== 'Non précisé' ? resolvedOp : '')
    ).trim() || 'Non précisé';

  let cleanMethod = rawMethode;
  if (pays !== 'Non précisé' && cleanMethod !== 'Non précisé') {
    const escapedPays = pays.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const stripped = cleanMethod.replace(new RegExp(`\\s*-?\\s*${escapedPays}$`, 'i'), '').trim();
    if (stripped) cleanMethod = stripped;
  }

  const methodAndCountry =
    cleanMethod !== 'Non précisé' && pays !== 'Non précisé'
      ? `${cleanMethod} - ${pays}`
      : cleanMethod !== 'Non précisé'
      ? cleanMethod
      : pays !== 'Non précisé'
      ? `Non précisé - ${pays}`
      : 'Non précisé';

  let receptionPhone = 'Numéro inconnu';
  if (rawPhone) {
    const digits = rawPhone.replace(/\D/g, '');
    const cleanDigits = digits.startsWith('00') ? digits.slice(2) : digits;
    if (!cleanDigits) {
      receptionPhone = rawPhone;
    } else {
      const matchedInDigits = COUNTRIES.find(
        (c) => cleanDigits.startsWith(c.dialDigits) && cleanDigits.length >= c.dialDigits.length + 7
      );
      if (matchedInDigits) {
        receptionPhone = `${matchedInDigits.dialCode} ${cleanDigits.slice(
          matchedInDigits.dialDigits.length
        )}`;
      } else if (resolvedCountryObj) {
        receptionPhone = `${resolvedCountryObj.dialCode} ${cleanDigits}`;
      } else {
        receptionPhone = `+${cleanDigits}`;
      }
    }
  }

  return {
    pays,
    flag,
    operateur: resolvedOp,
    methodePaiement: cleanMethod,
    methodAndCountry,
    receptionPhone,
    rawReceptionPhone: rawPhone,
  };
}
