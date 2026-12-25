import { render } from '@testing-library/react';
import { useTranslation } from 'react-i18next';
import { expect, it, vi } from 'vitest';

import RootLayout from '../../app/_layout';

vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  return { ...routerModule, useRouter: () => routerModule.router, useSegments: (): string[] => [] };
});
// The root layout reaches the router's route files through the bundler, which is not here.
vi.mock('expo-router/_ctx', () => ({ ctx: (): undefined => undefined }));
vi.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: () => Promise.resolve(),
  hideAsync: () => Promise.resolve(),
}));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('this test loads no asset');
  },
}));

const words: string[] = [];

// The root's own values hold words: the announcement bar's come through the root view-model.
vi.mock('@/features/system', async (original) => ({
  ...(await original<object>()),
  useRootViewModel: function useRootViewModel(): never {
    const { t } = useTranslation('nudges');
    words.push(t('button'));
    throw new Error('this test draws no screen');
  },
}));

it('the first render of the root has its words, before any provider is drawn', () => {
  const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  expect(() => render(<RootLayout />)).toThrow('this test draws no screen');
  expect(warnings.mock.calls.flat().join(' ')).not.toContain('i18next instance');
  expect(words[0]).toBe('Get the app');
  warnings.mockRestore();
  errors.mockRestore();
});
