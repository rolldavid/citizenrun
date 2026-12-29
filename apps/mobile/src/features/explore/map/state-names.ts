// Where the name of a state fits inside its own shape, by the postal code its features carry in the
// tiles. Measured on the state shapes of the tiles with the name as the map writes it (`labelStateSize`
// capitals, bold, with their tracking): disc and letters clear of every border by at least 1 and 2
// points, at every zoom from the one given to the next one. No number gives way to a name: the moves
// were chosen so that each number shown without the names is shown with them. A tile is laid out for
// its whole zoom, so whole zooms are all there is to say. Another size, tracking or distance is another
// measurement, and so is another disc or another space round it.

type Move = readonly [x: number, y: number];

/** Under this zoom the whole country is in view, and the numbers of the states stand closest. */
export const FAR_BELOW = 4;

/**
 * Under FAR_BELOW: how far a number moves inside its own state to leave room for the next one, in
 * points. Without the moves the larger of two neighbours hides the smaller.
 */
export const FAR_MOVES: Readonly<Record<string, Move>> = {
  AL: [4, 0],
  GA: [2, 10],
  IN: [2, 0],
  KY: [6, 2],
  LA: [-2, 0],
  MS: [0, 6],
  NC: [6, 2],
  NY: [-6, 0],
  OH: [0, -6],
  SC: [-4, -6],
  TN: [-10, 0],
  VA: [6, -2],
  VT: [2, -8],
  WV: [-4, 6],
};

/**
 * From FAR_BELOW on, the same for a number without its name: the one that would wait for the larger one
 * beside it until the counties have the numbers.
 */
export const NEAR_MOVES: Readonly<Record<string, Move>> = { RI: [0, 5] };

/** Under FAR_BELOW a disc here would lie almost wholly on the neighbours and be read as theirs. */
export const NO_FAR_NUMBER: readonly string[] = ['DC', 'DE', 'RI'];

/** From here on counties have the numbers, and a state's name stands alone. */
export const NAMES_ALONE_FROM = 5;

/** By zoom: the states whose number has the name under it, and how far the number moves for it, in points. */
export const NAMED_NUMBERS: Readonly<
  Record<3 | 4, Readonly<{ usual: readonly string[]; moved: Readonly<Record<string, Move>> }>>
> = {
  3: {
    usual: ['AK', 'MT', 'OR', 'TX', 'WY'],
    moved: { ID: [2, -4], UT: [0, -8] },
  },
  4: {
    // prettier-ignore
    usual: [
      'AK', 'AZ', 'CO', 'IA', 'ID', 'IL', 'KS', 'ME', 'MO', 'MT', 'ND', 'NE', 'NM', 'NV', 'OH',
      'OK', 'OR', 'SD', 'TX', 'UT', 'WY',
    ],
    moved: {
      AL: [2, -10],
      AR: [-2, -14],
      CA: [4, -14],
      GA: [0, -4],
      KY: [2, -14],
      MN: [0, -18],
      NY: [-16, 4],
      WA: [2, -8],
      WI: [8, -12],
    },
  },
};

/** The states whose name alone fits on its point only from a closer zoom on. */
const ALONE_FROM: Readonly<Record<number, readonly string[]>> = {
  6: ['CT', 'MA', 'NH', 'VT'],
  // Hawaii's lies over the sea until then.
  7: ['DE', 'HI', 'MD', 'NJ'],
  8: ['RI'],
  // What was never measured, or never fits, as in the District of Columbia, is not named on the map.
  22: ['AS', 'DC', 'GU', 'MP', 'PR', 'VI'],
};

/** The first zoom a state is named alone from, by its postal code. */
export const STATE_NAME_ZOOMS: readonly (readonly [codes: readonly string[], zoom: number])[] =
  Object.entries(ALONE_FROM).map(([zoom, codes]) => [codes, Number(zoom)]);

/**
 * A state of islands too small for its name has it over the open sea instead, south of the island its
 * point is on. The distance grows with the map: in points at the first zoom and at the last.
 */
export const SEA_NAME = { state: 'HI', from: 5, to: 7, south: [50, 155] } as const;
