import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';

import * as fixtures from '../view-models/person-record.fixtures';
import type {
  PersonRecordReadyData,
  PersonRecordViewModel,
} from '../view-models/person-record.types';
import { publicPageVisitor } from '../view-models/public-page-states';
import * as sections from '../view-models/record-section.fixtures';
import type { RecordSectionModel } from '../view-models/record-section.types';

import { PersonRecordScreenView } from './person-record-screen';
import { RecordSectionScreenView } from './record-section-screen';
import { loadPersonRecordPage } from '../components/person-record-page-loader';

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

const FIXTURES: Readonly<Record<string, PersonRecordViewModel>> = fixtures;
const SECTIONS: Readonly<Record<string, RecordSectionModel>> = sections;
const NOW = new Date('2026-11-15T17:00:00.000Z');
const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

type ReadyModel = Extract<PersonRecordViewModel, { status: 'ready' }>;

function frame(vm: PersonRecordViewModel): JSX.Element {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <PersonRecordScreenView vm={vm} />
    </NowOverrideContext.Provider>
  );
}

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: PersonRecordViewModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(frame(vm), options);
  return screen.getByTestId('record.screen');
}

function readyOf(vm: PersonRecordViewModel): ReadyModel {
  if (vm.status !== 'ready') {
    throw new Error('the fixture is not a ready state');
  }
  return vm;
}

function withData(vm: PersonRecordViewModel, over: Partial<PersonRecordReadyData>): ReadyModel {
  const ready = readyOf(vm);
  return { ...ready, data: { ...ready.data, ...over } };
}

/** Lets a sheet finish opening or closing. */
function settle(): void {
  act(() => {
    vi.advanceTimersByTime(2_000);
  });
}

beforeEach(() => {
  setViewport(...COMPACT);
});
afterEach(() => {
  vi.useRealTimers();
  setViewport(...COMPACT);
});

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

function controls(): HTMLElement[] {
  return [...screen.queryAllByRole('button'), ...screen.queryAllByRole('link')];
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

// What draws the loaded screen arrives on demand: loaded first, every case draws it at once.
beforeAll(async () => {
  await loadPersonRecordPage();
}, 60_000);

/** The fixtures of Lee Fixture, whose person row has no office line. */
const NO_OFFICE_LINE: ReadonlySet<string> = new Set([
  'recordDocumentsOnly',
  'recordNoRecordedVotes',
  'recordVotesNoTopic',
]);

describe('PersonRecordScreenView', () => {
  it('renders every fixture', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    expect(Object.keys(fixtures)).toEqual([
      'personRecordTermEnded',
      'personRecordLoading',
      'personRecordReady',
      'personRecordLoggedOut',
      'personRecordNotFound',
      'personRecordError',
      'personRecordOffline',
      'personRecordStale',
      'recordDocumentsOnly',
      'recordNoRecordedVotes',
      'recordPriorOffice',
      'recordAttendance',
      'recordCommittees',
      'recordExecutiveGovernor',
      'recordExecutive287g',
      'recordDocuments',
      'recordDocumentHeld',
      'recordLensMine',
      'recordLensAll',
      'recordLensNoIssues',
      'recordDepthTextScale',
      'recordVotesBoth',
      'recordVotesNoTopic',
    ]);
    // The officeholders of the executive fixtures: each under their own office.
    const executives: Readonly<Record<string, readonly [string, string, string]>> = {
      recordExecutiveGovernor: ['Morgan Fixture', 'Fixture State Governor', '/c/morgan-fixture'],
      recordExecutive287g: ['Casey Fixture', 'Fixture County Sheriff', '/c/casey-fixture'],
    };
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const [name, vm] of Object.entries(FIXTURES)) {
        const root = draw(vm);
        const at = `${name} ${String(viewport[0])}`;
        // The bar's title is the screen's one level 1 heading, in every state.
        const headings = within(root).getAllByRole('heading', { level: 1 });
        expect(
          headings.map((node) => node.textContent),
          at,
        ).toEqual(['Record']);
        expect(screen.getByTestId('shell.app-bar-back'), at).toBeDefined();
        if (vm.status === 'ready') {
          const person = screen.getByTestId('record.person');
          expect(person.textContent, at).toContain(vm.data.person.name);
          if (NO_OFFICE_LINE.has(name)) {
            expect(vm.data.person.line, at).toBeNull();
            expect(person.textContent, at).toBe('Lee Fixture');
            expect(person.getAttribute('href'), at).toBe('/c/lee-fixture');
          } else if (executives[name] !== undefined) {
            const [personName, office, href] = executives[name];
            expect(vm.data.person.name, at).toBe(personName);
            expect(vm.data.person.line, at).toBe(office);
            expect(person.textContent, at).toContain(office);
            expect(person.getAttribute('href'), at).toBe(href);
          } else {
            expect(vm.data.person.line, at).toBe('Fixture State Senator, District 9');
            expect(person.textContent, at).toContain(vm.data.person.line);
            expect(person.getAttribute('href'), at).toBe('/c/dana-fixture');
          }
          expect(follows(person, screen.getByTestId('record.section')), at).toBe(true);
        } else {
          expect(screen.queryByTestId('record.person'), at).toBeNull();
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('loading, error and offline', () => {
    // Loading: a row in the person's place, then the section's own loading.
    const loading = draw(fixtures.personRecordLoading);
    expect(within(loading).getByRole('region', { name: 'Record' }).getAttribute('aria-busy')).toBe(
      'true',
    );
    expect(screen.queryByTestId('record.person')).toBeNull();
    // Error and offline: the state's words and another try, which reaches its caller.
    for (const [name, vm] of [
      ['personRecordError', fixtures.personRecordError],
      ['personRecordOffline', fixtures.personRecordOffline],
    ] as const) {
      const onRetry = vi.fn<() => void>();
      if (vm.status !== 'error' && vm.status !== 'offline') {
        throw new Error('the fixture is not a failed state');
      }
      draw({ ...vm, onRetry });
      expect(screen.queryByTestId('record.section'), name).toBeNull();
      const retry = screen.getByTestId('record.screen-retry');
      expect(nameOf(retry), name).toBe('Try again');
      fireEvent.click(retry);
      expect(onRetry, name).toHaveBeenCalledTimes(1);
    }
    // Stale: the screen says the reader is offline, and every control that writes is off.
    draw(fixtures.personRecordStale);
    expect(screen.getByTestId('record.topic-0-family-0-report').textContent).toBe(
      'Needs a connection',
    );
    expect(screen.getByTestId('record.topic-0-family-0-report').getAttribute('aria-disabled')).toBe(
      'true',
    );
    draw(fixtures.personRecordReady);
    expect(screen.getByTestId('record.topic-0-family-0-report').textContent).toBe(
      'Report a problem',
    );
  });

  it('every section state under the person row', () => {
    vi.useFakeTimers();
    const names = Object.keys(sections);
    expect(names.length).toBeGreaterThanOrEqual(40);
    for (const name of names) {
      const section = SECTIONS[name] ?? null;
      if (section === null) {
        throw new Error(`${name} is no section state`);
      }
      const root = draw(withData(fixtures.personRecordReady, { section }));
      settle();
      // The person row, a rule, then the section: whatever state the section is in.
      const person = screen.getByTestId('record.person');
      const region = within(root).getByRole('region', { name: 'Record' });
      expect(follows(person, region), name).toBe(true);
      expect(region, name).toBe(screen.getByTestId('record.section'));
    }
  });

  it('the same section as the person page draws', () => {
    cleanup();
    renderWithProviders(
      <NowOverrideContext.Provider value={NOW}>
        <RecordSectionScreenView vm={sections.recordOwnWords} />
      </NowOverrideContext.Provider>,
    );
    const alone = screen.getByTestId('record.section').outerHTML;
    // The screen adds nothing to the section and takes nothing from it: there is no short form.
    draw(
      withData(fixtures.personRecordReady, {
        section: sections.recordOwnWords ?? { status: 'loading' },
      }),
    );
    expect(screen.getByTestId('record.section').outerHTML).toBe(alone);
  });

  it('own screen carries no call to act', () => {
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
        // Back, the person's page, the way to the method, the lines' own taps and what they open.
        for (const control of controls()) {
          const id = control.getAttribute('data-testid') ?? '';
          expect(id, name).toMatch(/^(?:shell\.app-bar-back|record\.[a-z0-9-]+)$/u);
        }
      }
    }
  });

  it('logged out', () => {
    const onReady = vi.fn<() => void>();
    const vm = withData(fixtures.personRecordLoggedOut, {
      publicPage: { ...publicPageVisitor, onReady },
    });
    cleanup();
    const view = renderWithProviders(frame(vm));
    // The page is the same page, told once that it has drawn.
    expect(screen.getByTestId('record.person')).toBeTruthy();
    expect(screen.getByTestId('record.section')).toBeTruthy();
    expect(onReady).toHaveBeenCalledTimes(1);
    view.rerender(frame({ ...vm, refreshing: true }));
    view.rerender(frame(withData(vm, { publicPage: { ...publicPageVisitor, onReady } })));
    expect(onReady).toHaveBeenCalledTimes(1);

    // "Report a problem" is the correction form's link, and there is no sheet to open.
    const reports = idsIn(screen.getByTestId('record.section')).filter((id) =>
      id.endsWith('-report'),
    );
    expect(reports.length).toBeGreaterThanOrEqual(2);
    for (const id of reports) {
      const report = screen.getByTestId(id);
      expect(nameOf(report), id).toBe('Report a problem with the correction form');
      expect(report.getAttribute('href'), id).toMatch(/\/support$/u);
    }
    expect(screen.queryByTestId('record.report-sheet')).toBeNull();
    // Nothing nudges the visitor: no control asks them to do anything for the person.
    for (const control of controls()) {
      expect(nameOf(control)).not.toMatch(
        /^(?:I'll help|Message|Claim|Run|Donate|Volunteer|Sign up|Join)\b/iu,
      );
    }
    // What the page says is what a signed-in reader's page says.
    const said = (root: HTMLElement): string[] =>
      [...root.querySelectorAll<HTMLElement>('[dir="auto"]')]
        .filter((node) => node.closest('[data-testid$="-report"]') === null)
        .map((node) => node.textContent);
    const visitor = said(screen.getByTestId('record.section'));
    onReady.mockClear();
    draw(fixtures.personRecordReady);
    expect(said(screen.getByTestId('record.section'))).toEqual(visitor);
    // A signed-in reader's page tells nobody.
    expect(onReady).not.toHaveBeenCalled();
  });

  it('not found', () => {
    draw(fixtures.personRecordNotFound);
    const state = screen.getByTestId('record.not-found');
    expect(within(state).getByText('That page is not available.')).toBeTruthy();
    const action = screen.getByTestId('record.not-found-action');
    expect(nameOf(action)).toBe('Explore offices');
    expect(action.getAttribute('href')).toBe('/explore');
    expect(screen.queryByTestId('record.section')).toBeNull();
    expect(screen.queryByTestId('record.person')).toBeNull();
  });
});
