import React, { useState } from 'react';
import { APP_LOGO_ALT, APP_LOGO_MARK_URL, APP_LOGO_URL } from '../branding';

type AppLogoProps = {
  variant?: 'full' | 'mark';
  className?: string;
};

export const AppLogo: React.FC<AppLogoProps> = ({ variant = 'full', className }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const src = variant === 'mark' ? APP_LOGO_MARK_URL : APP_LOGO_URL;

  if (imgFailed) {
    return (
      <span className="inline-flex items-center justify-center text-xs font-bold tracking-tight text-blue-700">
        MM
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={APP_LOGO_ALT}
      onError={() => setImgFailed(true)}
      className={className ?? (variant === 'mark' ? 'h-8 w-8 object-contain' : 'h-16 w-auto object-contain')}
    />
  );
};
