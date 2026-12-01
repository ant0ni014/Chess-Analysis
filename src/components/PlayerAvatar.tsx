'use client';

import { useState } from 'react';

interface PlayerAvatarProps {
  username: string;
  avatarUrl?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  isWinner?: boolean;
  className?: string;
}

const SIZE_CLASSES = {
  xs: 'h-6 w-6 text-[10px] rounded',
  sm: 'h-8 w-8 text-xs rounded-md',
  md: 'h-12 w-12 text-base rounded-lg',
  lg: 'h-16 w-16 text-xl rounded-xl',
};

export function PlayerAvatar({
  username,
  avatarUrl,
  size = 'md',
  isWinner = false,
  className = '',
}: PlayerAvatarProps) {
  const [imgError, setImgError] = useState(false);
  const initials = (username || '?').slice(0, 2).toUpperCase();

  return (
    <div
      className={`relative shrink-0 overflow-hidden bg-[#3c3934] flex items-center justify-center font-extrabold text-[#d4d2cf] select-none ${
        SIZE_CLASSES[size]
      } ${isWinner ? 'ring-[3px] ring-[#81b64c]' : 'ring-1 ring-white/10'} ${className}`}
    >
      {avatarUrl && !imgError ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarUrl}
          alt={username}
          onError={() => setImgError(true)}
          className="h-full w-full object-cover"
          loading="lazy"
        />
      ) : (
        <span>{initials}</span>
      )}
    </div>
  );
}
