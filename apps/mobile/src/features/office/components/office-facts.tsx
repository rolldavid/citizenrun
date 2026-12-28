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

/** The facts whose value is a sentence or a list, and the one that stands under the pay: each takes a whole row. */
const WIDE: ReadonlySet<string> = new Set([
  'payMaxCents',
  'payChangeNote',
  'whereToFile',
  'eligibility',
  'cashOnHandCents',
]);

/** The icon before a fact's label, for the facts that have one. */
const ICONS: Readonly<Record<string, IconName>> = {
  payMaxCents: 'coins',
  hoursPerWeek: 'clock',
  termYears: 'calendar',
  termPayCents: 'coins',
  effectiveHourlyCents: 'coins',
  benefits: 'check',
  fitsDayJob: 'info',
  meetingTimes: 'clock',
  filingFeeCents: 'coins',
  signaturesRequired: 'edit',
  whereToFile: 'pin',
  eligibility: 'check',
  electionDate: 'calendar',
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

const WASH: ViewStyle = { borderRadius: radius.row, padding: space.x3 + space.pip };
// A panel that opens something is a target of the smallest size at least.
const TARGET: ViewStyle = { minHeight: size.target };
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
 * than a short value stands in the type of running text. A fact
 * with a proof opens its footing, and carries the one caption that says it is worked out, disputed
 * or past its target (D-945).
 */
export function FactGrid({ rows }: { rows: readonly Fact[] }): JSX.Element {
  return (
    <FactTiles>
      {rows.map(({ key, line, mark, proof, ...row }) => (
        <FactTile
          key={key}
          {...row}
          icon={ICONS[key] ?? null}
          valueRole={isShortValue(row.value.text, 'tile') ? 'heading' : 'body'}
          line={line ?? null}
          mark={mark ?? null}
          proof={proof ?? null}
          form={WIDE.has(key) ? 'wide' : 'plain'}
        />
      ))}
    </FactTiles>
  );
}

/**
 * The name a wash panel is read by: the figure's own sentence, then the caption under it. Both are
 * whole sentences, so they stand side by side as written.
 */
export function saidWith(sentence: string, caption: string | null): string {
  return caption === null ? sentence : [sentence, caption].join(' ');
}

/**
 * The name of a pressed wash panel that has words over its figure: every word it shows, in the order
 * it draws them, as a person says what they see.
 */
export function washName(
  label: string,
  value: DisplayValue,
  caption: string | null,
  t: TFunction,
): string {
  const text = value.text ?? '';
  const drawn = value.about ? t('common:aboutValue', { value: text }) : text;
  const name = t('common:ui.factRow.label', { label, value: drawn });
  return caption === null ? name : t('common:ui.factTile.withCaption', { name, caption });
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

/** What makes a wash panel one target: the name it is read by, and the footing it opens. */
export type WashPress = { label: string; hint: string; onPress: () => void; testID: string };

export type WashFigureProps = {
  children: ReactNode;
  /** What the figure is, over it in capitals; null draws none. */
  label?: string | null;
  /** The one caption under the figure; null draws none. */
  caption?: string | null;
  /** Not null: the whole panel is one target that opens the figure's footing. */
  press?: WashPress | null;
};

/**
 * The wash panel behind a section's one large figure: the wash gradient, with no shadow. With a
 * `press` the panel opens the figure's footing: it gives under a finger as every pressable surface
 * does, and draws no chevron, no icon and no underline to say so (C-FactTile).
 */
export function WashFigure({
  children,
  label = null,
  caption = null,
  press = null,
}: WashFigureProps): JSX.Element {
  const theme = useTheme();
  const paint = (
    <View style={WASH_GROUND}>
      <GradientFill gradient="wash" />
    </View>
  );
  const inside = (
    <>
      {label === null ? null : (
        <Text role="eyebrow" tone="secondary">
          {label}
        </Text>
      )}
      {label === null ? null : <WordSpace />}
      {children}
      {caption === null ? null : <WordSpace />}
      {caption === null ? null : (
        <View style={CAPTION}>
          {/* No line limit: a caption wraps and is never cut. */}
          <Text role="caption" tone="secondary">
            {keepDates(caption)}
          </Text>
        </View>
      )}
    </>
  );
  if (press === null) {
    return (
      <View style={WASH}>
        {paint}
        {inside}
      </View>
    );
  }
  return (
    <Pressable
      role="button"
      label={press.label}
      hint={press.hint}
      feedback="move"
      hover="none"
      radius={radius.row}
      onPress={press.onPress}
      testID={press.testID}
    >
      {({ hovered, pressed }) => (
        <View
          style={[
            WASH,
            TARGET,
            hovered || pressed
              ? { backgroundColor: pressed ? theme.color.pressedBg : theme.color.hoverBg }
              : null,
          ]}
        >
          {hovered || pressed ? null : paint}
          {inside}
        </View>
      )}
    </Pressable>
  );
}
