import { cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, radius, rule, size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { FilingTimeline } from './filing-timeline';
import type { FilingTimelineProps } from './filing-timeline';
import { GROUND, PREVIEW, STATES } from './filing-timeline.fixtures';

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'filedOnly',
  'fullPath',
  'lost',
  'withdrawn',
  'disqualified',
  'advanced',
  'committeeOnly',
  'skippedStage',
  'unknownDate',
  'notReached',
  'unknownStatus',
  'longLabel',
] as const;

const ALL: Readonly<Record<StateName, FilingTimelineProps & { testID: string }>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const LONG_LABEL =
  'Qualified for the general election ballot once the county board checked the list';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one timeline, in place of whatever was drawn before, and gives back its list. */
function draw(state: StateName, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<FilingTimeline {...ALL[state]} />, options);
  return screen.getByTestId(ALL[state].testID);
}

/** The steps of a timeline, in order. */
function stepsOf(list: HTMLElement): HTMLElement[] {
  return within(list).getAllByRole('listitem');
}

/** The parts of one step: the disc's column with its line, and the words beside it. */
function partsOf(step: HTMLElement): {
  column: HTMLElement;
  lead: HTMLElement;
  node: HTMLElement;
  line: HTMLElement | null;
  words: HTMLElement;
} {
  const [column, words] = [...step.children];
  if (!(column instanceof HTMLElement) || !(words instanceof HTMLElement)) {
    throw new Error('a step is a column for its disc and a column for its words');
  }
  const [lead, node, line] = [...column.children];
  if (!(lead instanceof HTMLElement) || !(node instanceof HTMLElement)) {
    throw new Error('the column holds the room above the disc, then the disc');
  }
  return { column, lead, node, line: line instanceof HTMLElement ? line : null, words };
}

/** The disc of each step, in order. */
function nodesOf(list: HTMLElement): HTMLElement[] {
  return stepsOf(list).map((step) => partsOf(step).node);
}

/** True for a disc filled with the brand color and no outline. */
function isSolid(node: HTMLElement, theme: 'light' | 'dark'): boolean {
  return (
    node.style.backgroundColor === written(color[theme].brand) && node.style.borderWidth === ''
  );
}

/** True for a disc drawn as the control outline on the surface. */
function isOutline(node: HTMLElement, theme: 'light' | 'dark'): boolean {
  return (
    node.style.backgroundColor === written(color[theme].surface) &&
    node.style.borderTopWidth === `${String(rule.control)}px` &&
    node.style.borderTopColor === written(color[theme].rule)
  );
}

describe('FilingTimeline', () => {
  it.each([
    ['renders every state', 'light', 1],
    ['renders every state at large text', 'light', 1.3],
    ['renders every state in the dark', 'dark', 1],
    ['renders every state in the dark at large text', 'dark', 1.3],
  ] as const)('%s', (_case, theme, scale) => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const name = `${state} ${theme} ${String(scale)}`;
      const list = draw(state, { theme, textScale: scale });
      const steps = stepsOf(list);
      expect(steps, name).toHaveLength(fixture.steps.length);
      steps.forEach((step, index) => {
        const given = fixture.steps[index];
        const { node, words } = partsOf(step);
        // A round disc of the timeline's size, then the words 12 from it.
        expect(node.style.width, name).toBe(`${String(size.timelineNode)}px`);
        expect(node.style.height, name).toBe(`${String(size.timelineNode)}px`);
        expect(node.style.borderTopLeftRadius, name).toBe(`${String(radius.full)}px`);
        expect(words.style.paddingLeft, name).toBe(`${String(space.x3)}px`);
        // The step's words as they were given, in the label role at full contrast.
        const label = within(words).getByText(given?.label ?? '');
        expect(label.style.fontFamily, name).toBe(typography.label.style.fontFamily);
        expect(parseFloat(label.style.fontSize), name).toBeCloseTo(
          (typography.label.style.fontSize ?? 0) * scale,
        );
        expect(label.style.color, name).toBe(written(color[theme].text));
        // Its date under them, quieter.
        if (given !== undefined && given.date !== null) {
          const date = within(words).getByText(given.date);
          expect(date.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
          expect(date.style.color, name).toBe(written(color[theme].textSecondary));
          expect(
            label.compareDocumentPosition(date) & Node.DOCUMENT_POSITION_FOLLOWING,
            name,
          ).not.toBe(0);
        }
      });
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the twelve states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toMatch(TEST_ID);
      expect(ALL[state].testID, state).toMatch(/^gallery\.filing-timeline-/);
    }
    expect(STATES.filedOnly.steps).toEqual([
      { status: 'filed', label: 'Filed', date: 'Wed, Mar 3, 2027', reached: true },
    ]);
    expect(STATES.fullPath.steps.map((step) => step.label)).toEqual([
      'Registered a campaign committee',
      'Filed',
      'Qualified',
      'On the ballot',
      'Won',
    ]);
    expect(ALL.fullPath.steps.map((step) => step.reached)).toEqual([true, true, true, true, true]);
    expect(STATES.lost.steps.map((step) => step.status)).toEqual(['filed', 'qualified', 'lost']);
    expect(STATES.withdrawn.steps.map((step) => step.label)).toEqual([
      'Filed',
      'No longer running',
    ]);
    expect(STATES.disqualified.steps.map((step) => step.status)).toEqual(['filed', 'disqualified']);
    expect(STATES.advanced.steps.map((step) => step.status)).toEqual(['filed', 'advanced']);
    expect(STATES.committeeOnly.steps.map((step) => step.status)).toEqual(['committee_registered']);
    expect(STATES.skippedStage.steps.map((step) => step.status)).toEqual([
      'qualified',
      'on_ballot',
    ]);
    expect(STATES.unknownDate.steps.map((step) => step.date)).toEqual([null, 'Sat, Mar 20, 2027']);
    expect(STATES.notReached.steps.map((step) => step.reached)).toEqual([true, false, false]);
    expect(STATES.notReached.steps.map((step) => step.date)).toEqual([
      'Wed, Mar 3, 2027',
      null,
      null,
    ]);
    expect(STATES.unknownStatus.steps[1]).toMatchObject({
      status: 'runoff',
      label: 'Status changed',
      reached: true,
    });
    expect(STATES.longLabel.steps[1].label).toBe(LONG_LABEL);
    expect(LONG_LABEL).toHaveLength(80);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('draws only the steps it is given', () => {
    const list = draw('skippedStage');
    expect(stepsOf(list)).toHaveLength(2);
    expect(stepsOf(list).map((step) => partsOf(step).words.textContent)).toEqual([
      'QualifiedSat, Mar 20, 2027',
      'On the ballotFri, Apr 2, 2027',
    ]);
    expect(within(list).queryByText('Filed')).toBeNull();
    // No steps, no rows.
    cleanup();
    renderWithProviders(<FilingTimeline steps={[]} testID="gallery.filing-timeline-none" />);
    expect(screen.getByTestId('gallery.filing-timeline-none').children).toHaveLength(0);
  });

  it('omits an unknown date', () => {
    const list = draw('unknownDate');
    const [filed, qualified] = stepsOf(list);
    if (filed === undefined || qualified === undefined) {
      throw new Error('the state has two steps');
    }
    // The words alone: no line stands in for the date.
    expect(filed.textContent).toBe('Filed');
    expect(partsOf(filed).words.children).toHaveLength(1);
    expect(partsOf(qualified).words.children).toHaveLength(2);
    expect(qualified.textContent).toBe('QualifiedSat, Mar 20, 2027');
    expect(list.textContent).not.toMatch(/not known yet/i);
    expect(list.textContent).not.toMatch(/[—–-]/);
  });

  it.each(['light', 'dark'] as const)(
    'marks reached and unreached nodes differently (%s)',
    (theme) => {
      const [filed, qualified, onBallot] = nodesOf(draw('notReached', { theme }));
      if (filed === undefined || qualified === undefined || onBallot === undefined) {
        throw new Error('the state has three steps');
      }
      // Reached: the brand color, solid. Not reached: the control outline, on the surface.
      expect(isSolid(filed, theme)).toBe(true);
      expect(isOutline(filed, theme)).toBe(false);
      for (const node of [qualified, onBallot]) {
        expect(isOutline(node, theme)).toBe(true);
        expect(node.style.backgroundColor).not.toBe(written(color[theme].brand));
      }
    },
  );

  it('draws an unknown status as an outline step', () => {
    const list = draw('unknownStatus');
    const [filed, changed] = nodesOf(list);
    if (filed === undefined || changed === undefined) {
      throw new Error('the state has two steps');
    }
    expect(isSolid(filed, 'light')).toBe(true);
    // Reached, yet a status this build does not know: an outline, under the words it came with.
    expect(STATES.unknownStatus.steps[1].reached).toBe(true);
    expect(isOutline(changed, 'light')).toBe(true);
    expect(within(list).getByText('Status changed')).toBeDefined();
  });

  it.each(['light', 'dark'] as const)('uses no color for won or lost (%s)', (theme) => {
    const allowed = new Set(
      [color[theme].brand, color[theme].track, color[theme].text, color[theme].textSecondary].map(
        written,
      ),
    );
    for (const state of ['fullPath', 'lost', 'withdrawn', 'disqualified', 'advanced'] as const) {
      const list = draw(state, { theme });
      // Every reached step is the same solid disc, whatever it says.
      for (const node of nodesOf(list)) {
        expect(isSolid(node, theme), state).toBe(true);
      }
      // Nothing in the list takes any other color: no accent, danger or success.
      for (const part of list.querySelectorAll<HTMLElement>('*')) {
        for (const drawn of [part.style.backgroundColor, part.style.color]) {
          if (drawn !== '') {
            expect(allowed.has(drawn), `${state} ${drawn}`).toBe(true);
          }
        }
      }
    }
  });

  it('joins each disc to the next', () => {
    const steps = stepsOf(draw('fullPath'));
    const track = written(color.light.track);
    steps.forEach((step, index) => {
      const { lead, line, words } = partsOf(step);
      const isFirst = index === 0;
      const isLast = index === steps.length - 1;
      // Above the disc, the line of the step before; nothing above the first.
      expect(lead.style.width).toBe(`${String(rule.panel)}px`);
      expect(lead.style.backgroundColor).toBe(isFirst ? '' : track);
      // Under it, the line to the next step, through the room under the words; none after the last.
      if (isLast) {
        expect(line).toBeNull();
        expect(words.style.paddingBottom).toBe('');
      } else {
        expect(line?.style.width).toBe(`${String(rule.panel)}px`);
        expect(line?.style.backgroundColor).toBe(track);
        expect(line?.style.flexGrow).toBe('1');
        expect(words.style.paddingBottom).toBe(`${String(space.x4)}px`);
      }
    });
  });

  it('is a list for screen readers', () => {
    for (const state of STATE_NAMES) {
      const list = draw(state);
      expect(list.getAttribute('role'), state).toBe('list');
      const steps = stepsOf(list);
      expect(steps, state).toHaveLength(ALL[state].steps.length);
      for (const step of steps) {
        expect(step.parentElement, state).toBe(list);
        const { column, node, words } = partsOf(step);
        // The disc and its line say nothing; the words are read as written.
        expect(column.getAttribute('aria-hidden'), state).toBe('true');
        expect(column.textContent, state).toBe('');
        expect(node.closest('[aria-hidden="true"]'), state).toBe(column);
        expect(words.closest('[aria-hidden="true"]'), state).toBeNull();
      }
    }
  });

  it('has no interactive element', () => {
    for (const state of STATE_NAMES) {
      const list = draw(state);
      expect(
        list.querySelectorAll('[role="button"], [role="link"], a, button, [tabindex]'),
        state,
      ).toHaveLength(0);
    }
  });

  it('keeps its layout at 130% text', () => {
    const list = draw('longLabel', { textScale: 1.3 });
    // The whole label, on as many lines as it needs.
    const label = within(list).getByText(LONG_LABEL);
    expect(window.getComputedStyle(label).webkitLineClamp).not.toBe('1');
    expect(label.style.whiteSpace).not.toBe('nowrap');
    const steps = stepsOf(list);
    for (const step of steps) {
      const { column, lead, line, words } = partsOf(step);
      // Nothing has a fixed height: the row and its line grow with the words.
      expect(step.style.height).toBe('');
      expect(column.style.height).toBe('');
      expect(words.style.height).toBe('');
      expect(line?.style.height ?? '').toBe('');
      // The disc's middle stays on the middle of the first line, at the larger size.
      expect(parseFloat(lead.style.height)).toBeCloseTo(
        ((typography.label.style.lineHeight ?? 0) * 1.3 - size.timelineNode) / 2,
      );
    }
    // At the usual size the disc sits the same way.
    const [first] = stepsOf(draw('longLabel'));
    if (first === undefined) {
      throw new Error('the state has steps');
    }
    expect(parseFloat(partsOf(first).lead.style.height)).toBeCloseTo(
      ((typography.label.style.lineHeight ?? 0) - size.timelineNode) / 2,
    );
  });
});
