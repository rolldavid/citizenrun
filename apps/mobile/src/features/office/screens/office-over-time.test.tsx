import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { JSX, ReactElement } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadOfficePage } from '@/features/office/components/office-page-loader';
import * as fixtures from '@/features/office/view-models/office.fixtures';
import type { OfficeReadyData, OfficeViewModel } from '@/features/office/view-models/office.types';
import { loadTrackRecordParts } from '@/features/track-record';
import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { resetRouterMock, setRoute } from '@/test/router-mock';

import { OfficeScreenView } from './office-screen';

vi.mock('@shopify/flash-list', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  FlashList: (): null => null,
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
vi.mock('expo-image', () => ({
  Image: (): ReactElement => createElement('div', { 'data-stand-in': 'photo' }),
}));
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const NOW = new Date('2026-11-15T17:00:00.000Z');
const LINE = 'office.past-holders';

function Page({ vm }: { vm: OfficeViewModel }): JSX.Element {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <OfficeScreenView vm={vm} />
    </NowOverrideContext.Provider>
  );
}

function draw(
  vm: OfficeViewModel,
  options: RenderWithProvidersOptions = {},
): ReturnType<typeof renderWithProviders> {
  cleanup();
  return renderWithProviders(<Page vm={vm} />, options);
}

function dataOf(vm: OfficeViewModel): OfficeReadyData {
  if (vm.status !== 'ready') throw new Error('the fixture is not a ready state');
  return vm.data;
}

function withPast(
  vm: OfficeViewModel,
  over: Partial<OfficeReadyData['pastHolders']>,
): OfficeViewModel {
  const data = dataOf(vm);
  if (vm.status !== 'ready') throw new Error('the fixture is not a ready state');
  return { ...vm, data: { ...data, pastHolders: { ...data.pastHolders, ...over } } };
}

/** Opens the line and waits for the code of the list. */
async function open(): Promise<void> {
  fireEvent.click(screen.getByTestId(LINE));
  await screen.findByTestId('office.past-holder-1');
}

const rows = (): HTMLElement[] => screen.getAllByTestId(/^office\.past-holder-\d+$/u);
const nameOf = (row: HTMLElement): string => row.getAttribute('aria-label') ?? row.textContent;

beforeAll(async () => {
  await Promise.all([loadOfficePage(), loadTrackRecordParts()]);
});

beforeEach(() => {
  setViewport(390, 844);
  resetRouterMock();
  setRoute('/office/county-treasurer-wren');
});

describe('the role of a holder', () => {
  it('stands under the name, the most important first and the rest counted', () => {
    draw(fixtures.officeRoles);
    const holders = screen.getAllByTestId(/^office\.holder-0/u);
    expect(holders.map((row) => row.getAttribute('aria-label'))).toEqual([
      'Carol Wynn. Board president. Seat 1 · Holder since 2019. Democratic',
      'Ada Ferreira. Vice president · Chair of the Budget Committee. Seat 2 · Holder since 2021. Republican',
      'Ben Holloway. Majority leader ·\u00a02\u00a0more. Seat 3 · Holder since 2023. Democratic',
    ]);
  });

  it('is nowhere for a holder with none', () => {
    draw(fixtures.officeReady);
    expect(screen.getByTestId(/^office\.holder-0/u).getAttribute('aria-label')).toBe(
      'Carol Wynn. Holder since 2019. Democratic',
    );
  });

  it('has every role one press away where the row says only some', () => {
    draw(fixtures.officeRoles);
    // The two rows that say all of theirs share the line of their names.
    expect(screen.getByTestId('office.holder-sources-1').textContent).toContain('2 of 3 names');
    fireEvent.click(screen.getByTestId('office.holder-term'));
    const sheet = within(screen.getByTestId('office.proof-sheet'));
    expect(sheet.getByRole('heading', { name: 'Ben Holloway' })).toBeTruthy();
    for (const words of [
      'Majority leader',
      'Chair of the Roads Committee',
      'Clerk of the Joint Committee on Water, Sewers and the Lower Alder Reservoir',
    ]) {
      expect(sheet.getByText(words)).toBeTruthy();
      // The page says the same words: they are not said twice.
      expect(sheet.queryByText(`“${words}”`)).toBeNull();
    }
  });

  it('has a line of its own, with its age, where it was not confirmed since', () => {
    draw(fixtures.officeRolesStale);
    // The names stay together on one line, which says nothing of the old role.
    expect(screen.getByTestId('office.holder-sources-1').textContent).toContain('Checked today');
    const lines = screen.getAllByTestId(/^office\.holder-role-/u);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.textContent).toMatch(
      /Role: wrencounty\.example\. Last confirmed Feb\s3, 2023\.$/u,
    );
    expect(lines[0]?.getAttribute('aria-label')).toMatch(/^Low confidence/u);
    fireEvent.click(lines[0] as HTMLElement);
    const sheet = within(screen.getByTestId('office.proof-sheet'));
    expect(sheet.getByRole('heading', { name: 'Board president' })).toBeTruthy();
    expect(sheet.getByText('Last confirmed Feb 3, 2023, not confirmed since')).toBeTruthy();
    expect(sheet.getByText('Low confidence')).toBeTruthy();
  });

  it('has a line for its source where nothing else of the row has one', () => {
    draw(fixtures.officePast);
    fireEvent.click(screen.getByTestId('office.holder-term'));
    const sheet = within(screen.getByTestId('office.proof-sheet'));
    expect(
      sheet.getByRole('heading', { name: 'President of the state association of treasurers' }),
    ).toBeTruthy();
    expect(sheet.getByTestId(/link-1$/u).getAttribute('href')).toBe(
      'https://wrencounty.example/board/roster',
    );
  });
});

describe('the past holders', () => {
  it('are nowhere on an office with none on file', () => {
    draw(fixtures.officeReady);
    expect(screen.queryByTestId(LINE)).toBeNull();
  });

  it('are one closed line with their number, under who holds it now', () => {
    draw(fixtures.officeRoles);
    const line = screen.getByTestId(LINE);
    expect(line.getAttribute('aria-label')).toBe('Past holders · 34 terms');
    expect(line.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('office.past-holder-1')).toBeNull();
    const last = screen.getAllByTestId(/^office\.holder-0/u).at(-1);
    expect((last?.compareDocumentPosition(line) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(
      0,
    );
  });

  it('stand where nobody can be named as the holder today', () => {
    draw(fixtures.officePastAlone);
    expect(screen.queryByText('Who holds it')).toBeNull();
    expect(screen.getByTestId(LINE).getAttribute('aria-label')).toBe('Past holders · 3 terms');
  });

  it('open as ten rows, and only a name with a page is a link', async () => {
    draw(fixtures.officeRoles);
    await open();
    expect(screen.getByTestId(LINE).getAttribute('aria-expanded')).toBe('true');
    expect(rows()).toHaveLength(10);
    const [first, second] = rows();
    expect(first?.getAttribute('href')).toBe('/c/past-0');
    expect(first === undefined ? '' : nameOf(first)).toBe('Yara Osei. Seat 1 · 2018 to 2022');
    expect(first?.querySelector('svg')).not.toBeNull();
    // Without a page: no link, no button and no arrow.
    expect(second?.tagName).not.toBe('A');
    expect(second?.getAttribute('role')).toBeNull();
    expect(second?.querySelector('svg')).toBeNull();
    expect(second?.textContent).toContain('Seat 2 · 2017 to 2021');
  });

  it('close again', async () => {
    draw(fixtures.officePast);
    await open();
    fireEvent.click(screen.getByTestId(LINE));
    expect(screen.queryByTestId('office.past-holder-1')).toBeNull();
  });

  it('say the years as far as they are known, and no seat on an office of one', async () => {
    draw(fixtures.officePast);
    await open();
    expect(rows().map((row) => row.textContent)).toEqual([
      'Ines Moreau 2015 to 2018',
      'Marek Lindqvist 2007 to 2015',
      'Odile Tanaka until 2007',
    ]);
    expect(screen.queryByTestId('office.past-more')).toBeNull();
  });

  it('say that the years are those of lists, and draw a long name and seat whole', async () => {
    draw(fixtures.officePastListed, { textScale: 1.3 });
    await open();
    expect(rows()[0]?.textContent).toMatch(/north of the River · listed 2003 to 2011$/u);
    expect(rows()[1]?.textContent).toBe('Kim Fixture listed 2001');
  });

  it('bring the rest after one press, which lands on the first new row', async () => {
    const onShowMore = vi.fn();
    const first = withPast(fixtures.officeRoles, { onShowMore });
    const view = draw(first);
    await open();
    const more = screen.getByTestId('office.past-more');
    expect(more.getAttribute('aria-label')).toBe('Show all 34');
    fireEvent.click(more);
    expect(onShowMore).toHaveBeenCalledOnce();

    view.rerender(<Page vm={withPast(first, { more: 'loading' })} />);
    const waiting = screen.getByTestId('office.past-more');
    expect(waiting.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(waiting);
    expect(onShowMore, 'a press while it waits does nothing').toHaveBeenCalledOnce();

    view.rerender(<Page vm={fixtures.officePastAll} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(rows()).toHaveLength(34);
    expect(screen.queryByTestId('office.past-more')).toBeNull();
    expect(document.activeElement?.contains(rows()[10] ?? null)).toBe(true);
    expect(document.activeElement?.contains(rows()[9] ?? null)).toBe(false);
  });

  it('say so when the rest did not come, and offer to try again', async () => {
    const onShowMore = vi.fn();
    draw(withPast(fixtures.officePastFailed, { onShowMore }));
    await open();
    expect(rows()).toHaveLength(10);
    expect(screen.getByText("The rest didn't load.")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onShowMore).toHaveBeenCalledOnce();
  });

  it.each([
    ['on the first new row where it stood on the button that goes', true],
    ['where it is once it left the button', false],
  ])('put the focus of a wait for a connection %s', async (_name, stays) => {
    const first = withPast(fixtures.officeRoles, { onShowMore: vi.fn() });
    const view = draw(first);
    await open();
    const more = screen.getByTestId('office.past-more');
    act(() => {
      more.focus();
    });
    fireEvent.click(more);
    view.rerender(<Page vm={withPast(first, { more: 'offline' })} />);
    const line = screen.getByTestId(LINE);
    if (!stays) {
      act(() => {
        line.focus();
      });
    }
    view.rerender(<Page vm={withPast(first, { more: 'loading' })} />);
    view.rerender(<Page vm={fixtures.officePastAll} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByTestId('office.past-more')).toBeNull();
    if (stays) {
      expect(document.activeElement?.contains(rows()[10] ?? null)).toBe(true);
      expect(document.activeElement?.contains(rows()[9] ?? null)).toBe(false);
    } else {
      expect(document.activeElement).toBe(line);
    }
  });

  it('say that there is no connection, and leave the focus alone when the rest comes later', async () => {
    const first = withPast(fixtures.officeRoles, { onShowMore: vi.fn() });
    const view = draw(first);
    await open();
    fireEvent.click(screen.getByTestId('office.past-more'));
    view.rerender(<Page vm={withPast(first, { more: 'offline' })} />);
    expect(screen.getByRole('status').textContent).toBe(
      'No connection. The rest loads when you are back online.',
    );
    expect(screen.getByTestId('office.past-more').getAttribute('aria-label')).toBe('Show all 34');
    view.rerender(<Page vm={fixtures.officePastAll} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(rows()).toHaveLength(34);
    expect(document.activeElement?.contains(rows()[10] ?? null)).not.toBe(true);
  });

  it('never promise all where one press brings only a part', async () => {
    draw(withPast(fixtures.officeRoles, { total: 200, onShowMore: vi.fn() }));
    await open();
    expect(screen.getByTestId('office.past-more').getAttribute('aria-label')).toBe('Show more');
  });

  it('have their sources one press away, with the words of the page', async () => {
    draw(fixtures.officePastListed);
    await open();
    fireEvent.click(screen.getByTestId('office.past-sources'));
    const sheet = within(screen.getByTestId('office.proof-sheet'));
    expect(sheet.getByRole('heading', { name: '3 terms' })).toBeTruthy();
    expect(sheet.getByText('Kim Fixture · listed 2001')).toBeTruthy();
    expect(sheet.getByText('Address not shown because it holds personal details')).toBeTruthy();
    expect(sheet.getByText('No link to the source')).toBeTruthy();
    expect(sheet.getByText(/^No longer on the list of 2013: Carolina/u)).toBeTruthy();
  });
});
