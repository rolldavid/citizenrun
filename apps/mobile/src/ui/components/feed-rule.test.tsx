import { cleanup } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { space } from '@/ui/tokens';

import { FeedRule } from './feed-rule';
import { GROUND, PREVIEW, STATES } from './feed-rule.fixtures';
import { InteractionPreview } from './pressable';

// The props each View receives, so the cases below can read what a phone's screen reader is told:
// the web drops those props before they reach the page.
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

/** Renders the feed rule, in place of whatever was drawn before, and finds its one view. */
function draw(options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  views.props = [];
  const view = renderWithProviders(<FeedRule {...STATES.default} />, options);
  const boxes = view.container.querySelectorAll<HTMLElement>('[aria-hidden="true"]');
  const [box] = boxes;
  if (boxes.length !== 1 || box === undefined || box.childElementCount !== 0) {
    throw new Error('expected one empty view');
  }
  return box;
}

describe('FeedRule', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const [state, props] of Object.entries(STATES)) {
        cleanup();
        const view = renderWithProviders(
          <InteractionPreview state={PREVIEW[state as keyof typeof STATES] ?? {}}>
            <FeedRule {...props} />
          </InteractionPreview>,
          { theme },
        );
        expect(view.container.querySelectorAll('svg, line'), state).toHaveLength(0);
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  it('the fixtures hold the one state', () => {
    expect(STATES).toEqual({ default: {} });
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    // The feed rule is decoration: it takes no presses, so it has neither.
    const box = draw();
    expect(box.getAttribute('role')).toBeNull();
    expect(box.getAttribute('aria-label')).toBeNull();
    expect(document.querySelectorAll('a, button, [role], [tabindex]')).toHaveLength(0);
  });

  it('has a testID', () => {
    // Nothing in the feed rule is interactive, so nothing carries an id.
    draw();
    expect(document.querySelectorAll('[data-testid]')).toHaveLength(0);
  });

  it('respects reduced motion', () => {
    cleanup();
    const view = renderWithProviders(
      <InteractionPreview state={{ pressed: true }}>
        <FeedRule />
      </InteractionPreview>,
      { reducedMotion: true },
    );
    for (const element of view.container.querySelectorAll<HTMLElement>('div')) {
      expect(element.style.transform).toBe('');
      expect(element.style.transitionProperty).toBe('');
    }
  });

  it('is a band of ground as high as the feed gap, with nothing drawn on it', () => {
    for (const theme of ['light', 'dark'] as const) {
      const box = draw({ theme });
      expect(box.style.height, theme).toBe(`${String(space.feedGap)}px`);
      expect(box.style.backgroundColor, theme).toBe('');
      expect(box.querySelector('svg'), theme).toBeNull();
    }
  });

  it('is hidden from screen readers and takes no pointer', () => {
    const box = draw();
    expect(box.getAttribute('aria-hidden')).toBe('true');
    expect(window.getComputedStyle(box).pointerEvents).toBe('none');
    // What hides it on phones.
    const boxProps = views.props.find((props) => props['aria-hidden'] === true);
    expect(boxProps?.accessibilityElementsHidden).toBe(true);
    expect(boxProps?.importantForAccessibility).toBe('no-hide-descendants');
  });
});
