import { fontCovers } from '@citizenrun/shared';
import { cleanup, screen } from '@testing-library/react';
import { createElement, createRef } from 'react';
import type { ReactElement, RefObject } from 'react';
import type * as ReactNative from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { headFake } from '@/test/platform/head';
import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { useFocusOnMount } from '@/ui/focus';
import { color } from '@/ui/tokens';
import type { ColorToken } from '@/ui/tokens';

import { InteractionPreview } from './pressable';
import { Text, TextScaleLimit } from './text';
import { TextGrow } from './text-grow';
import type { TextProps, TextTone } from './text';
import { GROUND, PREVIEW, STATES } from './text.fixtures';

// The props each native Text receives, so the cases below can read what a phone is told: the web
// drops those props before they reach the page.
const texts = vi.hoisted(() => {
  const state: { props: Record<string, unknown>[] } = { props: [] };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    Text: (props: ReactNative.TextProps): ReactElement => {
      texts.props.push({ ...props });
      return createElement(actual.Text, props);
    },
  };
});

const ROLES = [
  'display',
  'title',
  'heading',
  'body',
  'bodyStrong',
  'label',
  'caption',
  'captionStrong',
  'eyebrow',
  'meta',
  'numeralHero',
  'numeralDisplay',
  'numeralTitle',
  'numeralHeading',
  'initialsSm',
  'initialsMd',
  'initialsLg',
] as const;

const FURTHER_STATES = [
  'secondary',
  'quiet',
  'inverse',
  'inverseSecondary',
  'onAccent',
  'onHighlight',
  'brand',
  'onBrand',
  'onHero',
  'onHeroSecondary',
  'heroInk',
  'onTintBlue',
  'onTintCoral',
  'onTintViolet',
  'danger',
  'success',
  'disabled',
  'onMedia',
  'tabular',
  'headingOne',
  'twoLines',
  'fallback',
  'nested',
  'centered',
] as const;

/** The token each tone draws in. */
const TONE_TOKENS: Readonly<Record<Exclude<TextTone, 'inherit'>, ColorToken>> = {
  primary: 'text',
  secondary: 'textSecondary',
  quiet: 'rule',
  inverse: 'inverseText',
  inverseSecondary: 'inverseTextSecondary',
  onAccent: 'onAccent',
  onHighlight: 'onHighlight',
  brand: 'brandText',
  onBrand: 'onBrand',
  onHero: 'onHero',
  onHeroSecondary: 'onHeroSecondary',
  heroInk: 'heroInk',
  onTintBlue: 'onTintBlue',
  onTintCoral: 'onTintCoral',
  onTintViolet: 'onTintViolet',
  danger: 'danger',
  success: 'success',
  disabled: 'disabledText',
  onMedia: 'onMediaControl',
};

const PROBE = 'probe.text';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one C-Text under the probe id, in place of whatever was drawn before, and returns its element. */
function draw(props: TextProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  texts.props = [];
  renderWithProviders(<Text {...props} testID={PROBE} />, options);
  return screen.getByTestId(PROBE);
}

/** Renders one C-Text under the probe id inside a holder that lets it grow to `max` times its size. */
function drawHeld(
  max: number,
  props: TextProps,
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  cleanup();
  texts.props = [];
  renderWithProviders(
    <TextScaleLimit max={max}>
      <Text {...props} testID={PROBE} />
    </TextScaleLimit>,
    options,
  );
  return screen.getByTestId(PROBE);
}

/** The props C-Text gave the native Text of the probe. */
function nativeProps(): Record<string, unknown> {
  const found = texts.props.find((props) => props.testID === PROBE);
  if (found === undefined) {
    throw new Error('no native Text carries the probe id');
  }
  return found;
}

describe('Text', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const [state, props] of Object.entries(STATES)) {
        const view = renderWithProviders(
          <InteractionPreview state={PREVIEW[state as keyof typeof STATES] ?? {}}>
            <Text {...props} testID={PROBE} />
          </InteractionPreview>,
          { theme },
        );
        expect(screen.getByTestId(PROBE).textContent, state).not.toBe('');
        view.unmount();
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('the fixtures hold one state per role and the twenty-three further states', () => {
    expect(Object.keys(STATES)).toEqual([...ROLES, ...FURTHER_STATES]);
    for (const role of ROLES) {
      expect(STATES[role].role).toBe(role);
    }
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({
      inverse: 'inverseBg',
      inverseSecondary: 'inverseBg',
      onAccent: 'accent',
      onHighlight: 'highlight',
      onBrand: 'brand',
      onHero: 'posterBg',
      onHeroSecondary: 'posterBg',
      heroInk: 'onHero',
      onTintBlue: 'tintBlue',
      onTintCoral: 'tintCoral',
      onTintViolet: 'tintViolet',
      onMedia: 'mediaControlBg',
    });
    expect(STATES.twoLines.children).toHaveLength(120);
  });

  it('has a label and a role', () => {
    // Text takes no presses: no state draws a control, and only a heading has a role.
    for (const [state, props] of Object.entries(STATES)) {
      const view = renderWithProviders(<Text {...props} testID={PROBE} />);
      expect(view.container.querySelectorAll('a, button, [tabindex="0"]'), state).toHaveLength(0);
      const element = screen.getByTestId(PROBE);
      if (state === 'headingOne') {
        expect(screen.getByRole('heading', { name: 'Wren County clerk', level: 1 })).toBe(element);
      } else {
        expect(element.getAttribute('role'), state).toBeNull();
      }
      view.unmount();
    }
    const labelled = draw({
      role: 'body',
      accessibilityLabel: 'Closes on May 14',
      children: '5/14',
    });
    expect(labelled.getAttribute('aria-label')).toBe('Closes on May 14');
  });

  it('has a testID', () => {
    // No fixture state is interactive, so none needs an id; one that is given reaches the page.
    for (const props of Object.values(STATES)) {
      const view = renderWithProviders(<Text {...props} />);
      expect(view.container.querySelectorAll('[data-testid]')).toHaveLength(0);
      view.unmount();
    }
    const element = draw(STATES.body);
    expect(element.getAttribute('data-testid')).toMatch(/^[a-z0-9-]+\.[a-z0-9-]+$/);
  });

  it('respects reduced motion', () => {
    for (const props of Object.values(STATES)) {
      const view = renderWithProviders(
        <InteractionPreview state={{ pressed: true }}>
          <Text {...props} testID={PROBE} />
        </InteractionPreview>,
        { reducedMotion: true },
      );
      for (const element of view.container.querySelectorAll<HTMLElement>('*')) {
        expect(element.style.transform).toBe('');
        expect(element.style.transitionProperty).toBe('');
      }
      view.unmount();
    }
  });

  it('roles draw their face, size and line height', () => {
    const title = draw(STATES.title);
    expect(title.style.fontFamily).toBe('PlusJakartaSans-Bold');
    expect(title.style.fontSize).toBe('28px');
    expect(title.style.lineHeight).toBe('32px');

    const body = draw(STATES.body);
    expect(body.style.fontFamily).toBe('PlusJakartaSans-Regular');
    expect(body.style.fontSize).toBe('16px');
    expect(body.style.lineHeight).toBe('22px');

    const eyebrow = draw(STATES.eyebrow);
    expect(eyebrow.style.fontFamily).toBe('PlusJakartaSans-Bold');
    expect(eyebrow.style.textTransform).toBe('uppercase');
    // The capitals are a style: the words stay as they were written.
    expect(eyebrow.textContent).toBe('Cost to run');

    const numeral = draw(STATES.numeralHero);
    expect(numeral.style.fontFamily).toBe('PlusJakartaSans-ExtraBold');
    expect(numeral.style.fontSize).toBe('56px');
  });

  it('does not cut the descenders of its last line', () => {
    // A line of the display role is shorter than its face draws, so the box ends above the tails
    // of the last line. Room below it, taken back from the space after it, keeps them drawn.
    const display = draw(STATES.display);
    expect(display.style.paddingBottom).toBe('4px');
    expect(display.style.marginBottom).toBe('-4px');
    const title = draw(STATES.title);
    expect(title.style.paddingBottom).toBe('3px');
    expect(title.style.marginBottom).toBe('-3px');
    const numeral = draw(STATES.numeralHero);
    expect(numeral.style.paddingBottom).toBe('10px');
    expect(numeral.style.marginBottom).toBe('-10px');

    // A role whose line holds its face is left as it is.
    for (const role of ['heading', 'body', 'label', 'caption', 'eyebrow', 'meta'] as const) {
      const element = draw(STATES[role]);
      expect(element.style.paddingBottom, role).toBe('');
      expect(element.style.marginBottom, role).toBe('');
    }
  });

  it('gives every line of a phone the height of the text around a smaller first word', () => {
    // A caption: a handle in the small role, then the words. A phone takes the first height it reads.
    const caption = (
      <Text role="body" numberOfLines={2}>
        <Text role="meta">@handle</Text> A happy day
      </Text>
    );
    const lines = (): unknown[] => {
      texts.props.length = 0;
      renderWithProviders(caption);
      const read = texts.props.map((props) => (props['style'] as ReactNative.TextStyle).lineHeight);
      cleanup();
      return read;
    };
    headFake.setPageLines(false);
    expect(lines()).toEqual([22, 22]);
    // A page measures each piece by itself.
    headFake.setPageLines(true);
    expect(lines()).toEqual([22, 16]);
  });

  it('lets a phone draw what stands below the box of a text', () => {
    const overflow = (): unknown => {
      texts.props.length = 0;
      draw(STATES.twoLines);
      return (texts.props.at(-1)?.['style'] as ReactNative.TextStyle).overflow;
    };
    headFake.setPageLines(false);
    expect(overflow()).toBe('visible');
    // On a page this would draw the lines that were cut away.
    headFake.setPageLines(true);
    expect(overflow()).toBeUndefined();
  });

  it('no role but the fallback sets a weight', () => {
    for (const role of ROLES) {
      const element = draw(STATES[role]);
      expect(element.style.fontFamily, role).toMatch(/^PlusJakartaSans-/);
      expect(element.style.fontWeight, role).toBe('');
    }
  });

  it('every tone draws its token in light and dark', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const [tone, token] of Object.entries(TONE_TOKENS)) {
        const element = draw(
          { role: 'body', tone: tone as TextTone, children: 'Sample' },
          { theme },
        );
        expect(element.style.color, `${tone} in ${theme}`).toBe(written(color[theme][token]));
      }
    }
    expect(draw(STATES.secondary).style.color).toBe(written('#565B7A'));
    expect(draw(STATES.secondary, { theme: 'dark' }).style.color).toBe(written('#A9AFD0'));
    expect(draw(STATES.danger).style.color).toBe(written('#AA1466'));
    expect(draw(STATES.danger, { theme: 'dark' }).style.color).toBe(written('#F68CBC'));
    // With no tone and no C-Text around it, text is primary.
    expect(draw(STATES.body).style.color).toBe(written('#111433'));
    expect(draw(STATES.body, { theme: 'dark' }).style.color).toBe(written('#F2F4FF'));
  });

  it('the text scale multiplies size and line height', () => {
    const body = draw(STATES.body, { textScale: 1.3 });
    expect(body.style.fontSize).toBe('20.8px');
    expect(body.style.lineHeight).toBe('28.6px');
    const title = draw(STATES.title, { textScale: 1.3 });
    expect(title.style.fontSize).toBe('36.4px');
    expect(title.style.lineHeight).toBe('41.6px');
  });

  it('a capped role stops at 130% and the others keep growing', () => {
    expect(draw(STATES.title, { textScale: 2 }).style.fontSize).toBe('36.4px');
    expect(draw(STATES.display, { textScale: 2 }).style.fontSize).toBe('46.8px');
    expect(draw(STATES.body, { textScale: 2 }).style.fontSize).toBe('32px');
    // On a phone the system scales the text; the same limit goes to the native Text.
    draw(STATES.title);
    expect(nativeProps().maxFontSizeMultiplier).toBe(1.3);
    draw(STATES.numeralHero);
    expect(nativeProps().maxFontSizeMultiplier).toBe(1.3);
    draw(STATES.body);
    expect(nativeProps().maxFontSizeMultiplier).toBeUndefined();
  });

  it('a holder of a fixed size stops the text in it from growing past its limit', () => {
    const held = drawHeld(1.25, STATES.body, { textScale: 2 });
    expect(held.style.fontSize).toBe('20px');
    expect(held.style.lineHeight).toBe('27.5px');
    // On a phone the system scales the text; the same limit goes to the native Text.
    expect(nativeProps().maxFontSizeMultiplier).toBe(1.25);
    // Under its limit the text follows the text size as any other.
    expect(drawHeld(1.25, STATES.body).style.fontSize).toBe('16px');
    expect(drawHeld(2, STATES.body, { textScale: 1.3 }).style.fontSize).toBe('20.8px');
    // The tracking stops with the size.
    const tracked = drawHeld(1.25, STATES.eyebrow, { textScale: 2 });
    expect(tracked.style.fontSize).toBe('15px');
    expect(Number.parseFloat(tracked.style.letterSpacing)).toBeCloseTo(0.9, 5);
  });

  it('a capped role in a holder takes the lower of the two limits', () => {
    expect(drawHeld(2, STATES.title, { textScale: 2 }).style.fontSize).toBe('36.4px');
    expect(nativeProps().maxFontSizeMultiplier).toBe(1.3);
    expect(drawHeld(1.25, STATES.title, { textScale: 2 }).style.fontSize).toBe('35px');
    expect(nativeProps().maxFontSizeMultiplier).toBe(1.25);
  });

  it('a holder never makes text smaller than its role', () => {
    const held = drawHeld(0.5, STATES.body, { textScale: 1.3 });
    expect(held.style.fontSize).toBe('16px');
    expect(held.style.lineHeight).toBe('22px');
    // Under 1 a phone would read the limit as no limit at all.
    expect(nativeProps().maxFontSizeMultiplier).toBe(1);
  });

  it('grows with its holder over what the reader chose, and past the limit of its role', () => {
    cleanup();
    texts.props = [];
    renderWithProviders(
      <TextGrow by={2}>
        <Text role="title" testID={PROBE}>
          Alder
        </Text>
      </TextGrow>,
      { textScale: 1.3 },
    );
    expect(parseFloat(screen.getByTestId(PROBE).style.fontSize)).toBeCloseTo(28 * 1.3 * 2);
  });

  it('a holder limits the nested C-Text too, and nothing outside it', () => {
    cleanup();
    texts.props = [];
    renderWithProviders(
      <>
        <TextScaleLimit max={1}>
          <Text role="body" testID={PROBE}>
            <Text role="meta" testID="probe.text-nested">
              dana_okafor
            </Text>
          </Text>
        </TextScaleLimit>
        <Text role="body" testID="probe.text-free">
          Alder
        </Text>
      </>,
      { textScale: 1.3 },
    );
    expect(screen.getByTestId(PROBE).style.fontSize).toBe('16px');
    expect(screen.getByTestId('probe.text-nested').style.fontSize).toBe('12px');
    expect(screen.getByTestId('probe.text-free').style.fontSize).toBe('20.8px');
  });

  it('the tracking scales with the size', () => {
    const title = draw(STATES.title);
    expect(Number.parseFloat(title.style.letterSpacing)).toBeCloseTo(-0.7, 5);
    const scaled = draw(STATES.title, { textScale: 1.3 });
    expect(Number.parseFloat(scaled.style.letterSpacing)).toBeCloseTo(-0.91, 5);
  });

  it('a string its face cannot draw is set whole in the system font', () => {
    const fallback = draw(STATES.fallback);
    expect(fallback.style.fontFamily).not.toMatch(/PlusJakartaSans/);
    expect(fallback.style.fontWeight).toBe('400');
    expect(fallback.style.fontSize).toBe('16px');
    expect(fallback.style.lineHeight).toBe('22px');
    expect(fallback.style.letterSpacing).toBe('');
    // It keeps its color, and scales as the role does.
    expect(fallback.style.color).toBe(written('#111433'));
    expect(draw(STATES.fallback, { textScale: 1.3 }).style.fontSize).toBe('20.8px');

    const drawable = draw({ role: 'body', children: 'Niño' });
    expect(drawable.style.fontFamily).toBe('PlusJakartaSans-Regular');
    expect(drawable.style.fontWeight).toBe('');

    // The weight follows the role's face, and a role that draws capitals keeps them.
    expect(draw({ role: 'title', children: 'Kaʻū district' }).style.fontWeight).toBe('700');
    expect(draw({ role: 'numeralTitle', children: 'Kaʻū' }).style.fontWeight).toBe('800');
    expect(draw({ role: 'label', children: 'Kaʻū' }).style.fontWeight).toBe('600');
    const initials = draw({ role: 'initialsMd', children: 'Ωn' });
    expect(fontCovers('bold', 'Ωn')).toBe(false);
    expect(initials.style.fontFamily).not.toMatch(/PlusJakartaSans/);
    expect(initials.style.textTransform).toBe('uppercase');
  });

  it('only a single string is checked, so nothing is drawn in two faces', () => {
    // Two children are not one string: the role's face stays.
    const mixed = draw({ role: 'body', children: ['Kaʻū', ' district'] });
    expect(mixed.style.fontFamily).toBe('PlusJakartaSans-Regular');
  });

  it('a heading has the role and its level', () => {
    const second = draw({ role: 'heading', heading: 2, children: 'Offices near you' });
    expect(second.getAttribute('role')).toBe('heading');
    expect(second.getAttribute('aria-level')).toBe('2');
    expect(second.getAttribute('tabindex')).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: 'Offices near you' })).toBe(second);

    // A level 1 heading takes focus from code and is no Tab stop.
    const first = draw(STATES.headingOne);
    expect(first.getAttribute('aria-level')).toBe('1');
    expect(first.getAttribute('tabindex')).toBe('-1');
    first.focus();
    expect(document.activeElement).toBe(first);
    // Focused from code, it draws no ring; a heading of another level is never focused, and keeps its outline as it is.
    expect(first.style.outlineStyle).toBe('solid');
    expect(first.style.outlineWidth).toBe('0px');
    expect(second.style.outlineStyle).toBe('');
    expect(second.style.outlineWidth).toBe('');

    const plain = draw(STATES.title);
    expect(plain.getAttribute('aria-level')).toBeNull();
    expect(plain.getAttribute('tabindex')).toBeNull();
  });

  it('a heading of another level takes focus from code when it is a focus target', () => {
    const target = draw({
      role: 'heading',
      heading: 2,
      focusTarget: true,
      children: 'Fixture County',
    });
    expect(target.getAttribute('aria-level')).toBe('2');
    // No Tab stop, and no ring when focused from code.
    expect(target.getAttribute('tabindex')).toBe('-1');
    target.focus();
    expect(document.activeElement).toBe(target);
    expect(target.style.outlineStyle).toBe('solid');
    expect(target.style.outlineWidth).toBe('0px');

    // Text that is no heading is never one.
    const plain = draw({ role: 'title', focusTarget: true, children: 'Fixture County' });
    expect(plain.getAttribute('tabindex')).toBeNull();
    expect(plain.style.outlineStyle).toBe('');
  });

  it('passes its ref to the heading', () => {
    /** A screen's title as a screen draws it: the level 1 heading, focused once it is mounted. */
    function Title({
      titleRef,
    }: {
      titleRef: RefObject<ReactNative.TextInstance | null>;
    }): ReactElement {
      useFocusOnMount(titleRef);
      return (
        <Text role="title" heading={1} ref={titleRef} testID={PROBE}>
          Wren County clerk
        </Text>
      );
    }
    const titleRef = createRef<ReactNative.TextInstance>();
    cleanup();
    renderWithProviders(
      <>
        <Text role="body" testID="probe.text-before">
          Alder
        </Text>
        <Title titleRef={titleRef} />
      </>,
    );
    const heading = screen.getByRole('heading', { level: 1, name: 'Wren County clerk' });
    expect(titleRef.current).toBe(heading);
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(heading);
    // A heading is not a control: focused, it draws no ring, and the browser draws none of its own.
    expect(heading.style.outlineStyle).toBe('solid');
    expect(heading.style.outlineWidth).toBe('0px');

    // A callback ref gets the same element, and text without a ref still draws.
    const seen: unknown[] = [];
    cleanup();
    renderWithProviders(
      <Text
        role="body"
        testID={PROBE}
        ref={(node) => {
          seen.push(node);
        }}
      >
        Alder
      </Text>,
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(screen.getByTestId(PROBE));
    expect(draw(STATES.body).textContent).not.toBe('');
  });

  it('hidden text is hidden from screen readers', () => {
    const hidden = draw({ role: 'body', hidden: true, children: 'Carol Wynn' });
    expect(hidden.getAttribute('aria-hidden')).toBe('true');
    // What hides it on phones.
    expect(nativeProps().accessibilityElementsHidden).toBe(true);
    expect(nativeProps().importantForAccessibility).toBe('no-hide-descendants');

    const shown = draw(STATES.body);
    expect(shown.getAttribute('aria-hidden')).toBeNull();
    expect(nativeProps().accessibilityElementsHidden).toBeUndefined();
    expect(nativeProps().importantForAccessibility).toBeUndefined();
  });

  it('a nested C-Text inherits the tone and may change role', () => {
    renderWithProviders(
      <Text role="body" tone="danger">
        <Text role="meta" testID="probe.inner">
          dana_okafor
        </Text>
        {' filed late.'}
      </Text>,
    );
    const inner = screen.getByTestId('probe.inner');
    expect(inner.style.color).toBe(written('#AA1466'));
    expect(inner.style.fontFamily).toBe('PlusJakartaSans-SemiBold');

    // A tone of its own wins over the parent's.
    cleanup();
    renderWithProviders(
      <Text role="body" tone="danger">
        <Text role="caption" tone="secondary" testID="probe.own">
          two days ago
        </Text>
      </Text>,
    );
    expect(screen.getByTestId('probe.own').style.color).toBe(written('#565B7A'));

    // The fixture: a handle in meta inside a body line.
    const nested = draw(STATES.nested);
    expect(nested.style.fontFamily).toBe('PlusJakartaSans-Regular');
    const handle = nested.querySelector('span');
    expect(handle?.textContent).toBe('dana_okafor');
    expect(handle?.style.fontFamily).toBe('PlusJakartaSans-SemiBold');
    expect(handle?.style.color).toBe(nested.style.color);
  });

  it('tabular sets fixed-width digits', () => {
    expect(draw(STATES.tabular).style.fontVariant).toBe('tabular-nums');
    expect(draw(STATES.numeralTitle).style.fontVariant).toBe('');
  });

  it('numberOfLines cuts the text and align places it', () => {
    expect(window.getComputedStyle(draw(STATES.twoLines)).webkitLineClamp).toBe('2');
    expect(nativeProps().numberOfLines).toBe(2);
    expect(draw(STATES.centered).style.textAlign).toBe('center');
    expect(draw({ role: 'body', align: 'start', children: 'Sample' }).style.textAlign).toBe('left');
    expect(draw({ role: 'body', align: 'end', children: 'Sample' }).style.textAlign).toBe('right');
    expect(draw(STATES.body).style.textAlign).toBe('');
  });

  it('text cannot be selected unless asked', () => {
    draw(STATES.body);
    expect(nativeProps().selectable).toBe(false);
    draw({ role: 'body', selectable: true, children: 'Source: the county clerk' });
    expect(nativeProps().selectable).toBe(true);
  });

  it('never turns font scaling off', () => {
    for (const props of Object.values(STATES)) {
      texts.props = [];
      const view = renderWithProviders(<Text {...props} />);
      expect(texts.props.length).toBeGreaterThan(0);
      for (const given of texts.props) {
        expect('allowFontScaling' in given).toBe(false);
      }
      expect(view.container.querySelectorAll('[allowfontscaling]')).toHaveLength(0);
      view.unmount();
    }
  });
});
