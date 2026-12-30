import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { looksPersonal } from './personal-data.ts';
import { RETENTION_RESULT_FIXTURE, ROW_FIXTURES } from './rows.fixtures.ts';
import {
  BDistrictFallbackSchema,
  BDistrictRegistrationSchema,
  BDistrictSchema,
  BElectionSchema,
  BElectorContestSchema,
  BFieldReportResolutionSchema,
  BFilingTrackSchema,
  BGeometrySchema,
  BGivenNameAliasSchema,
  BJurisdictionSchema,
  BOfficePayYearSchema,
  BOfficePowerSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPartySchema,
  BPersonAliasSchema,
  BPersonSchema,
  BPowerPhrasesSchema,
  BResultSchema,
  BSearchSynonymSchema,
  BZipCentroidSchema,
  BUDGET_BASES,
} from './schemas.ts';
import {
  BUNDLE_SCHEMA_REVISION,
  DONOR_CATEGORIES_REVISION,
  FieldMetaRowSchema,
  LOADER_SCHEMA_REVISION,
} from './common.ts';
import { categoryBreakdownKey } from './category-key.ts';
import {
  BDonorCategorySchema,
  BMoneyCategoryBreakdownSchema,
  BMoneyScopeSchema,
  MONEY_FILE_FIRST_REVISION,
  MONEY_KIND_FILES,
  MONEY_KIND_ROW_SCHEMAS,
} from './money-schemas.ts';
import { FILE_FIRST_REVISION, filesOfRevision } from './manifest.ts';

type FileKind = keyof typeof ROW_FIXTURES;

const SCHEMAS: Record<FileKind, z.ZodType> = {
  jurisdictions: BJurisdictionSchema,
  districts: BDistrictSchema,
  district_fallbacks: BDistrictFallbackSchema,
  geometry: BGeometrySchema,
  zip_centroids: BZipCentroidSchema,
  offices: BOfficeSchema,
  office_powers: BOfficePowerSchema,
  elections: BElectionSchema,
  filing_tracks: BFilingTrackSchema,
  people: BPersonSchema,
  person_aliases: BPersonAliasSchema,
  officeholders: BOfficeholderSchema,
  given_name_aliases: BGivenNameAliasSchema,
  results: BResultSchema,
  power_phrases: BPowerPhrasesSchema,
  search_synonyms: BSearchSynonymSchema,
  field_report_resolutions: BFieldReportResolutionSchema,
  parties: BPartySchema,
  elector_contests: BElectorContestSchema,
  district_registrations: BDistrictRegistrationSchema,
};

const KINDS = Object.keys(SCHEMAS) as FileKind[]; // Object.keys widens to string[]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** A deep copy of the fixture row of `kind` with `value` written at `path` (array indexes as numbers). */
function rowWith(kind: FileKind, path: readonly (string | number)[], value: unknown): unknown {
  const row: unknown = structuredClone(ROW_FIXTURES[kind]);
  let target: unknown = row;
  for (const step of path.slice(0, -1)) {
    if (!isRecord(target)) {
      throw new Error(`no object at ${path.join('.')}`);
    }
    target = target[String(step)];
  }
  const last = path[path.length - 1];
  if (!isRecord(target) || last === undefined || !(String(last) in target)) {
    throw new Error(`no field at ${path.join('.')}`);
  }
  target[String(last)] = value;
  return row;
}

function passes(kind: FileKind, row: unknown): boolean {
  return SCHEMAS[kind].safeParse(row).success;
}

function stringsOf(value: unknown, key: string, out: { key: string; value: string }[]): void {
  if (typeof value === 'string') {
    out.push({ key, value });
  } else if (Array.isArray(value)) {
    for (const item of value) stringsOf(item, key, out);
  } else if (isRecord(value)) {
    for (const [k, v] of Object.entries(value)) stringsOf(v, k, out);
  }
}

const URL_FIELDS: readonly [FileKind, readonly (string | number)[]][] = [
  ['jurisdictions', ['website']],
  ['jurisdictions', ['field_meta', 'population', 'source_url']],
  ['districts', ['field_meta', 'population', 'source_url']],
  ['offices', ['field_meta', 'pay_annual_cents', 'source_url']],
  ['offices', ['eligibility', 0, 'source_url']],
  ['office_powers', ['source_url']],
  ['elections', ['field_meta', 'election_date', 'source_url']],
  ['elections', ['deadline_conflict', 0, 'scraped', 'source_url']],
  ['filing_tracks', ['source_url']],
  ['people', ['website']],
  ['people', ['photo', 'source_url']],
  ['people', ['photo', 'license_url']],
  ['officeholders', ['cash_source_url']],
  ['officeholders', ['field_meta', 'since', 'second_source_url']],
  ['officeholders', ['field_meta', 'term_end', 'conflict', 0, 'source_url']],
  ['results', ['source_url']],
  ['elector_contests', ['source_url']],
  ['elector_contests', ['field_meta', 'electoral_votes', 'source_url']],
  ['elector_contests', ['ballot_tracks', 0, 'source_url']],
  ['district_registrations', ['source_url']],
];

describe('bundle row schemas', () => {
  it('accepts a valid row of every file kind', () => {
    expect(KINDS).toHaveLength(20);
    for (const kind of KINDS) {
      const result = SCHEMAS[kind].safeParse(ROW_FIXTURES[kind]);
      expect(result.success, kind).toBe(true);
    }
    // A resolution names the corrected field, or none.
    expect(
      passes('field_report_resolutions', rowWith('field_report_resolutions', ['field'], null)),
    ).toBe(true);
  });

  it('a resolution names a report by uuid and a field in snake case', () => {
    expect(
      passes(
        'field_report_resolutions',
        rowWith('field_report_resolutions', ['report_id'], 'report-1'),
      ),
    ).toBe(false);
    expect(
      passes(
        'field_report_resolutions',
        rowWith('field_report_resolutions', ['source_key'], 'report-1'),
      ),
    ).toBe(false);
    expect(
      passes(
        'field_report_resolutions',
        rowWith('field_report_resolutions', ['field'], 'Filing Fee'),
      ),
    ).toBe(false);
    expect(
      passes(
        'field_report_resolutions',
        rowWith('field_report_resolutions', ['office_key'], 'Not A Slug'),
      ),
    ).toBe(false);
  });

  it('the resolutions file first appears in revision 5', () => {
    expect(FILE_FIRST_REVISION.field_report_resolutions).toBe(5);
    expect(filesOfRevision(5)).toContain('field_report_resolutions');
    expect(filesOfRevision(4)).not.toContain('field_report_resolutions');
  });

  it('a nation jurisdiction parses', () => {
    const nation = {
      ...ROW_FIXTURES.jurisdictions,
      source_key: 'nation:US',
      kind: 'nation',
      name: 'United States',
      state: 'US',
      census_id: null,
      parent_key: null,
      timezone: null,
    };
    expect(passes('jurisdictions', nation)).toBe(true);
    expect(passes('jurisdictions', { ...nation, kind: 'federal' })).toBe(false);
  });

  it('an elector contest is a state or a congressional district unit', () => {
    const district = {
      ...ROW_FIXTURES.elector_contests,
      source_key: 'zz-fixture-chief-executive|2028-11-07|ZZ-cd2',
      unit: 'cd:2',
      allocation: 'district',
      electoral_votes: 1,
      total_votes: null,
      winner_votes: null,
      margin_votes: null,
    };
    expect(passes('elector_contests', district)).toBe(true);
    expect(passes('elector_contests', { ...district, unit: 'district 2' })).toBe(false);
    expect(passes('elector_contests', { ...district, unit: 'cd:' })).toBe(false);
    expect(passes('elector_contests', { ...district, unit: 'cd:100' })).toBe(false);
    // A district unit exists only where the state allocates by district.
    expect(passes('elector_contests', { ...district, allocation: 'statewide' })).toBe(false);
    expect(passes('elector_contests', { ...district, allocation: 'proportional' })).toBe(false);
  });

  it('an elector contest has between 1 and 60 electoral votes', () => {
    expect(passes('elector_contests', rowWith('elector_contests', ['electoral_votes'], 0))).toBe(
      false,
    );
    expect(passes('elector_contests', rowWith('elector_contests', ['electoral_votes'], 61))).toBe(
      false,
    );
    expect(passes('elector_contests', rowWith('elector_contests', ['electoral_votes'], 3))).toBe(
      true,
    );
    expect(passes('elector_contests', rowWith('elector_contests', ['electoral_votes'], 3.5))).toBe(
      false,
    );
  });

  it("a Vice President's contest carries electoral votes and no popular figures", () => {
    const vice = {
      ...ROW_FIXTURES.elector_contests,
      total_votes: null,
      winner_votes: null,
      margin_votes: null,
      candidates: [
        {
          name: 'Fixture Running Mate',
          party: null,
          votes: null,
          electoral_votes: 5,
          winner: true,
        },
      ],
      ballot_tracks: null,
      field_meta: {},
    };
    expect(passes('elector_contests', vice)).toBe(true);
    expect(passes('elector_contests', { ...vice, candidates: null })).toBe(true);
    expect(passes('elector_contests', { ...vice, total_votes: -1 })).toBe(false);
    const [first] = vice.candidates;
    expect(passes('elector_contests', { ...vice, candidates: [{ ...first, extra: 1 }] })).toBe(
      false,
    );
  });

  it('an elector contest records proof of its electoral votes, allocation and candidates only', () => {
    const proof = ROW_FIXTURES.elector_contests.field_meta.electoral_votes;
    expect(
      passes(
        'elector_contests',
        rowWith('elector_contests', ['field_meta'], { candidates: proof }),
      ),
    ).toBe(true);
    expect(
      passes(
        'elector_contests',
        rowWith('elector_contests', ['field_meta'], { total_votes: proof }),
      ),
    ).toBe(false);
  });

  it('a ballot track holding a value names its source', () => {
    expect(
      passes(
        'elector_contests',
        rowWith('elector_contests', ['ballot_tracks', 0, 'source_url'], null),
      ),
    ).toBe(false);
    expect(
      passes(
        'elector_contests',
        rowWith('elector_contests', ['ballot_tracks', 0, 'track'], 'petition'),
      ),
    ).toBe(false);
  });

  it('the elector contests file first appears in revision 9', () => {
    expect(FILE_FIRST_REVISION.elector_contests).toBe(9);
    expect(filesOfRevision(9)).toContain('elector_contests');
    expect(filesOfRevision(8)).not.toContain('elector_contests');
  });

  it('links are https only', () => {
    for (const [kind, path] of URL_FIELDS) {
      expect(
        passes(kind, rowWith(kind, path, 'https://example.test/fixture-ok')),
        path.join('.'),
      ).toBe(true);
      for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'http://example.test/x']) {
        expect(passes(kind, rowWith(kind, path, bad)), `${kind} ${path.join('.')} ${bad}`).toBe(
          false,
        );
      }
    }
  });

  it('outlines are path data', () => {
    const outline = ['outline_svg'];
    expect(passes('geometry', rowWith('geometry', outline, '<script>alert(1)</script>'))).toBe(
      false,
    );
    expect(passes('geometry', rowWith('geometry', outline, 'M0 0Q5 5 10 10Z'))).toBe(false);
    const longest = `M0 0${'L1 1'.repeat(4999)}`;
    expect(longest).toHaveLength(20_000);
    expect(passes('geometry', rowWith('geometry', outline, longest))).toBe(true);
    expect(passes('geometry', rowWith('geometry', outline, `${longest}Z`))).toBe(false);
    expect(passes('geometry', rowWith('geometry', outline, 'M0 0L10 0L10 10Z'))).toBe(true);
  });

  it('strict rows', () => {
    for (const kind of KINDS) {
      const row = { ...ROW_FIXTURES[kind], unknown_key: 'x' };
      expect(passes(kind, row), kind).toBe(false);
    }
    // A resolution never carries the reporter.
    const resolution = {
      ...ROW_FIXTURES.field_report_resolutions,
      user_id: '01890000-0000-7000-8000-000000000002',
    };
    expect(passes('field_report_resolutions', resolution)).toBe(false);
  });

  it('an office holds up to 1,000 seats and a body of up to 1,000', () => {
    // A court of 510 judges elected countywide is one office (08 B-offices).
    const office = ROW_FIXTURES.offices;
    const full = { seats: 1000, body_size: 1000, seats_up_next: 1000, vacant_seats_up_next: 1000 };
    expect(passes('offices', { ...office, ...full })).toBe(true);
    expect(passes('offices', { ...office, ...full, seats: 1001 })).toBe(false);
    expect(passes('offices', { ...office, ...full, body_size: 1001 })).toBe(false);
    expect(passes('offices', { ...office, seats: 510, body_size: 510 })).toBe(true);
    expect(passes('offices', { ...office, seats: 0 })).toBe(false);
    expect(passes('offices', { ...office, body_size: 0 })).toBe(false);
    const open = { ...office, body_size: null, vacant_seats_up_next: 0 };
    expect(passes('offices', { ...open, seats_up_next: 1000 })).toBe(true);
    expect(passes('offices', { ...open, seats_up_next: 1001 })).toBe(false);
  });

  it('refinements hold', () => {
    const office = ROW_FIXTURES.offices;
    expect(
      passes('offices', { ...office, seats_up_next: 4, body_size: 3, vacant_seats_up_next: 0 }),
    ).toBe(false);
    expect(passes('offices', { ...office, seats_up_next: 2, vacant_seats_up_next: 3 })).toBe(false);
    expect(
      passes('offices', {
        ...office,
        office_type_id: 'county-commission',
        party_selection: 'caucus',
      }),
    ).toBe(false);
    expect(
      passes('offices', {
        ...office,
        office_type_id: 'party-committee',
        party_selection: 'caucus',
      }),
    ).toBe(true);
    const placeholder = {
      ...office,
      placeholder: true,
      filing_fee_cents: null,
      signatures_required: null,
      where_to_file: null,
    };
    expect(passes('offices', { ...placeholder, pay_annual_cents: null })).toBe(true);
    expect(passes('offices', { ...placeholder, pay_annual_cents: 100 })).toBe(false);

    expect(passes('office_powers', { ...ROW_FIXTURES.office_powers, quote: null })).toBe(false);
    expect(
      passes('office_powers', {
        ...ROW_FIXTURES.office_powers,
        confidence: 'low',
        quote: null,
        source_url: null,
      }),
    ).toBe(true);

    const track = ROW_FIXTURES.filing_tracks;
    expect(passes('filing_tracks', { ...track, closes_on: null, closes_time: '12:00' })).toBe(
      false,
    );
    expect(passes('filing_tracks', { ...track, closes_time: '12:00' })).toBe(true);
    expect(passes('filing_tracks', { ...track, opens_on: '2027-08-07' })).toBe(false);
    const lowEmpty = {
      ...track,
      confidence: 'low',
      opens_on: null,
      closes_on: null,
      where_to_file: null,
      source_url: null,
      quote: null,
    };
    expect(passes('filing_tracks', lowEmpty)).toBe(true);
    expect(passes('filing_tracks', { ...lowEmpty, closes_on: '2027-08-06' })).toBe(false);
    expect(passes('filing_tracks', { ...lowEmpty, fee_cents: 0 })).toBe(false);
    expect(passes('filing_tracks', { ...lowEmpty, where_to_file: 'Fixture office' })).toBe(false);
    expect(
      passes('filing_tracks', {
        ...lowEmpty,
        closes_on: '2027-08-06',
        source_url: 'https://example.test/x',
      }),
    ).toBe(true);
    expect(passes('filing_tracks', { ...track, confidence: 'medium', quote: null })).toBe(false);

    expect(passes('elections', { ...ROW_FIXTURES.elections, deadline_conflict: [] })).toBe(false);
    expect(passes('elections', { ...ROW_FIXTURES.elections, deadline_conflict: null })).toBe(true);
  });

  it('power phrases hold 20 to 40 phrases', () => {
    const phrases = (n: number) =>
      Array.from({ length: n }, (_, i) => `fixture phrase number ${String(i + 1)}`);
    expect(passes('power_phrases', rowWith('power_phrases', ['phrases'], phrases(19)))).toBe(false);
    expect(passes('power_phrases', rowWith('power_phrases', ['phrases'], phrases(20)))).toBe(true);
    expect(passes('power_phrases', rowWith('power_phrases', ['phrases'], phrases(40)))).toBe(true);
    expect(passes('power_phrases', rowWith('power_phrases', ['phrases'], phrases(41)))).toBe(false);
  });

  it('a synonym term must be lower-case', () => {
    expect(passes('search_synonyms', rowWith('search_synonyms', ['term'], 'Light'))).toBe(false);
    expect(passes('search_synonyms', rowWith('search_synonyms', ['term'], 'light'))).toBe(true);
    expect(
      passes('search_synonyms', rowWith('search_synonyms', ['expands_to'], ['Power bill'])),
    ).toBe(false);
  });

  it('a result lists at most 200 candidates', () => {
    const candidate = { name: 'Fixture Candidate', party: null, votes: 1, winner: false };
    const many = (n: number) => Array.from({ length: n }, () => ({ ...candidate }));
    expect(passes('results', rowWith('results', ['candidates'], many(200)))).toBe(true);
    expect(passes('results', rowWith('results', ['candidates'], many(201)))).toBe(false);
    expect(passes('results', rowWith('results', ['candidates'], null))).toBe(true);
  });

  it('an officeholder carries its term end with the proof of since and term_end', () => {
    const holder = BOfficeholderSchema.parse(ROW_FIXTURES.officeholders);
    expect(holder.term_end).toBe('2027-12-06');
    expect(holder.field_meta.term_end?.conflict).toHaveLength(1);
    expect(holder.field_meta.since?.second_source_url).toBe(
      'https://example.test/fixture-constitution',
    );
    expect(passes('officeholders', rowWith('officeholders', ['term_end'], null))).toBe(true);
    expect(passes('officeholders', rowWith('officeholders', ['term_end'], '6 Dec 2027'))).toBe(
      false,
    );
  });

  it('an officeholder field_meta with person parses and one with party is refused', () => {
    const person = {
      source_url: 'https://webapi.legistar.com/v1/fixtureville/Bodies/1/OfficeRecords',
      quote: 'Fixture Member 1, Councilmember, 2024-01-02 to 2027-12-31',
      confidence: 'high',
      checked_at: '2026-11-16T03:00:00.000Z',
      second_source_url: 'https://www.wikidata.org/wiki/Q1',
    };
    const withPerson = { ...ROW_FIXTURES.officeholders.field_meta, person };
    expect(passes('officeholders', rowWith('officeholders', ['field_meta'], withPerson))).toBe(
      true,
    );
    const parsed = BOfficeholderSchema.parse(rowWith('officeholders', ['field_meta'], withPerson));
    expect(parsed.field_meta.person?.second_source_url).toBe('https://www.wikidata.org/wiki/Q1');
    const party = { ...person, confidence: 'medium', quote: 'Fixture party' };
    expect(
      passes('officeholders', rowWith('officeholders', ['field_meta'], { ...withPerson, party })),
    ).toBe(false);
  });

  it('an officeholder field_meta with not_running and term_limited parses', () => {
    const notRunning = {
      source_url: 'https://example.test/fixture-candidate-list',
      quote: null,
      confidence: 'low',
      checked_at: '2026-11-16T03:00:00.000Z',
      derived: { rule: 'no_filing_after_close', inputs: ['fixture-election-key'] },
    };
    const termLimited = {
      source_url: 'https://example.test/fixture-terms',
      quote: 'Fixture term entries',
      confidence: 'medium',
      checked_at: '2026-11-16T03:00:00.000Z',
      rule_citation: 'Fixture Const. art. 1',
      derived: { rule: 'term_count', inputs: ['fixture-office'] },
    };
    const fieldMeta = {
      ...ROW_FIXTURES.officeholders.field_meta,
      not_running: notRunning,
      term_limited: termLimited,
    };
    const parsed = BOfficeholderSchema.parse(rowWith('officeholders', ['field_meta'], fieldMeta));
    expect(parsed.field_meta.not_running?.derived?.rule).toBe('no_filing_after_close');
    expect(parsed.field_meta.term_limited?.derived?.rule).toBe('term_count');
    // A derived not_running above low is refused by the row schema.
    const medium = { ...notRunning, confidence: 'medium', quote: 'Fixture quote' };
    expect(
      passes(
        'officeholders',
        rowWith('officeholders', ['field_meta'], { ...fieldMeta, not_running: medium }),
      ),
    ).toBe(false);
  });

  it('an officeholder field_meta holds person, since, term_end, term_ended_on, not_running and term_limited only', () => {
    const party = {
      source_url: 'https://example.test/fixture-party',
      quote: 'Fixture party',
      confidence: 'medium',
      checked_at: '2026-11-16T03:00:00.000Z',
    };
    const fieldMeta = { ...ROW_FIXTURES.officeholders.field_meta, party };
    expect(passes('officeholders', rowWith('officeholders', ['field_meta'], fieldMeta))).toBe(
      false,
    );
    expect(passes('officeholders', rowWith('officeholders', ['field_meta'], {}))).toBe(true);
  });

  it('an officeholder row of an earlier revision parses with no term end and no proof', () => {
    const earlier: Record<string, unknown> = { ...ROW_FIXTURES.officeholders };
    delete earlier.term_end;
    delete earlier.field_meta;
    const holder = BOfficeholderSchema.parse(earlier);
    expect(holder.term_end).toBeNull();
    expect(holder.field_meta).toEqual({});
  });

  describe('the day a term ended by law', () => {
    const proof = {
      source_url: 'https://example.test/fixture-charter',
      quote: 'Fixture terms end on the first Monday of January.',
      confidence: 'medium',
      checked_at: '2027-01-15T03:00:00.000Z',
      rule_citation: 'Fixture Charter sec. 1',
    };
    const ended = {
      ...ROW_FIXTURES.officeholders,
      term_ended_on: '2027-01-04',
      field_meta: { ...ROW_FIXTURES.officeholders.field_meta, term_ended_on: proof },
    };

    it('parses with its proof, and a row of an earlier revision parses without it', () => {
      const holder = BOfficeholderSchema.parse(ended);
      expect(holder.term_ended_on).toBe('2027-01-04');
      expect(holder.field_meta.term_ended_on).toEqual(proof);
      expect('term_ended_on' in ROW_FIXTURES.officeholders).toBe(false);
      const earlier = BOfficeholderSchema.parse(ROW_FIXTURES.officeholders);
      expect(earlier.term_ended_on ?? null).toBeNull();
      // Null is the same as absent.
      expect(passes('officeholders', { ...ROW_FIXTURES.officeholders, term_ended_on: null })).toBe(
        true,
      );
      // A low proof states no quote, but it still names its page.
      const low = { ...proof, confidence: 'low', quote: null };
      const meta = { ...ended.field_meta, term_ended_on: low };
      expect(passes('officeholders', { ...ended, field_meta: meta })).toBe(true);
    });

    it('needs a proof with a source URL, and a null day has none', () => {
      const base = ROW_FIXTURES.officeholders.field_meta;
      const unsourced = { ...proof, confidence: 'low', source_url: null, quote: null };
      expect(passes('officeholders', { ...ended, field_meta: base })).toBe(false);
      expect(
        passes('officeholders', { ...ended, field_meta: { ...base, term_ended_on: unsourced } }),
      ).toBe(false);
      expect(passes('officeholders', { ...ended, term_ended_on: null })).toBe(false);
    });

    it('is an ISO day, on a holder who has not left', () => {
      expect(passes('officeholders', { ...ended, term_ended_on: '4 Jan 2027' })).toBe(false);
      expect(passes('officeholders', { ...ended, until: '2027-01-04' })).toBe(false);
    });
  });

  describe('a government that ended', () => {
    const proof = {
      source_url: 'https://example.test/fixture-order',
      quote: 'Fixture village is dissolved on December 31, 2026.',
      confidence: 'high',
      checked_at: '2027-01-15T03:00:00.000Z',
    };
    const base = ROW_FIXTURES.jurisdictions;
    const ended = {
      ...base,
      ended_on: '2026-12-31',
      successor_key: 'census:990009',
      field_meta: { ...base.field_meta, ended_on: proof, successor_key: proof },
    };

    it('parses with its last day, its successor and their proofs, and with no known successor', () => {
      const parsed = BJurisdictionSchema.parse(ended);
      expect(parsed.ended_on).toBe('2026-12-31');
      expect(parsed.successor_key).toBe('census:990009');
      expect(parsed.field_meta.ended_on).toEqual(proof);
      const alone = { ...base.field_meta, ended_on: proof };
      expect(passes('jurisdictions', { ...ended, successor_key: null, field_meta: alone })).toBe(
        true,
      );
    });

    it('a row of an earlier revision parses with neither', () => {
      expect('ended_on' in base || 'successor_key' in base).toBe(false);
      const parsed = BJurisdictionSchema.parse(base);
      expect(parsed.ended_on ?? null).toBeNull();
      expect(parsed.successor_key ?? null).toBeNull();
    });

    it('each value needs its proof with a source URL, and a null one has none', () => {
      const low = { ...proof, confidence: 'low', source_url: null, quote: null };
      for (const column of ['ended_on', 'successor_key'] as const) {
        const rest = Object.fromEntries(
          Object.entries(ended.field_meta).filter(([key]) => key !== column),
        );
        expect(passes('jurisdictions', { ...ended, field_meta: rest }), column).toBe(false);
        expect(
          passes('jurisdictions', { ...ended, field_meta: { ...rest, [column]: low } }),
          `${column} unsourced`,
        ).toBe(false);
        expect(passes('jurisdictions', { ...ended, [column]: null }), `${column} null`).toBe(false);
      }
    });

    it('a successor is another government, of one that ended', () => {
      const meta = { ...base.field_meta, successor_key: proof };
      expect(passes('jurisdictions', { ...ended, ended_on: null, field_meta: meta })).toBe(false);
      expect(passes('jurisdictions', { ...ended, successor_key: base.source_key })).toBe(false);
      expect(passes('jurisdictions', { ...ended, ended_on: 'December 31, 2026' })).toBe(false);
    });
  });

  it('an election carries whether it elects outright, and a row of an earlier revision parses with null', () => {
    expect(passes('elections', rowWith('elections', ['elects_outright'], true))).toBe(true);
    expect(passes('elections', rowWith('elections', ['elects_outright'], null))).toBe(true);
    expect(passes('elections', rowWith('elections', ['elects_outright'], 'yes'))).toBe(false);
    const earlier: Record<string, unknown> = { ...ROW_FIXTURES.elections };
    delete earlier.elects_outright;
    expect(BElectionSchema.parse(earlier).elects_outright).toBeNull();
  });

  it('a retention result with yes, no and retained parses', () => {
    const row = BResultSchema.parse(RETENTION_RESULT_FIXTURE);
    expect(row).toMatchObject({ kind: 'retention', yes_votes: 640, no_votes: 360, retained: true });
    expect(BResultSchema.safeParse({ ...RETENTION_RESULT_FIXTURE, yes_votes: -1 }).success).toBe(
      false,
    );
    expect(BResultSchema.safeParse({ ...RETENTION_RESULT_FIXTURE, retained: 'yes' }).success).toBe(
      false,
    );
  });

  it('a result that is not a retention carries no yes, no or retained', () => {
    expect(passes('results', rowWith('results', ['yes_votes'], 10))).toBe(false);
    expect(passes('results', rowWith('results', ['no_votes'], 10))).toBe(false);
    expect(passes('results', rowWith('results', ['retained'], false))).toBe(false);
    const earlier: Record<string, unknown> = { ...ROW_FIXTURES.results };
    delete earlier.yes_votes;
    delete earlier.no_votes;
    delete earlier.retained;
    expect(BResultSchema.parse(earlier)).toMatchObject({
      yes_votes: null,
      no_votes: null,
      retained: null,
    });
  });

  it('a result carries the first day of its winners only with the basis that gives one', () => {
    const passesWith = (on: unknown, basis: unknown): boolean =>
      passes('results', {
        ...ROW_FIXTURES.results,
        takes_office_on: on,
        takes_office_basis: basis,
      });
    expect(passesWith('2027-01-05', 'cited_term_start')).toBe(true);
    expect(passesWith(null, 'window_start')).toBe(true);
    expect(passesWith(null, 'unknown_start')).toBe(true);
    expect(passesWith(null, null)).toBe(true);
    expect(passesWith(null, 'cited_term_start')).toBe(false);
    expect(passesWith('2027-01-05', 'window_start')).toBe(false);
    expect(passesWith('2027-01-05', null)).toBe(false);
    expect(passesWith('January 5, 2027', 'cited_term_start')).toBe(false);
    expect(passesWith(null, 'guessed')).toBe(false);
    expect(passesWith(ROW_FIXTURES.results.election_date, 'cited_term_start')).toBe(true);
    expect(passesWith('2000-01-01', 'cited_term_start')).toBe(false);
    const earlier: Record<string, unknown> = { ...ROW_FIXTURES.results };
    delete earlier.takes_office_on;
    delete earlier.takes_office_basis;
    expect(BResultSchema.parse(earlier)).toMatchObject({
      takes_office_on: null,
      takes_office_basis: null,
    });
  });

  it('a result carries optional no_vote proof only on uncontested zero-vote non-retention rows with winners', () => {
    const base = {
      ...ROW_FIXTURES.results,
      contested: false,
      total_votes: null,
      winner_votes: null,
      margin_votes: null,
      candidates: [{ name: 'Alex Sample', party: null, votes: 0, winner: true }],
    };
    const noVote = {
      seats: 1,
      law: 'Fixture Stat. § 10-1',
      law_url: 'https://example.invalid/statute',
    };
    expect(passes('results', { ...base, no_vote: noVote })).toBe(true);
    expect(
      passes('results', { ...base, total_votes: 0, no_vote: { ...noVote, law_url: null } }),
    ).toBe(true);
    expect(passes('results', { ...base, no_vote: null })).toBe(true);
    expect(BResultSchema.safeParse(ROW_FIXTURES.results).success).toBe(true);
    expect(passes('results', { ...base, contested: true, no_vote: noVote })).toBe(false);
    expect(passes('results', { ...base, total_votes: 12, no_vote: noVote })).toBe(false);
    expect(passes('results', { ...base, source_url: null, no_vote: noVote })).toBe(false);
    expect(
      passes('results', {
        ...base,
        candidates: [
          { name: 'Alex Sample', party: null, votes: 0, winner: true },
          { name: 'Robin Example', party: null, votes: 0, winner: true },
        ],
        no_vote: noVote,
      }),
    ).toBe(false);
    expect(
      passes('results', {
        ...base,
        candidates: [{ name: 'Alex Sample', party: null, votes: 5, winner: true }],
        no_vote: noVote,
      }),
    ).toBe(false);
    expect(
      passes('results', {
        ...base,
        candidates: [{ name: 'Alex Sample', party: null, votes: 0, winner: false }],
        no_vote: noVote,
      }),
    ).toBe(false);
    expect(
      passes('results', {
        ...base,
        no_vote: { ...noVote, law: '' },
      }),
    ).toBe(false);
  });

  it('a field proof carries an agreeing second source and at most five conflicts', () => {
    const conflict = {
      value: '2027-12-01',
      source_url: 'https://example.test/fixture-other',
      quote: 'Fixture other value',
      checked_at: '2026-11-16T03:00:00.000Z',
    };
    const proof = {
      source_url: 'https://example.test/fixture-source',
      quote: 'Fixture value',
      confidence: 'medium',
      checked_at: '2026-11-16T03:00:00.000Z',
      second_source_url: 'https://example.test/fixture-second',
      conflict: [conflict, { ...conflict, source_url: null, quote: null }],
    };
    expect(FieldMetaRowSchema.safeParse(proof).success).toBe(true);
    const six = Array.from({ length: 6 }, () => ({ ...conflict }));
    expect(FieldMetaRowSchema.safeParse({ ...proof, conflict: six }).success).toBe(false);
    expect(
      FieldMetaRowSchema.safeParse({ ...proof, second_source_url: 'http://x.test/' }).success,
    ).toBe(false);
    expect(
      FieldMetaRowSchema.safeParse({ ...proof, conflict: [{ ...conflict, extra: 'x' }] }).success,
    ).toBe(false);
    expect(
      FieldMetaRowSchema.safeParse({
        ...proof,
        conflict: [{ ...conflict, value: 'x'.repeat(501) }],
      }).success,
    ).toBe(false);
  });

  describe('no_date', () => {
    const base = ROW_FIXTURES.offices;
    const law = {
      source_url: 'https://example.test/fixture-law',
      quote: 'The annual meeting is held in January or February.',
      confidence: 'medium',
      checked_at: '2026-11-16T03:00:00.000Z',
      rule_citation: 'Fixture Code 1-1',
    };
    const officeWith = (noDate: unknown, proof: unknown = law) => ({
      ...base,
      placeholder: false,
      no_date: noDate,
      field_meta: { ...base.field_meta, ...(proof === null ? {} : { no_date: proof }) },
    });
    const set = { reason: 'set_locally', from: null, to: null };
    const window = { reason: 'window', from: '01-01', to: '02-29' };

    it('takes each reason with its proof, and a row without the field', () => {
      expect(passes('offices', officeWith(set))).toBe(true);
      expect(passes('offices', officeWith(window))).toBe(true);
      expect(
        passes(
          'offices',
          officeWith({
            reason: 'statutory_days',
            from: null,
            to: null,
            dates: ['2027-05-01', '2027-11-02'],
            filing_windows: [
              { election_date: '2027-05-01', opens_on: '2027-01-13', closes_on: '2027-02-12' },
              { election_date: '2027-11-02', opens_on: '2027-07-17', closes_on: '2027-08-16' },
            ],
          }),
        ),
      ).toBe(true);
      expect(passes('offices', officeWith({ ...set, reason: 'year_unknown' }))).toBe(true);
      const result = { ...law, quote: null, confidence: 'low' };
      expect(passes('offices', officeWith({ ...set, reason: 'part_unknown' }, result))).toBe(true);
      expect(passes('offices', officeWith(null, null))).toBe(true);
      expect('no_date' in base).toBe(false);
      expect(passes('offices', base)).toBe(true);
    });

    it.each([
      ['a reason with no proof', officeWith(set, null)],
      ['a law without its words', officeWith(set, { ...law, quote: null, confidence: 'low' })],
      ['the names of winners', officeWith({ ...set, reason: 'part_unknown' })],
      ['a proof of no reason', officeWith(null)],
      ['a word of its own', officeWith({ ...set, reason: 'cancelled' })],
      ['a window without its last day', officeWith({ ...window, to: null })],
      ['a window that ends before it begins', officeWith({ ...window, from: '03-01' })],
      ['a day no year has', officeWith({ ...window, to: '02-30' })],
      ['days beside another reason', officeWith({ ...window, reason: 'set_locally' })],
      ['a placeholder', { ...officeWith(set), placeholder: true }],
    ])('refuses %s', (_name, row) => {
      expect(passes('offices', row)).toBe(false);
    });
  });

  it('the writer sends revision 38 and the loader reads up to 43', () => {
    expect(BUNDLE_SCHEMA_REVISION).toBe(38);
    expect(LOADER_SCHEMA_REVISION).toBe(43);
  });

  it('a budget_basis says what a budget is, and stands only beside one', () => {
    const row = ROW_FIXTURES.jurisdictions;
    const parse = (change: Record<string, unknown>) =>
      BJurisdictionSchema.safeParse({ ...row, ...change }).success;
    const budget = { budget_cents: 0, budget_year: 2024 };
    for (const budget_basis of [...BUDGET_BASES, null]) {
      expect(parse({ ...budget, budget_basis }), String(budget_basis)).toBe(true);
    }
    expect(parse(budget)).toBe(true);
    expect(parse({ ...budget, budget_basis: 'estimate' })).toBe(false);
    const none = { budget_cents: null, budget_year: null };
    expect(parse({ ...none, budget_basis: null })).toBe(true);
    expect(parse({ ...none, budget_basis: 'adopted_budget' })).toBe(false);
  });

  it('a result names the person of a winner, never of another candidate', () => {
    const candidate = { name: 'Fixture Winner', party: null, votes: 10, winner: true };
    const parse = (change: Record<string, unknown>) =>
      BResultSchema.safeParse({
        ...ROW_FIXTURES.results,
        candidates: [{ ...candidate, ...change }],
      }).success;
    expect(parse({})).toBe(true);
    expect(parse({ person_key: 'fixture:person-1' })).toBe(true);
    expect(parse({ person_key: 'fixture:person-1', winner: false })).toBe(false);
    expect(parse({ person_key: '' })).toBe(false);
  });

  it('a county_gov_site is a bare .gov address or nothing', () => {
    const row = ROW_FIXTURES.jurisdictions;
    const parse = (site?: string | null) =>
      BJurisdictionSchema.safeParse(site === undefined ? row : { ...row, county_gov_site: site })
        .success;
    expect([undefined, null, 'https://fixture-county.gov/'].map(parse)).toEqual([true, true, true]);
    for (const site of [
      'https://fixture-county.gov',
      'https://www.fixture-county.gov/',
      'https://fixture-county.gov/page',
      'https://fixture-county.org/',
      'http://fixture-county.gov/',
    ]) {
      expect(parse(site), site).toBe(false);
    }
  });

  it('an office with a per-meeting maximum and an annual cap parses', () => {
    const row = {
      ...ROW_FIXTURES.offices,
      pay_max_cents: 10_000,
      pay_max_period: 'meeting',
      pay_max_annual_cents: 240_000,
    };
    const parsed = BOfficeSchema.parse(row);
    expect(parsed.pay_max_cents).toBe(10_000);
    expect(parsed.pay_max_period).toBe('meeting');
    expect(parsed.pay_max_annual_cents).toBe(240_000);
    // The maximum never touches the pay columns.
    expect(parsed.pay_amount_cents).toBe(ROW_FIXTURES.offices.pay_amount_cents);
    expect(parsed.pay_annual_cents).toBe(ROW_FIXTURES.offices.pay_annual_cents);
    for (const period of ['meeting', 'day', 'month', 'year']) {
      expect(passes('offices', { ...row, pay_max_period: period }), period).toBe(true);
    }
    // A per-meeting or per-day maximum with no annual cap is not annualised.
    expect(passes('offices', { ...row, pay_max_annual_cents: null })).toBe(true);
  });

  it('reads a daily stipend independently of caps and rejects an annualized or per-meeting rate', () => {
    const daily = {
      ...ROW_FIXTURES.offices,
      pay_kind: 'stipend',
      pay_period: 'day',
      pay_amount_cents: 12000,
      pay_annual_cents: null,
    };
    expect(passes('offices', daily)).toBe(true);
    expect(passes('offices', { ...daily, pay_annual_cents: 12000 })).toBe(false);
    expect(passes('offices', { ...daily, pay_kind: 'per_meeting' })).toBe(false);
    expect(passes('offices', { ...daily, pay_amount_cents: null })).toBe(false);
    expect(passes('offices', { ...daily, placeholder: true })).toBe(false);
  });

  it('allows daily salaries only for state legislators, without any computed annual value', () => {
    const salary = {
      ...ROW_FIXTURES.offices,
      pay_kind: 'salary',
      pay_period: 'day',
      pay_amount_cents: 15000,
      pay_annual_cents: null,
    };
    for (const office_type_id of ['state-house', 'state-senate']) {
      const member = { ...salary, office_type_id };
      expect(passes('offices', member)).toBe(true);
      expect(passes('offices', { ...member, pay_annual_cents: 15000 })).toBe(false);
      expect(passes('offices', { ...member, pay_amount_cents: 0 })).toBe(false);
      expect(passes('offices', { ...member, placeholder: true })).toBe(false);
    }
    for (const office_type_id of ['county-commission', 'governor', 'us-house']) {
      expect(passes('offices', { ...salary, office_type_id })).toBe(false);
    }
  });

  it('a pay maximum needs its amount and its period', () => {
    const office = ROW_FIXTURES.offices;
    expect(passes('offices', { ...office, pay_max_cents: 10_000 })).toBe(false);
    expect(passes('offices', { ...office, pay_max_period: 'month' })).toBe(false);
    expect(passes('offices', { ...office, pay_max_annual_cents: 240_000 })).toBe(false);
    expect(
      passes('offices', { ...office, pay_max_cents: 10_000, pay_max_annual_cents: 240_000 }),
    ).toBe(false);
    const full = { ...office, pay_max_cents: 10_000, pay_max_period: 'month' };
    expect(passes('offices', full)).toBe(true);
    expect(passes('offices', { ...full, pay_max_period: 'week' })).toBe(false);
    expect(passes('offices', { ...full, pay_max_cents: -1 })).toBe(false);
    expect(passes('offices', { ...full, pay_max_cents: 1.5 })).toBe(false);
    expect(passes('offices', { ...full, pay_max_annual_cents: -1 })).toBe(false);
  });

  it('a placeholder with a pay maximum is refused', () => {
    const placeholder = {
      ...ROW_FIXTURES.offices,
      placeholder: true,
      pay_annual_cents: null,
      filing_fee_cents: null,
      signatures_required: null,
      where_to_file: null,
    };
    expect(passes('offices', placeholder)).toBe(true);
    const maximum = {
      pay_max_cents: 10_000,
      pay_max_period: 'meeting',
      pay_max_annual_cents: null,
    };
    expect(passes('offices', { ...placeholder, ...maximum })).toBe(false);
    expect(passes('offices', { ...placeholder, ...maximum, placeholder: false })).toBe(true);
  });

  it('an office of an earlier revision parses with no maximum', () => {
    const earlier: Record<string, unknown> = { ...ROW_FIXTURES.offices };
    delete earlier.pay_max_cents;
    delete earlier.pay_max_period;
    delete earlier.pay_max_annual_cents;
    const parsed = BOfficeSchema.parse(earlier);
    expect(parsed.pay_max_cents).toBeNull();
    expect(parsed.pay_max_period).toBeNull();
    expect(parsed.pay_max_annual_cents).toBeNull();
  });

  describe('the pay minimum of an office', () => {
    const law = {
      source_url: 'https://example.test/fixture-code',
      quote: 'The salary shall be not less than $30,000 a year.',
      confidence: 'high',
      checked_at: '2026-12-24T03:00:00.000Z',
    };
    const base = ROW_FIXTURES.offices;
    const minimum = {
      ...base,
      pay_min_cents: 3_000_000,
      pay_min_period: 'year',
      pay_min_annual_cents: 3_000_000,
      field_meta: { ...base.field_meta, pay_min_cents: law },
    };

    it("parses with the law's words and never touches the pay or the maximum", () => {
      const parsed = BOfficeSchema.parse(minimum);
      expect(parsed.pay_min_cents).toBe(3_000_000);
      expect(parsed.pay_min_period).toBe('year');
      expect(parsed.pay_min_annual_cents).toBe(3_000_000);
      expect(parsed.pay_amount_cents).toBe(base.pay_amount_cents);
      expect(parsed.pay_annual_cents).toBe(base.pay_annual_cents);
      expect(parsed.pay_max_cents).toBeNull();
      for (const period of ['meeting', 'day', 'month', 'year']) {
        const row = { ...minimum, pay_min_period: period, pay_min_annual_cents: null };
        expect(passes('offices', row), period).toBe(true);
      }
      expect('pay_min_cents' in base).toBe(false);
      expect(BOfficeSchema.parse(base).pay_min_cents ?? null).toBeNull();
    });

    it('needs its amount and its period', () => {
      expect(passes('offices', { ...minimum, pay_min_period: null })).toBe(false);
      expect(passes('offices', { ...base, pay_min_period: 'month' })).toBe(false);
      expect(passes('offices', { ...base, pay_min_annual_cents: 3_000_000 })).toBe(false);
      expect(passes('offices', { ...minimum, pay_min_period: 'week' })).toBe(false);
      expect(passes('offices', { ...minimum, pay_min_cents: -1 })).toBe(false);
      expect(passes('offices', { ...minimum, pay_min_cents: 1.5 })).toBe(false);
      expect(passes('offices', { ...minimum, pay_min_annual_cents: -1 })).toBe(false);
    });

    it("needs the law's URL and words, and a null minimum has no proof", () => {
      const low = { ...law, confidence: 'low' };
      const withProof = (proof: unknown) => ({
        ...minimum,
        field_meta: { ...base.field_meta, pay_min_cents: proof },
      });
      expect(passes('offices', { ...minimum, field_meta: base.field_meta })).toBe(false);
      expect(passes('offices', withProof({ ...low, quote: null }))).toBe(false);
      expect(passes('offices', withProof({ ...low, source_url: null }))).toBe(false);
      expect(
        passes('offices', { ...base, field_meta: { ...base.field_meta, pay_min_cents: law } }),
      ).toBe(false);
    });

    it('is not for a placeholder', () => {
      const bare = {
        pay_annual_cents: null,
        filing_fee_cents: null,
        signatures_required: null,
        where_to_file: null,
      };
      expect(passes('offices', { ...minimum, ...bare })).toBe(true);
      expect(passes('offices', { ...minimum, ...bare, placeholder: true })).toBe(false);
    });
  });

  it('an office whose number of seats is not known says so and is no placeholder', () => {
    const office = ROW_FIXTURES.offices;
    const unknown = { ...office, seats: 1, body_size: null, seats_up_next: null };
    const parsed = BOfficeSchema.parse({ ...unknown, seats_known: false });
    expect(parsed.seats_known).toBe(false);
    // Its other facts are kept, which a placeholder may not have.
    expect(parsed.pay_annual_cents).toBe(office.pay_annual_cents);
    const placeholder = {
      ...unknown,
      placeholder: true,
      pay_annual_cents: null,
      filing_fee_cents: null,
      signatures_required: null,
      where_to_file: null,
    };
    expect(passes('offices', placeholder)).toBe(true);
    expect(passes('offices', { ...placeholder, seats_known: false })).toBe(false);
    // No number is stated beside the flag.
    expect(passes('offices', { ...unknown, seats: 5, seats_known: false })).toBe(false);
    expect(passes('offices', { ...unknown, seats: 5, seats_known: true })).toBe(true);
    // A row of an earlier revision has no flag, and null is the same.
    expect('seats_known' in office).toBe(false);
    expect(passes('offices', { ...office, seats_known: null })).toBe(true);
  });

  describe('the body page and contact page of an office', () => {
    // Fixture values only: the host and the link texts are made up.
    const pageProof = {
      source_url: 'https://fixture-county.example.test/government',
      quote: 'Board of Supervisors',
      confidence: 'medium',
      checked_at: '2026-12-14T03:00:00.000Z',
    };
    const contactProof = { ...pageProof, quote: 'Contact the Board' };
    const linked = {
      ...ROW_FIXTURES.offices,
      body_page_url: 'https://fixture-county.example.test/board-of-supervisors',
      contact_url: 'https://fixture-county.example.test/board-of-supervisors/contact',
      field_meta: {
        ...ROW_FIXTURES.offices.field_meta,
        body_page_url: pageProof,
        contact_url: contactProof,
      },
    };

    it('both links with their proof parse as given', () => {
      const parsed = BOfficeSchema.parse(linked);
      expect(parsed.body_page_url).toBe(linked.body_page_url);
      expect(parsed.contact_url).toBe(linked.contact_url);
      expect(parsed.field_meta.body_page_url).toEqual(pageProof);
      expect(parsed.field_meta.contact_url).toEqual(contactProof);
      // Either link alone, or both null with no proof, parses too.
      const base = ROW_FIXTURES.offices.field_meta;
      expect(
        passes('offices', {
          ...linked,
          contact_url: null,
          field_meta: { ...base, body_page_url: pageProof },
        }),
      ).toBe(true);
      expect(
        passes('offices', {
          ...linked,
          body_page_url: null,
          field_meta: { ...base, contact_url: contactProof },
        }),
      ).toBe(true);
      expect(
        passes('offices', {
          ...linked,
          body_page_url: null,
          contact_url: null,
          field_meta: ROW_FIXTURES.offices.field_meta,
        }),
      ).toBe(true);
    });

    it('an office of an earlier revision parses with neither link', () => {
      const earlier: Record<string, unknown> = { ...ROW_FIXTURES.offices };
      expect('body_page_url' in earlier || 'contact_url' in earlier).toBe(false);
      const parsed = BOfficeSchema.parse(earlier);
      expect(parsed.body_page_url ?? null).toBeNull();
      expect(parsed.contact_url ?? null).toBeNull();
    });

    it('a link is https on a safe host', () => {
      for (const column of ['body_page_url', 'contact_url'] as const) {
        for (const bad of [
          'http://fixture-county.example.test/board',
          'ftp://fixture-county.example.test/board',
          'mailto:clerk@fixture-county.example.test',
          'tel:+15555550100',
          'https://localhost/board',
          'https://10.0.0.1/board',
          'fixture-county.example.test/board',
          `https://fixture-county.example.test/${'a'.repeat(2100)}`,
        ]) {
          expect(passes('offices', { ...linked, [column]: bad }), `${column} ${bad}`).toBe(false);
        }
      }
    });

    it("a link never holds a person's email address", () => {
      for (const column of ['body_page_url', 'contact_url'] as const) {
        for (const bad of [
          'https://fixture-county.example.test/contact?to=clerk@fixture-county.example.test',
          'https://fixture-county.example.test/contact/clerk%40fixture-county.example.test',
          'https://clerk@fixture-county.example.test/contact',
        ]) {
          expect(passes('offices', { ...linked, [column]: bad }), `${column} ${bad}`).toBe(false);
        }
      }
    });

    it('a link needs its page URL and link text, and a null link no proof', () => {
      for (const column of ['body_page_url', 'contact_url'] as const) {
        const rest = Object.fromEntries(
          Object.entries(linked.field_meta).filter(([key]) => key !== column),
        );
        expect(passes('offices', { ...linked, field_meta: rest }), `${column} unproved`).toBe(
          false,
        );
        const low = { ...pageProof, confidence: 'low' };
        expect(
          passes('offices', {
            ...linked,
            field_meta: { ...linked.field_meta, [column]: { ...low, quote: null } },
          }),
          `${column} with no link text`,
        ).toBe(false);
        expect(
          passes('offices', {
            ...linked,
            field_meta: { ...linked.field_meta, [column]: { ...low, source_url: null } },
          }),
          `${column} with no page URL`,
        ).toBe(false);
        expect(passes('offices', { ...linked, [column]: null }), `${column} null with proof`).toBe(
          false,
        );
      }
    });
  });

  it('a registration row counts no more active than registered voters', () => {
    expect(
      passes('district_registrations', rowWith('district_registrations', ['active'], 9000)),
    ).toBe(true);
    expect(
      passes('district_registrations', rowWith('district_registrations', ['active'], 9001)),
    ).toBe(false);
    expect(
      passes('district_registrations', rowWith('district_registrations', ['active'], null)),
    ).toBe(true);
    expect(
      passes('district_registrations', rowWith('district_registrations', ['active'], -1)),
    ).toBe(false);
    expect(
      passes('district_registrations', rowWith('district_registrations', ['registered'], -1)),
    ).toBe(false);
    expect(
      passes('district_registrations', rowWith('district_registrations', ['registered'], 10.5)),
    ).toBe(false);
  });

  it('a registration row links over https only', () => {
    for (const bad of ['http://example.test/fixture-registration', 'ftp://example.test/x']) {
      expect(
        passes('district_registrations', rowWith('district_registrations', ['source_url'], bad)),
        bad,
      ).toBe(false);
    }
    expect(
      passes('district_registrations', rowWith('district_registrations', ['source_url'], null)),
    ).toBe(false);
  });

  it('a registration row is keyed by its district, date and basis', () => {
    const row = BDistrictRegistrationSchema.parse(ROW_FIXTURES.district_registrations);
    expect(row.source_key).toBe(`${row.district_key}|${row.as_of}|${row.basis}`);
    expect(
      passes('district_registrations', {
        ...ROW_FIXTURES.district_registrations,
        basis: 'state_statistics',
      }),
    ).toBe(false);
    expect(
      passes('district_registrations', {
        ...ROW_FIXTURES.district_registrations,
        source_key: `${row.district_key}|${row.as_of}|state_statistics`,
        basis: 'state_statistics',
      }),
    ).toBe(true);
    expect(
      passes('district_registrations', rowWith('district_registrations', ['basis'], 'survey')),
    ).toBe(false);
    expect(
      passes('district_registrations', rowWith('district_registrations', ['as_of'], '2026-11')),
    ).toBe(false);
    expect(
      passes(
        'district_registrations',
        rowWith('district_registrations', ['quote'], 'x'.repeat(501)),
      ),
    ).toBe(false);
    expect(
      passes('district_registrations', rowWith('district_registrations', ['quote'], null)),
    ).toBe(true);
    expect(
      passes('district_registrations', rowWith('district_registrations', ['checked_at'], null)),
    ).toBe(false);
  });

  describe('B-office_pay_years', () => {
    const payYear = {
      source_key: 'fixture-office|2018|year',
      office_key: 'fixture-office',
      year: 2018,
      period: 'year',
      amount_cents: 1_250_000,
      basis: 'register',
      source_url: 'https://example.test/fixture-pay-register',
      quote: 'Fixture Office 2018 12,500.00',
      checked_at: '2026-11-16T03:00:00.000Z',
    };
    const parses = (change: Record<string, unknown>): boolean =>
      BOfficePayYearSchema.safeParse({ ...payYear, ...change }).success;

    it('a year of pay parses with its source and quote', () => {
      expect(BOfficePayYearSchema.parse(payYear)).toEqual(payYear);
      for (const period of ['year', 'month', 'meeting', 'day']) {
        expect(parses({ period, source_key: `fixture-office|2018|${period}` }), period).toBe(true);
      }
      expect(parses({ basis: 'statute' })).toBe(true);
      // A real zero: the source states the office is unpaid that year.
      expect(parses({ amount_cents: 0 })).toBe(true);
    });

    it('refuses a negative or fractional amount', () => {
      expect(parses({ amount_cents: -1 })).toBe(false);
      expect(parses({ amount_cents: -1_250_000 })).toBe(false);
      expect(parses({ amount_cents: 10.5 })).toBe(false);
      expect(parses({ amount_cents: null })).toBe(false);
    });

    it('refuses a year outside 2000 to 2100', () => {
      for (const year of [2000, 2100]) {
        expect(
          parses({ year, source_key: `fixture-office|${String(year)}|year` }),
          String(year),
        ).toBe(true);
      }
      for (const year of [1999, 2101, 18, 2018.5]) {
        expect(
          parses({ year, source_key: `fixture-office|${String(year)}|year` }),
          String(year),
        ).toBe(false);
      }
      expect(parses({ year: '2018' })).toBe(false);
    });

    it('keys the row by office, year and period', () => {
      expect(parses({ source_key: 'fixture-office|2019|year' })).toBe(false);
      expect(parses({ source_key: 'fixture-office|2018|month' })).toBe(false);
      expect(parses({ source_key: 'other-office|2018|year' })).toBe(false);
      expect(parses({ office_key: 'Fixture Office' })).toBe(false);
    });

    it('needs an https source, a quote and a check time, and names only the stated periods and bases', () => {
      expect(parses({ source_url: 'http://example.test/fixture-pay-register' })).toBe(false);
      expect(parses({ source_url: null })).toBe(false);
      expect(parses({ quote: null })).toBe(false);
      expect(parses({ quote: '' })).toBe(false);
      expect(parses({ quote: 'x'.repeat(2001) })).toBe(false);
      expect(parses({ checked_at: null })).toBe(false);
      expect(parses({ period: 'week', source_key: 'fixture-office|2018|week' })).toBe(false);
      expect(parses({ basis: 'estimate' })).toBe(false);
      expect(parses({ pay_kind: 'salary' })).toBe(false);
    });

    it('the pay years file first appears in revision 24', () => {
      expect(FILE_FIRST_REVISION.office_pay_years).toBe(24);
      expect(filesOfRevision(24)).toContain('office_pay_years');
      expect(filesOfRevision(23)).not.toContain('office_pay_years');
    });

    it('carries no personal contact data in the fixture', () => {
      const strings: { key: string; value: string }[] = [];
      stringsOf(payYear, '', strings);
      for (const { key, value } of strings) {
        expect(looksPersonal(value), `${key}: ${value}`).toBe(false);
      }
    });
  });

  it('the registrations file first appears in revision 11', () => {
    expect(FILE_FIRST_REVISION.district_registrations).toBe(11);
    expect(filesOfRevision(11)).toContain('district_registrations');
    expect(filesOfRevision(10)).not.toContain('district_registrations');
  });

  it('a person carries the proof of party', () => {
    const proof = {
      source_url: 'https://example.test/fixture-roster',
      quote: 'Fixture Party',
      confidence: 'high',
      checked_at: '2026-11-16T03:00:00.000Z',
      second_source_url: 'https://example.test/fixture-candidates',
    };
    const person = { ...ROW_FIXTURES.people, party: 'fixture_party', field_meta: { party: proof } };
    const parsed = BPersonSchema.parse(person);
    expect(parsed.field_meta.party?.second_source_url).toBe(
      'https://example.test/fixture-candidates',
    );
    expect(BPersonSchema.safeParse({ ...person, field_meta: { since: proof } }).success).toBe(
      false,
    );
    expect(
      BPersonSchema.safeParse({ ...person, field_meta: { party: proof, since: proof } }).success,
    ).toBe(false);
    // A null party has no proof (a null column has no entry).
    expect(BPersonSchema.safeParse({ ...person, party: null }).success).toBe(false);
    expect(BPersonSchema.safeParse({ ...person, party: null, field_meta: {} }).success).toBe(true);
  });

  it('a person row of an earlier revision parses with no proof', () => {
    const earlier: Record<string, unknown> = { ...ROW_FIXTURES.people };
    delete earlier.field_meta;
    expect(BPersonSchema.parse(earlier).field_meta).toEqual({});
  });

  it('a party row names its key with an https source', () => {
    const row = BPartySchema.parse(ROW_FIXTURES.parties);
    expect(row).toMatchObject({ key: 'fixture_party', name: 'Fixture Party' });
    expect(passes('parties', rowWith('parties', ['source_key'], 'other_party'))).toBe(false);
    expect(passes('parties', rowWith('parties', ['source_url'], 'http://example.test/x'))).toBe(
      false,
    );
    expect(passes('parties', rowWith('parties', ['key'], 'Fixture Party'))).toBe(false);
    expect(passes('parties', rowWith('parties', ['name'], 'x'.repeat(121)))).toBe(false);
    expect(passes('parties', rowWith('parties', ['checked_at'], null))).toBe(false);
  });

  it('the parties file first appears in revision 8', () => {
    expect(FILE_FIRST_REVISION.parties).toBe(8);
    expect(filesOfRevision(8)).toContain('parties');
    expect(filesOfRevision(7)).not.toContain('parties');
  });

  it('filesOfRevision(1) adds results, power_phrases and search_synonyms to revision 0', () => {
    const r0 = filesOfRevision(0);
    const r1 = filesOfRevision(1);
    expect(r0).toEqual([
      'jurisdictions',
      'districts',
      'district_fallbacks',
      'offices',
      'office_powers',
      'elections',
      'filing_tracks',
      'people',
      'person_aliases',
      'officeholders',
      'given_name_aliases',
      'zip_centroids',
      'geometry',
    ]);
    expect(r1.filter((name) => !r0.includes(name))).toEqual([
      'results',
      'power_phrases',
      'search_synonyms',
    ]);
    expect(r0.every((name) => r1.includes(name))).toBe(true);
    expect(filesOfRevision(2)).toContain('forms');
    expect(r1).not.toContain('forms');
  });

  it('no personal contact fields', () => {
    for (const kind of KINDS) {
      const strings: { key: string; value: string }[] = [];
      stringsOf(ROW_FIXTURES[kind], '', strings);
      for (const { key, value } of strings) {
        if (key === 'where_to_file') continue;
        expect(looksPersonal(value), `${kind}.${key}: ${value}`).toBe(false);
      }
    }
    // where_to_file names an election office, whose public address may appear, so it is not scanned.
    expect(looksPersonal(ROW_FIXTURES.filing_tracks.where_to_file ?? '')).toBe(true);
  });
});

describe('the donor category rows (D-946)', () => {
  const category = {
    code: 'naics-5411',
    kind: 'industry',
    name: 'Legal services',
    sort: 210,
    basis_source: 'census-naics-2022',
    basis_code: '5411',
    basis_url: 'https://www.census.gov/naics/',
    scheme_version: '2026-12',
  };
  const breakdown = {
    source_key: categoryBreakdownKey(
      'federal',
      2026,
      'person',
      'zz-fixture-person-1',
      'individuals',
    ),
    scope: 'federal',
    cycle: 2026,
    subject_kind: 'person',
    person_key: 'zz-fixture-person-1',
    entity_key: null,
    givers: 'individuals',
    withheld: null,
    base_cents: 1_250,
    lines: [{ code: 'naics-5411', cents: 900 }],
    smaller_cents: 350,
    smaller_includes_not_classified: false,
    not_classified_cents: 0,
    agreement: 'no_second_source',
    second_source_cents: null,
    scheme_version: '2026-12',
    source_url: 'https://www.fec.gov/data/receipts/individual-contributions/',
    checked_at: '2026-12-01T10:00:00.000Z',
  };
  const withheld = {
    ...breakdown,
    withheld: 'few_contributors',
    base_cents: null,
    lines: [],
    smaller_cents: null,
    not_classified_cents: null,
  };
  const committee = {
    ...breakdown,
    source_key: categoryBreakdownKey('federal', 2026, 'committee', 'fec:C99999901', 'committees'),
    subject_kind: 'committee',
    person_key: null,
    entity_key: 'fec:C99999901',
    givers: 'committees',
    lines: [{ code: 'ig-labor', cents: 900 }],
    agreement: 'agrees',
    second_source_cents: 1_250,
  };
  const issues = (schema: z.ZodType, row: unknown): string[] => {
    const result = schema.safeParse(row);
    return result.success ? [] : result.error.issues.map((issue) => issue.message);
  };

  it('the two schemas parse their fixtures', () => {
    expect(issues(BDonorCategorySchema, category)).toEqual([]);
    expect(
      issues(BDonorCategorySchema, {
        ...category,
        code: 'ig-business-assoc',
        kind: 'interest_group',
      }),
    ).toEqual([]);
    expect(
      issues(BDonorCategorySchema, { ...category, code: 'naics-31-33', basis_code: '31-33' }),
    ).toEqual([]);
    expect(issues(BMoneyCategoryBreakdownSchema, breakdown)).toEqual([]);
    expect(issues(BMoneyCategoryBreakdownSchema, withheld)).toEqual([]);
    expect(issues(BMoneyCategoryBreakdownSchema, committee)).toEqual([]);
    expect(
      issues(BMoneyCategoryBreakdownSchema, {
        ...breakdown,
        smaller_includes_not_classified: true,
        not_classified_cents: null,
      }),
    ).toEqual([]);
  });

  it('an unknown key is refused', () => {
    expect(BDonorCategorySchema.safeParse({ ...category, extra: 1 }).success).toBe(false);
    expect(BMoneyCategoryBreakdownSchema.safeParse({ ...breakdown, extra: 1 }).success).toBe(false);
    expect(BMoneyCategoryBreakdownSchema.safeParse({ ...breakdown, employer: 'X' }).success).toBe(
      false,
    );
    expect(
      BMoneyCategoryBreakdownSchema.safeParse({
        ...breakdown,
        lines: [{ code: 'naics-5411', cents: 900, count: 5 }],
      }).success,
    ).toBe(false);
  });

  it('lines of 65 are refused and 64 pass', () => {
    const line = { code: 'naics-5411', cents: 1 };
    expect(
      BMoneyCategoryBreakdownSchema.safeParse({
        ...breakdown,
        lines: Array.from({ length: 64 }, () => line),
      }).success,
    ).toBe(true);
    expect(
      BMoneyCategoryBreakdownSchema.safeParse({
        ...breakdown,
        lines: Array.from({ length: 65 }, () => line),
      }).success,
    ).toBe(false);
  });

  it('a code that fails the pattern is refused', () => {
    for (const code of ['naics-1', 'naics-5411-333', 'NAICS-11', 'ig-', 'st-Retired', 'other']) {
      expect(BDonorCategorySchema.safeParse({ ...category, code }).success, code).toBe(false);
      expect(
        BMoneyCategoryBreakdownSchema.safeParse({ ...breakdown, lines: [{ code, cents: 1 }] })
          .success,
        code,
      ).toBe(false);
    }
    expect(BDonorCategorySchema.safeParse({ ...category, kind: 'sector' }).success).toBe(false);
    expect(
      BDonorCategorySchema.safeParse({ ...category, basis_url: 'http://www.census.gov/' }).success,
    ).toBe(false);
  });

  it('every row-only check of the table is refined', () => {
    expect(
      issues(BMoneyCategoryBreakdownSchema, { ...breakdown, entity_key: 'fec:C99999901' }),
    ).toEqual(['money_category_breakdowns_subject_check']);
    expect(issues(BMoneyCategoryBreakdownSchema, { ...withheld, givers: 'committees' })).toEqual([
      'money_category_breakdowns_withheld_check',
    ]);
    expect(
      issues(BMoneyCategoryBreakdownSchema, {
        ...withheld,
        lines: [{ code: 'naics-11', cents: 1 }],
      }),
    ).toEqual(['money_category_breakdowns_withheld_check']);
    expect(issues(BMoneyCategoryBreakdownSchema, { ...breakdown, base_cents: null })).toEqual([
      'money_category_breakdowns_withheld_check',
    ]);
    expect(
      issues(BMoneyCategoryBreakdownSchema, {
        ...breakdown,
        smaller_includes_not_classified: true,
      }),
    ).toEqual(['money_category_breakdowns_smaller_check']);
    expect(issues(BMoneyCategoryBreakdownSchema, { ...breakdown, agreement: 'agrees' })).toEqual([
      'money_category_breakdowns_agreement_check',
    ]);
    expect(
      issues(BMoneyCategoryBreakdownSchema, { ...breakdown, second_source_cents: 1_250 }),
    ).toEqual(['money_category_breakdowns_agreement_check']);
    expect(BMoneyCategoryBreakdownSchema.safeParse({ ...breakdown, base_cents: -1 }).success).toBe(
      false,
    );
    expect(BMoneyCategoryBreakdownSchema.safeParse({ ...breakdown, cycle: 1975 }).success).toBe(
      false,
    );
    expect(BMoneyCategoryBreakdownSchema.safeParse({ ...breakdown, scope: 'zz' }).success).toBe(
      false,
    );
  });

  it('a scope may carry its category split from revision 26', () => {
    const split = {
      cycle: 2026,
      givers: 'individuals',
      rule_bp: 6_000,
      model_bp: 1_000,
      review_bp: 0,
      filed_code_bp: 0,
      not_classified_bp: 3_000,
    };
    const scope = {
      source_key: 'federal',
      scope: 'federal',
      topic_lines_live: false,
      topics_matched_on: null,
      cycles: [2024, 2026],
      current_cycle: 2026,
      through: null,
      periods: [
        { cycle: 2024, summary_through: null, spending_through: null },
        { cycle: 2026, summary_through: null, spending_through: null },
      ],
      window_rule: 'fec_period',
      rule_m: {
        direct_cents: 1,
        independent_cents: 1,
        earmarked_cents: 1,
        window: 'current_or_previous_cycle',
        kept_for: 'cycle_and_next',
        excluded: [],
      },
      official_hosts: null,
      totals_as_filed: false,
      state_site_url: null,
      checked_at: '2026-12-01T10:00:00.000Z',
    };
    expect(issues(BMoneyScopeSchema, scope)).toEqual([]);
    expect(issues(BMoneyScopeSchema, { ...scope, category_split: null })).toEqual([]);
    expect(issues(BMoneyScopeSchema, { ...scope, category_split: [split] })).toEqual([]);
    expect(issues(BMoneyScopeSchema, { ...scope, category_split: [split, split] })).toEqual([
      'one entry per cycle and giver kind',
    ]);
    expect(
      issues(BMoneyScopeSchema, { ...scope, category_split: [{ ...split, cycle: 2022 }] }),
    ).toEqual(['category_split names only cycles of the scope']);
    expect(
      BMoneyScopeSchema.safeParse({ ...scope, category_split: [{ ...split, rule_bp: 10_001 }] })
        .success,
    ).toBe(false);
    expect(
      BMoneyScopeSchema.safeParse({ ...scope, category_split: [{ ...split, person: 'x' }] })
        .success,
    ).toBe(false);
  });

  it('the two files are money files from revision 26', () => {
    expect(MONEY_FILE_FIRST_REVISION.donor_categories).toBe(DONOR_CATEGORIES_REVISION);
    expect(MONEY_FILE_FIRST_REVISION.money_category_breakdowns).toBe(DONOR_CATEGORIES_REVISION);
    expect(DONOR_CATEGORIES_REVISION).toBe(26);
    expect(DONOR_CATEGORIES_REVISION).toBeLessThanOrEqual(BUNDLE_SCHEMA_REVISION);
    const files: readonly string[] = MONEY_KIND_FILES;
    expect(files.indexOf('donor_categories')).toBe(files.indexOf('state_lobbying_rows') + 1);
    expect(files.indexOf('money_category_breakdowns')).toBe(files.indexOf('donor_categories') + 1);
    expect(MONEY_KIND_ROW_SCHEMAS.money_category_breakdowns).toBe(BMoneyCategoryBreakdownSchema);
  });
});

describe('schema multipliers backward compatibility and refinements', () => {
  const proof = {
    source_url: 'https://statutes.example.test/law',
    quote: 'The board sets the compensation.',
    confidence: 'medium' as const,
    checked_at: '2026-12-01T10:00:00.000Z',
  };

  it('validates seat_count_known, pay_min, pay_set_by, and powers_set_by on BOfficeSchema', () => {
    const base = ROW_FIXTURES.offices;
    expect(BOfficeSchema.safeParse({ ...base, seat_count_known: false }).success).toBe(true);
    expect(
      BOfficeSchema.safeParse({
        ...base,
        placeholder: true,
        pay_annual_cents: null,
        pay_kind: null,
        pay_amount_cents: null,
        pay_period: null,
        filing_fee_cents: null,
        signatures_required: null,
        where_to_file: null,
        seat_count_known: true,
      }).success,
    ).toBe(false);

    // Statutory floor pay (pay_min) requires paired amount, period, and field_meta proof and stays <= pay_max_annual_cents.
    expect(
      BOfficeSchema.safeParse({
        ...base,
        pay_min_cents: 11_010_800,
        pay_min_period: 'year',
        pay_min_annual_cents: 11_010_800,
        field_meta: { ...base.field_meta, pay_min_cents: proof },
      }).success,
    ).toBe(true);
    expect(
      BOfficeSchema.safeParse({
        ...base,
        pay_min_cents: 11_010_800,
        pay_min_period: null,
      }).success,
    ).toBe(false);
    expect(
      BOfficeSchema.safeParse({
        ...base,
        pay_min_cents: 20_000_000,
        pay_min_period: 'year',
        pay_min_annual_cents: 20_000_000,
        pay_max_cents: 10_000_000,
        pay_max_period: 'year',
        pay_max_annual_cents: 10_000_000,
      }).success,
    ).toBe(false);

    // Local pay/powers delegation requires field_meta proof.
    expect(
      BOfficeSchema.safeParse({
        ...base,
        pay_set_by: 'town_board',
        field_meta: { ...base.field_meta, pay_set_by: proof },
      }).success,
    ).toBe(true);
    expect(BOfficeSchema.safeParse({ ...base, pay_set_by: 'town_board' }).success).toBe(false);
    expect(
      BOfficeSchema.safeParse({
        ...base,
        powers_set_by: 'council',
        field_meta: { ...base.field_meta, powers_set_by: proof },
      }).success,
    ).toBe(true);
    expect(BOfficeSchema.safeParse({ ...base, powers_set_by: 'council' }).success).toBe(false);
  });

  it('validates opening_basis not_set_by_law on BFilingTrackSchema', () => {
    const track = ROW_FIXTURES.filing_tracks;
    expect(
      BFilingTrackSchema.safeParse({
        ...track,
        opens_on: null,
        opening_basis: 'not_set_by_law',
        field_meta: { ...track.field_meta, opens_on: proof },
      }).success,
    ).toBe(true);
    // Rejects non-null opens_on when opening_basis is not_set_by_law.
    expect(
      BFilingTrackSchema.safeParse({
        ...track,
        opens_on: '2027-01-01',
        opening_basis: 'not_set_by_law',
      }).success,
    ).toBe(false);
    // Rejects not_set_by_law without proof in field_meta.opens_on or source_url.
    expect(
      BFilingTrackSchema.safeParse({
        ...track,
        opens_on: null,
        opening_basis: 'not_set_by_law',
        source_url: null,
        quote: null,
        confidence: 'low',
        field_meta: {},
      }).success,
    ).toBe(false);
  });
});
