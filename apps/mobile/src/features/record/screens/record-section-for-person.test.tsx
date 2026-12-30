import type { PersonRecord } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import type { RenderedLine } from '@citizenrun/shared/record';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { StubReply, StubRoute } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { renderWithProviders } from '@/test/render';
import { WithTestClient } from '@/test/render-hook';

import { SENATOR_VOTES } from '../view-models/__fixtures__/vote-rows';
import { DANA, body, record } from '../view-models/record-fixture-builders';
import { RecordSectionForPerson } from './record-section-screen';

vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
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

const PERSON = { personId: DANA.id, slug: DANA.slug, personName: DANA.name, isOwner: false };
// A line of a newer server: the section says at its foot that this app has no words for it.
const NEWER = { template: 'record.newer', values: {} } as unknown as RenderedLine;
const RECORD: PersonRecord = record({ bodies: [body({ lines: [NEWER] })] });
const LOADING = 'record.all-votes-loading';
const FOOT = 'record.note';
const RETRY = 'record.section-retry';

/** Draws the section with its record answered by `answer` and its newest votes by `votes`. */
async function draw(votes: StubReply, answer: StubRoute['reply'] = json(200, RECORD)) {
  const root = `/v1/people/${DANA.id}`;
  installApiStub([
    { method: 'GET', path: `${root}/record`, reply: answer },
    { method: 'GET', path: `${root}/service`, reply: apiError(404, 'not_found') },
    { method: 'GET', path: `${root}/documents`, reply: apiError(404, 'not_found') },
    { method: 'GET', path: `${root}/record/votes`, reply: votes },
  ]);
  const onAnswered = vi.fn();
  renderWithProviders(
    <WithTestClient>
      <RecordSectionForPerson person={PERSON} onAnswered={onAnswered} />
    </WithTestClient>,
  );
  await pass(100);
  return onAnswered;
}

async function pass(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  configureTestApiClient();
});

afterEach(() => {
  cleanup();
  queryClientFake.reset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('RecordSectionForPerson', () => {
  it('comes with its newest votes', async () => {
    const onAnswered = await draw(json(200, { items: SENATOR_VOTES, nextCursor: null }));
    expect(screen.queryByTestId(LOADING)).toBeNull();
    expect(screen.getByTestId(FOOT)).toBeTruthy();
    expect(onAnswered).toHaveBeenLastCalledWith(true);
  });

  it('holds back what stands under the votes, and not for good where they never come', async () => {
    const onAnswered = await draw({ kind: 'hang' });
    expect(screen.getByTestId(LOADING)).toBeTruthy();
    expect(screen.queryByTestId(FOOT)).toBeNull();
    await pass(4_000);
    expect(screen.queryByTestId(FOOT)).toBeNull();
    expect(onAnswered).not.toHaveBeenCalled();
    await pass(2_000);
    // The votes are still on their way; the rest of the page no longer waits for them.
    expect(screen.getByTestId(LOADING)).toBeTruthy();
    expect(screen.getByTestId(FOOT)).toBeTruthy();
    expect(onAnswered).toHaveBeenLastCalledWith(true);
  });

  it('offers another try where the record never comes, and waits for it once more', async () => {
    let asked = 0;
    const votes = json(200, { items: SENATOR_VOTES, nextCursor: null });
    const onAnswered = await draw(votes, (_request, before) => {
      asked = before + 1;
      return asked < 3 ? { kind: 'hang' } : json(200, RECORD);
    });
    await pass(4_000);
    expect(screen.queryByTestId(RETRY)).toBeNull();
    expect(onAnswered).not.toHaveBeenCalled();
    await pass(1_000);
    expect(screen.getByTestId(RETRY).textContent).toBe('Try again');
    // What stands under the section waits no longer, and the section is only late.
    expect(onAnswered.mock.calls).toEqual([[true]]);
    const said = screen.getByTestId('record.section-said');
    expect(said.textContent).toContain("This isn't available right now.");

    screen.getByTestId(RETRY).focus();
    fireEvent.click(screen.getByTestId(RETRY));
    await pass(100);
    expect(asked).toBe(2);
    expect(screen.queryByTestId(RETRY)).toBeNull();
    // The button is gone, and the focus is still in the section it stood in.
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(screen.getByTestId('record.section'))).toBe(true);
    await pass(5_000);
    fireEvent.click(screen.getByTestId(RETRY));
    await pass(100);
    expect(asked).toBe(3);
    expect(screen.queryByTestId(RETRY)).toBeNull();
    expect(screen.getByTestId(FOOT)).toBeTruthy();
    expect(onAnswered).toHaveBeenLastCalledWith(true);
  });

  it('says that a record which failed did not come', async () => {
    const onAnswered = await draw({ kind: 'hang' }, apiError(500, 'internal'));
    expect(screen.getByTestId(RETRY)).toBeTruthy();
    expect(onAnswered.mock.calls).toEqual([[false]]);
  });

  it('shows a record that comes after the wait', async () => {
    let arrive = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const votes = json(200, { items: SENATOR_VOTES, nextCursor: null });
    await draw(votes, { kind: 'held', ready, reply: json(200, RECORD) });
    await pass(5_000);
    expect(screen.getByTestId(RETRY)).toBeTruthy();
    arrive();
    await pass(100);
    expect(screen.queryByTestId(RETRY)).toBeNull();
    expect(screen.getByTestId(FOOT)).toBeTruthy();
  });
});
