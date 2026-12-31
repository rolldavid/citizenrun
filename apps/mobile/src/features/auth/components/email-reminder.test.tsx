import { fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { EmailReminder } from './email-reminder';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

it('says why, leads on and closes', () => {
  const onGo = vi.fn();
  const onClose = vi.fn();
  renderWithProviders(<EmailReminder onGo={onGo} onClose={onClose} />);
  const card = screen.getByTestId('auth.email-reminder');
  expect(card.textContent).toContain('Add an email in case you lose your passkey.');
  fireEvent.click(screen.getByRole('button', { name: 'Add email' }));
  expect(onGo).toHaveBeenCalledTimes(1);
  expect(onClose).not.toHaveBeenCalled();
  const [, close] = screen.getAllByRole('button');
  if (close === undefined) throw new Error('no way to close it');
  fireEvent.click(close);
  expect(onClose).toHaveBeenCalledTimes(1);
});
