import type { SpeciesCategory } from '../data/animals';

interface SpeciesGlyphProps {
  animalId: string;
  category: Exclude<SpeciesCategory, 'all'>;
  accent: string;
  isDark?: boolean;
  sizeClass?: string;
}

/**
 * 纯矢量高精度动物剪影徽标，自适应浅色/深色毛玻璃卡片
 */
export const SpeciesGlyph: React.FC<SpeciesGlyphProps> = ({
  animalId,
  category,
  accent,
  isDark = false,
  sizeClass = 'w-9 h-9',
}) => {
  const renderPath = () => {
    if (animalId === 'stag' || animalId === 'deer') {
      return (
        <>
          <path d="M14 9L17 15L12 14M34 9L31 15L36 14" stroke={accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M17 15L24 19L31 15L29 27L24 38L19 27L17 15Z" fill={`${accent}28`} stroke={accent} strokeWidth="2" strokeLinejoin="round" />
          <circle cx="21.5" cy="23" r="1.2" fill={accent} />
          <circle cx="26.5" cy="23" r="1.2" fill={accent} />
        </>
      );
    }
    if (animalId === 'wolf' || animalId === 'fox' || animalId === 'husky' || animalId === 'shiba') {
      return (
        <>
          <path d="M14 12L19 19L24 17L29 19L34 12L33 26L24 37L15 26L14 12Z" fill={`${accent}28`} stroke={accent} strokeWidth="2" strokeLinejoin="round" />
          <path d="M20 25L24 29L28 25" stroke={accent} strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="24" cy="33" r="1.6" fill={accent} />
        </>
      );
    }
    if (animalId === 'horse' || animalId === 'horse_white' || animalId === 'donkey' || animalId === 'alpaca') {
      return (
        <>
          <path d="M17 11L21 16L27 14L33 21L29 27L24 25L21 37H15L17 21L17 11Z" fill={`${accent}28`} stroke={accent} strokeWidth="2" strokeLinejoin="round" />
          <circle cx="26" cy="19.5" r="1.3" fill={accent} />
        </>
      );
    }
    if (animalId === 'bull' || animalId === 'cow') {
      return (
        <>
          <path d="M10 14C10 19 15 20 17 20L31 20C33 20 38 19 38 14" stroke={accent} strokeWidth="2.2" strokeLinecap="round" />
          <path d="M16 19H32L30 35H18L16 19Z" fill={`${accent}28`} stroke={accent} strokeWidth="2" strokeLinejoin="round" />
          <path d="M21 31H27" stroke={accent} strokeWidth="2" strokeLinecap="round" />
        </>
      );
    }
    if (category === 'prehistoric') {
      if (animalId === 'snake') {
        return (
          <path
            d="M15 14C22 10 31 14 27 20C23 26 14 24 17 31C20 37 31 35 34 32"
            stroke={accent}
            strokeWidth="2.6"
            strokeLinecap="round"
            fill="none"
          />
        );
      }
      return (
        <>
          <path d="M14 20L24 13L35 16L32 23L25 23L33 27L22 36L15 29L14 20Z" fill={`${accent}28`} stroke={accent} strokeWidth="2" strokeLinejoin="round" />
          <circle cx="26" cy="17.5" r="1.3" fill={accent} />
        </>
      );
    }
    if (category === 'avian_arthropod') {
      if (animalId === 'spider' || animalId === 'wasp') {
        return (
          <>
            <circle cx="24" cy="21" r="4" fill={`${accent}33`} stroke={accent} strokeWidth="1.8" />
            <circle cx="24" cy="30" r="5.5" fill={`${accent}28`} stroke={accent} strokeWidth="1.8" />
            <path d="M19 20L11 14M29 20L37 14M19 24L10 24M29 24L38 24M19 28L12 35M29 28L36 35" stroke={accent} strokeWidth="1.7" strokeLinecap="round" />
          </>
        );
      }
      return (
        <path
          d="M10 18L22 23L26 14L30 22L38 16L31 28L24 35L18 28L10 18Z"
          fill={`${accent}28`}
          stroke={accent}
          strokeWidth="2"
          strokeLinejoin="round"
        />
      );
    }
    return (
      <>
        <path
          d="M10 25C15 17 26 16 33 22L39 17L37 25L39 33L33 28C26 34 15 33 10 25Z"
          fill={`${accent}28`}
          stroke={accent}
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <circle cx="17" cy="23.5" r="1.3" fill={accent} />
      </>
    );
  };

  return (
    <svg viewBox="0 0 48 48" className={`${sizeClass} shrink-0`} fill="none">
      <rect
        x="2"
        y="2"
        width="44"
        height="44"
        rx="12"
        fill={isDark ? '#181c26' : '#f4f6fa'}
        stroke={isDark ? `${accent}45` : `${accent}55`}
        strokeWidth="1.2"
      />
      {renderPath()}
    </svg>
  );
};
