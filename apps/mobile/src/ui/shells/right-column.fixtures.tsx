import { View } from 'react-native';

import { FIXTURE_CHROME_STRINGS } from '@/ui/components/__fixtures__/feed-chrome';
import { ActionRow } from '@/ui/components/action-row';
import { DeadlineLedger } from '@/ui/components/deadline-ledger';
import { STATES as LEDGER_STATES } from '@/ui/components/deadline-ledger.fixtures';
import { GetAppCard } from '@/ui/components/get-app-card';
import { STATES as GET_APP_STATES } from '@/ui/components/get-app-card.fixtures';
import { Meter } from '@/ui/components/meter';
import type { InteractionPreviewState } from '@/ui/components/pressable';
import { SectionHeader } from '@/ui/components/section-header';
import { Skeleton } from '@/ui/components/skeleton';
import { SuggestedFollows } from '@/ui/components/suggested-follows';
import { STATES as SUGGESTED_STATES } from '@/ui/components/suggested-follows.fixtures';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';
import type { ColorToken } from '@/ui/tokens';

import type { RightColumnProps } from './right-column';

export const STATES = {
  twoModules: {
    children: (
      <>
        <View>
          <Text role="eyebrow">Deadlines near you</Text>
          <Text role="body">
            County Treasurer, Wren County. Filing closes in 12 days, on Fri, Nov 20.
          </Text>
        </View>
        <View>
          <Text role="eyebrow">People in your races</Text>
          <Text role="body">Carol Wynn holds the office. Dana Okafor is running.</Text>
        </View>
      </>
    ),
  },
  // The action card of an office page: the actions, the day count with its date, the two meters.
  officeActionCard: {
    children: (
      <View style={{ width: size.actionCard, gap: space.x4 }}>
        <ActionRow
          kind="office"
          layout="stacked"
          run={{ state: 'idle' }}
          following={false}
          bookmarked={false}
          onRun={() => undefined}
          onToggleFollow={() => undefined}
          onToggleBookmark={() => undefined}
          itemKey="fixture-office"
          testID="gallery.right-column-office-action-card"
        />
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: space.x2 }}>
          <Text role="numeralTitle">12</Text>
          <Text role="caption" tone="primary">
            closes Fri, Nov 27
          </Text>
        </View>
        <View style={{ gap: space.x3 }}>
          <Meter
            form="page"
            name="Ease"
            score={null}
            phrase={null}
            onPress={() => undefined}
            testID="gallery.right-column-office-action-card-ease"
          />
          <Meter
            form="page"
            name="Impact"
            score={null}
            phrase={null}
            onPress={() => undefined}
            testID="gallery.right-column-office-action-card-impact"
          />
        </View>
      </View>
    ),
  },
  // Home's three modules: the deadlines, the people and, last, the get-the-app card with no head.
  homeModules: {
    children: (
      <>
        <DeadlineLedger
          {...LEDGER_STATES.threeRows}
          testID="gallery.right-column-home-modules-ledger"
        />
        <SuggestedFollows
          {...SUGGESTED_STATES.asideThree}
          testID="gallery.right-column-home-modules-people"
        />
        <GetAppCard {...GET_APP_STATES.card} testID="gallery.right-column-home-modules-get-app" />
      </>
    ),
  },
  // While a module's data loads: its head, then the skeletons of 2 rows. No get-the-app card.
  homeModulesLoading: {
    children: (
      <>
        <View>
          <SectionHeader label={FIXTURE_CHROME_STRINGS.deadlines} />
          <Skeleton shape="row" />
          <Skeleton shape="row" />
        </View>
        <View>
          <SectionHeader label={FIXTURE_CHROME_STRINGS.people} />
          <Skeleton shape="row" />
          <Skeleton shape="row" />
        </View>
      </>
    ),
  },
  // The deadlines failed or there are none: the module draws nothing and leaves no gap.
  homeModulesNoLedger: {
    children: (
      <>
        <DeadlineLedger
          {...LEDGER_STATES.threeRows}
          items={[]}
          testID="gallery.right-column-home-modules-no-ledger-ledger"
        />
        <SuggestedFollows
          {...SUGGESTED_STATES.asideThree}
          testID="gallery.right-column-home-modules-no-ledger-people"
        />
        <GetAppCard
          {...GET_APP_STATES.card}
          testID="gallery.right-column-home-modules-no-ledger-get-app"
        />
      </>
    ),
  },
} as const satisfies Readonly<Record<string, RightColumnProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
