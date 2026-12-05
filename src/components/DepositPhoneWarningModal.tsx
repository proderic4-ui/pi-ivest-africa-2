import React from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { DEPOSIT_PHONE_WARNING_TEXT } from './TopWarningBanner';

interface DepositPhoneWarningModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const DepositPhoneWarningModal: React.FC<DepositPhoneWarningModalProps> = ({
  isOpen,
  onClose,
}) => {
  if (!isOpen) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="deposit-phone-warning-title"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm bg-white rounded-3xl p-6 shadow-2xl border-2 border-yellow-400 relative space-y-4 text-center"
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute top-3.5 right-3.5 w-9 h-9 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-600 flex items-center justify-center transition"
          aria-label="Fermer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="w-14 h-14 rounded-2xl bg-yellow-100 border border-yellow-300 text-yellow-600 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-8 h-8" />
        </div>

        <h3
          id="deposit-phone-warning-title"
          className="text-lg font-extrabold text-gray-900"
        >
          Consigne importante de dépôt
        </h3>

        <div className="rounded-2xl bg-yellow-50 border border-yellow-300 p-4 text-xs sm:text-sm font-bold text-yellow-950 leading-relaxed text-left">
          {DEPOSIT_PHONE_WARNING_TEXT}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[46px] rounded-2xl bg-[#5B2E91] hover:bg-[#4A227A] text-white font-bold text-sm shadow-md transition active:scale-[0.98]"
        >
          J&apos;ai compris
        </button>
      </div>
    </div>
  );
};
