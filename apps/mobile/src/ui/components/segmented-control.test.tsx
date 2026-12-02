import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement, isValidElement, useState } from 'react';
import type { JSX, ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { hapticsFake } from '@/test/platform/haptics';
import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color } from '@/ui/tokens';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';
import { SegmentedControl } from './segmented-control';
import type { SegmentedControlProps } from './segmented-control';
import { GROUND, PREVIEW, STATES } from './segmented-control.fixtures';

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

// The props each View receives: the layout callback the page never runs here.
const views = vi.hoisted(() => {
  const state: { props: Record<string, unknown>[] } = { props: [] };
  return state;
});

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    View: (props: ReactNative.ViewProps): ReactElement => {
      views.props.push({ ...props });
      return createElement(actual.View, props);
    },
  };
});

type StateName = keyof typeof STATES;

const STATE_NAMES = ['modes', 'levels', 'levelsOnBg', 'ratio', 'levelsFocus'] as const;

const ALL: Readonly<Record<StateName, SegmentedControlProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PROBE = 'probe.level';
const LEVELS = STATES.levels.options;
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** The well track that holds the cells: the group's one child. */
function trackOf(group: HTMLElement): HTMLElement {
  const track = group.firstElementChild;
  if (!(track instanceof HTMLElement)) {
    throw new Error('the control has no track');
  }
  return track;
}

/** The box of a cell that is at least a segment high. */
function boxOf(cell: HTMLElement): HTMLElement {
  const box = cell.querySelector<HTMLElement>('[style*="min-height"]');
  if (box === null) {
    throw new Error('the cell has no box');
  }
  return box;
}

/** The brand fill a chosen cell carries itself until the track is laid out; null where it has none. */
function fillOf(cell: HTMLElement): HTMLElement | null {
  return (
    [...boxOf(cell).children].find(
      (part): part is HTMLElement => part instanceof HTMLElement && part.style.boxShadow !== '',
    ) ?? null
  );
}

/** Renders one state of the fixtures, inside its preview when it has one, and gives back its group. */
function drawState(
  state: StateName,
  options: RenderWithProvidersOptions = {},
  preview: InteractionPreviewState | undefined = PREVIEW[state],
): HTMLElement {
  cleanup();
  views.props = [];
  const element = <SegmentedControl {...ALL[state]} />;
  renderWithProviders(
    preview === undefined ? (
      element
    ) : (
      <InteractionPreview state={preview}>{element}</InteractionPreview>
    ),
    options,
  );
  return screen.getByRole('radiogroup');
}

/** The level switch held as a screen holds it, so a change is drawn. */
function Held({
  start,
  onChange,
}: {
  start: string;
  onChange: (value: string) => void;
}): JSX.Element {
  const [value, setValue] = useState(start);
  return (
    <SegmentedControl
      label="Level"
      value={value}
      options={LEVELS}
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
      testID={PROBE}
    />
  );
}

/** Renders the held level switch under the probe id. */
function drawHeld(
  start: string,
  onChange: (value: string) => void = () => undefined,
  options: RenderWithProvidersOptions = {},
): void {
  cleanup();
  views.props = [];
  renderWithProviders(<Held start={start} onChange={onChange} />, options);
}

function cell(value: string): HTMLElement {
  return screen.getByTestId(`${PROBE}-${value}`);
}

/** Gives the cell focus, as Tab does. */
function focus(value: string): HTMLElement {
  const target = cell(value);
  act(() => {
    target.focus();
  });
  return target;
}

/** The ids of the cells in the Tab order. */
function tabStops(): string[] {
  return screen
    .getAllByRole('radio')
    .filter((radio) => radio.getAttribute('tabindex') === '0')
    .map((radio) => radio.getAttribute('data-testid') ?? '');
}

/** Lays a cell out as the page would: tells the track where the cell under `testID` stands. */
function layOut(testID: string, x: number, width: number): void {
  const holder = views.props.findLast((props) => {
    const inside = props['children'];
    return (
      typeof props['onLayout'] === 'function' &&
      isValidElement<{ testID?: string }>(inside) &&
      inside.props.testID === testID
    );
  });
  const onLayout = holder?.['onLayout'];
  if (typeof onLayout !== 'function') {
    throw new Error(`no cell is drawn under ${testID}`);
  }
  act(() => {
    onLayout({ nativeEvent: { layout: { x, y: 3, width, height: 36 } } });
  });
}

/** The sliding fill: the track's part that is laid over nothing and carries the glow. */
function thumb(): HTMLElement | null {
  const track = trackOf(screen.getByRole('radiogroup'));
  return (
    [...track.children].find(
      (part): part is HTMLElement =>
        part instanceof HTMLElement &&
        part.style.position === 'absolute' &&
        part.style.boxShadow !== '',
    ) ?? null
  );
}

const ONE_FRAME_MS = 20;

/** Lets the frames of `ms` milliseconds run. */
function frames(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

/** How far along the track the sliding fill is drawn. */
function slid(): number {
  const found = /translateX\(([-0-9.e]+)px\)/.exec(thumb()?.style.transform ?? '');
  if (found?.[1] === undefined) {
    throw new Error('the fill is not placed by a transform');
  }
  return Number(found[1]);
}

afterEach(() => {
  vi.useRealTimers();
});

// A haptic is dropped when it follows another too closely, and the last one is kept across cases,
// so each case that plays one starts its clock a minute after the last such case, in any order.
let clock = Date.UTC(2026, 0, 1);

/** Fakes the date a minute after the previous haptic case's. */
function freshClock(): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  clock += 60_000;
  vi.setSystemTime(clock);
}

describe('SegmentedControl', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const group = drawState(state, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const fixture = ALL[state];
          // One well track with the control radius and 3 points of padding, as wide as its cells,
          // with no rule round it or between them and nothing that cuts the chosen cell's glow.
          const track = trackOf(group);
          expect(track.style.flexDirection, name).toBe('row');
          expect(track.style.alignSelf, name).toBe('flex-start');
          expect(track.style.backgroundColor, name).toBe(written(color[theme].well));
          expect(track.style.borderRadius, name).toBe('16px');
          expect(track.style.padding, name).toBe('3px');
          expect(track.style.maxWidth, name).toBe('100%');
          expect(track.style.borderWidth, name).toBe('');
          expect(track.style.overflow, name).toBe('');
          const radios = within(group).getAllByRole('radio');
          expect(
            radios.map((radio) => radio.getAttribute('aria-label')),
            name,
          ).toEqual(fixture.options.map((option) => option.label));
          expect(
            radios.map((radio) => radio.getAttribute('aria-checked') === 'true'),
            name,
          ).toEqual(fixture.options.map((option) => option.value === fixture.value));
          for (const [index, option] of fixture.options.entries()) {
            const radio = radios[index] as HTMLElement;
            const chosen = option.value === fixture.value;
            const box = boxOf(radio);
            // A cell at least a segment high, never a set height, with 12 points at each side of
            // its words. In a track too narrow for its cells the sides give way, down to 4 points,
            // and the words stay whole.
            expect(box.style.minHeight, name).toBe('36px');
            expect(box.style.height, name).toBe('');
            expect(box.style.paddingLeft, name).toBe('');
            const sides = [...box.children].filter(
              (part): part is HTMLElement =>
                part instanceof HTMLElement && part.style.width === '12px',
            );
            expect(sides, name).toHaveLength(2);
            for (const side of sides) {
              expect(side.style.flexShrink, name).toBe('1');
              expect(side.style.minWidth, name).toBe('4px');
              expect(side.childElementCount, name).toBe(0);
            }
            expect(radio.parentElement?.style.flexShrink, name).toBe('1');
            expect(box.style.borderLeftWidth, name).toBe('');
            // The chosen cell is the brand fill with its glow, 3 points inside the track's corner.
            const fill = fillOf(radio);
            expect(fill === null, name).toBe(!chosen);
            if (fill !== null) {
              expect(fill.style.backgroundColor, name).toBe(written(color[theme].selectedBg));
              expect(fill.style.boxShadow, name).toBe(drawnShadow(theme, 'brand'));
              expect(fill.style.borderRadius, name).toBe('13px');
            }
            // The word is drawn at rest and chosen, one over the other, and the one that fits shows.
            const words = within(radio).getAllByText(option.label);
            expect(words, name).toHaveLength(2);
            const [atRest, whenChosen] = words as [HTMLElement, HTMLElement];
            expect(parseFloat(atRest.style.fontSize), name).toBeCloseTo(14 * scale);
            expect(atRest.style.color, name).toBe(written(color[theme].text));
            expect(whenChosen.style.color, name).toBe(written(color[theme].selectedText));
            expect(atRest.parentElement?.style.flexShrink, name).toBe('0');
            expect(atRest.parentElement?.style.opacity, name).toBe(chosen ? '0' : '1');
            expect(whenChosen.parentElement?.style.opacity, name).toBe(chosen ? '1' : '0');
            // An option's icon stands before its word in both.
            expect(radio.querySelectorAll('svg'), name).toHaveLength('icon' in option ? 2 : 0);
          }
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
      expect(ALL[state].testID, state).toBe(`gallery.segmented-control-${kebab(state)}`);
    }
    expect(STATES.modes.options.map((option) => option.icon)).toEqual(['grid', 'map']);
    expect(STATES.levels.options.map((option) => option.label)).toEqual([
      'Local',
      'County',
      'State',
      'Federal',
    ]);
    expect(STATES.levels.ground).toBe('surface');
    expect(STATES.levelsOnBg.ground).toBe('bg');
    expect(STATES.ratio.value).toBe('portrait');
    expect(PREVIEW).toEqual({ levelsFocus: { focused: true } });
    expect(GROUND).toEqual({ levels: 'surface', levelsFocus: 'surface' });
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const group = drawState(state);
      const fixture = ALL[state];
      expect(screen.getByRole('radiogroup', { name: fixture.label }), state).toBe(group);
      for (const option of fixture.options) {
        expect(within(group).getByRole('radio', { name: option.label }), state).toBeDefined();
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const group = drawState(state);
      const fixture = ALL[state];
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(group.getAttribute('data-testid'), state).toBe(fixture.testID);
      expect(
        within(group)
          .getAllByRole('radio')
          .map((radio) => radio.getAttribute('data-testid')),
        state,
      ).toEqual(fixture.options.map((option) => `${fixture.testID}-${option.value}`));
    }
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      const group = drawState(state, { reducedMotion: true }, { pressed: true });
      for (const part of [group, ...group.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
        expect(part.style.transition, state).toBe('');
      }
    }
    // The chosen fill jumps to the cell chosen next: one frame on, it is there.
    vi.useFakeTimers();
    drawHeld('local', undefined, { reducedMotion: true });
    layOut(`${PROBE}-local`, 3, 60);
    layOut(`${PROBE}-county`, 65, 80);
    expect(thumb()?.style.transform).toBe('translateX(3px)');
    fireEvent.click(cell('county'));
    frames(ONE_FRAME_MS);
    expect(thumb()?.style.transform).toBe('translateX(65px)');
    expect(thumb()?.style.transition).toBe('');
  });

  it('radios in a radiogroup', () => {
    const group = drawState('levels');
    expect(screen.getByRole('radiogroup', { name: 'Level' })).toBe(group);
    const radios = within(group).getAllByRole('radio');
    expect(radios).toHaveLength(4);
    expect(radios.map((radio) => radio.getAttribute('data-testid'))).toEqual([
      'gallery.segmented-control-levels-local',
      'gallery.segmented-control-levels-county',
      'gallery.segmented-control-levels-state',
      'gallery.segmented-control-levels-federal',
    ]);
    expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
      'false',
    ]);
    // The group owns its radios and nothing else that has a role.
    expect(group.querySelectorAll('[role]')).toHaveLength(4);
  });

  it('one Tab stop', () => {
    drawState('levels');
    expect(tabStops()).toEqual(['gallery.segmented-control-levels-local']);
    drawState('ratio');
    expect(tabStops()).toEqual(['gallery.segmented-control-ratio-portrait']);
    // A value that is none of the options leaves the first cell as the stop.
    drawHeld('ward');
    expect(tabStops()).toEqual([`${PROBE}-local`]);
    expect(screen.getByRole('radiogroup').hasAttribute('tabindex')).toBe(false);
  });

  it('the ground', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const state of ['levels', 'levelsOnBg'] as const) {
        const group = drawState(state, { theme });
        const name = `${state} ${theme}`;
        // The track is the well on either ground, and a cell at rest has no fill of its own.
        expect(trackOf(group).style.backgroundColor, name).toBe(written(color[theme].well));
        const [local, county] = within(group).getAllByRole('radio') as [HTMLElement, HTMLElement];
        expect(county.style.backgroundColor, name).toBe('');
        expect(boxOf(county).style.backgroundColor, name).toBe('');
        expect(fillOf(county), name).toBeNull();
        // The chosen cell is the selected fill.
        expect(fillOf(local)?.style.backgroundColor, name).toBe(written(color[theme].selectedBg));
      }
    }
  });

  it('arrow keys and haptic', () => {
    freshClock();
    const onChange = vi.fn();
    drawHeld('local', onChange);
    // Right chooses the next cell, plays the selection haptic and takes the focus there.
    expect(fireEvent.keyDown(focus('local'), { key: 'ArrowRight' })).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('county');
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }]);
    expect(document.activeElement).toBe(cell('county'));
    expect(tabStops()).toEqual([`${PROBE}-county`]);
    // Left goes back.
    vi.advanceTimersByTime(1000);
    expect(fireEvent.keyDown(focus('county'), { key: 'ArrowLeft' })).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith('local');
    expect(document.activeElement).toBe(cell('local'));
    // The ends stop: nothing goes round.
    expect(fireEvent.keyDown(focus('local'), { key: 'ArrowLeft' })).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(2);
    drawHeld('federal', onChange);
    fireEvent.keyDown(focus('federal'), { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledTimes(2);
    // Up and Down are the page's, and a shortcut is the browser's.
    expect(fireEvent.keyDown(focus('federal'), { key: 'ArrowUp' })).toBe(true);
    expect(fireEvent.keyDown(focus('federal'), { key: 'ArrowLeft', metaKey: true })).toBe(true);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('a press chooses with the haptic, and the chosen cell is pressed to no effect', () => {
    freshClock();
    const onChange = vi.fn();
    drawHeld('local', onChange);
    fireEvent.click(cell('local'));
    expect(onChange).not.toHaveBeenCalled();
    expect(hapticsFake.calls).toEqual([]);
    fireEvent.click(cell('state'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('state');
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }]);
    expect(cell('state').getAttribute('aria-checked')).toBe('true');
    expect(cell('local').getAttribute('aria-checked')).toBe('false');
  });

  it('four at most', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const five = [...LEVELS, { value: 'world', label: 'World' }];
    expect(() =>
      renderWithProviders(
        <SegmentedControl
          label="Level"
          value="local"
          options={five}
          onChange={() => undefined}
          testID={PROBE}
        />,
      ),
    ).toThrow('A segmented control has two to four options');
    expect(() =>
      renderWithProviders(
        <SegmentedControl
          label="Level"
          value="local"
          options={LEVELS.slice(0, 1)}
          onChange={() => undefined}
          testID={PROBE}
        />,
      ),
    ).toThrow('A segmented control has two to four options');
    errors.mockRestore();
  });

  it('36 high with hit slop 4', () => {
    const group = drawState('levels');
    for (const radio of within(group).getAllByRole('radio')) {
      const reach = radio.firstElementChild;
      if (!(reach instanceof HTMLElement)) {
        throw new Error('the cell has nothing in it');
      }
      // 4 points above and below the 36-point cell: the 44-point target.
      expect(reach.style.position).toBe('absolute');
      expect(reach.style.top).toBe('-4px');
      expect(reach.style.bottom).toBe('-4px');
      expect(boxOf(radio).style.minHeight).toBe('36px');
    }
    const onChange = vi.fn();
    drawHeld('local', onChange);
    fireEvent.click(cell('county').firstElementChild as HTMLElement);
    expect(onChange).toHaveBeenLastCalledWith('county');
  });

  it('once the track is laid out the chosen fill is one part that slides between the cells', () => {
    vi.useFakeTimers();
    drawHeld('local');
    // Before the cells are laid out the chosen cell carries the fill itself.
    expect(thumb()).toBeNull();
    expect(fillOf(cell('local'))).not.toBeNull();
    layOut(`${PROBE}-local`, 3, 60);
    layOut(`${PROBE}-county`, 65, 80);
    const fill = thumb();
    expect(fill?.style.backgroundColor).toBe(written(color.light.selectedBg));
    expect(fill?.style.boxShadow).toBe(drawnShadow('light', 'brand'));
    expect(fill?.style.borderRadius).toBe('13px');
    expect(fill?.style.left).toBe('0px');
    expect(fill?.style.top).toBe('3px');
    expect(fill?.style.width).toBe('60px');
    expect(fill?.style.height).toBe('36px');
    expect(fill?.style.transform).toBe('translateX(3px)');
    // It lies under the cells, and no cell draws a second fill.
    expect(trackOf(screen.getByRole('radiogroup')).firstElementChild).toBe(fill);
    expect(fillOf(cell('local'))).toBeNull();
    // Chosen next, a cell takes the fill at its own width, and the fill springs to its place: on
    // the way after two frames, and there in the end.
    fireEvent.click(cell('county'));
    expect(thumb()).toBe(fill);
    expect(fill?.style.width).toBe('80px');
    expect(fillOf(cell('county'))).toBeNull();
    expect(fillOf(cell('local'))).toBeNull();
    frames(2 * ONE_FRAME_MS);
    expect(slid()).toBeGreaterThan(3);
    expect(slid()).toBeLessThan(65);
    frames(1000);
    expect(slid()).toBe(65);
  });

  it('a pointer fills a cell at rest and leaves the chosen cell its fill', () => {
    for (const theme of ['light', 'dark'] as const) {
      const group = drawState('levels', { theme }, { hovered: true });
      const [local, county] = within(group).getAllByRole('radio') as [HTMLElement, HTMLElement];
      expect(county.style.backgroundColor, theme).toBe(written(color[theme].hoverBg));
      expect(local.style.backgroundColor, theme).toBe('');
      expect(county.style.borderRadius, theme).toBe('13px');
    }
    // Keyboard focus draws the ring on the cell, following the cell's corner.
    const focused = within(drawState('levelsFocus')).getAllByRole('radio')[0];
    expect(focused?.style.outlineStyle).toBe('solid');
    expect(focused?.style.borderRadius).toBe('13px');
    expect(within(drawState('levels')).getAllByRole('radio')[0]?.style.outlineStyle).toBe('');
  });
});
