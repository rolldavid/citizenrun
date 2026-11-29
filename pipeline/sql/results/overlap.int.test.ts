// The real overlap.sql through withScratchDb on the scratch PostGIS server, with hand-made ZZ
// squares in degrees around (-100, 40). The database is named from testRunId().
import { createLogger } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { SCRATCH_SERVER_URL, withScratchDb } from '../../lib/scratch-db.ts';
import { multiPolygonToWkb, toHex } from '../../lib/wkb.ts';
import { computeOverlap } from '../../stages/s07-results-overlap.ts';
import type { CurrentShape, PastShape } from '../../stages/s07-results-overlap.ts';
import { testRunId, testScratchUrl } from '../../testing/setup.ts';

const OPTS = {
  server: testScratchUrl() ?? SCRATCH_SERVER_URL,
  log: createLogger({ service: 'pipeline', level: 'error', sink: () => undefined }),
};

/** A box from (x0, y0) to (x1, y1) as hex WKB. */
function box(x0: number, y0: number, x1: number, y1: number): string {
  return toHex(
    multiPolygonToWkb([
      [
        [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
          [x0, y0],
        ],
      ],
    ]),
  );
}

describe('overlap.sql', () => {
  it('matches only districts that cover each other by 99% of their areas, layer by layer', async () => {
    const past: PastShape[] = [
      // Equal to the current district but for a sliver of 0.5% of its area.
      { year: 2024, layer: 'cd', geoid: '9901', wkbHex: box(-100, 40, -99, 41) },
      // Covers 98% of the current district.
      { year: 2024, layer: 'cd', geoid: '9902', wkbHex: box(-98, 40, -97.02, 41) },
      // Covers the current district plus 2% more area.
      { year: 2024, layer: 'cd', geoid: '9903', wkbHex: box(-96, 40, -94.98, 41) },
      // One square in two layers: only the cd layer has a current district there.
      { year: 2024, layer: 'cd', geoid: '9904', wkbHex: box(-94, 40, -93, 41) },
      { year: 2024, layer: 'sldu', geoid: '99004', wkbHex: box(-94, 40, -93, 41) },
      // Another year of the same map is matched on its own.
      { year: 2022, layer: 'cd', geoid: '9901', wkbHex: box(-100, 40, -99, 41) },
    ];
    const current: CurrentShape[] = [
      { layer: 'cd', key: 'tiger:cd:9901', wkbHex: box(-100, 40, -99.005, 41) },
      { layer: 'cd', key: 'tiger:cd:9902', wkbHex: box(-98, 40, -97, 41) },
      { layer: 'cd', key: 'tiger:cd:9903', wkbHex: box(-96, 40, -95, 41) },
      { layer: 'cd', key: 'tiger:cd:9904', wkbHex: box(-94, 40, -93, 41) },
      { layer: 'sldl', key: 'tiger:sldl:99004', wkbHex: box(-94, 40, -93, 41) },
    ];
    const overlap = await withScratchDb(
      'results',
      'ZZ',
      testRunId(),
      (db) => computeOverlap(db, past, current),
      OPTS,
    );
    expect([...overlap.entries()].sort()).toEqual([
      ['2022|cd|9901', 'tiger:cd:9901'],
      ['2024|cd|9901', 'tiger:cd:9901'],
      ['2024|cd|9904', 'tiger:cd:9904'],
    ]);
  });
});
