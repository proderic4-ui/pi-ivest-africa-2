import React, { useEffect, useState } from 'react';
import {
  BadgeCheck,
  Eye,
  EyeOff,
  Gift,
  Globe,
  Lock,
  LogIn,
  Phone,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import {
  COUNTRIES,
  buildFullPhoneNumber,
  buildTechnicalEmail,
} from '../constants/config';
import {
  clearPendingReferralCode,
  normalizeInviteCode,
  registerLocalReferral,
} from '../lib/referrals';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  findSponsorHierarchy,
  recordReferralLinkResilient,
  saveUserReferralFieldsResilient,
} from '../lib/supabaseHelpers';
import { Country } from '../types';
import { PiLogo } from './PiLogo';

interface AuthScreenProps {
  initialMode?: 'login' | 'signup';
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
  onAuthComplete: () => Promise<void>;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  initialMode = 'signup',
  onSuccess,
  onError,
  onAuthComplete,
}) => {
  const [mode, setMode] = useState<'login' | 'signup'>(initialMode);
  const [selectedCountry, setSelectedCountry] = useState<Country>(COUNTRIES[3]); // Togo par défaut
  const [phoneInput, setPhoneInput] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [invitationCode, setInvitationCode] = useState('');
  const [lockedRefCode, setLockedRefCode] = useState('');
  const [hasAppliedRef, setHasAppliedRef] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const syncRefFromUrl = () => {
      const params = new URLSearchParams(window.location.search);
      const refCode = params.get('ref') || params.get('code');

      if (refCode && refCode.trim()) {
        const cleanRef = normalizeInviteCode(refCode);
        try {
          window.localStorage.setItem('pending_ref', cleanRef);
        } catch {
          // ignore storage errors
        }
        setMode('signup');
        setInvitationCode(cleanRef);
        setLockedRefCode(cleanRef);
        setHasAppliedRef(true);
        return;
      }

      try {
        const storedRef = normalizeInviteCode(window.localStorage.getItem('pending_ref'));
        if (storedRef) {
          setMode('signup');
          setInvitationCode(storedRef);
          setLockedRefCode(storedRef);
          setHasAppliedRef(true);
        }
      } catch {
        // ignore storage errors
      }
    };

    syncRefFromUrl();
    window.addEventListener('popstate', syncRefFromUrl);
    return () => window.removeEventListener('popstate', syncRefFromUrl);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!isSupabaseConfigured) {
      onError(
        'Configuration Supabase manquante. Veuillez définir VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY dans vos variables d’environnement.'
      );
      return;
    }

    const cleanedDigits = phoneInput.replace(/\D/g, '');
    if (cleanedDigits.length < 7) {
      onError('Veuillez saisir un numéro de téléphone valide.');
      return;
    }

    if (password.length < 6) {
      onError('Le mot de passe doit contenir au moins 6 caractères.');
      return;
    }

    if (mode === 'signup' && password !== confirmPassword) {
      onError('Les mots de passe ne correspondent pas.');
      return;
    }

    const fullPhoneNumber = buildFullPhoneNumber(selectedCountry, cleanedDigits);
    const technicalEmail = buildTechnicalEmail(fullPhoneNumber);

    setLoading(true);
    try {
      if (mode === 'signup') {
        const normalizedInviteCode = normalizeInviteCode(lockedRefCode || invitationCode);
        const ownFallbackCode =
          fullPhoneNumber.length >= 4 ? `PIA${fullPhoneNumber.slice(-4)}` : null;

        // Résolution immédiate du parrain et des niveaux L2 et L3
        let sponsorId: string | null = null;
        let sponsorL2Id: string | null = null;
        let sponsorL3Id: string | null = null;
        let resolvedSponsorCode: string | null = normalizedInviteCode || null;

        if (normalizedInviteCode) {
          try {
            const hierarchy = await findSponsorHierarchy(supabase, normalizedInviteCode);
            if (hierarchy.sponsorId) {
              sponsorId = hierarchy.sponsorId;
              sponsorL2Id = hierarchy.sponsorL2Id;
              sponsorL3Id = hierarchy.sponsorL3Id;
              resolvedSponsorCode = hierarchy.sponsorCode || normalizedInviteCode;
            }
          } catch {
            // Continuer avec le code saisi si échec réseau
          }
        }

        const { data, error } = await supabase.auth.signUp({
          email: technicalEmail,
          password,
          options: {
            data: {
              phone: fullPhoneNumber,
              country: selectedCountry.name,
              invitation_code: resolvedSponsorCode || null,
              referred_by: resolvedSponsorCode || null,
              sponsor_code: resolvedSponsorCode || null,
              sponsor_id: sponsorId || null,
              sponsor_l2_id: sponsorL2Id || null,
              sponsor_l3_id: sponsorL3Id || null,
              password,
            },
          },
        });

        if (error) {
          if (
            error.message.toLowerCase().includes('already registered') ||
            error.message.toLowerCase().includes('user already')
          ) {
            onError('Ce numéro de téléphone possède déjà un compte. Veuillez vous connecter.');
          } else {
            onError(error.message || "Erreur lors de l'inscription.");
          }
          return;
        }

        registerLocalReferral({
          id: data.user?.id || `local_${fullPhoneNumber}`,
          phone: fullPhoneNumber,
          country: selectedCountry.name,
          inviteCode: ownFallbackCode,
          referredByCode: resolvedSponsorCode || null,
          sponsorId: sponsorId || null,
          sponsorL2Id: sponsorL2Id || null,
          sponsorL3Id: sponsorL3Id || null,
          createdAt: data.user?.created_at || new Date().toISOString(),
        });
        clearPendingReferralCode();

        try {
          window.localStorage.setItem(
            'pi_pending_signup_deposit_popup',
            data.user?.id || 'pending'
          );
        } catch {
          // ignore storage errors
        }

        if (!data.session) {
          onSuccess(
            'Compte créé ! Si la confirmation email est activée dans Supabase, désactivez "Confirm email" dans Authentication > Providers > Email pour une connexion immédiate.'
          );
          setMode('login');
          return;
        }

        if (data.user?.id) {
          await saveUserReferralFieldsResilient(supabase, data.user.id, {
            invitationCode: resolvedSponsorCode || null,
            ownReferralCode: ownFallbackCode,
            sponsorId: sponsorId || null,
            sponsorL2Id: sponsorL2Id || null,
            sponsorL3Id: sponsorL3Id || null,
            password,
          });
          if (sponsorId) {
            await recordReferralLinkResilient(supabase, {
              parrainId: sponsorId,
              filleulId: data.user.id,
              codeUtilise: resolvedSponsorCode || null,
              date: data.user.created_at || new Date().toISOString(),
            });
          }
        }

        onSuccess('Inscription réussie ! Bonus de bienvenue de 1 000 XOF crédité.');
        await onAuthComplete();
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: technicalEmail,
          password,
        });

        if (error) {
          if (error.message.toLowerCase().includes('invalid login')) {
            onError('Numéro de téléphone ou mot de passe incorrect.');
          } else {
            onError(error.message || 'Impossible de se connecter.');
          }
          return;
        }

        onSuccess('Connexion réussie. Bienvenue sur Pi Invest Africa !');
        await onAuthComplete();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Une erreur inattendue est survenue.';
      onError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#120624] flex justify-center">
      <div className="w-full max-w-md min-h-screen bg-gradient-to-b from-[#1a0933] via-[#240d46] to-[#1a0933] md:border-x md:border-white/10 px-5 py-8 flex flex-col justify-between">
        <div>
          {/* En-tête de marque */}
          <div className="flex flex-col items-center text-center mb-6">
            <PiLogo size={64} className="mb-3" />
            <h1 className="text-2xl font-extrabold tracking-tight text-white">
              Pi Invest <span className="text-[#F5A623]">Africa</span>
            </h1>
            <p className="text-sm text-purple-200/80 mt-1 max-w-xs">
              Investissement VIP &amp; revenus quotidiens en FCFA (XOF) en Afrique de l’Ouest
            </p>
          </div>

          {!isSupabaseConfigured && (
            <div className="mb-5 rounded-2xl border border-[#F5A623]/40 bg-[#3e1b70]/70 p-4 text-xs text-amber-100 leading-relaxed">
              <p className="font-semibold text-[#F5A623] mb-1">
                Connexion à Supabase requise
              </p>
              <p>
                Configurez <span className="font-mono">VITE_SUPABASE_URL</span> et{' '}
                <span className="font-mono">VITE_SUPABASE_ANON_KEY</span> puis exécutez{' '}
                <span className="font-mono">schema.sql</span> dans votre projet Supabase.
              </p>
            </div>
          )}

          {/* Sélecteur Connexion / Inscription */}
          <div className="grid grid-cols-2 gap-1.5 p-1.5 rounded-2xl bg-[#2d1254] border border-white/10 mb-6">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`min-h-[44px] rounded-xl text-sm font-semibold flex items-center justify-center gap-2 transition-all whitespace-nowrap ${
                mode === 'login'
                  ? 'bg-[#F5A623] text-[#1a0933] shadow-md'
                  : 'text-purple-200 hover:text-white'
              }`}
            >
              <LogIn className="w-4 h-4" />
              Connexion
            </button>
            <button
              type="button"
              onClick={() => setMode('signup')}
              className={`min-h-[44px] rounded-xl text-sm font-semibold flex items-center justify-center gap-2 transition-all whitespace-nowrap ${
                mode === 'signup'
                  ? 'bg-[#F5A623] text-[#1a0933] shadow-md'
                  : 'text-purple-200 hover:text-white'
              }`}
            >
              <UserPlus className="w-4 h-4" />
              Inscription
            </button>
          </div>

          {/* Bannière bonus inscription */}
          {mode === 'signup' && (
            <div className="mb-5 flex items-center gap-3 rounded-2xl bg-[#3e1b70]/80 border border-[#F5A623]/35 px-4 py-3">
              <div className="w-10 h-10 rounded-xl bg-[#F5A623]/20 flex items-center justify-center shrink-0">
                <Gift className="w-5 h-5 text-[#F5A623]" />
              </div>
              <div className="text-xs leading-snug">
                <p className="font-bold text-[#ffb703]">Bonus de bienvenue : 1 000 XOF</p>
                <p className="text-purple-200/85 mt-0.5">
                  Crédité automatiquement dès la création de votre compte.
                </p>
              </div>
            </div>
          )}

          {/* Formulaire */}
          <form
            onSubmit={handleSubmit}
            className="rounded-3xl bg-[#3e1b70]/55 border border-white/10 p-5 space-y-4 shadow-xl"
          >
            {/* Pays (6 pays XOF) */}
            <div>
              <label
                htmlFor="auth-country"
                className="block text-xs font-semibold text-purple-200 mb-1.5"
              >
                Pays (Zone XOF)
              </label>
              <div className="relative">
                <Globe className="w-4 h-4 text-[#F5A623] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  id="auth-country"
                  value={selectedCountry.code}
                  onChange={(e) => {
                    const found = COUNTRIES.find((c) => c.code === e.target.value);
                    if (found) setSelectedCountry(found);
                  }}
                  className="w-full min-h-[48px] pl-10 pr-4 rounded-xl bg-[#2d1254] border border-white/15 text-white text-sm font-medium focus:outline-none focus:border-[#F5A623] transition-colors"
                >
                  {COUNTRIES.map((country) => (
                    <option key={country.code} value={country.code} className="bg-[#1a0933] text-white">
                      {country.flag} {country.name} ({country.dialCode})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Téléphone */}
            <div>
              <label
                htmlFor="auth-phone"
                className="block text-xs font-semibold text-purple-200 mb-1.5"
              >
                Numéro de téléphone
              </label>
              <div className="flex items-stretch rounded-xl bg-[#2d1254] border border-white/15 focus-within:border-[#F5A623] transition-colors overflow-hidden">
                <div className="px-3.5 flex items-center gap-1.5 bg-[#5B2E91]/50 border-r border-white/10 text-sm font-mono-num font-bold text-[#F5A623] shrink-0">
                  <span>{selectedCountry.flag}</span>
                  <span>{selectedCountry.dialCode}</span>
                </div>
                <div className="relative flex-1">
                  <input
                    id="auth-phone"
                    type="tel"
                    inputMode="numeric"
                    required
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    placeholder="Ex: 70 00 00 00"
                    className="w-full min-h-[48px] px-3.5 bg-transparent text-white placeholder-purple-300/40 text-sm font-mono-num focus:outline-none"
                  />
                </div>
                <div className="pr-3 flex items-center text-purple-300/60">
                  <Phone className="w-4 h-4" />
                </div>
              </div>
            </div>

            {/* Mot de passe */}
            <div>
              <label
                htmlFor="auth-password"
                className="block text-xs font-semibold text-purple-200 mb-1.5"
              >
                Mot de passe
              </label>
              <div className="relative flex items-center">
                <Lock className="w-4 h-4 text-[#F5A623] absolute left-3.5 pointer-events-none" />
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 caractères"
                  className="w-full min-h-[48px] pl-10 pr-12 rounded-xl bg-[#2d1254] border border-white/15 text-white placeholder-purple-300/40 text-sm focus:outline-none focus:border-[#F5A623] transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-1 min-h-[44px] min-w-[44px] flex items-center justify-center text-purple-200/70 hover:text-white"
                  aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Confirmation & Code invitation en inscription */}
            {mode === 'signup' && (
              <>
                <div>
                  <label
                    htmlFor="auth-confirm-password"
                    className="block text-xs font-semibold text-purple-200 mb-1.5"
                  >
                    Confirmer le mot de passe
                  </label>
                  <div className="relative flex items-center">
                    <Lock className="w-4 h-4 text-[#F5A623] absolute left-3.5 pointer-events-none" />
                    <input
                      id="auth-confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Répétez le mot de passe"
                      className="w-full min-h-[48px] pl-10 pr-4 rounded-xl bg-[#2d1254] border border-white/15 text-white placeholder-purple-300/40 text-sm focus:outline-none focus:border-[#F5A623] transition-colors"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                    <label
                      htmlFor="auth-invite"
                      className="block text-xs font-semibold text-purple-200"
                    >
                      Code d&apos;invitation (optionnel)
                    </label>
                    {lockedRefCode && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#F5A623]/20 border border-[#F5A623]/55 text-[#FACC15] text-[11px] font-bold">
                        <BadgeCheck className="w-3.5 h-3.5" />
                        Parrainé par {lockedRefCode}
                      </span>
                    )}
                  </div>
                  <div className="relative flex items-center">
                    <input
                      id="auth-invite"
                      type="text"
                      readOnly={Boolean(lockedRefCode)}
                      value={lockedRefCode || invitationCode}
                      onChange={(e) => {
                        if (!lockedRefCode) {
                          setInvitationCode(e.target.value.toUpperCase());
                        }
                      }}
                      placeholder="Ex: PIA1591"
                      className={`w-full min-h-[48px] px-4 rounded-xl text-sm font-mono-num focus:outline-none transition-colors ${
                        lockedRefCode
                          ? 'bg-[#240d46] border border-[#F5A623]/60 text-[#FACC15] font-bold pr-11 cursor-not-allowed'
                          : 'bg-[#2d1254] border border-white/15 text-white placeholder-purple-300/40 focus:border-[#F5A623]'
                      }`}
                    />
                    {lockedRefCode && (
                      <span
                        className="absolute right-3.5 text-[#FACC15]/80 pointer-events-none"
                        title="Code de parrainage verrouillé depuis le lien d'invitation"
                      >
                        <Lock className="w-4 h-4" />
                      </span>
                    )}
                  </div>
                  {hasAppliedRef && (
                    <p className="mt-1.5 text-xs font-semibold text-[#FACC15]">
                      ✓ Code parrain appliqué automatiquement
                    </p>
                  )}
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[50px] rounded-xl bg-gradient-to-r from-[#F5A623] to-[#ffb703] text-[#1a0933] font-bold text-base shadow-lg shadow-[#F5A623]/25 hover:brightness-105 active:scale-[0.98] transition-all disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {loading
                ? 'Traitement en cours...'
                : mode === 'signup'
                ? 'Créer mon compte (+1 000 XOF)'
                : 'Se connecter'}
            </button>
          </form>
        </div>

        {/* Pied de page sobre */}
        <div className="pt-6 text-center text-xs text-purple-200/60 flex items-center justify-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-[#F5A623]" />
          <span>1 numéro de téléphone = 1 compte unique · Zone UEMOA (XOF)</span>
        </div>
      </div>
    </div>
  );
};
