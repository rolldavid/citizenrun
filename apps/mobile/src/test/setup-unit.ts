// The setup file of unit:mobile (PM-test-seam). The mocks are written here, not in a module this file
// imports, so Vitest registers them before any test file loads.
import { beforeEach, vi } from 'vitest';

import { resetHapticGap } from '@/ui/haptic';

import { resetPlatformFakes } from './platform';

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

beforeEach(() => {
  resetPlatformFakes();
  // A haptic of the previous test is not the last one, so the 100 ms gap drops nothing here.
  resetHapticGap();
});
