import { screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { AudienceStrip } from './room-bar';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));
vi.mock('expo-image', () => ({ Image: (): ReactElement => <div /> }));

describe('AudienceStrip', () => {
  it.each([
    ['any_member_signed_in', 'Anyone signed in can join.'],
    ['invited_members', 'Only the people in this group can read it.'],
  ] as const)('says who reads as the room itself says it (%s)', async (audience, words) => {
    // The way to the record says nothing about who reads.
    for (const recordHref of [null, '/office/zz-example'] as const) {
      const { unmount } = renderWithProviders(
        <AudienceStrip audience={audience} recordHref={recordHref} gutter={0} />,
      );
      expect((await screen.findByTestId('messages.audience')).textContent).toContain(words);
      unmount();
    }
  });
});
