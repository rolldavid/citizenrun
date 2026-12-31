import { fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import type * as WebIndex from './index.web';
import type { Auth, GoogleSignInButtonProps } from './types';

const env = vi.hoisted(() => ({
  googleWebClientId: null as string | null,
  appleServicesId: null as string | null,
}));

vi.mock('@/lib/env', () => ({ getAppEnv: () => env }));
// The button's mark is drawn with the module builds, as on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

// The tests of the app stand a fake in for this module; here it is itself.
let auth: Auth;
beforeAll(async () => {
  auth = (await vi.importActual<typeof WebIndex>('./index.web')).auth;
});

const SENT = { nonceHash: 'fixture-hash', state: 'fixture-state' };
const TOKEN = `head.${btoa(JSON.stringify({ nonce: SENT.nonceHash })).replace(/=+$/, '')}.signature`;
const ANSWER = `#id_token=${TOKEN}&state=${SENT.state}`;

const onStart = vi.fn<() => void>();

function googleProps(overrides: Partial<GoogleSignInButtonProps> = {}): GoogleSignInButtonProps {
  return {
    nonceHash: 'h1',
    appearance: {
      appleStyle: 'black',
      googleTheme: 'outline',
      googleShape: 'rectangular',
      googleSize: 'large',
      width: 320,
      height: 52,
    },
    disabled: false,
    onStart,
    onResult: () => undefined,
    testID: 'auth.fixture-google',
    accessibilityLabel: 'fixture-google-label',
    ...overrides,
  };
}

/** What a page of this document that is left and shown again does. */
function showAgain(persisted: boolean): void {
  window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));
}

beforeEach(() => {
  onStart.mockReset();
  env.googleWebClientId = null;
  env.appleServicesId = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  Reflect.deleteProperty(window, '__googleReturn');
});

describe('what the web offers', () => {
  it('is Google where the build has its id, and never Apple', async () => {
    env.appleServicesId = 'svc.example.test';
    expect(await auth.prepare()).toEqual({ apple: false, google: false });
    expect(auth.room(52)).toEqual({ apple: 0, google: 0 });
    env.googleWebClientId = 'fixture-web.apps.googleusercontent.com';
    expect(await auth.prepare()).toEqual({ apple: false, google: true });
    expect(auth.room(52)).toEqual({ apple: 0, google: 52 });
  });

  it('puts no script and no frame of anybody in the page', async () => {
    env.appleServicesId = 'svc.example.test';
    env.googleWebClientId = 'fixture-web.apps.googleusercontent.com';
    const append = vi.spyOn(document.head, 'appendChild');
    await auth.prepare();
    renderWithProviders(<auth.GoogleSignInButton {...googleProps()} />);
    fireEvent.click(screen.getByTestId('auth.fixture-google'));
    expect(append).not.toHaveBeenCalled();
    expect(document.querySelectorAll('script, iframe')).toHaveLength(0);
    expect([auth.hasScripts(), auth.leaveScripts()]).toEqual([false, false]);
    append.mockRestore();
  });
});

describe('the Google button', () => {
  it('has its name and says that it was pressed, unless it is disabled', () => {
    const { rerender } = renderWithProviders(<auth.GoogleSignInButton {...googleProps()} />);
    const button = screen.getByRole('button', { name: 'fixture-google-label' });
    expect(button.querySelectorAll('svg path')).toHaveLength(4);
    fireEvent.click(button);
    expect(onStart).toHaveBeenCalledTimes(1);
    rerender(<auth.GoogleSignInButton {...googleProps({ disabled: true })} />);
    fireEvent.click(screen.getByTestId('auth.fixture-google'));
    expect(onStart).toHaveBeenCalledTimes(1);
  });
});

describe('openGoogle', () => {
  it("leaves for Google's page, and hears when the browser shows this one again as it was", () => {
    env.googleWebClientId = 'fixture-web.apps.googleusercontent.com';
    const assign = vi.fn<(url: string) => void>();
    vi.stubGlobal('location', { origin: 'https://app.example.test', assign });
    const onBack = vi.fn();
    auth.openGoogle?.(SENT, onBack);
    expect(assign).toHaveBeenCalledTimes(1);
    const url = new URL(assign.mock.calls[0]?.[0] ?? '');
    expect(url.host).toBe('accounts.google.com');
    expect(url.searchParams.get('client_id')).toBe(env.googleWebClientId);
    showAgain(false);
    expect(onBack).not.toHaveBeenCalled();
    showAgain(true);
    showAgain(true);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('goes nowhere without a client id', () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { origin: 'https://app.example.test', assign });
    const onBack = vi.fn();
    auth.openGoogle?.(SENT, onBack);
    expect(assign).not.toHaveBeenCalled();
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('takeGoogleReturn', () => {
  it("takes what the page's first script held, once", () => {
    Reflect.set(window, '__googleReturn', ANSWER);
    expect(auth.takeGoogleReturn(SENT)).toEqual({ kind: 'token', idToken: TOKEN });
    expect(Reflect.get(window, '__googleReturn')).toBeUndefined();
    expect(auth.takeGoogleReturn(SENT)).toBeNull();
  });

  it('cleans the address itself where no server has written that script', () => {
    window.history.replaceState(null, '', `/sign-in/google${ANSWER}`);
    expect(auth.takeGoogleReturn(SENT)).toEqual({ kind: 'token', idToken: TOKEN });
    expect(window.location.href).toMatch(/\/sign-in\/google$/);
  });

  it('checks the state and the nonce of what it was opened with', () => {
    Reflect.set(window, '__googleReturn', ANSWER);
    expect(auth.takeGoogleReturn({ ...SENT, state: 'other' })).toEqual({
      kind: 'failed',
      code: 'auth.state_mismatch',
    });
    Reflect.set(window, '__googleReturn', ANSWER);
    expect(auth.takeGoogleReturn({ ...SENT, nonceHash: 'other' })).toEqual({
      kind: 'failed',
      code: 'auth.state_mismatch',
    });
  });

  it('is nothing on any other page, whatever its address says', () => {
    window.history.replaceState(null, '', `/sign-in${ANSWER}`);
    expect(auth.takeGoogleReturn(SENT)).toBeNull();
    expect(window.location.hash).toBe(ANSWER);
  });
});
