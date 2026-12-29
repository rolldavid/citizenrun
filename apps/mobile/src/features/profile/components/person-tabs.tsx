import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { personTabsOf } from '@/features/profile/view-models/person-tabs';
import type { PersonTab } from '@/features/profile/view-models/person-tabs';
import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import { Tabs } from '@/ui/components/tabs';
import { Text } from '@/ui/components/text';
import { radius, size, space } from '@/ui/tokens';

import { PERSON_TEST_IDS } from './person-test-ids';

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

/** The posts at hand, on their tab: they may come after the page opened on another. */
function postCount({ posts }: PersonReadyData): { count: number; countIsPart: boolean } | null {
  return posts === null ? null : { count: posts.items.length, countIsPart: posts.status !== 'end' };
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
  href,
  testID,
}: {
  word: string;
  href: string;
  testID: string;
}): JSX.Element {
  return (
    <Pressable
      role="link"
      href={href}
      label={word}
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
 * for every person, whatever they hold, and the arrow keys never leave the page. Its word is the
 * profile's own: the catalogs of those screens load with them, and nothing here reads one.
 */
export function PersonTabs({
  data,
  active,
  onChange,
  t,
}: {
  data: PersonReadyData;
  /** Null until the page knows which tab it opens on: every one can be pressed and none is marked. */
  active: PersonTab | null;
  onChange: (tab: PersonTab) => void;
  t: TFunction;
}): JSX.Element | null {
  const { record, funding, soliciting } = data;
  const tabs = personTabsOf(data);
  const entries = soliciting && (record !== null || funding !== null);
  // One section alone is the page: there is nothing to choose.
  if (tabs.length === 1 && !entries) {
    return null;
  }
  return (
    <View style={ROW}>
      <View style={TABS}>
        <Tabs
          tabs={tabs.map((id) => ({
            id,
            label: tabLabel(id, t),
            ...(id === 'posts' ? postCount(data) : null),
          }))}
          active={active ?? ''}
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
          href={record.href}
          testID={PERSON_TEST_IDS.recordEntry}
        />
      )}
      {!soliciting || funding === null ? null : (
        <Entry
          word={tabLabel('funding', t)}
          href={funding.href}
          testID={PERSON_TEST_IDS.fundingEntry}
        />
      )}
    </View>
  );
}
