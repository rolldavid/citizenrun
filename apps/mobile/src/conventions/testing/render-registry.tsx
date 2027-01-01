import type { RenderResult } from '@testing-library/react';
import { isValidElement } from 'react';
import type { ReactElement } from 'react';

import { SCREEN_FIXTURES } from '@/features/dev';
import { loadActivityList } from '@/features/activity/components/activity-list-loader';
import { loadExploreChoices } from '@/features/explore/components/explore-choices-loader';
import { loadExploreReady } from '@/features/explore/components/explore-ready-loader';
import { loadCommitteePage } from '@/features/funding/components/committee-page-loader';
import { loadPersonFundingPage } from '@/features/funding/components/person-funding-page-loader';
import { loadChatParts, loadInboxParts } from '@/features/messages/components/ready-parts';
import { loadAuthSheets } from '@/features/auth';
import { loadSealedParts, loadUnlockParts } from '@/features/sealed';
import { loadMethodPage } from '@/features/method/components/method-page-loader';
import { loadOfficePage } from '@/features/office/components/office-page-loader';
import { partBodies } from '@/features/office/components/office-part-bodies-loader';
import { shareMenuCode } from '@/features/safety/components/share-menu-loader';
import { loadOwnProfileReady } from '@/features/profile/components/own-profile-ready-loader';
import { loadPersonPage } from '@/features/profile/components/person-page-loader';
import { loadUserPage } from '@/features/profile/components/user-page-loader';
import { loadPersonRecordPage } from '@/features/record/components/person-record-page-loader';
import { loadRecordActionsPage } from '@/features/record/components/record-actions-page-loader';
import { loadRecordVotesPage } from '@/features/record/components/record-votes-page-loader';
import { loadRecordIssuePage } from '@/features/record/components/record-issue-page-loader';
import { loadRunPlanReady } from '@/features/run/components/run-plan-ready-loader';
import { renderWithProviders, setViewport } from '@/test/render';

/** The phone-sized window every registered fixture is drawn in. */
const COMPACT = [390, 844] as const;

export type RegisteredFixture = {
  screenId: string;
  name: string;
  vm: unknown;
  render: () => RenderResult;
};

/**
 * The view-model a registry element is drawn from: the `vm` prop of the screen view, read through
 * the context provider that fixes the time of a screen's fixtures, when it has one.
 */
function vmOf(element: ReactElement): unknown {
  const props: unknown = element.props;
  if (typeof props !== 'object' || props === null) {
    return undefined;
  }
  if ('vm' in props) {
    return props.vm;
  }
  if ('children' in props && isValidElement(props.children)) {
    return vmOf(props.children);
  }
  return undefined;
}

/**
 * Every fixture registered under these screen ids, in the registry's order, rendered with the
 * providers the registry's ScreenView needs (the same wrapper the capture route uses).
 */
export function registeredFixtures(screenIds: readonly string[]): readonly RegisteredFixture[] {
  return screenIds.flatMap((screenId) => {
    const entry = SCREEN_FIXTURES[screenId];
    if (entry === undefined) {
      throw new Error(`the screen registry has no ${screenId}`);
    }
    return entry.fixtures.map((name): RegisteredFixture => {
      const drawn = entry.render(name);
      if (drawn === null) {
        throw new Error(`${screenId} draws nothing for ${name}`);
      }
      return {
        screenId,
        name,
        vm: vmOf(drawn),
        render: () => {
          setViewport(...COMPACT);
          return renderWithProviders(drawn);
        },
      };
    });
  });
}

/**
 * Loads the code of every page and every ready screen that loads on demand.
 * A test that draws registered fixtures waits for this first, so each case draws the page itself
 * and not its loading blocks. The loaders stay out of the features' indexes, which other routes
 * import, so a test outside a page's feature reaches them here.
 */
export async function loadOnDemandPages(): Promise<void> {
  await Promise.all([
    loadActivityList(),
    loadExploreReady(),
    loadExploreChoices(),
    loadCommitteePage(),
    loadPersonFundingPage(),
    loadInboxParts(),
    loadChatParts(),
    loadSealedParts(),
    loadUnlockParts(),
    loadAuthSheets(),
    loadMethodPage(),
    loadOfficePage(),
    partBodies.load(),
    shareMenuCode.load(),
    loadOwnProfileReady(),
    loadPersonPage(),
    loadUserPage(),
    loadPersonRecordPage(),
    loadRecordActionsPage(),
    loadRecordVotesPage(),
    loadRecordIssuePage(),
    loadRunPlanReady(),
  ]);
}

/** Elements whose data-testid matches, in document order. */
export function byTestIdPattern(root: ParentNode, pattern: RegExp): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[data-testid]')].filter((element) =>
    pattern.test(element.getAttribute('data-testid') ?? ''),
  );
}
