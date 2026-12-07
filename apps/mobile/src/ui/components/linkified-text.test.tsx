import { LINK_REL } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { color } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { LinkifiedText } from './linkified-text';
import type { LinkifiedTextProps } from './linkified-text';
import { Text } from './text';

// What the page never does in jsdom: lay a box out. The stand-in keeps the props each View
// receives, so a case can tell a box its height as the page would.
const page = vi.hoisted(() => ({ views: [] as Record<string, unknown>[] }));

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    View: (props: ReactNative.ViewProps): ReactElement => {
      page.views.push({ ...props });
      return createElement(actual.View, props);
    },
  };
});

const TEST_ID = 'probe.words';
const TWO_LINKS = 'See https://example.test/a and https://example.test/b.';
const LONG = `${'Mill Road, door by door. '.repeat(12)}Sign at https://example.test/petition today.`;
/** Three lines of body text, and a text far longer than that. */
const THREE_LINES = 66;
const WHOLE = 400;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function element(given: Partial<LinkifiedTextProps> = {}): ReactElement {
  return <LinkifiedText text={TWO_LINKS} role="body" testID={TEST_ID} {...given} />;
}

/** Renders one text, in place of whatever was drawn before. */
function draw(given: Partial<LinkifiedTextProps> = {}): {
  rerender: (given: Partial<LinkifiedTextProps>) => void;
} {
  cleanup();
  page.views = [];
  const view = renderWithProviders(element(given));
  return {
    rerender: (next) => {
      view.rerender(element(next));
    },
  };
}

/** Tells the box under `testID` its height, as the page would once it is laid out. */
function layOut(testID: string, height: number): void {
  const found = page.views.findLast((each) => each['testID'] === testID);
  const onLayout = found?.['onLayout'];
  if (typeof onLayout !== 'function') {
    throw new Error(`no box ${testID} is laid out`);
  }
  act(() => {
    onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 320, height } } });
  });
}

/** Lays the cut text and the whole text out at the two heights. */
function measure(cut: number, whole: number): void {
  layOut(`${TEST_ID}-lines`, cut);
  layOut(`${TEST_ID}-whole`, whole);
}

const CUT = { text: LONG, numberOfLines: 3, moreLabel: 'more', resetKey: 'post-1' } as const;

describe('LinkifiedText', () => {
  it('two links', () => {
    draw();
    const text = screen.getByTestId(TEST_ID);
    // Everything a person wrote is there, in order, in one line of type.
    expect(text.textContent).toBe(TWO_LINKS);
    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'https://example.test/a',
      'https://example.test/b',
    ]);
    // The period after the second address is no part of it.
    expect(links[1]?.nextSibling?.textContent).toBe('.');
    expect(links[0]?.nextSibling?.textContent).toBe(' and ');
    for (const link of links) {
      expect(text.contains(link)).toBe(true);
      expect(link.tagName).toBe('A');
      expect(link.getAttribute('href')).toBe(link.textContent);
      expect(link.getAttribute('target')).toBe('_blank');
      // A link a person wrote says so.
      expect(link.getAttribute('rel')).toBe(LINK_REL);
      expect(link.getAttribute('rel')).toBe('nofollow ugc noopener noreferrer');
      expect(link.getAttribute('data-testid')).toBe(`${TEST_ID}-link`);
      // Underlined in the link color, as every link in a line of text is.
      expect(link.style.textDecorationColor).toBe(written(color.light.linkText));
    }
    expect(
      screen.getByRole('link', { name: 'https://example.test/a, opens in your browser' }),
    ).toBe(links[0]);
  });

  it('http stays text', () => {
    draw({ text: 'Old page: http://example.test and //example.test/x and example.test.' });
    expect(screen.queryAllByRole('link')).toEqual([]);
    expect(screen.getByTestId(TEST_ID).textContent).toBe(
      'Old page: http://example.test and //example.test/x and example.test.',
    );
    expect(screen.queryByTestId(`${TEST_ID}-link`)).toBeNull();
  });

  it('the role, the tone and the prefix', () => {
    draw({ prefix: <Text role="meta">@dana.okafor</Text>, text: 'Mill Road today.' });
    const text = screen.getByTestId(TEST_ID);
    // The prefix, one space, then the words.
    expect(text.textContent).toBe('@dana.okafor Mill Road today.');
    expect(text.firstElementChild?.textContent).toBe('@dana.okafor');
    expect(parseFloat(text.style.fontSize)).toBe(typography.body.style.fontSize);
    expect(text.style.color).toBe(written(color.light.text));
    draw({ role: 'caption', tone: 'secondary', text: 'Mill Road today.' });
    const caption = screen.getByTestId(TEST_ID);
    expect(parseFloat(caption.style.fontSize)).toBe(typography.caption.style.fontSize);
    expect(caption.style.color).toBe(written(color.light.textSecondary));
  });

  it('a text that is not cut measures nothing', () => {
    draw({ text: LONG });
    expect(screen.queryByTestId(`${TEST_ID}-whole`)).toBeNull();
    expect(screen.queryByTestId(`${TEST_ID}-more`)).toBeNull();
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });

  it('more shows only when there is more', () => {
    draw(CUT);
    // Before the two heights are known, nothing says there is more.
    expect(screen.queryByTestId(`${TEST_ID}-more`)).toBeNull();
    // The whole text is no taller than the cut one, give or take a point: nothing was cut.
    measure(THREE_LINES, THREE_LINES);
    expect(screen.queryByTestId(`${TEST_ID}-more`)).toBeNull();
    measure(THREE_LINES, THREE_LINES + 1);
    expect(screen.queryByTestId(`${TEST_ID}-more`)).toBeNull();
    // Taller: the word that draws the rest, a button under the text.
    measure(THREE_LINES, WHOLE);
    const more = screen.getByRole('button', { name: 'more' });
    expect(more).toBe(screen.getByTestId(`${TEST_ID}-more`));
    expect(more.textContent).toBe('more');
    expect(screen.getByText('more').style.color).toBe(written(color.light.textSecondary));
    expect(screen.getByTestId(TEST_ID).contains(more)).toBe(false);
  });

  it('pressing more draws everything, with a cut', () => {
    draw(CUT);
    measure(THREE_LINES, WHOLE);
    fireEvent.click(screen.getByTestId(`${TEST_ID}-more`));
    // The word and the measuring copy are gone, and the text holds every word.
    expect(screen.queryByTestId(`${TEST_ID}-more`)).toBeNull();
    expect(screen.queryByTestId(`${TEST_ID}-whole`)).toBeNull();
    expect(screen.getByTestId(TEST_ID).textContent).toBe(LONG);
    expect(screen.getByTestId(TEST_ID).getAttribute('style') ?? '').not.toContain('transition');
  });

  it('the reset key collapses', () => {
    const view = draw(CUT);
    measure(THREE_LINES, WHOLE);
    fireEvent.click(screen.getByTestId(`${TEST_ID}-more`));
    expect(screen.queryByTestId(`${TEST_ID}-whole`)).toBeNull();
    // The same text again stays as it was left.
    view.rerender(CUT);
    expect(screen.queryByTestId(`${TEST_ID}-whole`)).toBeNull();
    expect(screen.queryByTestId(`${TEST_ID}-more`)).toBeNull();
    // A cell handed another post: cut again, with the word once more.
    view.rerender({ ...CUT, resetKey: 'post-2' });
    expect(screen.getByTestId(`${TEST_ID}-whole`)).toBeTruthy();
    measure(THREE_LINES, WHOLE);
    expect(screen.getByTestId(`${TEST_ID}-more`)).toBeTruthy();
  });

  it('the measuring copy has no link', () => {
    draw(CUT);
    measure(THREE_LINES, WHOLE);
    // One link for the one address: the copy holds its words as plain text.
    expect(screen.getAllByRole('link', { hidden: true })).toHaveLength(1);
    const copy = screen.getByTestId(`${TEST_ID}-whole`);
    expect(copy.querySelector('a')).toBeNull();
    expect(copy.textContent).toBe(LONG);
    // Never seen, pressed or read out, and out of the layout.
    expect(copy.getAttribute('aria-hidden')).toBe('true');
    expect(copy.style.opacity).toBe('0');
    expect(copy.style.pointerEvents).toBe('none');
    expect(copy.style.position).toBe('absolute');
  });
});
