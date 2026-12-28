import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';
import { ProfileDetails } from './profile-details';
import { RecordSection } from './record-section';
import type { RecordSectionProps } from './record-section';
import { Text } from './text';
import { GROUND, PREVIEW, STATES } from './record-section.fixtures';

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
  'directed',
  'listed',
  'fixedState',
  'twoBodies',
  'priorOffice',
  'documentsOnly',
] as const;

const ALL: Readonly<Record<StateName, RecordSectionProps>> = STATES;

const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

/** Each theme once, and each text size once. */
const DRAWN = [
  ['light', 1],
  ['dark', 1.3],
] as const;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], [role="combobox"], a, button';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];
const OWNER_REPLY = {
  label: 'Reply on another topic',
  options: [
    { value: 'topic-c', label: 'Fixture topic C' },
    { value: 'topic-d', label: 'Fixture topic D' },
  ],
};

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

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one section in place of whatever was drawn before, and gives back its root. */
function draw(
  props: RecordSectionProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  const element = <RecordSection {...props} />;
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

/** How high a control can be pressed: its drawing and the reach above and below it. */
function targetHeight(control: HTMLElement): number {
  const frame = control.matches('[style*="min-height"]')
    ? control
    : control.querySelector<HTMLElement>('[style*="min-height"]');
  const reach = control.firstElementChild;
  const slop =
    reach instanceof HTMLElement && reach.style.position === 'absolute'
      ? -parseFloat(reach.style.top) - parseFloat(reach.style.bottom)
      : 0;
  return parseFloat(frame?.style.minHeight ?? '0') + slop;
}

/** The lines the frame itself draws for a body, in the order it draws them. */
function bodyWords(body: RecordSectionProps['bodies'][number]): string[] {
  return [
    ...(body.name === null ? [] : [body.name]),
    ...body.lines,
    ...(body.summary === null
      ? []
      : [
          body.summary.lead,
          ...body.summary.topics,
          ...(body.summary.more === null ? [] : [body.summary.more]),
        ]),
    ...(body.composition ?? []),
  ];
}

describe('RecordSection', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const [theme, scale] of DRAWN) {
      for (const state of STATE_NAMES) {
        const fixture = ALL[state];
        const root = draw(fixture, { theme, textScale: scale });
        const name = `${state} ${theme} ${String(scale)}`;
        const texts = words(root).map((node) => node.textContent);
        // The heading and the method link, the coverage line, then each body's lines in order.
        const head = [
          fixture.title,
          fixture.method.label,
          ...(fixture.coverage === null ? [] : [fixture.coverage.text]),
          ...(fixture.coverage?.link ? [fixture.coverage.link.label] : []),
          ...fixture.bodies.flatMap(bodyWords),
        ];
        expect(texts.slice(0, head.length), name).toEqual(head);
        // Then the topics in the order given.
        const names = fixture.topics.map((topic) => topic.name);
        expect(
          texts.filter((text) => names.includes(text)),
          name,
        ).toEqual(names);
        // And last the fixed footers with their two links.
        const foot = [...fixture.footers.lines, ...fixture.footers.links.map((l) => l.label)];
        expect(texts.slice(-foot.length), name).toEqual(foot);
        // An as-of line is the secondary caption.
        for (const body of fixture.bodies) {
          for (const text of body.lines) {
            const line = screen.getByText(text);
            expect(parseFloat(line.style.fontSize), name).toBeCloseTo(13 * scale);
            expect(line.style.color, name).toBe(written(color[theme].textSecondary));
          }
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
      const fixture = ALL[state];
      const id = `gallery.record-section-${kebab(state)}`;
      expect(fixture.testID, state).toBe(id);
      expect(fixture.partTestIDs, state).toEqual({
        method: `${id}-method`,
        asOf: `${id}-as-of`,
        footers: `${id}-footers`,
        otherTopic: `${id}-other-topic`,
        composition: `${id}-composition`,
      });
      expect(fixture.headingLevel, state).toBe(2);
      expect(fixture.ownerReply, state).toBeNull();
      expect(fixture.footers.links, state).toHaveLength(2);
    }
    expect(STATES.directed.bodies[0].summary).not.toBeNull();
    expect(STATES.directed.bodies[0].composition).toHaveLength(1);
    // A listed body has no summary, no composition and no family line.
    expect(STATES.listed.bodies[0].summary).toBeNull();
    expect(STATES.listed.bodies[0].composition).toBeNull();
    expect(STATES.listed.topics.every((topic) => topic.families.length === 0)).toBe(true);
    expect(STATES.fixedState.coverage).not.toBeNull();
    expect(STATES.fixedState.bodies).toHaveLength(0);
    expect(STATES.twoBodies.bodies.map((body) => body.name)).toEqual([
      'Fixture Senate',
      'Fixture House',
    ]);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      // A region named by its heading; the heading is level 2 and each topic's is level 3.
      expect(root.getAttribute('role'), state).toBe('region');
      expect(root.getAttribute('aria-label'), state).toBe(fixture.title);
      const headings = within(root).getAllByRole('heading');
      expect(
        headings.map((node) => [node.getAttribute('aria-level'), node.textContent]),
        state,
      ).toEqual([['2', fixture.title], ...fixture.topics.map((topic) => ['3', topic.name])]);
      // The way to how the section is counted, beside the heading.
      const method = screen.getByTestId(fixture.partTestIDs.method);
      expect(method.getAttribute('role'), state).toBe('link');
      expect(method.getAttribute('href'), state).toBe(fixture.method.href);
      expect(method.textContent, state).toBe(fixture.method.label);
      // Nothing folds: every part is open.
      expect(root.querySelectorAll('[aria-expanded="true"]'), state).toHaveLength(0);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      const ids = fixture.partTestIDs;
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(fixture.testID);
      for (const id of Object.values(ids)) {
        expect(id, state).toMatch(TEST_ID);
      }
      // The first line of the first body is the as-of line.
      const first = fixture.bodies[0]?.lines[0];
      expect(screen.queryByTestId(ids.asOf)?.textContent ?? null, state).toBe(first ?? null);
      // The footers are named by the section, whatever id they were given.
      expect(within(root).getByTestId(ids.footers), state).toBeDefined();
      expect(
        screen.queryAllByTestId(ids.composition).map((node) => node.textContent),
        state,
      ).toEqual(
        fixture.bodies.flatMap((body) =>
          body.composition === null ? [] : [body.composition.join('')],
        ),
      );
      expect(screen.queryByTestId(ids.otherTopic), state).toBeNull();
      for (const topic of fixture.topics) {
        expect(within(root).getByTestId(topic.testID), state).toBeDefined();
      }
      for (const element of root.querySelectorAll(PRESSABLE)) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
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
        // Nothing in the section is sticky.
        expect(part.style.position, state).not.toBe('sticky');
        expect(part.style.position, state).not.toBe('fixed');
      }
    }
  });

  it('44-point targets', () => {
    for (const scale of [1, 1.3]) {
      for (const state of STATE_NAMES) {
        const fixture = { ...ALL[state], ownerReply: { ...OWNER_REPLY, onSelect: vi.fn() } };
        draw(fixture, { textScale: scale });
        const name = `${state} ${String(scale)}`;
        const ids = fixture.partTestIDs;
        expect(targetHeight(screen.getByTestId(ids.method)), name).toBeGreaterThanOrEqual(
          size.target,
        );
        expect(targetHeight(screen.getByTestId(ids.otherTopic)), name).toBeGreaterThanOrEqual(
          size.target,
        );
        for (const index of [0, 1]) {
          const link = screen.getByTestId(`${ids.footers}-link-${String(index)}`);
          const box = link.querySelector<HTMLElement>('[style*="min-height"]');
          expect(parseFloat(box?.style.minHeight ?? '0'), name).toBeGreaterThanOrEqual(size.target);
        }
      }
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    setViewport(360, 740);
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state], { textScale: 1.3 });
      for (const node of words(root)) {
        if (node.closest(PRESSABLE) !== null) continue;
        // Every sentence wraps and grows: nothing cuts it and nothing holds its height.
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
      // One column, no wider than a column of long-form text.
      expect(root.style.maxWidth, state).toBe(`${String(size.longForm)}px`);
    }
  });

  it('an earlier office under its own name', () => {
    const root = draw(STATES.priorOffice);
    const lines = words(root);
    const names = lines.filter(
      (node) =>
        node.style.fontFamily === typography.bodyStrong.style.fontFamily &&
        node.style.fontSize === '16px',
    );
    expect(names.map((node) => node.textContent)).toEqual(['Fixture Senate', 'Fixture House']);
    const compositions = screen.getAllByTestId(STATES.priorOffice.partTestIDs.composition);
    expect(compositions).toHaveLength(2);
    for (const [index, name] of names.entries()) {
      const start = lines.indexOf(name);
      const next = names[index + 1];
      const block = lines.slice(start, next ? lines.indexOf(next) : undefined);
      expect(block[1]?.textContent).toBe(
        `Votes as of Sunday, November 1, 2026 (${name.textContent}).`,
      );
      const composition = compositions[index];
      expect(composition?.textContent).toContain(
        index === 0
          ? '40 measures counted in the Fixture Senate since 2023'
          : '31 measures counted in the Fixture House since 2019',
      );
      expect(block.some((node) => composition?.contains(node))).toBe(true);
    }
    const topic = screen.getByTestId(STATES.priorOffice.topics[0].testID);
    const families = within(topic).getAllByTestId(/-family-\d+$/u);
    expect(families.map((family) => words(family)[0]?.textContent)).toEqual([
      'Fixture Senate',
      'Fixture House',
    ]);
    expect(families[1]?.textContent).toContain(
      'As a Fixture House member (2019 to 2022): voted for 4 of 5 contested measures that would expand fixture program A.',
    );
  });

  it('fixed state with a link', () => {
    const fixture = STATES.documentsOnly;
    const root = draw(fixture);
    expect(words(root).map((node) => node.textContent)).toEqual([
      fixture.title,
      fixture.method.label,
      'This body publishes votes only as documents.',
      "The body's minutes and votes page",
      'How votes are selected and counted',
      'Which bodies are covered',
    ]);
    expect(screen.getByTestId(`${fixture.coverage.testID}-link`).getAttribute('href')).toBe(
      fixture.coverage.link.url,
    );
    expect(screen.queryByTestId(fixture.partTestIDs.asOf)).toBeNull();
    expect(screen.queryByTestId(fixture.partTestIDs.composition)).toBeNull();
    expect(within(root).queryByRole('heading', { level: 3 })).toBeNull();
    expect(
      within(screen.getByTestId(fixture.partTestIDs.footers)).getAllByRole('link'),
    ).toHaveLength(2);
  });

  it('a single current body omits its name and multiple bodies show theirs', () => {
    // One body: its name is in its lines, and no line of the frame names it apart.
    const one = draw(STATES.directed);
    expect(within(one).queryByText('Fixture Senate')).toBeNull();
    expect(words(one)[2]?.textContent).toBe(STATES.directed.bodies[0].lines[0]);
    // Two bodies: each name stands over its own lines, in the strong body role.
    const two = draw(STATES.twoBodies);
    const names = STATES.twoBodies.bodies.map((body) => within(two).getAllByText(body.name)[0]);
    for (const [index, node] of names.entries()) {
      expect(node?.style.fontFamily, String(index)).toBe(typography.bodyStrong.style.fontFamily);
      expect(node?.getAttribute('role'), String(index)).toBeNull();
    }
    const [senate, house] = names;
    const houseLine = screen.getByText(STATES.twoBodies.bodies[1].lines[0]);
    expect(
      senate !== undefined &&
        house !== undefined &&
        senate.compareDocumentPosition(house) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      house !== undefined &&
        house.compareDocumentPosition(houseLine) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('a profile that folds the detail away keeps the lead count at the weight of a sentence', () => {
    const { lead } = STATES.directed.bodies[0].summary;
    cleanup();
    const labels = { open: 'See votes by issue', close: 'Hide votes by issue' };
    renderWithProviders(
      <ProfileDetails.Provider value={{ record: labels, funding: labels }}>
        <RecordSection {...STATES.directed} />
      </ProfileDetails.Provider>,
    );
    // The detail is folded behind its control, and the lead stands alone in the card.
    expect(screen.getByTestId('person.record-details')).toBeTruthy();
    const drawn = screen.getByText(lead);
    // A count is never set heavier than the sentences around it.
    expect(drawn.style.fontFamily).toBe(typography.body.style.fontFamily);
    expect(drawn.style.fontFamily).not.toBe(typography.bodyStrong.style.fontFamily);
  });

  it('the order is the order given', () => {
    // Turned round, the topics are drawn turned round: the frame sorts nothing.
    const turned = { ...STATES.directed, topics: [...STATES.directed.topics].reverse() };
    const root = draw(turned);
    expect(
      within(root)
        .getAllByRole('heading', { level: 3 })
        .map((node) => node.textContent),
    ).toEqual(['Fixture topic B', 'Fixture topic A']);
    // "Mostly for" and "mostly against" are the same type and ink.
    const lines = STATES.directed.topics.map((topic) =>
      screen.getByText(topic.families[0]?.lines.at(-1) ?? ''),
    );
    expect(lines[0]?.textContent).toContain('mostly for');
    expect(lines[1]?.textContent).toContain('mostly against');
    expect(lines[0]?.style.cssText).toBe(lines[1]?.style.cssText);
    // No score, no meter and no picture anywhere in the section.
    expect(root.querySelectorAll('img, [role="progressbar"], [role="meter"]')).toHaveLength(0);
  });

  it('the owner starts a reply on another topic', () => {
    setViewport(...EXPANDED);
    const onSelect = vi.fn();
    const fixture = { ...STATES.directed, ownerReply: { ...OWNER_REPLY, onSelect } };
    const root = draw(fixture);
    const id = fixture.partTestIDs.otherTopic;
    // The list stands after the topics and before the footers, named by its label.
    const control = screen.getByTestId(id);
    expect(screen.getByRole('combobox', { name: OWNER_REPLY.label })).toBe(control);
    const lastTopic = screen.getByTestId(fixture.topics[1].testID);
    const footers = screen.getByTestId(fixture.partTestIDs.footers);
    expect(
      lastTopic.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      control.compareDocumentPosition(footers) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // It never shows a chosen topic: choosing one opens the editor and the list reads as before.
    expect(control.textContent).toContain(OWNER_REPLY.label);
    fireEvent.click(control);
    fireEvent.click(screen.getByTestId(`${id}-topic-d`));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('topic-d');
    expect(within(root).queryByText('Fixture topic D')).toBeNull();
  });

  it('the parts a host draws stand in their places', () => {
    const slot = (words: string, testID: string) => (
      <Text role="body" testID={testID}>
        {words}
      </Text>
    );
    const [first, ...others] = STATES.directed.bodies;
    const fixture: RecordSectionProps = {
      ...STATES.directed,
      bodies: [{ ...first, depth: slot('Fixture attendance', 'gallery.slot-depth') }, ...others],
      lens: slot('Fixture lens', 'gallery.slot-lens'),
      executive: slot('Fixture executive', 'gallery.slot-executive'),
      documents: slot('Fixture documents', 'gallery.slot-documents'),
    };
    const root = draw(fixture);
    const follows = (before: Element, after: Element): boolean =>
      (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    const [lens, depth, executive, documents] = ['lens', 'depth', 'executive', 'documents'].map(
      (name) => within(root).getByTestId(`gallery.slot-${name}`),
    ) as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];
    const heading = within(root).getByRole('heading', { level: 2 });
    const asOf = screen.getByTestId(fixture.partTestIDs.asOf);
    const composition = screen.getByTestId(fixture.partTestIDs.composition);
    const topic = screen.getByTestId(fixture.topics[0]?.testID ?? '');
    // The lens under the heading; a body's own parts after its lines, in its group; then the
    // executive actions, the documents and the topics.
    expect(follows(heading, lens)).toBe(true);
    expect(follows(lens, asOf)).toBe(true);
    expect(follows(composition, depth)).toBe(true);
    expect(follows(depth, executive)).toBe(true);
    expect(follows(executive, documents)).toBe(true);
    expect(follows(documents, topic)).toBe(true);
    // The body's parts share the surface of the body's lines.
    const card = asOf.closest<HTMLElement>('[style*="border-radius"]');
    expect(card?.contains(depth)).toBe(true);
    expect(card?.contains(executive)).toBe(false);

    // Without them the section is as it was: no empty place is kept.
    const plain = draw(STATES.directed);
    expect(plain.querySelector('[data-testid^="gallery.slot-"]')).toBeNull();

    // What was sent for a body with nothing else to say still has its group.
    const alone = draw({
      ...STATES.fixedState,
      bodies: [
        {
          id: 'committees',
          name: null,
          lines: [],
          summary: null,
          composition: null,
          depth: slot('Fixture seats', 'gallery.slot-depth'),
        },
      ],
    });
    expect(within(alone).getByTestId('gallery.slot-depth')).toBeTruthy();
  });

  it('a profile that folds the detail away folds the parts a host draws with it', () => {
    cleanup();
    const labels = { open: 'See votes by issue', close: 'Hide votes by issue' };
    const [first, ...others] = STATES.directed.bodies;
    renderWithProviders(
      <ProfileDetails.Provider value={{ record: labels, funding: labels }}>
        <RecordSection
          {...STATES.directed}
          bodies={[
            {
              ...first,
              depth: (
                <Text role="body" testID="gallery.slot-depth">
                  Fixture attendance
                </Text>
              ),
            },
            ...others,
          ]}
          lens={
            <Text role="body" testID="gallery.slot-lens">
              Fixture lens
            </Text>
          }
        />
      </ProfileDetails.Provider>,
    );
    const control = screen.getByTestId('person.record-details');
    const card = screen
      .getByTestId(STATES.directed.partTestIDs.asOf)
      .closest<HTMLElement>('[style*="border-radius"]');
    // The lead's card stays brief: neither part stands in it.
    for (const id of ['gallery.slot-depth', 'gallery.slot-lens']) {
      const part = screen.queryByTestId(id);
      expect(part === null || card?.contains(part) === false, id).toBe(true);
    }
    expect(control).toBeTruthy();
  });
});
