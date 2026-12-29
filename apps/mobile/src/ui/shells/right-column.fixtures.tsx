import type { JSX } from 'react';
import { View } from 'react-native';

import { ActionRow } from '@/ui/components/action-row';
import { GetAppCard } from '@/ui/components/get-app-card';
import { STATES as GET_APP_STATES } from '@/ui/components/get-app-card.fixtures';
import { Meter } from '@/ui/components/meter';
import type { InteractionPreviewState } from '@/ui/components/pressable';
import { SectionHeader } from '@/ui/components/section-header';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';
import type { ColorToken } from '@/ui/tokens';

import type { RightColumnProps } from './right-column';

const DATES = 'Dates in the county';
const PEOPLE = 'People in office';

/** A module as a page gives it: a head over its rows. With no rows it draws nothing. */
function Module({
  label,
  rows,
  testID,
}: {
  label: string;
  rows: readonly string[];
  testID: string;
}): JSX.Element | null {
  return rows.length === 0 ? null : (
    <View testID={testID}>
      <SectionHeader label={label} />
      {rows.map((row) => (
        <Text key={row} role="body">
          {row}
        </Text>
      ))}
    </View>
  );
}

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
            Closes Fri, Nov 27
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
  // Three modules: two with a head and, last, the get-the-app card, which has none.
  threeModules: {
    children: (
      <>
        <Module
          label={DATES}
          rows={['City Council Ward 3', 'County Treasurer']}
          testID="gallery.right-column-three-modules-dates"
        />
        <Module
          label={PEOPLE}
          rows={['Dana Okafor', 'Luis Marrero']}
          testID="gallery.right-column-three-modules-people"
        />
        <GetAppCard {...GET_APP_STATES.card} testID="gallery.right-column-three-modules-get-app" />
      </>
    ),
  },
  // While a module's data loads: its head, then the skeletons of 2 rows. No get-the-app card.
  modulesLoading: {
    children: (
      <>
        {[DATES, PEOPLE].map((label) => (
          <View key={label}>
            <SectionHeader label={label} />
            <Skeleton shape="row" />
            <Skeleton shape="row" />
          </View>
        ))}
      </>
    ),
  },
  // A module with no rows draws nothing and leaves no gap.
  emptyModule: {
    children: (
      <>
        <Module label={DATES} rows={[]} testID="gallery.right-column-empty-module-dates" />
        <Module
          label={PEOPLE}
          rows={['Dana Okafor', 'Luis Marrero']}
          testID="gallery.right-column-empty-module-people"
        />
        <GetAppCard {...GET_APP_STATES.card} testID="gallery.right-column-empty-module-get-app" />
      </>
    ),
  },
} as const satisfies Readonly<Record<string, RightColumnProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
