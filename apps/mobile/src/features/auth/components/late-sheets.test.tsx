import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/auth/view-models/reauth.fixtures';
import { renderWithProviders } from '@/test/render';
import type * as Toast from '@/ui/components/toast';

import { ReauthLayer } from './late-sheets';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const code = vi.hoisted(() => ({ isLost: true }));
vi.mock('./sheets', async (importOriginal) => {
  if (code.isLost) throw new Error('the code did not arrive');
  return importOriginal();
});
const toasts = vi.hoisted(() => ({ show: vi.fn<typeof Toast.showToast>() }));
vi.mock('@/ui/components/toast', async (importOriginal) => ({
  ...(await importOriginal<typeof Toast>()),
  showToast: toasts.show,
}));

afterEach(cleanup);

describe('a sheet that comes with the press', () => {
  it('closes and says so where its code does not arrive, and is there at the next press', async () => {
    const onClose = vi.fn();
    const vm = { ...fixtures.reauthMethods, onClose };
    const view = renderWithProviders(<ReauthLayer vm={{ ...vm, open: false }} />);
    expect(toasts.show).not.toHaveBeenCalled();
    view.rerender(<ReauthLayer vm={{ ...vm, open: true }} />);
    await vi.waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(toasts.show).toHaveBeenCalledWith(expect.objectContaining({ kind: 'error' }));
    view.rerender(<ReauthLayer vm={{ ...vm, open: false }} />);
    code.isLost = false;
    await act(async () => {
      view.rerender(<ReauthLayer vm={{ ...vm, open: true }} />);
      await Promise.resolve();
    });
    expect(await screen.findByTestId('auth.reauth-sheet')).not.toBeNull();
  });
});
