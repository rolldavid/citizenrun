import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, radius, rule, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import * as dropZoneModule from './drop-zone';
import type { DropZoneProps } from './drop-zone';
import { GROUND, PREVIEW, STATES } from './drop-zone.fixtures';
import source from './drop-zone.tsx?raw';

const { DropZone } = dropZoneModule;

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

const STATE_NAMES = ['idle', 'active', 'longText'] as const;

const ALL: Readonly<Record<StateName, DropZoneProps>> = STATES;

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

type Drawn = { zone: HTMLElement; edge: HTMLElement; button: HTMLElement };

/** Renders one zone, in place of whatever was drawn before. */
function draw(props: DropZoneProps, options: RenderWithProvidersOptions = {}): Drawn {
  cleanup();
  renderWithProviders(<DropZone {...props} />, options);
  return {
    zone: screen.getByTestId(`${props.testID}-zone`),
    edge: screen.getByTestId(`${props.testID}-edge`),
    button: screen.getByTestId(props.testID),
  };
}

describe('DropZone', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const { zone, button } = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // A well with the card's corners that fills what holds it, its content at the middle.
          expect(zone.style.backgroundColor, name).toBe(written(color[theme].well));
          expect(zone.style.borderRadius, name).toBe(`${String(radius.card)}px`);
          expect(zone.style.flexGrow, name).toBe('1');
          expect(zone.style.alignItems, name).toBe('center');
          expect(zone.style.justifyContent, name).toBe('center');
          // The icon, the title, the helper and the button, in that order.
          const icon = zone.querySelector('svg');
          const title = within(zone).getByText(props.title);
          const helper = within(zone).getByText(props.helper);
          expect(icon, name).not.toBeNull();
          expect(title.style.fontFamily, name).toBe(typography.heading.style.fontFamily);
          expect(title.style.textAlign, name).toBe('center');
          expect(helper.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
          expect(helper.style.color, name).toBe(written(color[theme].textSecondary));
          expect(title.parentElement?.style.marginTop, name).toBe(`${String(space.x4)}px`);
          expect(helper.parentElement?.style.marginTop, name).toBe(`${String(space.x2)}px`);
          const order = [icon, title, helper, button];
          for (const [at, part] of order.entries()) {
            const next = order[at + 1];
            if (part === null || next === null || next === undefined) continue;
            expect(
              part.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING,
              name,
            ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
          }
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the three states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.idle).toMatchObject({
      title: 'Drag photos or a video here',
      helper: 'Up to 10 photos, or one video up to 60 seconds.',
      chooseLabel: 'Choose photos or a video',
      active: false,
    });
    expect(STATES.active).toMatchObject({ title: STATES.idle.title, active: true });
    expect(STATES.longText.title).toHaveLength(120);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const { button } = draw(props);
      // One control, a button named by its label; the icon is for the eye.
      expect(screen.getAllByRole('button'), state).toEqual([button]);
      expect(screen.getByRole('button', { name: props.chooseLabel }), state).toBe(button);
      expect(screen.queryAllByRole('img'), state).toHaveLength(0);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const { zone, button } = draw(props);
      expect(props.testID, state).toMatch(TEST_ID);
      expect(props.testID, state).toBe(`gallery.drop-zone-${kebab(state)}`);
      expect(button.getAttribute('data-testid'), state).toBe(props.testID);
      expect(zone.getAttribute('data-testid'), state).toBe(`${props.testID}-zone`);
    }
  });

  it('respects reduced motion', () => {
    // The edge swaps in one frame, with reduced motion or without: nothing in the zone moves.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const { zone, button } = draw(ALL[state], { reducedMotion });
        for (const part of [zone, ...zone.querySelectorAll<HTMLElement>('*')]) {
          if (button.contains(part)) continue;
          expect(part.style.transform, state).toBe('');
          expect(part.style.transition, state).toBe('');
          expect(part.style.animationName, state).toBe('');
        }
      }
    }
  });

  it('one button carries the id', () => {
    const onChoose = vi.fn();
    const { zone, button } = draw({ ...STATES.idle, onChoose });
    expect(button.getAttribute('data-testid')).toBe('gallery.drop-zone-idle');
    expect(button.getAttribute('aria-label')).toBe('Choose photos or a video');
    fireEvent.click(button);
    expect(onChoose).toHaveBeenCalledTimes(1);
    // The block is no stop of its own, and a press on it chooses nothing.
    expect(zone.getAttribute('data-testid')).toBe('gallery.drop-zone-idle-zone');
    expect(zone.getAttribute('tabindex')).toBeNull();
    expect(zone.getAttribute('role')).toBeNull();
    fireEvent.click(zone);
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(zone.querySelectorAll('[tabindex="0"], button, a')).toHaveLength(1);
  });

  it('active thickens the outline', () => {
    for (const theme of ['light', 'dark'] as const) {
      const idle = draw(STATES.idle, { theme });
      // Idle: a solid control line in the rule color, the well's corners, over the block.
      expect(idle.edge.style.borderWidth, theme).toBe(`${String(rule.control)}px`);
      expect(idle.edge.style.borderColor, theme).toBe(written(color[theme].rule));
      expect(idle.edge.style.borderStyle, theme).toBe('solid');
      expect(idle.edge.style.borderRadius, theme).toBe(`${String(radius.card)}px`);
      expect(idle.edge.style.position, theme).toBe('absolute');
      expect(window.getComputedStyle(idle.edge).pointerEvents, theme).toBe('none');
      const idleGround = idle.zone.style.backgroundColor;

      const active = draw(STATES.active, { theme });
      // A file over the page: the line is the focus width, in the text color, and still solid.
      expect(active.edge.style.borderWidth, theme).toBe(`${String(rule.focus)}px`);
      expect(active.edge.style.borderColor, theme).toBe(written(color[theme].text));
      expect(active.edge.style.borderStyle, theme).toBe('solid');
      // Nothing else changes: the same ground, and the edge takes no room in the block.
      expect(active.zone.style.backgroundColor, theme).toBe(idleGround);
      expect(active.zone.style.borderWidth, theme).toBe('');
    }
    expect(rule.focus).toBeGreaterThan(rule.control);
  });

  it('no listener', () => {
    // The caller reads the drag: the component imports no platform module and listens for nothing.
    expect(source).toContain('export function DropZone');
    expect(source).not.toMatch(/@\/platform/);
    expect(source).not.toMatch(/addEventListener|onDrop|onDragOver|onDragEnter|useEffect/);
  });
});
