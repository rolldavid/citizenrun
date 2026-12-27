import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { size, space } from '@/ui/tokens';

import { Disclosure } from './disclosure';
import { WordSpace } from './fact-row';
import { FigureCard } from './figure-head';
import { FigureSet } from './figure-set';
import type { SetFigure } from './figure-set';
import { SourceLine } from './source-line';
import type { SourceLineProps } from './source-line';
import { Table } from './table';
import { Text } from './text';

export type CampaignMoneyProps = {
  /** What the campaign spent and what it had left; null when neither is known. */
  spent: {
    figures: readonly SetFigure[];
    /** What the amount spent leaves out, or the other amount the reports state. */
    lines: readonly string[];
    source: SourceLineProps | null;
  } | null;
  /** What the money was spent on, behind a control; null where only the total is known. */
  purposes: {
    labels: { open: string; close: string };
    columns: { purpose: string; amount: string };
    rows: readonly { id: string; name: string; detail: string | null; amount: string }[];
    notes: readonly string[];
    sources: readonly SourceLineProps[];
  } | null;
  /** What the person gave and lent their own campaign; no figure where they reported nothing. */
  own: { figures: readonly SetFigure[]; line: string } | null;
  testID: string;
};

const CARDS: ViewStyle = { gap: space.x2 + space.pip };
const LINE: ViewStyle = { marginTop: space.x2 };
// A source line gives back the room under its words: the card after it keeps its distance.
const SOURCES: ViewStyle = { paddingBottom: space.x2 };
// A name may run to several lines: it keeps room over and under it inside its row.
const NAME: ViewStyle = { paddingVertical: space.x2 };
/** The room the amounts keep: a nine-figure sum with its sign, at any text size. */
const AMOUNT_WIDTH = size.target * 3;

function Caption({ text }: { text: string }): JSX.Element {
  return (
    <View style={LINE}>
      <Text role="caption" tone="secondary" selectable={true}>
        {text}
      </Text>
    </View>
  );
}

/**
 * C-CampaignMoney: what a campaign did with its money. What it spent beside what it had left, each
 * with its day; what it was spent on behind a control, as a table of purposes; and the person's own
 * money in the campaign, gifts and loans apart. No amount is added to another here.
 */
export function CampaignMoney({ spent, purposes, own, testID }: CampaignMoneyProps): JSX.Element {
  return (
    <View style={CARDS} testID={testID}>
      {spent === null ? null : (
        <FigureCard>
          <FigureSet figures={spent.figures} />
          {spent.lines.map((line) => (
            <Caption key={line} text={line} />
          ))}
          {spent.source === null ? null : <SourceLine {...spent.source} />}
        </FigureCard>
      )}
      {purposes === null ? null : (
        <Disclosure labels={purposes.labels} icon="coins" testID={`${testID}-purposes`}>
          <Table
            caption={purposes.labels.open}
            columns={[
              { id: 'purpose', header: purposes.columns.purpose },
              {
                id: 'amount',
                header: purposes.columns.amount,
                numeric: true,
                width: AMOUNT_WIDTH,
              },
            ]}
            rows={purposes.rows.map(({ id, name, detail, amount }) => ({
              id,
              cells: {
                purpose: (
                  <View style={NAME}>
                    <Text role="body" selectable={true}>
                      {name}
                    </Text>
                    {detail === null ? null : (
                      <>
                        <WordSpace />
                        <Text role="caption" tone="secondary">
                          {detail}
                        </Text>
                      </>
                    )}
                  </View>
                ),
                amount: { text: amount, about: false },
              },
            }))}
            testID={`${testID}-purposes-table`}
          />
          {purposes.notes.map((note) => (
            <Caption key={note} text={note} />
          ))}
          <View style={SOURCES}>
            {purposes.sources.map((source) => (
              <SourceLine key={source.testID} {...source} />
            ))}
          </View>
        </Disclosure>
      )}
      {own === null ? null : (
        <FigureCard>
          {own.figures.length === 0 ? (
            <Text role="body" selectable={true}>
              {own.line}
            </Text>
          ) : (
            <>
              <FigureSet figures={own.figures} />
              <Caption text={own.line} />
            </>
          )}
        </FigureCard>
      )}
    </View>
  );
}
