import { act, cleanup, screen } from '@testing-library/react';
import { focusManager } from '@tanstack/react-query';
import { createElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadOnDemandPages } from '@/conventions/testing/render-registry';
import { ActivityScreenView } from '@/features/activity';
import { activityFixtures } from '@/features/activity/fixtures';
import { ExploreScreenView, loadExploreMapParts } from '@/features/explore';
import { exploreFixtures } from '@/features/explore/fixtures';
import { LandingScreenView } from '@/features/feed';
import { landingFixtures } from '@/features/feed/fixtures';
import { loadOfficeFundingPointer } from '@/features/office';
import { officeFixtures } from '@/features/office/fixtures';
import { OfficeScreenView } from '@/features/office/preview';
import { OwnProfileScreenView } from '@/features/profile';
import { ownProfileFixtures } from '@/features/profile/fixtures';
import { RunPlanScreenView } from '@/features/run';
import { runPlanFixtures } from '@/features/run/fixtures';
import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import { loadGestureParts } from '@/ui/components/gesture-parts-loader';

// Every screen that says where filing stands, held open over the hour it closes. The app's own clock
// runs here: no time is given to the screens.

// The three packages name CommonJS builds that load the phone's files; the module builds run on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

// jsdom lays nothing out, so the list library draws no item: this draws every one.
type Handed = {
  data?: readonly unknown[];
  renderItem?: (info: { item: unknown; index: number; target: string }) => ReactNode;
  ListHeaderComponent?: ReactNode;
};
vi.mock('@shopify/flash-list', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  FlashList: ({ data = [], renderItem, ListHeaderComponent }: Handed) =>
    createElement(
      'div',
      null,
      ListHeaderComponent,
      data.map((item, index) =>
        createElement('div', { key: index }, renderItem?.({ item, index, target: 'Cell' })),
      ),
    ),
}));

const ZONE = 'America/New_York';
type Closing = { date: string; time: string | null; opensOn: string | null };
/** Thursday, January 7, at five in the afternoon in New York, open since December. */
const AT_FIVE: Closing = { date: '2027-01-07', time: '17:00', opensOn: '2026-12-01' };
const CALLED = 'a function';
const BEFORE_FIVE = '2027-01-07T21:59:59.000Z';

/** The view-model with every filing in it closing at `closing`; what is no plain data stays as it is. */
function closingAt<T>(value: T, closing: Closing): T {
  const { date, time, opensOn } = closing;
  const visit = (each: unknown): unknown => {
    if (Array.isArray(each)) return each.map(visit);
    if (typeof each !== 'object' || each === null) return each;
    if (Object.getPrototypeOf(each) !== Object.prototype || '$$typeof' in each) return each;
    const copy: Record<string, unknown> = {};
    for (const [key, held] of Object.entries(each)) copy[key] = visit(held);
    if ('filingDeadline' in copy && 'filingStatus' in copy) {
      copy['filingDeadline'] = { date, time, timezone: ZONE };
      copy['filingStatus'] = opensOn === null || opensOn > '2027-01-01' ? 'not_open_yet' : 'open';
      copy['filingOpens'] = opensOn;
    }
    if ('closesOn' in copy && 'closesTime' in copy && typeof copy['closesOn'] !== 'object') {
      Object.assign(copy, { closesOn: date, closesTime: time, timezone: ZONE });
      if ('opensOn' in copy) copy['opensOn'] = opensOn;
    }
    return copy;
  };
  return visit(value) as T;
}

type Screen = {
  name: string;
  draw: (closing: Closing) => ReactElement;
  before: string;
  after: string;
};

const SCREENS: readonly Screen[] = [
  {
    name: 'the run plan',
    draw: (at) => <RunPlanScreenView vm={closingAt(runPlanFixtures.runPlanOpen, at)} />,
    before: 'Closes Thu, Jan 7 at 5:00 pm Eastern.',
    after: 'The filing deadline has passed.',
  },
  {
    name: 'the grid of Explore',
    draw: (at) => <ExploreScreenView vm={closingAt(exploreFixtures.exploreGrid, at)} />,
    before: 'Jan 7',
    after: 'Filing is closed.',
  },
  {
    name: 'the search of Explore',
    draw: (at) => <ExploreScreenView vm={closingAt(exploreFixtures.exploreSearch, at)} />,
    before: 'Closes Thu, Jan 7 at 5:00 pm Eastern',
    after: 'Closed Thu, Jan 7',
  },
  {
    name: 'a place chosen on the map',
    draw: (at) => <ExploreScreenView vm={closingAt(exploreFixtures.exploreMapSelected, at)} />,
    before: 'closes Jan',
    after: 'closed Jan',
  },
  {
    name: 'the office',
    draw: (at) => <OfficeScreenView vm={closingAt(officeFixtures.officeReady, at)} />,
    before: 'Last day',
    after: 'Filing closed Thu, Jan 7.',
  },
  {
    name: 'the offices an account runs for',
    draw: (at) => <OwnProfileScreenView vm={closingAt(ownProfileFixtures.ownProfileRunning, at)} />,
    before: 'Closes Thu, Jan 7 at 5:00 pm Eastern',
    after: 'Closed Thu, Jan 7',
  },
  {
    name: 'the offices an account saved',
    draw: (at) => (
      <OwnProfileScreenView vm={closingAt(ownProfileFixtures.ownProfileBookmarksRows, at)} />
    ),
    before: 'Closes Thu, Jan 7 at 5:00 pm Eastern',
    after: 'Closed Thu, Jan 7',
  },
  {
    name: 'activity',
    draw: (at) => <ActivityScreenView vm={closingAt(activityFixtures.activityReminders, at)} />,
    before: 'closes',
    after: 'closed',
  },
  {
    name: 'the landing page',
    draw: (at) => <LandingScreenView vm={closingAt(landingFixtures.landingSample, at)} />,
    before: 'Filing closes today',
    after: 'Closed Thu, Jan 7',
  },
];

const text = (): string =>
  [...document.querySelectorAll('[aria-label]')]
    .map((element) => element.getAttribute('aria-label') ?? '')
    .concat(document.body.textContent)
    .join('\n');
const says = (words: string): boolean => text().includes(words);

beforeAll(async () => {
  await loadGestureParts();
  await loadExploreMapParts();
  await loadOfficeFundingPointer();
  await loadOnDemandPages();
  // The landing page is a part of its own, read when it is first drawn.
  renderWithProviders(<LandingScreenView vm={landingFixtures.landingSample} />);
  await screen.findByTestId('landing.screen', {}, { timeout: 30_000 });
  cleanup();
}, 60_000);

beforeEach(() => {
  // The device is three hours behind the office.
  vi.stubEnv('TZ', 'America/Los_Angeles');
  setViewport(390, 844);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Tells every box that asks for its size one, as the first layout does, until none is new. */
function layOut(): void {
  for (let round = 0; round < 4; round += 1) {
    act(() => {
      for (const element of document.querySelectorAll('*')) {
        const handler: unknown = Reflect.get(element, '__reactLayoutHandler');
        if (typeof handler !== 'function') continue;
        const layout = { x: 0, y: 0, width: 390, height: 600 };
        Reflect.apply(handler, element, [{ nativeEvent: { layout } }]);
      }
    });
  }
}

const pass = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

describe('a screen held open over a change of filing', () => {
  it.each(SCREENS)('$name turns at the closing hour', ({ draw, before, after }) => {
    vi.setSystemTime(new Date(BEFORE_FIVE));
    renderWithProviders(draw(AT_FIVE));
    layOut();
    expect(says(before), text().slice(0, 4000)).toBe(true);
    expect(says(after)).toBe(false);
    pass(999);
    expect(says(after)).toBe(false);
    pass(1);
    expect(says(after), text().slice(0, 4000)).toBe(true);
    expect(text()).not.toMatch(/days? to file/u);
  });

  const running = (at: Closing): ReactElement => (
    <OwnProfileScreenView vm={closingAt(ownProfileFixtures.ownProfileRunning, at)} />
  );

  it('has one timer for all of its rows, and none more for a second screen', () => {
    const screens = (
      <>
        {running(AT_FIVE)}
        <ExploreScreenView vm={closingAt(exploreFixtures.exploreSearch, AT_FIVE)} />
      </>
    );
    const timers = (drawn: ReactElement): number => {
      vi.setSystemTime(new Date(BEFORE_FIVE));
      renderWithProviders(drawn);
      layOut();
      // What draws the screens in has come.
      pass(900);
      const count = vi.getTimerCount();
      cleanup();
      vi.clearAllTimers();
      return count;
    };
    // Given a fixed time, the screens hold what else they wait for and no clock.
    const fixed = new Date(BEFORE_FIVE);
    const others = timers(
      <NowOverrideContext.Provider value={fixed}>{screens}</NowOverrideContext.Provider>,
    );
    expect(timers(screens)).toBe(others + 1);
  });

  it('opens at midnight in the office’s zone, with no word of a count before', () => {
    vi.setSystemTime(new Date('2027-01-05T04:59:59.000Z'));
    renderWithProviders(running({ ...AT_FIVE, opensOn: '2027-01-05' }));
    layOut();
    expect(says('Opens Tue, Jan 5')).toBe(true);
    expect(text()).not.toMatch(/days? to file/u);
    pass(1000);
    expect(says('Opens Tue, Jan 5')).toBe(false);
    expect(says('2 days to file')).toBe(true);
  });

  it('closes after the last minute of a day with no hour, also on the day the clocks change', () => {
    // March 14, 2027 has 23 hours in New York: its midnight comes at four in the morning, UTC.
    const at = { date: '2027-03-14', time: null, opensOn: '2026-12-01' };
    vi.setSystemTime(new Date('2027-03-14T06:30:00.000Z'));
    renderWithProviders(running(at));
    layOut();
    expect(says('Closes Sun, Mar 14')).toBe(true);
    pass(Date.parse('2027-03-15T03:59:59.000Z') - Date.parse('2027-03-14T06:30:00.000Z'));
    expect(says('Closes Sun, Mar 14')).toBe(true);
    pass(1000);
    expect(says('Closed Sun, Mar 14')).toBe(true);
  });

  it('shows an answer that comes after its own closing hour as closed at once', () => {
    vi.setSystemTime(new Date(BEFORE_FIVE));
    const later = { ...AT_FIVE, date: '2027-01-20' };
    const { rerender } = renderWithProviders(running(later));
    layOut();
    // Nothing on the screen changes at five, so its time stands at 4:59.
    pass(60_000);
    rerender(running(AT_FIVE));
    expect(says('Closed Thu, Jan 7')).toBe(true);
    expect(says('Closes Thu, Jan 7')).toBe(false);
  });

  it('is right when the window comes back, and still turns at the next change', () => {
    vi.setSystemTime(new Date('2027-01-06T20:00:00.000Z'));
    renderWithProviders(running(AT_FIVE));
    layOut();
    expect(says('1 day to file')).toBe(true);
    // The device slept: its timer did not run.
    vi.setSystemTime(new Date(BEFORE_FIVE));
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    expect(says('Closes today')).toBe(true);
    expect(says('0 days')).toBe(false);
    pass(1000);
    expect(says('Closed Thu, Jan 7')).toBe(true);
  });
});

describe('the name a screen reader says of a row', () => {
  /** Each row of the search with a day: its text and its name. */
  const rows = (closing: Closing, filingStatus: string): { text: string; name: string }[] => {
    vi.setSystemTime(new Date('2027-01-03T17:00:00.000Z'));
    const vm = closingAt(exploreFixtures.exploreSearch, closing);
    const stated = JSON.parse(
      JSON.stringify(vm, (key, value: unknown) =>
        key === 'filingStatus' ? filingStatus : typeof value === 'function' ? CALLED : value,
      ),
      (_key, value: unknown) => (value === CALLED ? (): void => undefined : value),
    ) as typeof vm;
    renderWithProviders(<ExploreScreenView vm={stated} />);
    layOut();
    // What a person can move to and that has a name of its own.
    const drawn = [...document.querySelectorAll<HTMLElement>('[aria-label]')];
    const offices = drawn.filter(
      (row) => row.textContent.includes('Jan 7') || row.textContent.includes('Jan 5'),
    );
    expect(offices.length).toBeGreaterThan(0);
    return offices.map((row) => ({
      text: row.textContent,
      name: row.getAttribute('aria-label') ?? '',
    }));
  };

  it('counts days to file while filing is open, and in no other state', () => {
    for (const { text: shown, name } of rows(AT_FIVE, 'open')) {
      expect(shown).toContain('4 days to file');
      expect(name).toContain('4 days to file');
    }
    const cases = [
      ['not_open_yet', '2027-01-05', 'Opens Tue, Jan 5'],
      ['not_open_yet', null, 'Closes Thu, Jan 7 at 5:00 pm Eastern'],
      ['opens_not_known', null, 'Closes Thu, Jan 7 at 5:00 pm Eastern'],
      ['closed', '2026-12-01', 'Closed Thu, Jan 7'],
    ] as const;
    for (const [status, opensOn, words] of cases) {
      cleanup();
      for (const { text: shown, name } of rows({ ...AT_FIVE, opensOn }, status)) {
        expect(shown, status).toContain(words);
        expect(name, status).toContain(words);
        expect(`${shown} ${name}`, status).not.toMatch(/days? to file|days? left/u);
      }
    }
  });
});
