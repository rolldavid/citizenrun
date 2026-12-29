import type { TFunction } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { WordSpace } from '@/ui/components/fact-row';
import { FactTile } from '@/ui/components/fact-tile';
import { FactTiles } from '@/ui/components/fact-tiles';
import { GradientFill } from '@/ui/components/gradient-fill';
import { keepDates } from '@/ui/components/keep-together';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import type { DisplayValue } from '@/ui/display-value';
import type { IconName } from '@/ui/icons';
import { isShortValue } from '@/ui/short-value';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import type { Fact } from './present-office';

/** The facts whose value is a sentence, and the one that stands under the pay: each takes a whole row. */
const WIDE: ReadonlySet<string> = new Set(['payMaxCents', 'payChangeNote']);

/** The icon before a fact's label, for the facts that have one. */
const ICONS: Readonly<Record<string, IconName>> = {
  payMaxCents: 'coins',
  hoursPerWeek: 'clock',
  termYears: 'calendar',
  termPayCents: 'coins',
  benefits: 'check',
  fitsDayJob: 'info',
  meetingTimes: 'clock',
  seatsUpNext: 'people',
};

// Under what stands above them in a section: a figure, a card, a sentence.
export const UNDER: ViewStyle = { marginTop: space.x3 };
// Row cards one under another.
export const ROWS: ViewStyle = { gap: space.x2 };
const WASH: ViewStyle = { borderRadius: radius.row, padding: space.x3 + space.pip };
const WASH_GROUND: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  borderRadius: radius.row,
  overflow: 'hidden',
};
const CAPTION: ViewStyle = { marginTop: space.x1 };

/**
 * The facts of a section as tiles, two to a row, in the order given (D-907). A fact keeps its
 * label, its value, its name and its id; one whose value is a sentence takes a whole row, and more
 * than a short value stands in the type of running text.
 */
export function FactGrid({ rows }: { rows: readonly Fact[] }): JSX.Element {
  return (
    <FactTiles>
      {rows.map(({ key, line, ...row }) => (
        <FactTile
          key={key}
          {...row}
          icon={ICONS[key] ?? null}
          valueRole={isShortValue(row.value.text, 'tile') ? 'heading' : 'body'}
          line={line ?? null}
          form={WIDE.has(key) ? 'wide' : 'plain'}
        />
      ))}
    </FactTiles>
  );
}

/**
 * A sum on the wash, as large as the page's lead tiles: the small word on its baseline where it is an
 * estimate. A sum is never cut.
 */
export function WashValue({ value, testID }: { value: DisplayValue; testID: string }): JSX.Element {
  const { t } = useTranslation('common');
  return (
    <Text role="numeralTitle" testID={testID}>
      {value.about ? <Text role="bodyStrong">{t('about')}</Text> : null}
      {value.about ? ' ' : null}
      {value.text}
    </Text>
  );
}

export type WashFigureProps = {
  children: ReactNode;
  /** What the figure is, over it in capitals; null draws none. */
  label?: string | null;
  /** The one caption under the figure; null draws none. */
  caption?: string | null;
};

/** The wash panel behind a section's one large figure: the wash gradient, with no shadow. */
export function WashFigure({
  children,
  label = null,
  caption = null,
}: WashFigureProps): JSX.Element {
  return (
    <View style={WASH}>
      <View style={WASH_GROUND}>
        <GradientFill gradient="wash" />
      </View>
      {label === null ? null : (
        <>
          <Text role="eyebrow" tone="secondary">
            {label}
          </Text>
          <WordSpace />
        </>
      )}
      {children}
      {caption === null ? null : (
        <>
          <WordSpace />
          <View style={CAPTION}>
            {/* No line limit: a caption wraps and is never cut. */}
            <Text role="caption" tone="secondary">
              {keepDates(caption)}
            </Text>
          </View>
        </>
      )}
    </View>
  );
}
