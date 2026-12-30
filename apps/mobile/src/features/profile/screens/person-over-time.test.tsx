import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadPersonPage } from '@/features/profile/components/person-page-loader';
import * as fixtures from '@/features/profile/view-models/person.fixtures';
import type { PersonReadyData, PersonViewModel } from '@/features/profile/view-models/person.types';
import { loadTrackRecordParts } from '@/features/track-record';
import { NowOverrideContext } from '@/lib/now';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';

import { PersonScreenView } from './person-screen-view';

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

/** Opens the row of what is known of the person beside the office. */
function openBackground(): void {
  fireEvent.click(screen.getByTestId('person.part-background'));
}

/** The lines of facts that stand, each as it reads. */
const lines = (): string[] =>
  within(screen.getByTestId('person.about'))
    .getAllByTestId(/^person\.about-/u)
    .map((line) => line.textContent.trim());

beforeAll(async () => {
  await Promise.all([loadPersonPage(), loadTrackRecordParts()]);
});

beforeEach(() => {
  setViewport(390, 844);
});

describe('the role on the page of a person', () => {
  it('stands in the row of the office, as words', () => {
    draw(fixtures.personFacts);
    const office = screen.getByTestId('person.office');
    const duty = within(office).getByTestId('person.duty');
    expect(duty.textContent).toBe('Board president');
    // The row leads to the office and says the role in its name; the role opens nothing itself.
    expect(office.getAttribute('aria-label')).toMatch(/\. Board president$/u);
    expect(duty.closest('[role="button"], [role="link"]')).toBe(office);
  });

  it('says nothing of its age or of how sure it is', () => {
    const roles = rolesOf(fixtures.personFacts).map((line) => ({
      ...line,
      source: { ...line.source, checkedOn: '2023-02-03', stale: true, confidence: 'low' as const },
    }));
    draw(withData(fixtures.personFacts, { roles }));
    expect(screen.getByTestId('person.duty').textContent).toBe('Board president');
    expect(document.body.textContent).not.toMatch(/confirmed|confidence|2023/iu);
  });

  it('is nowhere for a person with none', () => {
    draw(fixtures.personOfficeholder);
    expect(screen.queryByTestId('person.duty')).toBeNull();
  });

  it('says the most important of several, and the rest with what is known of the person', () => {
    draw(fixtures.personFactsLong);
    expect(screen.getByTestId('person.duty').textContent).toBe('Board president');
    openBackground();
    const roles = screen.getByTestId('person.about-roles').textContent;
    expect(roles).toContain('Clerk of the Pension Board');
    expect(roles).toContain('Lower Alder Reservoir');
  });

  it('says which office it belongs to where the row names another', () => {
    const roles = rolesOf(fixtures.personFacts).map((line) => ({
      ...line,
      office: { id: 'another', title: 'County Board' },
    }));
    draw(withData(fixtures.personFacts, { roles }));
    expect(screen.getByTestId('person.duty').textContent).toBe('Board president, County Board');
  });
});

describe('the facts about a person', () => {
  it('are nowhere where nothing is known', () => {
    draw(fixtures.personOfficeholder);
    expect(screen.queryByTestId('person.part-background')).toBeNull();
  });

  it('are one line where one is known, with nothing more to open', () => {
    draw(fixtures.personFactOne);
    openBackground();
    expect(lines()).toEqual(['Job Certified public accountant']);
  });

  it('are one row that names its kinds, and every line after one press', () => {
    draw(fixtures.personFacts);
    expect(screen.queryByTestId('person.about')).toBeNull();
    expect(screen.getByTestId('person.part-background').textContent).toMatch(/Job · Education/u);
    openBackground();
    expect(lines()).toEqual([
      'Role Board president · Since Jan 2026 · Chosen by the board',
      'Job Certified public accountant',
      'Education Master of Public Policy, Fixture State University, 2004 · B.A. in economics, Wren College, 1998',
      'Military service Captain, Fixture Coast Guard Reserve, 2001',
      'Public service Library board · Planning commission · Fire district · From their campaign site',
      'Evaluation Fixture Commission on Judicial Performance, 2024: Meets performance standards',
    ]);
    openBackground();
    expect(screen.queryByTestId('person.about')).toBeNull();
  });

  it('are words, with no source to open', () => {
    draw(fixtures.personFacts);
    openBackground();
    const about = within(screen.getByTestId('person.about'));
    expect(about.queryAllByRole('button')).toEqual([]);
    expect(about.queryAllByRole('link')).toEqual([]);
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
        openBackground();
        const words = screen.getByText(/^Doctor of Philosophy/u);
        expect(words.textContent, String(width)).toMatch(/Lower Alder Vale, 1988$/u);
        expect(words.style.webkitLineClamp, String(width)).toBe('');
      }
    }
  });
});
