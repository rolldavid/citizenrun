import { campaignsFixtures } from '@/features/campaigns/fixtures';
import type { ExploreViewModel } from '@/features/explore';
import { exploreFixtures } from '@/features/explore/fixtures';
import { officeFixtures } from '@/features/office/fixtures';
import { fixtureDate, runPlanFixtures } from '@/features/run/fixtures';
import { inStoreNames, withTexts } from '@/lib/view-models/__fixtures__/store-names';

// DS-store-assets: the view-models that only the store art draws. None is a state of its screen, so
// none stands in the screen's own fixtures.

const { exploreGrid, exploreMap } = exploreFixtures;
const { map } = exploreMap.data;

const COUNTIES = {
  bounds: [-79.43, 35.27, -78.28, 36.67],
  zoom: 8.1,
  area: 'lower48',
} satisfies NonNullable<typeof map.props>['sessionViewport'];

/** The day the store art is written at: twelve days before its filing deadline. */
const STORE_TODAY = '2026-11-15';
const STORE_SHIFT_MS = Date.parse(STORE_TODAY) - Date.parse(fixtureDate(0));

/** A text with each day in it moved with the store's day; the election and the closing hour are the office page's. */
function onStoreDays(text: string): string {
  if (text === '12:00') {
    return '17:00';
  }
  return text
    .replace('by noon', 'by 5:00 pm')
    .replace(/\d{4}-\d{2}-\d{2}/g, (day) =>
      day === fixtureDate(120)
        ? '2027-04-06'
        : new Date(Date.parse(day) + STORE_SHIFT_MS).toISOString().slice(0, 10),
    );
}

/** officeReady with its place under the store art's name. */
export const officeStore = inStoreNames(officeFixtures.officeReady);

/** runPlanOpen for the office of officeStore, on its days and under its names. */
export const runPlanStore = inStoreNames(withTexts(runPlanFixtures.runPlanOpen, onStoreDays));

/** The list of offices and people, in Wren County, without the posts whose photos are test patterns. */
export const exploreGridStore = inStoreNames({
  ...exploreGrid,
  data: {
    ...exploreGrid.data,
    grid: {
      ...exploreGrid.data.grid,
      items: exploreGrid.data.grid.items.filter((item) => item.kind !== 'post'),
    },
  },
}) satisfies ExploreViewModel;

/** campaignsReady with its places under the store art's names. */
export const campaignsStore = inStoreNames(campaignsFixtures.campaignsReady);

/** The map by county, close enough that the counties the local stack holds fill it. */
export const exploreMapStore = {
  ...exploreMap,
  data: {
    ...exploreMap.data,
    map: {
      ...map,
      props: map.props === null ? null : { ...map.props, sessionViewport: COUNTIES },
    },
  },
} satisfies ExploreViewModel;
