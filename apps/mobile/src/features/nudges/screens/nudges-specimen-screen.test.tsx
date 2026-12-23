import { cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import { size } from '@/ui/tokens';

import * as fixtures from './__fixtures__/nudges.fixtures';
import { NudgesSpecimenScreenView } from './nudges-specimen-screen';
import type { NudgesSpecimen } from './nudges-specimen-screen';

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
// An interface icon and the code load no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing here loads an asset');
  },
}));

const FIXTURES: Readonly<Record<string, NudgesSpecimen>> = fixtures;

const NAMES = [
  'nudgeAfterRun',
  'nudgeAfterFollowOffice',
  'nudgeMessagesInbox',
  'nudgeAfterPost',
  'nudgeActivityEmpty',
  'nudgePublicPage',
  'nudgeRightRail',
  'nudgeHeldByBar',
  'nudgeDismissed',
  'nudgeQrOpen',
  'nudgePhoneBrowser',
  'getAppBarShowing',
  'getAppBarQrOpen',
  'getAppBarNarrow',
  'getAppBarReservedSlot',
] as const;

/** The id each popover takes from the piece that opens it. */
const POPOVER_OF: Readonly<Partial<Record<(typeof NAMES)[number], string>>> = {
  nudgeQrOpen: 'nudge.after_run-qr',
  getAppBarQrOpen: 'appbar.qr',
};

const POPOVER_IDS = ['nudge.after_run-qr', 'appbar.qr', 'nudge.right_rail-qr', 'public.qr'];

/** An id as the pieces write them: a namespace, a dot and a name that may be a nudge's own id. */
const TEST_ID = /^[a-z0-9-]+\.[a-z0-9_-]+$/;

function draw(vm: NudgesSpecimen): HTMLElement {
  cleanup();
  renderWithProviders(<NudgesSpecimenScreenView vm={vm} />);
  return screen.getByTestId('nudges.specimen');
}

describe('NudgesSpecimenScreenView', () => {
  it('renders every fixture', async () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    expect(Object.keys(FIXTURES).sort()).toEqual([...NAMES].sort());
    for (const viewport of [
      [360, 740],
      [1440, 900],
    ] as const) {
      setViewport(viewport[0], viewport[1]);
      for (const name of NAMES) {
        const vm = FIXTURES[name];
        if (vm === undefined) throw new Error(`no fixture ${name}`);
        const said = `${name} ${String(viewport[0])}`;
        draw(vm);
        // Everything a person can press has a name and an id, wherever the page draws it.
        const controls = [
          ...document.body.querySelectorAll<HTMLElement>('[role="button"], [role="link"], a'),
        ];
        for (const control of controls) {
          expect(control.getAttribute('data-testid') ?? '', said).toMatch(TEST_ID);
          expect(
            control.getAttribute('aria-label') ?? control.textContent,
            `${said} ${control.getAttribute('data-testid') ?? ''}`,
          ).not.toBe('');
        }
        // No two elements share an id.
        const ids = [...document.body.querySelectorAll('[data-testid]')].map((element) =>
          element.getAttribute('data-testid'),
        );
        expect(new Set(ids).size, said).toBe(ids.length);

        // Each piece is there exactly when its fixture holds it.
        expect(screen.queryByTestId('appbar.bar') !== null, said).toBe(vm.bar?.showing === true);
        expect(screen.queryByTestId('appbar.reserved') !== null, said).toBe(
          vm.bar !== null && !vm.bar.showing && vm.bar.reserveSlot,
        );
        expect(screen.queryByTestId('nudge.dismiss') !== null, said).toBe(vm.nudge !== null);
        expect(screen.queryByTestId('nudge.right_rail') !== null, said).toBe(vm.card !== null);
        expect(screen.queryByTestId('public.footer') !== null, said).toBe(vm.footer !== null);
        expect(controls, said).toHaveLength(
          (vm.bar?.showing === true ? 2 : 0) +
            (vm.nudge === null ? 0 : 2) +
            (vm.card === null ? 0 : 1) +
            (vm.footer === null ? 0 : 2),
        );

        // One popover at most, the one its fixture opens, with the code drawn in it.
        const open = POPOVER_OF[name];
        for (const id of POPOVER_IDS) {
          expect(screen.queryByTestId(id) !== null, `${said} ${id}`).toBe(id === open);
        }
        if (open !== undefined) {
          const code = await within(screen.getByTestId(open)).findByRole('img');
          expect(code.querySelector('svg')?.getAttribute('viewBox'), said).toBe('0 0 41 41');
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the card stands at the width of the right column', () => {
    setViewport(1440, 900);
    draw(fixtures.nudgeRightRail);
    let column: HTMLElement | null = screen.getByTestId('nudge.right_rail');
    while (column !== null && column.style.width !== `${String(size.rightColumn)}px`) {
      column = column.parentElement;
    }
    expect(column).not.toBeNull();
    expect(column?.style.maxWidth).toBe('100%');
  });

  it('the footer is the screen’s footer, outside what scrolls', () => {
    setViewport(360, 740);
    const root = draw(fixtures.nudgePublicPage);
    const footer = within(root).getByTestId('public.footer');
    expect(within(footer).getByTestId('public.sign-up').getAttribute('href')).toBe(
      '/sign-in?next=%2Foffice%2Fwren-county-clerk',
    );
    // With no footer in the fixture, the screen draws none.
    expect(within(draw(fixtures.nudgeAfterRun)).queryByTestId('public.footer')).toBeNull();
  });

  it('the bar stands above the screen’s column, across the frame', () => {
    setViewport(1440, 900);
    for (const [vm, id] of [
      [fixtures.getAppBarShowing, 'appbar.bar'],
      [fixtures.getAppBarQrOpen, 'appbar.bar'],
      [fixtures.getAppBarReservedSlot, 'appbar.reserved'],
    ] as const) {
      const column = draw(vm);
      const bar = screen.getByTestId(id);
      // Inside the column a wide window would cut the bar's line short, as a narrow one does.
      expect(column.contains(bar), id).toBe(false);
      expect(bar.compareDocumentPosition(column) & Node.DOCUMENT_POSITION_FOLLOWING, id).not.toBe(
        0,
      );
    }
    setViewport(360, 740);
  });
});
