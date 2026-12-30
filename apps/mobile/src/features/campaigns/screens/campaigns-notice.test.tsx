import { act, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { DiscussOutcome } from '@/lib/discuss';
import { renderWithProviders } from '@/test/render';
import { setScreenFocused } from '@/test/router';
import { ToastHost } from '@/ui/components/toast';

import { fixtureCampaigns } from '../view-models/campaigns-makers.fixtures';

import { CampaignsScreen } from './campaigns-screen';

vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { useTestIsFocused, useTestNavigation } = await import('@/test/router');
  const { useEffect } = await import('react');
  return {
    ...routerModule,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
    Link: () => null,
    useFocusEffect: (effect: () => (() => void) | undefined): void => {
      const inFront = useTestIsFocused();
      useEffect(() => (inFront ? effect() : undefined), [inFront, effect]);
    },
  };
});
vi.mock('expo-constants', () => ({
  default: { expoConfig: { extra: { variant: 'development' } } },
}));
// Their main builds are no code Node reads; the module builds are.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('nothing drawn here loads an asset');
  },
}));

type Say = (outcome: DiscussOutcome, onRejoin: () => void) => void;
const heard = vi.hoisted((): { say: unknown } => ({ say: null }));
vi.mock('../view-models/use-campaigns-view-model', () => ({
  useCampaignsViewModel: ({ onDiscussAnswer }: { onDiscussAnswer: Say }) => {
    heard.say = onDiscussAnswer;
    return fixtureCampaigns();
  },
}));

it('the way back into a chat goes with the page that offered it', async () => {
  renderWithProviders(
    <ToastHost>
      <CampaignsScreen />
    </ToastHost>,
  );
  act(() => {
    (heard.say as Say)({ status: 'left_before' }, () => undefined);
  });
  expect(await screen.findByRole('button', { name: 'Rejoin chat' })).toBeTruthy();
  act(() => {
    setScreenFocused(false);
  });
  expect(screen.queryByRole('button', { name: 'Rejoin chat' })).toBeNull();
});
