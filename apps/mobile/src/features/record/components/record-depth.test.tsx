import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import type { RecordLensChoice } from '@/ui/present/present-record';
import { color, size } from '@/ui/tokens';

import { CommitteeList } from './committee-list';
import type { CommitteeListProps } from './committee-list';
import { DocumentRow } from './document-row';
import type { DocumentRowProps } from './document-row';
import { ExecActionRow } from './exec-action-row';
import type { ExecActionRowProps } from './exec-action-row';
import { BodyDepth, DocumentsBlock, ExecutiveBlock } from './record-depth';
import { RecordLens } from './record-lens';
import type { RecordLensProps } from './record-lens';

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

// Every committee, office, agency, publisher and document here is invented.
const THEMES = ['light', 'dark'] as const;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')];
}

/** The colors of the words under `root`, without those of its links and its buttons. */
function wordColors(root: HTMLElement): Set<string> {
  return new Set(
    words(root)
      .filter((node) => node.closest('a, button') === null && node.textContent !== '')
      .map((node) => node.style.color)
      .filter((value) => value !== ''),
  );
}

function draw(element: JSX.Element, testID: string, options: RenderWithProvidersOptions = {}) {
  cleanup();
  renderWithProviders(element, options);
  return screen.getByTestId(testID);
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

afterEach(() => {
  cleanup();
});

const SEATS: CommitteeListProps = {
  title: 'Committees',
  seats: [
    {
      key: 'zz-senate-ways-and-means:0',
      line: 'Chair, Fixture Committee on Ways and Means.',
      parent: null,
    },
    {
      key: 'zz-senate-transportation-rail:1',
      line: 'Co-chair, Fixture Subcommittee on Rail.',
      parent: 'Fixture Committee on Transportation',
    },
  ],
  testID: 'record.body-0-committees',
};

describe('CommitteeList', () => {
  it('one sentence per seat, in the order given, and nothing of where it was read', () => {
    for (const theme of THEMES) {
      const list = draw(<CommitteeList {...SEATS} />, SEATS.testID, { theme });
      expect(within(list).getByText('Committees')).not.toBeNull();
      const items = within(list).getAllByRole('listitem');
      expect(items.map((item) => words(item)[0]?.textContent)).toEqual([
        'Chair, Fixture Committee on Ways and Means.',
        'Co-chair, Fixture Subcommittee on Rail.',
      ]);
      // A subcommittee names the committee it belongs to, as its source writes it.
      expect(within(items[1] as HTMLElement).getByText('Fixture Committee on Transportation'));
      expect(
        within(items[0] as HTMLElement).queryByText('Fixture Committee on Transportation'),
      ).toBe(null);
      expect(within(list).queryByRole('link')).toBeNull();
      expect(within(list).queryByRole('button')).toBeNull();
    }
  });

  it('a chair and a member look alike', () => {
    for (const theme of THEMES) {
      const list = draw(<CommitteeList {...SEATS} />, SEATS.testID, { theme });
      const [chair, other] = within(list)
        .getAllByRole('listitem')
        .map((item) => words(item)[0]);
      expect(chair?.style.cssText).toBe(other?.style.cssText);
      expect(chair?.style.color).toBe(written(color[theme].text));
      // No tag, mark or picture stands for a role.
      expect(list.querySelectorAll('svg, img, canvas')).toHaveLength(0);
      expect(wordColors(list)).toEqual(
        new Set([written(color[theme].text), written(color[theme].textSecondary)]),
      );
    }
  });
});

const ORDER: ExecActionRowProps = {
  line: 'Issued Executive Order 2026-07, "Fixture order on the state water plan".',
  date: 'Monday, March 2, 2026',
  links: [
    {
      id: '0',
      label: 'Official record',
      url: 'https://governor.example.org/actions/7',
    },
    {
      id: '1',
      label: 'Open the document',
      url: 'https://governor.example.org/orders/7.pdf',
    },
  ],
  testID: 'record.executive-row-0',
};
const SIGNED: ExecActionRowProps = {
  ...ORDER,
  line: 'Signed ZZ 141, "An act concerning fixture program 141".',
  links: [ORDER.links[0] as ExecActionRowProps['links'][number]],
  testID: 'record.executive-row-1',
};
const VETOED: ExecActionRowProps = {
  ...SIGNED,
  line: 'Vetoed ZZ 139, "An act concerning fixture program 139".',
  testID: 'record.executive-row-2',
};

describe('ExecActionRow', () => {
  it('the sentence, its date and its official pages', () => {
    for (const theme of THEMES) {
      const row = draw(<ExecActionRow {...ORDER} />, ORDER.testID, { theme });
      expect(words(row).map((node) => node.textContent)).toEqual([
        ORDER.line,
        ORDER.date,
        'Official record',
        'Open the document',
      ]);
      const line = within(row).getByText(ORDER.line as string);
      expect(line.style.fontSize).toBe('16px');
      expect(line.style.color).toBe(written(color[theme].text));
      const date = within(row).getByText(ORDER.date as string);
      expect(date.style.color).toBe(written(color[theme].textSecondary));
      const links = within(row).getAllByRole('link');
      expect(links.map((link) => link.getAttribute('href'))).toEqual([
        'https://governor.example.org/actions/7',
        'https://governor.example.org/orders/7.pdf',
      ]);
      for (const link of links) {
        expect(link.getAttribute('target')).toBe('_blank');
        // Each outside link keeps a target's height to itself.
        expect(link.querySelector<HTMLElement>('[style*="min-height"]')?.style.minHeight).toBe(
          `${String(size.target)}px`,
        );
      }
      expect(within(row).queryByRole('button')).toBeNull();
    }
  });

  it('a signature and a veto look alike', () => {
    for (const theme of THEMES) {
      const signed = draw(<ExecActionRow {...SIGNED} />, SIGNED.testID, { theme });
      const signedLine = within(signed).getByText(SIGNED.line as string).style.cssText;
      const signedColors = wordColors(signed);
      expect(signed.querySelectorAll('svg, img, canvas')).toHaveLength(0);
      const vetoed = draw(<ExecActionRow {...VETOED} />, VETOED.testID, { theme });
      expect(within(vetoed).getByText(VETOED.line as string).style.cssText).toBe(signedLine);
      expect(wordColors(vetoed)).toEqual(signedColors);
      expect(vetoed.querySelectorAll('svg, img, canvas')).toHaveLength(0);
      // No tint under either: the row has no ground of its own.
      expect(vetoed.style.backgroundColor).toBe('');
      expect(signed.style.backgroundColor).toBe('');
    }
  });
});

const LETTER: DocumentRowProps = {
  title: 'Letter closing complaint 2026-03',
  quote: '"The Commission will take no further action on this complaint."',
  meta: 'Fixture State Ethics Commission · Friday, August 21, 2026',
  link: {
    label: 'Open the document',
    url: 'https://ethics.example.org/documents/ethics-2026-03.pdf',
  },
  testID: 'record.document-0',
};
const FILING: DocumentRowProps = {
  ...LETTER,
  title: 'Statement of financial interests, 2025',
  quote: null,
  meta: 'Fixture Office of Public Disclosure · Wednesday, April 15, 2026',
  testID: 'record.document-1',
};

describe('DocumentRow', () => {
  it('the document itself: its title, who published it, its own words and its link', () => {
    for (const theme of THEMES) {
      const row = draw(<DocumentRow {...LETTER} />, LETTER.testID, { theme });
      expect(words(row).map((node) => node.textContent)).toEqual([
        LETTER.title,
        LETTER.meta,
        LETTER.quote,
        'Open the document',
      ]);
      const quote = within(row).getByText(LETTER.quote as string);
      expect(quote.style.fontSize).toBe('16px');
      expect(quote.style.color).toBe(written(color[theme].text));
      const link = within(row).getByTestId(`${LETTER.testID}-open`);
      // The link says what it opens and that it opens outside the app.
      expect(within(row).getByRole('link', { name: /^Open the document, / })).toBe(link);
      expect(link.getAttribute('href')).toBe(LETTER.link?.url);
      expect(link.getAttribute('target')).toBe('_blank');
      expect(within(row).queryByRole('button')).toBeNull();
    }
  });

  it('a filing with no quote shows none', () => {
    const row = draw(<DocumentRow {...FILING} />, FILING.testID);
    expect(row.textContent).not.toContain('"');
    expect(within(row).getByTestId(`${FILING.testID}-open`).textContent).toBe('Open the document');
  });

  it('no outcome is named or marked', () => {
    for (const theme of THEMES) {
      for (const props of [LETTER, FILING]) {
        const row = draw(<DocumentRow {...props} />, props.testID, { theme });
        // No tag, mark or picture, and no ground of its own: only words in the text colors.
        expect(row.querySelectorAll('svg, img, canvas')).toHaveLength(0);
        expect(row.style.backgroundColor).toBe('');
        expect(wordColors(row)).toEqual(
          new Set([written(color[theme].text), written(color[theme].textSecondary)]),
        );
        expect(row.textContent).not.toMatch(/violation|cleared|guilty|dismissed/i);
      }
    }
  });
});

function lens(over: Partial<RecordLensProps> = {}): RecordLensProps {
  return {
    label: 'Show',
    value: 'all',
    options: [
      { value: 'mine', label: 'Your issues' },
      { value: 'all', label: 'All topics' },
    ],
    onChange: () => undefined,
    testID: 'record.lens',
    ...over,
  };
}

describe('RecordLens', () => {
  it('two radios under one name, the chosen one checked', () => {
    for (const value of ['mine', 'all'] as const) {
      const control = draw(<RecordLens {...lens({ value })} />, 'record.lens');
      expect(screen.getByRole('radiogroup', { name: 'Show' })).toBe(control);
      const radios = within(control).getAllByRole('radio');
      expect(radios.map((radio) => radio.getAttribute('aria-label'))).toEqual([
        'Your issues',
        'All topics',
      ]);
      expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual(
        value === 'mine' ? ['true', 'false'] : ['false', 'true'],
      );
    }
  });

  it('a press passes the other choice on, and the chosen one passes nothing', () => {
    const onChange = vi.fn<(value: RecordLensChoice) => void>();
    draw(<RecordLens {...lens({ onChange })} />, 'record.lens');
    fireEvent.click(screen.getByTestId('record.lens-all'));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('record.lens-mine'));
    expect(onChange.mock.calls).toEqual([['mine']]);
  });
});

describe('the groups of the section', () => {
  it('attendance is its sentences and nothing else', () => {
    const attendance = {
      periods: [
        [
          'Voted on 1,182 of 1,190 roll calls held from Monday, January 13, 2025 to Friday, October 30, 2026.',
          '6 absences were excused.',
        ],
      ],
      testID: 'record.body-0-attendance',
    };
    const part = draw(<BodyDepth attendance={attendance} committees={SEATS} />, attendance.testID);
    expect(words(part).map((node) => node.textContent)).toEqual(attendance.periods[0]);
    // A sentence and nothing drawn from its figures: no bar, ring, meter or share.
    expect(
      part.querySelectorAll('svg, img, canvas, [role="progressbar"], [role="meter"]'),
    ).toHaveLength(0);
    expect(part.textContent).not.toMatch(/%/);
    // The committees follow the attendance.
    const seats = screen.getByTestId(SEATS.testID);
    expect(part.compareDocumentPosition(seats) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it('the executive group: its name, the yearly sentences, the acts and the way to all', () => {
    const block = draw(
      <ExecutiveBlock
        title="Executive actions"
        summary={['In 2026: 212 signed into law, 9 vetoed.']}
        rows={[SIGNED, VETOED]}
        all={{
          label: 'See all 548 actions',
          href: '/c/morgan-fixture/record/actions',
          testID: 'record.executive-all',
        }}
        testID="record.executive"
      />,
      'record.executive',
    );
    expect(screen.getByRole('group', { name: 'Executive actions' })).toBe(block);
    expect(within(block).getByText('In 2026: 212 signed into law, 9 vetoed.')).not.toBeNull();
    expect(within(block).getByTestId(SIGNED.testID)).not.toBeNull();
    expect(within(block).getByTestId(VETOED.testID)).not.toBeNull();
    const all = within(block).getByTestId('record.executive-all');
    expect(all.textContent).toContain('See all 548 actions');
    expect(all.closest('a')?.getAttribute('href') ?? all.getAttribute('href')).toBe(
      '/c/morgan-fixture/record/actions',
    );
    // With every act already shown there is no way on.
    draw(
      <ExecutiveBlock
        title="Executive actions"
        summary={[]}
        rows={[SIGNED]}
        all={null}
        testID="record.executive"
      />,
      'record.executive',
    );
    expect(screen.queryByTestId('record.executive-all')).toBeNull();
  });

  it('the documents group lists each document under its name', () => {
    const block = draw(
      <DocumentsBlock
        title="Disclosures and ethics records"
        rows={[FILING, LETTER]}
        testID="record.documents"
      />,
      'record.documents',
    );
    expect(screen.getByRole('group', { name: 'Disclosures and ethics records' })).toBe(block);
    const filing = within(block).getByTestId(FILING.testID);
    const letter = within(block).getByTestId(LETTER.testID);
    expect(filing.compareDocumentPosition(letter) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    // Nothing counts them.
    expect(block.textContent).not.toMatch(/\b2 (documents|records)\b/);
  });
});
