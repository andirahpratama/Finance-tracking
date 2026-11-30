import React from 'react';
import { MascotMood } from '../../types';
import { CatFinnySvg } from './CatFinnySvg';

interface FinnyMascotProps {
  mood: MascotMood;
  className?: string;
  size?: number;
}

export const FinnyMascot: React.FC<FinnyMascotProps> = ({ mood, className = '', size = 80 }) => {
  return (
    <div className={`relative flex items-center justify-center shrink-0 ${className}`}>
      <CatFinnySvg mood={mood} size={size} idPrefix={`finny-mini-${mood}`} />
    </div>
  );
};
