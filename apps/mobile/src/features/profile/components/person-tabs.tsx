import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useFundingParts } from '@/features/profile/components/funding-parts';
import { useRecordParts } from '@/features/profile/components/record-parts';
import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import { Tabs } from '@/ui/components/tabs';
import { Text } from '@/ui/components/text';
import { radius, size, space } from '@/ui/tokens';

import { PERSON_TEST_IDS } from './person-test-ids';

export type PersonTab = 'posts' | 'record' | 'funding' | 'filings';

// The tabs, then the ways to the screens beside them; a row too full for a phone takes a second line.
const ROW: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x1,
  paddingTop: space.x4,
  paddingBottom: space.x3,
};
const TABS: ViewStyle = { maxWidth: '100%' };
// As a tab is drawn, with the mark of a way to another screen.
const ENTRY: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x1,
  minHeight: size.target,
  paddingHorizontal: space.x3,
};

/** The page's sections, in order: Record and Funding only where they stand on this screen. */
export function personTabsOf(data: PersonReadyData): readonly PersonTab[] {
  return [
    'posts',
    ...(data.record !== null && data.record.section !== null ? (['record'] as const) : []),
    ...(data.funding !== null && data.funding.section !== null ? (['funding'] as const) : []),
    'filings',
  ];
}

function tabLabel(tab: PersonTab, t: TFunction): string {
  switch (tab) {
    case 'posts':
      return t('profile:person.tabPosts');
    case 'record':
      return t('profile:person.tabRecord');
    case 'funding':
      return t('profile:person.tabFunding');
    case 'filings':
      return t('profile:person.tabFilings');
  }
}

/** Record or Funding on a screen of its own: a link in the row of tabs, and never one of them. */
function Entry({
  word,
  said,
  href,
  testID,
}: {
  word: string;
  /** The word and what the screen holds; the word alone until its catalog has loaded. */
  said: string;
  href: string;
  testID: string;
}): JSX.Element {
  return (
    <Pressable
      role="link"
      href={href}
      label={said}
      radius={radius.full}
      hover="fill"
      testID={testID}
    >
      <View style={ENTRY}>
        <Text role="label" tone="secondary">
          {word}
        </Text>
        <Icon name="chevronRight" size="small" tone="secondary" />
      </View>
    </Pressable>
  );
}

/**
 * The sections of a person's page as C-Tabs. Where the page asks for help for the person, Record and
 * Funding stand on screens of their own (D-948), so each is a link after the tabs: it reads the same
 * for every person, whatever they hold, and the arrow keys never leave the page.
 */
export function PersonTabs({
  data,
  active,
  onChange,
  t,
}: {
  data: PersonReadyData;
  active: PersonTab;
  onChange: (tab: PersonTab) => void;
  t: TFunction;
}): JSX.Element {
  const { record, funding, soliciting } = data;
  const recordParts = useRecordParts(record !== null);
  const fundingParts = useFundingParts(funding !== null);
  const tabs = personTabsOf(data);
  const said = (title: string, subtitle: string): string => `${title}. ${subtitle}`;
  return (
    <View style={ROW}>
      <View style={TABS}>
        <Tabs
          tabs={tabs.map((id) => ({ id, label: tabLabel(id, t) }))}
          active={active}
          onChange={(id) => {
            const next = tabs.find((tab) => tab === id);
            if (next !== undefined) onChange(next);
          }}
          label={t('profile:tabs.sections')}
          testID={PERSON_TEST_IDS.tab}
        />
      </View>
      {!soliciting || record === null ? null : (
        <Entry
          word={tabLabel('record', t)}
          said={
            recordParts === null
              ? tabLabel('record', t)
              : said(t('record:ui.entry.title'), t('record:ui.entry.subtitle'))
          }
          href={record.href}
          testID={PERSON_TEST_IDS.recordEntry}
        />
      )}
      {!soliciting || funding === null ? null : (
        <Entry
          word={tabLabel('funding', t)}
          said={
            fundingParts === null
              ? tabLabel('funding', t)
              : said(t('funding:ui.entry.title'), t('funding:ui.entry.subtitle'))
          }
          href={funding.href}
          testID={PERSON_TEST_IDS.fundingEntry}
        />
      )}
    </View>
  );
}
