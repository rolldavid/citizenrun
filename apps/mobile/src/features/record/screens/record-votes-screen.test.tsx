import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { openSharing, takeShared } from '@/test/shares';

import * as fixtures from '../view-models/record-votes.fixtures';
import type { RecordVotesReadyData, RecordVotesViewModel } from '../view-models/record-votes.types';

import { RecordVotesScreenView } from './record-votes-screen';
import { loadRecordVotesPage } from '../components/record-votes-page-loader';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const FIXTURES: Readonly<Record<string, RecordVotesViewModel>> = fixtures;
const NOW = new Date('2026-11-15T17:00:00.000Z');
const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;
const SCREEN = 'votes.screen';
const TITLE = 'Votes';
const NEWER = 'Some lines need a newer version of the app.';

type ReadyModel = Extract<RecordVotesViewModel, { status: 'ready' }>;

function frame(vm: RecordVotesViewModel): JSX.Element {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <RecordVotesScreenView vm={vm} />
    </NowOverrideContext.Provider>
  );
}

/** Renders the screen from one model, in place of whatever was drawn before. */
function draw(vm: RecordVotesViewModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(frame(vm), options);
  return screen.getByTestId(SCREEN);
}

function readyOf(vm: RecordVotesViewModel): ReadyModel {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm;
}

function withData(vm: RecordVotesViewModel, over: Partial<RecordVotesReadyData>): ReadyModel {
  const ready = readyOf(vm);
  return { ...ready, data: { ...ready.data, ...over } };
}

function row(n: number): HTMLElement {
  return screen.getByTestId(`votes.row-${String(n)}`);
}

beforeEach(() => {
  setViewport(...COMPACT);
});
afterEach(() => {
  cleanup();
  setViewport(...COMPACT);
});

// What draws the loaded screen arrives on demand: loaded first, every case draws it at once.
beforeAll(async () => {
  await loadRecordVotesPage();
}, 60_000);

describe('RecordVotesScreenView', () => {
  it('renders every fixture', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const theme of ['light', 'dark'] as const) {
        for (const [name, vm] of Object.entries(FIXTURES)) {
          const root = draw(vm, { theme });
          const at = `${name} ${theme} ${String(viewport[0])}`;
          // The bar's title is the screen's one level 1 heading, in every state.
          expect(
            within(root)
              .getAllByRole('heading', { level: 1 })
              .map((node) => node.textContent),
            at,
          ).toEqual([TITLE]);
          expect(screen.getByTestId('shell.app-bar-back'), at).toBeDefined();
          for (const leak of ['{{', 'record:', 'errors:', 'common:', 'profile:']) {
            expect(document.body.textContent, `${at}: ${leak}`).not.toContain(leak);
          }
          expect(screen.queryByTestId('votes.list') !== null, at).toBe(vm.status === 'ready');
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('says at its end that older votes are not all listed, once, and only where they are not', () => {
    const LINE = 'Older votes are not all listed yet.';
    const vm = readyOf(fixtures.recordVotesOlder);
    const root = draw(vm);
    expect(screen.getByTestId('votes.older').textContent).toBe(LINE);
    expect(root.textContent.split(LINE)).toHaveLength(2);
    expect(root.textContent).not.toMatch(/all votes|topic/iu);

    draw(fixtures.recordVotesReady);
    expect(screen.queryByTestId('votes.older')).toBeNull();
    // More rows are still to come: the end is not reached.
    draw({
      ...vm,
      data: { ...vm.data, votes: { ...vm.data.votes, status: 'ready' } },
    });
    expect(screen.queryByTestId('votes.older')).toBeNull();
  });

  it('a vote on procedure and a lopsided vote are tags, and every source reads Passed or Failed', () => {
    const root = draw(readyOf(fixtures.recordVotesKinds));
    const tags = within(root)
      .getAllByRole('img')
      .map((tag) => [tag.textContent, tag.getAttribute('aria-label')]);
    const procedural = ['Procedural vote', 'A vote on procedure, not on the measure itself.'];
    const lopsided = ['Lopsided vote', 'Lopsided vote: fewer than 10% voted on the losing side.'];
    expect(tags).toEqual([procedural, lopsided, procedural, lopsided]);
    // The sentence is read out with the tag and not written as a line of its own.
    expect(root.textContent).not.toContain('A vote on procedure');
    expect(root.textContent.match(/Result: [^.]+\./gu)).toEqual([
      'Result: Passed.',
      'Result: Failed.',
      'Result: Passed.',
    ]);
  });

  it('a vote with a topic leads to it, and one with none is the same row and says nothing of it', () => {
    const vm = readyOf(fixtures.recordVotesReady);
    const { votes, person } = vm.data;
    draw(vm);
    const link = screen.getByTestId('votes.person');
    expect(link.textContent).toBe(person.name);
    expect(link.getAttribute('href')).toBe(person.recordHref);
    votes.items.forEach((sent, n) => {
      expect(row(n).textContent).toContain(sent.measure.title);
      const topic = screen.queryByTestId(`votes.topic-${String(n)}`);
      if (sent.topic === null) {
        expect(topic).toBeNull();
        expect(row(n).textContent).not.toMatch(/topic|counted|Would/iu);
      } else {
        expect(topic?.textContent).toBe(`Topic: ${sent.topic.name}`);
        expect(topic?.getAttribute('href')).toBe(sent.itemUrl);
        expect(sent.itemUrl).toContain(`/record/${sent.topic.issueId}?vote=`);
      }
    });
    expect(votes.items.some((sent) => sent.topic === null)).toBe(true);
    expect(votes.items.some((sent) => sent.topic !== null)).toBe(true);
  });

  it("a council's unanimous votes read approved, each one, and a split vote does not", () => {
    draw(fixtures.recordVotesCouncil);
    expect(row(0).textContent).toContain('Approved 7-0.');
    expect(row(1).textContent).toContain('Approved 7-0.');
    expect(row(2).textContent).not.toContain('Approved');
    expect(row(2).textContent).toContain('Voted no');
  });

  it('a vote worked out from the result never reads as recorded, in the row or in its detail', () => {
    draw(fixtures.recordVotesWorkedOut);
    expect(row(0).textContent).toContain('Voted yes, worked out from the result');
    expect(row(0).getAttribute('aria-label')).toContain('Voted yes, worked out from the result');
    expect(row(1).textContent).not.toContain('worked out');
    expect(row(2).textContent).toContain('Absent, taken from the attendance');
    // The counts of a worked-out roll call are not the record's: its result stands alone.
    for (const index of [0, 2]) {
      expect(row(index).textContent).toContain('Result: Passed.');
      expect(row(index).textContent).not.toMatch(/Approved|\d yes|\d no/u);
    }
    expect(row(1).textContent).toContain('4 yes, 3 no. Result: Passed.');
    fireEvent.click(screen.getByTestId('votes.row-0-receipt'));
    const dialog = screen.getByTestId('votes.detail');
    expect(dialog.textContent).toContain('Official record');
    expect(dialog.textContent).not.toMatch(/does not say|report a|is wrong|label|model/i);
    expect(dialog.textContent).not.toContain('recorded');
  });

  it('a held vote is not drawn, and the others keep their ids', () => {
    draw(fixtures.recordVotesHeld);
    expect(screen.queryByTestId('votes.row-0')).toBeNull();
    expect(row(1).textContent).toContain('Voted yes');
    expect(screen.getByTestId('votes.list').textContent).not.toMatch(/under review/i);
    expect(screen.queryByTestId('votes.newer-lines')).toBeNull();
  });

  it('opened at a vote: it says so, focus is on that vote, and a link leads to the newest', () => {
    const vm = readyOf(fixtures.recordVotesFromVote);
    draw(vm);
    expect(screen.getByTestId('votes.from-vote').textContent).toContain(
      'This list starts at the vote the link names.',
    );
    expect(screen.getByTestId('votes.newest').getAttribute('href')).toBe(vm.data.newestHref);
    expect(document.activeElement).toBe(row(0));
    draw(fixtures.recordVotesCouncil);
    expect(screen.queryByTestId('votes.from-vote')).toBeNull();
  });

  it('offers another try when more rows fail, and keeps the rows loaded', () => {
    const onRetryMore = vi.fn<() => void>();
    const vm = readyOf(fixtures.recordVotesMoreFailed);
    draw(withData(vm, { votes: { ...vm.data.votes, onRetryMore } }));
    fireEvent.click(within(screen.getByTestId(SCREEN)).getByRole('button', { name: 'Try again' }));
    expect(onRetryMore).toHaveBeenCalledTimes(1);
    expect(row(0)).toBeDefined();
  });

  it('empty, loading, error, offline and not found', () => {
    draw(fixtures.recordVotesEmpty);
    expect(screen.getByTestId('votes.empty').textContent).toBe(
      'No votes are listed for this person yet.',
    );
    expect(screen.queryByTestId('votes.row-0')).toBeNull();

    const loading = draw(fixtures.recordVotesLoading);
    expect(loading.querySelector('[aria-busy="true"]')).not.toBeNull();

    const onRetry = vi.fn<() => void>();
    draw({ status: 'error', code: 'internal', onRetry });
    fireEvent.click(screen.getByTestId('votes.retry'));
    draw({ status: 'offline', onRetry });
    fireEvent.click(screen.getByTestId('votes.retry'));
    expect(onRetry).toHaveBeenCalledTimes(2);

    draw(fixtures.recordVotesNotFound);
    expect(screen.getByTestId('votes.not-found-action').getAttribute('href')).toBe('/explore');
  });

  it('a line this build has no words for is left out and the list says so once', () => {
    draw(fixtures.recordVotesNewerLines);
    expect(screen.getByTestId('votes.newer-lines').textContent).toBe(NEWER);
    draw(fixtures.recordVotesReady);
    expect(screen.queryByTestId('votes.newer-lines')).toBeNull();
  });
});

describe('sharing a vote of the list', () => {
  const vm = readyOf(fixtures.recordVotesReady);
  const [first] = vm.data.votes.items;
  const key = first?.reportTargets.find((each) => each.targetType === 'member_vote')?.targetKey;

  it('a row has the icon out of view, and the open vote has its button', () => {
    openSharing();
    draw(vm);
    fireEvent.click(screen.getByTestId('votes.row-0-share'));
    expect(takeShared()).toMatchObject({ type: 'vote', key });
    fireEvent.click(screen.getByTestId('votes.row-0-receipt'));
    fireEvent.click(screen.getByTestId('votes.detail-share'));
    expect(takeShared()).toMatchObject({ type: 'vote', key });
  });

  it('the icon comes into view with the focus of the row', async () => {
    openSharing();
    draw(vm);
    const place = screen.getByTestId('votes.row-0-share-place');
    expect(getComputedStyle(place).opacity).toBe('0');
    screen.getByTestId('votes.row-0-receipt').focus();
    await waitFor(() => {
      expect(getComputedStyle(place).opacity).toBe('1');
    });
  });

  it('out of view it takes no press from the line under it', () => {
    openSharing();
    draw(vm);
    const over = screen.getByTestId('votes.row-0-receipt-over');
    const place = screen.getByTestId('votes.row-0-share-place');
    expect(getComputedStyle(over).pointerEvents).toBe('none');
    expect(getComputedStyle(place).pointerEvents).toBe('none');
    // A finger that puts the focus on the line brings no icon under itself.
    document.documentElement.dataset.focus = 'pointer';
    try {
      act(() => {
        screen.getByTestId('votes.row-0-receipt').focus();
      });
      expect(getComputedStyle(place).pointerEvents).toBe('none');
      expect(getComputedStyle(place).opacity).toBe('0');
    } finally {
      delete document.documentElement.dataset.focus;
    }
  });

  it('two votes on one bill have two names', () => {
    openSharing();
    draw(vm);
    const names = vm.data.votes.items.map((row, index) => {
      const name = screen
        .getByTestId(`votes.row-${String(index)}-share`)
        .getAttribute('aria-label');
      expect(name).toContain(`Share ${row.measure.identifier}, ${row.motion}, `);
      return name;
    });
    expect(new Set(names).size).toBe(names.length);
  });

  it('a vote worked out from the result, or held, is not offered', () => {
    openSharing();
    for (const model of [fixtures.recordVotesWorkedOut, fixtures.recordVotesHeld]) {
      const { data } = readyOf(model);
      draw(model);
      let without = 0;
      data.votes.items.forEach((row, index) => {
        const at = String(index);
        const cannot = row.option === null || row.voteBasis === 'tally_derived';
        without += Number(cannot);
        expect(screen.queryByTestId(`votes.row-${at}-share`) === null, at).toBe(cannot);
      });
      expect(without).toBeGreaterThan(0);
    }
  });

  it('a row stays the same row when sharing opens, with the pointer and the focus on it', () => {
    draw(vm);
    const row = screen.getByTestId('votes.row-0');
    const receipt = screen.getByTestId('votes.row-0-receipt');
    expect(screen.queryByTestId('votes.row-0-share')).toBeNull();
    fireEvent.pointerEnter(receipt);
    act(() => {
      receipt.focus();
    });
    act(openSharing);
    expect(screen.getByTestId('votes.row-0')).toBe(row);
    expect(screen.getByTestId('votes.row-0-receipt')).toBe(receipt);
    expect(document.activeElement).toBe(receipt);
    act(() => {
      receipt.blur();
    });
    // The pointer has rested on it since before there was an icon.
    const place = screen.getByTestId('votes.row-0-share-place');
    expect(getComputedStyle(place).opacity).toBe('1');
    fireEvent.pointerLeave(receipt);
    expect(getComputedStyle(place).opacity).toBe('0');
  });

  it('while sharing is closed neither stands', () => {
    draw(vm);
    expect(screen.queryByTestId('votes.row-0-share')).toBeNull();
    fireEvent.click(screen.getByTestId('votes.row-0-receipt'));
    expect(screen.queryByTestId('votes.detail-share')).toBeNull();
  });
});
