import React from 'react';

interface PiLogoProps {
  size?: number;
  className?: string;
}

export const PiLogo: React.FC<PiLogoProps> = ({ size = 40, className = '' }) => {
  return (
    <div
      className={`inline-flex items-center justify-center rounded-2xl bg-gradient-to-br from-[#F5A623] to-[#e08b00] shadow-md shadow-[#F5A623]/25 shrink-0 ${className}`}
      style={{ width: size, height: size }}
      aria-label="Logo Pi Invest Africa"
    >
      <svg
        width={Math.round(size * 0.62)}
        height={Math.round(size * 0.62)}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <circle cx="24" cy="14" r="4.5" fill="#1a0933" />
        <circle cx="42" cy="14" r="4.5" fill="#1a0933" />
        <path
          d="M12 24C12 21.7909 13.7909 20 16 20H50C52.2091 20 54 21.7909 54 24C54 26.2091 52.2091 28 50 28H45V48C45 50.2091 43.2091 52 41 52C38.7909 52 37 50.2091 37 48V28H27V48C27 50.2091 25.2091 52 23 52C20.7909 52 19 50.2091 19 48V28H16C13.7909 28 12 26.2091 12 24Z"
          fill="#1a0933"
        />
      </svg>
    </div>
  );
};
