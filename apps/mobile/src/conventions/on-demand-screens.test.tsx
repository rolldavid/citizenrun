import { act, fireEvent, screen } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { ExploreScreenView } from '@/features/explore/screens/explore-screen';
import { exploreGrid } from '@/features/explore/view-models/explore.fixtures';
import { ActivityScreenView } from '@/features/activity/screens/activity-screen';
import { activityMixed } from '@/features/activity/view-models/activity.fixtures';
import { OwnProfileScreenView } from '@/features/profile/screens/own-profile-screen';
import { ownProfileRunning } from '@/features/profile/view-models/own-profile.fixtures';
import { InboxScreenView } from '@/features/messages/screens/inbox-screen';
import { inboxReady } from '@/features/messages/view-models/inbox.fixtures';
import { ThreadScreenView } from '@/features/messages/screens/thread-screen';
import { threadActive } from '@/features/messages/view-models/thread.fixtures';
import { RunPlanScreenView } from '@/features/run/screens/run-plan-screen';
import { runPlanOpen } from '@/features/run/view-models/run-plan.fixtures';
import { PersonFundingScreenView } from '@/features/funding/screens/person-funding-screen';
import { personFundingReady } from '@/features/funding/view-models/person-funding.fixtures';
import { CommitteeScreenView } from '@/features/funding/screens/committee-screen';
import { committeeReady } from '@/features/funding/view-models/committee.fixtures';
import { PersonRecordScreenView } from '@/features/record/screens/person-record-screen';
import { personRecordReady } from '@/features/record/view-models/person-record.fixtures';
import { RecordIssueScreenView } from '@/features/record/screens/record-issue-screen';
import { recordIssueDirected } from '@/features/record/view-models/record-issue.fixtures';
import { RecordActionsScreenView } from '@/features/record/screens/record-actions-screen';
import { recordActionsReady } from '@/features/record/view-models/record-actions.fixtures';
import { RecordVotesScreenView } from '@/features/record/screens/record-votes-screen';
import { recordVotesReady } from '@/features/record/view-models/record-votes.fixtures';
import { HowWeCountScreenView } from '@/features/method/screens/how-we-count-screen';
import { howWeCountFull } from '@/features/method/view-models/how-we-count.fixtures';
import { CreateScreenView } from '@/features/post/screens/create-screen';
import { createDetails } from '@/features/post/view-models/create.fixtures';
import { renderWithProviders, setViewport } from '@/test/render';

// The fetches of what the screens draw their loaded content with, held by the test: each waits
// until `settle` is called, then arrives or fails as `fails` says.
const fetching = vi.hoisted(() => {
  const state = {
    fails: false,
    asked: new Map<string, number>(),
    waiting: Promise.resolve(),
    settle: (): void => undefined,
    hold(): void {
      state.waiting = new Promise<void>((resolve) => {
        state.settle = resolve;
      });
    },
    async arrive(name: string): Promise<void> {
      state.asked.set(name, (state.asked.get(name) ?? 0) + 1);
      await state.waiting;
      if (state.fails) {
        throw new Error('the code of the screen did not arrive');
      }
    },
  };
  return state;
});

/** Drawn in the place of a screen's loaded content. */
function StandIn(): ReactElement {
  return createElement('div', { 'data-testid': 'stand-in' });
}
/** Drawn in the place of what stands beside it. */
function Nothing(): null {
  return null;
}

vi.mock('@/features/explore/components/explore-ready', async () => {
  await fetching.arrive('explore');
  return { ExploreReady: StandIn };
});
vi.mock('@/features/activity/components/activity-list', async () => {
  await fetching.arrive('activity');
  return { ActivityList: StandIn };
});
vi.mock('@/features/profile/components/own-profile-ready', async () => {
  await fetching.arrive('profile');
  return { ProfileReady: StandIn };
});
vi.mock('@/features/messages/screens/inbox-parts', async () => {
  await fetching.arrive('inbox');
  return { ReadyBox: StandIn, ConnectedListPane: Nothing, NewChat: Nothing };
});
vi.mock('@/features/messages/screens/chat-parts', async () => {
  await fetching.arrive('thread');
  return { ReadyThread: StandIn, ReadyRoom: Nothing, GroupInfo: Nothing };
});
vi.mock('@/features/run/components/run-plan-ready', async () => {
  await fetching.arrive('run');
  return {
    CalendarBlock: Nothing,
    FiledSurveyDialog: Nothing,
    NotRunning: Nothing,
    calendarIsAside: () => false,
    RunPlanContent: StandIn,
  };
});
vi.mock('@/features/funding/components/person-funding-page', async () => {
  await fetching.arrive('funding');
  return { PersonFundingPage: StandIn };
});
vi.mock('@/features/funding/components/committee-page', async () => {
  await fetching.arrive('committee');
  return { CommitteePage: StandIn };
});
vi.mock('@/features/record/components/person-record-page', async () => {
  await fetching.arrive('record');
  return { PersonRecordPage: StandIn };
});
vi.mock('@/features/record/components/record-issue-page', async () => {
  await fetching.arrive('votes');
  return { RecordIssuePage: StandIn };
});
vi.mock('@/features/record/components/record-actions-page', async () => {
  await fetching.arrive('actions');
  return { RecordActionsPage: StandIn };
});
vi.mock('@/features/record/components/record-votes-page', async () => {
  await fetching.arrive('all-votes');
  return { RecordVotesPage: StandIn };
});
vi.mock('@/features/method/components/method-page', async () => {
  await fetching.arrive('method');
  return { MethodPage: StandIn };
});
vi.mock('@/features/post/components/studio/create-studio', async () => {
  await fetching.arrive('create');
  return { CreateStudio: StandIn };
});

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const COMPACT = [390, 844] as const;
const STAND_IN = 'stand-in';

const SCREENS: readonly { name: string; draw: () => ReactElement; retry: string }[] = [
  { name: 'explore', draw: () => <ExploreScreenView vm={exploreGrid} />, retry: 'explore.retry' },
  {
    name: 'activity',
    draw: () => <ActivityScreenView vm={activityMixed} />,
    retry: 'activity.retry',
  },
  {
    name: 'profile',
    draw: () => <OwnProfileScreenView vm={ownProfileRunning} />,
    retry: 'profile.retry',
  },
  { name: 'inbox', draw: () => <InboxScreenView vm={inboxReady} />, retry: 'messages.retry' },
  {
    name: 'thread',
    draw: () => <ThreadScreenView vm={threadActive} />,
    retry: 'messages.thread-retry',
  },
  { name: 'run', draw: () => <RunPlanScreenView vm={runPlanOpen} />, retry: 'run.retry' },
  {
    name: 'funding',
    draw: () => <PersonFundingScreenView vm={personFundingReady} />,
    retry: 'funding.screen-retry',
  },
  {
    name: 'committee',
    draw: () => <CommitteeScreenView vm={committeeReady} />,
    retry: 'committee.screen-retry',
  },
  {
    name: 'record',
    draw: () => <PersonRecordScreenView vm={personRecordReady} />,
    retry: 'record.screen-retry',
  },
  {
    name: 'votes',
    draw: () => <RecordIssueScreenView vm={recordIssueDirected} />,
    retry: 'record.issue-retry',
  },
  {
    name: 'actions',
    draw: () => <RecordActionsScreenView vm={recordActionsReady} />,
    retry: 'actions.retry',
  },
  {
    name: 'all-votes',
    draw: () => <RecordVotesScreenView vm={recordVotesReady} />,
    retry: 'votes.retry',
  },
  {
    name: 'method',
    draw: () => <HowWeCountScreenView vm={howWeCountFull} />,
    retry: 'method.screen-retry',
  },
  {
    name: 'create',
    draw: () => <CreateScreenView vm={createDetails} />,
    retry: 'post.studio-retry',
  },
];

/** Loading blocks where the content will stand: something is busy, and there is nothing to retry. */
function expectLoadingBlocks(retry: string): void {
  expect(screen.getAllByRole('progressbar').length).toBeGreaterThan(0);
  expect(screen.queryByTestId(STAND_IN)).toBeNull();
  expect(screen.queryByTestId(retry)).toBeNull();
}

async function settle(): Promise<void> {
  await act(async () => {
    fetching.settle();
    await Promise.resolve();
  });
}

describe('a screen whose data has answered before the code that draws it', () => {
  // One case a screen, in the order a visit takes: the parts are kept for the life of the app once
  // they have arrived, so a second case would start with them.
  it.each(SCREENS)(
    '$name keeps its loading blocks, says when the code cannot be fetched, and draws after another try',
    async ({ name, draw, retry }) => {
      setViewport(...COMPACT);
      fetching.fails = true;
      fetching.hold();
      renderWithProviders(draw());
      expectLoadingBlocks(retry);
      await vi.waitFor(() => {
        expect(fetching.asked.get(name)).toBe(1);
      });

      await settle();
      expect(await screen.findByTestId(retry)).toBeTruthy();
      expect(screen.getByRole('heading', { name: "This didn't load." })).toBeTruthy();
      expect(screen.getByText('Something went wrong. Try again.')).toBeTruthy();
      expect(screen.queryByTestId(STAND_IN)).toBeNull();

      fetching.fails = false;
      fetching.hold();
      fireEvent.click(screen.getByTestId(retry));
      await vi.waitFor(() => {
        expect(fetching.asked.get(name)).toBe(2);
      });
      expectLoadingBlocks(retry);

      await settle();
      expect((await screen.findAllByTestId(STAND_IN)).length).toBeGreaterThan(0);
      expect(screen.queryByTestId(retry)).toBeNull();
    },
  );
});
