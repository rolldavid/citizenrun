import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { PersonRow } from '@/ui/components/person-row';
import { SectionHeader } from '@/ui/components/section-header';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';
import { noSnippet } from '@/ui/web-attrs';

import type { OfficeBlockProps } from './office-block';
import { ROWS } from './office-facts';
import { OFFICE_TEST_IDS } from './office-test-ids';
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
 * Who is running: the people who filed for the office, then the people who say they are running, both
 * counted in the section's head. Every person who filed gets the same row: the name, and under it how
 * far the filing got and the party in words. A declared runner is a person row told apart by its tag
 * alone, and a link to the account's page; a signed-in viewer finds at its end the menu the
 * declaration is reported from. While the page shows the data it came with, the people who say they
 * are running are not known yet: the head carries no count and loading rows stand in their place.
 * Where nobody is on file, one line says that no candidate is listed yet, and not that nobody runs.
 * Everything a person only says of themselves is in one view that search engines are told not to
 * quote (INV-19).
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
      {!userContentPending && running.rows.length === 0 && declared === null ? (
        <Text role="body" tone="secondary" testID={OFFICE_TEST_IDS.candidatesNotListed}>
          {t('office:running.notListed')}
        </Text>
      ) : null}
      {running.rows.length === 0 ? null : (
        <View style={ROWS}>
          {running.rows.map((row, index) => (
            // Every row has the same id: the filing is what tells one from the next.
            <PersonRow key={data.candidates.entries[index]?.candidacy.id ?? index} {...row} />
          ))}
        </View>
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
