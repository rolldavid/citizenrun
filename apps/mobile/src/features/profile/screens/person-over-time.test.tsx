import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadPersonPage } from '@/features/profile/components/person-page-loader';
import * as fixtures from '@/features/profile/view-models/person.fixtures';
import type { PersonReadyData, PersonViewModel } from '@/features/profile/view-models/person.types';
import { loadTrackRecordParts } from '@/features/track-record';
import { NowOverrideContext } from '@/lib/now';
import { DEPTH_TEST_IDS } from '@/lib/view-models/depth';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';

import { PersonScreenView } from './person-screen';

vi.mock('@shopify/flash-list', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  FlashList: ({ ListHeaderComponent }: { ListHeaderComponent?: ReactElement }): ReactElement =>
    createElement('div', {}, ListHeaderComponent),
}));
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

function draw(vm: PersonViewModel, options: RenderWithProvidersOptions = {}): void {
  cleanup();
  renderWithProviders(
    <NowOverrideContext.Provider value={new Date('2026-11-15T17:00:00.000Z')}>
      <PersonScreenView vm={vm} />
    </NowOverrideContext.Provider>,
    options,
  );
}

function withData(vm: PersonViewModel, over: Partial<PersonReadyData>): PersonViewModel {
  if (vm.status !== 'ready') throw new Error('the fixture is not a ready state');
  return { ...vm, data: { ...vm.data, ...over } };
}

function rolesOf(vm: PersonViewModel): PersonReadyData['roles'] {
  if (vm.status !== 'ready') throw new Error('the fixture is not a ready state');
  return vm.data.roles;
}

/** The names of the lines of facts that stand. */
const lines = (): (string | null)[] =>
  within(screen.getByTestId('person.about'))
    .getAllByTestId(/^person\.about-(?!more)/u)
    .map((line) => line.getAttribute('aria-label'));

beforeAll(async () => {
  await Promise.all([loadPersonPage(), loadTrackRecordParts()]);
});

beforeEach(() => {
  setViewport(390, 844);
});

describe('the role on the page of a person', () => {
  it('stands under the office and opens its source', () => {
    draw(fixtures.personFacts);
    const duty = within(screen.getByTestId('person.header')).getByTestId('person.duty');
    expect(duty.getAttribute('aria-label')).toBe('Board president');
    const office = screen.getByTestId('person.office');
    expect(office.compareDocumentPosition(duty) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    fireEvent.click(duty);
    const sheet = within(screen.getByTestId(DEPTH_TEST_IDS.fieldProofSheet));
    expect(sheet.getByRole('heading', { name: 'Board president' })).toBeTruthy();
    expect(sheet.getByText('Since Jan 2026 · Chosen by the board')).toBeTruthy();
    expect(sheet.getByText('“Carol Wynn, Board president”')).toBeTruthy();
  });

  it('says its age where it was not confirmed since', () => {
    const roles = rolesOf(fixtures.personFacts).map((line) => ({
      ...line,
      source: { ...line.source, checkedOn: '2023-02-03', stale: true, confidence: 'low' as const },
    }));
    draw(withData(fixtures.personFacts, { roles }));
    const duty = screen.getByTestId('person.duty');
    expect(duty.textContent).toBe('Board president Last confirmed Feb 3, 2023.');
    expect(duty.getAttribute('aria-label')).toBe('Board president. Last confirmed Feb 3, 2023.');
    draw(fixtures.personFacts);
    expect(screen.getByTestId('person.duty').textContent).toBe('Board president');
  });

  it('is nowhere for a person with none', () => {
    draw(fixtures.personOfficeholder);
    expect(screen.queryByTestId('person.duty')).toBeNull();
  });

  it('says the most important of several, and the rest after one press', () => {
    draw(fixtures.personFactsLong);
    const duty = screen.getByTestId('person.duty');
    expect(duty.getAttribute('aria-label')).toBe('Board president ·\u00a02\u00a0more');
    fireEvent.click(duty);
    const sheet = within(screen.getByTestId(DEPTH_TEST_IDS.fieldProofSheet));
    expect(sheet.getByText('Clerk of the Pension Board')).toBeTruthy();
  });

  it('says which office it belongs to where the header names another', () => {
    const roles = rolesOf(fixtures.personFacts).map((line) => ({
      ...line,
      office: { id: 'another', title: 'County Board' },
    }));
    draw(withData(fixtures.personFacts, { roles }));
    expect(screen.getByTestId('person.duty').getAttribute('aria-label')).toBe(
      'Board president, County Board',
    );
  });
});

describe('the facts about a person', () => {
  it('are nowhere where nothing is known', () => {
    draw(fixtures.personOfficeholder);
    expect(screen.queryByTestId('person.about')).toBeNull();
  });

  it('are one line where one is known, with nothing more to open', () => {
    draw(fixtures.personFactOne);
    expect(lines()).toEqual(['Job: Certified public accountant']);
    expect(screen.queryByTestId('person.about-more')).toBeNull();
  });

  it('are three lines under the header, and the rest after one press', () => {
    draw(fixtures.personFacts);
    expect(lines()).toEqual([
      'Job: Certified public accountant',
      'Education: Master of Public Policy, Fixture State University, 2004 ·\u00a01\u00a0more',
      'Military service: Captain, Fixture Coast Guard Reserve, 2001',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more' }));
    expect(lines().slice(3)).toEqual([
      'Public service: Library board · Planning commission · Fire district',
      'Evaluation: Fixture Commission on Judicial Performance, 2024: Meets performance standards',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(lines()).toHaveLength(3);
  });

  it('open their source, quote and who states them in one press', () => {
    draw(fixtures.personFacts);
    fireEvent.click(screen.getByTestId('person.about-education'));
    const sheet = within(screen.getByTestId(DEPTH_TEST_IDS.fieldProofSheet));
    expect(sheet.getByText('“M.P.P., Fixture State University, 2004”')).toBeTruthy();
    expect(
      sheet.getByText('B.A. in economics, Wren College, 1998 · Stated on an official page'),
    ).toBeTruthy();
    expect(sheet.getAllByRole('link', { name: /^wrencounty\.example/u })).toHaveLength(2);
    expect(sheet.getAllByText('Checked Nov 9, 2026')).toHaveLength(2);
  });

  it('are drawn whole with larger text, at every width, in both themes', () => {
    for (const [width, height] of [
      [360, 740],
      [430, 932],
      [820, 1180],
      [1440, 900],
    ] as const) {
      for (const theme of ['light', 'dark'] as const) {
        setViewport(width, height);
        draw(fixtures.personFactsLong, { textScale: 1.3, theme });
        const words = screen.getByText(/^Doctor of Philosophy/u);
        expect(words.textContent, String(width)).toMatch(/Lower Alder Vale, 1988$/u);
        expect(words.style.webkitLineClamp, String(width)).toBe('');
      }
    }
  });
});
