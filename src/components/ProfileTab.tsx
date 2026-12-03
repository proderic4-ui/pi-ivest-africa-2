import React, { useEffect, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Award,
  Bookmark,
  CheckCircle2,
  ChevronRight,
  Compass,
  CreditCard,
  Crown,
  FileClock,
  Gift,
  Globe,
  History,
  Info,
  Landmark,
  LogOut,
  Package,
  Phone,
  RefreshCw,
  Send,
  Shield,
  ShieldCheck,
  Smartphone,
  Sprout,
  Wallet,
  X,
} from 'lucide-react';
import productHeroBanner from '../assets/images/product_hero_banner_1795221675405.jpg';
import {
  COUNTRIES,
  DAILY_POINTAGE_REWARD,
  TELEGRAM_SUPPORT_URL,
  WITHDRAWAL_OPERATORS_BY_COUNTRY,
  formatFCFA,
  formatXOF,
  getTodayLocalDate,
  isUserAdmin,
  resolveWithdrawalDisplayData,
} from '../constants/config';
import { supabase } from '../lib/supabase';
import { Profile, Transaction } from '../types';

interface ProfileTabProps {
  profile: Profile;
  transactions: Transaction[];
  onOpenAdmin: () => void;
  onOpenRecharge: () => void;
  onOpenWithdraw: () => void;
  onRefreshData: () => Promise<void>;
  onLogout: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

type AccountHistoryFilter = 'all' | 'withdrawal' | 'deposit';

interface SavedWithdrawAccount {
  countryCode: string;
  network: string;
  phone: string;
}

function formatMaskedProfilePhone(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '');
  const matched = COUNTRIES.find((c) => digits.startsWith(c.dialDigits));
  if (matched) {
    const local = digits.slice(matched.dialDigits.length);
    if (local.length >= 4) {
      return `+${matched.dialDigits} ${local.slice(0, 2)} **** ${local.slice(-2)}`;
    }
    return `+${matched.dialDigits} ${local}`;
  }
  if (digits.length >= 7) {
    return `+${digits.slice(0, 3)} ${digits.slice(3, 5)} **** ${digits.slice(-2)}`;
  }
  return `+${digits}`;
}

function formatDateTimeDDMMYYYY(isoDate: string): string {
  try {
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) return isoDate;
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${day}/${month}/${year} ${hours}:${minutes}`;
  } catch {
    return isoDate;
  }
}

export const ProfileTab: React.FC<ProfileTabProps> = ({
  profile,
  transactions,
  onOpenAdmin,
  onOpenRecharge,
  onOpenWithdraw,
  onRefreshData,
  onLogout,
  onNotify,
}) => {
  const [bannerImgFailed, setBannerImgFailed] = useState(false);
  const [claimingDaily, setClaimingDaily] = useState(false);

  const [showAboutModal, setShowAboutModal] = useState(false);
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [showDailyModal, setShowDailyModal] = useState(false);
  const [showRewardsCenterModal, setShowRewardsCenterModal] = useState(false);
  const [showWithdrawAccountModal, setShowWithdrawAccountModal] = useState(false);
  const [historyModalFilter, setHistoryModalFilter] = useState<AccountHistoryFilter | null>(null);

  const defaultCountry = COUNTRIES.find((c) => c.name === profile.country) ?? COUNTRIES[3];
  const [savedCountryCode, setSavedCountryCode] = useState(defaultCountry.code);
  const [savedNetwork, setSavedNetwork] = useState<string>(() => {
    const ops = WITHDRAWAL_OPERATORS_BY_COUNTRY[defaultCountry.code] ?? [];
    return ops[0] || '';
  });
  const [savedPhone, setSavedPhone] = useState('');
  const [savedAccountPreview, setSavedAccountPreview] = useState<SavedWithdrawAccount | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(`pi_withdraw_account_${profile.id}`);
      if (!raw) return;
      const parsed = JSON.parse(raw) as SavedWithdrawAccount;
      const targetCode = parsed.countryCode || defaultCountry.code;
      const validOps = WITHDRAWAL_OPERATORS_BY_COUNTRY[targetCode] ?? [];
      if (parsed.countryCode) setSavedCountryCode(parsed.countryCode);
      if (parsed.network && validOps.includes(parsed.network)) {
        setSavedNetwork(parsed.network);
      } else if (validOps.length > 0) {
        setSavedNetwork(validOps[0]);
      }
      if (parsed.phone) setSavedPhone(parsed.phone);
      if (parsed.phone && parsed.network && !/saspay/i.test(parsed.network)) {
        setSavedAccountPreview(parsed);
      }
    } catch {
      // Ignore invalid local storage state
    }
  }, [profile.id, defaultCountry.code]);

  const isAdmin = isUserAdmin(profile);
  const today = getTodayLocalDate();
  const pointageRefToday = `POINTAGE-${profile.id}-${today}`;
  const hasPointageTxToday = transactions.some(
    (t) =>
      t.type === 'pointage' &&
      (t.receipt_ref === pointageRefToday ||
        (t.created_at && t.created_at.startsWith(today)))
  );
  const alreadyClaimedToday =
    String(profile.last_pointage_date || '').slice(0, 10) === today || hasPointageTxToday;

  const walletBalance = Number(profile.wallet_balance ?? profile.balance ?? 0);
  const retirableAmount = profile.has_purchased
    ? walletBalance
    : Math.max(0, walletBalance - 1000);

  const handleAdminClick = () => {
    if (isAdmin) {
      onOpenAdmin();
    } else {
      onNotify('error', "Accès réservé à l'administrateur");
    }
  };

  const handleDailyRewardClick = async () => {
    if (alreadyClaimedToday) {
      setShowDailyModal(true);
      return;
    }
    if (claimingDaily) return;

    setClaimingDaily(true);
    try {
      const { data: rpcRes, error: rpcErr } = await supabase.rpc('execute_daily_pointage');
      if (rpcErr) {
        onNotify('error', rpcErr.message || 'Impossible de valider le pointage quotidien.');
        return;
      }

      const resObj = (rpcRes ?? {}) as {
        success?: boolean;
        already_claimed?: boolean;
        message?: string;
        error?: string;
      };

      if (!resObj.success) {
        if (resObj.already_claimed) {
          await onRefreshData();
          onNotify('info', resObj.message || 'Pointage déjà effectué aujourd’hui.');
        } else {
          onNotify('error', resObj.error || resObj.message || 'Impossible de valider le pointage quotidien.');
        }
        return;
      }

      await onRefreshData();
      onNotify(
        'success',
        `Récompense quotidienne reçue ! +${formatFCFA(DAILY_POINTAGE_REWARD)} ajoutés à votre solde retirable.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur lors du pointage quotidien.';
      onNotify('error', msg);
    } finally {
      setClaimingDaily(false);
    }
  };

  const handleSaveWithdrawAccount = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = savedPhone.replace(/\D/g, '');
    if (cleaned.length < 7) {
      onNotify('error', 'Veuillez saisir un numéro Mobile Money valide.');
      return;
    }
    const payload: SavedWithdrawAccount = {
      countryCode: savedCountryCode,
      network: savedNetwork,
      phone: cleaned,
    };
    try {
      localStorage.setItem(`pi_withdraw_account_${profile.id}`, JSON.stringify(payload));
      setSavedAccountPreview(payload);
      setShowWithdrawAccountModal(false);
      onNotify('success', 'Compte Mobile Money enregistré pour vos prochains retraits.');
    } catch {
      onNotify('error', "Impossible d'enregistrer le compte localement.");
    }
  };

  const selectedAccountCountry =
    COUNTRIES.find((c) => c.code === savedCountryCode) ?? COUNTRIES[3];

  if (showAboutModal) {
    return (
      <div className="bg-[#F6F5FA] min-h-screen">
        {/* 1. EN-TÊTE & BOUTON RETOUR */}
        <header className="px-4 pt-4 pb-2 flex items-center gap-3">
          <button
            type="button"
            onClick={() => setShowAboutModal(false)}
            className="w-10 h-10 rounded-full bg-white border border-gray-200/80 shadow-sm flex items-center justify-center text-gray-800 transition active:scale-95 cursor-pointer"
            aria-label="Retour"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <span className="text-xs font-bold text-[#5B2E91] tracking-wider uppercase">
            RÉSEAU PI INVEST
          </span>
        </header>

        {/* 2. BANNIÈRE SUPÉRIEURE AVEC VRAIE IMAGE 3D */}
        <div className="mx-4 mt-3 rounded-2xl overflow-hidden shadow-sm relative h-44 bg-[#2D124D]">
          <img
            src="https://images.unsplash.com/photo-1639762681485-074b7f938ba0?auto=format&fit=crop&w=900&q=80"
            alt="Pi Ecosystem"
            onError={(e) => {
              if (e.currentTarget.src !== productHeroBanner) {
                e.currentTarget.src = productHeroBanner;
              }
            }}
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-tr from-[#3B1B63]/80 via-transparent to-[#F5A623]/20" />
        </div>

        {/* 3. TITRES DE LA PAGE */}
        <div className="px-4 mt-4 mb-3">
          <h1 className="text-2xl font-serif font-bold text-gray-900">À propos de nous</h1>
          <p className="text-xs font-semibold text-[#5B2E91] mt-0.5">
            Pi Invest Africa – Blockchain Pi, Minage &amp; Réseau Décentralisé
          </p>
        </div>

        {/* 4. LES 3 CARTES DE CONTENU DÉTAILLÉES */}
        <div className="space-y-3.5 mx-4 pb-24 text-xs text-gray-700 leading-relaxed">
          {/* CARTE 1 */}
          <section className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100">
            <div className="mb-2.5">
              <span className="w-8 h-8 rounded-xl bg-purple-50 flex items-center justify-center text-[#5B2E91] mr-2 inline-flex align-middle">
                <Sprout className="w-4 h-4" />
              </span>
              <h2 className="text-sm font-serif font-bold text-gray-900 inline align-middle">
                I. Qui sommes-nous ?
              </h2>
            </div>
            <p>
              Pi Invest Africa est une plateforme dédiée au développement et à la valorisation de
              l&apos;écosystème Pi Network en Afrique de l&apos;Ouest. Notre objectif est simple :
              connecter directement les pionniers et les membres actifs aux opportunités du réseau
              Pi, sans intermédiaires inutiles. Nous collaborons avec une communauté engagée de
              validateurs et de bâtisseurs de l&apos;économie numérique. Notre conviction : ceux qui
              soutiennent le réseau Pi méritent une rémunération transparente et une traçabilité
              totale.
            </p>
          </section>

          {/* CARTE 2 */}
          <section className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100">
            <div className="mb-2.5">
              <span className="w-8 h-8 rounded-xl bg-amber-50 flex items-center justify-center text-[#F5A623] mr-2 inline-flex align-middle">
                <Compass className="w-4 h-4" />
              </span>
              <h2 className="text-sm font-serif font-bold text-gray-900 inline align-middle">
                II. Pourquoi avons-nous choisi cette voie ?
              </h2>
            </div>
            <p>
              Dans la finance traditionnelle, l&apos;accès aux rendements numériques reste complexe.
              Notre mission est de transformer ce paradigme :
            </p>
            <ul className="mt-2 space-y-2">
              <li className="flex items-start gap-2">
                <span className="text-[#F5A623] font-bold shrink-0" aria-hidden="true">
                  •
                </span>
                <span>
                  <strong className="text-gray-900">Pour les pionniers :</strong> un canal
                  d&apos;investissement direct et équitable dans l&apos;écosystème Pi.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-[#F5A623] font-bold shrink-0" aria-hidden="true">
                  •
                </span>
                <span>
                  <strong className="text-gray-900">Pour nos membres :</strong> une plateforme
                  transparente, moderne et accessible via Mobile Money.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-[#F5A623] font-bold shrink-0" aria-hidden="true">
                  •
                </span>
                <span>
                  <strong className="text-gray-900">Pour la sous-région :</strong> démocratiser
                  l&apos;adoption du Pi Network et ses rendements numériques en Afrique de
                  l&apos;Ouest.
                </span>
              </li>
            </ul>
          </section>

          {/* CARTE 3 */}
          <section className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100">
            <div className="mb-2.5">
              <span className="w-8 h-8 rounded-xl bg-purple-50 flex items-center justify-center text-[#5B2E91] mr-2 inline-flex align-middle">
                <Bookmark className="w-4 h-4" />
              </span>
              <h2 className="text-sm font-serif font-bold text-gray-900 inline align-middle">
                III. Notre engagement &amp; notre offre
              </h2>
            </div>
            <p>
              Une sélection de plans Pi structurés (Pi Starter, Pi Pro et Pi Elite) adossés au
              minage et aux nœuds du réseau décentralisé Pi. Un suivi rigoureux à chaque étape :
              activation de plan, validation sur la blockchain, versements quotidiens et retraits
              rapides.
            </p>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-[#F6F5FA] min-h-screen pt-1 pb-2">
      {/* 1. CARTE PROFIL DU HAUT */}
      <section className="bg-white rounded-2xl p-4 mx-4 mt-4 shadow-sm border border-gray-100 flex items-center justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-12 h-12 rounded-full bg-[#3B1B63] border-2 border-amber-400 flex items-center justify-center shrink-0 shadow-sm">
            <Crown className="w-6 h-6 text-amber-400" />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] font-bold tracking-wider text-[#F5A623] uppercase block truncate">
              {isAdmin ? 'ADMINISTRATEUR PI INVEST' : 'MEMBRE PI INVEST'}
            </span>
            <p className="text-sm font-bold text-gray-900 font-mono mt-0.5 truncate">
              {formatMaskedProfilePhone(profile.phone)}
            </p>
          </div>
        </div>

        <div className="text-right shrink-0">
          <p className="text-[11px] text-gray-500">Solde total</p>
          <p className="text-base font-bold text-[#15803D] tabular-nums">
            {formatFCFA(walletBalance)}
          </p>
          <p className="text-[10px] text-gray-500 mt-0.5 tabular-nums">
            Retirable : {new Intl.NumberFormat('fr-FR').format(Math.round(retirableAmount))} XOF (
            {profile.has_purchased ? 'débloqué' : 'bonus bloqué'})
          </p>
        </div>
      </section>

      {/* 2. LES 3 BOUTONS D'ACTION RAPIDE */}
      <section className="grid grid-cols-3 gap-2.5 mx-4 mt-3 text-center">
        <button
          type="button"
          onClick={onOpenRecharge}
          className="bg-white rounded-2xl p-3.5 shadow-sm border border-gray-100 flex flex-col items-center justify-center cursor-pointer transition active:scale-95"
        >
          <div className="w-11 h-11 rounded-xl bg-purple-50 flex items-center justify-center mb-1.5">
            <Wallet className="w-5 h-5 text-[#5B2E91]" />
          </div>
          <span className="text-xs font-semibold text-gray-800">Recharger</span>
        </button>

        <button
          type="button"
          onClick={onOpenWithdraw}
          className="bg-white rounded-2xl p-3.5 shadow-sm border border-gray-100 flex flex-col items-center justify-center cursor-pointer transition active:scale-95"
        >
          <div className="w-11 h-11 rounded-xl bg-amber-50 flex items-center justify-center mb-1.5">
            <Landmark className="w-5 h-5 text-[#F5A623]" />
          </div>
          <span className="text-xs font-semibold text-gray-800">Retrait</span>
        </button>

        <button
          type="button"
          onClick={() => setHistoryModalFilter('all')}
          className="bg-white rounded-2xl p-3.5 shadow-sm border border-gray-100 flex flex-col items-center justify-center cursor-pointer transition active:scale-95"
        >
          <div className="w-11 h-11 rounded-xl bg-purple-50 flex items-center justify-center mb-1.5">
            <FileClock className="w-5 h-5 text-[#5B2E91]" />
          </div>
          <span className="text-xs font-semibold text-gray-800 leading-tight">
            Dossiers de compte
          </span>
        </button>
      </section>

      {/* 2.5 BOUTONS VÉRIFIER & ACTUALISER */}
      <section className="mx-4 mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={onOpenRecharge}
          className="flex-1 min-h-[44px] rounded-2xl bg-[#5B2E91] text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm transition active:scale-95"
        >
          <CreditCard className="w-4 h-4" />
          <span>J&apos;ai payé, vérifier</span>
        </button>
        <button
          type="button"
          onClick={async () => {
            await onRefreshData();
            onNotify('success', 'Historique actualisé');
          }}
          className="px-4 min-h-[44px] rounded-2xl bg-white border border-gray-200 text-gray-700 text-xs font-bold flex items-center gap-1.5 shadow-sm transition active:scale-95"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Actualiser</span>
        </button>
      </section>

      {/* 2.6 TABLEAUX 10 DERNIERS DÉPÔTS & 10 DERNIERS RETRAITS */}
      <section className="mx-4 mt-4 space-y-4">
        {/* Tableau 1 : 10 derniers dépôts */}
        <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold text-gray-900 uppercase tracking-wide">10 derniers dépôts</h2>
            <span className="text-[10px] text-gray-400 font-medium">Recharges &amp; Dépôts</span>
          </div>
          {(() => {
            const deposits = transactions
              .filter((tx) => {
                const t = String(tx.type || '').toLowerCase();
                return t === 'recharge' || t === 'deposit' || t === 'depot' || t === 'dépôt';
              })
              .slice(0, 10);

            if (deposits.length === 0) {
              return (
                <div className="rounded-xl bg-[#F9F8FD] p-5 text-center text-xs text-gray-400">
                  Aucun dépôt enregistré.
                </div>
              );
            }

            return (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-gray-100 text-gray-400 text-[10px] uppercase font-bold">
                      <th className="pb-2">Date</th>
                      <th className="pb-2">Montant</th>
                      <th className="pb-2">Statut</th>
                      <th className="pb-2">Référence</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {deposits.map((tx) => {
                      const rawAmt = Number(tx.amount ?? tx.montant ?? 0);
                      const hasValidAmount = Number.isFinite(rawAmt) && rawAmt > 0;
                      const st = String(tx.status ?? tx.statut ?? 'pending').toLowerCase();
                      const statusLabel = ['success', 'validé', 'valide', 'completed', 'paid', 'approved'].includes(st)
                        ? 'Validé'
                        : ['failed', 'rejected', 'cancelled', 'expired'].includes(st)
                        ? 'Échoué'
                        : 'En cours';
                      const statusClass = statusLabel === 'Validé' ? 'text-emerald-600 bg-emerald-50' : statusLabel === 'Échoué' ? 'text-rose-600 bg-rose-50' : 'text-amber-600 bg-amber-50';
                      const refStr = tx.reference || tx.receipt_ref || tx.sonarapay_reference || tx.saspay_payment_id || tx.id.slice(0, 8);

                      return (
                        <tr key={tx.id} className="hover:bg-gray-50/50">
                          <td className="py-2.5 text-gray-600 tabular-nums">{formatDateTimeDDMMYYYY(tx.created_at)}</td>
                          <td className="py-2.5 font-bold tabular-nums">
                            {hasValidAmount ? (
                              <span className="text-emerald-700">+{formatXOF(rawAmt)}</span>
                            ) : (
                              <span className="text-red-600 font-extrabold">Erreur montant</span>
                            )}
                          </td>
                          <td className="py-2.5">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${statusClass}`}>
                              {statusLabel}
                            </span>
                          </td>
                          <td className="py-2.5 text-gray-500 font-mono text-[11px] truncate max-w-[100px]">{refStr}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </div>

        {/* Tableau 2 : 10 derniers retraits */}
        <div className="bg-white rounded-2xl p-4 shadow-sm border border-gray-100 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold text-gray-900 uppercase tracking-wide">10 derniers retraits</h2>
            <span className="text-[10px] text-gray-400 font-medium">Retraits Mobile Money</span>
          </div>
          {(() => {
            const withdrawals = transactions
              .filter((tx) => {
                const t = String(tx.type || '').toLowerCase();
                return t === 'retrait' || t === 'withdrawal' || t === 'withdraw';
              })
              .slice(0, 10);

            if (withdrawals.length === 0) {
              return (
                <div className="rounded-xl bg-[#F9F8FD] p-5 text-center text-xs text-gray-400">
                  Aucun retrait enregistré.
                </div>
              );
            }

            return (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-gray-100 text-gray-400 text-[10px] uppercase font-bold">
                      <th className="pb-2">Date</th>
                      <th className="pb-2">Montant</th>
                      <th className="pb-2">Statut</th>
                      <th className="pb-2">Référence</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {withdrawals.map((tx) => {
                      const rawAmt = Number(tx.amount ?? tx.montant ?? 0);
                      const hasValidAmount = Number.isFinite(rawAmt) && rawAmt > 0;
                      const st = String(tx.status ?? tx.statut ?? 'pending').toLowerCase();
                      const statusLabel = ['success', 'validé', 'valide', 'completed', 'paid', 'approved'].includes(st)
                        ? 'Validé'
                        : ['failed', 'rejected', 'cancelled', 'expired'].includes(st)
                        ? 'Rejeté'
                        : 'En cours';
                      const statusClass = statusLabel === 'Validé' ? 'text-emerald-600 bg-emerald-50' : statusLabel === 'Rejeté' ? 'text-rose-600 bg-rose-50' : 'text-amber-600 bg-amber-50';
                      const refStr = tx.reference || tx.receipt_ref || tx.id.slice(0, 8);

                      return (
                        <tr key={tx.id} className="hover:bg-gray-50/50">
                          <td className="py-2.5 text-gray-600 tabular-nums">{formatDateTimeDDMMYYYY(tx.created_at)}</td>
                          <td className="py-2.5 font-bold tabular-nums">
                            {hasValidAmount ? (
                              <span className="text-red-600">-{formatXOF(rawAmt)}</span>
                            ) : (
                              <span className="text-red-600 font-extrabold">Erreur montant</span>
                            )}
                          </td>
                          <td className="py-2.5">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${statusClass}`}>
                              {statusLabel}
                            </span>
                          </td>
                          <td className="py-2.5 text-gray-500 font-mono text-[11px] truncate max-w-[100px]">{refStr}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </div>
      </section>

      {/* 3. BANNIÈRE PROMOTIONNELLE ÉCOSYSTÈME PI INVEST */}
      <section className="mx-4 mt-3 rounded-2xl overflow-hidden shadow-sm relative">
        <div className="bg-gradient-to-r from-[#2D124D] via-[#4A1D7C] to-[#E08A1E] p-4 text-white flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <span className="text-[10px] font-bold text-amber-300 tracking-wider uppercase mb-1 block">
              ÉCOSYSTÈME PI INVEST
            </span>
            <h2 className="text-sm font-bold leading-tight mb-1">
              Minage Pi &amp; Réseau Décentralisé
            </h2>
            <p className="text-[11px] text-purple-100/90 leading-tight">
              Blockchain Pi · Récompenses de minage quotidiennes
            </p>
          </div>

          <div className="w-16 h-16 rounded-xl overflow-hidden border border-amber-300/40 bg-[#2D124D] shrink-0 shadow-md flex items-center justify-center">
            {!bannerImgFailed ? (
              <img
                src={productHeroBanner}
                alt="Écosystème Pi Invest 3D"
                onError={() => setBannerImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <Smartphone className="w-7 h-7 text-amber-300" />
            )}
          </div>
        </div>
      </section>

      {/* 4. LISTE DES OPTIONS DU COMPTE */}
      <section className="bg-white rounded-2xl mx-4 mt-3 shadow-sm border border-gray-100 divide-y divide-gray-100 overflow-hidden">
        {/* LIGNE 1 : Panneau Administrateur (Strictement réservé à l'administrateur) */}
        {isAdmin && (
          <button
            type="button"
            onClick={handleAdminClick}
            className="w-full px-4 py-3.5 flex items-center justify-between hover:bg-gray-50 transition text-left"
          >
            <div className="flex items-center min-w-0">
              <div className="w-8 h-8 rounded-lg bg-purple-50 flex items-center justify-center shrink-0 mr-3">
                <ShieldCheck className="w-4 h-4 text-[#5B2E91]" />
              </div>
              <span className="text-xs font-bold text-gray-900">Panneau Administrateur</span>
            </div>
            <div className="flex items-center shrink-0">
              <span className="px-2 py-0.5 rounded-full bg-[#5B2E91] text-amber-300 text-[10px] font-bold mr-2">
                Accès Admin
              </span>
              <ChevronRight className="w-4 h-4 text-gray-400" />
            </div>
          </button>
        )}

        {/* LIGNE 2 : Récompenses quotidiennes */}
        <button
          type="button"
          onClick={handleDailyRewardClick}
          disabled={claimingDaily}
          className="w-full px-4 py-3.5 flex items-center justify-between hover:bg-gray-50 transition text-left disabled:opacity-60"
        >
          <div className="flex items-center min-w-0">
            <div className="w-8 h-8 rounded-lg bg-purple-50 flex items-center justify-center shrink-0 mr-3">
              <Gift className="w-4 h-4 text-[#5B2E91]" />
            </div>
            <span className="text-xs font-medium text-gray-800">
              {claimingDaily ? 'Validation en cours...' : 'Récompenses quotidiennes'}
            </span>
          </div>
          <div className="flex items-center shrink-0">
            {alreadyClaimedToday ? (
              <span className="px-2 py-0.5 rounded-full bg-purple-100 text-[#5B2E91] text-[10px] font-bold mr-2">
                Reçu
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full border border-amber-400 bg-amber-50 text-amber-700 text-[10px] font-bold mr-2">
                +50 FCFA
              </span>
            )}
            <ChevronRight className="w-4 h-4 text-gray-400" />
          </div>
        </button>

        {/* LIGNE 3 : Centre de récompenses */}
        <button
          type="button"
          onClick={() => setShowRewardsCenterModal(true)}
          className="w-full px-4 py-3.5 flex items-center justify-between hover:bg-gray-50 transition text-left"
        >
          <div className="flex items-center min-w-0">
            <div className="w-8 h-8 rounded-lg bg-purple-50 flex items-center justify-center shrink-0 mr-3">
              <Award className="w-4 h-4 text-[#5B2E91]" />
            </div>
            <span className="text-xs font-medium text-gray-800">Centre de récompenses</span>
          </div>
          <ChevronRight className="w-4 h-4 text-gray-400 shrink-0" />
        </button>

        {/* LIGNE 4 : À propos de nous */}
        <button
          type="button"
          onClick={() => {
            window.scrollTo({ top: 0, behavior: 'smooth' });
            setShowAboutModal(true);
          }}
          className="w-full px-4 py-3.5 flex items-center justify-between hover:bg-gray-50 transition text-left"
        >
          <div className="flex items-center min-w-0">
            <div className="w-8 h-8 rounded-lg bg-purple-50 flex items-center justify-center shrink-0 mr-3">
              <Info className="w-4 h-4 text-[#5B2E91]" />
            </div>
            <span className="text-xs font-medium text-gray-800">À propos de nous</span>
          </div>
          <ChevronRight className="w-4 h-4 text-gray-400 shrink-0" />
        </button>

        {/* LIGNE 4 : Règles de la plateforme */}
        <button
          type="button"
          onClick={() => setShowRulesModal(true)}
          className="w-full px-4 py-3.5 flex items-center justify-between hover:bg-gray-50 transition text-left"
        >
          <div className="flex items-center min-w-0">
            <div className="w-8 h-8 rounded-lg bg-purple-50 flex items-center justify-center shrink-0 mr-3">
              <Shield className="w-4 h-4 text-[#5B2E91]" />
            </div>
            <span className="text-xs font-medium text-gray-800">Règles de la plateforme</span>
          </div>
          <ChevronRight className="w-4 h-4 text-gray-400 shrink-0" />
        </button>

        {/* LIGNE 5 : Gestion des comptes de retrait */}
        <button
          type="button"
          onClick={() => setShowWithdrawAccountModal(true)}
          className="w-full px-4 py-3.5 flex items-center justify-between hover:bg-gray-50 transition text-left"
        >
          <div className="flex items-center min-w-0">
            <div className="w-8 h-8 rounded-lg bg-purple-50 flex items-center justify-center shrink-0 mr-3">
              <CreditCard className="w-4 h-4 text-[#5B2E91]" />
            </div>
            <div className="min-w-0">
              <span className="text-xs font-medium text-gray-800 block">
                Gestion des comptes de retrait
              </span>
              {savedAccountPreview && (
                <span className="text-[10px] text-[#5B2E91] font-mono-num block mt-0.5">
                  {savedAccountPreview.network} · {savedAccountPreview.phone}
                </span>
              )}
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-gray-400 shrink-0" />
        </button>
      </section>

      {/* BOUTONS TELEGRAM : SERVICE CLIENT & GROUPE */}
      <div className="mx-4 mt-4 grid grid-cols-2 gap-2">
        <a
          href={TELEGRAM_SUPPORT_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="w-full py-3.5 px-3 rounded-2xl bg-[#0088cc] hover:bg-[#0077b5] text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-md transition active:scale-[0.98] text-center"
        >
          <Send className="w-4 h-4 shrink-0" />
          <span>Service Client</span>
        </a>
        <a
          href="https://t.me/+fRDoc2KRBSA3MGY8"
          target="_blank"
          rel="noopener noreferrer"
          className="w-full py-3.5 px-3 rounded-2xl bg-[#0088cc] hover:bg-[#0077b5] text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-md transition active:scale-[0.98] text-center"
        >
          <Send className="w-4 h-4 shrink-0" />
          <span>Groupe Telegram</span>
        </a>
      </div>

      {/* 5. GRAND BOUTON DE DÉCONNEXION EN BAS */}
      <div className="mx-4 mt-3 mb-24">
        <button
          type="button"
          onClick={onLogout}
          className="w-full py-3.5 rounded-2xl bg-[#5B2E91] hover:bg-[#4A227A] text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-md transition active:scale-[0.98]"
        >
          <LogOut className="w-4 h-4 text-[#F5A623]" />
          Se déconnecter
        </button>
      </div>

      {/* MODALE : DÉTAIL RÉCOMPENSES QUOTIDIENNES */}
      {showDailyModal && (
        <div
          onClick={() => setShowDailyModal(false)}
          className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-end justify-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="profile-daily-title"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-md rounded-t-[28px] p-5 shadow-2xl relative animate-in slide-in-from-bottom duration-200"
          >
            <div className="w-12 h-1.5 bg-gray-300 rounded-full mx-auto mb-4" />
            <div className="flex items-center justify-between mb-4">
              <h3 id="profile-daily-title" className="text-lg font-bold text-gray-900">
                Récompenses quotidiennes
              </h3>
              <button
                type="button"
                onClick={() => setShowDailyModal(false)}
                className="w-8 h-8 rounded-full bg-purple-50 hover:bg-purple-100 flex items-center justify-center text-[#5B2E91] transition"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-[#F8F7FC] border border-purple-100/60 rounded-2xl p-4 text-center space-y-2.5">
              <div className="w-12 h-12 rounded-full bg-purple-100 text-[#5B2E91] flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <p className="text-sm font-bold text-gray-900">
                Pointage d&apos;aujourd&apos;hui déjà validé
              </p>
              <p className="text-xs text-gray-600 leading-relaxed">
                Vous avez déjà perçu vos <span className="font-bold text-[#15803D]">+50 FCFA</span>{' '}
                pour le {today}. Revenez demain pour votre prochain pointage journalier !
              </p>
            </div>
          </div>
        </div>
      )}

      {/* MODALE : CENTRE DE RÉCOMPENSES */}
      {showRewardsCenterModal && (
        <div
          onClick={() => setShowRewardsCenterModal(false)}
          className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-end justify-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="profile-rewards-center-title"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-md rounded-t-[28px] p-5 shadow-2xl relative animate-in slide-in-from-bottom duration-200"
          >
            <div className="w-12 h-1.5 bg-gray-300 rounded-full mx-auto mb-4" />
            <div className="flex items-center justify-between mb-4">
              <h3 id="profile-rewards-center-title" className="text-lg font-bold text-gray-900">
                Centre de récompenses
              </h3>
              <button
                type="button"
                onClick={() => setShowRewardsCenterModal(false)}
                className="w-8 h-8 rounded-full bg-purple-50 hover:bg-purple-100 flex items-center justify-center text-[#5B2E91] transition"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="bg-[#F8F7FC] border border-purple-100/60 rounded-2xl p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-gray-900">Bonus de bienvenue</p>
                  <p className="text-[11px] text-gray-500 mt-0.5">
                    1 000 XOF offerts dès l&apos;inscription
                  </p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-[10px] font-bold shrink-0 ${
                    profile.has_purchased
                      ? 'bg-emerald-50 text-[#15803D]'
                      : 'bg-amber-50 text-amber-700'
                  }`}
                >
                  {profile.has_purchased ? 'Débloqué' : 'Bloqué avant VIP'}
                </span>
              </div>

              <div className="bg-[#F8F7FC] border border-purple-100/60 rounded-2xl p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-gray-900">Pointage journalier</p>
                  <p className="text-[11px] text-gray-500 mt-0.5">
                    +50 FCFA par jour calendaire
                  </p>
                </div>
                {alreadyClaimedToday ? (
                  <span className="px-2.5 py-1 rounded-full bg-purple-100 text-[#5B2E91] text-[10px] font-bold shrink-0">
                    Reçu
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={claimingDaily}
                    onClick={handleDailyRewardClick}
                    className="px-3 py-1.5 rounded-xl bg-[#5B2E91] hover:bg-[#4A227A] text-white text-[11px] font-bold shrink-0 transition disabled:opacity-60"
                  >
                    {claimingDaily ? '...' : 'Pointer +50 FCFA'}
                  </button>
                )}
              </div>

              <div className="bg-[#F8F7FC] border border-purple-100/60 rounded-2xl p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-gray-900">Commissions d&apos;équipe</p>
                  <p className="text-[11px] text-gray-500 mt-0.5">
                    Niveaux 1 / 2 / 3 : 30 % · 2 % · 1 %
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const code =
                      profile.referral_code ||
                      `PIA${profile.phone ? profile.phone.slice(-4) : profile.id.slice(0, 4).toUpperCase()}`;
                    try {
                      await navigator.clipboard.writeText(code);
                      onNotify('success', `Code ${code} copié !`);
                    } catch {
                      onNotify('info', `Code : ${code}`);
                    }
                  }}
                  className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-800 text-[11px] font-bold shrink-0"
                >
                  Copier code
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODALE : RÈGLES DE LA PLATEFORME */}
      {showRulesModal && (
        <div
          onClick={() => setShowRulesModal(false)}
          className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-end justify-center transition-opacity"
          role="dialog"
          aria-modal="true"
          aria-labelledby="profile-rules-title"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-md rounded-t-[28px] p-5 shadow-2xl relative animate-in slide-in-from-bottom duration-200"
          >
            <div className="w-12 h-1.5 bg-gray-300 rounded-full mx-auto mb-4" />
            <div className="flex items-center justify-between mb-4">
              <h3 id="profile-rules-title" className="text-lg font-bold text-gray-900">
                Règles de la plateforme
              </h3>
              <button
                type="button"
                onClick={() => setShowRulesModal(false)}
                className="w-8 h-8 rounded-full bg-purple-50 hover:bg-purple-100 flex items-center justify-center text-[#5B2E91] transition"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-[#F8F7FC] border border-purple-100/60 rounded-2xl p-4 text-xs text-gray-700 leading-relaxed space-y-3.5">
              <p className="flex items-start gap-2">
                <span className="text-gray-900 font-bold shrink-0" aria-hidden="true">
                  •
                </span>
                <span>
                  Bonus de bienvenue : 1 000 XOF attribués une seule fois à l&apos;inscription
                  (retrait strictement bloqué tant qu&apos;aucun plan VIP n&apos;est acheté).
                </span>
              </p>

              <p className="flex items-start gap-2">
                <span className="text-gray-900 font-bold shrink-0" aria-hidden="true">
                  •
                </span>
                <span>
                  Pointage journalier : +50 XOF par jour calendaire ajoutés directement au solde.
                </span>
              </p>

              <p className="flex items-start gap-2">
                <span className="text-gray-900 font-bold shrink-0" aria-hidden="true">
                  •
                </span>
                <span>
                  Montant minimum de recharge : 2 000 XOF (0 % de frais client, 100 % crédité).
                </span>
              </p>

              <p className="flex items-start gap-2">
                <span className="text-gray-900 font-bold shrink-0" aria-hidden="true">
                  •
                </span>
                <span>
                  Retraits : montant minimum de 1 000 FCFA (15 % de frais appliqués lors du
                  retrait), accessibles après activation d&apos;un plan VIP.
                </span>
              </p>

              <p className="flex items-start gap-2">
                <span className="text-gray-900 font-bold shrink-0" aria-hidden="true">
                  •
                </span>
                <span>
                  Commissions de parrainage à 3 niveaux : 30 %, 2 % et 1 % sur les plans Pi activés.
                </span>
              </p>

              <p className="flex items-start gap-2">
                <span className="text-gray-900 font-bold shrink-0" aria-hidden="true">
                  •
                </span>
                <span>
                  Rendements journaliers issus du minage selon le plan Pi activé (Cycle Pi Network).
                </span>
              </p>
            </div>
          </div>
        </div>
      )}

      {/* MODALE : HISTORIQUE (DOSSIERS DE COMPTE / RETRAITS / RECHARGES) */}
      {historyModalFilter !== null && (
        <div
          onClick={() => setHistoryModalFilter(null)}
          className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-end justify-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="profile-history-title"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-md rounded-t-[28px] p-5 max-h-[80vh] flex flex-col shadow-2xl relative animate-in slide-in-from-bottom duration-200"
          >
            <div className="w-12 h-1.5 bg-gray-300 rounded-full mx-auto mb-3 shrink-0" />
            <div className="flex items-center justify-between mb-3 shrink-0">
              <h3 id="profile-history-title" className="text-lg font-bold text-gray-900">
                {historyModalFilter === 'withdrawal'
                  ? 'Historique des retraits'
                  : historyModalFilter === 'deposit'
                  ? 'Historique des recharges'
                  : 'Dossiers de compte'}
              </h3>
              <button
                type="button"
                onClick={() => setHistoryModalFilter(null)}
                className="w-8 h-8 rounded-full bg-purple-50 hover:bg-purple-100 flex items-center justify-center text-[#5B2E91] transition"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1.5 pb-2 shrink-0">
              {(
                [
                  { key: 'all', label: 'Tous' },
                  { key: 'withdrawal', label: 'Retraits' },
                  { key: 'deposit', label: 'Recharges' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setHistoryModalFilter(tab.key)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
                    historyModalFilter === tab.key
                      ? 'bg-[#5B2E91] text-white'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="overflow-y-auto space-y-2.5 flex-1 pr-0.5 mt-2">
              {(() => {
                const filtered = transactions.filter((tx) => {
                  const t = String(tx.type || '').toLowerCase();
                  if (historyModalFilter === 'all') return true;
                  if (historyModalFilter === 'withdrawal') {
                    return t === 'withdrawal' || t === 'retrait' || t === 'admin_debit';
                  }
                  if (historyModalFilter === 'deposit') {
                    return (
                      t === 'deposit' ||
                      t === 'recharge' ||
                      t === 'admin_credit' ||
                      t === 'commission' ||
                      t === 'welcome_bonus' ||
                      t === 'bonus' ||
                      t === 'refund'
                    );
                  }
                  return true;
                });

                if (filtered.length === 0) {
                  return (
                    <div className="bg-[#F9F8FD] rounded-2xl p-8 text-center border border-gray-100">
                      <div className="w-12 h-12 rounded-full bg-purple-50 border border-purple-100 flex items-center justify-center mx-auto mb-3">
                        <History className="w-5 h-5 text-[#5B2E91]" />
                      </div>
                      <p className="text-xs font-medium text-gray-600">
                        Aucune transaction enregistrée pour cette catégorie.
                      </p>
                    </div>
                  );
                }

                return filtered.map((tx) => {
                  const t = String(tx.type || '').toLowerCase();
                  const isPointage =
                    t === 'daily_pointage' || t === 'pointage' || t === 'welcome_bonus' || t === 'bonus';
                  const isRecharge =
                    t === 'deposit' ||
                    t === 'recharge' ||
                    t === 'admin_credit' ||
                    t === 'commission' ||
                    t === 'refund';
                  const isWithdrawal = t === 'withdrawal' || t === 'retrait' || t === 'admin_debit';
                  const isPlan = t === 'investment' || t === 'plan';

                  let defaultTitle = 'Opération';
                  if (t === 'daily_pointage' || t === 'pointage') defaultTitle = 'Pointage journalier';
                  else if (t === 'welcome_bonus' || t === 'bonus') defaultTitle = 'Bonus de bienvenue';
                  else if (t === 'deposit' || t === 'recharge') defaultTitle = 'Recharge Mobile Money';
                  else if (t === 'admin_credit') defaultTitle = 'Crédit compte';
                  else if (t === 'commission') defaultTitle = 'Commission parrainage';
                  else if (t === 'withdrawal' || t === 'retrait') defaultTitle = 'Retrait Mobile Money';
                  else if (t === 'admin_debit') defaultTitle = 'Débit compte';
                  else if (t === 'refund') defaultTitle = 'Remboursement';
                  else if (t === 'investment' || t === 'plan') defaultTitle = 'Activation VIP';

                  const title = tx.title || tx.description || defaultTitle;

                  let iconCircleClass = 'bg-purple-50 border-purple-100';
                  let iconEl = <Package className="w-4 h-4 text-[#5B2E91]" />;
                  let amountText = `+${formatFCFA(tx.amount)}`;
                  let amountClass = 'text-[#15803D]';

                  if (isPointage) {
                    iconCircleClass = 'bg-amber-50 border-amber-100';
                    iconEl = <Award className="w-4 h-4 text-[#F5A623]" />;
                  } else if (isRecharge) {
                    iconCircleClass = 'bg-emerald-50 border-emerald-100';
                    iconEl = <ArrowDownLeft className="w-4 h-4 text-[#15803D]" />;
                  } else if (isWithdrawal) {
                    iconCircleClass = 'bg-red-50 border-red-100';
                    iconEl = <ArrowUpRight className="w-4 h-4 text-red-600" />;
                    amountText = `-${formatXOF(tx.amount)}`;
                    amountClass = 'text-red-600';
                  } else if (isPlan) {
                    amountText = `-${formatFCFA(tx.amount)}`;
                    amountClass = 'text-[#5B2E91]';
                  }

                  const grossAmount = Number(tx.amount || 0);
                  const netAmount =
                    tx.net_amount !== null && tx.net_amount !== undefined
                      ? Number(tx.net_amount)
                      : Math.max(0, grossAmount - Math.round(grossAmount * 0.15));

                  const isWithdrawalTx = t === 'withdrawal' || t === 'retrait';
                  const isWithdrawalCompleted =
                    isWithdrawalTx &&
                    (tx.status === 'completed' ||
                      tx.status === 'approved');

                  let displayTitle = title;
                  let statusLabel = 'Validé';
                  let statusClass = 'bg-emerald-50 text-[#15803D]';
                  let withdrawalSubnote: string | null = null;

                  if (isWithdrawalTx) {
                    const wMeta = resolveWithdrawalDisplayData(tx, profile);
                    if (tx.status === 'pending') {
                      displayTitle =
                        tx.title ||
                        `Retrait ${formatFCFA(grossAmount)}${
                          wMeta.methodePaiement !== 'Non précisé' ? ` - ${wMeta.methodePaiement}` : ''
                        }${wMeta.pays !== 'Non précisé' ? ` - ${wMeta.pays}` : ''} - En cours`;
                      statusLabel = 'En cours';
                      statusClass = 'bg-orange-50 border border-orange-300 text-orange-600';
                      withdrawalSubnote = `Retrait ${formatFCFA(grossAmount)}${
                        wMeta.pays !== 'Non précisé' ? ` · ${wMeta.flag} ${wMeta.pays}` : ''
                      }${wMeta.methodePaiement !== 'Non précisé' ? ` · ${wMeta.methodePaiement}` : ''}${
                        wMeta.rawReceptionPhone ? ` · ${wMeta.receptionPhone}` : ''
                      } · En cours · Net à recevoir : ${formatFCFA(netAmount)}`;
                    } else if (tx.status === 'rejected') {
                      displayTitle = `Retrait ${formatFCFA(grossAmount)} - Refusé - Remboursé`;
                      statusLabel = 'Refusé';
                      statusClass = 'bg-red-50 border border-red-300 text-red-600';
                      withdrawalSubnote = `${formatFCFA(grossAmount)} remboursés sur votre solde retirable`;
                    } else if (isWithdrawalCompleted) {
                      displayTitle = `Retrait ${formatFCFA(grossAmount)} - Reçu`;
                      statusLabel = 'Reçu';
                      statusClass = 'bg-emerald-100 border border-emerald-300 text-[#15803D]';
                      withdrawalSubnote = `Montant net payé : ${formatFCFA(netAmount)} sur votre compte`;
                    }
                  } else if (tx.status === 'pending' || tx.status === 'en_attente') {
                    statusLabel = 'En cours';
                    statusClass = 'bg-orange-50 border border-orange-200 text-orange-600';
                  } else if (tx.status === 'rejected' || tx.status === 'failed') {
                    statusLabel = tx.status === 'failed' ? 'Échoué' : 'Refusé';
                    statusClass = 'bg-red-50 text-red-600';
                  }

                  const wHistoryMeta = isWithdrawalTx
                    ? resolveWithdrawalDisplayData(tx, profile)
                    : null;

                  return (
                    <div
                      key={tx.id}
                      className="bg-[#F9F8FD] rounded-xl p-3.5 border border-gray-100 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className={`w-9 h-9 rounded-full border flex items-center justify-center shrink-0 ${iconCircleClass}`}
                          >
                            {iconEl}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-gray-900 leading-snug break-words">
                              {displayTitle}
                            </p>
                            {tx.description &&
                              tx.description.trim() !== displayTitle.trim() && (
                                <p className="text-[11px] text-gray-600 mt-0.5 leading-snug break-words">
                                  {tx.description}
                                </p>
                              )}
                            <p className="text-[11px] text-gray-500 mt-0.5 tabular-nums">
                              {formatDateTimeDDMMYYYY(tx.created_at)}
                              {wHistoryMeta && wHistoryMeta.pays !== 'Non précisé'
                                ? ` · ${wHistoryMeta.flag} ${wHistoryMeta.pays}`
                                : ''}
                              {wHistoryMeta && wHistoryMeta.methodePaiement !== 'Non précisé'
                                ? ` · ${wHistoryMeta.methodePaiement}`
                                : !isWithdrawalTx && tx.payment_method
                                ? ` · ${tx.payment_method}`
                                : ''}
                              {wHistoryMeta && wHistoryMeta.rawReceptionPhone
                                ? ` · ${wHistoryMeta.receptionPhone}`
                                : ''}
                            </p>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <p className={`text-xs font-bold tabular-nums ${amountClass}`}>
                            {amountText}
                          </p>
                          <span
                            className={`inline-block mt-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${statusClass}`}
                          >
                            {statusLabel}
                          </span>
                        </div>
                      </div>

                      {withdrawalSubnote && (
                        <p
                          className={`text-[11px] font-semibold px-2.5 py-1.5 rounded-lg ${
                            isWithdrawalCompleted
                              ? 'bg-emerald-50 text-[#15803D]'
                              : tx.status === 'rejected'
                              ? 'bg-red-50 text-red-600'
                              : 'bg-orange-50 text-orange-700'
                          }`}
                        >
                          {withdrawalSubnote}
                        </p>
                      )}
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      )}

      {/* MODALE : GESTION DES COMPTES DE RETRAIT */}
      {showWithdrawAccountModal && (
        <div
          onClick={() => setShowWithdrawAccountModal(false)}
          className="fixed inset-0 bg-black/50 backdrop-blur-xs z-50 flex items-end justify-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="profile-account-title"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-md rounded-t-[28px] p-5 shadow-2xl relative animate-in slide-in-from-bottom duration-200"
          >
            <div className="w-12 h-1.5 bg-gray-300 rounded-full mx-auto mb-4" />
            <div className="flex items-center justify-between mb-4">
              <h3 id="profile-account-title" className="text-lg font-bold text-gray-900">
                Gestion des comptes de retrait
              </h3>
              <button
                type="button"
                onClick={() => setShowWithdrawAccountModal(false)}
                className="w-8 h-8 rounded-full bg-purple-50 hover:bg-purple-100 flex items-center justify-center text-[#5B2E91] transition"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveWithdrawAccount} className="space-y-3.5">
              <div>
                <label
                  htmlFor="saved-withdraw-country"
                  className="block text-xs font-semibold text-gray-700 mb-1"
                >
                  Pays Mobile Money
                </label>
                <div className="relative">
                  <Globe className="w-4 h-4 text-[#5B2E91] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <select
                    id="saved-withdraw-country"
                    value={savedCountryCode}
                    onChange={(e) => {
                      const nextCode = e.target.value;
                      setSavedCountryCode(nextCode);
                      const nextOps = WITHDRAWAL_OPERATORS_BY_COUNTRY[nextCode] ?? [];
                      setSavedNetwork(nextOps[0] || '');
                    }}
                    className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-[#F8F7FC] border border-gray-200 text-xs font-medium text-gray-900 focus:outline-none focus:border-[#5B2E91]"
                  >
                    {COUNTRIES.map((country) => (
                      <option key={country.code} value={country.code}>
                        {country.flag} {country.name} ({country.dialCode})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="saved-withdraw-network"
                  className="block text-xs font-semibold text-gray-700 mb-1"
                >
                  Opérateur Mobile Money préféré
                </label>
                <div className="relative">
                  <Smartphone className="w-4 h-4 text-[#5B2E91] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <select
                    id="saved-withdraw-network"
                    value={savedNetwork}
                    onChange={(e) => setSavedNetwork(e.target.value)}
                    className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-[#F8F7FC] border border-gray-200 text-xs font-medium text-gray-900 focus:outline-none focus:border-[#5B2E91]"
                  >
                    {(WITHDRAWAL_OPERATORS_BY_COUNTRY[savedCountryCode] ?? []).map((net) => (
                      <option key={net} value={net}>
                        {net}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="saved-withdraw-phone"
                  className="block text-xs font-semibold text-gray-700 mb-1"
                >
                  Numéro de téléphone de réception
                </label>
                <div className="flex items-stretch rounded-xl bg-[#F8F7FC] border border-gray-200 focus-within:border-[#5B2E91] overflow-hidden">
                  <div className="px-3 flex items-center gap-1 bg-purple-50 border-r border-gray-200 text-xs font-mono-num font-bold text-[#5B2E91] shrink-0">
                    <span>{selectedAccountCountry.flag}</span>
                    <span>{selectedAccountCountry.dialCode}</span>
                  </div>
                  <input
                    id="saved-withdraw-phone"
                    type="tel"
                    inputMode="numeric"
                    required
                    value={savedPhone}
                    onChange={(e) => setSavedPhone(e.target.value)}
                    placeholder="Ex: 70 00 00 00"
                    className="w-full min-h-[46px] px-3 bg-transparent text-gray-900 placeholder-gray-400 text-xs font-mono-num focus:outline-none"
                  />
                  <div className="pr-3 flex items-center text-gray-400">
                    <Phone className="w-4 h-4" />
                  </div>
                </div>
              </div>

              <button
                type="submit"
                className="w-full py-3.5 rounded-xl bg-[#5B2E91] hover:bg-[#4A227A] text-white font-bold text-sm shadow-sm transition"
              >
                Enregistrer ce compte
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
