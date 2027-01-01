import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import { InteractionPreview } from '@/ui/components/pressable';

import {
  exploreGrid,
  exploreHeartFailed,
  exploreTopicsFailed,
} from '../view-models/explore.fixtures';
import type { ExploreReadyData } from '../view-models/explore.types';

import { loadAllTopics } from './all-topics-loader';
import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { ExploreTopics } from './explore-topics';
import { countFitting, startOf } from './topic-row';

// See explore-screen.test.tsx: the module builds are the ones that run on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);

const DATA = exploreGrid.data;
const PHONES = [
  [360, 740],
  [430, 932],
] as const;
const WIDE = [
  [820, 1180],
  [1440, 900],
] as const;
const label = (id: string): HTMLElement => screen.getByTestId(`${EXPLORE_TEST_IDS.chips}-${id}`);
const heart = (id: string): HTMLElement => screen.getByTestId(`${EXPLORE_TEST_IDS.heart}-${id}`);
const nameOf = (element: Element): string | null => element.getAttribute('aria-label');

beforeAll(async () => {
  await loadAllTopics();
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** The topics with a person at them: hearts and the filter answer as the view-model does. */
function Live({ data, onFilter }: { data: ExploreReadyData; onFilter?: () => void }): JSX.Element {
  const [liked, setLiked] = useState(data.viewerIssueIds);
  const [selected, setSelected] = useState(data.selectedIssueId);
  return (
    <ExploreTopics
      data={{
        ...data,
        viewerIssueIds: liked,
        selectedIssueId: selected,
        onSelectIssue: (id) => {
          onFilter?.();
          setSelected((before) => (before === id ? null : id));
        },
        hearts: {
          ...data.hearts,
          onToggle: (id) => {
            setLiked((before) =>
              before.includes(id) ? before.filter((each) => each !== id) : [...before, id],
            );
          },
        },
      }}
    />
  );
}

function draw(
  data: ExploreReadyData = DATA,
  [width, height]: readonly [number, number] = PHONES[0],
  onFilter?: () => void,
): void {
  cleanup();
  setViewport(width, height);
  renderWithProviders(<Live data={data} {...(onFilter === undefined ? {} : { onFilter })} />);
}

/** An element of the page as it is drawn. */
const drawn = (element: Element | null | undefined): CSSStyleDeclaration => {
  if (element === null || element === undefined) throw new Error('nothing is drawn there');
  return getComputedStyle(element);
};

describe('the line round a chosen topic', () => {
  it('lies over what a pointer shades, whose two parts meet in a straight edge', () => {
    for (const viewport of [...PHONES, ...WIDE]) {
      cleanup();
      setViewport(viewport[0], viewport[1]);
      renderWithProviders(
        <InteractionPreview state={{ hovered: true }}>
          <ExploreTopics data={{ ...DATA, selectedIssueId: 'climate' }} />
        </InteractionPreview>,
      );
      const line = label('climate').parentElement?.parentElement?.lastElementChild;
      expect(line?.contains(heart('climate'))).toBe(false);
      expect(drawn(line).borderTopWidth).not.toBe('0px');
      expect(drawn(line).pointerEvents).toBe('none');
      // Neither control draws a corner of its own inside the chip.
      const [of, saves] = [drawn(label('climate')), drawn(heart('climate'))];
      expect(of.backgroundColor).not.toBe('');
      expect(saves.backgroundColor).toBe(of.backgroundColor);
      expect([of.borderTopRightRadius, of.borderBottomRightRadius]).toEqual(['0px', '0px']);
      expect([saves.borderTopLeftRadius, saves.borderBottomLeftRadius]).toEqual(['0px', '0px']);
      expect(of.borderTopLeftRadius).toBe(drawn(line).borderTopLeftRadius);
      expect(saves.borderTopRightRadius).toBe(drawn(line).borderTopRightRadius);
      // "All issues" is one control: it is shaded whole.
      expect(drawn(label('all')).borderTopRightRadius).toBe(of.borderTopLeftRadius);
    }
  });
});

describe('the line over the topics of a phone', () => {
  // The room between the gutters of a window 360 wide is 328.
  /** `widths`: the heading's, the end's, and the end's once it is short. */
  const drawAt = (widths: readonly [number, number, number?]): string | null => {
    setViewport(360, 740);
    const width = vi
      .spyOn(HTMLElement.prototype, 'offsetWidth', 'get')
      .mockImplementation(function (this: HTMLElement) {
        const end = this.querySelector('[data-testid^="end-"]');
        if (end === null) return widths[0];
        return end.getAttribute('data-testid') === 'end-short' ? (widths[2] ?? 0) : widths[1];
      });
    renderWithProviders(
      <ExploreTopics
        data={DATA}
        end={(short) => <View testID={short ? 'end-short' : 'end-whole'} />}
      />,
    );
    width.mockRestore();
    return screen.getByTestId(/^end-/).getAttribute('data-testid');
  };

  it('asks what stands at its end to be short only where the words leave no room for it', () => {
    expect(drawAt([42, 274])).toBe('end-whole');
    cleanup();
    expect(drawAt([42, 275])).toBe('end-short');
  });

  it('leaves its heading to a screen reader where even the short end has no room beside it', () => {
    const isSeen = (): boolean => {
      const box = screen.getByRole('heading', { level: 2, name: 'Issues' }).parentElement;
      return getComputedStyle(box ?? document.body).position !== 'absolute';
    };
    // What the end took with its words does not count against the short one.
    expect(drawAt([42, 400, 274])).toBe('end-short');
    expect(isSeen()).toBe(true);
    cleanup();
    expect(drawAt([42, 400, 275])).toBe('end-short');
    expect(isSeen()).toBe(false);
  });
});

function openPanel(): HTMLElement {
  fireEvent.click(screen.getByTestId(EXPLORE_TEST_IDS.topicsOpen));
  return screen.getByTestId(EXPLORE_TEST_IDS.topicsPanel);
}

/** The ids of the topics whose labels stand in `root`, in their order. */
function topicsIn(root: HTMLElement): string[] {
  const start = `${EXPLORE_TEST_IDS.chips}-`;
  return [...root.querySelectorAll(`[data-testid^="${start}"]`)].map((element) =>
    (element.getAttribute('data-testid') ?? '').slice(start.length),
  );
}

describe.each([...PHONES, ...WIDE])('the topics at %i by %i', (width, height) => {
  const size = [width, height] as const;

  it('has a label and a heart for each topic, side by side and never one in the other', () => {
    draw(DATA, size);
    const row = screen.getByTestId(EXPLORE_TEST_IDS.chips);
    expect(topicsIn(row)).toHaveLength(DATA.issues.length + 1);
    for (const { id } of DATA.issues) {
      expect(label(id).contains(heart(id))).toBe(false);
      expect(heart(id).contains(label(id))).toBe(false);
      expect(label(id).querySelector('[role="button"],button,a')).toBeNull();
      expect(nameOf(label(id))).toMatch(/^Filter by /);
      expect(nameOf(heart(id))).toMatch(DATA.viewerIssueIds.includes(id) ? /^Unlike / : /^Like /);
    }
    expect(screen.queryByTestId(`${EXPLORE_TEST_IDS.heart}-all`)).toBeNull();
  });

  it('shows the four states of one topic, each apart from the other', () => {
    const onFilter = vi.fn();
    draw(DATA, size, onFilter);
    const state = (): [string | null, string | null] => [
      label('climate').getAttribute('aria-checked'),
      nameOf(heart('climate')),
    ];
    expect(state()).toEqual(['false', 'Unlike Climate']);
    fireEvent.click(label('climate'));
    expect(state()).toEqual(['true', 'Unlike Climate']);
    expect(label('all').getAttribute('aria-checked')).toBe('false');
    fireEvent.click(heart('climate'));
    // No longer liked, and still what is shown.
    expect(state()).toEqual(['true', 'Like Climate']);
    fireEvent.click(label('climate'));
    expect(state()).toEqual(['false', 'Like Climate']);
    expect(label('all').getAttribute('aria-checked')).toBe('true');
    expect(onFilter).toHaveBeenCalledTimes(2);
  });

  it('opens every topic with its full name, each once, liked first', () => {
    draw(DATA, size);
    const panel = openPanel();
    const ids = topicsIn(panel);
    expect(ids).toHaveLength(DATA.issues.length + 1);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.slice(1, 4).sort()).toEqual([...DATA.viewerIssueIds].sort());
    for (const { name } of DATA.issues) expect(within(panel).getByText(name)).toBeTruthy();
    expect(within(panel).getByTestId(EXPLORE_TEST_IDS.topicsDone).textContent).toBe('Done');
  });

  it('in the panel a heart saves and stays, and a label filters and closes', () => {
    draw(DATA, size);
    const panel = openPanel();
    const inPanel = (part: string, id: string): HTMLElement =>
      within(panel).getByTestId(`${part}-${id}`);
    fireEvent.click(inPanel(EXPLORE_TEST_IDS.heart, 'nominations'));
    expect(nameOf(inPanel(EXPLORE_TEST_IDS.heart, 'nominations'))).toMatch(/^Unlike /);
    expect(panel.isConnected).toBe(true);
    expect(inPanel(EXPLORE_TEST_IDS.chips, 'all').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(inPanel(EXPLORE_TEST_IDS.chips, 'nominations'));
    const row = screen.getAllByTestId(EXPLORE_TEST_IDS.chips)[0];
    if (row === undefined) throw new Error('the row is drawn');
    expect(
      within(row).getByTestId(`${EXPLORE_TEST_IDS.chips}-nominations`).getAttribute('aria-checked'),
    ).toBe('true');
  });
});

describe('countFitting', () => {
  const topics = ['all', 'a', 'b', 'c'].map((id) => ({ id }));
  const widths = new Map([
    ['all', 100],
    ['a', 100],
    ['b', 100],
    ['c', 200],
  ]);

  it('counts every topic until all of them and the line are measured', () => {
    expect(countFitting(topics, widths, null)).toBe(4);
    expect(countFitting(topics, new Map([['all', 100]]), 50)).toBe(4);
  });

  it('counts those that fit whole, in the order they stand in now', () => {
    expect(countFitting(topics, widths, 600)).toBe(4);
    expect(countFitting(topics, widths, 400)).toBe(3);
    const moved = ['all', 'c', 'a', 'b'].map((id) => ({ id }));
    expect(countFitting(moved, widths, 400)).toBe(2);
  });

  it('keeps "All issues" in the narrowest line', () => {
    expect(countFitting(topics, widths, 40)).toBe(1);
  });
});

describe('startOf', () => {
  const widths = new Map([
    ['all', 100],
    ['a', 80],
    ['b', 120],
  ]);
  const line = (...ids: string[]) => ids.map((id) => ({ id }));

  it('counts the chips before a topic in the order they stand in now', () => {
    const gap = (startOf(line('all', 'a', 'b'), 'a', widths) ?? 0) - 100;
    expect(gap).toBeGreaterThan(0);
    expect(startOf(line('all', 'a', 'b'), 'all', widths)).toBe(0);
    expect(startOf(line('all', 'a', 'b'), 'b', widths)).toBe(180 + 2 * gap);
    // A heart has moved it forward, and no chip was measured again.
    expect(startOf(line('all', 'b', 'a'), 'b', widths)).toBe(100 + gap);
  });

  it('knows no place before the chips in front are measured, and none of a topic that is not there', () => {
    expect(startOf(line('all', 'new', 'b'), 'b', widths)).toBeNull();
    expect(startOf(line('all', 'a'), 'b', widths)).toBeNull();
  });
});

describe('the topics', () => {
  it('is one Tab stop whose arrow keys reach every label and every heart, choosing nothing', () => {
    const onFilter = vi.fn();
    draw(DATA, WIDE[1], onFilter);
    const row = screen.getByTestId(EXPLORE_TEST_IDS.chips);
    const stops = (): Element[] => [...row.querySelectorAll('[tabindex="0"]')];
    expect(stops()).toEqual([label('all')]);
    act(() => {
      label('all').focus();
    });
    const [first] = topicsIn(row).slice(1);
    if (first === undefined) throw new Error('the row has a topic');
    const press = (key: string): void => {
      fireEvent.keyDown(document.activeElement ?? row, { key });
    };
    press('ArrowRight');
    expect(document.activeElement).toBe(label(first));
    press('ArrowRight');
    expect(document.activeElement).toBe(heart(first));
    expect(stops()).toEqual([heart(first)]);
    press('ArrowLeft');
    expect(document.activeElement).toBe(label(first));
    press('End');
    expect(document.activeElement?.getAttribute('data-testid')).toMatch(/issue-heart/);
    press('Home');
    expect(document.activeElement).toBe(label('all'));
    expect(onFilter).not.toHaveBeenCalled();
  });

  it('keeps the focus on the heart a key has pressed, wherever its topic goes', () => {
    draw(DATA, PHONES[0]);
    const row = screen.getByTestId(EXPLORE_TEST_IDS.chips);
    for (const [before, after] of [
      ['Like Transit', 'Unlike Transit'],
      ['Unlike Transit', 'Like Transit'],
    ] as const) {
      act(() => {
        heart('transit').focus();
      });
      expect(nameOf(heart('transit'))).toBe(before);
      const place = topicsIn(row).indexOf('transit');
      fireEvent.keyDown(heart('transit'), { key: 'Enter' });
      fireEvent.click(heart('transit'));
      expect(topicsIn(row).indexOf('transit')).not.toBe(place);
      expect(document.activeElement).toBe(heart('transit'));
      expect(nameOf(heart('transit'))).toBe(after);
    }
  });

  it('takes no quick second press for the topic that has come to stand where the pressed one was', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const onFilter = vi.fn();
      renderWithProviders(<Live data={DATA} onFilter={onFilter} />);
      const row = screen.getByTestId(EXPLORE_TEST_IDS.chips);
      const place = topicsIn(row).indexOf('transit');
      const liked = nameOf(heart('transit'));
      fireEvent.click(heart('transit'));
      const now = topicsIn(row)[place] ?? '';
      expect(now).not.toBe('transit');
      const before = nameOf(heart(now));
      fireEvent.click(heart(now));
      fireEvent.click(label(now));
      expect(nameOf(heart(now))).toBe(before);
      expect(onFilter).not.toHaveBeenCalled();
      // The topic itself takes a second press at once, wherever it is.
      fireEvent.click(heart('transit'));
      expect(nameOf(heart('transit'))).toBe(liked);
      vi.setSystemTime(Date.now() + 500);
      const other = topicsIn(row)[place + 1] ?? '';
      const otherBefore = nameOf(heart(other));
      fireEvent.click(heart(other));
      expect(nameOf(heart(other))).not.toBe(otherBefore);
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes a second heart at once on a topic that did not move', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      renderWithProviders(<Live data={DATA} onFilter={vi.fn()} />);
      const row = screen.getByTestId(EXPLORE_TEST_IDS.chips);
      const before = topicsIn(row);
      fireEvent.click(heart('transit'));
      const now = topicsIn(row);
      const still = now.filter((id, index) => before[index] === id).at(-1) ?? '';
      expect(still).not.toBe('');
      const name = nameOf(heart(still));
      fireEvent.click(heart(still));
      expect(nameOf(heart(still))).not.toBe(name);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says in one line which heart was not saved, and tries again', () => {
    const onRetry = vi.fn();
    const { data } = exploreHeartFailed;
    draw({ ...data, hearts: { ...data.hearts, onRetry } });
    const notice = screen.getByTestId(EXPLORE_TEST_IDS.topicsNotice);
    expect(notice.getAttribute('aria-live')).toBe('polite');
    expect(notice.textContent).toContain('The change to Transit was not saved.');
    fireEvent.click(screen.getByTestId(`${EXPLORE_TEST_IDS.topicsNotice}-retry`));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('says that the topics did not load, and never that nothing is liked', () => {
    const onRetryIssues = vi.fn();
    draw({ ...exploreTopicsFailed.data, onRetryIssues });
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.chips)).toBeNull();
    expect(screen.queryByTestId(EXPLORE_TEST_IDS.topicsOpen)).toBeNull();
    expect(screen.getByTestId(EXPLORE_TEST_IDS.topicsNotice).textContent).toContain(
      'The topics did not load.',
    );
    fireEvent.click(screen.getByTestId(`${EXPLORE_TEST_IDS.topicsNotice}-retry`));
    expect(onRetryIssues).toHaveBeenCalledTimes(1);
  });
});
