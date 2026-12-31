import { cleanup, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { AvatarPhoto } from '@/ui/components/avatar';

import { renderWithProviders } from './render';

// react-native-svg and react-native-safe-area-context name their CommonJS build as `main`, which loads
// the phone's React Native; the module builds are the ones that run on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: () => null,
}));

const PHOTO = { key: 'photo', url: 'https://photos.example.test/photo.webp' };

// The photo's view loads on demand. A test that does not stand in for the library itself draws photos
// before and after it has loaded, whichever comes first on a slow machine.
it('a photo is drawn before and after the image library has loaded', async () => {
  const drawn = (): number => document.querySelectorAll('[data-stand-in="photo"]').length;
  renderWithProviders(<AvatarPhoto image={PHOTO} />);
  await waitFor(() => {
    expect(drawn()).toBe(1);
  });
  cleanup();
  renderWithProviders(<AvatarPhoto image={PHOTO} />);
  expect(drawn()).toBe(1);
});
