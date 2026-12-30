import { screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { personSectionFixtures } from '@/features/funding/fixtures';
import { PersonScreenView } from '@/features/profile/screens/person-screen-view';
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

it('the page comes with the words of its top and of its rows', async () => {
  await loadPersonPage();
  renderWithProviders(<PersonScreenView vm={personSectionFixtures.personTrackRecord} />);
  // On the first drawing, with nothing awaited after it.
  expect(screen.getByTestId('person.hero').textContent).toContain('In office since 2019');
  expect(screen.getByTestId('person.part-money').textContent).toContain('$4.1M raised, 2025-26');
  expect(screen.getByTestId('person.screen').textContent).not.toMatch(/\b[a-z]+:[a-z]+\./u);
});
