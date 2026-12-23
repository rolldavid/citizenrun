import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';
import { RecordTopic } from './record-topic';
import type { RecordTopicProps } from './record-topic';
import { GROUND, PREVIEW, STATES } from './record-topic.fixtures';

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

const STATE_NAMES = [
  'counts',
  'listedOnly',
  'quoteOnly',
  'moneyLineOnly',
  'full',
  'ownerAdd',
  'twoFamilies',
  'long',
] as const;

const ALL: Readonly<Record<StateName, RecordTopicProps>> = STATES;

/** Each theme once, and each text size once. */
const DRAWN = [
  ['light', 1],
  ['dark', 1.3],
] as const;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], a, button';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];
const OFFLINE = 'Needs a connection';
const BODY_LINE = typography.body.style.lineHeight ?? 0;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one topic in place of whatever was drawn before, and gives back its root. */
function draw(
  props: RecordTopicProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  const element = <RecordTopic {...props} />;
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
  // The space that keeps two boxes' words apart in the page's text draws nothing.
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')].filter(
    (node) => node.textContent.trim() !== '',
  );
}

/** How high a control can be pressed: its drawing and the reach above and below it. */
function targetHeight(control: HTMLElement, drawn?: number): number {
  const frame = control.matches('[style*="min-height"]')
    ? control
    : control.querySelector<HTMLElement>('[style*="min-height"]');
  const reach = control.firstElementChild;
  const slop =
    reach instanceof HTMLElement && reach.style.position === 'absolute'
      ? -parseFloat(reach.style.top) - parseFloat(reach.style.bottom)
      : 0;
  return (drawn ?? parseFloat(frame?.style.minHeight ?? '0')) + slop;
}

/** The words a topic's parts draw, in the fixed order of the parts. */
function expectedWords(fixture: RecordTopicProps): string[] {
  const control = (value: { label: string } | null): string[] =>
    value === null ? [] : [value.label];
  const { ownWords, reply, moneyLine } = fixture;
  return [
    fixture.name,
    ...fixture.families.flatMap((family) => [
      ...(family.body === null ? [] : [family.body]),
      ...(family.figure === null ? [] : [family.figure.text]),
      ...family.lines,
      ...control(family.report),
    ]),
    ...fixture.largerBills,
    ...control(fixture.votes),
    ...(ownWords === null
      ? []
      : [
          ...(ownWords.underReview === null ? [] : [ownWords.underReview]),
          ...(ownWords.line === null ? [] : [ownWords.line]),
          ...(ownWords.source === null ? [] : [ownWords.source.label]),
          ...(ownWords.checked === null ? [] : [ownWords.checked]),
          ...control(ownWords.history),
          ...control(ownWords.report),
        ]),
    ...(reply === null
      ? control(fixture.addReply)
      : [reply.label, reply.text, reply.updated, ...control(reply.edit)]),
    ...(moneyLine === null
      ? []
      : [
          moneyLine.line,
          moneyLine.footer,
          ...control(moneyLine.list),
          ...control(moneyLine.report),
        ]),
  ];
}

/** The parts of the topic that holds every part. */
function fullParts(): {
  ownWords: NonNullable<RecordTopicProps['ownWords']>;
  reply: NonNullable<RecordTopicProps['reply']>;
  moneyLine: NonNullable<RecordTopicProps['moneyLine']>;
} {
  const { ownWords, reply, moneyLine } = STATES.full;
  if (ownWords === null || reply === null || moneyLine === null) {
    throw new Error('the full topic holds every part');
  }
  return { ownWords, reply, moneyLine };
}

/** The rules a topic draws: the hairlines hidden from a screen reader. */
function rules(root: HTMLElement, theme: 'light' | 'dark'): HTMLElement[] {
  const ink = written(color[theme].ruleSoft);
  return [...root.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].filter(
    (node) => node.style.backgroundColor === ink && node.children.length === 0,
  );
}

describe('RecordTopic', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const [theme, scale] of DRAWN) {
      for (const state of STATE_NAMES) {
        const fixture = ALL[state];
        const root = draw(fixture, { theme, textScale: scale });
        const name = `${state} ${theme} ${String(scale)}`;
        // Every word a part was given, and no other. The order is the fixed order of the parts.
        expect(
          words(root)
            .map((node) => node.textContent)
            .sort(),
          name,
        ).toEqual(expectedWords(fixture).sort());
        // The name is the heading role, in the text color.
        const heading = within(root).getByRole('heading', { level: 3 });
        expect(heading.textContent, name).toBe(fixture.name);
        expect(heading.style.fontFamily, name).toBe(typography.label.style.fontFamily);
        expect(heading.style.color, name).toBe(written(color[theme].text));
        // A rule stands before the money line, and nowhere else.
        expect(rules(root, theme), name).toHaveLength(fixture.moneyLine === null ? 0 : 1);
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
      const fixture = ALL[state];
      expect(fixture.testID, state).toBe(`gallery.record-topic-${kebab(state)}`);
      expect(fixture.name, state).toMatch(state === 'long' ? /longest name/ : /^Fixture topic A$/);
    }
    expect(STATES.counts.families).toHaveLength(1);
    expect(STATES.counts.moneyLine).toBeNull();
    expect(STATES.listedOnly.families).toHaveLength(0);
    expect(STATES.listedOnly.votes).not.toBeNull();
    expect(STATES.quoteOnly.ownWords).not.toBeNull();
    expect(STATES.moneyLineOnly.moneyLine).not.toBeNull();
    expect(STATES.ownerAdd.reply).toBeNull();
    expect(STATES.ownerAdd.addReply).not.toBeNull();
    for (const part of ['largerBills', 'votes', 'ownWords', 'reply', 'moneyLine'] as const) {
      expect(STATES.full[part], part).not.toBeNull();
    }
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      // A region named by the topic, with the name as its one heading.
      expect(root.getAttribute('role'), state).toBe('region');
      expect(root.getAttribute('aria-label'), state).toBe(fixture.name);
      expect(within(root).getAllByRole('heading'), state).toHaveLength(1);
      if (fixture.votes !== null) {
        const votes = within(root).getByRole('link', { name: fixture.votes.label });
        expect(votes.getAttribute('href'), state).toBe(fixture.votes.href);
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(fixture.testID);
      expect(screen.queryByTestId(`${fixture.testID}-votes`) !== null, state).toBe(
        fixture.votes !== null,
      );
      expect(screen.queryByTestId(`${fixture.testID}-reply-edit`) !== null, state).toBe(
        fixture.reply === null && fixture.addReply !== null,
      );
      // Everything a person can press carries an id built on the topic's.
      for (const element of root.querySelectorAll(PRESSABLE)) {
        const id = element.getAttribute('data-testid') ?? '';
        expect(id, state).toMatch(TEST_ID);
        expect(id.startsWith(`${fixture.testID}-`), state).toBe(true);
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
    for (const scale of [1, 1.3]) {
      for (const state of STATE_NAMES) {
        const fixture = ALL[state];
        draw(fixture, { textScale: scale });
        const name = `${state} ${String(scale)}`;
        const votes = screen.queryByTestId(`${fixture.testID}-votes`);
        if (votes !== null) {
          expect(targetHeight(votes), `${name} votes`).toBeGreaterThanOrEqual(size.target);
        }
        const add = screen.queryByTestId(`${fixture.testID}-reply-edit`);
        if (add !== null) {
          expect(targetHeight(add), `${name} add`).toBeGreaterThanOrEqual(size.target);
        }
        if (fixture.moneyLine !== null) {
          const line = screen.getByTestId(fixture.moneyLine.testID);
          expect(targetHeight(line, BODY_LINE), `${name} line`).toBeGreaterThanOrEqual(size.target);
        }
      }
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state], { textScale: 1.3 });
      for (const node of words(root)) {
        if (node.closest(PRESSABLE) !== null) continue;
        // Every sentence wraps and grows: nothing cuts it and nothing holds its height.
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
      const heading = within(root).getByRole('heading', { level: 3 });
      expect(parseFloat(heading.style.fontSize), state).toBeCloseTo(
        (typography.label.style.fontSize ?? 0) * 1.3,
      );
    }
  });

  it('parts in the fixed order', () => {
    const fixture = STATES.full;
    const parts = fullParts();
    for (const theme of ['light', 'dark'] as const) {
      const root = draw(fixture, { theme });
      // Name, family lines, larger bills, votes, own words, reply, then the money line last.
      expect(
        words(root).map((node) => node.textContent),
        theme,
      ).toEqual(expectedWords(fixture));
      const order = [
        within(root).getByRole('heading', { level: 3 }),
        screen.getByTestId(fixture.families[0]?.testID ?? ''),
        screen.getByText(fixture.largerBills[0] ?? ''),
        screen.getByTestId(`${fixture.testID}-votes`),
        screen.getByTestId(parts.ownWords.testID),
        screen.getByTestId(parts.reply.testID),
        ...rules(root, theme),
        screen.getByTestId(parts.moneyLine.testID),
      ];
      expect(order, theme).toHaveLength(8);
      for (const [index, part] of order.entries()) {
        const next = order[index + 1];
        if (next !== undefined) {
          expect(
            part.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING,
            `${theme} ${String(index)}`,
          ).toBeTruthy();
        }
      }
      // The reply is in the face of a family's sentences, never heavier, and never smaller: the
      // sentences are the caption under their counts, and the reply is text to be read.
      const reply = screen.getByText(parts.reply.text);
      const sentence = screen.getByText(fixture.families[0]?.lines[0] ?? '');
      expect(parseFloat(reply.style.fontSize), theme).toBeGreaterThanOrEqual(
        parseFloat(sentence.style.fontSize),
      );
      expect(reply.style.fontFamily, theme).toBe(sentence.style.fontFamily);
      expect(reply.style.color, theme).toBe(written(color[theme].text));
    }
    // The same order whatever the props' own order, and whoever the topic is about.
    const turned: RecordTopicProps = {
      testID: fixture.testID,
      moneyLine: fixture.moneyLine,
      addReply: null,
      reply: fixture.reply,
      ownWords: fixture.ownWords,
      votes: fixture.votes,
      largerBills: fixture.largerBills,
      families: fixture.families,
      name: fixture.name,
    };
    expect(words(draw(turned)).map((node) => node.textContent)).toEqual(expectedWords(fixture));
  });

  it('an absent line leaves nothing', () => {
    // A topic with no money line is drawn as one that was never given the part at all.
    const counts = draw(STATES.counts).outerHTML;
    expect(draw({ ...STATES.counts, moneyLine: null }).outerHTML).toBe(counts);
    // Taking the line out of a full topic takes its rule and its room with it.
    const full = draw(STATES.full);
    const parts = full.firstElementChild?.lastElementChild;
    const held = parts?.children.length ?? 0;
    expect(rules(full, 'light')).toHaveLength(1);
    const without = draw({ ...STATES.full, moneyLine: null });
    expect(rules(without, 'light')).toHaveLength(0);
    expect(without.firstElementChild?.lastElementChild?.children).toHaveLength(held - 1);
    expect(without.textContent).not.toContain(fullParts().moneyLine.footer);
    // The last part left is the reply, with nothing after it.
    expect(
      without.firstElementChild?.lastElementChild?.lastElementChild?.contains(
        screen.getByTestId(fullParts().reply.testID),
      ),
    ).toBe(true);
    // Each other absent part leaves no element either.
    const bare = draw({
      ...STATES.full,
      families: [],
      largerBills: [],
      votes: null,
      ownWords: null,
      reply: null,
      moneyLine: null,
    });
    expect(words(bare)).toHaveLength(1);
    expect(bare.textContent.trim()).toBe(STATES.full.name);
  });

  it('the counts of one family stand by the name, and those of two by each family', () => {
    const one = draw(STATES.counts);
    const name = within(one).getByRole('heading', { level: 3 });
    expect(name.parentElement?.parentElement?.textContent).toMatch(/^Fixture topic A\s*7 of 9$/);
    expect(within(one).getAllByText('7 of 9')).toHaveLength(1);
    expect(one.querySelector('[data-testid$="-figure"]')).toBeNull();
    const two = draw(STATES.twoFamilies);
    const figures = [...two.querySelectorAll('[data-testid$="-figure"]')];
    expect(figures.map((node) => node.textContent.trim())).toEqual([
      '7 of 9',
      'Fixture House 0 of 3',
    ]);
    // None is made of the two.
    expect(two.textContent).not.toContain('7 of 12');
    // Nothing counted: a name, and neither a figure nor a bar.
    const listed = draw(STATES.listedOnly);
    expect(listed.querySelector('[style*="height: 4px"]')).toBeNull();
  });

  it('owner add', () => {
    const onPress = vi.fn();
    const fixture: RecordTopicProps = {
      ...STATES.ownerAdd,
      addReply: { label: 'Add a reply', onPress },
    };
    const root = draw(fixture);
    // With no reply, the owner's control stands where a reply would.
    const add = within(root).getByRole('button', { name: 'Add a reply' });
    expect(add).toBe(screen.getByTestId(`${fixture.testID}-reply-edit`));
    fireEvent.click(add);
    expect(onPress).toHaveBeenCalledTimes(1);
    // Beside a reply there is no second control: the reply's own is the one.
    const replied = draw({ ...STATES.full, addReply: { label: 'Add a reply', onPress } });
    expect(within(replied).queryByRole('button', { name: 'Add a reply' })).toBeNull();
    // Every other reader gets no control at all.
    expect(screen.queryByTestId(`${STATES.counts.testID}-reply-edit`)).toBeNull();
    draw(STATES.counts);
    expect(screen.queryByTestId(`${STATES.counts.testID}-reply-edit`)).toBeNull();
    // Offline the control is shown and cannot be used.
    draw({ ...STATES.ownerAdd, addReply: { label: OFFLINE, disabled: true } });
    const off = screen.getByTestId(`${STATES.ownerAdd.testID}-reply-edit`);
    expect(off.getAttribute('aria-disabled')).toBe('true');
    expect(off.textContent).toBe(OFFLINE);
  });
});
