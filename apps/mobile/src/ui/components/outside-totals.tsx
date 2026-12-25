import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { FigureCard } from './figure-head';
import { FigureSet } from './figure-set';
import type { SetFigure } from './figure-set';
import { SectionHeader } from './section-header';
import { SourceLine } from './source-line';
import type { SourceLineProps } from './source-line';
import { Text } from './text';

/** Outside spending of one kind: what was spent for a person and what was spent against. */
export type OutsideKind = {
  id: string;
  /** The kind and its period, worded. */
  label: string;
  /**
   * For, then against, or the one figure of a kind that states no side. A side with no amount says
   * that none is listed or that it is not known yet.
   */
  sides: readonly SetFigure[];
};

export type OutsideTotalsProps = {
  title: string;
  /** That others spent the money and the campaign did not receive it. */
  note: string;
  kinds: readonly OutsideKind[];
  /** The official page the totals can be checked on. */
  source: SourceLineProps | null;
  testID: string;
};

const KINDS: ViewStyle = { gap: space.x3 };
const SIDES: ViewStyle = { marginTop: space.x1 };
const NOTE: ViewStyle = { marginBottom: space.x3 };
const CARDS: ViewStyle = { gap: space.x2 };

/** One kind: its name over its sides. */
function Kind({ kind }: { kind: OutsideKind }): JSX.Element {
  return (
    <View>
      <Text role="meta">{kind.label}</Text>
      <View style={SIDES}>
        <FigureSet figures={kind.sides} />
      </View>
    </View>
  );
}

/** The kinds one under another, for a card that says more than them. Internal to the design system. */
export function OutsideKinds({ kinds }: { kinds: readonly OutsideKind[] }): JSX.Element {
  return (
    <View style={KINDS}>
      {kinds.map((kind) => (
        <Kind key={kind.id} kind={kind} />
      ))}
    </View>
  );
}

/**
 * C-OutsideTotals: what others spent for and against a person in one period, a card for each kind.
 * For and against stand side by side, told apart by their word and their place; both are the text's
 * own ink. No kind is added to another, no side to the other, and nothing here is set against the
 * money raised. A screen reader hears each figure as its whole sentence.
 */
export function OutsideTotals({
  title,
  note,
  kinds,
  source,
  testID,
}: OutsideTotalsProps): JSX.Element {
  return (
    <View testID={testID}>
      <SectionHeader label={title} level={3} />
      <View style={NOTE}>
        <Text role="caption" tone="secondary">
          {note}
        </Text>
      </View>
      <View style={CARDS}>
        {kinds.map((kind) => (
          <FigureCard key={kind.id}>
            <Kind kind={kind} />
          </FigureCard>
        ))}
      </View>
      {source === null ? null : <SourceLine {...source} />}
    </View>
  );
}
