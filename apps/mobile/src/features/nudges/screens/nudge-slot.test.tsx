import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import type { InlineNudgeId, NudgeViewModel } from '../view-models/nudge.types';

import * as fixtures from './__fixtures__/nudges.fixtures';
import { NudgeSlotView } from './nudge-slot';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// An interface icon and the code load no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing here loads an asset');
  },
}));

/** The four inline nudges: the fixture of each, its id on the page and its sentence. */
const INLINE: readonly [InlineNudgeId, NudgeViewModel, string][] = [
  ['after_run', fixtures.nudgeAfterRun.nudge, 'Get deadline alerts on your phone.'],
  ['after_follow_office', fixtures.nudgeAfterFollowOffice.nudge, 'Hear the moment someone files.'],
  ['messages_inbox', fixtures.nudgeMessagesInbox.nudge, 'Get replies the moment they arrive.'],
  ['activity_empty', fixtures.nudgeActivityEmpty.nudge, 'Turn on alerts in the app.'],
];

/** The roles a person presses, types in or picks: each control of one needs a name. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

/** Renders one slot, in place of whatever was drawn before, and gives back what holds it. */
function draw(vm: NudgeViewModel): HTMLElement {
  cleanup();
  return renderWithProviders(<NudgeSlotView vm={vm} />).container;
}

/** What the providers alone leave on the page: the measure of "nothing". */
function nothing(): string {
  cleanup();
  return renderWithProviders(<></>).container.innerHTML;
}

function present(vm: NudgeViewModel): NonNullable<NudgeViewModel> {
  if (vm === null) {
    throw new Error('the fixture holds no nudge');
  }
  return vm;
}

describe('NudgeSlotView', () => {
  it('renders each nudge fixture', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const [id, vm, text] of INLINE) {
      expect(present(vm).id, id).toBe(id);
      draw(vm);
      const row = screen.getByTestId(`nudge.${id}`);
      expect(within(row).getByText(text), id).toBeDefined();
      const button = within(row).getByRole('button', { name: 'Get the app' });
      expect(button.getAttribute('data-testid'), id).toBe(`nudge.${id}-button`);
      const close = within(row).getByRole('button', { name: 'Close' });
      expect(close.getAttribute('data-testid'), id).toBe('nudge.dismiss');
      expect(within(row).getAllByRole('button'), id).toHaveLength(2);
      // Closed, its popover is not on the page.
      expect(screen.queryByTestId(`nudge.${id}-qr`), id).toBeNull();
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('renders every fixture with named controls', () => {
    for (const [name, specimen] of Object.entries(fixtures)) {
      draw(specimen.nudge);
      // A fixture with a nudge draws its button and its close button; one without draws neither.
      expect(screen.queryAllByRole('button'), name).toHaveLength(specimen.nudge === null ? 0 : 2);
      for (const role of CONTROL_ROLES) {
        expect(screen.queryAllByRole(role, { name: /\S/ }), `${name}: ${role}`).toHaveLength(
          screen.queryAllByRole(role).length,
        );
      }
    }
  });

  it('an empty slot keeps no height', () => {
    const empty = nothing();
    expect(draw(null).innerHTML).toBe(empty);
    // The footer and the card are not this slot's to draw, and nothing follows a post any more.
    const afterRun = present(fixtures.nudgeAfterRun.nudge);
    expect(draw({ ...afterRun, id: 'public_page' }).innerHTML).toBe(empty);
    expect(draw({ ...afterRun, id: 'right_rail' }).innerHTML).toBe(empty);
    expect(draw({ ...afterRun, id: 'after_post' }).innerHTML).toBe(empty);
    // And a nudge that leaves takes its place with it.
    const view = renderWithProviders(<NudgeSlotView vm={afterRun} />);
    expect(screen.getByTestId('nudge.after_run')).toBeDefined();
    view.rerender(<NudgeSlotView vm={null} />);
    expect(view.container.innerHTML).toBe(empty);
  });

  it('press and dismiss call back', () => {
    const onPress = vi.fn();
    const onDismiss = vi.fn();
    draw({ ...present(fixtures.nudgeAfterRun.nudge), onPress, onDismiss });
    fireEvent.click(screen.getByTestId('nudge.after_run-button'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('nudge.dismiss'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('stays in the flow', () => {
    const container = draw(fixtures.nudgeAfterRun.nudge);
    const row = screen.getByTestId('nudge.after_run');
    // From the nudge up to what holds the slot, nothing is taken out of the layout.
    for (
      let element: HTMLElement | null = row;
      element !== null && element !== container;
      element = element.parentElement
    ) {
      expect(['absolute', 'fixed', 'sticky']).not.toContain(getComputedStyle(element).position);
      expect(['absolute', 'fixed', 'sticky']).not.toContain(element.style.position);
    }
    // The slot is one box directly in its parent, holding the nudge.
    const slot = row.parentElement;
    expect(slot?.parentElement?.contains(row)).toBe(true);
    expect(slot?.children).toHaveLength(1);
  });

  it('the QR popover stands by the nudge', async () => {
    draw(fixtures.nudgeQrOpen.nudge);
    const popover = screen.getByTestId('nudge.after_run-qr');
    expect(popover.getAttribute('role')).toBe('dialog');
    expect(await within(popover).findByRole('img')).toBeDefined();
    // The nudge stays where it was, under its popover.
    expect(screen.getByTestId('nudge.after_run')).toBeDefined();
  });
});
