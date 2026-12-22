import { Fragment } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { PersonRow } from '@/ui/components/person-row';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { ROWS } from './office-facts';
import { OfficeFundingPointer } from './office-funding-pointer';
import { OfficePersonDepth } from './office-person-depth';
import { OfficeRecordPointer } from './office-record-pointer';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { PersonRowMenu } from './person-row-menu';
import { candidatePartyOf, presentRunning } from './present-office';
import { RunnerMenu } from './runner-menu';

const NONE: ViewStyle = { paddingVertical: space.x3 };
const SHOW_ALL: ViewStyle = { alignItems: 'flex-start', marginTop: space.x2 };
// The people who say they are running stand apart from the people who filed.
const DECLARED: ViewStyle = { marginTop: space.x4 };
const DECLARED_ROWS: ViewStyle = { ...ROWS, marginTop: space.x2 };

/**
 * Block 15: the people who filed for the office, then the people who say they are running, both
 * counted in the section's head. Every person who filed gets the same row: the name, the status of
 * the filing as a tag, then the party as the race's ballot reads it as a word in a neutral tag
 * (D-944), and one line of facts, and a link to the person's page. A declared runner is
 * a person row like any other, told apart by its tag alone, and a link to the account's page. A
 * person who filed may carry a funding line under the row, the same words for each; a declared
 * runner never does. A signed-in viewer finds a menu at the end of each row, from which the filing
 * match or the declaration is reported; a visitor's rows have none, and keep the tag at the right.
 * Right under a filed person's row, the control that opens their positions on the viewer's issues
 * and the campaign's own links, the same for every candidate who has either (D-943, D-945).
 */
export function OfficeRunning({
  data,
  t,
  ctx,
  stale,
}: OfficeBlockProps & { stale: boolean }): JSX.Element {
  const { report, signedIn } = data;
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
        trailing={
          <Text role="meta" tone="secondary" tabular={true}>
            {running.count}
          </Text>
        }
      />
      {running.rows.length === 0 ? null : (
        <View style={ROWS}>
          {running.rows.map((row, index) => {
            const listed = data.candidates.entries[index];
            const candidacy = listed?.candidacy;
            return (
              // Every row has the same id: the filing is what tells one from the next.
              <Fragment key={candidacy?.id ?? index}>
                <PersonRow {...row} />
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
                <OfficeRecordPointer item={candidacy} slug={candidacy?.person.slug} t={t} />
                <OfficeFundingPointer item={candidacy} slug={candidacy?.person.slug} t={t} />
              </Fragment>
            );
          })}
        </View>
      )}
      {running.none === null ? null : (
        <View style={NONE}>
          <Text role="body">{running.none}</Text>
        </View>
      )}
      {running.showAll === null ? null : (
        <View style={SHOW_ALL}>
          <Button variant="quiet" {...running.showAll} />
        </View>
      )}
      {declared === null ? null : (
        <View style={DECLARED}>
          {/* The one view that holds everything a person only says of themselves. */}
          <View testID={OFFICE_TEST_IDS.declaredRunners}>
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
