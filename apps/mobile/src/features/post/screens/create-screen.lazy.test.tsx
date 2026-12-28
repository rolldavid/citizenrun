import { act, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/post/view-models/create.fixtures';
import { markNavigationReady } from '@/lib/navigation';
import { renderWithProviders, setViewport } from '@/test/render';
import { ToastHost } from '@/ui/components/toast';

import { CreateScreenView } from './create-screen';

// The fetch of the studio, held by the test until it lets it go.
const fetching = vi.hoisted(() => {
  let arrive = (): void => undefined;
  const waiting = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  return {
    waiting,
    arrive: (): void => {
      arrive();
    },
  };
});
vi.mock('@/features/post/components/studio/create-studio', async (importOriginal) => {
  const studio = await importOriginal();
  await fetching.waiting;
  return studio;
});
// The image library does not load in this environment: this stands in for the view a photo is
// drawn with.
vi.mock('expo-image', () => ({
  Image: (props: Record<string, unknown>): ReactElement =>
    createElement('div', { 'data-photo': props['recyclingKey'] }),
}));
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { TestLink, useTestIsFocused, useTestNavigation } = await import('@/test/router');
  return {
    ...routerModule,
    Link: TestLink,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
  };
});
// react-native-safe-area-context 5.11.1 and react-native-svg 15.16.0 name their CommonJS builds as
// `main`, which load the phone files; the module builds are the ones that run on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

beforeAll(() => {
  markNavigationReady();
});

describe('the dialog of Create before its studio has arrived', () => {
  // One case: the studio is kept for the life of the app once it is here.
  it('keeps the focus in the dialog when the studio takes the place of the loading blocks', async () => {
    setViewport(1440, 900);
    renderWithProviders(
      <ToastHost>
        <CreateScreenView vm={fixtures.createStartDialog} />
      </ToastHost>,
    );
    expect(screen.getByTestId('post.studio-waiting')).toBeTruthy();
    // The frame itself has it: a button would open its tooltip.
    const waiting = screen.getByTestId('post.studio-waiting');
    expect(document.activeElement).toBe(waiting);

    act(() => {
      fetching.arrive();
    });
    await screen.findByTestId('post.studio', {}, { timeout: 20_000 });
    expect(waiting.isConnected).toBe(false);
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId('post.studio'));
    });
  }, 30_000);
});
