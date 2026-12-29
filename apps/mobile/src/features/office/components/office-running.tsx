import { Fragment } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { TrackRecordBlock } from '@/features/track-record';
import { raceCampaignsOf, trackRecordOf } from '@/lib/view-models/listed-money';
import { Button } from '@/ui/components/button';
import { GroupCard } from '@/ui/components/group-card';
import { PersonRow } from '@/ui/components/person-row';
import { SectionHeader } from '@/ui/components/section-header';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';
import { noSnippet } from '@/ui/web-attrs';

import { ROWS } from './office-facts';
import { OfficeFundingPointer } from './office-funding-pointer';
import { OfficePersonDepth } from './office-person-depth';
import { OfficeRecordPointer } from './office-record-pointer';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { PersonRowMenu } from './person-row-menu';
import { candidatePartyOf, presentRunning } from './present-office';
import { RunnerMenu } from './runner-menu';

const SHOW_ALL: ViewStyle = { alignItems: 'flex-start', marginTop: space.x2 };
// The people who say they are running stand apart from the people who filed.
const DECLARED: ViewStyle = { marginTop: space.x4 };
const DECLARED_ROWS: ViewStyle = { ...ROWS, marginTop: space.x2 };

/** Out of a screen reader's way: the loading row after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/**
 * Block 15: the people who filed for the office, then the people who say they are running, both
 * counted in the section's head. Every person who filed gets the same row: the name, the status of
 * the filing as a tag, then the party as the race's ballot reads it as a word in a neutral tag
 * (D-944), and one line of facts, and a link to the person's page. A declared runner is
 * a person row like any other, told apart by its tag alone, and a link to the account's page. A
 * person who filed may carry a funding line under the row, the same words for each; a declared
 * runner never does. A signed-in viewer finds a menu at the end of each row, from which the filing
 * match or the declaration is reported; a visitor's rows have none, and keep the tag at the right.
 * Right under a filed person's row stand their votes and money, the same two figures for everyone
 * (INV-76); the money is left out of every row where the block of the race's campaign money stands
 * below. Then the control that opens their positions on the viewer's issues
 * and the campaign's own links, the same for every candidate who has either (D-943, D-945).
 * While the page shows the data it came with, the people who say they are running are not known
 * yet: the head carries no count and loading rows stand in their place. Everything a person only
 * says of themselves is in one view that search engines are told not to quote (INV-19).
 */
export function OfficeRunning({
  data,
  t,
  ctx,
  stale,
}: OfficeBlockProps & { stale: boolean }): JSX.Element {
  const { report, signedIn, userContentPending } = data;
  const running = presentRunning(
    data.candidates,
    data.declaredRunners,
    t,
    ctx,
    (candidacy) =>
      signedIn ? (
        <PersonRowMenu
          name={candidacy.person.name}
          stale={stale}
          onReport={() => {
            report.onOpen({ type: 'candidacy', id: candidacy.id });
          }}
          testID={OFFICE_TEST_IDS.candidateMenu}
        />
      ) : null,
    candidatePartyOf(data.office, data.depth),
  );
  const { declared } = running;
  // The block of everyone's campaign money right below says it for the whole race.
  const moneyBelow = raceCampaignsOf(data.office) !== null;
  /** The menu of the declared runner at `index`; none for a visitor. */
  const menuOf = (index: number): JSX.Element | null => {
    const declaration = data.declaredRunners.entries[index]?.declaration;
    if (!signedIn || declaration === undefined) {
      return null;
    }
    return (
      <RunnerMenu
        handle={declaration.user.handle}
        stale={stale}
        onReport={() => {
          report.onOpen({ type: 'declaration', id: declaration.id });
        }}
        t={t}
      />
    );
  };
  return (
    <View>
      <SectionHeader
        label={t('office:section.running')}
        // The count takes in the people who say they are running: none is drawn before they are
        // known, nor where the words under it say that there is nobody.
        {...(userContentPending || data.candidates.total + data.declaredRunners.total === 0
          ? {}
          : {
              trailing: (
                <Text role="meta" tone="secondary" tabular={true}>
                  {running.count}
                </Text>
              ),
            })}
      />
      {running.rows.length === 0 ? null : (
        <View style={ROWS}>
          {running.rows.map((row, index) => {
            const listed = data.candidates.entries[index];
            const candidacy = listed?.candidacy;
            const record = candidacy === undefined ? null : trackRecordOf(candidacy);
            const figures = record !== null && (!moneyBelow || record.votes !== null);
            return (
              // Every row has the same id: the filing is what tells one from the next.
              <Fragment key={candidacy?.id ?? index}>
                <PersonRow {...row} />
                {candidacy === undefined ? null : (
                  <TrackRecordBlock
                    row={candidacy}
                    name={candidacy.person.name}
                    ctx={ctx}
                    form="row"
                    votesOnly={moneyBelow}
                    testID={OFFICE_TEST_IDS.trackRecord}
                  />
                )}
                {listed === undefined ? null : (
                  <OfficePersonDepth
                    data={data}
                    t={t}
                    ctx={ctx}
                    // The rows are counted from the first holder on, then the candidates.
                    index={data.officeholders.length + index}
                    person={listed.candidacy.person}
                    href={listed.entry.href}
                    candidacyId={listed.candidacy.id}
                  />
                )}
                <OfficeRecordPointer
                  item={candidacy}
                  slug={candidacy?.person.slug}
                  underFigures={figures}
                  t={t}
                />
                {moneyBelow ? null : (
                  <OfficeFundingPointer
                    item={candidacy}
                    slug={candidacy?.person.slug}
                    underFigures={figures}
                    t={t}
                  />
                )}
              </Fragment>
            );
          })}
        </View>
      )}
      {running.none === null ? null : (
        <GroupCard>
          <Text role="body">{running.none}</Text>
        </GroupCard>
      )}
      {running.showAll === null ? null : (
        <View style={SHOW_ALL}>
          <Button variant="quiet" {...running.showAll} />
        </View>
      )}
      {userContentPending ? (
        <View style={DECLARED}>
          <View testID={OFFICE_TEST_IDS.declaredRunners} {...noSnippet()}>
            <Text role="caption" tone="secondary">
              {t('office:running.says')}
            </Text>
            <View style={DECLARED_ROWS}>
              <Skeleton shape="row" />
              <View {...QUIET}>
                <Skeleton shape="row" />
              </View>
            </View>
          </View>
        </View>
      ) : declared === null ? null : (
        <View style={DECLARED}>
          {/* The one view that holds everything a person only says of themselves. */}
          <View testID={OFFICE_TEST_IDS.declaredRunners} {...noSnippet()}>
            <Text role="caption" tone="secondary">
              {declared.head}
            </Text>
            <View style={DECLARED_ROWS}>
              {declared.rows.map((row, index) => (
                <PersonRow key={row.testID} {...row} action={menuOf(index)} />
              ))}
            </View>
            {declared.showAll === null ? null : (
              <View style={SHOW_ALL}>
                <Button variant="quiet" {...declared.showAll} />
              </View>
            )}
          </View>
        </View>
      )}
    </View>
  );
}
