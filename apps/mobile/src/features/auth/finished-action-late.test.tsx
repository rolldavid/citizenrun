import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import {
  pendingActionResult,
  resetPendingAction,
  setPendingActionResult,
} from '@/lib/pending-action';
import { renderWithProviders } from '@/test/render';
import { ToastHost, hideToast } from '@/ui/components/toast';

import { FinishedActionSlot } from './screens/finished-action-slot';

vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));
// The words of the toast, which the server no longer has.
vi.mock('./screens/finished-action-toast', () => {
  throw new Error('Loading module failed.');
});

const ACTION = {
  kind: 'follow_office',
  officeId: '01890000-0000-7000-8000-000000009901',
  slug: 'wren-county-clerk',
} as const;

afterEach(() => {
  act(() => {
    hideToast('auth.action-unfinished');
  });
  resetPendingAction();
});

it('a press that failed is said without the code of its words, and offered again', async () => {
  const onRetry = vi.fn();
  renderWithProviders(
    <ToastHost>
      <FinishedActionSlot />
    </ToastHost>,
  );
  act(() => {
    setPendingActionResult({
      action: ACTION,
      status: 'failed',
      errorCode: 'unavailable',
      onRetry,
      onDismiss: () => {
        setPendingActionResult(null);
      },
    });
  });
  fireEvent.click(await screen.findByTestId('auth.action-unfinished-retry'));
  expect(onRetry).toHaveBeenCalledTimes(1);
  expect(pendingActionResult()).toBeNull();
});

it('a press that is done needs no words', async () => {
  renderWithProviders(
    <ToastHost>
      <FinishedActionSlot />
    </ToastHost>,
  );
  act(() => {
    setPendingActionResult({
      action: ACTION,
      status: 'done',
      errorCode: null,
      onRetry: () => undefined,
      onDismiss: () => {
        setPendingActionResult(null);
      },
    });
  });
  await waitFor(() => {
    expect(pendingActionResult()).toBeNull();
  });
  expect(screen.queryByTestId('auth.action-unfinished')).toBeNull();
});
