// The setup file of dom:mobile (PM-test-seam). The mocks are written here, not in a module this file
// imports, so Vitest registers them before any test file loads.
// First, so the stub exists before react-native-web and Reanimated read it at import.
import './match-media';

import {
  loadCalendarWords,
  loadMessageCatalogs,
  loadOfficePageWords,
  loadRecordCatalogs,
  loadShareCatalogs,
} from '@citizenrun/shared';
import { cleanup } from '@testing-library/react';
import { createElement } from 'react';
import { afterAll, afterEach, beforeEach, vi } from 'vitest';

import { resetSystemState } from '@/features/system/data/system-state';
import { resetSessionPresence } from '@/lib/session-state';
import { gesturePartsSettled } from '@/ui/components/gesture-parts-loader';
import { setPageLoad } from '@/ui/first-screen';
import { resetHapticGap } from '@/ui/haptic';

import { resetPlatformFakes } from './platform';
import { setNavigators, setScreenFocused } from './router';
import { resetSharing } from './shares';

vi.mock('@/platform/session', () => import('./platform/session'));
vi.mock('@/platform/map', () => import('./platform/map'));
vi.mock('@/platform/upload', () => import('./platform/upload'));
vi.mock('@/platform/push', () => import('./platform/push'));
// The fake is a phone's push, so the root layout wires it as a phone does.
vi.mock('@/platform/push/wiring', () => import('@/lib/push-wiring'));
vi.mock(
  '@/platform/links/side-navigation',
  () => import('@/platform/links/side-navigation.native'),
);
vi.mock('@/platform/links/window-ready', () => import('@/platform/links/window-ready.native'));
vi.mock('@/platform/share', () => import('./platform/share'));
vi.mock('@/platform/location', () => import('./platform/location'));
vi.mock('@/platform/haptics', () => import('./platform/haptics'));
vi.mock('@/platform/calendar', () => import('./platform/calendar'));
vi.mock('@/platform/auth', () => import('./platform/auth'));
vi.mock('@/platform/pdf', () => import('./platform/pdf'));
vi.mock('@/platform/video', () => import('./platform/video'));
vi.mock('@/platform/storage', () => import('./platform/storage'));
vi.mock('@/platform/links', () => import('./platform/links'));
vi.mock('@/platform/age-assurance', () => import('./platform/age-assurance'));
vi.mock('@/platform/query-client', () => import('./platform/query-client'));
vi.mock('@/platform/head', () => import('./platform/head'));
vi.mock('@/platform/restore-key', () => import('./platform/restore-key'));
vi.mock('@/platform/scan', () => import('./platform/scan'));
vi.mock('@/platform/private-core', () => import('./platform/private-core'));
vi.mock('@/platform/passkey', () => import('./platform/passkey'));
// The expo package loads the phone's React Native, which neither project can import. A platform file
// that asks it for a local native module finds none, as a build without the module does.
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }));
vi.mock('expo-router/head', () => ({ default: () => null }));
// expo-status-bar and expo-localization load the expo package, which jsdom cannot import. The status
// bar draws nothing on the web; the device is English.
vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));
vi.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'en' }] }));
// expo-image loads the expo package too. Its view loads on demand, so without a stand-in the import
// fails some time after the first photo, and every photo drawn after that throws.
vi.mock('expo-image', () => ({
  Image: () => createElement('div', { 'data-stand-in': 'photo' }),
}));
// The original expo-router does not import in jsdom; src/ui uses no other member of it.
vi.mock('expo-router', async () => {
  const { TestLink, useTestIsFocused, useTestNavigation } = await import('./router');
  const { routerModule } = await import('./router-mock');
  return {
    Link: TestLink,
    useRouter: () => routerModule.router,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
    usePathname: (): string => routerModule.usePathname(),
    useFocusEffect: (effect: Parameters<typeof routerModule.useFocusEffect>[0]): void => {
      routerModule.useFocusEffect(effect);
    },
  };
});

// The record, funding and method catalogs and the words of shared things, of the phone's calendar,
// of the office page's parts and of an open chat load on demand in the app; here they are loaded
// before any test file runs, so every i18next instance a test makes, the app's included, holds them.
await Promise.all([
  loadRecordCatalogs(),
  loadShareCatalogs(),
  loadCalendarWords(),
  loadOfficePageWords(),
  loadMessageCatalogs(),
]);

resetSharing();

beforeEach(() => {
  resetPlatformFakes();
  // The app's module-level state starts each test as the app starts: not booted, no session known.
  resetSystemState();
  resetSessionPresence();
  // A haptic of the previous test is not the last one, so the 100 ms gap drops nothing here.
  resetHapticGap();
  // A test mounts its screen as a route change brings it; a test of the first screen starts a page load.
  setPageLoad('behind');
  // And in front: a test of a covered screen says so.
  setScreenFocused(true);
  // On a route of the root stack: a test of a screen in a tab says so.
  setNavigators(['stack']);
});

// Vitest's globals are off, so the library's automatic cleanup does not run.
afterEach(() => {
  cleanup();
  resetSharing();
});

// A screen that asks for the gesture parts loads them with a dynamic import; the file waits for it
// so the import never finishes after the test environment is torn down.
afterAll(async () => {
  await gesturePartsSettled();
});
