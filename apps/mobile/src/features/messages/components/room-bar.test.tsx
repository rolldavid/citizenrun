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
  it('tags a discussion as public, and says what that means', () => {
    // The way to the record says nothing about who reads.
    for (const recordHref of [null, '/office/zz-example'] as const) {
      const { unmount } = renderWithProviders(
        <AudienceStrip audience="any_member_signed_in" recordHref={recordHref} gutter={0} />,
      );
      const tag = screen.getByRole('img', { name: 'Public, open to anyone signed in' });
      expect(tag.textContent).toBe('Public');
      unmount();
    }
  });

  it('is not there in a group, whose kind says who reads', () => {
    const { container } = renderWithProviders(
      <AudienceStrip audience="invited_members" recordHref={null} gutter={0} />,
    );
    expect(screen.queryByTestId('messages.audience')).toBeNull();
    expect(container.textContent).toBe('');
  });
});
