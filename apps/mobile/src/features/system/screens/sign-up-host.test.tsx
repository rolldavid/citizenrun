import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { markNavigationReady, resetNavigationState, trackCurrentPath } from '@/lib/navigation';
import { askForAccount, resetPendingAction, takePendingAction } from '@/lib/pending-action';
import { resetSessionPresence, setSessionPresence } from '@/lib/session-state';
import { resetSignUpRequest, signUpRequest } from '@/lib/sign-up-request';
import { linksFake } from '@/test/platform/links';
import { renderWithProviders } from '@/test/render';
import { resetRouterMock, setRoute } from '@/test/router-mock';
import { Button } from '@/ui/components/button';
import { ToastHost, hideToast } from '@/ui/components/toast';

import { SignUpHost } from './sign-up-host';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const FILE = 'https://app.example.test/_expo/static/js/web/sign-up-prompt-0123456789abcdef.js';
const code = vi.hoisted(() => ({ tries: 0, missing: true }));

// The code of the prompt, which the server may no longer have.
vi.mock('@/lib/on-demand', async (importOriginal) => {
  const actual = await importOriginal<{ onDemand: (fetch: () => Promise<unknown>) => unknown }>();
  return {
    ...actual,
    onDemand: (fetchParts: () => Promise<unknown>) =>
      actual.onDemand(() => {
        code.tries += 1;
        return code.missing
          ? Promise.reject(new Error(`Loading module ${FILE} failed.\n(error: ${FILE})`))
          : fetchParts();
      }),
  };
});

const PAGE = '/office/wren-county-clerk';

beforeEach(() => {
  code.missing = true;
  code.tries = 0;
  markNavigationReady();
  setRoute(PAGE);
  trackCurrentPath(PAGE);
  setSessionPresence('absent');
});

afterEach(() => {
  act(() => {
    hideToast('signup.failed');
  });
  resetSignUpRequest();
  takePendingAction();
  resetPendingAction();
  resetSessionPresence();
  resetNavigationState();
  resetRouterMock();
});

function draw(): HTMLElement {
  renderWithProviders(
    <ToastHost>
      <Button
        variant="primary"
        label="Press"
        testID="probe.press"
        onPress={() => {
          askForAccount(
            { kind: 'run', officeId: 'o1', slug: 'wren-county-clerk' },
            { subject: null },
          );
        }}
      />
      <SignUpHost onPost={vi.fn()} />
    </ToastHost>,
  );
  return screen.getByTestId('probe.press');
}

function reloads(): unknown[] {
  return linksFake.calls.filter((call) => call.op === 'reloadOnce');
}

it("says that the prompt's code did not arrive, and the page and the next press still work", async () => {
  const button = draw();
  fireEvent.click(button);
  expect(await screen.findByTestId('signup.failed')).toBeDefined();
  expect(signUpRequest()).toBeNull();
  expect(screen.queryByTestId('signup.prompt')).toBeNull();
  expect(reloads()).toEqual([]);
  expect(code.tries).toBe(1);

  code.missing = false;
  fireEvent.click(screen.getByTestId('signup.failed-retry'));
  expect(await screen.findByTestId('signup.prompt', {}, { timeout: 5000 })).toBeDefined();
  expect(code.tries).toBe(2);
});
