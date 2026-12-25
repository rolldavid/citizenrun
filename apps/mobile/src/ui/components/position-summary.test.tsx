import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';
import type { JSX } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, radius, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';
import type { TypeRole } from '@/ui/typography';

import { PositionSummary } from './position-summary';
import type { PositionSummaryProps } from './position-summary';
import { GROUND, PREVIEW, STATES } from './position-summary.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// An issue icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an issue icon loads no asset');
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = ['model', 'template', 'open', 'noQuotes', 'textScale'] as const;

const ALL: Readonly<Record<StateName, PositionSummaryProps>> = STATES;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one summary, in place of whatever was drawn before, and gives back the element with its id. */
function draw(props: PositionSummaryProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<PositionSummary {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** Expects `words` to be set in `role` at `scale`. */
function expectRole(words: HTMLElement, role: TypeRole, scale: number, name: string): void {
  const style = typography[role].style;
  expect(words.style.fontFamily, name).toContain(String(style.fontFamily));
  expect(parseFloat(words.style.fontSize), name).toBeCloseTo((style.fontSize ?? 0) * scale);
}

/** The summary's frame with every word taken out: what is drawn, and how, whoever wrote it. */
function frameOf(summary: HTMLElement): string {
  const copy = summary.cloneNode(true) as HTMLElement;
  copy.removeAttribute('data-testid');
  for (const part of copy.querySelectorAll('[data-testid]')) {
    part.removeAttribute('data-testid');
  }
  const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    node.textContent = '';
  }
  return copy.outerHTML;
}

/** The summary with its quotes held open or closed in state, as a page holds them. */
function Held({ props }: { props: PositionSummaryProps }): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <PositionSummary
      {...props}
      open={open}
      onToggle={() => {
        setOpen((now) => !now);
      }}
    />
  );
}

describe('PositionSummary', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const name = `${state} ${theme} ${String(scale)}`;
          const summary = draw(props, { theme, textScale: scale });
          // The issue's name in label beside its tile, then the lines in their roles.
          expectRole(within(summary).getByText(props.issue.name), 'label', scale, name);
          const text = within(summary).getByText(props.text);
          expectRole(text, 'body', scale, name);
          expect(text.style.color, name).toBe(written(color[theme].text));
          const basis = within(summary).getByText(props.basis);
          expectRole(basis, 'caption', scale, name);
          expect(basis.style.color, name).toBe(written(color[theme].textSecondary));
          const provenance = within(summary).getByText(props.provenance);
          expectRole(provenance, 'meta', scale, name);
          expect(provenance.style.color, name).toBe(written(color[theme].textSecondary));
          // In that order, 8 apart, with nothing tinted and nothing ruled.
          expect(summary.style.rowGap, name).toBe(`${String(space.x2)}px`);
          expect(summary.style.backgroundColor, name).toBe('');
          expect(summary.style.borderWidth, name).toBe('');
          expect(
            text.compareDocumentPosition(basis) & Node.DOCUMENT_POSITION_FOLLOWING,
            name,
          ).toBeTruthy();
          expect(
            basis.compareDocumentPosition(provenance) & Node.DOCUMENT_POSITION_FOLLOWING,
            name,
          ).toBeTruthy();
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the five states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.position-summary-${kebab(state)}`);
      // Inside a card, where a quote's block of the page's ground reads as a block.
      expect(GROUND[state], state).toBe('surface');
    }
    expect(STATES.model.provenance).toBe(
      'Summarized by an AI model from the record. Medium confidence.',
    );
    expect(STATES.template.provenance).toBe('Written from the record by a fixed rule.');
    expect(STATES.model.open).toBe(false);
    expect(STATES.open.open).toBe(true);
    expect(STATES.open.quotes).toHaveLength(2);
    expect(STATES.noQuotes.quotes).toEqual([]);
    expect(PREVIEW).toEqual({});
  });

  it('same frame for both methods', () => {
    for (const theme of ['light', 'dark'] as const) {
      const model = draw(STATES.model, { theme });
      const modelFrame = frameOf(model);
      const modelWords = model.textContent;
      const template = draw(STATES.template, { theme });
      // The same elements in the same styles: who wrote the summary changes no box and no role.
      expect(frameOf(template), theme).toBe(modelFrame);
      // And the same words, but for the one line that says who wrote it.
      expect(template.textContent.replace(STATES.template.provenance, ''), theme).toBe(
        modelWords.replace(STATES.model.provenance, ''),
      );
      expect(template.textContent, theme).not.toBe(modelWords);
    }
    // The provenance of either is in the same role and the same grey.
    const model = within(draw(STATES.model)).getByText(STATES.model.provenance);
    const style = model.getAttribute('style');
    const template = within(draw(STATES.template)).getByText(STATES.template.provenance);
    expect(template.getAttribute('style')).toBe(style);
  });

  it('quotes open', () => {
    cleanup();
    const props = STATES.model;
    renderWithProviders(<Held props={props} />);
    const summary = screen.getByTestId(props.testID);
    const button = screen.getByTestId(`${props.testID}-quotes`);
    expect(button.getAttribute('role')).toBe('button');
    expect(button.getAttribute('aria-label')).toBe('What it is based on');
    expect(within(summary).queryByText(/Rents here/)).toBeNull();

    fireEvent.click(button);
    // Each quote in quotation marks, then what it is and its date, then its page's host as a link.
    props.quotes.forEach((quote, index) => {
      const words = within(summary).getByText(`“${quote.text}”`);
      expectRole(words, 'body', 1, quote.host);
      const block = words.parentElement;
      if (block === null) {
        throw new Error('a quote stands in a block');
      }
      expect(block.style.backgroundColor).toBe(written(color.light.bg));
      expect(block.style.borderRadius).toBe(`${String(radius.control)}px`);
      const meta = within(block).getByText(quote.meta);
      expectRole(meta, 'meta', 1, quote.host);
      expect(meta.style.color).toBe(written(color.light.textSecondary));
      const link = screen.getByTestId(`${props.testID}-quote-${String(index + 1)}`);
      expect(block.contains(link)).toBe(true);
      expect(link.getAttribute('href')).toBe(quote.url);
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('aria-label')).toBe(`${quote.host}, opens in your browser`);
      expect(link.textContent).toBe(quote.host);
      // 24 high, and 44 to press: up to the words over it, and the rest from the block's own edge.
      const reach = link.firstElementChild as HTMLElement;
      expect([reach.style.top, reach.style.bottom]).toEqual(['-4px', '-16px']);
    });
    // Focus moves to the first quote, so what appeared is read next.
    const first = within(summary).getByText(`“${props.quotes[0].text}”`).parentElement;
    expect(document.activeElement).toBe(first);

    fireEvent.click(screen.getByTestId(`${props.testID}-quotes`));
    expect(within(summary).queryByText(/Rents here/)).toBeNull();
    expect(screen.queryByTestId(`${props.testID}-quote-1`)).toBeNull();
  });

  it('a quote’s block takes the other ground', () => {
    for (const theme of ['light', 'dark'] as const) {
      const quote = `“${STATES.open.quotes[0].text}”`;
      const onSurface = within(draw(STATES.open, { theme })).getByText(quote).parentElement;
      expect(onSurface?.style.backgroundColor, theme).toBe(written(color[theme].bg));
      // On the page's own ground a block of that ground would not read: it is a surface there.
      const onBg = within(draw({ ...STATES.open, ground: 'bg' }, { theme })).getByText(
        quote,
      ).parentElement;
      expect(onBg?.style.backgroundColor, theme).toBe(written(color[theme].surface));
    }
  });

  it('nothing quoted draws no button, and an empty basis no line', () => {
    const summary = draw(STATES.noQuotes);
    expect(within(summary).queryAllByRole('button')).toHaveLength(0);
    expect(screen.queryByTestId(`${STATES.noQuotes.testID}-quotes`)).toBeNull();
    // Open with nothing to show stays empty.
    const open = draw({ ...STATES.noQuotes, open: true });
    expect(within(open).queryAllByRole('link')).toHaveLength(0);
    const bare = draw({ ...STATES.noQuotes, basis: '' });
    expect(bare.textContent).toBe(
      `${STATES.noQuotes.issue.name}${STATES.noQuotes.text}${STATES.noQuotes.provenance}`,
    );
  });

  it('130% at 360 keeps every line whole', () => {
    setViewport(360, 740);
    const props = STATES.textScale;
    const summary = draw(props, { textScale: 1.3 });
    for (const words of [
      props.issue.name,
      props.text,
      props.basis,
      props.provenance,
      ...props.quotes.map((quote) => quote.text),
    ]) {
      expect(summary.textContent).toContain(words);
    }
    for (const words of summary.querySelectorAll<HTMLElement>('[dir="auto"]')) {
      // The button's own label is the one line that stays on a line.
      if (screen.getByTestId(`${props.testID}-quotes`).contains(words)) continue;
      expect(words.style.webkitLineClamp).toBe('');
      expect(words.style.textOverflow).toBe('');
      expect(words.style.whiteSpace).not.toBe('nowrap');
    }
  });

  it('has a label, a role and a testID', () => {
    const props = STATES.open;
    const summary = draw(props);
    expect(summary.getAttribute('data-testid')).toBe(props.testID);
    // The summary is read as text, in order; the issue's name is printed, so its tile is not read.
    expect(summary.getAttribute('role')).toBeNull();
    expect(summary.querySelector('[aria-hidden="true"]')).not.toBeNull();
    const ids = [...summary.querySelectorAll('[data-testid]')].map((part) =>
      part.getAttribute('data-testid'),
    );
    expect(ids).toEqual([
      `${props.testID}-quotes`,
      `${props.testID}-quote-1`,
      `${props.testID}-quote-2`,
    ]);
  });

  it('respects reduced motion', () => {
    // The quotes appear with a cut: nothing slides or fades, with reduced motion or without.
    for (const reducedMotion of [true, false]) {
      const summary = draw(STATES.open, { reducedMotion });
      const quote = within(summary).getByText(`“${STATES.open.quotes[0].text}”`).parentElement;
      for (const part of [quote, quote?.parentElement]) {
        expect(part?.style.transform).toBe('');
        expect(part?.style.transition).toBe('');
        expect(part?.style.animationName).toBe('');
        expect(part?.style.opacity).toBe('');
      }
    }
  });
});
