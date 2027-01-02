import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/settings/view-models/settings.fixtures';
import { renderWithProviders, setViewport } from '@/test/render';

import { SettingsScreenView } from './settings-screen';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
// The code of the questions never comes, as on a train without a connection.
vi.mock('../components/settings-questions', () => {
  throw new Error('Loading module failed');
});

const closed = { open: false, busy: null, isFailed: false } as const;
const ways = () => ({ onClose: vi.fn(), onKeep: vi.fn(), onLeave: vi.fn() });

function draw(signsOut: boolean) {
  const signOut = ways();
  const onRemoveChats = vi.fn();
  const { data } = fixtures.settingsDefault;
  const keepFirst = {
    signOut: { ...closed, ...signOut, open: signsOut },
    remove: { ...closed, ...ways() },
    onAskRemove: null,
    isKept: false,
  };
  setViewport(390, 844);
  renderWithProviders(
    <SettingsScreenView
      vm={{ ...fixtures.settingsDefault, data: { ...data, onRemoveChats, keepFirst } }}
    />,
  );
  return { signOut, onRemoveChats };
}

afterEach(cleanup);

describe('the settings list without the code of its questions', () => {
  it('holds nobody back who logs out', async () => {
    const { signOut } = draw(true);
    await vi.waitFor(() => {
      expect(signOut.onLeave).toHaveBeenCalledOnce();
    });
  });

  it('removes no private chats without a yes', async () => {
    const { signOut, onRemoveChats } = draw(false);
    fireEvent.click(screen.getByTestId('settings.remove-chats'));
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(screen.queryByTestId('settings.remove-chats-dialog')).toBeNull();
    expect(onRemoveChats).not.toHaveBeenCalled();
    expect(signOut.onLeave).not.toHaveBeenCalled();
  });
});
