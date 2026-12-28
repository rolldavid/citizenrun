import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';
import type { JSX } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, radius, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';
import type { TypeRole } from '@/ui/typography';

import { WinPath } from './win-path';
import type { WinPathProps } from './win-path';
import { GROUND, PREVIEW, STATES } from './win-path.fixtures';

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
type Part = WinPathProps['parts'][number];

const STATE_NAMES = [
  'allKnown',
  'someUnknown',
  'oneOpen',
  'withoutMoneyAndRecord',
  'stale',
  'textScale',
] as const;

const ALL: Readonly<Record<StateName, WinPathProps>> = STATES;

const UNKNOWN = 'not known yet';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one block, in place of whatever was drawn before, and gives back the element with its id. */
function draw(props: WinPathProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<WinPath {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** The block's head and its card. */
function framesOf(block: HTMLElement): { head: HTMLElement; card: HTMLElement } {
  const [head, card] = block.children;
  if (!(head instanceof HTMLElement) || !(card instanceof HTMLElement)) {
    throw new Error('the block draws a head and a card');
  }
  return { head, card };
}

/** The column the parts stand in: the card's last child. */
function partsColumn(block: HTMLElement): HTMLElement {
  const column = framesOf(block).card.lastElementChild;
  if (!(column instanceof HTMLElement)) {
    throw new Error('the card draws its parts');
  }
  return column;
}

/** Expects `words` to be set in `role` at `scale`. */
function expectRole(words: HTMLElement, role: TypeRole, scale: number, name: string): void {
  const style = typography[role].style;
  expect(words.style.fontFamily, name).toContain(String(style.fontFamily));
  expect(parseFloat(words.style.fontSize), name).toBeCloseTo((style.fontSize ?? 0) * scale);
}

/** A part that says something, with its sentence and the first of its detail. */
function known(
  props: WinPathProps,
  key: Part['key'],
): { part: Part; summary: string; detail: string } {
  const part = props.parts.find((each) => each.key === key);
  const [detail] = part?.details ?? [];
  if (part === undefined || part.summary === null || detail === undefined) {
    throw new Error(`the ${key} part says something and has detail`);
  }
  return { part, summary: part.summary, detail };
}

/** The block with its open part held in state, as a page holds it. */
function Held({ props }: { props: WinPathProps }): JSX.Element {
  const [open, setOpen] = useState<Part['key'] | null>(null);
  return (
    <WinPath
      {...props}
      parts={props.parts.map((part) => ({
        ...part,
        open: open === part.key,
        onToggle: () => {
          setOpen((now) => (now === part.key ? null : part.key));
        },
      }))}
    />
  );
}

describe('WinPath', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const props = ALL[state];
        const name = `${state} ${theme}`;
        const block = draw(props, { theme });
        const { head, card } = framesOf(block);
        // The head on the page's ground, in capitals in the brand text color; then one group card.
        const title = within(head).getByText(props.title);
        expectRole(title, 'eyebrow', 1, name);
        expect(title.style.color, name).toBe(written(color[theme].brandText));
        expect(title.getAttribute('aria-level'), name).toBe('2');
        expect(card.style.backgroundColor, name).toBe(written(color[theme].surface));
        expect(card.style.borderRadius, name).toBe(`${String(radius.card)}px`);
        expect(card.style.padding, name).toBe(`${String(space.cardPadding)}px`);
        expect(card.style.borderWidth, name).toBe('');
        // The headline leads the card as one paragraph, every sentence in it.
        for (const sentence of props.headline) {
          expect(card.firstElementChild?.textContent, name).toContain(sentence.text);
        }
        expect(partsColumn(block).children, name).toHaveLength(props.parts.length);
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the six states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.win-path-${kebab(state)}`);
      expect(ALL[state].title, state).toBe('What it takes to win');
    }
    expect(STATES.allKnown.headline).toHaveLength(4);
    expect(STATES.allKnown.parts.map((part) => part.key)).toEqual([
      'last_result',
      'votes_to_win',
      'money',
      'record',
      'ballot',
    ]);
    expect(STATES.allKnown.parts.every((part) => !part.open && part.summary !== null)).toBe(true);
    expect(
      STATES.someUnknown.parts.filter((part) => part.summary === null).map((part) => part.key),
    ).toEqual(['money', 'record']);
    expect(STATES.oneOpen.parts.filter((part) => part.open).map((part) => part.key)).toEqual([
      'record',
    ]);
    // Switched off is not unknown: the two parts are not passed at all.
    expect(STATES.withoutMoneyAndRecord.headline).toHaveLength(2);
    expect(STATES.withoutMoneyAndRecord.parts.map((part) => part.key)).toEqual([
      'last_result',
      'votes_to_win',
      'ballot',
    ]);
    expect(STATES.stale.parts.at(-1)?.mark).toEqual({
      kind: 'stale',
      text: 'Last confirmed Mon, Aug 3.',
    });
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('one sentence per part', () => {
    for (const theme of ['light', 'dark'] as const) {
      const props = STATES.allKnown;
      const block = draw(props, { theme });
      const rows = [...partsColumn(block).children];
      props.parts.forEach((part, index) => {
        const row = screen.getByTestId(`${props.testID}-${part.key}`);
        const name = `${part.key} ${theme}`;
        expect(rows[index]?.contains(row), name).toBe(true);
        // The label in capitals in grey, then the one sentence in body at full contrast.
        const { summary } = known(props, part.key);
        const label = within(row).getByText(part.label);
        const sentence = within(row).getByText(summary);
        expectRole(label, 'eyebrow', 1, name);
        expect(label.style.color, name).toBe(written(color[theme].textSecondary));
        expectRole(sentence, 'body', 1, name);
        expect(sentence.style.color, name).toBe(written(color[theme].text));
        expect(
          label.compareDocumentPosition(sentence) & Node.DOCUMENT_POSITION_FOLLOWING,
          name,
        ).toBeTruthy();
        // Closed, the row holds its label and its sentence and none of its detail. A space stands
        // between the two, so the row's text reads as its name does.
        expect(row.textContent, name).toBe(`${part.label} ${summary}`);
        expect(rows[index]?.textContent, name).toBe(`${part.label} ${summary}`);
        expect(row.getAttribute('aria-expanded'), name).toBe('false');
        expect(row.querySelectorAll('svg'), name).toHaveLength(1);
      });
    }
    // No figure is enlarged inside the block: every word is in a text role, none in a numeral one.
    const numeralSize = typography.numeralTitle.style.fontSize ?? 0;
    const block = draw(STATES.oneOpen);
    for (const words of block.querySelectorAll<HTMLElement>('[dir="auto"]')) {
      expect(parseFloat(words.style.fontSize)).toBeLessThan(numeralSize);
    }
  });

  it('a part opens and closes', () => {
    cleanup();
    const props = STATES.allKnown;
    renderWithProviders(<Held props={props} />);
    const { part: money, detail } = known(props, 'money');
    const id = `${props.testID}-money`;
    const row = screen.getByTestId(id);
    expect(row.getAttribute('role')).toBe('button');
    expect(screen.queryByText(detail)).toBeNull();

    fireEvent.click(row);
    expect(screen.getByTestId(id).getAttribute('aria-expanded')).toBe('true');
    // The rest of what the part says, one block of the page's ground each, 8 apart.
    const blocks = money.details.map((sentence) => {
      const block = screen.getByText(sentence).parentElement;
      if (block === null) {
        throw new Error('a detail stands in a block');
      }
      return block;
    });
    for (const block of blocks) {
      expect(block.style.backgroundColor).toBe(written(color.light.bg));
      expect(block.style.borderRadius).toBe(`${String(radius.control)}px`);
      expect(block.style.borderWidth).toBe('');
    }
    expect(blocks[0]?.parentElement?.style.rowGap).toBe(`${String(space.x2)}px`);
    // Focus moves to the first detail, so what appeared is read next.
    expect(document.activeElement).toBe(blocks[0]);
    // Then the part's source line, which names the page and the day it was checked.
    const source = screen.getByTestId(`${id}-source`);
    expect(source.textContent).toBe('finance.zz.example. Checked Mon, Nov\u00a09, 2026');
    // The other parts stay closed.
    expect(screen.getByTestId(`${props.testID}-ballot`).getAttribute('aria-expanded')).toBe(
      'false',
    );

    fireEvent.click(screen.getByTestId(id));
    expect(screen.getByTestId(id).getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(detail)).toBeNull();
    expect(screen.queryByTestId(`${id}-source`)).toBeNull();
    // Closed from its own row, focus is on that row.
    expect(document.activeElement).toBe(screen.getByTestId(id));
  });

  it('an open part shows its links with their hosts', () => {
    const props = STATES.oneOpen;
    draw(props);
    const id = `${props.testID}-record`;
    const record = props.parts[3];
    record.links.forEach((link, index) => {
      const anchor = screen.getByTestId(`${id}-link-${String(index + 1)}`);
      // An outside link is a real anchor that opens itself, and says so.
      expect(anchor.getAttribute('href')).toBe(link.url);
      expect(anchor.getAttribute('target')).toBe('_blank');
      expect(anchor.getAttribute('aria-label')).toBe(`${link.label}, opens in your browser`);
      expect(anchor.textContent).toBe(link.label);
      const host = anchor.parentElement?.parentElement?.lastElementChild;
      expect(host?.textContent).toBe(link.host);
    });
    // The record's votes each carry their own page: the part has no one source line.
    expect(screen.queryByTestId(`${id}-source`)).toBeNull();
  });

  it('no rule between parts', () => {
    for (const state of STATE_NAMES) {
      const block = draw(ALL[state]);
      const column = partsColumn(block);
      // Space separates the parts, and nothing stands between two of them.
      expect(column.style.rowGap, state).toBe(`${String(space.x3)}px`);
      expect(column.children, state).toHaveLength(ALL[state].parts.length);
      expect(block.querySelector('hr'), state).toBeNull();
      expect(block.querySelector('[role="separator"]'), state).toBeNull();
      for (const part of [column, ...column.children]) {
        if (!(part instanceof HTMLElement)) continue;
        expect(part.style.borderTopWidth, state).toBe('');
        expect(part.style.borderBottomWidth, state).toBe('');
        // No hairline drawn as a thin box either.
        expect(part.style.height, state).toBe('');
      }
    }
  });

  it('an unknown part shows the tag and where we look', () => {
    for (const theme of ['light', 'dark'] as const) {
      const props = STATES.someUnknown;
      draw(props, { theme });
      const money = screen.getByTestId(`${props.testID}-money`);
      // The dashed tag where the sentence would stand, at full contrast: never a dash, never faded.
      const tag = within(money).getByText(UNKNOWN);
      expect(tag.style.color, theme).toBe(written(color[theme].text));
      expect(tag.parentElement?.style.borderStyle, theme).toBe('dashed');
      expect(money.textContent, theme).toBe(`Money${UNKNOWN}Where we look: finance.zz.example`);
      // Nothing to open: the row is no button and draws no chevron.
      expect(money.getAttribute('role'), theme).toBeNull();
      expect(money.querySelectorAll('svg'), theme).toHaveLength(0);
      const where = screen.getByTestId(`${props.testID}-money-where`);
      expect(where.getAttribute('href'), theme).toBe('https://finance.zz.example/search');
      expect(where.getAttribute('aria-label'), theme).toBe(
        'finance.zz.example, opens in your browser',
      );
      // With no page to name, the tag stands alone.
      const record = screen.getByTestId(`${props.testID}-record`);
      expect(record.textContent, theme).toBe(`On your issues${UNKNOWN}`);
      expect(within(record).queryByRole('link'), theme).toBeNull();
    }
  });

  it('a mark stands under its sentence and is read with it', () => {
    const props = STATES.stale;
    draw(props);
    const ballot = screen.getByTestId(`${props.testID}-ballot`);
    const mark = within(ballot).getByText('Last confirmed Mon, Aug 3.');
    expectRole(mark, 'caption', 1, 'mark');
    expect(mark.style.color).toBe(written(color.light.textSecondary));
    expect(ballot.getAttribute('aria-label')).toBe(
      'To get on the ballot: File by Fri, Nov 27, 2026. Last confirmed Mon, Aug 3.',
    );
  });

  it('a headline sentence and a source line open the proof sheet', () => {
    const onClose = vi.fn<() => void>();
    const props: WinPathProps = {
      ...STATES.oneOpen,
      headline: STATES.oneOpen.headline.map((sentence) => ({
        text: sentence.text,
        proof: sentence.proof === null ? null : { ...sentence.proof, onClose },
      })),
      parts: STATES.oneOpen.parts.map((part) => ({ ...part, open: part.key === 'ballot' })),
    };
    draw(props);
    const sheet = `${props.testID}-proof`;
    expect(screen.queryByTestId(`${sheet}-source-1`)).toBeNull();
    // A sentence with a footing is a button in the paragraph's line; one without is plain text.
    const first = screen.getByTestId(`${props.testID}-headline-1`);
    expect(first.getAttribute('role')).toBe('button');
    expect(first.getAttribute('tabindex')).toBe('0');
    expect(first.textContent).toBe(props.headline[0]?.text);
    expect(screen.queryByTestId(`${props.testID}-headline-3`)).toBeNull();
    fireEvent.click(first);
    expect(
      within(screen.getByTestId(`${sheet}-source-1`)).getByText(/Checked Mon, Nov 9/),
    ).toBeDefined();
    expect(screen.getByTestId(`${sheet}-link-1`).getAttribute('href')).toBe(
      'https://elections.wrencounty.example/results-2024',
    );
    // Closing the sheet tells the page that bound the proof.
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    // The keyboard presses a sentence as a pointer does.
    fireEvent.keyDown(screen.getByTestId(`${props.testID}-headline-2`), { key: 'Enter' });
    expect(screen.getByTestId(`${sheet}-link-1`).getAttribute('href')).toBe(
      'https://finance.zz.example/committees/carol-wynn',
    );
    // An open part's source line opens the same sheet on its own footing.
    fireEvent.click(screen.getByTestId(`${props.testID}-ballot-source`));
    expect(screen.getByTestId(`${sheet}-link-1`).getAttribute('href')).toBe(
      'https://elections.wrencounty.example/filing',
    );
  });

  it('130% at 360 keeps every sentence whole', () => {
    setViewport(360, 740);
    for (const state of ['oneOpen', 'textScale'] as const) {
      const props = ALL[state];
      const block = draw(props, { textScale: 1.3 });
      const sentences = [
        ...props.headline.map((sentence) => sentence.text),
        ...props.parts.flatMap((part) => [
          ...(part.summary === null ? [] : [part.summary]),
          ...(part.open ? part.details : []),
        ]),
      ];
      // Every sentence is drawn in full: no line limit, no ellipsis, no box of a fixed height.
      for (const sentence of sentences) {
        expect(block.textContent, state).toContain(sentence);
      }
      for (const words of block.querySelectorAll<HTMLElement>('[dir="auto"]')) {
        expect(words.style.webkitLineClamp, state).toBe('');
        expect(words.style.textOverflow, state).toBe('');
        expect(words.style.whiteSpace, state).not.toBe('nowrap');
        // Nothing that holds words has a height of its own, so a wrapped line is never clipped.
        for (
          let holder: HTMLElement | null = words;
          holder !== null && holder !== block.parentElement;
          holder = holder.parentElement
        ) {
          expect(holder.style.height, state).toBe('');
          expect(holder.style.maxHeight, state).toBe('');
          expect(holder.style.overflow, state).not.toBe('hidden');
        }
      }
      // The words grow with the text size.
      const open = props.parts.find((part) => part.open);
      if (open === undefined || open.summary === null) {
        throw new Error('the state has an open part');
      }
      expectRole(within(block).getAllByText(open.summary)[0] as HTMLElement, 'body', 1.3, state);
    }
  });

  it('has a label, a role and a testID', () => {
    const props = STATES.oneOpen;
    const block = draw(props);
    expect(block.getAttribute('data-testid')).toBe(props.testID);
    for (const part of props.parts) {
      const row = screen.getByTestId(`${props.testID}-${part.key}`);
      // The row is one target at least as high as the smallest one, named by what it says.
      expect(row.getAttribute('role'), part.key).toBe('button');
      expect(row.getAttribute('aria-label'), part.key).toBe(
        `${part.label}: ${known(props, part.key).summary}`,
      );
      // Every word the row prints is a word of its name, in the order it is printed: the label
      // and the sentence stand in two boxes, and read as two runs of words (WCAG 2.5.3).
      const wordsOf = (text: string | null): string[] =>
        (text ?? '')
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter(Boolean);
      expect(wordsOf(row.getAttribute('aria-label')), part.key).toEqual(wordsOf(row.textContent));
      expect(row.getAttribute('aria-expanded'), part.key).toBe(String(part.open));
      const inside = row.firstElementChild;
      expect(inside instanceof HTMLElement && inside.style.minHeight, part.key).toBe(
        `${String(size.target)}px`,
      );
    }
    // A page may name a part's id itself.
    const named = draw({ ...props, partTestIDs: { money: 'office.win-part-money' } });
    expect(within(named).getByTestId('office.win-part-money').getAttribute('aria-label')).toBe(
      `Money: ${known(props, 'money').summary}`,
    );
    expect(within(named).queryByTestId(`${props.testID}-money`)).toBeNull();
    expect(within(named).getByTestId(`${props.testID}-ballot`)).toBeDefined();
  });

  it('respects reduced motion', () => {
    // The chevron swaps and the detail appears with a cut: nothing turns, slides or fades.
    for (const reducedMotion of [true, false]) {
      cleanup();
      renderWithProviders(<Held props={STATES.allKnown} />, { reducedMotion });
      const id = `${STATES.allKnown.testID}-money`;
      const closed = screen.getByTestId(id).querySelector('svg')?.innerHTML;
      fireEvent.click(screen.getByTestId(id));
      const row = screen.getByTestId(id);
      expect(row.querySelector('svg')?.innerHTML).not.toBe(closed);
      const detail = screen.getByText(known(STATES.allKnown, 'money').detail).parentElement;
      for (const part of [row.querySelector('svg'), detail, detail?.parentElement]) {
        const style = part instanceof HTMLElement || part instanceof SVGElement ? part.style : null;
        expect(style?.transform ?? '').toBe('');
        expect(style?.transition ?? '').toBe('');
        expect(style?.animationName ?? '').toBe('');
        expect(style?.opacity ?? '').toBe('');
      }
    }
  });
});
