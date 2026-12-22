import type { ImageSourcePropType } from 'react-native';

export type StoreBadgeArt = Readonly<
  Record<'apple' | 'google', { light: ImageSourcePropType; dark: ImageSourcePropType } | null>
>;

// Each store's own badge artwork, null until its files are committed (OI-store-badges, D-564).
export const STORE_BADGE_ART: StoreBadgeArt = { apple: null, google: null };
