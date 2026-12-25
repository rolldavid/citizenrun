import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size, space, textScale } from '@/ui/tokens';

import { WordSpace } from './fact-row';
import { Tag } from './tag';
import { Text } from './text';

/** One small figure: its label over its value, and the sentence a screen reader says for the two. */
export type SetFigure = {
  id: string;
  label: string;
  /** Null reads "not known yet". */
  value: string | null;
  /** The whole sentence; null where the words on the page are read as they stand. */
  said: string | null;
};

export type FigureSetProps = { figures: readonly SetFigure[] };

const SET: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x3 };
const STACKED: ViewStyle = { gap: space.x3 };
// The figures share the row alike, and one that would be narrower than two targets starts a new row.
const CELL: ViewStyle = { flexGrow: 1, flexBasis: 0, minWidth: size.target * 2 };
const VALUE: ViewStyle = { marginTop: space.pip, alignItems: 'flex-start' };

/**
 * Two or three small figures side by side, in the order given: a label, then its value in number
 * type and the text's own ink. Every figure is drawn the same, whatever it says. At large text they
 * stand one under another. Internal to the design system.
 */
export function FigureSet({ figures }: FigureSetProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const stacked = Math.max(layout.fontScale, theme.textScale) >= textScale.tightFrom;
  return (
    <View style={stacked ? STACKED : SET}>
      {figures.map(({ id, label, value, said }) => (
        <View
          key={id}
          style={stacked ? null : CELL}
          {...(said === null ? {} : { accessible: true, role: 'img' as const, 'aria-label': said })}
        >
          <Text role="caption" tone="secondary">
            {label}
          </Text>
          <WordSpace />
          <View style={VALUE}>
            {value === null ? (
              <Tag variant="unknown" />
            ) : (
              <Text role="numeralHeading" tabular={true}>
                {value}
              </Text>
            )}
          </View>
        </View>
      ))}
    </View>
  );
}
