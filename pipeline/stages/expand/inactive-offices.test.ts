// Regression tests for non-elected special districts, inactive local offices, Illinois small
// township assessor statutory removal (35 ILCS 200/2-5), Texas constable source citations, and
// live-ballot precedence guards.
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BOfficeSchema } from '@citizenrun/shared';
import type { BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { loadSources, sourceHosts } from '../../lib/data-files.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { repoRoot } from '../shared/repo.ts';
import {
  applyVerifiedBoardSizes,
  loadVerifiedBoardSizes,
  verifiedBoardSizesForState,
} from './board-sizes.ts';

function sampleOffice(overrides: Partial<BOffice>): BOffice {
  return BOfficeSchema.parse({
    source_key: 'test-office',
    slug: 'test-office',
    jurisdiction_key: 'census:100001',
    district_key: 'census:100001',
    office_type_id: 'special-district-other',
    title: 'Sample Board',
    placeholder: true,
    seat_count_known: false,
    seats: 1,
    body_size: null,
    seats_up_next: null,
    vacant_seats_up_next: null,
    term_years: null,
    term_limit_terms: null,
    partisan: null,
    party_selection: null,
    electorate: null,
    pay_annual_cents: null,
    pay_kind: null,
    pay_amount_cents: null,
    pay_period: null,
    pay_change_note: null,
    benefits: null,
    hours_per_week: null,
    full_time: null,
    meeting_times: null,
    fits_day_job: null,
    filing_fee_cents: null,
    signatures_required: null,
    where_to_file: null,
    eligibility: null,
    field_meta: {},
    ...overrides,
  });
}

function sampleRef(overrides: Partial<OfficeRefRow>): OfficeRefRow {
  return OfficeRefRowSchema.parse({
    slug: 'test-office',
    identity: 'census:100001|special-district-other|census:100001',
    origin: 's04-expand',
    template_key: null,
    jurisdiction_key: 'census:100001',
    jurisdiction_kind: 'special_district',
    district_key: 'census:100001',
    county_geoid: null,
    office_type_id: 'special-district-other',
    party: null,
    party_selection: null,
    partisan: null,
    schedule: null,
    track_set: null,
    stagger: [],
    stagger_group: null,
    seats: 1,
    body_size: null,
    term_years: null,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: null,
    ...overrides,
  });
}

/** Baseline office counts per state used to enforce the strict <20% per-state removal cap. */
const STATE_OFFICE_BASELINES: Readonly<Record<string, number>> = {
  AL: 2390,
  AR: 4339,
  AZ: 1008,
  CA: 5175,
  CO: 4528,
  CT: 2454,
  FL: 3227,
  GA: 2659,
  ID: 2431,
  IL: 17735,
  IN: 5553,
  KS: 7872,
  KY: 4255,
  LA: 2509,
  MA: 5416,
  MD: 773,
  ME: 1780,
  MI: 7941,
  MN: 8614,
  MO: 7217,
  MS: 3092,
  MT: 2164,
  ND: 5617,
  NE: 4068,
  NJ: 1886,
  NM: 1121,
  NV: 559,
  NY: 9294,
  OH: 10285,
  OK: 3600,
  OR: 1714,
  PA: 11861,
  SC: 2056,
  SD: 4176,
  TN: 2319,
  TX: 11215,
  WA: 2864,
  WI: 7774,
  WV: 1557,
};

describe('non-elected special districts and inactive local offices', () => {
  it('loads modular non-elected special district and inactive local office removal rules with citable URLs', async () => {
    const file = await loadVerifiedBoardSizes();
    const sources = await loadSources();
    const uncitable = new Set(
      sources
        .filter((row) => row.forbidden && !(row.mode === 'manual' && row.owner_item !== undefined))
        .flatMap((row) => sourceHosts(row)),
    );

    expect(file.removals.length).toBeGreaterThanOrEqual(4700);
    expect(file.removals.filter((r) => r.reason === 'landowners_or_members').length).toBe(0);
    expect(file.removals.filter((r) => r.reason === 'unverified_electorate').length).toBe(0);
    expect(
      file.removals.filter((r) => r.reason === 'office_not_elected').length,
    ).toBeGreaterThanOrEqual(2750);
    expect(
      file.removals.filter(
        (r) =>
          r.state === 'KS' &&
          r.office_type_id === 'special-district-other' &&
          r.template_key === 'cemetery-district-directors',
      ),
    ).toHaveLength(54);
    expect(file.removals.some((r) => r.office_type_id === 'special-district-board')).toBe(false);

    for (const row of file.removals) {
      const host = new URL(row.source_url).hostname.toLowerCase();
      expect(
        [...uncitable].some((h) => host === h || host.endsWith(`.${h}`)),
        row.source_url,
      ).toBe(false);
    }
  });

  it('keeps verified voter-elected, landowner-held, and unverified special districts active', async () => {
    const file = await loadVerifiedBoardSizes();
    const removedUnits = new Set(
      file.removals
        .filter((r) => r.office_type_id === 'special-district-other')
        .map((r) => `${r.state}|${r.unit_key}`),
    );

    // Florida community development districts verified as voter-elected on 2024/2026 notices.
    for (const [unitKey, label] of [
      ['census:236003', 'Beach Road Golf Estates CDD'],
      ['census:217806', 'Tampa Palms Open Space and Transportation CDD'],
      ['census:102048', 'Cypress Creek of Hillsborough County CDD'],
      ['census:236035', 'Terra Bella CDD'],
      ['census:247397', 'Celebration Pointe CDD No. 1'],
      ['census:219660', 'Parker Road CDD'],
    ] as const) {
      expect(removedUnits.has(`FL|${unitKey}`), `${label} (${unitKey})`).toBe(false);
    }

    // Held voter-elected, landowner-elected, and unverified boards must never be removed.
    for (const [state, unitKey, label] of [
      ['GA', 'census:144730', 'Macon Water Authority'],
      ['WA', 'census:212340', 'Wenatchee Valley Fire Department'],
      ['GA', 'census:218760', 'Gwinnett Place Community Improvement District'],
      ['GA', 'census:218761', 'Evermore Community Improvement District'],
      ['AL', 'census:141079', 'Highland Health Systems'],
      ['IL', 'census:125710', 'McHenry County Conservation District'],
      ['MI', 'census:128565', 'Galien River Sanitary District'],
      ['MI', 'census:217090', 'Powderhorn Area Utility District'],
      ['CA', 'census:123296', 'Mojave Air and Space Port'],
      ['SC', 'census:205373', 'Holly Springs Fire and Rescue District'],
    ] as const) {
      expect(removedUnits.has(`${state}|${unitKey}`), `${label} (${unitKey})`).toBe(false);

      const slugKey = `${state.toLowerCase()}-${unitKey.replace(':', '-')}`;
      const stateData = verifiedBoardSizesForState(file, state);
      const out = applyVerifiedBoardSizes({
        data: stateData,
        checkedAt: '2026-12-30T00:00:00.000Z',
        offices: [
          sampleOffice({
            source_key: slugKey,
            slug: slugKey,
            jurisdiction_key: unitKey,
            district_key: unitKey,
            title: label,
          }),
        ],
        officeRefs: [
          sampleRef({
            slug: slugKey,
            jurisdiction_key: unitKey,
            district_key: unitKey,
          }),
        ],
        officePowers: [],
      });
      expect(out.offices, `${label} must remain active`).toHaveLength(1);
      expect(out.removed, `${label} must not be removed`).toBe(0);
    }
  });

  it('enforces the strict <20% per-state office removal cap across every state', async () => {
    const [sdText, localText] = await Promise.all([
      readFile(
        join(repoRoot(), 'data/board-size-rules/non-elected-special-districts.yaml'),
        'utf8',
      ),
      readFile(join(repoRoot(), 'data/board-size-rules/inactive-local-offices.yaml'), 'utf8'),
    ]);
    const sdDoc = parse(sdText) as { removals: readonly { state: string }[] };
    const localDoc = parse(localText) as { removals: readonly { state: string }[] };

    const countsByState = new Map<string, number>();
    for (const row of [...sdDoc.removals, ...localDoc.removals]) {
      countsByState.set(row.state, (countsByState.get(row.state) ?? 0) + 1);
    }
    // Include the 728 Illinois small-township assessor offices removed via il/counties.yaml.
    countsByState.set('IL', (countsByState.get('IL') ?? 0) + 728);

    for (const [state, count] of countsByState) {
      const baseline = STATE_OFFICE_BASELINES[state];
      expect(baseline, `baseline missing for ${state}`).toBeDefined();
      const ratio = count / (baseline ?? 1);
      expect(
        ratio,
        `${state} removal share ${(ratio * 100).toFixed(2)}% exceeds 20% cap`,
      ).toBeLessThan(0.2);
    }
  });

  it('gives confirmed 2027 ballots precedence over both special-district and targeted local office removals', async () => {
    const file = await loadVerifiedBoardSizes();

    // Pick a real FL appointed special district removal and a real OH village-clerk removal.
    const flRemoval = file.removals.find(
      (r) => r.state === 'FL' && r.reason === 'appointed_not_elected',
    );
    const ohRemoval = file.removals.find(
      (r) =>
        r.state === 'OH' && r.reason === 'office_not_elected' && r.template_key === 'village-clerk',
    );
    expect(flRemoval).toBeDefined();
    expect(ohRemoval).toBeDefined();
    if (flRemoval === undefined || ohRemoval === undefined) return;

    const flData = verifiedBoardSizesForState(file, 'FL');
    const flOffice = sampleOffice({
      source_key: 'fl-test-appointed-sd',
      slug: 'fl-test-appointed-sd',
      jurisdiction_key: flRemoval.unit_key,
      district_key: flRemoval.unit_key,
      office_type_id: 'special-district-other',
      title: 'Test Appointed Special District Board',
    });
    const flRef = sampleRef({
      slug: 'fl-test-appointed-sd',
      jurisdiction_key: flRemoval.unit_key,
      district_key: flRemoval.unit_key,
      office_type_id: 'special-district-other',
    });

    // Without 2027 ballot proof, the appointed special district blank is removed.
    const flWithoutBallot = applyVerifiedBoardSizes({
      data: flData,
      checkedAt: '2026-12-30T00:00:00.000Z',
      offices: [flOffice],
      officeRefs: [flRef],
      officePowers: [],
    });
    expect(flWithoutBallot.removed).toBe(1);
    expect(flWithoutBallot.offices).toHaveLength(0);

    // With a confirmed 2027 ballot for that district, the removal is skipped.
    const flWithBallot = applyVerifiedBoardSizes({
      data: flData,
      checkedAt: '2026-12-30T00:00:00.000Z',
      offices: [flOffice],
      officeRefs: [flRef],
      officePowers: [],
      confirmedElectedOffices: new Set([flOffice.slug]),
    });
    expect(flWithBallot.removed).toBe(0);
    expect(flWithBallot.skippedConfirmedElected).toBe(1);
    expect(flWithBallot.offices).toHaveLength(1);

    const ohData = verifiedBoardSizesForState(file, 'OH');
    const ohOffice = sampleOffice({
      source_key: 'oh-test-village-clerk',
      slug: 'oh-test-village-clerk',
      jurisdiction_key: ohRemoval.unit_key,
      district_key: ohRemoval.unit_key,
      office_type_id: 'city-officer',
      title: 'Test Village Clerk',
      placeholder: false,
      seat_count_known: true,
      seats: 1,
    });
    const ohRef = sampleRef({
      slug: 'oh-test-village-clerk',
      template_key: 'village-clerk',
      jurisdiction_key: ohRemoval.unit_key,
      jurisdiction_kind: 'city',
      district_key: ohRemoval.unit_key,
      office_type_id: 'city-officer',
      seats: 1,
    });

    // Without 2027 ballot proof, the targeted village-clerk office is removed.
    const ohWithoutBallot = applyVerifiedBoardSizes({
      data: ohData,
      checkedAt: '2026-12-30T00:00:00.000Z',
      offices: [ohOffice],
      officeRefs: [ohRef],
      officePowers: [],
    });
    expect(ohWithoutBallot.removed).toBe(1);
    expect(ohWithoutBallot.offices).toHaveLength(0);

    // With a confirmed 2027 ballot, the targeted removal is skipped.
    const ohWithBallot = applyVerifiedBoardSizes({
      data: ohData,
      checkedAt: '2026-12-30T00:00:00.000Z',
      offices: [ohOffice],
      officeRefs: [ohRef],
      officePowers: [],
      confirmedElectedOffices: new Set([`${ohRemoval.unit_key}|city-officer|village-clerk`]),
    });
    expect(ohWithBallot.removed).toBe(0);
    expect(ohWithBallot.skippedConfirmedElected).toBe(1);
    expect(ohWithBallot.offices).toHaveLength(1);
  });

  it('cites the TCOLE statewide workbook for all 152 Texas constable rows and omits Morgantown WV city-council', async () => {
    const file = await loadVerifiedBoardSizes();
    const txConstables = file.sizes.filter(
      (r) =>
        r.state === 'TX' &&
        r.office_type_id === 'county-row-other' &&
        r.template_key === 'constable',
    );
    expect(txConstables).toHaveLength(152);
    for (const row of txConstables) {
      expect(file.sources[row.source]?.url, row.unit_key).toBe(
        'https://www.tcole.texas.gov/document/racial-profiling-comprehensive-12.xlsx',
      );
    }

    // Morgantown WV elects seven separate ward offices; no whole-body city-council row remains.
    expect(
      file.sizes.some(
        (r) =>
          r.state === 'WV' && r.unit_key === 'census:225856' && r.office_type_id === 'city-council',
      ),
    ).toBe(false);
  });

  it('removes township-assessor-small from data/templates/il/counties.yaml under 35 ILCS 200/2-5', async () => {
    const text = await readFile(join(repoRoot(), 'data/templates/il/counties.yaml'), 'utf8');
    const doc = parse(text) as {
      government_types: readonly { key: string; offices: readonly { key: string }[] }[];
    };
    const township = doc.government_types.find((g) => g.key === 'township');
    expect(township).toBeDefined();
    expect(township?.offices.some((o) => o.key === 'township-assessor-small')).toBe(false);
    expect(township?.offices.some((o) => o.key === 'township-assessor')).toBe(true);
  });

  it('keeps landowner-elected, unverified-electorate, and dated-ballot special districts off the removal list', async () => {
    const text = await readFile(
      join(repoRoot(), 'data/board-size-rules/non-elected-special-districts.yaml'),
      'utf8',
    );
    const doc = parse(text) as {
      removals: readonly { state: string; unit_key: string; reason: string }[];
    };

    const retainedReasons = new Set(['landowners_or_members', 'unverified_electorate']);
    const badReasons = doc.removals.filter((r) => retainedReasons.has(r.reason));
    expect(badReasons, 'landowner-elected and unverified districts must remain active').toEqual([]);

    const confirmedElected = new Set([
      'census:207053',
      'census:218201',
      'census:251557',
      'census:113860',
    ]);
    const badUnits = doc.removals.filter((r) => confirmedElected.has(r.unit_key));
    expect(badUnits, 'confirmed voter-elected boards must not be removed').toEqual([]);

    const cyclesDir = join(repoRoot(), 'data/local-cycles');
    const cycleFiles = (await readdir(cyclesDir)).filter((f) => f.endsWith('.yaml'));
    const datedUnits = new Set<string>();
    for (const fileName of cycleFiles) {
      const cycleText = await readFile(join(cyclesDir, fileName), 'utf8');
      for (const match of cycleText.matchAll(/\b(census:\d+)\b/g)) {
        const key = match[1];
        if (key !== undefined) datedUnits.add(key);
      }
    }
    const datedRemovals = doc.removals.filter((r) => datedUnits.has(r.unit_key));
    expect(
      datedRemovals,
      'removed special districts must not have dated local election cycles',
    ).toEqual([]);
  });

  it('keeps Nelsonville director of law and unprinted-uncontested Ohio county offices off inactive-local-offices.yaml', async () => {
    const text = await readFile(
      join(repoRoot(), 'data/board-size-rules/inactive-local-offices.yaml'),
      'utf8',
    );
    const doc = parse(text) as {
      removals: readonly { state: string; unit_key: string; template_key?: string }[];
    };
    const ohKeys = new Set(
      doc.removals
        .filter((r) => r.state === 'OH')
        .map((r) => `${r.unit_key}|${r.template_key ?? ''}`),
    );
    for (const held of [
      'census:132394|city-director-of-law', // Nelsonville city
      'census:172329|city-auditor', // Springfield city (Clark County)
      'census:172332|city-director-of-law', // Milford city (Clermont County)
      'census:132467|city-treasurer', // Steubenville city (Jefferson County)
      'census:172535|city-auditor', // Piqua city (Miami County)
      'census:132540|city-auditor', // Lebanon city (Warren County)
      'census:132386|larger-village-clerk', // Bluffton village (Allen County)
      'census:194866|larger-village-treasurer', // Swanton village (Fulton County)
    ]) {
      expect(ohKeys.has(held), held).toBe(false);
    }
  });

  it('annotates proof strength and statutory citations on every non-elected special district removal', async () => {
    const text = await readFile(
      join(repoRoot(), 'data/board-size-rules/non-elected-special-districts.yaml'),
      'utf8',
    );
    const doc = parse(text) as {
      removals: readonly {
        state: string;
        unit_key: string;
        office_type_id: string;
        proof_strength?: string;
        citation?: string;
        source_url: string;
      }[];
    };
    expect(doc.removals.length).toBe(1763);
    expect(doc.removals.every((r) => r.office_type_id === 'special-district-other')).toBe(true);
    expect(
      doc.removals.every(
        (r) => r.proof_strength === 'law_or_register' || r.proof_strength === 'kind_summary',
      ),
    ).toBe(true);
    expect(doc.removals.filter((r) => r.proof_strength === 'law_or_register').length).toBe(1282);
    expect(doc.removals.filter((r) => r.proof_strength === 'kind_summary').length).toBe(481);
    expect(doc.removals.filter((r) => r.citation !== undefined).length).toBeGreaterThan(1500);
  });

  it('rejects unknown office_type_id values when loading board-size rule files or building state maps', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'board-sizes-unknown-type-'));
    try {
      await mkdir(join(dir, 'data', 'board-size-rules'), { recursive: true });
      await writeFile(
        join(dir, 'data', 'verified-board-sizes.yaml'),
        'schema_version: 1\nsources: []\nsizes: []\nremovals: []\n',
        'utf8',
      );
      await writeFile(
        join(dir, 'data', 'board-size-rules', 'bad-removal.yaml'),
        [
          'schema_version: 1',
          'sources: []',
          'sizes: []',
          'removals:',
          '  - state: ZZ',
          '    unit_key: census:900001',
          '    office_type_id: special-district-board',
          '    reason: appointed_not_elected',
          '    source_url: https://example.gov/statute',
          '',
        ].join('\n'),
        'utf8',
      );

      await expect(loadVerifiedBoardSizes(dir)).rejects.toThrow(
        /unknown office_type_id "special-district-board"/,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }

    expect(() =>
      verifiedBoardSizesForState(
        {
          schema_version: 1,
          sources: [{ url: 'https://example.gov/statute' }],
          sizes: [
            {
              state: 'ZZ',
              unit_key: 'census:900002',
              office_type_id: 'nonexistent-board-type',
              seats: 5,
              basis: 'statute_fixed',
              source: 0,
            },
          ],
          removals: [],
        },
        'ZZ',
      ),
    ).toThrow(/unknown office_type_id "nonexistent-board-type"/);
  });
});
