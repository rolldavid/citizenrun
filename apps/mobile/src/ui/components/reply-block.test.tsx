import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size } from '@/ui/tokens';

import { FamilyLines } from './family-lines';
import { STATES as FAMILY_STATES } from './family-lines.fixtures';
import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';
import { ReplyBlock } from './reply-block';
import type { ReplyBlockProps } from './reply-block';
import { GROUND, PREVIEW, STATES } from './reply-block.fixtures';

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

const STATE_NAMES = ['oneLine', 'fiveBreaks', 'owner'] as const;

const ALL: Readonly<Record<StateName, ReplyBlockProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], a, button';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];
const OFFLINE = 'Needs a connection';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one reply in place of whatever was drawn before, and gives back its root. */
function draw(
  props: ReplyBlockProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  const element = <ReplyBlock {...props} />;
  renderWithProviders(
    preview === undefined ? (
      element
    ) : (
      <InteractionPreview state={preview}>{element}</InteractionPreview>
    ),
    options,
  );
  return screen.getByTestId(props.testID);
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')];
}

/** The element that draws the reply's own text: the second line of the block. */
function replyOf(root: HTMLElement): HTMLElement {
  const text = words(root)[1];
  if (text === undefined) {
    throw new Error('the block draws no reply');
  }
  return text;
}

/** How high a control can be pressed: its drawing and the reach above and below it. */
function targetHeight(control: HTMLElement): number {
  const drawn = control.querySelector<HTMLElement>('[style*="min-height"]');
  const reach = control.firstElementChild;
  const slop =
    reach instanceof HTMLElement && reach.style.position === 'absolute'
      ? -parseFloat(reach.style.top) - parseFloat(reach.style.bottom)
      : 0;
  return parseFloat(drawn?.style.minHeight ?? '0') + slop;
}

describe('ReplyBlock', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const root = draw(fixture, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // Whose reply it is, the reply, the date it was last changed, then the owner's control.
          const lines = words(root);
          expect(
            lines.map((node) => node.textContent),
            name,
          ).toEqual([
            fixture.label,
            fixture.text,
            fixture.updated,
            ...(fixture.edit === null ? [] : [fixture.edit.label]),
          ]);
          const [label, text, updated] = lines as [HTMLElement, HTMLElement, HTMLElement];
          expect(parseFloat(label.style.fontSize), name).toBeCloseTo(13 * scale);
          expect(label.style.color, name).toBe(written(color[theme].textSecondary));
          expect(parseFloat(text.style.fontSize), name).toBeCloseTo(13 * scale);
          expect(text.style.color, name).toBe(written(color[theme].textSecondary));
          expect(parseFloat(updated.style.fontSize), name).toBeCloseTo(12 * scale);
          expect(updated.style.color, name).toBe(written(color[theme].textSecondary));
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
      expect(ALL[state].testID, state).toBe(`gallery.reply-block-${kebab(state)}`);
    }
    // The longest reply there can be: 500 characters with 5 line breaks.
    expect(STATES.fiveBreaks.text).toHaveLength(500);
    expect(STATES.fiveBreaks.text.split('\n')).toHaveLength(6);
    expect(STATES.oneLine.text).not.toContain('\n');
    expect(STATES.oneLine.edit).toBeNull();
    expect(STATES.owner.edit).not.toBeNull();
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      // The label says whose reply it is, in words, before the reply.
      expect(words(root)[0]?.textContent, state).toBe(fixture.label);
      const edit = within(root).queryByRole('button');
      expect(edit === null, state).toBe(fixture.edit === null);
      if (edit !== null && fixture.edit !== null) {
        expect(edit.getAttribute('aria-label') ?? edit.textContent, state).toBe(fixture.edit.label);
      }
      // A reader gets nothing to press: no like, no reply and no share.
      if (fixture.edit === null) {
        expect(root.querySelectorAll(PRESSABLE), state).toHaveLength(0);
      } else {
        expect(root.querySelectorAll(PRESSABLE), state).toHaveLength(1);
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(fixture.testID);
      for (const element of root.querySelectorAll(PRESSABLE)) {
        expect(element.getAttribute('data-testid'), state).toBe(`${fixture.testID}-edit`);
      }
    }
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state], { reducedMotion: true }, { pressed: true });
      for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
        expect(part.style.transition, state).toBe('');
        expect(part.style.animationName, state).toBe('');
      }
    }
  });

  it('44-point targets', () => {
    draw(STATES.owner);
    // The small button is pressed past its drawing, up to a target's height.
    expect(targetHeight(screen.getByTestId(`${STATES.owner.testID}-edit`))).toBeGreaterThanOrEqual(
      size.target,
    );
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state], { textScale: 1.3 });
      // The reply wraps and grows whatever its length: nothing cuts it.
      for (const node of words(root).slice(0, 3)) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
      expect(parseFloat(replyOf(root).style.fontSize), state).toBeCloseTo(13 * 1.3);
    }
  });

  it('offline form is disabled', () => {
    const root = draw({ ...STATES.owner, edit: { label: OFFLINE, disabled: true } });
    // The control keeps its id and says why it cannot be used; no press reaches anything.
    const control = screen.getByTestId(`${STATES.owner.testID}-edit`);
    expect(control.getAttribute('role')).toBe('button');
    expect(control.getAttribute('aria-disabled')).toBe('true');
    expect(control.textContent).toBe(OFFLINE);
    fireEvent.click(control);
    // The reply itself reads as it did.
    expect(replyOf(root).textContent).toBe(STATES.owner.text);
  });

  it('text kept as written', () => {
    // Line breaks, a web address, a phone number, a street address and markup are all only text.
    const written_ = [
      'See https://example.org/page and www.example.org.',
      'Call 555-0100 or write to 1 Fixture Street, Fixture City, ZZ 00000.',
      '<b>Not bold</b> and **not strong** and [not a link](https://example.org).',
      '',
      '  Two spaces before, @fixture and #fixture after.',
    ].join('\n');
    const root = draw({ ...STATES.oneLine, text: written_ });
    const text = replyOf(root);
    // The text is one text, character for character, with its breaks and its empty line kept.
    expect(text.textContent).toBe(written_);
    expect(root.querySelectorAll('a, b, strong, em, [role="link"]')).toHaveLength(0);
    expect(root.querySelectorAll(PRESSABLE)).toHaveLength(0);
    // Each line that has words is its own run, with nothing else inside the text.
    const runs = [...text.children] as HTMLElement[];
    expect(runs.map((run) => run.textContent)).toEqual(
      written_.split('\n').filter((line) => line !== ''),
    );
    for (const run of runs) {
      expect(run.tagName).toBe('SPAN');
      expect(run.children).toHaveLength(0);
      expect(run.getAttribute('role')).toBeNull();
    }
    // The longest reply keeps its 5 breaks.
    const long = draw(STATES.fiveBreaks);
    expect(replyOf(long).textContent.split('\n')).toHaveLength(6);
    expect(replyOf(long).textContent).toHaveLength(500);
  });

  it('same type as a family line', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        cleanup();
        renderWithProviders(<FamilyLines {...FAMILY_STATES.withCategory} />, {
          theme,
          textScale: scale,
        });
        const family = screen.getByText(FAMILY_STATES.withCategory.lines[0]);
        const type = [
          family.style.fontFamily,
          family.style.fontSize,
          family.style.lineHeight,
          family.style.fontWeight,
          family.style.letterSpacing,
          family.style.color,
        ];
        // A reply is no larger, no heavier and no other ink than a sentence of the record, at
        // any length.
        for (const state of STATE_NAMES) {
          const reply = replyOf(draw(ALL[state], { theme, textScale: scale }));
          expect(
            [
              reply.style.fontFamily,
              reply.style.fontSize,
              reply.style.lineHeight,
              reply.style.fontWeight,
              reply.style.letterSpacing,
              reply.style.color,
            ],
            `${state} ${theme} ${String(scale)}`,
          ).toEqual(type);
        }
      }
    }
    // A line break is no glyph: every line of a long reply keeps the face, the size and the ink.
    const long = replyOf(draw(STATES.fiveBreaks));
    const lines = [...long.children] as HTMLElement[];
    expect(lines).toHaveLength(6);
    for (const line of lines) {
      expect(line.style.fontFamily).toBe(long.style.fontFamily);
      expect(line.style.fontSize).toBe(long.style.fontSize);
      expect(line.style.color).toBe(long.style.color);
    }
    expect(long.style.fontFamily).toBe('PlusJakartaSans-Regular');
    // Only a line the face cannot draw falls back to the system font, at the same size.
    const mixed = replyOf(draw({ ...STATES.oneLine, text: 'Fixture line\n\u65e5\u672c' }));
    const [drawn, fallen] = [...mixed.children] as [HTMLElement, HTMLElement];
    expect(drawn.style.fontFamily).toBe('PlusJakartaSans-Regular');
    expect(fallen.style.fontFamily).toBe('');
    expect(fallen.style.fontSize).toBe(drawn.style.fontSize);
    // It stands on the page's own ground: no card, no fill and no edge of its own.
    const root = draw(STATES.fiveBreaks);
    for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
      expect(part.style.backgroundColor).toBe('');
      expect(part.style.borderWidth).toBe('');
    }
  });

  it('the owner control opens the editor', () => {
    const onPress = vi.fn<() => void>();
    draw({ ...STATES.owner, edit: { label: 'Edit reply', onPress } });
    fireEvent.click(screen.getByTestId(`${STATES.owner.testID}-edit`));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
