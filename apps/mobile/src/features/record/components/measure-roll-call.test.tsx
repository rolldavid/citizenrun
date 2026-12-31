import { cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { size } from '@/ui/tokens';

import { MeasureRollCall } from './measure-roll-call';
import type { MeasureRollCallProps } from './measure-roll-call';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const BASE: MeasureRollCallProps = {
  id: 'rc-101',
  meta: 'May 4, 2026 · Fixture Senate',
  motion: 'Motion: On final passage',
  plainWords: null,
  tally: '54 yes, 46 no. Result: Passed.',
  partyTallies: { text: 'Democratic 44 yes, 6 no; Republican 10 yes, 40 no' },
  tags: [],
  markers: [],
  onVersion: 'On version ih',
  link: { label: 'Official record', url: 'https://clerk.example.org/votes/101' },
  testID: 'measure.roll-call-0',
};

const STATES = {
  whole: BASE,
  procedural: {
    ...BASE,
    plainWords: 'A yes vote stopped this measure.',
    tags: [
      {
        label: 'Lopsided vote',
        spoken: 'Lopsided vote: fewer than 10% voted on the losing side.',
      },
    ],
    markers: ['The text changed after this vote.'],
  },
  noResult: {
    ...BASE,
    tally: null,
    partyTallies: null,
    onVersion: null,
    link: null,
  },
} as const satisfies Readonly<Record<string, MeasureRollCallProps>>;

function draw(props: MeasureRollCallProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<MeasureRollCall {...props} />, options);
  return screen.getByTestId(props.testID);
}

describe('MeasureRollCall', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const [name, props] of Object.entries(STATES)) {
          const root = draw(props, { theme, textScale: scale });
          expect(root.textContent, name).toContain(props.meta);
          expect(root.textContent, name).toContain(props.motion);
          if (props.tally !== null) {
            expect(root.textContent, name).toContain(props.tally);
          }
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('has a label, a role, a testID and a 44-point target on the official link', () => {
    const root = draw(BASE);
    const link = within(root).getByTestId('measure.roll-call-0-link');
    expect(link.getAttribute('href')).toBe(BASE.link?.url);
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.getAttribute('target')).toBe('_blank');
    const row = link.querySelector<HTMLElement>('[style*="min-height"]');
    expect(row?.style.minHeight).toBe(`${String(size.target)}px`);
  });

  it('respects reduced motion and 130% text without fixed heights', () => {
    for (const reducedMotion of [true, false]) {
      const root = draw(STATES.procedural, { reducedMotion, textScale: 1.3 });
      for (const node of root.querySelectorAll<HTMLElement>('[dir="auto"]')) {
        expect(node.style.height).toBe('');
        expect(node.style.maxHeight).toBe('');
        expect(node.style.cssText).not.toContain('line-clamp');
      }
    }
  });

  it('says nothing in the place of a result nobody has', () => {
    const root = draw(STATES.noResult);
    expect(root.textContent).toBe(`${BASE.meta}${BASE.motion}`);
  });

  it('says what kind of vote it was in a tag, read out with its meaning', () => {
    const root = draw(STATES.procedural);
    const tag = within(root).getByRole('img', {
      name: 'Lopsided vote: fewer than 10% voted on the losing side.',
    });
    expect(tag.textContent).toBe('Lopsided vote');
    expect(within(draw(BASE)).queryAllByRole('img')).toHaveLength(0);
  });

  it('draws no person or member vote option', () => {
    for (const [name, props] of Object.entries(STATES)) {
      const root = draw(props);
      expect(root.textContent, name).not.toMatch(/\bVoted (?:yes|no)\b/u);
      expect(root.querySelector('a[href^="/c/"]'), name).toBeNull();
    }
  });
});
