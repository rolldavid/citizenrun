import { BRAND } from '@citizenrun/shared';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { signInMethods } from '@/features/auth/view-models/sign-in.fixtures';
import * as fixtures from '@/features/auth/view-models/welcome.fixtures';
import { renderWithProviders } from '@/test/render';

import { SignInScreenView } from './sign-in-screen';
import { WelcomeScreen, WelcomeScreenView } from './welcome-screen';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
const signIn = vi.hoisted(() => ({ next: vi.fn<(next: string | null) => void>() }));
vi.mock('./sign-in-screen', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  SignInScreen: ({ next }: { next: string | null }): null => {
    signIn.next(next);
    return null;
  },
}));

describe('WelcomeScreen', () => {
  it('is the first screen of sign-in, not a page before it', () => {
    expect(WelcomeScreenView).toBe(SignInScreenView);
    expect(fixtures.welcomeDefault).toBe(signInMethods);
    renderWithProviders(<WelcomeScreenView vm={fixtures.welcomeDefault} />);
    expect(screen.getAllByRole('heading', { level: 1 }).map((node) => node.textContent)).toEqual([
      'Sign up or sign in',
    ]);
    expect(screen.getByRole('img', { name: BRAND.displayName })).toBeTruthy();
    expect(screen.getByTestId('auth.passkey-button')).toBeTruthy();
  });

  it('keeps the page to return to', () => {
    renderWithProviders(<WelcomeScreen next="/explore" />);
    expect(signIn.next).toHaveBeenLastCalledWith('/explore');
  });
});
