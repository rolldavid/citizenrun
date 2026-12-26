import { useState } from 'react';
import type { JSX, ReactElement } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { ChoiceControl } from '@/ui/components/choice-control';
import { Link } from '@/ui/components/link';
import { MoreRows, QUIET_FOCUS, useFirstRows } from '@/ui/components/more-rows';
import type { WebFocusProps } from '@/ui/components/more-rows';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLine } from '@/ui/components/source-line';
import { Table } from '@/ui/components/table';
import { Text } from '@/ui/components/text';
import { WordSpace } from '@/ui/components/word-space';
import type { CommitteePresentation } from '@/ui/present/present-committee';
import { size, space } from '@/ui/tokens';

import { COMMITTEE_TEST_IDS } from './funding-ids';
import { MoneySources } from './money-sources';

const UNDER: ViewStyle = { marginTop: space.x4 };
const GROUPS: ViewStyle = { gap: space.x6 };
const GROUP: ViewStyle = { gap: space.x2 };
const CELL_LINK: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
/** A name may run to several lines: it keeps room over and under it inside its row. */
const CELL: ViewStyle = { paddingVertical: space.x2 };
const CELL_LINE = { role: 'body' } as const;
/** The room of a column of years, at any text size. */
const YEAR_WIDTH = size.target + space.x6;

type Sources = NonNullable<CommitteePresentation['sources']>;

/** Where the committee's money comes from, one period at a time, the newest first. */
export function CommitteeSources({ sources }: { sources: Sources }): JSX.Element | null {
  const [chosen, setChosen] = useState<string | null>(null);
  const period = sources.periods.find(({ value }) => value === chosen) ?? sources.periods[0];
  return period === undefined ? null : (
    <View>
      <MoneySources
        // A control opened in one period stands closed in the next.
        key={period.value}
        {...period.view}
        section={true}
        choice={
          sources.periods.length < 2 ? null : (
            <ChoiceControl
              label={sources.label}
              value={period.value}
              options={sources.periods}
              onChange={setChosen}
              testID={COMMITTEE_TEST_IDS.sourcesPeriod}
            />
          )
        }
      />
    </View>
  );
}

/** Whose campaign committee it is, in the place of the sources, and the way to that person's funding. */
export function CommitteeCampaign({
  campaign,
}: {
  campaign: NonNullable<CommitteePresentation['campaign']>;
}): JSX.Element {
  return (
    <View testID={COMMITTEE_TEST_IDS.campaign}>
      <SectionHeader label={campaign.title} />
      <Text role="body">{campaign.line}</Text>
      <Link
        href={campaign.link.href}
        row={CELL_LINK}
        line={CELL_LINE}
        testID={COMMITTEE_TEST_IDS.campaignLink}
      >
        {campaign.link.text}
      </Link>
    </View>
  );
}

/** The committees it sent money to: the first rows, then more when asked for. */
export function CommitteeTransfers({
  transfers,
}: {
  transfers: NonNullable<CommitteePresentation['transfers']>;
}): JSX.Element {
  const { shown, landing, landingRef, onMore } = useFirstRows(transfers.rows.length);
  const focusable: WebFocusProps = { tabIndex: -1 };
  return (
    <View>
      <SectionHeader label={transfers.title} />
      <Table
        caption={transfers.caption}
        columns={transfers.columns}
        rows={transfers.rows.slice(0, shown).map((row, index) => {
          const { href } = row.to;
          // The other committee's name stands whole, as a link where it has a page.
          const to: ReactElement =
            href === null ? (
              <Text role="body">{row.to.label}</Text>
            ) : (
              <Link
                href={href}
                row={CELL_LINK}
                line={CELL_LINE}
                testID={`${COMMITTEE_TEST_IDS.transferLink}-${String(index)}`}
              >
                {row.to.label}
              </Link>
            );
          // Under the name, so a long name has the room of two columns on a phone.
          const period = (
            <>
              <WordSpace />
              <Text role="caption" tone="secondary">
                {row.period}
              </Text>
            </>
          );
          return {
            id: row.id,
            cells: {
              to:
                landing === index ? (
                  <View ref={landingRef} style={[CELL, QUIET_FOCUS]} {...focusable}>
                    {to}
                    {period}
                  </View>
                ) : (
                  <View style={CELL}>
                    {to}
                    {period}
                  </View>
                ),
              amount: { text: row.amount, about: false },
            },
          };
        })}
        testID={COMMITTEE_TEST_IDS.transfers}
      />
      <MoreRows
        label={transfers.more.label}
        accessibilityLabel={transfers.more.said}
        onMore={onMore}
        testID={`${COMMITTEE_TEST_IDS.transfers}-more`}
      />
    </View>
  );
}

/**
 * What the committee's organization reported to a state about its lobbying: the pay and the
 * expenses of each year in columns of their own, never added here. It names no lobbyist and nobody
 * who was lobbied.
 */
export function CommitteeLobbying({
  lobbying,
}: {
  lobbying: NonNullable<CommitteePresentation['lobbying']>;
}): JSX.Element {
  return (
    <View testID={COMMITTEE_TEST_IDS.lobbying}>
      <SectionHeader label={lobbying.title} />
      <View style={[UNDER, GROUPS]}>
        {lobbying.employers.map((employer, at) => {
          const testID = `${COMMITTEE_TEST_IDS.lobbying}-${String(at)}`;
          return (
            <View key={employer.caption} style={GROUP} testID={testID}>
              <Text role="body">{employer.caption}</Text>
              <Table
                caption={employer.caption}
                columns={[
                  { id: 'year', header: lobbying.columns.year, width: YEAR_WIDTH },
                  { id: 'pay', header: lobbying.columns.pay, numeric: true },
                  { id: 'expenses', header: lobbying.columns.expenses, numeric: true },
                ]}
                rows={employer.rows}
                testID={`${testID}-table`}
              />
              {employer.notes.map((note) => (
                <Text key={note} role="caption" tone="secondary">
                  {note}
                </Text>
              ))}
              <View>
                {employer.sources.map((source) => (
                  <SourceLine key={source.url} {...source} />
                ))}
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}
