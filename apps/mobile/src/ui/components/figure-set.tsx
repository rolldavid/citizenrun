import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { numeralWidth } from '@/ui/numeral-width';
import { size, space, textScale } from '@/ui/tokens';

import { WordSpace } from './fact-row';
import { Tag } from './tag';
import { Text } from './text';

/** One small figure: its label over its value, and the sentence a screen reader says for the two. */
export type SetFigure = {
  id: string;
  label: string;
  /** Null reads "not known yet", or `none` in its place. */
  value: string | null;
  /** What stands in the place of an amount nobody listed; never an amount. */
  none?: string | null;
  /** What the value is a share of, under it. */
  detail?: string | null;
  /** The whole sentence; null where the words on the page are read as they stand. */
  said: string | null;
};

export type FigureSetProps = { figures: readonly SetFigure[] };

const SET: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x3 };
const STACKED: ViewStyle = { gap: space.x3 };
// The figures share the row alike. One that would be narrower than two targets, or than its value,
// starts a new row.
const CELL: ViewStyle = { flexGrow: 1, flexBasis: 0 };
const VALUE: ViewStyle = { marginTop: space.pip, alignItems: 'flex-start' };

/**
 * Two or three small figures side by side, in the order given: a label, then its value in number
 * type and the text's own ink. Every figure is drawn the same, whatever it says. A value too long
 * for its column takes a row of its own, and at large text every figure does. Internal to the
 * design system.
 */
export function FigureSet({ figures }: FigureSetProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const scale = Math.max(layout.fontScale, theme.textScale);
  const stacked = scale >= textScale.tightFrom;
  return (
    <View style={stacked ? STACKED : SET}>
      {figures.map(({ id, label, value, none, detail, said }) => (
        <View
          key={id}
          style={
            stacked
              ? null
              : [CELL, { minWidth: Math.max(size.target * 2, numeralWidth(value ?? '', scale)) }]
          }
          {...(said === null ? {} : { accessible: true, role: 'img' as const, 'aria-label': said })}
        >
          <Text role="caption" tone="secondary">
            {label}
          </Text>
          <WordSpace />
          <View style={VALUE}>
            {value !== null ? (
              <Text role="numeralHeading" tabular={true}>
                {value}
              </Text>
            ) : none === undefined || none === null ? (
              <Tag variant="unknown" />
            ) : (
              <Text role="caption">{none}</Text>
            )}
          </View>
          {detail === undefined || detail === null ? null : (
            <View style={VALUE}>
              <WordSpace />
              <Text role="caption" tone="secondary">
                {detail}
              </Text>
            </View>
          )}
        </View>
      ))}
    </View>
  );
}
