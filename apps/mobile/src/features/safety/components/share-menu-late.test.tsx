import { act, fireEvent, screen } from '@testing-library/react';
import { useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { HostInstance } from 'react-native';
import { beforeEach, expect, it, vi } from 'vitest';

import { useShareMenu } from '@/lib/share-menu';
import type * as OnDemand from '@/lib/on-demand';
import { linksFake } from '@/test/platform/links';
import { askedCodeSettles, forgetLoadedCode } from '@/test/on-demand';
import { shareFake } from '@/test/platform/share';
import { renderWithProviders, setViewport } from '@/test/render';
import { ShareIconButton } from '@/ui/components/share-icon-button';
import { ToastHost } from '@/ui/components/toast';

import { ShareMenu } from './share-menu';

// The menu's file as the network gives it: late, or not at all.
const code = vi.hoisted(() => ({
  asked: 0,
  fails: false,
  come: (): void => undefined,
  gate: Promise.resolve(),
}));
vi.mock('@/lib/on-demand', async (importOriginal) => {
  const { onDemandAnew } = await import('@/test/on-demand');
  const real = onDemandAnew(await importOriginal<typeof OnDemand>());
  return {
    ...real,
    onDemand: <P,>(fetchParts: () => Promise<P>) =>
      real.onDemand(async () => {
        code.asked += 1;
        await code.gate;
        if (code.fails) throw new Error('Loading module failed.');
        return fetchParts();
      }),
  };
});
vi.mock('@/platform/links', () => import('@/test/platform/links'));
vi.mock('@/platform/share', () => import('@/test/platform/share'));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const REQUEST = { kind: 'link', url: 'https://example.org/office/a', title: 'Clerk' } as const;
const button = (): HTMLElement => screen.getByTestId('page.share');
const waits = (id = 'page.share'): boolean =>
  screen.getByTestId(id).getAttribute('aria-busy') === 'true';
const rows = (): number => screen.queryAllByRole('menuitem').length;

function hold(): void {
  code.gate = new Promise<void>((resolve) => {
    code.come = resolve;
  });
}
/** The share is prepared: from then on only the menu's code is missing. */
async function prepared(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}
async function come(): Promise<void> {
  await act(async () => {
    code.come();
    await askedCodeSettles();
  });
}

/** A page with two ways to share: the icon that is pressed, and another one. */
function Page(): JSX.Element {
  const { vm, open } = useShareMenu();
  const anchor = useRef<HostInstance>(null);
  const onPress = (): void => {
    open(REQUEST);
  };
  return (
    <ToastHost>
      <View ref={anchor}>
        <ShareIconButton label="Share" onPress={onPress} testID="page.share" />
        <ShareIconButton label="Share here too" onPress={onPress} testID="page.other-share" />
      </View>
      <ShareMenu vm={vm} anchor={anchor} />
    </ToastHost>
  );
}

beforeEach(() => {
  forgetLoadedCode();
  linksFake.reset();
  shareFake.reset();
  setViewport(390, 844);
  Object.assign(code, { asked: 0, fails: false });
  hold();
});

it('is here once the page is quiet, and a press then opens it at once', async () => {
  renderWithProviders(<Page />);
  expect(code.asked).toBe(0);
  act(() => {
    linksFake.beQuiet();
  });
  expect(code.asked).toBe(1);
  await come();
  fireEvent.click(button());
  await prepared();
  expect(rows()).toBeGreaterThan(0);
  expect(waits()).toBe(false);
  expect(code.asked).toBe(1);
});

it('is asked for by a press before that, and the control that was pressed shows that it waits', async () => {
  renderWithProviders(<Page />);
  fireEvent.click(button());
  // Asked for with the press itself, beside the share that is prepared.
  expect(code.asked).toBe(1);
  expect(waits()).toBe(true);
  await prepared();
  expect(waits()).toBe(true);
  expect(waits('page.other-share')).toBe(false);
  expect(rows()).toBe(0);
  await come();
  expect(rows()).toBeGreaterThan(0);
  expect(waits()).toBe(false);
});

it('says that the share did not work where its code does not come, and asks again at the next press', async () => {
  renderWithProviders(<Page />);
  code.fails = true;
  fireEvent.click(button());
  await prepared();
  await come();
  expect(screen.getByTestId('toast').textContent).toContain("Couldn't share. Try another way.");
  expect(waits()).toBe(false);
  expect(rows()).toBe(0);
  expect(code.asked).toBe(1);

  code.fails = false;
  hold();
  fireEvent.click(button());
  expect(code.asked).toBe(2);
  expect(waits()).toBe(true);
  await prepared();
  await come();
  expect(rows()).toBeGreaterThan(0);
});

it('says that a share failed also while its rows are not here', async () => {
  shareFake.setCapabilities({ nativeSheetSupported: false, copySupported: false });
  renderWithProviders(<Page />);
  fireEvent.click(button());
  await prepared();
  expect(screen.getByTestId('toast').textContent).toContain("Couldn't share. Try another way.");
  expect(waits()).toBe(false);
});

it('waits for nothing once the page has gone', () => {
  const page = renderWithProviders(<Page />);
  fireEvent.click(button());
  expect(waits()).toBe(true);
  page.unmount();
  renderWithProviders(
    <ShareIconButton label="Share" onPress={() => undefined} testID="page.share" />,
  );
  fireEvent.click(button());
  expect(waits()).toBe(false);
});
