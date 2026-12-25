import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { WordSpace } from './fact-row';
import { FigureCard, FigureHead } from './figure-head';
import { FigureSet } from './figure-set';
import type { SetFigure } from './figure-set';
import { SourceLine } from './source-line';
import type { SourceLineProps } from './source-line';
import { Text } from './text';

export type GiftFiguresProps = {
  /** Money from donors who gave little in all; null when it is not known. */
  smallDonors: {
    label: string;
    /** The amount they gave. */
    figure: string;
    /** The bar, from 0 to 1, with the words that say what it is a share of; null draws no bar. */
    share: { of: number; label: string } | null;
    /** The whole sentence, with what the share is of. */
    line: string;
  } | null;
  /** The gifts a donor's name was given with; null when they are not known. */
  gifts: {
    figures: readonly SetFigure[];
    /** How many donors, and which gifts the figures cover. */
    lines: readonly string[];
    /** The page of the law behind the amount the lines name. */
    rule: SourceLineProps | null;
  } | null;
  testID: string;
};

const CARDS: ViewStyle = { gap: space.x2 + space.pip };
const LINE: ViewStyle = { marginTop: space.x2 };
const UNDER: ViewStyle = { marginTop: space.x1 };

/**
 * C-GiftFigures: how a campaign's money from individuals came in. The amount that small donors gave,
 * over a bar that says what it is a share of, and its sentence; then how many gifts, the average and the median, with
 * the gifts they cover in words. The bar says nothing its sentence does not.
 */
export function GiftFigures({ smallDonors, gifts, testID }: GiftFiguresProps): JSX.Element {
  return (
    <View style={CARDS} testID={testID}>
      {smallDonors === null ? null : (
        <FigureCard>
          <FigureHead
            name={smallDonors.label}
            figure={smallDonors.figure}
            share={smallDonors.share?.of ?? null}
            shareLabel={smallDonors.share?.label ?? null}
          />
          <WordSpace />
          <View style={LINE}>
            <Text role="caption" tone="secondary" selectable={true}>
              {smallDonors.line}
            </Text>
          </View>
        </FigureCard>
      )}
      {gifts === null ? null : (
        <FigureCard>
          <FigureSet figures={gifts.figures} />
          {gifts.lines.map((line, index) => (
            <View key={line} style={index === 0 ? LINE : UNDER}>
              <Text role="caption" tone="secondary" selectable={true}>
                {line}
              </Text>
            </View>
          ))}
          {gifts.rule === null ? null : <SourceLine {...gifts.rule} />}
        </FigureCard>
      )}
    </View>
  );
}
