import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { FactTile, FactTiles } from '@/ui/components/fact-tile';
import { GradientFill } from '@/ui/components/gradient-fill';
import type { IconName } from '@/ui/icons';
import { radius, space } from '@/ui/tokens';

import type { Fact } from './present-office';

/** The facts whose value is a sentence or a list: each takes a whole row. */
const WIDE: ReadonlySet<string> = new Set([
  'benefits',
  'fitsDayJob',
  'payChangeNote',
  'whereToFile',
  'electionDate',
  'costToRunCents',
  'cashOnHandCents',
]);

/** The icon before a fact's label, for the facts that have one. */
const ICONS: Readonly<Record<string, IconName>> = {
  hoursPerWeek: 'clock',
  termYears: 'calendar',
  termPayCents: 'coins',
  effectiveHourlyCents: 'coins',
  filingFeeCents: 'coins',
  signaturesRequired: 'people',
  seatsUpNext: 'people',
  costToRunCents: 'coins',
  cashOnHandCents: 'coins',
  effortHours: 'clock',
  effortCostCents: 'coins',
};

// Under what stands above them in a section: a figure, a card, a sentence.
export const UNDER: ViewStyle = { marginTop: space.x3 };
// Row cards one under another, and the source rows under a section's tiles.
export const ROWS: ViewStyle = { gap: space.x2 };
export const SOURCES: ViewStyle = { marginTop: space.x1 };

const WASH: ViewStyle = { borderRadius: radius.row, padding: space.cardPadding };
const WASH_GROUND: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  borderRadius: radius.row,
  overflow: 'hidden',
};

/**
 * The facts of a section as tiles, two to a row, in the order given (D-907). A fact keeps its
 * label, its value, its name and its id; one whose value is a sentence takes a whole row.
 */
export function FactGrid({ rows }: { rows: readonly Fact[] }): JSX.Element {
  return (
    <FactTiles>
      {rows.map(({ key, ...row }) => (
        <FactTile
          key={key}
          {...row}
          icon={ICONS[key] ?? null}
          valueRole="heading"
          line={null}
          form={WIDE.has(key) ? 'wide' : 'plain'}
        />
      ))}
    </FactTiles>
  );
}

/** The wash panel behind a section's one large figure: the wash gradient, with no shadow. */
export function WashFigure({ children }: { children: ReactNode }): JSX.Element {
  return (
    <View style={WASH}>
      <View style={WASH_GROUND}>
        <GradientFill gradient="wash" />
      </View>
      {children}
    </View>
  );
}
