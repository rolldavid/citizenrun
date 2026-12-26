import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { personSectionFixtures } from '@/features/funding/fixtures';
import { TrackRecordBlock } from '@/features/track-record';
import { renderWithProviders } from '@/test/render';

import { loadPersonPage } from './person-page-loader';

// The main entries of these packages are CommonJS and load the phone's files; the module builds run on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

it('the page comes with the words of the two figures over its tabs', async () => {
  const vm = personSectionFixtures.personTrackRecord;
  if (vm.status !== 'ready') throw new Error('the personTrackRecord fixture is ready');
  await loadPersonPage();
  renderWithProviders(
    <TrackRecordBlock
      row={vm.data.person}
      name="Carol Wynn"
      ctx={{ locale: 'en', now: new Date('2026-11-06T12:00:00.000Z') }}
      form="card"
      testID="figures"
    />,
  );
  // On the first drawing, with nothing awaited after it.
  expect(screen.getByTestId('figures').textContent).not.toBe('');
});
