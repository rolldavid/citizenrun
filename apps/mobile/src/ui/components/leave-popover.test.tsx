import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { HostInstance } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';

import { LeavePopover } from './leave-popover';
import type { LeavePopoverProps } from './leave-popover';
import { GROUND, PREVIEW, STATES } from './leave-popover.fixtures';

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

const STATE_NAMES = ['donate', 'longDomain'] as const;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;

beforeEach(() => {
  vi.useFakeTimers();
  setViewport(1440, 900);
});

afterEach(() => {
  vi.useRealTimers();
});

/** The window and the button it stands by. */
function Anchored({ props }: { props: LeavePopoverProps }): JSX.Element {
  const anchor = useRef<HostInstance>(null);
  return (
    <>
      <View ref={anchor} testID="probe.anchor" />
      <LeavePopover {...props} anchor={anchor} />
    </>
  );
}

/** Renders one window, in place of whatever was drawn before, and gives back its root. */
function draw(props: LeavePopoverProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<Anchored props={props} />, options);
  act(() => {
    vi.advanceTimersByTime(motion.duration.fade);
  });
  return screen.getByTestId(props.testID);
}

describe('LeavePopover', () => {
  it('renders every state, on a phone as a sheet too', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const [width, height] of [
      [360, 740],
      [1440, 900],
    ] as const) {
      setViewport(width, height);
      for (const theme of ['light', 'dark'] as const) {
        for (const textScale of [1, 1.3]) {
          for (const state of STATE_NAMES) {
            const drawn = draw(STATES[state], { theme, textScale });
            expect(within(drawn).getByText(STATES[state].title)).toBeDefined();
            // The site is printed whole: it is what the sentence is about.
            expect(within(drawn).getByTestId(STATES[state].domainTestID).textContent).toBe(
              STATES[state].domain,
            );
          }
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the two states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('is a dialog named by its sentence', () => {
    const drawn = draw(STATES.donate);
    const dialog =
      drawn.getAttribute('role') === 'dialog' ? drawn : drawn.closest('[role="dialog"]');
    expect((dialog ?? within(drawn).getByRole('dialog')).getAttribute('aria-label')).toBe(
      STATES.donate.title,
    );
    for (const element of document.querySelectorAll('[role="button"], [role="link"], a')) {
      expect(element.getAttribute('data-testid') ?? '').toMatch(TEST_ID);
    }
  });

  it('"Open" is a plain link to the page as it was sent', () => {
    const drawn = draw(STATES.donate);
    const link = within(drawn).getByRole('link');
    expect(link.getAttribute('data-testid')).toBe(STATES.donate.linkTestID);
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toBe(STATES.donate.href);
    expect(link.getAttribute('target')).toBe('_blank');
    expect((link.getAttribute('rel') ?? '').split(' ').sort()).toEqual([
      'nofollow',
      'noopener',
      'noreferrer',
    ]);
    expect(link.getAttribute('aria-label')).toBe('Open, opens in your browser');
  });

  it('Cancel closes it and leads nowhere, and "Open" closes it behind the page it opened', () => {
    const onClose = vi.fn();
    const drawn = draw({ ...STATES.donate, onClose });
    const cancel = within(drawn).getByRole('button', { name: 'Cancel' });
    expect(cancel.getAttribute('data-testid')).toBe(`${STATES.donate.testID}-cancel`);
    expect(cancel.tagName).not.toBe('A');
    fireEvent.click(cancel);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(within(drawn).getByRole('link'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('Escape closes it', () => {
    const onClose = vi.fn();
    draw({ ...STATES.donate, onClose });
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closed, it draws nothing', () => {
    cleanup();
    renderWithProviders(<Anchored props={{ ...STATES.donate, open: false }} />);
    expect(screen.queryByTestId(STATES.donate.testID)).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });
});
