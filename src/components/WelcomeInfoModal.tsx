import React from 'react';
import { Coins, Gift, TrendingUp, Users, Wallet, X, Zap } from 'lucide-react';

interface WelcomeInfoModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const WelcomeInfoModal: React.FC<WelcomeInfoModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-info-modal-title"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-[2.5rem] p-6 pt-12 relative max-w-sm w-full shadow-2xl text-center border border-purple-100 mt-10 sm:mt-8 animate-in fade-in zoom-in-95 duration-200"
      >
        {/* Cloche flottante dorée 3D en haut */}
        <div
          className="absolute -top-12 left-1/2 -translate-x-1/2 w-24 h-24 rounded-full bg-white border-4 border-purple-200 shadow-xl flex items-center justify-center"
          aria-hidden="true"
        >
          <svg
            viewBox="0 0 64 64"
            className="w-14 h-14 drop-shadow-[0_4px_6px_rgba(202,138,4,0.35)]"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <defs>
              <linearGradient id="bellBodyGold" x1="16" y1="8" x2="50" y2="52" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#FEF08A" />
                <stop offset="35%" stopColor="#FACC15" />
                <stop offset="75%" stopColor="#EAB308" />
                <stop offset="100%" stopColor="#B45309" />
              </linearGradient>
              <linearGradient id="bellRimGold" x1="12" y1="44" x2="52" y2="50" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#FDE047" />
                <stop offset="50%" stopColor="#EAB308" />
                <stop offset="100%" stopColor="#A16207" />
              </linearGradient>
              <radialGradient id="bellClapperGold" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(30 52) rotate(45) scale(8)">
                <stop offset="0%" stopColor="#FEF08A" />
                <stop offset="65%" stopColor="#CA8A04" />
                <stop offset="100%" stopColor="#854D0E" />
              </radialGradient>
            </defs>
            {/* Anneau du haut */}
            <circle cx="32" cy="10" r="4" fill="url(#bellBodyGold)" stroke="#A16207" strokeWidth="1.5" />
            {/* Battant */}
            <circle cx="32" cy="52" r="6" fill="url(#bellClapperGold)" />
            {/* Corps 3D de la cloche */}
            <path
              d="M32 13C22.6 13 16 20.2 16 29.8V39.5L11.8 45.2C11.1 46.2 11.8 47.6 13 47.6H51C52.2 47.6 52.9 46.2 52.2 45.2L48 39.5V29.8C48 20.2 41.4 13 32 13Z"
              fill="url(#bellBodyGold)"
            />
            {/* Reflet 3D gauche */}
            <path
              d="M23 23.5C21.2 26.2 20.5 30 20.5 35.5"
              stroke="#FEF9C3"
              strokeWidth="3"
              strokeLinecap="round"
              opacity="0.85"
            />
            {/* Rebord inférieur doré */}
            <rect x="11" y="44.5" width="42" height="4.5" rx="2.25" fill="url(#bellRimGold)" />
          </svg>
        </div>

        {/* Bouton fermer discret en haut à droite */}
        <button
          type="button"
          onClick={onClose}
          className="absolute top-3.5 right-3.5 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-purple-400 hover:text-purple-700 hover:bg-purple-50 transition-colors cursor-pointer"
          aria-label="Fermer les informations"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Titre & soulignement doré */}
        <h2
          id="welcome-info-modal-title"
          className="text-xl font-extrabold tracking-wide text-purple-900"
        >
          INFORMATIONS
        </h2>
        <div className="w-12 h-1 bg-yellow-400 rounded-full mx-auto mt-1 mb-5" />

        {/* Liste des informations clés */}
        <ul className="space-y-3 text-left text-xs sm:text-[13px] text-purple-950/90">
          <li className="flex items-center gap-3">
            <span className="w-8 h-8 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
              <Gift className="w-4 h-4" />
            </span>
            <span className="leading-snug">
              Bonus d&apos;inscription :{' '}
              <strong className="font-extrabold text-yellow-600 tabular-nums">1 000 FCFA</strong>
            </span>
          </li>

          <li className="flex items-center gap-3">
            <span className="w-8 h-8 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
              <Coins className="w-4 h-4" />
            </span>
            <span className="leading-snug">
              Retrait minimum :{' '}
              <strong className="font-extrabold text-yellow-600 tabular-nums">1 000 FCFA</strong>
            </span>
          </li>

          <li className="flex items-center gap-3">
            <span className="w-8 h-8 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
              <Zap className="w-4 h-4" />
            </span>
            <span className="leading-snug">
              Retraits instantanés :{' '}
              <strong className="font-semibold text-purple-900">
                Mobile Money (TG, BJ, NE, BF, CM)
              </strong>
            </span>
          </li>

          <li className="flex items-center gap-3">
            <span className="w-8 h-8 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </span>
            <span className="leading-snug">
              Commissions parrainage (3 niveaux) :{' '}
              <strong className="font-extrabold text-yellow-600 tabular-nums">30% - 2% - 1%</strong>
            </span>
          </li>

          <li className="flex items-center gap-3">
            <span className="w-8 h-8 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
              <TrendingUp className="w-4 h-4" />
            </span>
            <span className="leading-snug">
              Revenus passifs :{' '}
              <strong className="font-semibold text-purple-900">Gains quotidiens garantis</strong>
            </span>
          </li>
        </ul>

        {/* Encadré promotionnel en pointillés */}
        <div className="border-2 border-dashed border-purple-300 bg-purple-50 rounded-2xl p-3 my-4 flex items-center space-x-3 text-left">
          <div className="w-10 h-10 rounded-xl bg-white border border-purple-200 flex items-center justify-center shrink-0 shadow-2xs">
            <Wallet className="w-5 h-5 text-yellow-500 stroke-[2.2]" />
          </div>
          <p className="text-xs font-bold text-purple-900 leading-snug">
            Activez un plan VIP et retirez vos gains immédiatement !
          </p>
        </div>

        {/* Boutons d'action */}
        <div className="pt-1">
          <a
            href="https://t.me/+fRDoc2KRBSA3MGY8"
            target="_blank"
            rel="noopener noreferrer"
            className="bg-[#0088cc] hover:bg-[#0077b5] text-white py-3.5 rounded-2xl font-bold flex items-center justify-center space-x-2 w-full shadow-md transition active:scale-[0.99]"
          >
            <svg
              viewBox="0 0 24 24"
              className="w-5 h-5 fill-current shrink-0"
              aria-hidden="true"
            >
              <path d="M21.944 4.115a1.5 1.5 0 0 0-1.563-.217L2.693 11.12a1.35 1.35 0 0 0 .08 2.531l4.46 1.44 1.72 5.401a1.1 1.1 0 0 0 1.84.42l2.497-2.61 4.622 3.412a1.45 1.45 0 0 0 2.275-.849l3.01-16.173a1.5 1.5 0 0 0-.253-1.177ZM9.51 15.206l-.316 3.553-1.186-3.723 9.78-6.447-8.278 6.617Z" />
            </svg>
            <span>Groupe Telegram</span>
          </a>

          <button
            type="button"
            onClick={onClose}
            className="bg-purple-700 hover:bg-purple-800 text-white py-3.5 rounded-2xl font-bold w-full shadow-md mt-2 transition active:scale-[0.99] cursor-pointer"
          >
            D&apos;accord
          </button>
        </div>
      </div>
    </div>
  );
};
