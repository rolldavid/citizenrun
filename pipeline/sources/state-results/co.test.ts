import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import { loadSources } from '../../lib/data-files.ts';
import { SOURCE, SOURCE_IDS } from './co.ts';
import { resolveResultContest } from './contest.ts';
import type { InventoryResolveContext } from './contest.ts';
import type { ContestTally, ResultsState } from './types.ts';

const ZIP = join(
  import.meta.dirname,
  '../../__fixtures__/state-results/co/detailxml-2024-11-05-cut.zip',
);
const URL_OF = 'https://results.enr.clarityelections.com/CO/122598/367167/reports/detailxml.zip';

/** A fixture state code, outside StateCode (00 section 4.8): the rule, unit and office are made up. */
const ZZ = 'ZZ' as ResultsState;
const SLUG = 'zz-erie-town-council-district-2';
const KEY = 'ZZ|census:900020|city-council|2';
const ELECTION = `${SLUG}|2024-11-05|general|`;

function zzContext(): ParseContext {
  return {
    state: 'ZZ',
    today: '2026-12-06',
    checkedAt: '2026-12-06T00:00:00.000Z',
    jurisdictions: [],
    districts: [],
    offices: [
      {
        slug: SLUG,
        title: 'Erie town Council, District 2',
        jurisdictionKey: 'census:900020',
        districtKey: 'parent_fallback:census:900020:2',
        officeTypeId: 'city-council',
        seats: 1,
        placeholder: false,
      },
    ],
    elections: [
      { key: ELECTION, officeSlug: SLUG, date: '2024-11-05', kind: 'general', party: null },
    ],
    tracks: [],
    officeholders: [],
  };
}

const INVENTORY: InventoryResolveContext = {
  rules: [
    {
      state: 'ZZ',
      source: 'co-sos-results',
      office_pattern: '^Town of (?<unit>.+) Council Member - District (?<seat>\\d{1,3})$',
      office_type_id: 'city-council',
      unit_kind: 'city',
      unit_from: 'unit',
      strip_words: ['town'],
      district_from: 'seat',
      title: 'Council',
    },
  ],
  units: [
    {
      key: 'census:900020',
      kind: 'city',
      name: 'Erie town',
      folded: 'erie town',
      countyGeoids: ['99001', '99002'],
      active: true,
    },
  ],
  offices: [
    {
      slug: SLUG,
      identity: `contest:${KEY}`,
      jurisdiction_key: 'census:900020',
      office_type_id: 'city-council',
      district_key: 'parent_fallback:census:900020:2',
    },
  ],
};

function erie(list: readonly ContestTally[]): ContestTally {
  const found = list.find((t) => t.contestName === 'Town of Erie Council Member - District 2');
  if (found === undefined) throw new Error('no Erie contest');
  return found;
}

describe('co-sos-results', () => {
  it('Colorado resolves through the inventory', async () => {
    expect(SOURCE).toMatchObject({
      id: 'co-sos-results',
      state: 'CO',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
    });
    const tally = erie(await SOURCE.parse(new Uint8Array(readFileSync(ZIP)), '2024-11-05'));
    expect(
      resolveResultContest(ZZ, tally, '2024-11-05', URL_OF, zzContext(), SOURCE, INVENTORY),
    ).toEqual({ officeSlug: SLUG, kind: 'general', party: null, electionKey: ELECTION });
    // Without the inventory nothing is placed: Colorado has no filing contest map.
    expect(
      resolveResultContest(ZZ, tally, '2024-11-05', URL_OF, zzContext(), SOURCE, null),
    ).toBeNull();
  });

  it('its id is a results host of data/sources.yaml', async () => {
    const entry = (await loadSources()).find((s) => s.id === SOURCE_IDS[0]);
    expect(entry).toMatchObject({ state: 'CO', results_host: true });
    expect(entry?.hosts).toContain('results.enr.clarityelections.com');
  });
});
