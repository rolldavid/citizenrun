import { FIXTURE_LIVE_STYLE_URL } from '@/features/explore/fixtures';
import { noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_NUMBERS, LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';

import {
  FIXTURE_REVEAL_APPROXIMATE,
  FIXTURE_REVEAL_DISTRICTS,
  fixtureLocationResult,
} from './__fixtures__/reveal-districts';
import { buildDistrictReveal } from './reveal.build';
import type { DistrictRevealViewModel } from './reveal.types';

// SCR-onboarding-reveal's states, built with the real builder so the order rule is the real one.
// A map at FIXTURE_LIVE_STYLE_URL is drawn from the running stack by the dev wrapper.

const LIVE_MAP: DistrictRevealViewModel['map'] = {
  status: 'ready',
  styleUrl: FIXTURE_LIVE_STYLE_URL,
  styleUrlDark: FIXTURE_LIVE_STYLE_URL,
  sources: [],
};

const NO_META = { status: 'loading', data: null } as const;

function reveal(
  result: Parameters<typeof buildDistrictReveal>[0],
  map: DistrictRevealViewModel['map'],
): DistrictRevealViewModel {
  return { ...buildDistrictReveal(result, NO_META, noop), map };
}

export const revealFourteen = reveal(
  fixtureLocationResult(FIXTURE_REVEAL_DISTRICTS, 38, 'exact'),
  LIVE_MAP,
) satisfies DistrictRevealViewModel;

/** The fourteen with a long name each, and both counts at their longest. */
export const revealLongText = {
  ...reveal(
    fixtureLocationResult(
      FIXTURE_REVEAL_DISTRICTS.map((item) => ({
        ...item,
        district: { ...item.district, name: LONG_TEXT.placeName },
      })),
      LONG_NUMBERS.count,
      'exact',
    ),
    LIVE_MAP,
  ),
  exactDistrictCount: LONG_NUMBERS.count,
} satisfies DistrictRevealViewModel;

export const revealOne = reveal(
  fixtureLocationResult(FIXTURE_REVEAL_DISTRICTS.slice(0, 1), 1, 'exact'),
  LIVE_MAP,
) satisfies DistrictRevealViewModel;

export const revealMapLoading = {
  ...revealFourteen,
  map: { status: 'loading', styleUrl: null, styleUrlDark: null, sources: [] },
} satisfies DistrictRevealViewModel;

export const revealMapError = {
  ...revealFourteen,
  map: { status: 'error', styleUrl: null, styleUrlDark: null, sources: [] },
} satisfies DistrictRevealViewModel;

export const revealNoOutline = reveal(
  fixtureLocationResult(
    FIXTURE_REVEAL_DISTRICTS.slice(0, 3).map((item) => ({ ...item, outline: null })),
    9,
    'exact',
  ),
  LIVE_MAP,
) satisfies DistrictRevealViewModel;

export const revealApproximate = reveal(
  fixtureLocationResult([...FIXTURE_REVEAL_DISTRICTS, ...FIXTURE_REVEAL_APPROXIMATE], 38, 'approx'),
  LIVE_MAP,
) satisfies DistrictRevealViewModel;

/** What a ZIP code finds: the state for certain, and the other districts at the centre of the code. */
export const revealZip = reveal(
  fixtureLocationResult(
    [
      ...FIXTURE_REVEAL_DISTRICTS.map((item) => ({
        ...item,
        approximate: item.district.name !== 'Fixture State',
      })),
      ...FIXTURE_REVEAL_APPROXIMATE,
    ],
    9,
    'approx',
  ),
  LIVE_MAP,
) satisfies DistrictRevealViewModel;

// Mid-sequence: 6 of the 14 drawn. A view-model holds no step, so this is the fourteen as an object
// of its own, and the screen registry holds the reveal at its sixth district.
export const revealSequence: DistrictRevealViewModel = { ...revealFourteen };
