import type { SpeciesCategory } from '../data/animals';

interface SpeciesGlyphProps {
  animalId: string;
  category: Exclude<SpeciesCategory, 'all'>;
  accent: string;
  isDark?: boolean;
  sizeClass?: string;
}

/**
 * LZM3D 专属六大灵兽界矢量徽章（含东方神龙、西方巨龙、火凤、麒麟、狮鹫等原创图腾）
 */
export const SpeciesGlyph: React.FC<SpeciesGlyphProps> = ({
  animalId,
  category,
  accent,
  isDark = false,
  sizeClass = 'w-9 h-9',
}) => {
  const renderPath = () => {
    if (animalId === 'loong') {
      return (
        <>
          <path
            d="M14 13L18 17L24 12L30 17L34 13M15 35C11 28 20 24 26 27C33 30 36 22 28 18C22 15 18 19 24 21"
            stroke={accent}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="24" cy="17" r="1.6" fill={accent} />
        </>
      );
    }
    if (animalId === 'wyrm' || animalId === 'gryphon') {
      return (
        <>
          <path
            d="M9 17L19 23L24 14L29 23L39 17L33 30L24 36L15 30L9 17Z"
            fill={`${accent}26`}
            stroke={accent}
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path d="M20 14L24 19L28 14" stroke={accent} strokeWidth="1.8" strokeLinecap="round" />
        </>
      );
    }
    if (animalId === 'phoenix') {
      return (
        <>
          <path
            d="M24 10L27 18L38 15L30 26L34 37L24 31L14 37L18 26L10 15L21 18L24 10Z"
            fill={`${accent}28`}
            stroke={accent}
            strokeWidth="1.9"
            strokeLinejoin="round"
          />
        </>
      );
    }
    if (animalId === 'qilin' || animalId === 'crownhart') {
      return (
        <>
          <path d="M14 10L18 16L12 15M34 10L30 16L36 15" stroke={accent} strokeWidth="2" strokeLinecap="round" />
          <path d="M17 16L24 20L31 16L29 28L24 37L19 28L17 16Z" fill={`${accent}26`} stroke={accent} strokeWidth="2" strokeLinejoin="round" />
        </>
      );
    }
    if (category === 'predator') {
      if (animalId === 'ironboar') {
        return (
          <>
            <path d="M11 25C9 19 13 15 16 18M37 25C39 19 35 15 32 18" stroke={accent} strokeWidth="2.3" strokeLinecap="round" />
            <path d="M15 15L24 11L33 15L34 28L28 36H20L14 28L15 15Z" fill={`${accent}28`} stroke={accent} strokeWidth="2" strokeLinejoin="round" />
          </>
        );
      }
      return (
        <>
          <path d="M14 12L19 19L24 17L29 19L34 12L33 26L24 37L15 26L14 12Z" fill={`${accent}26`} stroke={accent} strokeWidth="2" strokeLinejoin="round" />
          <circle cx="24" cy="32.5" r="1.5" fill={accent} />
        </>
      );
    }
    if (category === 'ungulate') {
      if (animalId === 'irontaurus') {
        return (
          <>
            <path d="M10 14C10 19 15 20 17 20H31C33 20 38 19 38 14" stroke={accent} strokeWidth="2.2" strokeLinecap="round" />
            <path d="M16 19H32L30 35H18L16 19Z" fill={`${accent}26`} stroke={accent} strokeWidth="2" strokeLinejoin="round" />
          </>
        );
      }
      return (
        <path d="M17 11L21 16L27 14L33 21L29 27L24 25L21 37H15L17 21V11Z" fill={`${accent}26`} stroke={accent} strokeWidth="2" strokeLinejoin="round" />
      );
    }
    if (category === 'prehistoric') {
      if (animalId === 'jadeserpent') {
        return (
          <path
            d="M12 34H28C34 34 34 28 26 28H18C13 28 14 22 22 22L28 14L33 15"
            stroke={accent}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      }
      return (
        <path d="M14 20L24 13L35 16L32 23H25L33 27L22 36L15 29L14 20Z" fill={`${accent}26`} stroke={accent} strokeWidth="2" strokeLinejoin="round" />
      );
    }
    if (category === 'avian_bug') {
      if (animalId === 'abyssspider' || animalId === 'gildedhornet') {
        return (
          <>
            <circle cx="24" cy="20" r="4" fill={`${accent}30`} stroke={accent} strokeWidth="1.8" />
            <circle cx="24" cy="30" r="5.5" fill={`${accent}26`} stroke={accent} strokeWidth="1.8" />
            <path d="M19 20L11 14M29 20L37 14M19 25H10M29 25H38M19 29L12 36M29 29L36 36" stroke={accent} strokeWidth="1.7" strokeLinecap="round" />
          </>
        );
      }
      return (
        <path d="M10 18L22 23L26 13L30 22L38 16L31 28L24 36L18 28L10 18Z" fill={`${accent}26`} stroke={accent} strokeWidth="2" strokeLinejoin="round" />
      );
    }
    return (
      <path
        d="M10 25C15 17 26 16 33 22L39 17L37 25L39 33L33 28C26 34 15 33 10 25Z"
        fill={`${accent}26`}
        stroke={accent}
        strokeWidth="2"
        strokeLinejoin="round"
      />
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
        fill={isDark ? '#181c27' : '#f3f5fa'}
        stroke={isDark ? `${accent}45` : `${accent}50`}
        strokeWidth="1.2"
      />
      {renderPath()}
    </svg>
  );
};
