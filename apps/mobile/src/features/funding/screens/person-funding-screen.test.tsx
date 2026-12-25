import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { publicPageVisitor } from '@/features/record/fixtures';
import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';

import * as sections from '../view-models/funding-section.fixtures';
import * as fixtures from '../view-models/person-funding.fixtures';
import type {
  PersonFundingReadyData,
  PersonFundingViewModel,
} from '../view-models/person-funding.types';

import { PersonFundingScreenView } from './person-funding-screen';
import { loadPersonFundingPage } from '../components/person-funding-page-loader';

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

const FIXTURES: Readonly<Record<string, PersonFundingViewModel>> = fixtures;
const NOW = new Date('2026-11-02T17:00:00.000Z');
const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

type ReadyModel = Extract<PersonFundingViewModel, { status: 'ready' }>;

function frame(vm: PersonFundingViewModel): JSX.Element {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <PersonFundingScreenView vm={vm} />
    </NowOverrideContext.Provider>
  );
}

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: PersonFundingViewModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(frame(vm), options);
  return screen.getByTestId('funding.screen');
}

function readyOf(vm: PersonFundingViewModel): ReadyModel {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm;
}

function withData(vm: PersonFundingViewModel, over: Partial<PersonFundingReadyData>): ReadyModel {
  const ready = readyOf(vm);
  return { ...ready, data: { ...ready.data, ...over } };
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

function controls(): HTMLElement[] {
  return [
    ...screen.queryAllByRole('button'),
    ...screen.queryAllByRole('link'),
    ...screen.queryAllByRole('radio'),
    ...screen.queryAllByRole('combobox'),
  ];
}

/** The ids inside `root`, in the order drawn. */
function idsIn(root: HTMLElement): string[] {
  return [...root.querySelectorAll('[data-testid]')].map(
    (part) => part.getAttribute('data-testid') ?? '',
  );
}

/** True when `after` stands later on the page than `before`. */
function follows(before: Element, after: Element): boolean {
  return (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** Keeps the test page where it is while `press` follows links: the page under test has nowhere to go. */
function withoutLeaving(press: () => void): void {
  const stay = (event: Event): void => {
    event.preventDefault();
  };
  window.addEventListener('click', stay, true);
  press();
  window.removeEventListener('click', stay, true);
}

// What draws the loaded screen arrives on demand: loaded first, every case draws it at once.
beforeAll(async () => {
  await loadPersonFundingPage();
}, 60_000);

describe('PersonFundingScreenView', () => {
  it('renders every fixture', { timeout: 30_000 }, () => {
    const errors = vi.spyOn(console, 'error');
    expect(Object.keys(FIXTURES)).toHaveLength(23);
    for (const [viewport, theme] of [
      [COMPACT, 'light'],
      [EXPANDED, 'dark'],
    ] as const) {
      setViewport(viewport[0], viewport[1]);
      for (const [name, vm] of Object.entries(FIXTURES)) {
        const root = draw(vm, { theme });
        for (const leak of ['{{', 'funding:', 'record:', 'errors:', 'common:', 'profile:']) {
          expect(document.body.textContent, `${name}: ${leak}`).not.toContain(leak);
        }
        // The bar's title is the screen's one level 1 heading in every state.
        const headings = screen.getAllByRole('heading', { level: 1 });
        expect(
          headings.map((each) => each.textContent),
          name,
        ).toEqual(['Funding']);
        expect(screen.getByTestId('shell.app-bar-back'), name).toBeTruthy();
        for (const control of controls()) {
          expect(nameOf(control), name).not.toBe('');
          expect(control.getAttribute('data-testid') ?? '', `${name}: ${nameOf(control)}`).toMatch(
            /^(?:[a-z0-9-]+\.[a-z0-9-]+|funding\.scope-WA(?:-FIXCO)?)$/u,
          );
        }
        if (vm.status === 'ready') {
          // The person, a rule, then the section.
          const person = screen.getByTestId('funding.person');
          const section = screen.getByTestId('funding.section');
          expect(root.contains(person), name).toBe(true);
          expect(follows(person, section), name).toBe(true);
          expect(nameOf(person), name).toContain(vm.data.person.name);
          expect(person.getAttribute('href'), name).toBe(vm.data.person.href);
          const member = [
            'fundingState',
            'fundingStateAsFiled',
            'fundingStateAsFiledNoSummary',
            'fundingBundled',
            'fundingLocalScope',
            'fundingStatewideScope',
            'fundingCampaignSpending',
            'fundingSpendingPeopleOnly',
            'fundingLobbying',
            'fundingSources',
            'fundingSourcesFewClassified',
            'fundingDepthTextScale',
          ].includes(name);
          expect(person.textContent, name).toContain(
            member ? 'Fixture House member' : 'U.S. Representative',
          );
        } else {
          expect(screen.queryByTestId('funding.person'), name).toBeNull();
        }
      }
    }
    setViewport(...COMPACT);
    expect(errors).not.toHaveBeenCalled();
  });

  it('loading, error and offline', () => {
    setViewport(...COMPACT);
    const loading = draw(fixtures.personFundingLoading);
    // A row in the person's place, then the section in its own loading shape.
    expect(within(loading).getByTestId('funding.section').getAttribute('aria-busy')).toBe('true');
    expect(loading.querySelectorAll('[role="progressbar"]').length).toBeGreaterThanOrEqual(2);

    const onRetry = vi.fn<() => void>();
    draw({ status: 'error', code: 'internal', onRetry });
    expect(screen.getByText("This didn't load.")).toBeTruthy();
    expect(screen.getByText('Something went wrong on our side. Try again.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('funding.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    draw({ status: 'offline', onRetry });
    expect(screen.getByText('No connection.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('funding.screen-retry'));
    expect(onRetry).toHaveBeenCalledTimes(2);

    // Shown from what was kept: the page stays, under the line that says so.
    draw(fixtures.personFundingStale);
    expect(screen.getByText('No connection. This may be out of date.')).toBeTruthy();
    expect(screen.getByTestId('funding.section')).toBeTruthy();
  });

  it('every section state under the person row', { timeout: 30_000 }, () => {
    setViewport(...COMPACT);
    const base = fixtures.personFundingReady;
    for (const [name, section] of Object.entries(sections)) {
      if (section === null) {
        continue;
      }
      const root = draw(withData(base, { section }));
      const person = screen.getByTestId('funding.person');
      const drawn = screen.getByTestId('funding.section');
      expect(follows(person, drawn), name).toBe(true);
      expect(root.contains(drawn), name).toBe(true);
      expect(screen.getAllByTestId('funding.section'), name).toHaveLength(1);
      // The section's own heading is level 2 under the screen's level 1.
      expect(within(drawn).getByRole('heading', { level: 2, name: 'Funding' }), name).toBeTruthy();
      if (section.status === 'loading') {
        expect(drawn.getAttribute('aria-busy'), name).toBe('true');
      }
      if (section.status === 'error') {
        expect(within(drawn).getByTestId('funding.section-retry'), name).toBeTruthy();
      }
    }
  });

  it('changing the office line leaves state funding untouched', () => {
    const vm = readyOf(fixtures.fundingState);
    draw(vm);
    const original = screen.getByTestId('funding.section').outerHTML;
    draw(withData(vm, { person: { ...vm.data.person, line: 'Fixture Senate member' } }));
    expect(screen.getByTestId('funding.person').textContent).toContain('Fixture Senate member');
    expect(screen.getByTestId('funding.section').outerHTML).toBe(original);
  });

  it('the same section as the person page draws', () => {
    setViewport(...COMPACT);
    draw(fixtures.personFundingReady);
    const onScreen = screen.getByTestId('funding.section').outerHTML;
    cleanup();
    // The screen adds nothing to the section and takes nothing from it.
    draw(
      withData(fixtures.personFundingReady, {
        section: sections.fundingReady ?? { status: 'loading' },
      }),
    );
    expect(screen.getByTestId('funding.section').outerHTML).toBe(onScreen);
  });

  it('own screen carries no call to act', { timeout: 30_000 }, () => {
    setViewport(...COMPACT);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      const ids = idsIn(root);
      for (const id of [
        'person.donate',
        'person.volunteer',
        'person.help-button',
        'person.claim',
        'profile.message-button',
        'office.run-button',
      ]) {
        expect(ids, `${name}: ${id}`).not.toContain(id);
      }
      for (const control of controls()) {
        expect(nameOf(control), name).not.toMatch(
          /^(?:I'll help|Message|Claim|Run|Donate|Volunteer|Follow)\b/iu,
        );
      }
      if (vm.status === 'ready') {
        // Back, the person's page, the way to the method, the rows' own taps and what they open.
        for (const control of controls()) {
          const id = control.getAttribute('data-testid') ?? '';
          expect(id, name).toMatch(
            /^(?:shell\.app-bar-back|funding\.[a-z0-9-]+|funding\.scope-WA(?:-FIXCO)?)$/u,
          );
        }
      }
    }
  });

  it('logged out', () => {
    setViewport(...COMPACT);
    const onReady = vi.fn<() => void>();
    const vm = withData(fixtures.personFundingLoggedOut, {
      publicPage: { ...publicPageVisitor, onReady },
    });
    cleanup();
    const view = renderWithProviders(frame(vm));
    // The page is the same page, told once that it has drawn.
    expect(screen.getByTestId('funding.person')).toBeTruthy();
    expect(screen.getByTestId('funding.section')).toBeTruthy();
    expect(onReady).toHaveBeenCalledTimes(1);
    view.rerender(frame({ ...vm, refreshing: true }));
    view.rerender(frame(withData(vm, { publicPage: { ...publicPageVisitor, onReady } })));
    expect(onReady).toHaveBeenCalledTimes(1);

    // "Report a problem" is the correction form's link, and there is no sheet to open.
    withoutLeaving(() => {
      fireEvent.click(screen.getByTestId('funding.group-campaign-row-0-receipt'));
    });
    const report = screen.getByTestId('funding.detail-report');
    expect(nameOf(report)).toBe('Report a problem with the correction form');
    expect(report.getAttribute('href')).toMatch(/\/support$/u);
    expect(screen.queryByTestId('record.report-sheet')).toBeNull();
    // Nothing asks the visitor to do anything for the person.
    for (const control of controls()) {
      expect(nameOf(control)).not.toMatch(/^(?:I'll help|Message|Claim|Run|Donate|Volunteer)\b/iu);
    }

    // A signed-in reader's page tells nobody.
    onReady.mockClear();
    draw(fixtures.personFundingReady);
    expect(onReady).not.toHaveBeenCalled();
  });

  it('a link to a row opens its detail', () => {
    setViewport(...COMPACT);
    draw(fixtures.personFundingRowLink);
    const detail = screen.getByTestId('funding.detail');
    const row = readyOf(fixtures.personFundingRowLink).data.section;
    if (row.status !== 'ready') {
      throw new Error('the fixture has no ready section');
    }
    const first = row.data.money.periods[0]?.groups[0]?.rows[0];
    if (first === undefined) {
      throw new Error('the fixture has no row');
    }
    expect(within(detail).getByRole('heading', { name: first.committee.name })).toBeTruthy();
    draw(fixtures.personFundingReady);
    expect(screen.queryByTestId('funding.detail')).toBeNull();
  });

  it('not found', () => {
    setViewport(...COMPACT);
    draw(fixtures.personFundingNotFound);
    const state = screen.getByTestId('funding.not-found');
    expect(within(state).getByText('That page is not available.')).toBeTruthy();
    const action = screen.getByTestId('funding.not-found-action');
    expect(nameOf(action)).toBe('Explore offices');
    expect(action.getAttribute('href')).toBe('/explore');
    expect(screen.queryByTestId('funding.section')).toBeNull();
    expect(screen.queryByTestId('funding.person')).toBeNull();
  });

  it('renders the named committees rows when opened from a topic line', () => {
    setViewport(...COMPACT);
    draw(fixtures.personFundingFromTopic);
    expect(screen.getByTestId('funding.person')).toBeTruthy();
    expect(screen.getByTestId('funding.topic-rows-campaign').textContent).toBe(
      'Rows of the committees named on the topic line.',
    );
    expect(screen.getByTestId('funding.topic-rows-earmarked').textContent).toBe(
      'Rows of the committees named on the topic line.',
    );
    for (const control of controls()) {
      expect(nameOf(control)).not.toMatch(/^(?:I'll help|Message|Claim|Run)\b/iu);
    }
  });
});
