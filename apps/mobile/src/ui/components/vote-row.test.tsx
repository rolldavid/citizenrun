import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, radius, size, space } from '@/ui/tokens';

import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';
import { VoteRow } from './vote-row';
import type { VoteRowProps } from './vote-row';
import { GROUND, PREVIEW, STATES } from './vote-row.fixtures';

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
  'listed',
  'directed',
  'procedural',
  'lopsided',
  'kinds',
  'notVoting',
  'larger',
  'noResult',
  'local',
  'workedOut',
  'focused',
  'long',
] as const;

const ALL: Readonly<Record<StateName, VoteRowProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], a, button';
const MOVED = 'scale(0.96)';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];
const RECEIPT_NAME = 'More about this vote';
// The text styles a row uses, as family and size.
const LABEL = ['PlusJakartaSans-SemiBold', 14] as const;
const BODY = ['PlusJakartaSans-Regular', 16] as const;
const BODY_STRONG = ['PlusJakartaSans-Bold', 16] as const;
const CAPTION = ['PlusJakartaSans-Regular', 13] as const;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one row in place of whatever was drawn before, and gives back its root. */
function draw(
  props: VoteRowProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  const element = <VoteRow {...props} />;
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

/** A text's style as family and size. */
function styleOf(node: HTMLElement): readonly [string, number] {
  return [node.style.fontFamily, parseFloat(node.style.fontSize)];
}

/** True when `after` comes later in the page than `before`. */
function follows(before: Element, after: Element): boolean {
  return (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** What a row says or shows, in the order it is read, the receipt row's label left out. */
function said(props: VoteRowProps, as: 'spoken' | 'label' = 'spoken'): string[] {
  return [
    props.measure,
    props.meta,
    props.motion,
    ...props.tags.map((tag) => tag[as]),
    ...(props.plainWords === null ? [] : [props.plainWords]),
    props.vote,
    ...(props.tally === null ? [] : [props.tally]),
    ...(props.partyTallies === null ? [] : [props.partyTallies.text]),
    ...props.markers,
    ...(props.effect === null ? [] : [props.effect]),
    ...(props.outsideCount === null ? [] : [props.outsideCount]),
    ...(props.provisionQuote === null ? [] : [props.provisionQuote]),
  ];
}

/** The view that moves on press: the one with a transform. */
function mover(target: HTMLElement): HTMLElement | null {
  return target.querySelector<HTMLElement>('[style*="transform"]');
}

describe('VoteRow', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const row = draw(fixture, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          expect(row.style.paddingTop, name).toBe(`${String(space.x3)}px`);
          expect(row.style.paddingBottom, name).toBe(`${String(space.x3)}px`);
          // Every line the state has, once, in the order it is read; the receipt row closes it.
          expect(
            words(row).map((node) => node.textContent),
            name,
          ).toEqual([...said(fixture, 'label'), fixture.receipt?.label]);
          // The measure in the label style, the date and body in the secondary caption, the
          // motion in the caption.
          const measure = screen.getByText(fixture.measure);
          expect(parseFloat(measure.style.fontSize), name).toBeCloseTo(LABEL[1] * scale);
          expect(measure.style.fontFamily, name).toBe(LABEL[0]);
          expect(measure.style.color, name).toBe(written(color[theme].text));
          const meta = screen.getByText(fixture.meta);
          expect(parseFloat(meta.style.fontSize), name).toBeCloseTo(CAPTION[1] * scale);
          expect(meta.style.color, name).toBe(written(color[theme].textSecondary));
          const motion = screen.getByText(fixture.motion);
          expect(parseFloat(motion.style.fontSize), name).toBeCloseTo(CAPTION[1] * scale);
          expect(motion.style.color, name).toBe(written(color[theme].text));
          // The receipt row: a secondary meta line and a small chevron.
          const label = words(row).at(-1) as HTMLElement;
          expect(parseFloat(label.style.fontSize), name).toBeCloseTo(12 * scale);
          expect(label.style.color, name).toBe(written(color[theme].textSecondary));
          const receipt = screen.getByTestId(`${fixture.testID}-receipt`);
          expect(receipt.querySelector('svg')?.getAttribute('width'), name).toBe(
            String(size.icon.small),
          );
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
      expect(ALL[state].testID, state).toBe(`gallery.vote-row-${kebab(state)}`);
    }
    // Only a row of a counted body says what the measure would do, and only a vote outside the count
    // says so.
    expect(STATES.listed.effect).toBeNull();
    expect(STATES.listed.outsideCount).toBeNull();
    expect(STATES.directed.effect).not.toBeNull();
    expect(STATES.directed.outsideCount).toBeNull();
    expect(STATES.lopsided.outsideCount).not.toBeNull();
    expect(STATES.procedural.plainWords).not.toBeNull();
    expect(STATES.lopsided.tags.map((tag) => tag.label)).toEqual(['Lopsided vote']);
    expect(STATES.kinds.tags).toHaveLength(2);
    expect(STATES.larger.provisionQuote).not.toBeNull();
    expect(STATES.noResult.tally).toBeNull();
    expect(STATES.focused.focused).toBe(true);
    // The long state holds a title of 200 characters and a motion of 120.
    const title = /"(.*)"$/.exec(STATES.long.measure)?.[1];
    expect(title).toHaveLength(200);
    expect(STATES.long.motion.slice('Motion: '.length)).toHaveLength(120);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture);
      // The row is a group named by everything it says, one line after another.
      expect(screen.getByRole('group', { name: said(fixture).join(' ') }), state).toBe(row);
      // Its one target is the receipt row, a button named in words.
      const receipt = screen.getByRole('button', { name: RECEIPT_NAME });
      expect(row.contains(receipt), state).toBe(true);
      // What it is called holds the words it shows.
      expect(receipt.getAttribute('aria-label'), state).toContain(receipt.textContent);
      expect(document.querySelectorAll(PRESSABLE), state).toHaveLength(1);
      // The chevron is hidden: the name says what the row opens.
      expect(receipt.querySelector('svg')?.closest('[aria-hidden="true"]'), state).not.toBeNull();
      // A title cut to its lines is still said whole.
      expect(screen.getByText(fixture.measure).getAttribute('aria-label'), state).toBe(
        fixture.measure,
      );
    }
    // A row with no receipt has nothing to press.
    draw({ ...STATES.directed, receipt: null });
    expect(document.querySelectorAll(PRESSABLE)).toHaveLength(0);
  });

  it('what kind of vote it was is a tag under the motion, read out with its meaning', () => {
    const row = draw(STATES.kinds);
    for (const tag of STATES.kinds.tags) {
      const read = within(row).getByRole('img', { name: tag.spoken });
      expect(read.textContent).toBe(tag.label);
      expect(follows(screen.getByText(STATES.kinds.motion), read)).toBe(true);
      expect(follows(read, screen.getByText(STATES.kinds.vote))).toBe(true);
    }
    // Side by side, and on a line of their own where the room is too narrow for both.
    const box = within(row).getAllByRole('img')[0]?.parentElement;
    expect(box?.style.flexDirection).toBe('row');
    expect(box?.style.flexWrap).toBe('wrap');
    // A row of no special kind keeps no room for one.
    expect(within(draw(STATES.listed)).queryAllByRole('img')).toHaveLength(0);
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(row.getAttribute('data-testid'), state).toBe(fixture.testID);
      expect(
        screen.getByRole('button', { name: RECEIPT_NAME }).getAttribute('data-testid'),
        state,
      ).toBe(`${fixture.testID}-receipt`);
      // Everything a person can press carries an id.
      for (const element of document.querySelectorAll(PRESSABLE)) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      const row = draw(ALL[state], { reducedMotion: true }, { pressed: true });
      for (const part of [row, ...row.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
        expect(part.style.transition, state).toBe('');
        expect(part.style.animationName, state).toBe('');
      }
    }
    // The same press moves the receipt row where motion is allowed, and nothing else of the row.
    const row = draw(STATES.directed, {}, { pressed: true });
    const receipt = screen.getByTestId(`${STATES.directed.testID}-receipt`);
    expect(mover(receipt)?.style.transform).toBe(MOVED);
    expect(row.style.transform).toBe('');
    expect(screen.getByText(STATES.directed.vote).style.transform).toBe('');
  });

  it('44-point targets', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      draw(fixture);
      // The whole receipt row is the target, at least a target high, and reaches past the column
      // by the room its fill keeps at each side, so its words stay on the column's edge.
      const receipt = screen.getByTestId(`${fixture.testID}-receipt`);
      const frame = receipt.querySelector<HTMLElement>('[style*="min-height"]');
      expect(frame?.style.minHeight, state).toBe(`${String(size.target)}px`);
      expect(frame?.parentElement?.style.paddingLeft, state).toBe(`${String(space.x2)}px`);
      expect(receipt.style.marginLeft, state).toBe(`-${String(space.x2)}px`);
      expect(receipt.style.marginRight, state).toBe(`-${String(space.x2)}px`);
      // Its fill and its focus ring have the corner of every control.
      expect(receipt.style.borderTopLeftRadius, state).toBe(`${String(radius.control)}px`);
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const row = draw(fixture, { textScale: 1.3 });
      for (const node of words(row)) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        // Only the measure's title is held to a number of lines; every other line wraps freely.
        if (node.textContent !== fixture.measure) {
          expect(node.style.cssText, state).not.toContain('line-clamp');
        }
      }
      // The receipt row grows with its words: a least height, and no height of its own.
      for (const frame of row.querySelectorAll<HTMLElement>('[style*="min-height"]')) {
        expect(frame.style.height, state).toBe('');
      }
    }
    // The long title takes at most three lines, and the long motion is never cut.
    draw(STATES.long, { textScale: 1.3 });
    expect(screen.getByText(STATES.long.measure).style.cssText).toMatch(/line-clamp:\s*3/);
    expect(screen.getByText(STATES.long.motion).style.cssText).not.toContain('line-clamp');
  });

  it('the unanimous line is the last marker', () => {
    const row = draw(STATES.local);
    expect(
      words(row)
        .slice(-3)
        .map((node) => node.textContent),
    ).toEqual(['7 yes, 0 no. Result: Adopted.', 'Approved 7-0.', RECEIPT_NAME]);
    const marker = screen.getByText('Approved 7-0.');
    expect(styleOf(marker)).toEqual(CAPTION);
    expect(marker.style.color).toBe(written(color.light.textSecondary));
    expect(row.getAttribute('aria-label')).toMatch(
      /7 yes, 0 no\. Result: Adopted\. Approved 7-0\.$/,
    );
  });

  it('a local row carries no direction', () => {
    const row = draw(STATES.local);
    expect(words(row).map((node) => node.textContent)).toEqual([
      'FX 2026-0103 "An ordinance approving a fixture tax abatement"',
      'Tuesday, September 15, 2026 · Fixture City Council',
      'Motion: Adopt',
      'Voted yes',
      '7 yes, 0 no. Result: Adopted.',
      'Approved 7-0.',
      RECEIPT_NAME,
    ]);
    expect(STATES.local).toMatchObject({ effect: null, outsideCount: null, partyTallies: null });
  });

  it('vote after motion', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      draw(fixture);
      const vote = screen.getByText(fixture.vote);
      // What was voted on is read first: the measure, the date and body, the motion, and what a
      // procedural motion means. The vote follows all of it.
      const before = [fixture.measure, fixture.meta, fixture.motion];
      if (fixture.plainWords !== null) {
        before.push(fixture.plainWords);
      }
      for (const text of before) {
        expect(follows(screen.getByText(text), vote), `${state}: ${text}`).toBe(true);
      }
      // The counts, the parties, the effect and what stands outside the count come after the vote.
      const after = [
        fixture.tally,
        fixture.partyTallies?.text,
        fixture.effect,
        fixture.outsideCount,
      ];
      for (const text of after) {
        if (typeof text === 'string') {
          expect(follows(vote, screen.getByText(text)), `${state}: ${text}`).toBe(true);
        }
      }
    }
    // On a procedural motion the plain words stand between the motion and the vote.
    draw(STATES.procedural);
    const plain = screen.getByText(STATES.procedural.plainWords);
    expect(styleOf(plain)).toEqual(BODY);
    expect(follows(screen.getByText(STATES.procedural.motion), plain)).toBe(true);
    expect(follows(plain, screen.getByText(STATES.procedural.vote))).toBe(true);
  });

  it('a vote is words', () => {
    for (const theme of ['light', 'dark'] as const) {
      const drawn: string[] = [];
      for (const vote of ['Voted yes', 'Voted no', 'Voted present', 'Did not vote', 'Excused']) {
        const row = draw({ ...STATES.directed, vote }, { theme });
        const line = screen.getByText(vote);
        // One weight and one ink for every option, and nothing set inside the words.
        expect(styleOf(line), vote).toEqual(BODY_STRONG);
        expect(line.style.color, vote).toBe(written(color[theme].text));
        expect(line.children, vote).toHaveLength(0);
        expect(line.style.backgroundColor, vote).toBe('');
        drawn.push(line.style.cssText);
        // No color says yes or no anywhere in the row.
        const marks = [color[theme].success, color[theme].danger].map(written);
        for (const part of [row, ...row.querySelectorAll<HTMLElement>('*')]) {
          expect(marks, vote).not.toContain(part.style.color);
          expect(marks, vote).not.toContain(part.style.backgroundColor);
          expect(marks, vote).not.toContain(part.style.borderColor);
        }
        // No mark and no picture: the only drawing is the receipt row's chevron.
        expect(row.querySelectorAll('svg'), vote).toHaveLength(1);
        expect(row.querySelectorAll('img'), vote).toHaveLength(0);
        expect(
          screen.getByTestId(`${STATES.directed.testID}-receipt`).querySelector('svg'),
          vote,
        ).not.toBeNull();
      }
      // Every option is drawn the same way.
      expect(new Set(drawn).size, theme).toBe(1);
    }
    // A roll call with no result keeps its vote and says nothing in place of the result.
    const open = draw(STATES.noResult);
    expect(screen.getByText(STATES.noResult.vote)).toBeDefined();
    expect(open.textContent).not.toMatch(/Result:|not known/);
  });

  it('no row says how it was checked or asks for a report', () => {
    for (const state of STATE_NAMES) {
      const text = draw(ALL[state]).textContent;
      expect(text, state).not.toMatch(/under review|counted under our rules|does not say|report/i);
      expect(text, state).not.toMatch(/example\.org/);
    }
  });

  it('the receipt row opens the detail', () => {
    const onPress = vi.fn<() => void>();
    draw({ ...STATES.directed, receipt: { ...STATES.directed.receipt, onPress } });
    fireEvent.click(screen.getByTestId(`${STATES.directed.testID}-receipt`));
    expect(onPress).toHaveBeenCalledTimes(1);
    // No line is a target: a press on the vote opens nothing.
    fireEvent.click(screen.getByText(STATES.directed.vote));
    fireEvent.click(screen.getByText(STATES.directed.measure));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('a row a deep link names takes the focus once', () => {
    const row = draw(STATES.focused);
    expect(document.activeElement).toBe(row);
    // It can hold the focus without joining the Tab order, and draws no ring of its own.
    expect(row.getAttribute('tabindex')).toBe('-1');
    expect(row.style.outlineWidth).toBe('0px');
    // A row that is not named takes none.
    const other = draw(STATES.directed);
    expect(document.activeElement).not.toBe(other);
    expect(other.getAttribute('tabindex')).toBeNull();
  });
});
