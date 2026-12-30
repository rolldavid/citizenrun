import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadOfficePage } from '@/features/office/components/office-page-loader';
import * as fixtures from '@/features/office/view-models/office.fixtures';
import type * as OnDemand from '@/lib/on-demand';
import { askedCodeSettles, forgetLoadedCode } from '@/test/on-demand';
import { linksFake } from '@/test/platform/links';
import { renderWithProviders, setViewport } from '@/test/render';
import { size } from '@/ui/tokens';

import { OfficeScreenView } from './office-screen';

// The page stands before the code of what is behind its links has come. The test holds that code.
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
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div', { 'data-stand-in': 'photo' }),
}));
const bodies = vi.hoisted(() => ({
  asked: 0,
  fails: false,
  come: (): void => undefined,
  waiting: Promise.resolve(),
}));
vi.mock('@/lib/on-demand', async (importOriginal) => {
  const { onDemandAnew } = await import('@/test/on-demand');
  const real = onDemandAnew(await importOriginal<typeof OnDemand>());
  return {
    ...real,
    onDemand: <P,>(fetchParts: () => Promise<P>) =>
      real.onDemand(async () => {
        if (!String(fetchParts).includes('office-part-bodies')) return fetchParts();
        bodies.asked += 1;
        await bodies.waiting;
        if (bodies.fails) throw new Error('the code of the parts did not arrive');
        return fetchParts();
      }),
  };
});
vi.mock('@/platform/links', () => import('@/test/platform/links'));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const LINK = 'office.detail-results';
const link = (): HTMLElement => screen.getByTestId(LINK);
const isOpen = (): boolean => link().getAttribute('aria-expanded') === 'true';
/** The block round a section link: its head, and what stands under it while it is open. */
const block = (): HTMLElement => {
  const around = link().closest('h3, [role="heading"]')?.parentElement;
  if (around === null || around === undefined) throw new Error('the link has no block');
  return around;
};

function hold(): void {
  bodies.waiting = new Promise<void>((resolve) => {
    bodies.come = resolve;
  });
}
async function come(): Promise<void> {
  await act(async () => {
    bodies.come();
    await askedCodeSettles();
  });
}

beforeAll(async () => {
  await loadOfficePage();
});
beforeEach(() => {
  forgetLoadedCode();
  setViewport(390, 844);
  Object.assign(bodies, { asked: 0, fails: false });
  linksFake.reset();
  hold();
});
afterEach(cleanup);

describe('what stands behind the section links of an office', () => {
  it('is asked for once the page stands and is quiet, and opens at once from then on', async () => {
    renderWithProviders(<OfficeScreenView vm={fixtures.officeReady} />);
    expect(link()).toBeTruthy();
    expect(bodies.asked).toBe(0);
    act(() => {
      linksFake.beQuiet();
    });
    expect(bodies.asked).toBe(1);
    await come();
    fireEvent.click(link());
    expect(isOpen()).toBe(true);
    expect(within(block()).queryByRole('progressbar')).toBeNull();
    expect(block().textContent.length).toBeGreaterThan(link().textContent.length);
    expect(bodies.asked).toBe(1);
  });

  it('is asked for by a press before that, which shows the part open and waiting, never nothing', async () => {
    renderWithProviders(<OfficeScreenView vm={fixtures.officeReady} />);
    fireEvent.click(link());
    expect(isOpen()).toBe(true);
    expect(within(block()).getByRole('progressbar')).toBeTruthy();
    expect(bodies.asked).toBe(1);
    await come();
    expect(within(block()).queryByRole('progressbar')).toBeNull();
    expect(block().textContent.length).toBeGreaterThan(link().textContent.length);
  });

  it('says in the part that its code did not come, and draws it after another try', async () => {
    renderWithProviders(<OfficeScreenView vm={fixtures.officeReady} />);
    bodies.fails = true;
    fireEvent.click(link());
    await come();
    const retry = within(block()).getByRole('button', { name: 'Try again' });
    bodies.fails = false;
    hold();
    fireEvent.click(retry);
    expect(document.activeElement).toBe(link());
    await come();
    expect(within(block()).queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(block().textContent.length).toBeGreaterThan(link().textContent.length);
  });

  it('comes with the page where the address opens at a part of it', async () => {
    renderWithProviders(<OfficeScreenView vm={fixtures.officeReady} section="results" />);
    expect(bodies.asked).toBe(1);
    expect(screen.getByTestId('office.loading')).toBeTruthy();
    await come();
    expect(screen.queryByTestId('office.loading')).toBeNull();
    expect(screen.getByTestId('office.detail-results').getAttribute('aria-expanded')).toBe('true');
  });

  it('keeps no page back whose parts did not come', async () => {
    bodies.fails = true;
    renderWithProviders(<OfficeScreenView vm={fixtures.officeReady} section="results" />);
    await come();
    expect(screen.queryByTestId('office.loading')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Try again' }).length).toBeGreaterThan(0);
  });
});

describe('the map card beside a wide page', () => {
  const card = (): HTMLElement | null => screen.queryByTestId('office.mini-map');
  const rail = (): HTMLElement => screen.getByTestId('office.part-body-where');
  /** The heights of what keeps the card's place. */
  const kept = (): number[] =>
    within(rail())
      .queryAllByRole('progressbar')
      .flatMap((waiting) => [waiting, ...waiting.querySelectorAll<HTMLElement>('*')])
      .map((part) => Number.parseFloat(part.style.height))
      .filter((height) => height > 0);

  /** Tells the hero its size, by which the rail finds its place, as a browser does. */
  function givePlace(): void {
    let part: Element | null = screen.getByTestId('office.hero');
    while (part !== null && typeof Reflect.get(part, '__reactLayoutHandler') !== 'function') {
      part = part.parentElement;
    }
    const handler: unknown = part === null ? null : Reflect.get(part, '__reactLayoutHandler');
    if (typeof handler !== 'function') throw new Error('the hero does not read its layout');
    const layout = { x: 0, y: 0, width: 656, height: 260 };
    act(() => {
      Reflect.apply(handler, part, [{ nativeEvent: { layout } }]);
    });
  }

  beforeEach(() => {
    setViewport(1440, 900);
  });

  it('comes with the page, and a block as high as the card keeps its place until then', async () => {
    renderWithProviders(<OfficeScreenView vm={fixtures.officeReady} />);
    givePlace();
    expect(bodies.asked).toBe(1);
    expect(card()).toBeNull();
    // Under the actions, where the server's view has left its room.
    expect(
      screen.getByTestId('office.action-card').compareDocumentPosition(rail()) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(kept()).toContain(size.mapCardWide + size.target);
    await come();
    expect(card()).toBeTruthy();
    expect(rail().contains(card())).toBe(true);
    expect(kept()).toEqual([]);
  });

  it('says in its place that it did not come, keeps the focus, and is drawn after another try', async () => {
    bodies.fails = true;
    renderWithProviders(<OfficeScreenView vm={fixtures.officeReady} />);
    givePlace();
    await come();
    const retry = within(rail()).getByRole('button', { name: 'Try again' });
    bodies.fails = false;
    hold();
    fireEvent.click(retry);
    expect(rail().contains(document.activeElement)).toBe(true);
    await come();
    expect(card()).toBeTruthy();
    expect(within(rail()).queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});
