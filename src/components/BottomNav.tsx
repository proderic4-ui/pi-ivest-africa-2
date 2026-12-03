import React from 'react';
import { Home, Package, User, Users } from 'lucide-react';
import { TabKey } from '../types';

interface BottomNavProps {
  activeTab: TabKey;
  onSelectTab: (tab: TabKey) => void;
}

const NAV_ITEMS: {
  key: TabKey;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { key: 'home', label: 'Maison', icon: Home },
  { key: 'product', label: 'Produit', icon: Package },
  { key: 'team', label: 'Équipe', icon: Users },
  { key: 'mine', label: 'Le mien', icon: User },
];

export const BottomNav: React.FC<BottomNavProps> = ({ activeTab, onSelectTab }) => {
  return (
    <nav
      className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-md z-40 bg-white border-t border-gray-200 shadow-[0_-4px_20px_rgba(0,0,0,0.04)]"
      aria-label="Navigation principale"
    >
      <div className="grid grid-cols-4 h-16 items-stretch">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.key;

          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onSelectTab(item.key)}
              className={`relative min-h-[48px] flex flex-col items-center justify-center gap-1 transition-colors ${
                isActive ? 'text-[#5B2E91]' : 'text-gray-500 hover:text-gray-700'
              }`}
              aria-current={isActive ? 'page' : undefined}
            >
              {isActive && (
                <span
                  className="absolute top-0 left-1/2 -translate-x-1/2 bg-[#F5A623] h-0.5 w-8 rounded-full"
                  aria-hidden="true"
                />
              )}
              <Icon className={`w-5 h-5 ${isActive ? 'stroke-[2.3]' : 'stroke-[1.8]'}`} />
              <span
                className={`text-[11px] tracking-tight whitespace-nowrap ${
                  isActive ? 'font-bold text-[#5B2E91]' : 'font-medium text-gray-500'
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
