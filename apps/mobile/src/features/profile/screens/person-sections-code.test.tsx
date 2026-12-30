import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';

import { loadPersonPage } from '@/features/profile/components/person-page-loader';
import * as fixtures from '@/features/profile/view-models/person.fixtures';
import type { PersonReadyData, PersonViewModel } from '@/features/profile/view-models/person.types';
import { loadTrackRecordParts } from '@/features/track-record';
import { apiError, configureTestApiClient, installApiStub } from '@/test/api-stub';
import { renderWithProviders, setViewport } from '@/test/render';
import { WithTestClient } from '@/test/render-hook';

import { PersonScreenView } from './person-screen';

// The code of the Record and of Funding comes with the page's first need of it. A release or a lost
// connection can take it away: the page says so in the section's place, and stands otherwise whole.

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const catalogs = vi.hoisted(() => ({ fail: false }));
vi.mock('@citizenrun/shared', async (importOriginal) => {
  const actual = await importOriginal<{ loadRecordCatalogs: () => Promise<void> }>();
  return {
    ...actual,
    loadRecordCatalogs: () =>
      catalogs.fail
        ? Promise.reject(new Error('The connection was lost.'))
        : actual.loadRecordCatalogs(),
  };
});

beforeAll(async () => {
  await Promise.all([
    loadPersonPage(),
    loadTrackRecordParts(),
    // Read once here, so a case waits for the page and not for the reading of a whole feature.
    import('@/features/record'),
    import('@/features/funding'),
  ]);
});
afterEach(() => {
  cleanup();
  catalogs.fail = false;
  vi.unstubAllGlobals();
});

const PERSON_ID =
  fixtures.personOfficeholder.status === 'ready' ? fixtures.personOfficeholder.data.person.id : '';

/** A link of the campaign: what stands under the section. */
const SUPPORT: PersonReadyData['support'] = {
  site: {
    url: 'https://campaign.example.test/',
    host: 'campaign.example.test',
    sourceKind: 'campaign_site',
    sourceUrl: 'https://campaign.example.test/',
    checkedAt: '2026-11-09T12:00:00.000Z',
    reachable: true,
  },
  donate: {
    url: 'https://campaign.example.test/give',
    host: 'campaign.example.test',
    sourceKind: 'campaign_site',
    sourceUrl: 'https://campaign.example.test/',
    checkedAt: '2026-11-09T12:00:00.000Z',
    reachable: true,
  },
  volunteer: null,
};

/** The officeholder with no posts, whose first section with something is the Record or Funding. */
function pageWith(tab: 'record' | 'funding'): PersonViewModel {
  const vm = fixtures.personOfficeholder;
  if (vm.status !== 'ready') throw new Error('the fixture is ready');
  const { person } = vm.data;
  const own = { personId: person.id, slug: person.slug, personName: person.name };
  return {
    ...vm,
    data: {
      ...vm.data,
      support: SUPPORT,
      person: {
        ...person,
        ...(tab === 'record'
          ? { record: { coverage: 'covered', countedVotes: null, topicsWithCounts: null } }
          : { funding: { cycle: 2026 } }),
      },
      ...(tab === 'record'
        ? {
            record: {
              href: '/c/carol-wynn/record',
              section: { person: { ...own, isOwner: false } },
            },
          }
        : { funding: { href: '/c/carol-wynn/funding', section: { personId: person.id } } }),
    },
  };
}

it.each(['record', 'funding'] as const)(
  'says that the code of the %s did not load, draws the rest, and tries again',
  async (tab) => {
    setViewport(390, 844);
    catalogs.fail = true;
    renderWithProviders(
      <WithTestClient>
        <PersonScreenView vm={pageWith(tab)} />
      </WithTestClient>,
    );
    expect(screen.queryByTestId('person.aside')).toBeNull();
    const retry = await screen.findByTestId('person.section-retry');
    expect(retry.textContent).toBe('Try again');
    expect(screen.getByRole('heading', { name: "This didn't load." })).toBeTruthy();
    expect(screen.getByTestId('person.aside')).toBeTruthy();
    expect(screen.getByTestId(`person.tab-${tab}`).getAttribute('aria-selected')).toBe('true');

    // The reader asked for the section, so what its request comes to moves nobody.
    configureTestApiClient();
    installApiStub([
      {
        method: 'GET',
        path: `/v1/people/${PERSON_ID}/${tab === 'record' ? 'record' : 'money'}`,
        reply: apiError(500, 'internal'),
      },
    ]);
    catalogs.fail = false;
    fireEvent.click(retry);
    await waitFor(() => {
      expect(screen.queryByTestId('person.section-retry')).toBeNull();
      expect(screen.getByTestId(`${tab}.section-retry`)).toBeTruthy();
    });
    expect(screen.getByTestId(`person.tab-${tab}`).getAttribute('aria-selected')).toBe('true');
    // The rest never leaves again.
    expect(screen.getByTestId('person.aside')).toBeTruthy();
  },
);
