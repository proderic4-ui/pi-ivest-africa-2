import React from 'react';

export const DEPOSIT_PHONE_WARNING_TEXT =
  '⚠️ IMPORTANT : Utilisez pour votre dépôt le MÊME numéro que vous avez utilisé pour créer votre compte. Si vous utilisez un autre numéro, votre recharge sera retardée.';

export const TopWarningBanner: React.FC = () => {
  return (
    <div
      role="status"
      aria-live="polite"
      className="sticky top-0 z-40 w-full h-9 bg-red-600 text-white border-b border-red-700 shadow-md flex items-center overflow-hidden select-none shrink-0"
    >
      <div className="animate-marquee whitespace-nowrap flex items-center text-xs font-bold tracking-wide">
        <span className="px-6">{DEPOSIT_PHONE_WARNING_TEXT}</span>
        <span className="px-6" aria-hidden="true">
          {DEPOSIT_PHONE_WARNING_TEXT}
        </span>
      </div>
    </div>
  );
};
