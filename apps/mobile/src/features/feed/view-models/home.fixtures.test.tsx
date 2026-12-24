import type { OfficeSummary } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import type { SuggestionEntry } from '@/lib/view-models/common.types';

import { homeExpandedAsideOffice, homeFeed, homeFeedOfficeSuggestion } from './home.fixtures';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
// The fixtures load the screens' modules through the features' indexes; both packages name a build
// for phones as `main`, and the module build is the one that runs on the web.
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a fixture loads no asset');
  },
}));

function officesOf(entries: readonly SuggestionEntry[]): OfficeSummary[] {
  return entries.flatMap((entry) => (entry.kind === 'office' ? [entry.entry.office] : []));
}

describe('the Home fixtures', () => {
  it('gives each suggested office its own type, so its tile draws its own picture', () => {
    const aside = homeExpandedAsideOffice.data.aside?.suggestions;
    if (aside === undefined || typeof aside === 'string') {
      throw new Error('the aside holds no suggestions');
    }
    const offices = [
      ...homeFeedOfficeSuggestion.data.items.flatMap((item) =>
        item.kind === 'suggestions' ? officesOf(item.people) : [],
      ),
      ...officesOf(aside),
    ];
    expect(offices.map((office) => [office.title, office.officeTypeId])).toEqual([
      ['Fixture Town Council', 'city-council'],
      ['Fixture Soil and Water Conservation District Supervisor', 'soil-water-conservation-board'],
      ['Fixture Board of Education', 'school-board'],
    ]);
  });

  it('shows the holder on one office card of the feed', () => {
    const holders = homeFeed.data.items.flatMap((item) =>
      item.kind === 'office' ? [item.office.office.featuredOfficeholder?.name ?? null] : [],
    );
    expect(holders).toContain('Fixture Person 5');
  });
});
