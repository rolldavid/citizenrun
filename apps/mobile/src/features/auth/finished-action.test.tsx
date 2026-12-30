import { getGetOfficeQueryKey } from '@citizenrun/shared/api';
import type { ErrorCode } from '@citizenrun/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  pendingActionResult,
  resetPendingAction,
  setPendingActionResult,
} from '@/lib/pending-action';
import type { PendingAction } from '@/lib/pending-action';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { fixtureUserProfile } from '@/lib/view-models/__fixtures__/social';
import { queryClient } from '@/platform/query-client';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderWithProviders } from '@/test/render';
import { ToastHost } from '@/ui/components/toast';

import { FinishedActionSlot } from './screens/finished-action-slot';

vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
// The packages name their CommonJS builds as `main`, which load the phone files; the module builds are
// the ones that run on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const OFFICE = fixtureOfficeSummary();
const USER = fixtureUserProfile();
const AT = { officeId: OFFICE.id, slug: OFFICE.slug };
const RUN: PendingAction = { kind: 'run', ...AT };
const DONE = 'auth.action-finished';
const UNFINISHED = 'auth.action-unfinished';

let stub: ApiStub;

// The toast is loaded on demand: a slow computer must not spend a test's wait on it.
beforeAll(async () => {
  await import('./screens/finished-action-toast');
});

beforeEach(() => {
  stub = installApiStub([]);
  configureTestApiClient();
  queryClient.get().setQueryData(getGetOfficeQueryKey(OFFICE.slug), OFFICE);
  renderWithProviders(
    <QueryClientProvider client={queryClient.get()}>
      <ToastHost>
        <FinishedActionSlot />
      </ToastHost>
    </QueryClientProvider>,
  );
});

afterEach(() => {
  act(() => {
    resetPendingAction();
  });
  vi.unstubAllGlobals();
});

function end(action: PendingAction, errorCode: ErrorCode | null = null): void {
  act(() => {
    setPendingActionResult({
      action,
      status: errorCode === null ? 'done' : 'failed',
      errorCode,
      onRetry: vi.fn(),
      onDismiss: () => {
        setPendingActionResult(null);
      },
    });
  });
}

/** The one line said for a press that ended this way. */
async function said(testID: string, words: string): Promise<void> {
  await waitFor(() => {
    expect(screen.getByTestId(testID).textContent).toContain(words);
  });
  // It is said once.
  expect(pendingActionResult()).toBeNull();
}

describe('FinishedActionSlot', () => {
  it('says what was done, by name', async () => {
    expect(screen.queryByTestId(DONE)).toBeNull();
    end(RUN);
    await said(DONE, `Run plan started for ${OFFICE.title}. Only you can see it.`);
    end({ kind: 'follow_office', ...AT });
    await said(DONE, `You follow ${OFFICE.title}.`);
    end({ kind: 'bookmark_office', ...AT });
    await said(DONE, 'Saved to your bookmarks.');
    end({ kind: 'like_issue', issueId: 'schools' });
    await said(DONE, 'Issue saved. Its offices come first now.');
  });

  it('waits for a name that is still being read, and says it plainly where it cannot be read', async () => {
    const follow: PendingAction = { kind: 'follow_user', userId: USER.id, handle: USER.handle };
    stub.use([{ method: 'GET', path: `/v1/users/${USER.handle}`, reply: json(200, USER) }]);
    end(follow);
    await said(DONE, `You follow ${String(USER.name)}.`);
    end({ ...follow, kind: 'help' });
    await said(DONE, `You offered to help ${String(USER.name)}.`);
    queryClient.get().clear();
    stub.use([
      {
        method: 'GET',
        path: `/v1/offices/${OFFICE.slug}`,
        reply: apiError(503, 'unavailable'),
      },
    ]);
    end(RUN);
    await said(DONE, 'Run plan started. Only you can see it.');
  });

  it('says what did not finish, and why', async () => {
    end(RUN, 'rate_limited');
    await said(UNFINISHED, `“Run for ${OFFICE.title}” did not finish.`);
    end(RUN, 'not_found');
    await said(UNFINISHED, 'That is no longer listed, so nothing was done.');
    end({ kind: 'message', userId: USER.id, handle: USER.handle }, 'forbidden');
    await said(UNFINISHED, 'You cannot message this person.');
    const discuss: PendingAction = { kind: 'discuss_office', ...AT };
    end(discuss, 'group_full');
    await said(UNFINISHED, 'This discussion is full.');
    end(discuss, 'room_paused');
    await said(UNFINISHED, 'Joining discussions is paused right now. Try again later.');
  });

  it('says nothing for a message: the conversation is the answer', async () => {
    end({ kind: 'message', userId: USER.id, handle: USER.handle });
    await waitFor(() => {
      expect(pendingActionResult()).toBeNull();
    });
    expect(screen.queryByTestId(DONE)).toBeNull();
    expect(screen.queryByTestId(UNFINISHED)).toBeNull();
  });
});
