// Where the name of a state fits inside its own shape, by the postal code its features carry in the
// tiles. Measured on the state shapes of the tiles with the name as the map writes it (`labelStateSize`
// capitals, bold, with their tracking): disc and letters clear of every border by at least 1 and 2
// points, at every zoom from the one given to the next one. No number gives way to a name: the moves
// were chosen so that each number shown without the names is shown with them. A tile is laid out for
// its whole zoom, so whole zooms are all there is to say. Another size, tracking or distance is another
// measurement.

type Move = readonly [x: number, y: number];

/** From here on counties have the numbers, and a state's name stands alone. */
export const NAMES_ALONE_FROM = 5;

/** By zoom: the states whose number has the name under it, and how far the number moves for it, in points. */
export const NAMED_NUMBERS: Readonly<
  Record<3 | 4, Readonly<{ usual: readonly string[]; moved: Readonly<Record<string, Move>> }>>
> = {
  3: {
    usual: ['AK', 'TX', 'WY'],
    moved: { ID: [2, -4], MT: [8, -10], OR: [0, -6], UT: [0, 0] },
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
      GA: [2, -10],
      KY: [6, -16],
      MN: [0, -18],
      NY: [-16, 4],
      WA: [2, -8],
      WI: [8, -12],
    },
  },
};

/** The states whose name alone fits on its point, over it and under it only from a closer zoom on. */
const ALONE_FROM: Readonly<Record<number, readonly string[]>> = {
  6: ['FL', 'KY', 'LA', 'NC', 'SC', 'TN', 'VA', 'VT', 'WV'],
  7: ['CT', 'HI', 'MA', 'MD', 'NH', 'NJ'],
  8: ['DE', 'RI'],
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
