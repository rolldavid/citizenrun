import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, size, space } from '@/ui/tokens';

import { FundingPeriod } from './funding-period';
import type { FundingPeriodProps } from './funding-period';
import { GROUND, PREVIEW, STATES } from './funding-period.fixtures';
import { STATES as OUTSIDE } from './outside-totals.fixtures';
import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';
import { Text } from './text';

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
type Group = FundingPeriodProps['groups'][number];

const STATE_NAMES = [
  'covered',
  'notCovered',
  'typeBreakdown',
  'noneHeld',
  'groupShort',
  'groupAll',
  'groupLoadingMore',
  'groupMoreFailed',
  'groupUnchecked',
  'groupTopicRows',
  'stateScope',
  'stateAsFiled',
  'stateAsFiledNoSummary',
  'bundled',
  'platformTotal',
  'spending',
  'extremes',
  'scopeGroup',
] as const;

const ALL: Readonly<Record<StateName, FundingPeriodProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], a, button';
const MOVED = 'scale(0.96)';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];
// The two sentences the component says itself, when a page of rows did not load.
const FAILED = "This didn't load.";
const RETRY = 'Try again';
const UNKNOWN = 'not known yet';

afterEach(() => {
  vi.useRealTimers();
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

/** Renders one period in place of whatever was drawn before, and gives back its root. */
function draw(
  props: FundingPeriodProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  const element = <FundingPeriod {...props} />;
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

/** Every string a period was given to draw. */
function given(props: FundingPeriodProps): Set<string> {
  const strings = new Set<string>();
  const add = (text: string | null | undefined): void => {
    if (typeof text === 'string') {
      strings.add(text);
    }
  };
  const { glance = null } = props;
  if (glance !== null) {
    for (const figure of [...(glance.raised === null ? [] : [glance.raised]), ...glance.beside]) {
      add(figure.label);
      add(figure.value ?? UNKNOWN);
    }
    glance.lines.forEach(add);
    add(glance.day);
    add(glance.detail?.labels.open);
  }
  for (const part of props.parts ?? []) {
    add(part.label);
    add(part.value ?? UNKNOWN);
  }
  for (const total of props.totals) {
    add(total.text);
    add(total.report?.label);
  }
  add(props.coverageLine);
  for (const group of [...props.groups, ...(props.scopeGroups ?? [])]) {
    add(group.heading.text);
    add(group.siteLink?.label);
    add(group.siteLink?.host);
    for (const row of group.rows) {
      add(row.name);
      add(row.figure?.text);
      add(row.line);
      add(row.sideLine);
      row.notes.forEach(add);
      add(row.receipt?.label);
    }
    add(group.noneLine?.text);
    add(group.noneLine?.report?.label);
    add(group.uncheckedLine);
    add(group.topicRows?.note);
    add(group.showAll?.label);
    add(group.more?.moreLabel);
    add(group.more?.fewerLabel);
  }
  return strings;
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

/** The node that says a change to a screen reader. */
function said(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[aria-live="polite"]')];
}

/** The one group of a state that has one. */
function onlyGroup(state: StateName): Group {
  const group = ALL[state].groups[0];
  if (group === undefined) {
    throw new Error(`${state} has no group`);
  }
  return group;
}

/** A period whose first group opens and closes as a screen would hold it. */
function Held({ onShowAll }: { onShowAll: () => void }): JSX.Element {
  const [open, setOpen] = useState(false);
  const short = onlyGroup('groupShort');
  const all = onlyGroup('groupAll');
  const group: Group = open
    ? {
        ...all,
        testID: short.testID,
        partTestIDs: short.partTestIDs,
        more:
          all.more === null
            ? null
            : {
                ...all.more,
                onFewer: () => {
                  setOpen(false);
                },
              },
      }
    : {
        ...short,
        showAll:
          short.showAll === null
            ? null
            : {
                label: short.showAll.label,
                onPress: () => {
                  onShowAll();
                  setOpen(true);
                },
              },
      };
  return <FundingPeriod {...STATES.groupShort} groups={[group]} />;
}

describe('FundingPeriod', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const root = draw(fixture, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // The totals and the groups stand the same room apart.
          expect(root.style.gap, name).toBe(`${String(space.x6)}px`);
          // Each total is a sentence in body, or a quiet one in the secondary caption.
          for (const total of fixture.totals) {
            if (total.underReview) {
              // A held total is the notice in the total's place.
              const notice = within(root).getAllByText(total.text)[0];
              expect(notice?.closest('[role="status"]'), name).not.toBeNull();
              continue;
            }
            const line = within(root).getByText(total.text);
            expect(parseFloat(line.style.fontSize), name).toBeCloseTo(
              (total.quiet ? 13 : 16) * scale,
            );
            expect(line.style.color, name).toBe(
              written(total.quiet ? color[theme].textSecondary : color[theme].text),
            );
          }
          // A group: its heading at level 3, then its rows as a list named by the heading.
          for (const group of fixture.groups) {
            const block = within(root).getByTestId(group.testID);
            const heading = within(block).getByRole('heading', { level: 3 });
            expect(heading.textContent, name).toBe(group.heading.text);
            const lists = within(block).queryAllByRole('list');
            expect(lists, name).toHaveLength(group.rows.length === 0 ? 0 : 1);
            if (group.rows.length > 0) {
              const items = within(block).getAllByRole('listitem');
              expect(items, name).toHaveLength(group.rows.length);
              // Each row is a card with room over it, and more over one that begins a part.
              const parts: readonly number[] = group.parts ?? [];
              items.forEach((item, index) => {
                const room = parts.includes(index) ? space.x4 : space.x2;
                expect(item.style.marginTop, `${name} ${String(index)}`).toBe(
                  index === 0 ? '' : `${String(room)}px`,
                );
              });
            }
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
      expect(ALL[state].testID, state).toBe(`gallery.funding-period-${kebab(state)}`);
    }
    expect(STATES.notCovered.groups).toHaveLength(0);
    expect(STATES.notCovered.totals).toHaveLength(0);
    expect(STATES.typeBreakdown.totals.map((total) => total.id)).toEqual([
      'typeBreakdown',
      'typeBreakdownRow',
      'typeBreakdownRow',
      'typeBreakdownRow',
      'registrantTotal',
      'individualsTotal',
    ]);
    expect(onlyGroup('groupShort').showAll?.label).toBe('Show all 147 rows');
    expect(onlyGroup('groupAll').more?.status).toBe('idle');
    expect(onlyGroup('groupLoadingMore').more?.status).toBe('loading');
    expect(onlyGroup('groupMoreFailed').more?.status).toBe('failed');
    // No id stands twice on a page that draws every state, but the one every held item shares.
    const ids = STATE_NAMES.flatMap((state) =>
      [draw(ALL[state]), ...draw(ALL[state]).querySelectorAll('[data-testid]')].map(
        (part) => part.getAttribute('data-testid') ?? '',
      ),
    ).filter((id) => id !== 'funding.under-review');
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(TEST_ID);
    }
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('how the campaign spent: each purpose begins with its subtotal, and people are one total', () => {
    const root = draw(STATES.spending);
    const block = within(root).getByTestId('gallery.funding-period-spending-group-spending');
    expect(within(block).getByRole('heading', { level: 3 }).textContent).toBe(
      'How the campaign spent, as filed',
    );
    const items = within(block).getAllByRole('listitem');
    // The rows in the order given: a subtotal, its payments, the next subtotal, and the people last.
    expect(
      items.map((item) => item.querySelector('[role="group"]')?.getAttribute('aria-label')),
    ).toEqual(onlyGroup('spending').rows.map((row) => row.line));
    // The purposes are compared with each other; a payment, part of one, has its amount and no bar.
    expect(onlyGroup('spending').rows.map((row) => row.figure?.share ?? null)).toEqual([
      1,
      null,
      null,
      960 / 15_620,
      null,
      null,
    ]);
    // A payment opens its filing; a subtotal and the people's total open nothing.
    expect(items.map((item) => item.querySelector('[role="button"]') !== null)).toEqual([
      false,
      true,
      true,
      false,
      true,
      false,
    ]);
    // Every named row is drawn the same: one size, one weight, one color, no mark for a purpose.
    const lines = items.slice(0, -1).map((item) => item.querySelector<HTMLElement>('[dir="auto"]'));
    expect(new Set(lines.map((line) => line?.style.fontFamily)).size).toBe(1);
    expect(new Set(lines.map((line) => line?.style.fontSize)).size).toBe(1);
    expect(new Set(lines.map((line) => line?.style.color)).size).toBe(1);
    expect(block.querySelector('img, [role="meter"], [role="progressbar"]')).toBeNull();
  });

  it("the scope's groups follow the period's own, and stand when the period is not covered", () => {
    const [lobbying] = STATES.scopeGroup.scopeGroups;
    if (lobbying === undefined) {
      throw new Error('the state has no group of the scope');
    }
    // Not covered: the one line, no group of the period, and the scope's group after the line.
    const bare = draw(STATES.scopeGroup);
    const line = within(bare).getByText('Funding for this office is not covered yet.');
    const block = within(bare).getByTestId(lobbying.testID);
    expect(line.compareDocumentPosition(block)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(block).getByRole('heading', { level: 3 }).textContent).toBe(
      'Reported by lobbyists to Washington State',
    );
    expect(within(block).getAllByRole('listitem')).toHaveLength(2);
    expect(within(bare).getAllByRole('heading', { level: 3 })).toHaveLength(1);
    // Covered: after the last group of the period.
    const covered = draw({ ...STATES.spending, scopeGroups: [lobbying] });
    const own = within(covered).getByTestId('gallery.funding-period-spending-group-spending');
    expect(own.compareDocumentPosition(within(covered).getByTestId(lobbying.testID))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    // A period that is not covered draws none of its own groups even when it is given some.
    const held = draw({ ...STATES.scopeGroup, groups: STATES.spending.groups });
    expect(within(held).queryByTestId('gallery.funding-period-spending-group-spending')).toBeNull();
  });

  it('where the money comes from stands under the totals, as it is given', () => {
    const sources = (
      <View testID="funding.sources">
        <Text role="body">Where the money comes from</Text>
      </View>
    );
    const root = draw({ ...STATES.covered, sources });
    const block = within(root).getByTestId('funding.sources');
    const raised = within(root).getByTestId('gallery.funding-period-covered-raised');
    const first = within(root).getByTestId(onlyGroup('covered').testID);
    expect(raised.compareDocumentPosition(block)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(block.compareDocumentPosition(first)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // Nothing without it, and nothing in a period that is not covered.
    expect(within(draw(STATES.covered)).queryByTestId('funding.sources')).toBeNull();
    expect(
      within(draw({ ...STATES.notCovered, sources })).queryByTestId('funding.sources'),
    ).toBeNull();
    expect(
      within(draw({ ...STATES.covered, sources: null })).queryByTestId('funding.sources'),
    ).toBeNull();
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      const inside = within(root);
      for (const group of fixture.groups) {
        if (group.rows.length > 0) {
          // The rows are a list named by the group's heading.
          const list = inside.getByRole('list', { name: group.heading.text });
          expect(within(list).getAllByRole('group'), state).toHaveLength(
            group.rows.filter((row) => !row.underReview).length,
          );
        }
        // "Show all", "Show more" and "Show fewer" are buttons named by their words.
        if (group.showAll !== null && group.more === null) {
          expect(inside.getByRole('button', { name: group.showAll.label }), state).toBeDefined();
        }
        if (group.more !== null) {
          expect(inside.getByRole('button', { name: group.more.fewerLabel }), state).toBeDefined();
          expect(inside.queryByRole('button', { name: group.more.moreLabel }) !== null, state).toBe(
            group.more.status === 'idle',
          );
        }
        if (group.noneLine?.report != null) {
          expect(
            within(inside.getByTestId(group.partTestIDs.noneLine)).getByRole('button', {
              name: group.noneLine.report.label,
            }),
            state,
          ).toBeDefined();
        }
      }
      for (const total of fixture.totals) {
        if (total.report !== null && total.reportTestID !== null) {
          const control = inside.getByTestId(total.reportTestID);
          expect(control.getAttribute('role'), state).toBe('button');
          expect(control.getAttribute('aria-label'), state).toBe(total.report.label);
        }
      }
      // Each receipt row is a button named in words.
      const receipts = [...fixture.groups, ...(fixture.scopeGroups ?? [])].flatMap((group) =>
        group.rows.filter((row) => row.receipt !== null),
      );
      const longLabel = 'Filings · reports through Wednesday, September 30, 2026, for this row';
      const shortLabel = 'Filings, for this row';
      // A row of a filed fact with no through-date carries the short name.
      const short = receipts.filter((row) => row.receipt?.accessibilityLabel === shortLabel);
      expect(inside.queryAllByRole('button', { name: longLabel }), state).toHaveLength(
        receipts.length - short.length,
      );
      expect(inside.queryAllByRole('button', { name: shortLabel }), state).toHaveLength(
        short.length,
      );
      expect(short.length > 0, state).toBe(
        state === 'bundled' || state === 'spending' || state === 'scopeGroup',
      );
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      const inside = within(root);
      expect(root.getAttribute('data-testid'), state).toBe(fixture.testID);
      // The ids come from the props: a total's, a group's, a row's and each control's.
      for (const total of fixture.totals) {
        if (total.testID !== null) {
          expect(inside.getByTestId(total.testID).textContent, state).toContain(total.text);
        }
      }
      for (const group of fixture.groups) {
        const block = within(inside.getByTestId(group.testID));
        for (const row of group.rows) {
          expect(block.getByTestId(row.testID), state).toBeDefined();
        }
        const parts = group.partTestIDs;
        expect(block.queryByTestId(parts.showAll) !== null, state).toBe(
          group.showAll !== null && group.more === null,
        );
        expect(block.queryByTestId(parts.showMore) !== null, state).toBe(
          group.more?.status === 'idle',
        );
        expect(block.queryByTestId(parts.showFewer) !== null, state).toBe(group.more !== null);
        expect(block.queryByTestId(parts.noneLine) !== null, state).toBe(group.noneLine !== null);
        expect(block.queryByTestId(parts.noneReport) !== null, state).toBe(
          group.noneLine != null && !group.noneLine.underReview && group.noneLine.report !== null,
        );
        expect(block.queryByTestId(parts.unchecked) !== null, state).toBe(
          group.uncheckedLine !== null,
        );
      }
      // Everything a person can press carries an id.
      for (const element of root.querySelectorAll(PRESSABLE)) {
        expect(element.getAttribute('data-testid') ?? '', state).toMatch(TEST_ID);
      }
    }
  });

  it('respects reduced motion', () => {
    vi.useFakeTimers();
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state], { reducedMotion: true }, { pressed: true });
      for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
        expect(part.style.transition, state).toBe('');
        expect(part.style.animationName, state).toBe('');
      }
    }
    // The bars of a loading page hold still.
    const waiting = draw(STATES.groupLoadingMore, { reducedMotion: true });
    const bars = within(waiting).getAllByRole('progressbar');
    for (const moment of [0, motion.duration.pulse / 2, motion.duration.pulse / 2]) {
      act(() => {
        vi.advanceTimersByTime(moment);
      });
      for (const bar of bars) {
        expect(['', '1']).toContain(bar.style.opacity);
      }
    }
    vi.useRealTimers();
    // Where motion is allowed, a press moves a receipt row, and nothing moves by itself.
    const row = onlyGroup('groupShort').rows[0];
    draw(STATES.groupShort, {}, { pressed: true });
    const receipt = screen.getByTestId(`${row?.testID ?? ''}-receipt`);
    expect(receipt.querySelector<HTMLElement>('[style*="transform"]')?.style.transform).toBe(MOVED);
    const still = draw(STATES.covered);
    for (const part of still.querySelectorAll<HTMLElement>('*')) {
      expect(AT_REST).toContain(part.style.transform);
      expect(part.style.animationName).toBe('');
    }
  });

  it('44-point targets', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state]);
      const controls = [...root.querySelectorAll<HTMLElement>(PRESSABLE)];
      for (const control of controls) {
        // A receipt row is a target high; a small button is pressed past its drawing up to one.
        expect(
          targetHeight(control),
          `${state} ${control.getAttribute('data-testid') ?? ''}`,
        ).toBeGreaterThanOrEqual(size.target);
      }
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state], { textScale: 1.3 });
      // The words the period draws itself: a button's label is the button's own.
      const own = words(root).filter((node) => node.closest('[aria-busy]') === null);
      for (const node of own) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
    }
  });

  it('no group total', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      const allowed = given(fixture);
      if (fixture.groups.some((group) => group.more?.status === 'failed')) {
        allowed.add(FAILED);
        allowed.add(RETRY);
      }
      // Every word on the page is one it was given: nothing is summed, counted or added.
      for (const node of words(root)) {
        expect(allowed.has(node.textContent), `${state}: ${node.textContent}`).toBe(true);
      }
      // A group holds its heading, its rows, its one line and its controls, and nothing between.
      for (const group of fixture.groups) {
        const block = within(root).getByTestId(group.testID);
        const drawn = words(block).map((node) => node.textContent);
        expect(drawn[0], state).toBe(group.heading.text);
        expect(drawn[1], state).toBe(
          group.rows[0]?.name ?? group.rows[0]?.line ?? group.noneLine?.text ?? group.uncheckedLine,
        );
      }
    }
  });

  it('the summary leads the period', () => {
    const root = draw(STATES.stateScope);
    // The label and the amount, and the whole summary behind them.
    expect(
      words(root)
        .slice(0, 2)
        .map((node) => node.textContent),
    ).toEqual(['Contributions reported', '$184,500']);
    const [summary] = STATES.stateScope.glance.detail?.lines ?? [];
    expect(summary).toContain('$184,500 in contributions');
    expect(root.textContent).not.toContain(summary);
    fireEvent.click(within(root).getByTestId(`${STATES.stateScope.glance.testID}-more`));
    expect(within(root).getByText(String(summary))).toBeTruthy();
    expect(root.textContent).not.toMatch(/raised|raising/i);
  });

  it.each([
    ['as filed under the summary', 'stateAsFiled'],
    ['as filed with no summary', 'stateAsFiledNoSummary'],
  ] as const)('%s', (_name, state) => {
    const root = draw(STATES[state]);
    const summary = state === 'stateAsFiled';
    const note = within(root).getByText('Totals for this state are shown as filed.');
    const order = words(root);
    if (summary) {
      const amounts = within(root).getByTestId(STATES.stateAsFiled.glance.testID);
      expect(amounts.compareDocumentPosition(note)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(amounts.textContent).toContain('$184,500');
    } else {
      expect(order[0]).toBe(note);
    }
    expect(note.style.fontSize).toBe('13px');
    expect(note.style.color).toBe(written(color.light.textSecondary));
  });

  it('see all after the rows', () => {
    const group = onlyGroup('stateScope');
    if (group.siteLink === null) throw new Error('missing site link');
    const root = draw({
      ...STATES.stateScope,
      groups: [{ ...group, siteLink: { ...group.siteLink, testID: 'funding.state-see-all' } }],
    });
    const items = within(root).getAllByRole('listitem');
    expect(items).toHaveLength(5);
    const link = within(root).getByRole('link', {
      name: 'See all on the state site disclosure.example.org, opens in your browser',
    });
    expect(link).toBe(within(root).getByTestId('funding.state-see-all'));
    expect(items.at(-1)?.compareDocumentPosition(link)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(link.getAttribute('href')).toBe('https://disclosure.example.org/search');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer nofollow');
    expect(link.getAttribute('target')).toBe('_blank');
    const label = within(link).getByText('See all on the state site');
    const host = within(link).getByText('disclosure.example.org');
    // One space stands between them, so the link's text reads as its name does.
    expect(link.textContent).toBe('See all on the state site disclosure.example.org');
    expect(label.compareDocumentPosition(host)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(label.style.fontSize).toBe('16px');
    expect(host.style.fontSize).toBe('12px');
    expect(host.style.color).toBe(written(color.light.textSecondary));
  });

  it('names the state site link by every word it shows', () => {
    for (const state of ['stateScope', 'stateAsFiled', 'stateAsFiledNoSummary'] as const) {
      const group = onlyGroup(state);
      if (group.siteLink === null) throw new Error('missing site link');
      const link = within(draw(STATES[state])).getByTestId(group.siteLink.testID);
      const name = link.getAttribute('aria-label') ?? '';
      // The label and the site under it are both drawn in the link, so both are in its name.
      expect(within(link).getByText(group.siteLink.label), state).toBeDefined();
      expect(within(link).getByText(group.siteLink.host), state).toBeDefined();
      expect(name.startsWith(`${group.siteLink.label} ${group.siteLink.host}`), state).toBe(true);
      expect(name, state).toBe(
        `${group.siteLink.label} ${group.siteLink.host}, opens in your browser`,
      );
    }
  });

  it('no site link elsewhere', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state]);
      for (const group of ALL[state].groups) {
        const block = within(root).getByTestId(group.testID);
        expect(
          within(block).queryAllByRole('link', { name: /See all on the state site/ }),
        ).toHaveLength(group.id === 'state' ? 1 : 0);
      }
    }
  });

  it('the Form 3L group', () => {
    const root = draw(STATES.bundled);
    const heading = within(root).getByRole('heading', { name: 'Reported on FEC Form 3L' });
    expect(heading.style.textTransform).toBe('uppercase');
    const rows = within(root).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toContain('forwarded, or was credited with');
    expect(rows[1]?.textContent).toContain('7 registered lobbyists');
    expect(rows[2]?.textContent).toContain('fewer than 5 registered lobbyists');
  });

  it("a platform total stands after the individuals' total and in no group", () => {
    const root = draw(STATES.platformTotal);
    const platform = within(root).getByText(/Fixture Pay Platform/);
    const individuals = within(root).getByText(/^Individuals gave/);
    const campaign = within(root).getByTestId(onlyGroup('platformTotal').testID);
    expect(platform.style.fontSize).toBe('16px');
    expect(individuals.compareDocumentPosition(platform)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(platform.compareDocumentPosition(campaign)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(campaign.textContent).not.toContain('Fixture Pay Platform');
    expect(within(campaign).getAllByRole('listitem')).toHaveLength(2);
  });

  it('leads with what was raised and where it came from, each as it was sent', () => {
    const root = draw(STATES.covered);
    const inside = within(root);
    const { glance } = STATES.covered;
    const raised = inside.getByTestId(glance.testID);
    expect(words(raised).map((node) => node.textContent)).toEqual([
      'Raised, 2025-26',
      '$1,250,000',
      'Spent',
      '$905,300',
      'Cash on hand',
      '$344,700',
      glance.day,
      'What is behind these amounts',
    ]);
    fireEvent.click(inside.getByTestId(`${glance.testID}-more`));
    expect(
      inside.getByTestId('gallery.funding-period-covered-from-committees').textContent,
    ).toMatch(/Committees\s*\$180,000/);
    expect(raised.textContent).toContain(glance.detail?.lines[0]);
    // The amount that is not known says so: no zero, and none worked out from the other two.
    const partly = draw(STATES.typeBreakdown);
    fireEvent.click(within(partly).getByTestId(`${STATES.typeBreakdown.glance.testID}-more`));
    const people = within(partly).getByTestId(
      'gallery.funding-period-type-breakdown-from-individuals',
    );
    expect(people.textContent).toMatch(/Named gifts\s*not known yet/);
    // Nothing sent: no figure and no empty block.
    const none = draw({ ...STATES.covered, glance: null });
    expect(within(none).queryByText('Raised, 2025-26')).toBeNull();
    expect(within(none).queryByText('Committees')).toBeNull();
    // A total that is only said in a sentence leaves the amounts of its parts to tiles of their own.
    const tiles = draw({
      ...STATES.covered,
      glance: null,
      parts: [
        { id: 'committees', label: 'From committees', value: '$1,050,000,000', testID: 'part-a' },
        { id: 'individuals', label: 'Named gifts', value: null, testID: 'part-b' },
      ],
    });
    expect(within(tiles).getByTestId('part-a').textContent).toMatch(
      /From committees\s*\$1,050,000,000/,
    );
    expect(within(tiles).getByTestId('part-b').textContent).toMatch(/Named gifts\s*not known yet/);
  });

  it('what others spent stands last, its rows right under its totals', () => {
    const group = STATES.covered.groups[0] as Group;
    const spent = { ...group, id: 'others', heading: { text: 'Who spent it', sentence: false } };
    const root = draw({
      ...STATES.covered,
      groups: STATES.covered.groups.filter((each) => each.id !== 'others'),
      outside: OUTSIDE.default,
      outsideGroups: [spent],
    });
    const order = words(root).map((node) => node.textContent);
    const at = order.indexOf(OUTSIDE.default.title);
    expect(order.indexOf('Who spent it')).toBeGreaterThan(at);
    for (const each of STATES.covered.groups) {
      if (each.id !== 'others') expect(order.indexOf(each.heading.text)).toBeLessThan(at);
    }
  });

  it('says what the bars compare over the rows that have one', () => {
    const [first, ...rest] = STATES.covered.groups;
    if (first === undefined) throw new Error('the period has groups');
    const note = 'Bars compare each committee with the largest.';
    const root = draw({ ...STATES.covered, groups: [{ ...first, barNote: note }, ...rest] });
    const order = words(root).map((node) => node.textContent);
    expect(order.indexOf(note)).toBe(order.indexOf(first.heading.text) + 1);
    expect(order.filter((each) => each === note)).toHaveLength(1);
  });

  it('keeps the order it is given', () => {
    const root = draw(STATES.covered);
    // The totals, then the groups, in the order sent.
    const sentences = words(root).map((node) => node.textContent);
    const places = [
      ...STATES.covered.totals.map((total) => total.text),
      ...STATES.covered.groups.map((group) => group.heading.text),
    ].map((text) => sentences.indexOf(text));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(places).not.toContain(-1);
    // The rows of a group in the order sent: here neither by amount nor by name.
    const campaign = STATES.covered.groups[0] as Group;
    const drawn = within(screen.getByTestId(campaign.testID))
      .getAllByRole('group')
      .map((row) => row.getAttribute('data-testid'));
    expect(drawn).toEqual(campaign.rows.map((row) => row.testID));
    expect(campaign.rows.map((row) => row.line.slice(0, 23))).toEqual([
      'Fixture Committee C PAC',
      'Fixture Committee A PAC',
      'Fixture Committee B PAC',
    ]);
  });

  it('a period that is not covered draws its one line and no group', () => {
    const root = draw(STATES.notCovered);
    expect(root.textContent).toBe('Funding for this office is not covered yet.');
    expect(within(root).queryByRole('heading')).toBeNull();
    expect(within(root).queryByRole('list')).toBeNull();
    // The line decides: groups sent beside it are not drawn.
    const both = draw({ ...STATES.covered, coverageLine: 'Funding is not covered yet.' });
    expect(within(both).queryAllByRole('heading')).toHaveLength(0);
    expect(within(both).queryAllByRole('list')).toHaveLength(0);
  });

  it('a held line is the notice and nothing else', () => {
    const root = draw(STATES.noneHeld);
    // One in the totals and one under the heading of spending by others, under the section's id.
    const held = within(root).getAllByTestId('funding.under-review');
    expect(held).toHaveLength(2);
    for (const notice of held) {
      expect(notice.textContent).toBe('Under review');
      expect(notice.querySelector('[role="status"]')).not.toBeNull();
    }
    const group = onlyGroup('noneHeld');
    expect(
      within(root)
        .getByTestId(group.partTestIDs.noneLine)
        .contains(held[1] ?? null),
    ).toBe(true);
    // A held line cannot be reported, and nothing in it or in its group can be pressed.
    expect(within(root).queryByTestId(group.partTestIDs.noneReport)).toBeNull();
    for (const part of [...held, within(root).getByTestId(group.testID)]) {
      expect(part.querySelectorAll(PRESSABLE)).toHaveLength(0);
    }
    // A report control sent with a held line is not drawn either.
    const report = { label: 'Report a problem', onPress: (): void => undefined };
    const forced = draw({
      ...STATES.noneHeld,
      totals: STATES.noneHeld.totals.map((total) =>
        total.underReview ? { ...total, report } : total,
      ),
      groups: STATES.noneHeld.groups.map((each) => ({
        ...each,
        noneLine: each.noneLine === null ? null : { ...each.noneLine, report },
      })),
    });
    expect(within(forced).queryByRole('button', { name: report.label })).toBeNull();
    expect(within(forced).getAllByTestId('funding.under-review')).toHaveLength(2);
  });

  it('the none line carries its report, and an unchecked line carries none', () => {
    const onReport = vi.fn<() => void>();
    const short = onlyGroup('groupShort');
    const others = STATES.groupShort.groups[1] as Group;
    draw({
      ...STATES.groupShort,
      groups: [
        short,
        {
          ...others,
          noneLine:
            others.noneLine === null
              ? null
              : { ...others.noneLine, report: { label: 'Report a problem', onPress: onReport } },
        },
      ],
    });
    const none = screen.getByTestId(others.partTestIDs.noneLine);
    expect(none.textContent).toContain('No independent spending naming Dana Fixture');
    fireEvent.click(within(none).getByTestId(others.partTestIDs.noneReport));
    expect(onReport).toHaveBeenCalledTimes(1);

    // A check that could not be made is a line with no control; the zero in the totals has one.
    const root = draw(STATES.groupUnchecked);
    const group = onlyGroup('groupUnchecked');
    const unchecked = within(root).getByTestId(group.partTestIDs.unchecked);
    expect(unchecked.textContent).toBe(
      'Spending by others for this period could not be checked yet.',
    );
    expect(within(root).getByTestId(group.testID).querySelectorAll(PRESSABLE)).toHaveLength(0);
    expect(within(root).queryByTestId(group.partTestIDs.noneLine)).toBeNull();
    const zero = STATES.groupUnchecked.totals[0];
    expect(
      within(root)
        .getByTestId(zero?.reportTestID ?? '')
        .getAttribute('aria-label'),
    ).toBe('Report a problem');
  });

  it('a report control may be a link to the correction form', () => {
    const others = STATES.groupShort.groups[1] as Group;
    const form = { label: 'Report a problem with the correction form', href: '/support' };
    const root = draw({
      ...STATES.groupUnchecked,
      totals: STATES.groupUnchecked.totals.map((total) =>
        total.report === null ? total : { ...total, report: form },
      ),
      groups: [
        {
          ...others,
          noneLine: others.noneLine === null ? null : { ...others.noneLine, report: form },
        },
      ],
    });
    const links = within(root).getAllByRole('link', { name: form.label });
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/support', '/support']);
    expect(links.map((link) => link.getAttribute('data-testid'))).toEqual([
      STATES.groupUnchecked.totals[0]?.reportTestID,
      others.partTestIDs.noneReport,
    ]);
  });

  it('offline form is disabled', () => {
    const others = STATES.groupShort.groups[1] as Group;
    const offline = { label: 'Needs a connection', disabled: true } as const;
    const root = draw({
      ...STATES.groupUnchecked,
      totals: STATES.groupUnchecked.totals.map((total) =>
        total.report === null ? total : { ...total, report: offline },
      ),
      groups: [
        {
          ...others,
          noneLine: others.noneLine === null ? null : { ...others.noneLine, report: offline },
        },
      ],
    });
    // A total's control and a group's "none" control keep their ids, say why they cannot be used,
    // and take no press.
    const controls = within(root).getAllByRole('button', { name: offline.label });
    expect(controls.map((control) => control.getAttribute('data-testid'))).toEqual([
      STATES.groupUnchecked.totals[0]?.reportTestID,
      others.partTestIDs.noneReport,
    ]);
    for (const control of controls) {
      expect(control.getAttribute('aria-disabled')).toBe('true');
      expect(control.getAttribute('href')).toBeNull();
      expect(control.textContent).toBe(offline.label);
      fireEvent.click(control);
    }
    expect(within(root).queryByRole('link', { name: offline.label })).toBeNull();
  });

  it('show all opens the group and says so; show fewer closes it', () => {
    const onShowAll = vi.fn<() => void>();
    cleanup();
    renderWithProviders(<Held onShowAll={onShowAll} />);
    const root = screen.getByTestId(STATES.groupShort.testID);
    const parts = onlyGroup('groupShort').partTestIDs;
    const voice = (): string =>
      said(root)
        .map((node) => node.textContent)
        .join('');
    // Each group has one polite status, hidden from the eye, that says nothing at rest.
    expect(said(root)).toHaveLength(1);
    expect(said(root)[0]?.getAttribute('role')).toBe('status');
    expect(said(root)[0]?.style.overflow).toBe('hidden');
    expect(voice()).toBe('');
    expect(within(root).getAllByRole('listitem')).toHaveLength(3);

    fireEvent.click(within(root).getByTestId(parts.showAll));
    expect(onShowAll).toHaveBeenCalledTimes(1);
    // The rows behind it are drawn, and the status says the sentence of the control.
    expect(within(root).getAllByRole('listitem')).toHaveLength(5);
    expect(voice()).toBe('Show all 147 rows');
    expect(within(root).queryByTestId(parts.showAll)).toBeNull();
    expect(within(root).getByTestId(parts.showMore)).toBeDefined();

    fireEvent.click(within(root).getByTestId(parts.showFewer));
    expect(within(root).getAllByRole('listitem')).toHaveLength(3);
    expect(voice()).toBe('');
    expect(within(root).getByTestId(parts.showAll)).toBeDefined();
  });

  it('paging: more, loading, failed and the end', () => {
    const calls = {
      onMore: vi.fn<() => void>(),
      onFewer: vi.fn<() => void>(),
      onRetry: vi.fn<() => void>(),
    };
    const at = (status: NonNullable<Group['more']>['status']): HTMLElement => {
      const group = onlyGroup('groupAll');
      return draw({
        ...STATES.groupAll,
        groups: [
          { ...group, more: group.more === null ? null : { ...group.more, ...calls, status } },
        ],
      });
    };
    const parts = onlyGroup('groupAll').partTestIDs;

    // More to load: "Show more" and "Show fewer", and nothing waiting.
    let root = at('idle');
    fireEvent.click(within(root).getByTestId(parts.showMore));
    expect(calls.onMore).toHaveBeenCalledTimes(1);
    fireEvent.click(within(root).getByTestId(parts.showFewer));
    expect(calls.onFewer).toHaveBeenCalledTimes(1);
    expect(within(root).queryAllByRole('progressbar')).toHaveLength(0);

    // A page on its way: two groups of bars after the last row, and no "Show more".
    root = at('loading');
    const bars = within(root).getAllByRole('progressbar');
    expect(bars).toHaveLength(2);
    const lastRow = within(root).getAllByRole('listitem').at(-1) as HTMLElement;
    expect(
      lastRow.compareDocumentPosition(bars[0] as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(root).queryByTestId(parts.showMore)).toBeNull();
    expect(within(root).getByTestId(parts.showFewer)).toBeDefined();

    // A page that did not load: an error notice with one way to try again.
    root = at('failed');
    expect(within(root).getByRole('alert').textContent).toContain(FAILED);
    fireEvent.click(within(root).getByTestId(`${parts.showMore}-retry`));
    expect(calls.onRetry).toHaveBeenCalledTimes(1);
    expect(within(root).queryByTestId(parts.showMore)).toBeNull();
    expect(within(root).getByTestId(parts.showFewer)).toBeDefined();

    // The end: only "Show fewer".
    root = at('end');
    expect(within(root).queryByTestId(parts.showMore)).toBeNull();
    expect(within(root).queryAllByRole('progressbar')).toHaveLength(0);
    expect(within(root).queryByRole('alert')).toBeNull();
    expect(within(root).getByTestId(parts.showFewer)).toBeDefined();
  });

  it('topic rows note', () => {
    const root = draw(STATES.groupTopicRows);
    const group = STATES.groupTopicRows.groups[0];
    if (group === undefined) {
      throw new Error('groupTopicRows has no group');
    }
    const topicRowsId = group.partTestIDs.topicRows;
    if (topicRowsId === undefined) {
      throw new Error('groupTopicRows has no topicRows testID');
    }
    const note = within(root).getByTestId(topicRowsId);
    expect(note.textContent).toBe('Rows of the committees named on the topic line.');
    const lastRow = within(root).getAllByRole('listitem').at(-1) as HTMLElement;
    const showAll = within(root).getByTestId(group.partTestIDs.showAll);
    expect(lastRow.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(note.compareDocumentPosition(showAll) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('nothing is colored, and only an amount that was given stands apart', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        if (state === 'groupMoreFailed') {
          // The error notice is the one place a failure is marked, and it is no money line.
          continue;
        }
        const root = draw(ALL[state], { theme });
        const marks = [color[theme].success, color[theme].danger].map(written);
        for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
          expect(marks, state).not.toContain(part.style.color);
          expect(marks, state).not.toContain(part.style.backgroundColor);
        }
        // Outside the headings, only an amount the period was given is in number type.
        const { glance } = ALL[state];
        const amounts = new Set(
          [
            glance?.raised?.value,
            ...(glance?.beside ?? []).map((figure) => figure.value),
            ...[...ALL[state].groups, ...(ALL[state].scopeGroups ?? [])].flatMap((group) =>
              group.rows.map((row) => row.figure?.text),
            ),
          ].filter((amount) => typeof amount === 'string'),
        );
        for (const node of words(root)) {
          if (node.getAttribute('role') === 'heading') {
            continue;
          }
          expect(node.children, state).toHaveLength(0);
          if (amounts.has(node.textContent)) {
            expect(node.style.fontFamily, state).toMatch(/-ExtraBold$/);
            expect(node.style.color, state).toBe(written(color[theme].text));
          } else if (node.style.textTransform !== 'uppercase') {
            expect(node.style.fontFamily, state).not.toMatch(/-ExtraBold$/);
          }
        }
      }
    }
  });
});
