import { SIGN_IN_CONTROLS } from '@citizenrun/shared';
import { act, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/auth/view-models/sign-in.fixtures';
import { linksFake } from '@/test/platform/links';
import { renderWithProviders, setViewport } from '@/test/render';

import { SignInScreen } from './sign-in-screen';

// The same two stand-ins as beside the screen's own test: the module builds run on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const model = vi.hoisted((): { current: unknown } => ({ current: null }));
vi.mock('@/features/auth/view-models/use-sign-in-view-model', () => ({
  useSignInViewModel: () => model.current,
}));

/** The box round the form that is still to come in: it starts unseen. */
function entering(): Element | null {
  return screen.getByTestId('auth.email-field').closest('[style*="opacity: 0"]');
}

describe('sign-in under the view the server drew', () => {
  beforeEach(() => {
    setViewport(360, 740);
    model.current = fixtures.signInMethods;
  });

  it('takes the view off once and names the screen that carries on with its presses', async () => {
    linksFake.scriptPublicHero(true);
    renderWithProviders(<SignInScreen next={null} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(linksFake.calls.filter((call) => call.op === 'removePublicHero')).toEqual([
      { op: 'removePublicHero', list: 'auth.sign-in' },
    ]);
  });

  it('draws the form where it stands, and lets it come in where no view was there', () => {
    linksFake.scriptPublicHero(true);
    const { unmount } = renderWithProviders(<SignInScreen next={null} />);
    expect(entering()).toBeNull();
    unmount();
    linksFake.scriptPublicHero(false);
    renderWithProviders(<SignInScreen next={null} />);
    expect(entering()).not.toBeNull();
  });

  it('has every control of that view', () => {
    renderWithProviders(<SignInScreen next={null} />);
    for (const id of Object.values(SIGN_IN_CONTROLS)) {
      expect(screen.queryByTestId(id), id).not.toBeNull();
    }
  });
});
