import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonSchema,
  BResultSchema,
} from '@citizenrun/shared';
import type { BJurisdiction, BOffice, BOfficeholder, BPerson } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  holder as baseHolder,
  office as baseOffice,
  person as basePerson,
} from '../../bundle/testing/rows.ts';
import {
  OK_FILINGS_EXTRACT_URL,
  OK_FILINGS_SOURCE_ID,
  OK_FILINGS_STATE,
} from '../../filings/adapters/ok-filings/adapter.ts';
import { putRawSnapshot } from '../../filings/raw-snapshot.ts';
import { loadUnopposedRules } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  containsPii,
  parseCancellationNotice,
} from '../../sources/state-local-rosters/unopposed-winners.ts';
import type { UnopposedWinnerRecord } from '../../sources/state-local-rosters/unopposed-winners.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { deriveHolders } from './holders.ts';
import {
  buildOkUnopposedEvidenceRows,
  collectUnopposedEvidence,
  loadUncontestedWinnersForState,
  loadUncontestedWinnersWithReceipt,
  matchUnopposedWinnersToOffices,
  resolveUnopposedWinnersToUnifiedInputs,
  toUnopposedEvidenceRow,
  unopposedWinnersToResults,
} from './unopposed-holders.ts';
import type {
  JurisdictionMatchInfo,
  UnopposedEvidenceInput,
  UnopposedRoutingReceipt,
} from './unopposed-holders.ts';
import { mergeUnifiedWinnersIntoResults } from './winner-writer.ts';

function makeOffice(overrides: Partial<BOffice> & { slug: string; title: string }): BOffice {
  return BOfficeSchema.parse(
    baseOffice(overrides.slug, {
      jurisdiction_key: 'census:100001',
      district_key: 'tiger:place:0600001',
      office_type_id: 'city-council',
      seats: 1,
      body_size: overrides.body_size ?? overrides.seats ?? 1,
      term_years: 4,
      partisan: false,
      ...overrides,
    }),
  );
}

const JAN_FIRST_START: TermStartRule = {
  month: 1,
  day: 1,
  nth_weekday: null,
  year_offset: 1,
};

const DEC_FIRST_START: TermStartRule = {
  month: 12,
  day: 1,
  nth_weekday: null,
  year_offset: 0,
};

describe('unopposed-winners derivation wiring', () => {
  it('seats Path A (CFMR009 explicit off-ballot flag) only on or after cited term start and holds before handover', () => {
    const office = makeOffice({
      slug: 'ca-oakland-water-board-division-2',
      jurisdiction_key: 'census:101001',
      title: 'Oakland Water District Board of Directors, Division 2',
      office_type_id: 'water-district-board',
    });
    const cfmr009 = [
      'COUNTY OF ALAMEDA - CANDIDATE LISTING (CFMR009)',
      '------------------------------------------------',
      'Contest: Board of Directors, Division 2 | Vote For: 1',
      'Candidate: Elena Morales | Party: Nonpartisan | Status: Qualified | On Ballot: No',
      'Residence Address: 123 Private Ln, Oakland, CA 94601',
      'Phone: 510-555-0199',
    ].join('\n');

    const evidence: readonly UnopposedEvidenceInput[] = [
      {
        kind: 'explicit_report',
        format: 'ca-cfmr009',
        raw: cfmr009,
        options: {
          state: 'CA',
          jurisdiction: 'Oakland Water District',
          electionDate: '2026-11-03',
          sourceUrl: 'https://www.acvote.org/reports/2026/cfmr009.txt',
        },
      },
    ];
    const jurisdictionNames = new Map([['census:101001', 'Oakland Water District']]);
    const termStarts = new Map([[office.slug, DEC_FIRST_START]]);

    // Before December 1, 2026 term start: must NEVER seat, must emit an ElectRow instead.
    const beforeStart = deriveHolders({
      today: '2026-11-20',
      state: 'CA',
      offices: [office],
      termStarts,
      results: [],
      resultsCheckedAt: '2026-11-20T12:00:00.000Z',
      datasetOf: () => 'fixture',
      holders: [],
      people: new Map(),
      unopposedEvidence: evidence,
      jurisdictionNames,
    });
    expect(beforeStart.officeholders).toHaveLength(0);
    expect(beforeStart.elects).toHaveLength(1);
    expect(beforeStart.elects[0]?.name).toBe('Elena Morales');
    expect(beforeStart.elects[0]?.takes_office_on).toBe('2026-12-01');

    // On/after December 1, 2026 term start: seats cleanly with statutory provenance and zero PII.
    const onStart = deriveHolders({
      today: '2026-12-01',
      state: 'CA',
      offices: [office],
      termStarts,
      results: [],
      resultsCheckedAt: '2026-12-01T12:00:00.000Z',
      datasetOf: () => 'fixture',
      holders: [],
      people: new Map(),
      unopposedEvidence: evidence,
      jurisdictionNames,
    });
    expect(onStart.elects).toHaveLength(0);
    expect(onStart.officeholders).toHaveLength(1);
    expect(onStart.people[0]?.name).toBe('Elena Morales');
    expect(onStart.officeholders[0]?.field_meta['person']?.rule_citation).toBe(
      'CA Elec. Code 10515 / 10229 (CFMR009)',
    );
    expect(onStart.counts['unopposed_derived_holders']).toBe(1);
    expect(JSON.stringify(onStart)).not.toMatch(/123 Private|555-0199/iu);
  });

  it('wires Path B (set subtraction) with strict policy safety gates and Path C (cancellation notices)', () => {
    const flOffice = makeOffice({
      slug: 'fl-leon-county-clerk',
      jurisdiction_key: 'census:102001',
      title: 'Leon County Clerk of the Circuit Court',
      office_type_id: 'county-clerk',
      partisan: true,
    });
    const txOffice = makeOffice({
      slug: 'tx-buda-mayor',
      jurisdiction_key: 'census:103001',
      title: 'Buda Mayor',
      office_type_id: 'mayor',
    });
    const blockedOffice = makeOffice({
      slug: 'tx-buda-council-place-2',
      jurisdiction_key: 'census:103001',
      title: 'Buda City Council, Place 2',
      office_type_id: 'city-council',
    });

    const jurisdictionNames = new Map([
      ['census:102001', 'Leon County'],
      ['census:103001', 'City of Buda'],
    ]);

    const evidence: readonly UnopposedEvidenceInput[] = [
      // Path B allowed (`off_ballot_declared`, post-deadline snapshot, not on contested ballot).
      {
        kind: 'set_subtraction',
        input: {
          state: 'FL',
          policy: 'off_ballot_declared',
          snapshotDate: '2026-06-25',
          finalDeadlineDate: '2026-06-19',
          electionDate: '2026-11-03',
          sourceUrl: 'https://dos.fl.gov/elections/2026/qualified-filers.csv',
          statutoryBasis: 'FL Stat. 101.151(7)',
          contestedBallotKeys: ['leon county sheriff'],
          filers: [
            {
              contestKey: 'leon county clerk of the circuit court',
              officeTitle: 'Clerk of the Circuit Court',
              jurisdiction: 'Leon County',
              magnitude: 1,
              candidateName: 'Gwen Marshall',
              party: 'Democratic',
              status: 'Qualified',
            },
          ],
        },
      },
      // Path B blocked (`writein_can_beat`): must NEVER seat anyone.
      {
        kind: 'set_subtraction',
        input: {
          state: 'TX',
          policy: 'writein_can_beat',
          snapshotDate: '2026-09-01',
          finalDeadlineDate: '2026-08-24',
          electionDate: '2026-11-03',
          sourceUrl: 'https://ci.buda.tx.us/elections/2026/filers.csv',
          contestedBallotKeys: [],
          filers: [
            {
              contestKey: 'buda city council place 2',
              officeTitle: 'City Council, Place 2',
              jurisdiction: 'City of Buda',
              magnitude: 1,
              candidateName: 'Blocked Candidate',
              status: 'Qualified',
            },
          ],
        },
      },
      // Path C (TX Form 13-2 Order of Cancellation) with explicit vacancy line.
      {
        kind: 'cancellation_notice',
        format: 'tx-form-13',
        rawText: [
          'ORDER OF CANCELLATION (Form 13-2)',
          'Pursuant to Texas Election Code 2.053, the election is hereby cancelled.',
          'Mayor | Lee Urbanovsky - declared elected',
          'City Council, Place 3 (Seats: 1) | No candidates filed',
        ].join('\n'),
        options: {
          jurisdiction: 'City of Buda',
          electionDate: '2026-05-02',
          sourceUrl: 'https://ci.buda.tx.us/elections/2026/form-13-2.pdf',
        },
      },
    ];

    // On 2026-12-24:
    // - TX Mayor (2026-05-02 election, >100 days elapsed without cited term start) seats.
    // - FL Clerk (2026-11-03 election, cited Jan 1, 2027 start) is held as elect (NOT seated!).
    // - Blocked writein_can_beat candidate is rejected completely.
    const out = deriveHolders({
      today: '2026-12-24',
      offices: [flOffice, txOffice, blockedOffice],
      termStarts: new Map([[flOffice.slug, JAN_FIRST_START]]),
      results: [],
      resultsCheckedAt: '2026-12-24T12:00:00.000Z',
      datasetOf: () => 'fixture',
      holders: [],
      people: new Map(),
      unopposedEvidence: evidence,
      jurisdictionNames,
    });

    expect(out.officeholders.map((h) => [h.office_key, h.person_key])).toEqual([
      ['tx-buda-mayor', 'result:tx-buda-mayor:lee urbanovsky'],
    ]);
    expect(out.elects.map((e) => [e.office_key, e.name, e.takes_office_on])).toEqual([
      ['fl-leon-county-clerk', 'Gwen Marshall', '2027-01-01'],
    ]);
    expect(out.counts['unopposed_vacancies']).toBe(1);
    expect(JSON.stringify(out)).not.toContain('Blocked Candidate');

    // Once Jan 1, 2027 arrives, FL Clerk transitions from elect to seated holder with Democratic party.
    const jan2027 = deriveHolders({
      today: '2027-01-01',
      offices: [flOffice],
      termStarts: new Map([[flOffice.slug, JAN_FIRST_START]]),
      results: [],
      resultsCheckedAt: '2027-01-01T12:00:00Z',
      datasetOf: () => 'fixture',
      holders: [],
      people: new Map(),
      unopposedEvidence: evidence,
      jurisdictionNames,
    });
    expect(jan2027.officeholders).toHaveLength(1);
    expect(jan2027.people[0]?.name).toBe('Gwen Marshall');
    expect(jan2027.people[0]?.party).toBe('democratic');
  });

  it('gives certified ballot results strict precedence and rejects entries without electionDate', () => {
    const office = makeOffice({
      slug: 'ut-sandy-mayor',
      jurisdiction_key: 'census:104001',
      title: 'Sandy Mayor',
      office_type_id: 'mayor',
    });

    const certifiedBallot = BResultSchema.parse({
      source_key: 'ut-sandy-mayor|2025-11-04|general|',
      office_key: office.slug,
      election_key: null,
      election_date: '2025-11-04',
      kind: 'general',
      party: null,
      turnout_class: 'odd_year_general',
      total_votes: 12000,
      winner_votes: 7500,
      margin_votes: 3000,
      contested: true,
      yes_votes: null,
      no_votes: null,
      retained: null,
      candidates: [{ name: 'Monica Zoltanski', party: null, votes: 7500, winner: true }],
      certified: true,
      source_url: 'https://slco.org/clerk/elections/2025-canvass.pdf',
      checked_at: '2025-11-20T12:00:00.000Z',
    });

    const noticeEvidence: readonly UnopposedEvidenceInput[] = [
      {
        kind: 'cancellation_notice',
        format: 'ut-pmn',
        rawText:
          'Notice of Cancellation of Municipal Election (20A-1-206)\nMayor | Alternate Person',
        options: {
          jurisdiction: 'Sandy',
          electionDate: '2025-11-04',
          sourceUrl: 'https://www.utah.gov/pmn/notice/12345',
        },
      },
      {
        kind: 'cancellation_notice',
        format: 'ut-pmn',
        rawText:
          'Notice of Cancellation of Municipal Election (20A-1-206)\nMayor | Dateless Person',
        options: {
          jurisdiction: 'Sandy',
          electionDate: null,
          sourceUrl: 'https://www.utah.gov/pmn/notice/12346',
        },
      },
    ];

    const out = deriveHolders({
      today: '2026-12-24',
      state: 'UT',
      offices: [office],
      termStarts: new Map([[office.slug, JAN_FIRST_START]]),
      results: [certifiedBallot],
      resultsCheckedAt: '2026-12-24T12:00:00.000Z',
      datasetOf: () => 'ut-results',
      holders: [],
      people: new Map(),
      unopposedEvidence: noticeEvidence,
      jurisdictionNames: new Map([['census:104001', 'Sandy city']]),
    });

    expect(out.people.map((p) => p.name)).toEqual(['Monica Zoltanski']);
    expect(out.counts['unopposed_superseded_by_ballot']).toBe(1);
    expect(out.counts['unopposed_missing_election_date']).toBe(1);

    // Direct helper check: unmatched offices are reported without guessing.
    const collected = collectUnopposedEvidence(noticeEvidence.slice(0, 1));
    const matchRes = matchUnopposedWinnersToOffices({
      winners: collected.winners,
      offices: [],
    });
    expect(matchRes.matched).toHaveLength(0);
    expect(matchRes.unmatched).toHaveLength(1);

    const firstWinner = collected.winners[0];
    expect(firstWinner).toBeDefined();
    if (firstWinner === undefined) return;
    const conv = unopposedWinnersToResults({
      entries: [{ officeSlug: office.slug, winner: firstWinner.winner }],
      checkedAt: '2026-12-24T12:00:00Z',
    });
    expect(conv.results).toHaveLength(1);
    expect(conv.results[0]?.certified).toBe(true);
    expect(conv.results[0]?.contested).toBe(false);
    expect(conv.results[0]?.total_votes).toBeNull();
    expect(conv.results[0]?.winner_votes).toBeNull();
  });

  it('resolves real Pinal County AZ Aug 26, 2026 resolution with county-scoped officeSlugs: 39 of 77 names seat cleanly, 0 in another county', async () => {
    const fixturePath = join(
      dirname(fileURLToPath(import.meta.url)),
      '..',
      '..',
      'sources',
      'state-local-rosters',
      '__fixtures__',
      'pinal-2026-08-26-ed01.txt',
    );
    const pinalText = readFileSync(fixturePath, 'utf8');
    const parsed = parseCancellationNotice('az-cancellation', pinalText, {
      sourceUrl:
        'https://public.destinyhosted.com/pinaldocs/2026/BOS/20260826_233/2300_RESOLUTION%20NO%20082626-ED-01.pdf',
    });
    expect(parsed.winners).toHaveLength(77);

    const rules = await loadUnopposedRules();
    const offices: BOffice[] = [];
    const jurisdictions = new Map<string, JurisdictionMatchInfo>();
    const termStarts = new Map<string, TermStartRule>();

    const addDistrict = (spec: {
      slug: string;
      jurKey: string;
      unitName: string;
      county: string;
      title: string;
      officeTypeId: string;
      seats: number;
      placeholder?: boolean;
    }) => {
      const off = makeOffice({
        slug: spec.slug,
        jurisdiction_key: spec.jurKey,
        title: spec.title,
        office_type_id: spec.officeTypeId,
        seats: spec.seats,
        body_size: spec.seats,
        placeholder: spec.placeholder ?? false,
      });
      offices.push(off);
      jurisdictions.set(spec.jurKey, { name: spec.unitName, county: spec.county });
      termStarts.set(spec.slug, JAN_FIRST_START);
    };

    // 11 Pinal school districts (3 seats each -> 24 winners seat)
    for (const [slug, unitName] of [
      ['az-pinal-casa-grande-esd-board', 'Casa Grande Elementary District'],
      ['az-pinal-coolidge-usd-board', 'Coolidge Unified District'],
      ['az-pinal-eloy-esd-board', 'Eloy Elementary District'],
      ['az-pinal-florence-usd-board', 'Florence Unified District'],
      ['az-pinal-jo-combs-usd-board', 'J.O. Combs Unified District'],
      ['az-pinal-oracle-usd-board', 'Oracle Unified District'],
      ['az-pinal-picacho-esd-board', 'Picacho Elementary District'],
      ['az-pinal-red-rock-esd-board', 'Red Rock Elementary District'],
      ['az-pinal-sacaton-esd-board', 'Sacaton Elementary District'],
      ['az-pinal-santa-cruz-valley-uhsd-board', 'Santa Cruz Valley Union High School District'],
      ['az-pinal-superior-usd-board', 'Superior Unified District'],
    ] as const) {
      addDistrict({
        slug,
        jurKey: `census:${slug}`,
        unitName,
        county: 'Pinal County',
        title: `${unitName} Governing Board`,
        officeTypeId: 'school-board',
        seats: 3,
      });
    }

    // 2 Pinal Community College districts (1 seat each -> 2 winners seat)
    for (const d of [2, 3] as const) {
      addDistrict({
        slug: `az-pinal-community-college-d${String(d)}`,
        jurKey: 'census:pinal-cc',
        unitName: 'Pinal County Community College District',
        county: 'Pinal County',
        title: `Pinal County Community College District Governing Board, District ${String(d)}`,
        officeTypeId: 'school-board',
        seats: 1,
      });
    }

    // Central Arizona Water Conservation District (1 seat -> 1 winner seats)
    addDistrict({
      slug: 'az-pinal-cap-board',
      jurKey: 'census:pinal-cap',
      unitName: 'Central Arizona Water Conservation District',
      county: 'Pinal County',
      title: 'Central Arizona Water Conservation District Board',
      officeTypeId: 'water-district-board',
      seats: 1,
    });

    // 5 Pinal fire/sanitary districts with verified 5-seat boards (3+2+2+2+3 = 12 winners seat -> 24+2+1+12 = 39)
    for (const [slug, unitName, officeTypeId] of [
      ['az-pinal-avra-valley-fire-board', 'Avra Valley Fire District', 'fire-district-board'],
      ['az-pinal-eloy-fire-board', 'Eloy Fire District', 'fire-district-board'],
      ['az-pinal-golder-ranch-fire-board', 'Golder Ranch Fire District', 'fire-district-board'],
      ['az-pinal-oracle-fire-board', 'Oracle Fire District', 'fire-district-board'],
      [
        'az-pinal-queen-valley-sanitary-board',
        'Queen Valley Sanitary District',
        'sanitary-district-board',
      ],
    ] as const) {
      addDistrict({
        slug,
        jurKey: `census:${slug}`,
        unitName,
        county: 'Pinal County',
        title: `${unitName} Board`,
        officeTypeId,
        seats: 5,
      });
    }

    // 2 Pinal school districts where 4 winners exceed modeled 3-seat board (held by seat-cap guard)
    for (const [slug, unitName] of [
      ['az-pinal-stanfield-esd-board', 'Stanfield Elementary District'],
      ['az-pinal-toltec-esd-board', 'Toltec Elementary District'],
    ] as const) {
      addDistrict({
        slug,
        jurKey: `census:${slug}`,
        unitName,
        county: 'Pinal County',
        title: `${unitName} Governing Board`,
        officeTypeId: 'school-board',
        seats: 3,
      });
    }

    // 3 Pinal placeholder offices (5 names: Queen Valley Fire 2, San Manuel Fire 2, Thunderbird Fire 1 -> refused)
    for (const [slug, unitName] of [
      ['az-pinal-queen-valley-fire-ph', 'Queen Valley Fire District'],
      ['az-pinal-san-manuel-fire-ph', 'San Manuel Fire District'],
      ['az-pinal-thunderbird-fire-ph', 'Thunderbird Fire District'],
    ] as const) {
      addDistrict({
        slug,
        jurKey: `census:${slug}`,
        unitName,
        county: 'Pinal County',
        title: `${unitName} Board`,
        officeTypeId: 'fire-district-board',
        seats: 1,
        placeholder: true,
      });
    }

    // Namesake districts in OTHER Arizona counties (must NEVER receive any Pinal winner!)
    addDistrict({
      slug: 'az-pima-red-rock-esd-board',
      jurKey: 'census:pima-red-rock',
      unitName: 'Red Rock Elementary District',
      county: 'Pima County',
      title: 'Red Rock Elementary District Governing Board',
      officeTypeId: 'school-board',
      seats: 3,
    });
    addDistrict({
      slug: 'az-pima-avra-valley-fire-board',
      jurKey: 'census:pima-avra-valley',
      unitName: 'Avra Valley Fire District',
      county: 'Pima County',
      title: 'Avra Valley Fire District Board',
      officeTypeId: 'fire-district-board',
      seats: 5,
    });
    addDistrict({
      slug: 'az-gila-superior-usd-board',
      jurKey: 'census:gila-superior',
      unitName: 'Superior Unified District',
      county: 'Gila County',
      title: 'Superior Unified District Governing Board',
      officeTypeId: 'school-board',
      seats: 3,
    });
    // Exists ONLY in Maricopa County (not Pinal) — proves cross-county refusal even with no Pinal unit.
    addDistrict({
      slug: 'az-maricopa-antelope-peak-water-board',
      jurKey: 'census:maricopa-antelope',
      unitName: 'Antelope Peak Domestic Water Improvement District',
      county: 'Maricopa County',
      title: 'Antelope Peak Domestic Water Improvement District Board',
      officeTypeId: 'water-district-board',
      seats: 5,
    });

    const evidenceRows = parsed.winners.map((w) => toUnopposedEvidenceRow(w));
    const resolved = resolveUnopposedWinnersToUnifiedInputs({
      state: 'AZ',
      rows: evidenceRows,
      offices,
      jurisdictions,
      rules,
    });

    // Every resolved input has a verified non-null officeSlug in Pinal County (0 in another county!).
    expect(
      resolved.inputs.every(
        (i) => typeof i.officeSlug === 'string' && i.officeSlug.startsWith('az-pinal-'),
      ),
    ).toBe(true);
    expect(resolved.inputs.some((i) => /az-(?:pima|gila|maricopa)-/.test(i.officeSlug ?? ''))).toBe(
      false,
    );

    const jurisdictionCounties = new Map<string, string>();
    const jurisdictionNames = new Map<string, string>();
    for (const [k, v] of jurisdictions) {
      jurisdictionNames.set(k, v.name);
      if (v.county) jurisdictionCounties.set(k, v.county);
    }

    const merged = mergeUnifiedWinnersIntoResults({
      state: 'AZ',
      offices,
      results: [],
      winners: resolved.inputs,
      checkedAt: '2027-01-05T12:00:00.000Z',
      jurisdictionNames,
      jurisdictionCounties,
    });

    const out = deriveHolders({
      today: '2027-01-05',
      state: 'AZ',
      offices,
      termStarts,
      results: merged.results,
      resultsCheckedAt: '2027-01-05T12:00:00.000Z',
      datasetOf: () => 'az-pinal-cancellation',
      holders: [],
      people: new Map(),
    });

    // Exactly 39 of 77 names seat cleanly, 0 in another county, 0 PII!
    expect(out.officeholders).toHaveLength(39);
    expect(out.officeholders.every((h) => h.office_key.startsWith('az-pinal-'))).toBe(true);
    expect(out.officeholders.some((h) => /az-(?:pima|gila|maricopa)-/.test(h.office_key))).toBe(
      false,
    );
    expect(containsPii(JSON.stringify(out))).toBe(false);
  });

  it('holds sole town candidates in Class C states (NC, NY) while allowing NY party committees', async () => {
    const rules = await loadUnopposedRules();
    const ncTownOffice = makeOffice({
      slug: 'nc-bakersville-town-council',
      jurisdiction_key: 'census:nc-bakersville',
      title: 'Bakersville Town Council',
      office_type_id: 'city-council',
      seats: 1,
    });
    const nyTownOffice = makeOffice({
      slug: 'ny-clifton-town-council',
      jurisdiction_key: 'census:ny-clifton',
      title: 'Clifton Town Council',
      office_type_id: 'city-council',
      seats: 1,
    });
    const nyPartyOffice = makeOffice({
      slug: 'ny-monroe-dem-party-committee',
      jurisdiction_key: 'county:36055',
      title: 'Monroe County Democratic Party Committee',
      office_type_id: 'party-committee',
      seats: 1,
    });

    const jurisdictions = new Map<string, JurisdictionMatchInfo>([
      ['census:nc-bakersville', { name: 'Bakersville', county: 'Mitchell County' }],
      ['census:ny-clifton', { name: 'Clifton', county: 'St. Lawrence County' }],
      ['county:36055', { name: 'Monroe County', county: 'Monroe County' }],
    ]);

    const ncResolved = resolveUnopposedWinnersToUnifiedInputs({
      state: 'NC',
      rows: [
        toUnopposedEvidenceRow({
          path: 'set_subtraction',
          state: 'NC',
          county: 'Mitchell County',
          jurisdiction: 'Bakersville',
          officeTitle: 'Town Council',
          seat: null,
          electionDate: '2025-11-04',
          candidateName: 'Morgan Ellis',
          holder: {
            full: 'Morgan Ellis',
            first: 'Morgan',
            middle: null,
            last: 'Ellis',
            suffix: null,
            nickname: null,
          },
          party: null,
          magnitude: 1,
          statusFlag: 'Sole Filer',
          sourceFormat: 'set-subtraction',
          statutoryBasis: null,
          sourceUrl:
            'https://s3.amazonaws.com/dl.ncsbe.gov/Elections/2025/Candidate_Listing_2025.csv',
          quote: 'Bakersville Town Council | Morgan Ellis',
        }),
      ],
      offices: [ncTownOffice],
      jurisdictions,
      rules,
    });
    expect(ncResolved.inputs).toEqual([]);
    expect(ncResolved.heldByRule).toHaveLength(1);
    expect(ncResolved.heldByRule[0]?.ruleClass).toBe('C');

    const nyResolved = resolveUnopposedWinnersToUnifiedInputs({
      state: 'NY',
      rows: [
        toUnopposedEvidenceRow({
          path: 'set_subtraction',
          state: 'NY',
          county: 'St. Lawrence County',
          jurisdiction: 'Clifton',
          officeTitle: 'Town Council',
          seat: null,
          electionDate: '2026-11-03',
          candidateName: 'Avery Quinn',
          holder: {
            full: 'Avery Quinn',
            first: 'Avery',
            middle: null,
            last: 'Quinn',
            suffix: null,
            nickname: null,
          },
          party: null,
          magnitude: 1,
          statusFlag: 'Sole Filer',
          sourceFormat: 'set-subtraction',
          statutoryBasis: null,
          sourceUrl: 'https://elections.ny.gov/2026-local-filings.csv',
          quote: 'Clifton Town Council | Avery Quinn',
        }),
        toUnopposedEvidenceRow({
          path: 'set_subtraction',
          state: 'NY',
          county: 'Monroe County',
          jurisdiction: 'Monroe County',
          officeTitle: 'Democratic Party Committee',
          seat: null,
          electionDate: '2026-06-23',
          candidateName: 'Jordan Rivera',
          holder: {
            full: 'Jordan Rivera',
            first: 'Jordan',
            middle: null,
            last: 'Rivera',
            suffix: null,
            nickname: null,
          },
          party: 'democratic',
          magnitude: 1,
          statusFlag: 'DEEMED_ELECTED_NY_6_160',
          sourceFormat: 'set-subtraction',
          statutoryBasis: 'N.Y. Election Law § 6-160(2)',
          sourceUrl: 'https://www.monroecounty.gov/files/elections/2026-designations.csv',
          quote: 'Monroe County Democratic Party Committee | Jordan Rivera',
        }),
      ],
      offices: [nyTownOffice, nyPartyOffice],
      jurisdictions,
      rules,
    });
    // Town council held by Class C; party committee allowed by Class A with resolved officeSlug!
    expect(nyResolved.heldByRule.map((h) => h.candidateName)).toEqual(['Avery Quinn']);
    expect(nyResolved.inputs).toHaveLength(1);
    expect(nyResolved.inputs[0]?.officeSlug).toBe(nyPartyOffice.slug);
  });

  it('wires Oklahoma sole filers + board-page checks live in loadUncontestedWinnersForState on 2027-01-07', async () => {
    const csvHeader = [
      'filing_county',
      'office_code',
      'filing_date',
      'type_description',
      'office_type',
      'office_description',
      'entity_name',
      'removal_date',
      'removal_reason',
      'first_name',
      'middle_name',
      'last_name',
      'suffix',
    ];
    const line = (cells: readonly string[]) => cells.map((c) => `"${c}"`).join(',');
    const filingsBytes = new TextEncoder().encode(
      [
        line(csvHeader),
        // 1. Two Wilson school districts in Carter vs Okmulgee counties -> county-disambiguated!
        line([
          'Carter',
          '02',
          '12/04/2023',
          'Regular',
          'SBI',
          'Office No. 2',
          'Wilson Public Schools',
          '',
          '',
          'Hannah',
          '',
          'Brooks',
          '',
        ]),
        line([
          'Okmulgee',
          '02',
          '12/04/2023',
          'Regular',
          'SBI',
          'Office No. 2',
          'Wilson Public Schools',
          '',
          '',
          'David',
          '',
          'Gomez',
          '',
        ]),
        // 2. December 7, 2026 filer -> MUST NOT stand as a member on 2027-01-07!
        line([
          'Carter',
          '03',
          '12/07/2026',
          'Regular',
          'SBI',
          'Office No. 3',
          'Wilson Public Schools',
          '',
          '',
          'Future',
          '',
          'December',
          '',
        ]),
        // 3. Replaced school chair (unexpired filing by different person) -> old sole filer HELD!
        line([
          'Grady',
          '04',
          '12/04/2023',
          'Regular',
          'SBI',
          'Office No. 4',
          'Amber-Pocasset Public Schools',
          '',
          '',
          'Jordan',
          '',
          'Hale',
          '',
        ]),
        line([
          'Grady',
          '04',
          '12/07/2026',
          'Regular',
          'SBI',
          'Office No. 4 (Unexpired)',
          'Amber-Pocasset Public Schools',
          '',
          '',
          'Dana',
          '',
          'Mercer',
          '',
        ]),
        // 4. Lone Grove trap: full 5-member board page in s09-local omits old sole filer Arthur Cole -> HELD!
        line([
          'Carter',
          '01',
          '12/02/2024',
          'Regular',
          'SBI',
          'Office No. 1',
          'Lone Grove Public Schools',
          '',
          '',
          'Arthur',
          '',
          'Cole',
          '',
        ]),
        // 5. County officers: Commissioner Dist 1, Assessor, Clerk, Court Clerk, Sheriff seated Jan 4; 2026 Treasurer pending Jul 5!
        line([
          'Grady',
          '01',
          '04/08/2026',
          'Regular',
          'CC',
          'County Commissioner, District 1',
          '',
          '',
          '',
          'Maren',
          '',
          'Sutton',
          '',
        ]),
        line([
          'Grady',
          '01',
          '04/08/2026',
          'Regular',
          'CA',
          'County Assessor',
          '',
          '',
          '',
          'Leo',
          '',
          'Vance',
          '',
        ]),
        line([
          'Grady',
          '01',
          '04/08/2026',
          'Regular',
          'CTREA',
          'County Treasurer',
          '',
          '',
          '',
          'Incoming',
          '',
          'Treasurer',
          '',
        ]),
        line([
          'Grady',
          '01',
          '04/13/2022',
          'Regular',
          'CTREA',
          'County Treasurer',
          '',
          '',
          '',
          'Sitting',
          '',
          'Treasurer',
          '',
        ]),
        line([
          'Grady',
          '01',
          '04/08/2026',
          'Special',
          'CLK',
          'County Clerk (Unexpired)',
          '',
          '',
          '',
          'Nora',
          '',
          'Clerk',
          '',
        ]),
        line([
          'Grady',
          '01',
          '04/08/2026',
          'Special',
          'COURT',
          'Court Clerk (Unexpired)',
          '',
          '',
          '',
          'Owen',
          '',
          'Court',
          '',
        ]),
        line([
          'Grady',
          '01',
          '04/08/2026',
          'Special',
          'SHER',
          'County Sheriff (Unexpired)',
          '',
          '',
          '',
          'Grant',
          '',
          'Sheriff',
          '',
        ]),
        // 6. State Senate District 17 unexpired sole filer -> seated Nov 18, 2026!
        line([
          'STATE',
          '17',
          '04/08/2026',
          'Special',
          'SEN',
          'State Senator, District 17 (Unexpired)',
          '',
          '',
          '',
          'Rachel',
          '',
          'Dawson',
          '',
        ]),
      ].join('\r\n') + '\r\n',
    );

    const bucket = createMemoryBucket();
    await putRawSnapshot(bucket, {
      state: OK_FILINGS_STATE,
      source: OK_FILINGS_SOURCE_ID,
      now: new Date('2027-01-07T12:00:00.000Z'),
      ext: 'csv',
      body: filingsBytes,
      url: OK_FILINGS_EXTRACT_URL,
      status: 200,
    });

    const jurisdictions: readonly BJurisdiction[] = [
      { source_key: 'state:OK', state: 'OK', name: 'Oklahoma', kind: 'state', parent_key: null },
      {
        source_key: 'county:40019',
        state: 'OK',
        name: 'Carter County',
        kind: 'county',
        parent_key: 'state:OK',
      },
      {
        source_key: 'county:40111',
        state: 'OK',
        name: 'Okmulgee County',
        kind: 'county',
        parent_key: 'state:OK',
      },
      {
        source_key: 'county:40051',
        state: 'OK',
        name: 'Grady County',
        kind: 'county',
        parent_key: 'state:OK',
      },
      {
        source_key: 'school:carter-wilson',
        state: 'OK',
        name: 'Wilson Public Schools',
        kind: 'school_district',
        parent_key: 'county:40019',
      },
      {
        source_key: 'school:okmulgee-wilson',
        state: 'OK',
        name: 'Wilson Public Schools',
        kind: 'school_district',
        parent_key: 'county:40111',
      },
      {
        source_key: 'school:grady-amber',
        state: 'OK',
        name: 'Amber-Pocasset Public Schools',
        kind: 'school_district',
        parent_key: 'county:40051',
      },
      {
        source_key: 'school:carter-lone-grove',
        state: 'OK',
        name: 'Lone Grove Public Schools',
        kind: 'school_district',
        parent_key: 'county:40019',
      },
    ] as unknown as BJurisdiction[];

    const offices: readonly BOffice[] = [
      makeOffice({
        slug: 'ok-wilson-carter-board-of-education',
        jurisdiction_key: 'school:carter-wilson',
        title: 'Wilson Public Schools Board of Education',
        office_type_id: 'school-board',
        seats: 5,
      }),
      makeOffice({
        slug: 'ok-wilson-okmulgee-board-of-education',
        jurisdiction_key: 'school:okmulgee-wilson',
        title: 'Wilson Public Schools Board of Education',
        office_type_id: 'school-board',
        seats: 5,
      }),
      makeOffice({
        slug: 'ok-amber-pocasset-board-of-education',
        jurisdiction_key: 'school:grady-amber',
        title: 'Amber-Pocasset Public Schools Board of Education',
        office_type_id: 'school-board',
        seats: 5,
      }),
      makeOffice({
        slug: 'ok-lone-grove-board-of-education',
        jurisdiction_key: 'school:carter-lone-grove',
        title: 'Lone Grove Public Schools Board of Education',
        office_type_id: 'school-board',
        seats: 5,
      }),
      makeOffice({
        slug: 'ok-grady-county-commissioner-district-1',
        jurisdiction_key: 'county:40051',
        title: 'Grady County Commissioner, District 1',
        office_type_id: 'county-commission',
      }),
      makeOffice({
        slug: 'ok-grady-county-assessor',
        jurisdiction_key: 'county:40051',
        title: 'Grady County Assessor',
        office_type_id: 'county-assessor',
      }),
      makeOffice({
        slug: 'ok-grady-county-treasurer',
        jurisdiction_key: 'county:40051',
        title: 'Grady County Treasurer',
        office_type_id: 'county-treasurer',
      }),
      makeOffice({
        slug: 'ok-grady-county-clerk',
        jurisdiction_key: 'county:40051',
        title: 'Grady County Clerk',
        office_type_id: 'county-clerk',
      }),
      makeOffice({
        slug: 'ok-grady-county-court-clerk',
        jurisdiction_key: 'county:40051',
        title: 'Grady County Court Clerk',
        office_type_id: 'county-row-other',
      }),
      makeOffice({
        slug: 'ok-grady-county-sheriff',
        jurisdiction_key: 'county:40051',
        title: 'Grady County Sheriff',
        office_type_id: 'sheriff',
      }),
      makeOffice({
        slug: 'ok-state-senate-district-17',
        jurisdiction_key: 'state:OK',
        title: 'Oklahoma State Senate District 17',
        office_type_id: 'state-senate',
      }),
    ];

    // Full 5-member board pages sourced for Carter Wilson (confirming Hannah Brooks), Okmulgee
    // Wilson (confirming David Gomez), and Lone Grove (omitting old sole filer Arthur Cole).
    // Any school district lacking a full board roster fails closed!
    const sourcedBoards: readonly (readonly [string, string, readonly string[]])[] = [
      [
        'ok-wilson-carter-board-of-education',
        'wc',
        ['Hannah Brooks', 'Robin Park', 'Dana Lin', 'Pat Cole', 'Sam Ortiz'],
      ],
      [
        'ok-wilson-okmulgee-board-of-education',
        'wo',
        ['David Gomez', 'Alex Grant', 'Jamie Reed', 'Quinn Shaw', 'Avery Lane'],
      ],
      [
        'ok-lone-grove-board-of-education',
        'lg',
        ['Bill Brooks', 'Elena Vargas', 'Marcus Patel', 'Clara Foster', 'Owen Dawson'],
      ],
    ];
    const people = new Map<string, BPerson>();
    const sourced: BOfficeholder[] = [];
    for (const [officeKey, prefix, names] of sourcedBoards) {
      for (let i = 0; i < names.length; i += 1) {
        const name = names[i];
        if (name === undefined) continue;
        const pKey = `local:ok:${prefix}-${String(i)}`;
        people.set(
          pKey,
          BPersonSchema.parse(
            basePerson(pKey, {
              slug: `${prefix}-${String(i)}`,
              name,
              first_name: name.split(' ')[0] ?? null,
              last_name: name.split(' ')[1] ?? null,
              origin: { created_by: 'bundle', key: pKey, datasets: ['ok-school-boards'] },
            }),
          ),
        );
        sourced.push(
          BOfficeholderSchema.parse(
            baseHolder(officeKey, pKey, {
              source_key: `h:${prefix}:${String(i)}`,
            }),
          ),
        );
      }
    }

    const fakeCtx = {
      today: '2027-01-07',
      now: new Date('2027-01-07T12:00:00.000Z'),
      bucket,
    } as unknown as RunContext;

    const rules = await loadUnopposedRules();
    const receipts: UnopposedRoutingReceipt[] = [];
    const inputs = await loadUncontestedWinnersForState(fakeCtx, 'OK', {
      offices,
      jurisdictions,
      rules,
      sourced,
      people,
      onReceipt: (receipt) => {
        receipts.push(receipt);
      },
    });

    const bySlug = new Map(inputs.map((item) => [item.officeSlug, item]));
    // Two Wilson districts disambiguated cleanly by county, preserving seat & contest width=1
    // and never fabricating an electionDate from expectedSeatingDate or auto-certifying!
    const carterWilson = bySlug.get('ok-wilson-carter-board-of-education');
    expect(carterWilson?.winner).toMatchObject({
      candidateName: 'Hannah Brooks',
      seat: 'Office No. 2',
      magnitude: 1,
      electionDate: null,
    });
    expect(carterWilson?.certified).toBe(false);
    expect(carterWilson?.noVote?.seats).toBe(1);

    const okmulgeeWilson = bySlug.get('ok-wilson-okmulgee-board-of-education');
    expect(okmulgeeWilson?.winner).toMatchObject({
      candidateName: 'David Gomez',
      seat: 'Office No. 2',
      magnitude: 1,
      electionDate: null,
    });
    expect(okmulgeeWilson?.certified).toBe(false);
    // Zero December 2026 filers, zero replaced old filers (Hale), zero Lone Grove old filer (Cole)!
    expect(inputs.some((i) => i.winner.candidateName.includes('December'))).toBe(false);
    expect(inputs.some((i) => i.winner.candidateName.includes('Hale'))).toBe(false);
    expect(inputs.some((i) => i.winner.candidateName.includes('Mercer'))).toBe(false);
    expect(inputs.some((i) => i.winner.candidateName.includes('Cole'))).toBe(false);
    // All six county office types matched cleanly (including County Clerk vs Court Clerk)!
    expect(bySlug.get('ok-grady-county-commissioner-district-1')?.winner.candidateName).toBe(
      'Maren Sutton',
    );
    expect(bySlug.get('ok-grady-county-assessor')?.winner.candidateName).toBe('Leo Vance');
    expect(bySlug.get('ok-grady-county-treasurer')?.winner.candidateName).toBe('Sitting Treasurer');
    expect(bySlug.get('ok-grady-county-clerk')?.winner.candidateName).toBe('Nora Clerk');
    expect(bySlug.get('ok-grady-county-court-clerk')?.winner.candidateName).toBe('Owen Court');
    expect(bySlug.get('ok-grady-county-sheriff')?.winner.candidateName).toBe('Grant Sheriff');
    // State Senate District 17 unexpired sole filer matched!
    expect(bySlug.get('ok-state-senate-district-17')?.winner.candidateName).toBe('Rachel Dawson');
    expect(receipts).toHaveLength(1);
    expect(receipts[0]?.acceptedCount).toBe(inputs.length);

    // Without board rosters, buildOkUnopposedEvidenceRows fails closed on school sole filers!
    const direct = buildOkUnopposedEvidenceRows(filingsBytes, { asOf: '2027-01-07' });
    expect(direct.heldSoleFilers.some((h) => h.candidateName === 'Hale, Jordan')).toBe(true);
    expect(
      direct.heldSoleFilers.some(
        (h) => h.candidateName === 'Brooks, Hannah' && h.reason === 'missing_board_roster',
      ),
    ).toBe(true);
    expect(direct.rows.some((r) => r.candidateName === 'Hannah Brooks')).toBe(false);
  });

  it('guards direct officeSlug matches when county is missing on either side and exposes structured routing receipts (CR-84)', async () => {
    const rules = await loadUnopposedRules();
    const flCityOffice = makeOffice({
      slug: 'fl-oakwood-city-council',
      jurisdiction_key: 'census:fl-oakwood',
      title: 'Oakwood City Council',
      office_type_id: 'city-council',
      seats: 1,
    });
    const mnTownshipOffice = makeOffice({
      slug: 'mn-benton-sauk-rapids-supervisor',
      jurisdiction_key: 'census:mn-sauk-rapids',
      title: 'Sauk Rapids Township Supervisor',
      office_type_id: 'township-trustee',
      seats: 1,
    });

    // Office missing county in jurisdiction map: mismatched unit/authority MUST be rejected even
    // when officeSlug is pre-supplied, while matching unit+authority passes!
    const flJurisdictions = new Map<string, JurisdictionMatchInfo>([
      ['census:fl-oakwood', { name: 'Oakwood', county: null }],
    ]);
    const flResolved = resolveUnopposedWinnersToUnifiedInputs({
      state: 'FL',
      offices: [flCityOffice],
      jurisdictions: flJurisdictions,
      rules,
      rows: [
        // Wrong unit name with missing county -> refused!
        toUnopposedEvidenceRow(
          {
            path: 'explicit_status_flag',
            state: 'FL',
            county: null,
            jurisdiction: 'Pinecrest',
            officeTitle: 'City Council',
            seat: null,
            electionDate: '2026-11-03',
            candidateName: 'Wrong Unit',
            holder: {
              full: 'Wrong Unit',
              first: 'Wrong',
              middle: null,
              last: 'Unit',
              suffix: null,
              nickname: null,
            },
            party: null,
            magnitude: 1,
            statusFlag: 'Unopposed',
            sourceFormat: 'fl-unopposed',
            statutoryBasis: 'F.S. 101.151(7)',
            sourceUrl: 'https://dos.elections.myflorida.com/candidates.csv',
            quote: 'Pinecrest City Council | Wrong Unit',
          },
          { officeSlug: flCityOffice.slug },
        ),
        // Matching unit + authority with missing county -> accepted!
        toUnopposedEvidenceRow(
          {
            path: 'explicit_status_flag',
            state: 'FL',
            county: null,
            jurisdiction: 'Oakwood',
            officeTitle: 'City Council',
            seat: null,
            electionDate: '2026-11-03',
            candidateName: 'Avery Morgan',
            holder: {
              full: 'Avery Morgan',
              first: 'Avery',
              middle: null,
              last: 'Morgan',
              suffix: null,
              nickname: null,
            },
            party: null,
            magnitude: 1,
            statusFlag: 'Unopposed',
            sourceFormat: 'fl-unopposed',
            statutoryBasis: 'F.S. 101.151(7)',
            sourceUrl: 'https://dos.elections.myflorida.com/candidates.csv',
            quote: 'Oakwood City Council | Avery Morgan',
          },
          { officeSlug: flCityOffice.slug },
        ),
      ],
    });
    expect(flResolved.inputs.map((i) => i.winner.candidateName)).toEqual(['Avery Morgan']);
    expect(flResolved.unmatched.map((u) => u.winner.candidateName)).toEqual(['Wrong Unit']);
    expect(flResolved.receipt).toMatchObject({
      state: 'FL',
      totalRows: 2,
      acceptedCount: 1,
      heldByRuleCount: 0,
      unmatchedCount: 1,
    });
    expect(flResolved.receipt.unmatchedKeys).toEqual([
      'fl-oakwood-city-council|City Council|Wrong Unit',
    ]);

    // MN township supervisor routes to Class C canvass hold and appears in receipt.heldKeys!
    const mnResolved = resolveUnopposedWinnersToUnifiedInputs({
      state: 'MN',
      offices: [mnTownshipOffice],
      jurisdictions: new Map<string, JurisdictionMatchInfo>([
        ['census:mn-sauk-rapids', { name: 'Sauk Rapids Township', county: 'Benton County' }],
      ]),
      rules,
      rows: [
        toUnopposedEvidenceRow(
          {
            path: 'set_subtraction',
            state: 'MN',
            county: 'Benton County',
            jurisdiction: 'Sauk Rapids Township',
            officeTitle: 'Township Supervisor',
            seat: null,
            electionDate: '2026-11-03',
            candidateName: 'Riley Park',
            holder: {
              full: 'Riley Park',
              first: 'Riley',
              middle: null,
              last: 'Park',
              suffix: null,
              nickname: null,
            },
            party: null,
            magnitude: 1,
            statusFlag: 'Sole Filer',
            sourceFormat: 'set-subtraction',
            statutoryBasis: null,
            sourceUrl: 'https://candidates.sos.mn.gov/filings.csv',
            quote: 'Sauk Rapids Township Supervisor | Riley Park',
          },
          { officeSlug: mnTownshipOffice.slug },
        ),
      ],
    });
    expect(mnResolved.inputs).toEqual([]);
    expect(mnResolved.receipt).toMatchObject({
      state: 'MN',
      acceptedCount: 0,
      heldByRuleCount: 1,
      heldKeys: ['mn-benton-sauk-rapids-supervisor|Riley Park'],
    });
    expect(mnResolved.heldByRule[0]).toMatchObject({
      ruleClass: 'C',
      policy: 'writein_can_beat',
    });

    // loadUncontestedWinnersWithReceipt returns empty structured receipt when no stored rows exist.
    const emptyCtx = {
      today: '2027-01-07',
      now: new Date('2027-01-07T12:00:00.000Z'),
      bucket: createMemoryBucket(),
    } as unknown as RunContext;
    const emptyRes = await loadUncontestedWinnersWithReceipt(emptyCtx, 'MN', {
      offices: [mnTownshipOffice],
      jurisdictions: [],
      rules,
    });
    expect(emptyRes.receipt).toMatchObject({
      state: 'MN',
      totalRows: 0,
      acceptedCount: 0,
      heldByRuleCount: 0,
      unmatchedCount: 0,
    });
  });

  it('matches Oklahoma ward/seat council filers to whole-council offices, City Council Member to City Council, and Leflore to Le Flore without cross-ward or cross-county leaks', () => {
    const offices: BOffice[] = [
      baseOffice('ok-poteau-city-council', {
        jurisdiction_key: 'census:173476',
        district_key: 'tiger:place:4060350',
        office_type_id: 'city-council',
        title: 'Poteau city City Council',
        seats: 8,
        body_size: 8,
        term_years: 4,
        partisan: false,
        placeholder: false,
      }),
      baseOffice('ok-okc-council-ward-1', {
        jurisdiction_key: 'census:200001',
        district_key: 'parent_fallback:census:200001:ward-1',
        office_type_id: 'city-council',
        title: 'Oklahoma City city Council, Ward 1',
        seats: 1,
        body_size: 9,
        term_years: 4,
        partisan: false,
        placeholder: false,
      }),
      baseOffice('ok-okc-council-ward-2', {
        jurisdiction_key: 'census:200001',
        district_key: 'parent_fallback:census:200001:ward-2',
        office_type_id: 'city-council',
        title: 'Oklahoma City city Council, Ward 2',
        seats: 1,
        body_size: 9,
        term_years: 4,
        partisan: false,
        placeholder: false,
      }),
    ];

    const jurisdictions = new Map([
      ['census:173476', { name: 'Poteau city', county: 'Le Flore County', kind: 'city' }],
      ['census:200001', { name: 'Oklahoma City city', county: 'Oklahoma County', kind: 'city' }],
    ]);

    const makeWinner = (overrides: Partial<UnopposedWinnerRecord>): UnopposedWinnerRecord => ({
      path: 'set_subtraction',
      state: 'OK',
      county: 'Leflore County',
      jurisdiction: 'CITY OF POTEAU',
      officeTitle: 'City Council Member',
      seat: 'WARD 3',
      electionDate: '2025-04-01',
      candidateName: 'Avery Mercer',
      holder: {
        full: 'Avery Mercer',
        first: 'Avery',
        middle: null,
        last: 'Mercer',
        suffix: null,
        nickname: null,
      },
      party: null,
      magnitude: 1,
      statusFlag: 'unopposed_sole_filer',
      sourceFormat: 'set-subtraction',
      statutoryBasis: '26 O.S. § 6-102',
      sourceUrl: OK_FILINGS_EXTRACT_URL,
      quote: 'CITY OF POTEAU | City Council Member (WARD 3) | Avery Mercer',
      ...overrides,
    });

    const result = matchUnopposedWinnersToOffices({
      offices,
      jurisdictions,
      winners: [
        // Whole-council office accepts ward-specific filing + City Council Member + Leflore -> Le Flore.
        { winner: makeWinner({}), dataset: 'ok-filings-unopposed' },
        // Modeled ward-specific city (OKC) matches exact Ward 2 and NEVER cross-matches Ward 5.
        {
          winner: makeWinner({
            county: 'Oklahoma County',
            jurisdiction: 'CITY OF OKLAHOMA CITY',
            seat: 'Ward 2',
            candidateName: 'Quinn Halstead',
          }),
          dataset: 'ok-filings-unopposed',
        },
        {
          winner: makeWinner({
            county: 'Oklahoma County',
            jurisdiction: 'CITY OF OKLAHOMA CITY',
            seat: 'Ward 5',
            candidateName: 'Rowan Vance',
          }),
          dataset: 'ok-filings-unopposed',
        },
        // Wrong county must still be hard-rejected.
        {
          winner: makeWinner({
            county: 'Tulsa County',
            candidateName: 'Sloane Calder',
          }),
          dataset: 'ok-filings-unopposed',
        },
      ],
    });

    expect(result.matched.map((m) => [m.officeSlug, m.winner.candidateName])).toEqual([
      ['ok-poteau-city-council', 'Avery Mercer'],
      ['ok-okc-council-ward-2', 'Quinn Halstead'],
    ]);
    expect(result.unmatched.map((u) => u.winner.candidateName)).toEqual([
      'Rowan Vance',
      'Sloane Calder',
    ]);
  });
});
