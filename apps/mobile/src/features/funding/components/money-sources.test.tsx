import { cleanup, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size } from '@/ui/tokens';

import { MoneySources } from './money-sources';
import type { MoneySourcesProps } from './money-sources';

// react-native-svg names its CommonJS build as `main`. The test resolver picks that build, and it
// loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);

const TEST_ID = 'funding.sources';
const COMPACT = [430, 932] as const;
const SMALL = [360, 740] as const;

// Every category is a generic industry or interest, and every figure is invented. No company and
// no person is named.
const READY: MoneySourcesProps = {
  title: 'Where the money comes from',
  lines: [
    '72.0% of itemized receipts could be classified.',
    'Named gifts to this committee: $1,842,200.',
  ],
  columns: { group: 'Group', share: 'Share' },
  groups: [
    { id: 'health', name: 'Health care', share: '22.0%' },
    { id: 'education', name: 'Education', share: '17.0%' },
    { id: 'real_estate', name: 'Real estate', share: '13.0%' },
    { id: 'environment', name: 'Environmental groups', share: '10.0%' },
    { id: 'not_classified', name: 'Not classified', share: '28.0%' },
  ],
  basis: null,
  method: {
    text: 'Grouped by employer and occupation; some with an AI model.',
    label: 'How donors are grouped',
    href: '/how-we-count#sources',
  },
  receipt: {
    text: 'disclosure.example.org. Checked Oct 30.',
    url: 'https://disclosure.example.org/filings/summary',
  },
  testID: TEST_ID,
};

const STATES = {
  ready: READY,
  // Few contributions could be placed: the not-classified share is the largest row, and still last.
  fewClassified: {
    ...READY,
    lines: [
      '18.0% of itemized receipts could be classified.',
      'Named gifts to this committee: $1,842,200.',
    ],
    groups: [
      { id: 'agriculture', name: 'Agriculture', share: '11.0%' },
      { id: 'construction', name: 'Construction', share: '7.0%' },
      { id: 'not_classified', name: 'Not classified', share: '82.0%' },
    ],
  },
  // Long names at 130% text: a name wraps inside its row and its share keeps its column.
  textScale: {
    ...READY,
    groups: [
      {
        id: 'long',
        name: 'Finance, insurance, real estate, accounting and every other professional service',
        share: '100.0%',
      },
      ...READY.groups,
    ],
  },
} satisfies Readonly<Record<string, MoneySourcesProps>>;

beforeEach(() => {
  setViewport(...COMPACT);
});
afterEach(() => {
  setViewport(...COMPACT);
});

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function draw(props: MoneySourcesProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<MoneySources {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** The rows of the table under its head, each as the words of its cells. */
function rowsOf(root: HTMLElement): string[][] {
  return within(within(root).getByRole('table'))
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    );
}

describe('MoneySources', () => {
  it('ready: the lines, the table in the order given, the method and the filing', () => {
    setViewport(...COMPACT);
    for (const theme of ['light', 'dark'] as const) {
      const root = draw(STATES.ready, { theme });
      expect(within(root).getByRole('heading', { level: 3 }).textContent).toBe(
        'Where the money comes from',
      );
      // The sent lines are sentences in body, each whole.
      for (const text of READY.lines) {
        const line = within(root).getByText(text);
        expect(parseFloat(line.style.fontSize), text).toBe(16);
        expect(line.style.color, text).toBe(written(color[theme].text));
      }
      // A table of two columns named by the block, its rows in the order given.
      const table = within(root).getByRole('table', { name: 'Where the money comes from' });
      expect(
        within(table)
          .getAllByRole('columnheader')
          .map((head) => head.textContent),
      ).toEqual(['Group', 'Share']);
      expect(rowsOf(root)).toEqual(READY.groups.map((group) => [group.name, group.share]));
      // The shares are fixed-width figures at the right of their column, in the row's own type.
      for (const group of READY.groups) {
        const share = within(table).getByText(group.share ?? '');
        expect(share.style.fontVariant, group.id).toContain('tabular-nums');
        expect(['end', 'right'], group.id).toContain(share.style.textAlign);
        expect(parseFloat(share.style.fontSize), group.id).toBe(16);
      }
      // How the groups were made, quietly, with the way to the published rule.
      const method = within(root).getByText(
        'Grouped by employer and occupation; some with an AI model.',
      );
      expect(parseFloat(method.style.fontSize)).toBe(13);
      expect(method.style.color).toBe(written(color[theme].textSecondary));
      const link = within(root).getByTestId('funding.sources-method');
      expect(link.textContent).toBe('How donors are grouped');
      expect(link.getAttribute('href')).toBe('/how-we-count#sources');
      expect(link.getAttribute('target')).toBeNull();
      // The filing the figures were read from opens outside the app.
      const receipt = within(root).getByTestId('funding.sources-receipt');
      expect(receipt.textContent).toBe('disclosure.example.org. Checked Oct 30.');
      expect(receipt.getAttribute('href')).toBe('https://disclosure.example.org/filings/summary');
      expect(receipt.getAttribute('target')).toBe('_blank');
      expect(receipt.getAttribute('rel')).toBe('noopener noreferrer nofollow');
      // Each link in a line of its own keeps a target's height.
      for (const target of [link, receipt]) {
        const holder = target.querySelector<HTMLElement>('[style*="min-height"]');
        expect(parseFloat(holder?.style.minHeight ?? '0')).toBeGreaterThanOrEqual(size.target);
      }
    }
  });

  it('fewClassified: the same table, the not-classified share last as given', () => {
    const root = draw(STATES.fewClassified);
    expect(root.textContent).toContain('18.0% of itemized receipts could be classified.');
    expect(rowsOf(root)).toEqual([
      ['Agriculture', '11.0%'],
      ['Construction', '7.0%'],
      ['Not classified', '82.0%'],
    ]);
    // The order is the order given, whatever the shares are: nothing is sorted here.
    const turned = draw({
      ...STATES.fewClassified,
      groups: [...STATES.fewClassified.groups].reverse(),
    });
    expect(rowsOf(turned).map(([name]) => name)).toEqual([
      'Not classified',
      'Construction',
      'Agriculture',
    ]);
    // No row is added for a remainder and no total is drawn.
    expect(rowsOf(turned)).toHaveLength(3);
    expect(turned.textContent).not.toMatch(/100(?:\.0)?%/u);
  });

  it('textScale: a long name wraps in its row and nothing is cut', () => {
    setViewport(...SMALL);
    const root = draw(STATES.textScale, { textScale: 1.3 });
    const long = within(root).getByText(
      'Finance, insurance, real estate, accounting and every other professional service',
    );
    // The name is not held to one line, so it is never cut with an ellipsis.
    expect(long.style.whiteSpace).not.toBe('nowrap');
    expect(long.style.textOverflow).not.toBe('ellipsis');
    expect(parseFloat(long.style.fontSize)).toBeCloseTo(16 * 1.3);
    // The share keeps a column of its own width, so the names take the rest.
    const share = within(root).getByText('100.0%');
    const cell = share.closest<HTMLElement>('[role="cell"]');
    expect(parseFloat(cell?.style.width ?? '0')).toBeGreaterThan(0);
    expect(rowsOf(root)).toHaveLength(STATES.textScale.groups.length);
    expect(root.textContent).toContain('How donors are grouped');
  });

  it('no color per group', () => {
    for (const theme of ['light', 'dark'] as const) {
      const root = draw(STATES.ready, { theme });
      const table = within(root).getByRole('table');
      const rows = within(table).getAllByRole('row').slice(1);
      // Every name and every share is set in the one text color, whatever the group.
      const colors = new Set(
        rows.flatMap((row) =>
          [...row.querySelectorAll<HTMLElement>('[dir="auto"]')].map((node) => node.style.color),
        ),
      );
      expect([...colors]).toEqual([written(color[theme].text)]);
      // The only grounds are the page's and the surface's, by turns: a row's place, not its group.
      const grounds = rows.map((row) => row.style.backgroundColor);
      expect(grounds).toEqual(
        rows.map((_row, index) =>
          written(index % 2 === 0 ? color[theme].bg : color[theme].surface),
        ),
      );
      // A table and nothing else: no bar, meter, chart, picture or icon stands for a share.
      expect(
        root.querySelector('svg, img, canvas, [role="meter"], [role="progressbar"], [role="img"]'),
      ).toBeNull();
      // No row's share sets a width, a height or a fill anywhere in its row.
      for (const row of rows) {
        for (const part of row.querySelectorAll<HTMLElement>('*')) {
          expect(part.style.width).not.toMatch(/%$/u);
        }
      }
    }
  });

  it('draws only what it is given', () => {
    // A sentence that holds its own figure keeps its row and leaves the share's column empty.
    const whole = draw({
      ...READY,
      groups: [{ id: 'whole', name: 'Smaller groups together, as sent.', share: null }],
    });
    expect(rowsOf(whole)).toEqual([['Smaller groups together, as sent.', '']]);
    expect(whole.textContent).not.toContain('not known yet');
    // No group: no table. No method line and no filing: neither is drawn, and the link stays.
    const bare = draw({
      ...READY,
      groups: [],
      method: { ...READY.method, text: null },
      receipt: null,
    });
    expect(within(bare).queryByRole('table')).toBeNull();
    expect(within(bare).queryByTestId('funding.sources-receipt')).toBeNull();
    expect(bare.textContent).not.toContain('Grouped by employer');
    expect(within(bare).getByTestId('funding.sources-method')).toBeTruthy();
  });
});
