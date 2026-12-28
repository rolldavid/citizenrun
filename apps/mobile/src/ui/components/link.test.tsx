import { LINK_REL } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, radius, size } from '@/ui/tokens';

import { Link } from './link';
import type { LinkProps } from './link';
import { GROUND, PREVIEW, STATES } from './link.fixtures';
import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';
import { Text } from './text';

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'inline',
  'inlineHovered',
  'inlineFocused',
  'bare',
  'external',
  'refusedHttp',
  'refusedProtocolRelative',
  'onBrand',
] as const;

/** The states whose address the link accepts. */
const ACCEPTED = [
  'inline',
  'inlineHovered',
  'inlineFocused',
  'bare',
  'external',
  'onBrand',
] as const;
const REFUSED = ['refusedHttp', 'refusedProtocolRelative'] as const;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PROBE = 'probe.link';

const words = <Text role="body">Filing rules</Text>;

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function show(
  element: ReactElement,
  preview: InteractionPreviewState | undefined,
  options: RenderWithProvidersOptions,
): void {
  cleanup();
  renderWithProviders(
    preview === undefined ? (
      element
    ) : (
      <InteractionPreview state={preview}>{element}</InteractionPreview>
    ),
    options,
  );
}

/** Renders one state of the fixtures, inside its preview when it has one. */
function drawState(
  state: StateName,
  options: RenderWithProvidersOptions = {},
  preview: InteractionPreviewState | undefined = PREVIEW[state],
): HTMLElement {
  show(<Link {...STATES[state]} />, preview, options);
  return screen.getByTestId(STATES[state].testID);
}

type ProbeProps = Partial<LinkProps> & { preview?: InteractionPreviewState };

/** Renders one C-Link under the probe id, to an in-app path unless told otherwise. */
function draw(given: ProbeProps = {}, options: RenderWithProvidersOptions = {}): HTMLElement {
  const { preview, children, ...props } = given;
  show(
    <Link href="/office/fixture-office" testID={PROBE} {...props}>
      {children ?? words}
    </Link>,
    preview,
    options,
  );
  return screen.getByTestId(PROBE);
}

const SENTENCE = 'probe.sentence';
const linkedWords = (
  <Text role="caption" tone="primary">
    Terms
  </Text>
);

/** Renders one C-Link inside a sentence, as a consent line holds one, to an outside address. */
function drawInSentence(
  given: ProbeProps = {},
  options: RenderWithProvidersOptions = {},
): { sentence: HTMLElement; link: HTMLElement } {
  const { preview, children, ...props } = given;
  show(
    <Text role="caption" tone="secondary" testID={SENTENCE}>
      By going on you accept the{' '}
      <Link href="https://www.example.test/terms" external={true} testID={PROBE} {...props}>
        {children ?? linkedWords}
      </Link>
      .
    </Text>,
    preview,
    options,
  );
  return { sentence: screen.getByTestId(SENTENCE), link: screen.getByTestId(PROBE) };
}

/** The view that carries the underline: the anchor's one child. */
function underlineOf(anchor: HTMLElement): HTMLElement {
  const child = anchor.firstElementChild;
  if (!(child instanceof HTMLElement) || anchor.childElementCount !== 1) {
    throw new Error('the link does not hold exactly one view');
  }
  return child;
}

/** Asserts that nothing on the page can be followed, and that the words are still drawn. */
function expectRefused(element: HTMLElement, what: string): void {
  expect(element.tagName, what).toBe('DIV');
  expect(document.querySelectorAll('a'), what).toHaveLength(0);
  expect(document.querySelectorAll('[href]'), what).toHaveLength(0);
  expect(document.querySelectorAll('[role="link"]'), what).toHaveLength(0);
  expect(screen.queryByRole('link'), what).toBeNull();
  expect(document.querySelectorAll('[tabindex]'), what).toHaveLength(0);
  expect(element.textContent, what).toBe('Filing rules');
}

function movePointer(
  element: HTMLElement,
  type: 'pointerenter' | 'pointerleave',
  pointerType: 'mouse' | 'touch',
): void {
  act(() => {
    element.dispatchEvent(new window.PointerEvent(type, { pointerType }));
  });
}

describe('Link', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        expect(drawState(state, { theme }).textContent, state).toBe('Filing rules');
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('the fixtures hold the eight states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(STATES[state].label, state).toBe('Filing rules');
    }
    expect(STATES.external).toMatchObject({
      href: 'https://www.example.test/filing',
      external: true,
    });
    expect(STATES.refusedHttp).toMatchObject({ href: 'http://example.test', external: true });
    expect(STATES.refusedProtocolRelative.href).toBe('//example.test/x');
    expect(STATES.onBrand).toMatchObject({ tone: 'inverse', children: 'Filing rules' });
    expect(PREVIEW).toEqual({ inlineHovered: { hovered: true }, inlineFocused: { focused: true } });
    // The link on the brand color is shown on it.
    expect(GROUND).toEqual({ onBrand: 'brand' });
  });

  it('has a label and a role', () => {
    for (const state of ACCEPTED) {
      const element = drawState(state);
      const name =
        state === 'external' ? 'Filing rules, opens in your browser' : STATES[state].label;
      expect(screen.getByRole('link', { name }), state).toBe(element);
      expect(element.getAttribute('aria-label'), state).toBe(name);
    }
    // A refused address draws no link: nothing on the page takes a press.
    for (const state of REFUSED) {
      expectRefused(drawState(state), state);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const element = drawState(state);
      expect(element.getAttribute('data-testid'), state).toMatch(TEST_ID);
      expect(element.getAttribute('data-testid'), state).toBe(`gallery.link-${kebab(state)}`);
    }
  });

  it('respects reduced motion', () => {
    // A link never moves on press, with reduced motion or without.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const element = drawState(state, { reducedMotion }, { pressed: true });
        for (const part of [element, ...element.querySelectorAll<HTMLElement>('*')]) {
          expect(part.style.transform, state).toBe('');
        }
      }
    }
  });

  it('an in-app path renders an anchor with that address', () => {
    const anchor = draw({ href: '/office/fixture-office' });
    expect(anchor.tagName).toBe('A');
    expect(anchor.getAttribute('href')).toBe('/office/fixture-office');
    expect(anchor.getAttribute('role')).toBe('link');
    expect(anchor.getAttribute('target')).toBeNull();
    expect(anchor.getAttribute('rel')).toBeNull();
    expect(draw({ href: '/' }).getAttribute('href')).toBe('/');
    expect(draw({ href: '/dev/gallery?theme=dark#button' }).getAttribute('href')).toBe(
      '/dev/gallery?theme=dark#button',
    );
  });

  it('refuses an address that is not an in-app path', () => {
    const refused = [
      '//example.test/x',
      '/\\example.test',
      'http://example.test',
      'https://www.example.test/a',
      'javascript:alert(1)',
      'example.test',
      'office/fixture-office',
      '',
    ];
    for (const href of refused) {
      expectRefused(draw({ href }), href);
    }
  });

  it('a refused link keeps its id and opens nothing', () => {
    const element = draw({ href: 'javascript:alert(1)' });
    expect(element.getAttribute('data-testid')).toBe(PROBE);
    expect(element.getAttribute('aria-label')).toBeNull();
    expect(element.style.cursor).toBe('');
    // No underline promises a link that is not there.
    expect(element.querySelectorAll('[style*="border-bottom"]')).toHaveLength(0);
    fireEvent.click(element);
    expect(document.querySelectorAll('a')).toHaveLength(0);
  });

  it('an outside https link opens in a new tab and says so', () => {
    const anchor = draw({
      href: 'https://www.example.test/a',
      external: true,
      label: 'Filing rules',
    });
    expect(anchor.tagName).toBe('A');
    expect(anchor.getAttribute('href')).toBe('https://www.example.test/a');
    expect(anchor.getAttribute('target')).toBe('_blank');
    expect(anchor.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(screen.getByRole('link', { name: 'Filing rules, opens in your browser' })).toBe(anchor);
  });

  it('refuses an outside address that is not a safe https URL', () => {
    const refused = [
      'http://example.test',
      '//example.test/x',
      '/office/fixture-office',
      'javascript:alert(1)',
      'example.test',
      'https://user@example.test/a',
      'https://example.test/a b',
      `https://www.example.test/${'a'.repeat(2049 - 'https://www.example.test/'.length)}`,
    ];
    expect(refused.at(-1)).toHaveLength(2049);
    for (const href of refused) {
      expectRefused(draw({ href, external: true }), href.slice(0, 40));
    }
    // The longest address it takes is 2,048 characters.
    const longest = `https://www.example.test/${'a'.repeat(2048 - 'https://www.example.test/'.length)}`;
    expect(longest).toHaveLength(2048);
    expect(draw({ href: longest, external: true }).getAttribute('href')).toBe(longest);
  });

  it('opens the address the check accepted', () => {
    const anchor = draw({ href: '  https://WWW.Example.TEST/Filing  ', external: true });
    expect(anchor.getAttribute('href')).toBe('https://www.example.test/Filing');
  });

  it('the inline underline is one point at rest and two under a pointer or the keyboard', () => {
    const rest = underlineOf(drawState('inline'));
    expect(rest.style.borderBottomWidth).toBe('1px');
    // The room the thicker line will take is held, so nothing moves when it thickens.
    expect(rest.style.marginBottom).toBe('1px');
    expect(rest.style.alignSelf).toBe('flex-start');

    for (const state of ['inlineHovered', 'inlineFocused'] as const) {
      const thick = underlineOf(drawState(state));
      expect(thick.style.borderBottomWidth, state).toBe('2px');
      expect(thick.style.marginBottom, state).toBe('0px');
    }

    // Real focus thickens it too, and it thins again when focus leaves.
    const anchor = drawState('inline');
    act(() => {
      anchor.focus();
    });
    expect(underlineOf(anchor).style.borderBottomWidth).toBe('2px');
    act(() => {
      anchor.blur();
    });
    expect(underlineOf(anchor).style.borderBottomWidth).toBe('1px');
  });

  it('the underline is linkText and never another color', () => {
    for (const state of ['inline', 'inlineHovered', 'inlineFocused', 'external'] as const) {
      expect(underlineOf(drawState(state)).style.borderBottomColor, state).toBe(written('#2747F5'));
      expect(underlineOf(drawState(state, { theme: 'dark' })).style.borderBottomColor, state).toBe(
        written('#9CACFF'),
      );
    }
  });

  it('onBrand tone uses onBrand', () => {
    for (const theme of ['light', 'dark'] as const) {
      const on = written(color[theme].onBrand);
      // Standing alone: the words and the underline, at the weights of any underlined link.
      const anchor = drawState('onBrand', { theme });
      const underline = underlineOf(anchor);
      expect(underline.style.borderBottomColor, theme).toBe(on);
      expect(underline.style.borderBottomWidth, theme).toBe('1px');
      expect(screen.getByText('Filing rules').style.color, theme).toBe(on);
      expect(
        underlineOf(drawState('onBrand', { theme }, { hovered: true })).style.borderBottomWidth,
        theme,
      ).toBe('2px');
      // In a line of text, as a message holds it.
      const { link } = drawInSentence({ tone: 'inverse', children: 'Terms' }, { theme });
      expect(link.style.textDecorationColor, theme).toBe(on);
      expect(link.style.color, theme).toBe(on);
      // Any other link keeps linkText, and the color of the line it stands in.
      const plain = drawInSentence({ children: 'Terms' }, { theme }).link;
      expect(plain.style.textDecorationColor, theme).toBe(written(color[theme].linkText));
      expect(plain.style.color, theme).toBe('');
      expect(underlineOf(draw({ tone: 'default' }, { theme })).style.borderBottomColor, theme).toBe(
        written(color[theme].linkText),
      );
    }
  });

  it('an underlined link is as wide as its words, and a bare one as wide as its container', () => {
    for (const state of ['inline', 'inlineHovered', 'inlineFocused', 'external'] as const) {
      // The view round the anchor keeps it, its press target and its focus ring to the words.
      expect(drawState(state).parentElement?.style.alignItems, state).toBe('flex-start');
    }
    expect(drawState('bare').parentElement?.style.alignItems).toBe('');
  });

  it('a link that fills a row answers in the whole row, and its underline stays on the words', () => {
    const box = { minHeight: size.target, justifyContent: 'center' } as const;
    show(<Link {...STATES.inline} row={box} />, undefined, {});
    const anchor = screen.getByTestId(STATES.inline.testID);
    const row = anchor.querySelector<HTMLElement>('[style*="min-height"]');
    expect(row?.style.minHeight).toBe('44px');
    expect(row?.style.justifyContent).toBe('center');
    const underlined = anchor.querySelectorAll<HTMLElement>('[style*="border-bottom-width"]');
    expect(underlined).toHaveLength(1);
    expect(underlined[0]?.style.minHeight).toBe('');
    expect(row?.contains(underlined[0] ?? null)).toBe(true);
    // Its row holds the target, so nothing reaches past it to a neighbor.
    expect(anchor.querySelectorAll('[style*="position: absolute"]')).toHaveLength(0);
  });

  it('a link that is a line of its own looks as in a sentence, and has a box', () => {
    const plainWords = { ...STATES.inline, children: 'Filing rules' };
    const box = { minHeight: size.target, justifyContent: 'center' } as const;
    const line = { role: 'caption', tone: 'secondary' } as const;
    for (const preview of [undefined, { hovered: true }] as const) {
      // The words in a sentence, which are the measure for the words on a line of their own.
      show(
        <Text {...line}>
          <Link {...plainWords} />
        </Text>,
        preview,
        {},
      );
      const inSentence = screen.getByTestId(STATES.inline.testID);
      const drawn = {
        words: inSentence.style.cssText,
        line: inSentence.parentElement?.style.cssText,
        text: inSentence.textContent,
        name: inSentence.getAttribute('aria-label'),
      };
      show(<Link {...plainWords} row={box} line={line} />, preview, {});
      const anchor = screen.getByTestId(STATES.inline.testID);
      const text = anchor.querySelector<HTMLElement>('[dir="auto"]');
      const words = text?.firstElementChild as HTMLElement;
      expect(words.style.cssText).toBe(drawn.words);
      expect(text?.style.cssText).toBe(drawn.line);
      expect(anchor.textContent).toBe(drawn.text);
      expect(anchor.getAttribute('aria-label')).toBe(drawn.name);
      // One underline, the text's own, and the whole row inside the link.
      expect(anchor.querySelectorAll('[style*="border-bottom-width"]')).toHaveLength(0);
      expect(anchor.querySelector<HTMLElement>('[style*="min-height"]')?.style.minHeight).toBe(
        '44px',
      );
    }
    // It is as wide as its words and never wider than its place, so a long site name breaks.
    expect(screen.getByTestId(STATES.inline.testID).style.maxWidth).toBe('100%');
    // With no row of its own it takes its target from its drawn size.
    show(<Link {...plainWords} line={line} drawn={{ width: 44, height: 18 }} />, undefined, {});
    const reach = screen.getByTestId(STATES.inline.testID).firstElementChild as HTMLElement;
    expect([reach.style.top, reach.style.bottom]).toEqual(['-13px', '-13px']);
    // A refused address leaves the same words as plain text of that line.
    show(<Link {...plainWords} href="//elsewhere" line={line} />, undefined, {});
    const plain = screen.getByTestId(STATES.inline.testID);
    expect(plain.querySelector('a')).toBeNull();
    expect(plain.querySelector<HTMLElement>('[dir="auto"]')?.style.fontSize).toBe('13px');
  });

  it('a bare link has no underline', () => {
    const anchor = drawState('bare');
    expect(anchor.tagName).toBe('A');
    expect(anchor.querySelectorAll('[style*="border-bottom"]')).toHaveLength(0);
    const hovered = drawState('bare', {}, { hovered: true, focused: true });
    expect(hovered.querySelectorAll('[style*="border-bottom"]')).toHaveLength(0);
  });

  it('takes no fill, and a focus ring with round corners', () => {
    const anchor = drawState('inline', {}, { hovered: true, pressed: true, focused: true });
    expect(anchor.style.backgroundColor).toBe('');
    expect(anchor.style.borderRadius).toBe(`${String(radius.small)}px`);
    expect(anchor.style.outlineStyle).toBe('solid');
    expect(anchor.style.outlineWidth).toBe('3px');
  });

  it('inside a line of text the link is text in that line and holds no box', () => {
    const { sentence, link } = drawInSentence();
    expect(link.tagName).toBe('A');
    // Nothing stands between the sentence and its link, and no view is set into the line: a phone
    // would lay a view there as a block, off the baseline of the words beside it.
    expect(link.parentElement).toBe(sentence);
    expect(sentence.querySelectorAll('div')).toHaveLength(0);
    expect(sentence.querySelectorAll('[style*="border-bottom"]')).toHaveLength(0);
    expect(sentence.querySelectorAll('[style*="flex"]')).toHaveLength(0);
    expect(link.style.textDecorationLine).toBe('underline');
    expect(sentence.textContent).toBe('By going on you accept the Terms.');
    // The same link through an in-app path.
    const inApp = drawInSentence({ href: '/office/fixture-office', external: false });
    expect(inApp.link.tagName).toBe('A');
    expect(inApp.link.getAttribute('href')).toBe('/office/fixture-office');
    expect(inApp.link.getAttribute('target')).toBeNull();
    expect(inApp.sentence.querySelectorAll('div')).toHaveLength(0);
  });

  it('the underline in a line of text is one point, and two under a pointer or the keyboard', () => {
    const { link } = drawInSentence();
    expect(link.style.textDecorationThickness).toBe('1px');
    expect(link.style.textUnderlineOffset).toBe('0.18em');
    // A space the line breaks at inside the link is not underlined.
    expect(link.style.whiteSpace).toBe('normal');
    expect(link.style.textDecorationColor).toBe(written('#2747F5'));
    expect(drawInSentence({}, { theme: 'dark' }).link.style.textDecorationColor).toBe(
      written('#9CACFF'),
    );

    const hovered = drawInSentence().link;
    movePointer(hovered, 'pointerenter', 'mouse');
    expect(hovered.style.textDecorationThickness).toBe('2px');
    movePointer(hovered, 'pointerleave', 'mouse');
    expect(hovered.style.textDecorationThickness).toBe('1px');

    // A touch is told as a mouse that enters and never leaves: it marks nothing. A trackpad on the
    // same tablet does.
    const touched = drawInSentence().link;
    movePointer(touched, 'pointerenter', 'touch');
    fireEvent.mouseEnter(touched);
    expect(touched.style.textDecorationThickness).toBe('1px');
    movePointer(touched, 'pointerleave', 'touch');
    movePointer(touched, 'pointerenter', 'mouse');
    expect(touched.style.textDecorationThickness).toBe('2px');

    // Focus thickens it and draws the ring; both go when focus leaves.
    const focused = drawInSentence().link;
    act(() => {
      focused.focus();
    });
    expect(focused.style.textDecorationThickness).toBe('2px');
    expect(focused.style.outlineStyle).toBe('solid');
    expect(focused.style.outlineWidth).toBe('3px');
    expect(focused.style.borderRadius).toBe(`${String(radius.small)}px`);
    act(() => {
      focused.blur();
    });
    expect(focused.style.textDecorationThickness).toBe('1px');
    expect(focused.style.outlineStyle).toBe('');

    // The gallery's forced states reach it as they reach the boxed link.
    for (const preview of [{ hovered: true }, { focused: true }]) {
      expect(drawInSentence({ preview }).link.style.textDecorationThickness).toBe('2px');
    }
  });

  it('an outside link in a line of text opens in a new tab and says so', () => {
    const { link } = drawInSentence({ label: 'Terms' });
    expect(link.getAttribute('href')).toBe('https://www.example.test/terms');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(screen.getByRole('link', { name: 'Terms, opens in your browser' })).toBe(link);
    // With no name of its own it is named by the words inside it.
    const unnamed = drawInSentence({ href: '/office/fixture-office', external: false }).link;
    expect(unnamed.hasAttribute('aria-label')).toBe(false);
    expect(screen.getByRole('link', { name: 'Terms' })).toBe(unnamed);
  });

  it('plain words in a line of text take the type of that line', () => {
    const { sentence, link } = drawInSentence({ children: 'Terms' });
    expect(link.childElementCount).toBe(0);
    expect(link.textContent).toBe('Terms');
    expect(link.style.fontSize).toBe('');
    expect(link.getAttribute('aria-label')).toBe('Terms, opens in your browser');
    expect(sentence.textContent).toBe('By going on you accept the Terms.');
  });

  it('a refused address in a line of text draws its words there and opens nothing', () => {
    for (const href of ['http://example.test', 'javascript:alert(1)', '/office/fixture-office']) {
      const { sentence, link } = drawInSentence({ href });
      expect(link.tagName, href).toBe('SPAN');
      expect(link.parentElement, href).toBe(sentence);
      expect(link.style.textDecorationLine, href).toBe('');
      expect(document.querySelectorAll('a'), href).toHaveLength(0);
      expect(document.querySelectorAll('[href]'), href).toHaveLength(0);
      expect(screen.queryByRole('link'), href).toBeNull();
      expect(sentence.querySelectorAll('div'), href).toHaveLength(0);
      expect(sentence.textContent, href).toBe('By going on you accept the Terms.');
    }
  });

  it('is named by its label, or by its words', () => {
    expect(draw({ label: 'Filing rules for Wren County' }).getAttribute('aria-label')).toBe(
      'Filing rules for Wren County',
    );
    // Words given as a string are the name, and are drawn as body text.
    const plain = draw({ children: 'Filing rules' });
    expect(plain.getAttribute('aria-label')).toBe('Filing rules');
    expect(screen.getByText('Filing rules').style.fontFamily).toBe('PlusJakartaSans-Regular');
    expect(screen.getByText('Filing rules').style.fontSize).toBe('16px');
    const outside = draw({
      href: 'https://www.example.test/a',
      external: true,
      children: 'Filing rules',
    });
    expect(outside.getAttribute('aria-label')).toBe('Filing rules, opens in your browser');
    // With neither, the anchor takes its name from the text inside it.
    const unnamed = draw({});
    expect(unnamed.hasAttribute('aria-label')).toBe(false);
    expect(screen.getByRole('link', { name: 'Filing rules' })).toBe(unnamed);
  });

  it('user links carry the user-content rel', () => {
    // In a line of text, as a caption holds it.
    const { link } = drawInSentence({ userContent: true, label: 'Terms' });
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('rel')).toBe(LINK_REL);
    expect(link.getAttribute('rel')).toBe('nofollow ugc noopener noreferrer');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(screen.getByRole('link', { name: 'Terms, opens in your browser' })).toBe(link);
    // Standing alone, as a profile's link does: the same anchor, as wide as its words.
    const alone = draw({
      href: 'https://www.example.test/a',
      external: true,
      userContent: true,
      label: 'Filing rules',
    });
    expect(alone.tagName).toBe('A');
    expect(alone.getAttribute('href')).toBe('https://www.example.test/a');
    expect(alone.getAttribute('rel')).toBe(LINK_REL);
    expect(alone.getAttribute('target')).toBe('_blank');
    expect(alone.parentElement?.style.alignItems).toBe('flex-start');
    expect(alone.style.textDecorationLine).toBe('underline');
    expect(screen.getByRole('link', { name: 'Filing rules, opens in your browser' })).toBe(alone);
    // An address the check refuses is refused here too.
    const refused = draw({ href: 'http://www.example.test/a', external: true, userContent: true });
    expect(refused.tagName).not.toBe('A');
    expect(refused.hasAttribute('href')).toBe(false);
  });

  it('other links keep theirs', () => {
    const outside = draw({ href: 'https://www.example.test/a', external: true });
    expect(outside.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(drawInSentence().link.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    // An in-app link takes no `rel`, whatever it is told about who wrote it.
    const inApp = draw({ href: '/office/fixture-office', userContent: true });
    expect(inApp.hasAttribute('rel')).toBe(false);
    expect(inApp.hasAttribute('target')).toBe(false);
    const inLine = drawInSentence({
      href: '/office/fixture-office',
      external: false,
      userContent: true,
    }).link;
    expect(inLine.hasAttribute('rel')).toBe(false);
    // A link a person wrote is never a bare one.
    expect(() =>
      draw({
        href: 'https://www.example.test/a',
        external: true,
        userContent: true,
        variant: 'bare',
      }),
    ).toThrow();
  });
});
