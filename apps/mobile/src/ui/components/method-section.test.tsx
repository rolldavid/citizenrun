import { act, cleanup, screen, within } from '@testing-library/react';
import { createRef } from 'react';
import type { ViewInstance } from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, space } from '@/ui/tokens';

import { MethodSection } from './method-section';
import type { MethodSectionProps } from './method-section';
import { GROUND, PREVIEW, STATES } from './method-section.fixtures';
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

const STATE_NAMES = ['prose', 'table'] as const;

const ALL: Readonly<Record<StateName, MethodSectionProps>> = STATES;

const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;
const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;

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
function draw(props: MethodSectionProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<MethodSection {...props} />, options);
  return screen.getByTestId(props.testID);
}

describe('MethodSection', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      for (const theme of ['light', 'dark'] as const) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const root = draw(fixture, { theme });
          const name = `${state} ${theme} ${String(viewport[0])}`;
          // Room above the section, its title in the heading role, then what it holds.
          expect(root.style.marginTop, name).toBe(`${String(space.x8)}px`);
          const heading = within(root).getByRole('heading', { level: 2, name: fixture.title });
          expect(heading.style.fontSize, name).toBe('20px');
          expect(heading.style.color, name).toBe(written(color[theme].text));
          const content = root.lastElementChild as HTMLElement;
          expect(content.style.marginTop, name).toBe(`${String(space.x3)}px`);
          expect(content.style.rowGap, name).toBe(`${String(space.x3)}px`);
          expect(content.children.length, name).toBe(2);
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
      expect(ALL[state].testID, state).toBe(`gallery.method-section-${kebab(state)}`);
    }
    expect(STATES.prose.anchor).toBe('money');
    expect(STATES.table.anchor).toBe('platforms');
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    setViewport(...EXPANDED);
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state]);
      // One level 2 heading, the section's own.
      expect(within(root).getAllByRole('heading')).toHaveLength(1);
    }
    // A table inside it keeps its own name.
    const table = draw(STATES.table);
    expect(within(table).getByRole('table', { name: 'Payment platforms' })).toBeDefined();
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state]);
      expect(ALL[state].testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(ALL[state].testID);
    }
  });

  it('respects reduced motion', () => {
    for (const reducedMotion of [true, false]) {
      const root = draw(STATES.prose, { reducedMotion });
      for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        expect(part.style.transform).toBe('');
        expect(part.style.transition).toBe('');
        expect(part.style.animationName).toBe('');
      }
    }
  });

  it('44-point targets', () => {
    // The section itself holds no control: its heading takes focus from code and is no Tab stop.
    const root = draw(STATES.prose);
    expect(root.querySelectorAll('[role="button"], [role="link"], a, button')).toHaveLength(0);
    expect(root.querySelectorAll('[tabindex="0"]')).toHaveLength(0);
  });

  it('130% text', () => {
    const root = draw(STATES.prose, { textScale: 1.3 });
    for (const node of root.querySelectorAll<HTMLElement>('[dir="auto"]')) {
      expect(node.style.height).toBe('');
      expect(node.style.maxHeight).toBe('');
      expect(node.style.cssText).not.toContain('line-clamp');
    }
    const heading = within(root).getByRole('heading', { level: 2 });
    expect(parseFloat(heading.style.fontSize)).toBeGreaterThan(20);
  });

  it('the heading carries the anchor and takes focus from code', () => {
    const holder = createRef<ViewInstance>();
    const root = draw({ ...STATES.prose, ref: holder });
    // The address of the page can name the section: the anchor is the id of the heading's holder.
    const named = document.getElementById(STATES.prose.anchor);
    expect(named).not.toBeNull();
    expect(root.contains(named)).toBe(true);
    expect(named?.querySelector('[role="heading"]')?.textContent).toBe(STATES.prose.title);
    // It is no stop for the Tab key, takes focus from code and draws no ring.
    expect(named?.getAttribute('tabindex')).toBe('-1');
    expect(named?.style.outlineWidth).toBe('0px');
    expect(holder.current).toBe(named);
    act(() => {
      holder.current?.focus();
    });
    expect(document.activeElement).toBe(named);
  });

  it('a section with nothing in it is its heading alone', () => {
    const root = draw({
      anchor: 'kinds',
      title: 'The kinds of row',
      children: null,
      testID: 'x.y',
    });
    expect(root.children).toHaveLength(1);
    const one = draw({
      anchor: 'kinds',
      title: 'The kinds of row',
      children: <Text role="body">One fixture sentence.</Text>,
      testID: 'x.y',
    });
    expect(one.children).toHaveLength(2);
    expect(one.querySelectorAll('img, svg, canvas')).toHaveLength(0);
  });
});
