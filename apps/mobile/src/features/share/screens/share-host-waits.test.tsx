import { act, fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setSessionPresence } from '@/lib/session-state';
import { openShare, shareWindow, showSharesOpen } from '@/lib/shares-open';
import { configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import { askedCodeSettles, forgetLoadedCode } from '@/test/on-demand';
import { renderWithProviders, setViewport } from '@/test/render';
import { WithTestClient } from '@/test/render-hook';
import { routerModule } from '@/test/router-mock';
import { FieldProofSheet } from '@/ui/components/field-proof-sheet';
import { STATES as PROOFS } from '@/ui/components/field-proof-sheet.fixtures';
import { ToastHost } from '@/ui/components/toast';
import { VoteRowDetail } from '@/ui/components/vote-row-detail';
import { STATES as VOTES } from '@/ui/components/vote-row-detail.fixtures';
import { sharedOffice } from '@/ui/present/shared-thing.fixtures';

import { ShareButton } from '../components/share-button';
import { SHARE_TEST_IDS } from '../components/share-test-ids';
import { resetShareStore } from '../view-models/share-store';

import { ShareHost } from './share-host';

vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (asset: unknown) => asset,
}));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('@/lib/on-demand', async (importOriginal) =>
  (await import('@/test/on-demand')).onDemandAnew(await importOriginal()),
);
vi.mock('@/features/system', () => ({
  useMe: () => ({
    me: { onboardingStep: 'done', flags: { sharesOpen: { enabled: true } } },
  }),
}));

/** The code of the window, which arrives when the test says so. */
const code = vi.hoisted(() => {
  const held = {
    arrive: (): void => undefined,
    arrival: Promise.resolve(),
    /** Before each test: the words are on the way again. */
    leave: (): void => {
      held.arrival = new Promise<void>((resolve) => {
        held.arrive = resolve;
      });
    },
  };
  return held;
});
vi.mock('@citizenrun/shared', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadShareCatalogs: () => code.arrival,
}));

const VOTE = VOTES.tagged;
const PROOF = PROOFS.single.proof;
const targetOf = (key: string): { type: 'office'; key: string } => ({ type: 'office', key });

beforeEach(() => {
  forgetLoadedCode();
  code.leave();
  setViewport(430, 932);
  routerModule.router.push('/');
  configureTestApiClient();
  setSessionPresence('present');
  installApiStub([
    {
      method: 'GET',
      path: '/v1/shares/preview',
      reply: json(200, { shared: sharedOffice, refusal: null, earlier: null, open: true }),
    },
  ]);
});
afterEach(() => {
  act(resetShareStore);
  showSharesOpen(null);
});

/** A page with two share icons, an open vote and the open footing of a result, each with its own share. */
function Page({ holds }: { holds: 'vote' | 'result' | null }): JSX.Element {
  const [open, setOpen] = useState(true);
  const close = (): void => {
    setOpen(false);
  };
  return (
    <WithTestClient>
      <ToastHost>
        <ShareButton target={targetOf('one')} name="one" testID="one" />
        <ShareButton target={targetOf(sharedOffice.key)} name="two" testID="two" />
        {holds === 'vote' ? (
          <VoteRowDetail
            {...VOTE}
            open={open}
            onClose={close}
            testID="page.sheet"
            share={{
              label: 'Share',
              main: true,
              onPress: () => {
                openShare(targetOf('vote'));
              },
              onStands: close,
            }}
          />
        ) : holds === 'result' ? (
          <FieldProofSheet
            proof={
              open
                ? {
                    ...PROOF,
                    onClose: close,
                    action: (
                      <ShareButton
                        target={targetOf('result')}
                        onStands={close}
                        testID="page.sheet-share"
                      />
                    ),
                  }
                : null
            }
            testID="page.sheet"
          />
        ) : null}
        <ShareHost />
      </ToastHost>
    </WithTestClient>
  );
}

const busy = (testID: string): boolean =>
  screen.getByTestId(testID).getAttribute('aria-busy') === 'true';

/** Every way out of an open sheet. */
const WAYS = {
  Escape: () => {
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
  },
  'a press beside it': () => fireEvent.click(screen.getByTestId('page.sheet-scrim')),
  'its own button': () => fireEvent.click(screen.getByTestId('page.sheet-grabber')),
  Back: () => {
    act(() => {
      routerModule.router.push('/explore');
    });
  },
} as const;

// The code of the window is on its way until the test lets it come.
describe('a sheet that is closed while its share waits', () => {
  for (const holds of ['vote', 'result'] as const) {
    it.each(Object.keys(WAYS) as (keyof typeof WAYS)[])(`of a ${holds}, by %s`, (way) => {
      renderWithProviders(<Page holds={holds} />);
      fireEvent.click(screen.getByTestId('page.sheet-share'));
      expect(busy('page.sheet-share')).toBe(true);
      expect(shareWindow().open).toBe(true);
      WAYS[way]();
      // At once, while the sheet is still leaving: code that comes now finds nothing to open.
      expect(shareWindow().open).toBe(false);
    });
  }

  it.each(['vote', 'result'] as const)('of a %s, in the dialog of a wider window', (holds) => {
    setViewport(1440, 900);
    renderWithProviders(<Page holds={holds} />);
    fireEvent.click(screen.getByTestId('page.sheet-share'));
    expect(shareWindow().open).toBe(true);
    WAYS.Escape();
    expect(shareWindow().open).toBe(false);
  });

  it('takes nothing from the wait of another control', () => {
    renderWithProviders(<Page holds="vote" />);
    fireEvent.click(screen.getByTestId('page.sheet-share'));
    fireEvent.click(screen.getByTestId('two'));
    expect([busy('page.sheet-share'), busy('two')]).toEqual([false, true]);
    WAYS.Escape();
    expect(shareWindow()).toMatchObject({
      open: true,
      opening: { target: { key: sharedOffice.key } },
    });
    expect(busy('two')).toBe(true);
  });
});

it('a control that leaves the page takes its wait with it, and no other', () => {
  const page = renderWithProviders(<Page holds={null} />);
  fireEvent.click(screen.getByTestId('one'));
  expect(shareWindow().open).toBe(true);
  page.unmount();
  expect(shareWindow().open).toBe(false);
});

it('the last press counts: the window that comes stands on the second thing', async () => {
  renderWithProviders(<Page holds={null} />);
  fireEvent.click(screen.getByTestId('one'));
  fireEvent.click(screen.getByTestId('two'));
  expect([busy('one'), busy('two')]).toEqual([false, true]);
  await act(async () => {
    code.arrive();
    await askedCodeSettles();
  });
  expect(await screen.findByTestId(SHARE_TEST_IDS.sheet)).toBeTruthy();
  expect(shareWindow().opening?.target.key).toBe(sharedOffice.key);
  // While it stands a further press changes nothing.
  act(() => {
    openShare(targetOf('one'));
  });
  expect(shareWindow().opening?.target.key).toBe(sharedOffice.key);
});
