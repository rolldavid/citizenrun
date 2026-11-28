import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';
import type { ColorToken } from '@/ui/tokens';

import type { GradientSurfaceProps } from './gradient-surface';
import type { InteractionPreviewState } from './pressable';
import { Text } from './text';

/** A title column ends this far short of the right edge, clear of the strong part of the coral glow. */
const GLOW_CLEAR = 56;

const HERO_WORDS: ViewStyle = {
  paddingTop: space.x12,
  paddingBottom: space.x12,
  paddingLeft: space.x6,
  paddingRight: GLOW_CLEAR,
  gap: space.x2,
};

const FEATURED_WORDS: ViewStyle = {
  padding: space.cardPadding,
  paddingRight: GLOW_CLEAR,
  gap: space.x2,
};

const heroWords = (
  <View style={HERO_WORDS}>
    <Text role="eyebrow" tone="onHeroSecondary">
      gradient.hero
    </Text>
    <Text role="title" tone="onHero">
      County Treasurer
    </Text>
    <Text role="label" tone="onHeroSecondary">
      glow.coral, glow.sky
    </Text>
  </View>
);

const featuredWords = (
  <View style={FEATURED_WORDS}>
    <Text role="eyebrow" tone="onHeroSecondary">
      gradient.featured
    </Text>
    <Text role="heading" tone="onHero">
      School Board, Seat 4
    </Text>
    <Text role="label" tone="onHeroSecondary">
      shadow.featured, glow.coral
    </Text>
  </View>
);

export const STATES = {
  hero: {
    gradient: 'hero',
    glows: ['coral', 'sky'],
    radius: 'hero',
    testID: 'gallery.gradient-surface-hero',
    children: heroWords,
  },
  featured: {
    gradient: 'featured',
    glows: ['coral'],
    radius: 'card',
    testID: 'gallery.gradient-surface-featured',
    children: featuredWords,
  },
  // The same two as the gallery draws them under reduced motion: each at its first frame.
  heroReducedMotion: {
    gradient: 'hero',
    glows: ['coral', 'sky'],
    radius: 'hero',
    testID: 'gallery.gradient-surface-hero-reduced-motion',
    children: heroWords,
  },
  featuredReducedMotion: {
    gradient: 'featured',
    glows: ['coral'],
    radius: 'card',
    testID: 'gallery.gradient-surface-featured-reduced-motion',
    children: featuredWords,
  },
  // Told not to drift: it stands still whatever the motion setting.
  featuredNoDrift: {
    gradient: 'featured',
    glows: ['coral'],
    radius: 'card',
    drift: false,
    testID: 'gallery.gradient-surface-featured-no-drift',
    children: featuredWords,
  },
} as const satisfies Readonly<Record<string, GradientSurfaceProps>>;

/** The states the gallery draws with reduced motion on, whatever its own motion control says. */
export const REDUCED_MOTION: readonly string[] = ['heroReducedMotion', 'featuredReducedMotion'];

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
