import React from 'react';

export interface EnterpriseIconProps {
  className?: string;
}

/**
 * Official ContaCRM Enterprise Brand Emblem (Camadas Ledger — 100% Vector SVG).
 * Sharp at any size from 16px favicon to 512px PWA splash.
 */
export const ContaCrmLogo: React.FC<EnterpriseIconProps> = ({ className = 'w-9 h-9' }) => (
  <svg
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={className}
  >
    <defs>
      <linearGradient id="contacrm-bg-ledger" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#141E36" />
        <stop offset="100%" stopColor="#080C16" />
      </linearGradient>
      <linearGradient id="contacrm-gold-ledger" x1="14" y1="16" x2="48" y2="48" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FBBF24" />
        <stop offset="100%" stopColor="#D97706" />
      </linearGradient>
    </defs>
    <rect width="64" height="64" rx="16" fill="url(#contacrm-bg-ledger)" />
    <rect
      x="1"
      y="1"
      width="62"
      height="62"
      rx="15"
      stroke="#FFFFFF"
      strokeOpacity="0.1"
      strokeWidth="1.5"
    />
    <path d="M32 14L49 23.5L32 33L15 23.5L32 14Z" fill="url(#contacrm-gold-ledger)" />
    <path
      d="M15 32.5L32 42L49 32.5"
      stroke="#94A3B8"
      strokeWidth="3.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M15 41.5L32 51L49 41.5"
      stroke="#10B981"
      strokeWidth="3.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const VaultDuotoneIcon: React.FC<EnterpriseIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
    <rect
      x="3"
      y="4"
      width="18"
      height="16"
      rx="3.5"
      fill="currentColor"
      fillOpacity="0.14"
      stroke="currentColor"
      strokeWidth="1.75"
    />
    <circle
      cx="12"
      cy="12"
      r="3.25"
      fill="#10B981"
      fillOpacity="0.22"
      stroke="#10B981"
      strokeWidth="1.75"
    />
    <path
      d="M12 8.75V7M12 17v-1.75M15.25 12H17M7 12h1.75"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
    />
  </svg>
);

export const QuickRequestDuotoneIcon: React.FC<EnterpriseIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
    <path
      d="M4 6.5A3.5 3.5 0 0 1 7.5 3h9A3.5 3.5 0 0 1 20 6.5v6A3.5 3.5 0 0 1 16.5 16H11l-4.5 4v-4H7.5A3.5 3.5 0 0 1 4 12.5v-6Z"
      fill="currentColor"
      fillOpacity="0.14"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinejoin="round"
    />
    <path
      d="M8.5 8.5h7M8.5 11.75h4.5"
      stroke="#D97706"
      strokeWidth="1.75"
      strokeLinecap="round"
    />
  </svg>
);

export const SlaRadarDuotoneIcon: React.FC<EnterpriseIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
    <circle
      cx="12"
      cy="12"
      r="8.5"
      fill="currentColor"
      fillOpacity="0.12"
      stroke="currentColor"
      strokeWidth="1.75"
    />
    <path
      d="M12 7.5V12l3.2 2"
      stroke="#D97706"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="18.2" cy="5.8" r="2.2" fill="#10B981" />
  </svg>
);

export const ClientPortalDuotoneIcon: React.FC<EnterpriseIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
    <rect
      x="3.5"
      y="4"
      width="17"
      height="16"
      rx="3"
      fill="currentColor"
      fillOpacity="0.13"
      stroke="currentColor"
      strokeWidth="1.75"
    />
    <path d="M3.5 9h17" stroke="currentColor" strokeWidth="1.6" />
    <circle cx="7" cy="6.5" r="0.9" fill="#D97706" />
    <circle cx="10" cy="6.5" r="0.9" fill="#10B981" />
    <path d="M8 14h8" stroke="#10B981" strokeWidth="1.75" strokeLinecap="round" />
  </svg>
);

export const FiscalTaxDuotoneIcon: React.FC<EnterpriseIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
    <path
      d="M6.5 3.5h8L19 8v12.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20.5V5A1.5 1.5 0 0 1 6.5 3.5Z"
      fill="currentColor"
      fillOpacity="0.14"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinejoin="round"
    />
    <path d="M14 3.5V8h4.5" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" />
    <path d="M8.5 13h7M8.5 16.5h4.5" stroke="#D97706" strokeWidth="1.75" strokeLinecap="round" />
  </svg>
);

export const PayrollDpDuotoneIcon: React.FC<EnterpriseIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
    <circle
      cx="9.5"
      cy="8.5"
      r="3.25"
      fill="currentColor"
      fillOpacity="0.15"
      stroke="currentColor"
      strokeWidth="1.75"
    />
    <path
      d="M3.5 19c.6-3 3-4.75 6-4.75s5.4 1.75 6 4.75"
      fill="currentColor"
      fillOpacity="0.1"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
    />
    <path
      d="M16.5 11.5l1.5 1.5 3-3"
      stroke="#10B981"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const CorporateCnpjDuotoneIcon: React.FC<EnterpriseIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
    <path
      d="M4 20V6.5A1.5 1.5 0 0 1 5.5 5h7A1.5 1.5 0 0 1 14 6.5V20"
      fill="currentColor"
      fillOpacity="0.14"
      stroke="currentColor"
      strokeWidth="1.75"
    />
    <path
      d="M14 10h4.5A1.5 1.5 0 0 1 20 11.5V20M2.5 20h19"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
    />
    <path d="M7.5 9h3M7.5 13h3" stroke="#D97706" strokeWidth="1.75" strokeLinecap="round" />
  </svg>
);

export const Security2faDuotoneIcon: React.FC<EnterpriseIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
    <path
      d="M12 3l7 3v5.5c0 4.6-2.9 8.1-7 9.5-4.1-1.4-7-4.9-7-9.5V6l7-3Z"
      fill="#10B981"
      fillOpacity="0.16"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinejoin="round"
    />
    <path
      d="M9.5 12.2l1.8 1.8 3.6-3.8"
      stroke="#10B981"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const SecureVideoDuotoneIcon: React.FC<EnterpriseIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
    <rect
      x="3"
      y="6"
      width="13"
      height="12"
      rx="3"
      fill="currentColor"
      fillOpacity="0.14"
      stroke="currentColor"
      strokeWidth="1.75"
    />
    <path
      d="M16 10l5-2.8v9.6L16 14v-4Z"
      fill="#D97706"
      fillOpacity="0.25"
      stroke="#D97706"
      strokeWidth="1.75"
      strokeLinejoin="round"
    />
  </svg>
);

export const AuditComplianceDuotoneIcon: React.FC<EnterpriseIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
    <circle
      cx="11"
      cy="11"
      r="6.5"
      fill="currentColor"
      fillOpacity="0.14"
      stroke="currentColor"
      strokeWidth="1.75"
    />
    <path d="M16 16l4.2 4.2" stroke="#D97706" strokeWidth="2" strokeLinecap="round" />
    <path
      d="M8.5 11.2l1.7 1.7 3.3-3.4"
      stroke="#10B981"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const FiscalCalendarDuotoneIcon: React.FC<EnterpriseIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
    <rect
      x="3.5"
      y="5"
      width="17"
      height="15.5"
      rx="3"
      fill="currentColor"
      fillOpacity="0.14"
      stroke="currentColor"
      strokeWidth="1.75"
    />
    <path
      d="M3.5 9.5h17M8 3.2v3M16 3.2v3"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
    />
    <rect x="7.5" y="13" width="3.5" height="3.5" rx="1" fill="#D97706" />
  </svg>
);

export const PushAlertsDuotoneIcon: React.FC<EnterpriseIconProps> = ({ className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
    <path
      d="M6.5 10.5a5.5 5.5 0 0 1 11 0c0 4 1.5 5.5 2 6H4.5c.5-.5 2-2 2-6Z"
      fill="currentColor"
      fillOpacity="0.14"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinejoin="round"
    />
    <path
      d="M9.8 19.2a2.4 2.4 0 0 0 4.4 0"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
    />
    <circle cx="17.5" cy="5.5" r="2.3" fill="#D97706" />
  </svg>
);
