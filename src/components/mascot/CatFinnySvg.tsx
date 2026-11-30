import React from 'react';
import { MascotMood } from '../../types';

export type FinnyExtendedMood = MascotMood | 'gembira';

export const FINNY_ANIMATION_MAP: Record<
  FinnyExtendedMood,
  { src: string; label: string }
> = {
  happy: {
    src: '/finny/Fiona-finny-senang-animasi.webp',
    label: 'Finny Senang (Baik)',
  },
  neutral: {
    src: '/finny/Fiona-finny-khawatir-animasi.webp',
    label: 'Finny Khawatir (Waspada)',
  },
  sad: {
    src: '/finny/Fiona-finny-sedih-animasi.webp',
    label: 'Finny Sedih (Buruk)',
  },
  gembira: {
    src: '/finny/Fiona-finny-gembira-animasi.webp',
    label: 'Finny Gembira (Sangat Baik)',
  },
};

interface CatFinnySvgProps {
  mood: FinnyExtendedMood;
  size?: number;
  className?: string;
  idPrefix?: string;
}

/**
 * Finny — Kucing Oren 3D animasi WebP transparan (berkedip + melambai, looping).
 * Pemetaan kondisi:
 * - Baik (happy)       -> Fiona-finny-senang-animasi.webp
 * - Waspada (neutral)  -> Fiona-finny-khawatir-animasi.webp
 * - Buruk (sad)        -> Fiona-finny-sedih-animasi.webp
 * - Sangat Baik (gembira) -> Fiona-finny-gembira-animasi.webp
 */
export const CatFinnySvg: React.FC<CatFinnySvgProps> = ({
  mood,
  size = 140,
  className = '',
}) => {
  const asset = FINNY_ANIMATION_MAP[mood] || FINNY_ANIMATION_MAP.neutral;

  return (
    <img
      src={asset.src}
      alt={asset.label}
      width={size}
      height={size}
      loading="eager"
      decoding="sync"
      draggable={false}
      style={{ width: size, height: size }}
      className={`block object-contain select-none pointer-events-none bg-transparent border-0 shadow-none ${className}`}
    />
  );
};
