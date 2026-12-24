import { View } from 'react-native';

import { size } from '@/ui/tokens';
import type { ColorToken } from '@/ui/tokens';

import { FactTile } from './fact-tile';
import { FactTiles } from './fact-tiles';
import type { HeroProps } from './hero';
import { OfficeTile } from './office-tile';
import type { InteractionPreviewState } from './pressable';

/** The tiles that ride over a hero's lower edge on the office page. */
const tiles = (
  <FactTiles>
    <FactTile
      label="Pays"
      icon="coins"
      value={{ text: '$48,000 a year', about: true }}
      valueRole="heading"
      line="From the 2025 county budget"
    />
    <FactTile
      label="Votes to win"
      icon="people"
      value={{ text: '2,100', about: false }}
      valueRole="heading"
      line="The winner in 2022"
    />
    <FactTile
      label="Filing closes"
      icon="clock"
      value={{ text: 'Fri, Nov 20', about: false }}
      valueRole="heading"
      line="At 5:00 pm Pacific"
      form="split"
      daysLeft={{ count: '12', words: 'days left' }}
    />
  </FactTiles>
);

/** What stands on the plate in the gallery: the office's own mark, in place of its large drawing. */
const drawing = (
  <View style={{ width: size.officeTile.lg, height: size.officeTile.lg }}>
    <OfficeTile illustration="county-treasurer" size="lg" />
  </View>
);

export const STATES = {
  welcome: {
    title: 'Your town has open seats.',
    lines: ['See the offices you could run for, and what each one takes.'],
    testID: 'gallery.hero-welcome',
  },
  office: {
    appBar: { variant: 'screen', title: 'County Treasurer', onBack: () => undefined },
    pill: { label: 'Property taxes', issueId: 'property-taxes' },
    title: 'County Treasurer',
    titleRole: 'title',
    lines: ['Wren County', 'General election, Tue, Nov 3, 2026'],
    drawing,
    overlap: tiles,
    testID: 'gallery.hero-office',
  },
  withAction: {
    appBar: {
      variant: 'screen',
      title: 'School Board, Seat 4',
      onBack: () => undefined,
      action: {
        icon: 'share',
        label: 'Share',
        onPress: () => undefined,
        testID: 'gallery.hero-share',
      },
    },
    pill: { label: '5 days left', icon: 'clock' },
    title: 'School Board, Seat 4',
    titleRole: 'title',
    lines: ['Wren County Unified'],
    testID: 'gallery.hero-with-action',
  },
  home: {
    appBar: { variant: 'home', unreadMessages: 3, onOpenMessages: () => undefined },
    title: '14 open seats near you',
    titleRole: 'title',
    lines: ['Filing closes for 3 of them this month.'],
    testID: 'gallery.hero-home',
  },
  long: {
    pill: { label: 'Water and land', issueId: 'water-land' },
    title: 'Wren County Board of Equalization and Assessment Appeals, District 4',
    titleRole: 'title',
    lines: [
      'Wren County, the unincorporated east side and the 3 river towns',
      'Special election, Tue, Mar 9, 2027',
    ],
    testID: 'gallery.hero-long',
  },
} as const satisfies Readonly<Record<string, HeroProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
