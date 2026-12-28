import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { RecordCoverage } from './record-coverage';
import type { RecordCoverageProps } from './record-coverage';
import { GROUND, PREVIEW, STATES } from './record-coverage.fixtures';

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
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'noVotesYet',
  'incomplete',
  'noVoteData',
  'documentsOnly',
  'noRecordedVotes',
  'noCoveredOffice',
] as const;

const ALL: Readonly<Record<StateName, RecordCoverageProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], a, button';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];
/** A second label and URL to check that the component takes both from its props. */
const MINUTES = { label: "The body's own minutes", url: 'https://www.example.org/minutes' };

beforeEach(() => {
  setViewport(390, 844);
});
afterEach(() => {
  setViewport(390, 844);
});

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one coverage line in place of whatever was drawn before, and gives back its root. */
function draw(props: RecordCoverageProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<RecordCoverage {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')];
}

describe('RecordCoverage', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const root = draw(fixture, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          expect(root.textContent, name).toBe(fixture.text + (fixture.link?.label ?? ''));
          const line = screen.getByText(fixture.text);
          expect(parseFloat(line.style.fontSize), name).toBeCloseTo(16 * scale);
          expect(line.style.fontFamily, name).toBe(typography.body.style.fontFamily);
          expect(line.style.color, name).toBe(written(color[theme].text));
          if (fixture.link !== null) {
            const label = screen.getByText(fixture.link.label);
            expect(parseFloat(label.style.fontSize), name).toBeCloseTo(16 * scale);
            expect(label.style.fontFamily, name).toBe(typography.body.style.fontFamily);
          }
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.record-coverage-${kebab(state)}`);
      if (state !== 'documentsOnly') expect(ALL[state].link, state).toBeNull();
    }
    expect(STATES.documentsOnly.text).toBe('This body publishes votes only as documents.');
    expect(STATES.noRecordedVotes.text).toBe('This office does not cast recorded votes.');
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('never an empty state', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state]);
      expect(root.querySelectorAll(PRESSABLE), state).toHaveLength(
        state === 'documentsOnly' ? 1 : 0,
      );
      expect(root.querySelectorAll('[role="heading"]'), state).toHaveLength(0);
      expect(root.querySelectorAll('svg, img, [role="img"]'), state).toHaveLength(0);
    }
  });

  it('the minutes link', () => {
    const root = draw({ ...STATES.documentsOnly, testID: 'record.coverage' });
    const link = within(root).getByRole('link', {
      name: "The body's minutes and votes page, opens in your browser",
    });
    expect(within(root).getAllByRole('link')).toHaveLength(1);
    expect(link).toBe(screen.getByTestId('record.coverage-link'));
    expect(link.getAttribute('href')).toBe('https://fixturecounty.example.org/meetings/minutes');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')?.split(' ')).toEqual(
      expect.arrayContaining(['noopener', 'noreferrer', 'nofollow']),
    );
    expect(words(root).map((node) => node.textContent)).toEqual([
      'This body publishes votes only as documents.',
      "The body's minutes and votes page",
    ]);
  });

  it('no link otherwise', () => {
    for (const state of STATE_NAMES) {
      if (state === 'documentsOnly') continue;
      const root = draw({ ...ALL[state], testID: 'record.coverage' });
      expect(screen.queryByTestId('record.coverage-link'), state).toBeNull();
      expect(within(root).queryByRole('link'), state).toBeNull();
    }
  });

  it('has a label and a role', () => {
    // Where a body's own page is sent, it is a link that leaves the app, named by its words.
    const root = draw({ ...STATES.noVoteData, link: MINUTES });
    const link = within(root).getByRole('link');
    expect(link.textContent).toBe(MINUTES.label);
    expect(link.getAttribute('aria-label')).toContain(MINUTES.label);
    expect(link.getAttribute('href')).toBe(MINUTES.url);
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(fixture.testID);
      expect(screen.queryByTestId(`${fixture.testID}-link`), state).toBe(
        within(root).queryByRole('link'),
      );
    }
    const fixture = { ...STATES.noVoteData, link: MINUTES };
    const root = draw(fixture);
    expect(within(root).getByRole('link')).toBe(screen.getByTestId(`${fixture.testID}-link`));
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      for (const fixture of [ALL[state], { ...ALL[state], link: MINUTES }]) {
        const root = draw(fixture, { reducedMotion: true });
        for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
          expect(AT_REST, state).toContain(part.style.transform);
          expect(part.style.transition, state).toBe('');
          expect(part.style.animationName, state).toBe('');
        }
      }
    }
  });

  it('44-point targets', () => {
    for (const scale of [1, 1.3]) {
      // The link stands in a row of its own that is a target high.
      const fixture = STATES.documentsOnly;
      draw(fixture, { textScale: scale });
      const link = screen.getByTestId(`${fixture.testID}-link`);
      const row = link.querySelector<HTMLElement>('[style*="min-height"]');
      expect(parseFloat(row?.style.minHeight ?? '0'), String(scale)).toBeGreaterThanOrEqual(
        size.target,
      );
      // The underline stands under the words, not at the foot of the row.
      expect(row?.querySelectorAll('[style*="border-bottom-width"]'), String(scale)).toHaveLength(
        1,
      );
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    setViewport(360, 740);
    for (const state of STATE_NAMES) {
      const root = draw({ ...ALL[state], link: ALL[state].link ?? MINUTES }, { textScale: 1.3 });
      expect(words(root).length, state).toBeGreaterThanOrEqual(2);
      for (const node of words(root)) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
    }
  });
});
