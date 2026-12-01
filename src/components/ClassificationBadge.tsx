'use client';

import { CLASSIFICATION_MAP, type MoveClassification } from '@/types/chess';

interface ClassificationBadgeProps {
  classification: MoveClassification;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_MAP = {
  xs: { box: 'h-4 w-4', icon: 10, text: 'text-[9px]' },
  sm: { box: 'h-5 w-5', icon: 12, text: 'text-[10px]' },
  md: { box: 'h-6 w-6', icon: 14, text: 'text-[11px]' },
  lg: { box: 'h-7 w-7', icon: 16, text: 'text-xs' },
};

/**
 * Exact Chess.com circular move classification badge (SVG glyphs for crisp mobile rendering).
 */
export function ClassificationBadge({
  classification,
  size = 'md',
  className = '',
}: ClassificationBadgeProps) {
  const meta = CLASSIFICATION_MAP[classification];
  const dims = SIZE_MAP[size];

  const renderGlyph = () => {
    switch (classification) {
      case 'brilliant':
        return <span className={`font-black leading-none tracking-tighter text-white ${dims.text}`}>!!</span>;
      case 'great':
        return <span className={`font-black leading-none text-white ${dims.text}`}>!</span>;
      case 'best':
        return (
          <svg width={dims.icon} height={dims.icon} viewBox="0 0 24 24" fill="white" aria-hidden="true">
            <path d="M12 2.5l2.85 5.78 6.38.93-4.62 4.5 1.09 6.35L12 17.06l-5.7 3 1.09-6.35-4.62-4.5 6.38-.93L12 2.5z" />
          </svg>
        );
      case 'excellent':
        return (
          <svg width={dims.icon} height={dims.icon} viewBox="0 0 24 24" fill="white" aria-hidden="true">
            <path d="M2 21h4V9H2v12zm20-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L13.17 1 6.59 7.59C6.22 7.95 6 8.45 6 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z" />
          </svg>
        );
      case 'good':
        return (
          <svg width={dims.icon} height={dims.icon} viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        );
      case 'book':
        return (
          <svg width={dims.icon} height={dims.icon} viewBox="0 0 24 24" fill="white" aria-hidden="true">
            <path d="M18 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM9 4h2v5l-1-.75L9 9V4zm9 16H6V4h1v9l3-2.25L13 13V4h5v16z" />
          </svg>
        );
      case 'inaccuracy':
        return <span className={`font-black leading-none tracking-tighter text-[#262421] ${dims.text}`}>?!</span>;
      case 'mistake':
        return <span className={`font-black leading-none text-white ${dims.text}`}>?</span>;
      case 'miss':
        return (
          <svg width={dims.icon} height={dims.icon} viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3.5" strokeLinecap="round" aria-hidden="true">
            <line x1="6" y1="6" x2="18" y2="18" />
            <line x1="18" y1="6" x2="6" y2="18" />
          </svg>
        );
      case 'blunder':
        return <span className={`font-black leading-none tracking-tighter text-white ${dims.text}`}>??</span>;
    }
  };

  return (
    <span
      title={meta.label}
      style={{ backgroundColor: meta.color }}
      className={`inline-flex shrink-0 items-center justify-center rounded-full shadow-sm ${dims.box} ${className}`}
    >
      {renderGlyph()}
    </span>
  );
}
