import { BPersonSchema, personSlug } from '@citizenrun/shared';
import type { BFiling, BPerson, BResult } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { ConflictRowSchema } from '../../lib/conflicts.ts';
import { loadParties } from '../../lib/data-files.ts';
import type { PartiesFile } from '../../lib/data-files.ts';
import { partyName } from '../../lib/party.ts';
import { LEGISLATORS_URL } from '../../sources/congress.ts';
import { weballFile } from '../../sources/fec.ts';
import {
  executivePartyEvidence,
  knownPartyEvidence,
  legislatorPartyEvidence,
  municipalPartyEvidence,
  onePerFamily,
  partyCounts,
  partyEvidence,
  partyLabelRows,
  printedLabel,
  resolveParty,
  resultFamily,
  weballPartyEvidence,
} from './party.ts';
import type { FilingInput, PartyEvidence, PartyEvidenceInput } from './party.ts';

// Every person, id, office and list below is invented for these tests.
const NOW = new Date('2026-11-26T15:00:00.000Z');
const OFFICE = 'zz-state-house-district-7';
const OCD = 'ocd-person/00000000-0000-4000-8000-0000000000a1';
const MEDSL_URL = 'https://doi.org/10.7910/DVN/FIXTURE';
const LIST_URL = 'https://elections.example.gov/zz/candidates.csv';

let parties: PartiesFile;

beforeAll(async () => {
  parties = await loadParties();
});

function person(key: string, datasets: string[], party: string | null): BPerson {
  return BPersonSchema.parse({
    source_key: key,
    slug: personSlug('Fixture Ada Member', key),
    name: 'Fixture Ada Member',
    first_name: 'Ada',
    middle_name: null,
    last_name: 'Member',
    suffix: null,
    party,
    photo: null,
    website: null,
    roster_only: false,
    origin: { created_by: 'bundle', key, datasets },
  });
}

const MEMBER = person('bioguide:Z000009', ['congress-legislators'], 'democratic');
const LEGISLATOR = person(`openstates:${OCD}`, ['openstates'], 'republican');

function input(over: Partial<PartyEvidenceInput>): PartyEvidenceInput {
  return {
    person: LEGISLATOR,
    holdings: [{ officeKey: OFFICE, since: '2025-01-08' }],
    knownPerson: null,
    legislator: null,
    executive: [],
    weball: [],
    results: [],
    filings: [],
    parties,
    ...over,
  };
}

function result(over: Partial<BResult> & Pick<BResult, 'election_date' | 'candidates'>): BResult {
  return {
    source_key: `${OFFICE}|${over.election_date}|general|`,
    office_key: OFFICE,
    election_key: null,
    kind: 'general',
    party: null,
    turnout_class: 'presidential_general',
    total_votes: 1000,
    winner_votes: 600,
    margin_votes: 200,
    contested: true,
    yes_votes: null,
    no_votes: null,
    retained: null,
    certified: true,
    source_url: MEDSL_URL,
    checked_at: '2026-11-20T00:00:00.000Z',
    ...over,
  };
}

function filing(
  first: string,
  last: string,
  party: string | null,
  over: Partial<BFiling['raw']> = {},
): BFiling {
  const key = `zz-sos:${first}-${last}`.toLowerCase();
  return {
    source_key: key,
    filing_key: key,
    source: 'zz-sos',
    state: 'ZZ',
    election_kind: 'general',
    office_hint: OFFICE,
    raw: {
      name: `${first} ${last}`,
      first_name: first,
      middle_name: null,
      last_name: last,
      suffix: null,
      office_text: 'State House District 7',
      district_text: '7',
      jurisdiction_text: null,
      party,
      filed_on: '2026-03-01',
      status: 'filed',
      election_date: '2026-11-03',
      source_url: LIST_URL,
      ...over,
    },
  };
}

function filingInput(row: BFiling, labels: string[], checkedAt: string): FilingInput {
  return { row, labels, checkedAt };
}

describe('resolveParty', () => {
  it('two publishers agree', () => {
    const known = knownPartyEvidence(MEMBER, {
      state: 'ZZ',
      checkedAt: '2026-11-26T09:00:00.000Z',
      label: 'Democrat',
      parties,
    });
    const fec = weballPartyEvidence([{ candId: 'S6ZZ00009', party: 'DEM', cycle: 2026 }], {
      checkedAt: () => '2026-11-26T00:00:00.000Z',
      parties,
    });
    const found = partyEvidence(input({ person: MEMBER, knownPerson: known, weball: fec }));
    const resolved = resolveParty(MEMBER.source_key, found.evidence, NOW);
    expect(resolved.party).toBe('democratic');
    expect(resolved.meta).toMatchObject({
      confidence: 'high',
      source_url: LEGISLATORS_URL,
      quote: 'Z000009, party Democrat',
      second_source_url: weballFile(2026).url,
    });
    expect(resolved.meta?.conflict).toBeUndefined();
    expect(resolved.conflict).toBeNull();
  });

  it('one publisher twice is one source', () => {
    const csv = knownPartyEvidence(LEGISLATOR, {
      state: 'ZZ',
      checkedAt: '2026-11-26T09:00:00.000Z',
      label: null,
      parties,
    });
    const yaml = legislatorPartyEvidence(OCD, 'Republican', {
      state: 'ZZ',
      checkedAt: NOW.toISOString(),
      parties,
    });
    expect(csv?.family).toBe('openstates');
    expect(yaml?.family).toBe('openstates');
    const found = partyEvidence(input({ knownPerson: csv, legislator: yaml }));
    expect(found.evidence).toHaveLength(2);
    const resolved = resolveParty(LEGISLATOR.source_key, found.evidence, NOW);
    expect(resolved.party).toBe('republican');
    expect(resolved.meta?.confidence).toBe('medium');
    expect(resolved.meta?.second_source_url).toBeUndefined();
  });

  it('a party switch', () => {
    const yaml = legislatorPartyEvidence(OCD, 'Republican', {
      state: 'ZZ',
      checkedAt: '2026-06-01T00:00:00.000Z',
      parties,
    });
    const row = filing('Ada', 'Member', 'independent');
    const found = partyEvidence(
      input({
        legislator: yaml,
        filings: [filingInput(row, ['Republican', 'Unaffiliated'], '2026-11-20T12:00:00.000Z')],
      }),
    );
    const resolved = resolveParty(LEGISLATOR.source_key, found.evidence, NOW);
    expect(resolved.party).toBe('independent');
    expect(resolved.meta).toMatchObject({
      confidence: 'medium',
      source_url: LIST_URL,
      quote: 'zz-sos, party Unaffiliated',
    });
    expect(resolved.meta?.conflict).toEqual([
      {
        value: 'republican',
        source_url: 'https://github.com/openstates/people/tree/main/data/zz/legislature',
        quote: `${OCD}, party Republican`,
        checked_at: '2026-06-01T00:00:00.000Z',
      },
    ]);
    const conflict = ConflictRowSchema.parse(resolved.conflict);
    expect(conflict).toMatchObject({
      table: 'people',
      row_key: LEGISLATOR.source_key,
      field: 'party',
      chosen: { value: 'independent', source_url: LIST_URL },
    });
    expect(conflict.others.map((other) => other.value)).toEqual(['republican']);
    // Keys and ids only: the person's name is nowhere in the row.
    expect(JSON.stringify(conflict)).not.toMatch(/Ada|Member/);
  });

  it('an old result does not count', () => {
    const old = result({
      election_date: '2024-03-14',
      candidates: [{ name: 'ADA MEMBER', party: 'republican', votes: 600, winner: true }],
    });
    const found = partyEvidence(
      input({ holdings: [{ officeKey: OFFICE, since: '2025-01-08' }], results: [old] }),
    );
    expect(found.evidence).toEqual([]);
    expect(found.counts.result_too_old).toBe(1);
    expect(resolveParty(LEGISLATOR.source_key, found.evidence, NOW).party).toBeNull();
  });

  it('a result within 120 days of since counts, as the results family', () => {
    const recent = result({
      election_date: '2024-11-05',
      candidates: [
        { name: 'ADA MEMBER', party: 'republican', votes: 600, winner: true },
        { name: 'FIXTURE OTHER', party: 'democratic', votes: 400, winner: false },
      ],
    });
    const found = partyEvidence(input({ results: [recent] }));
    expect(found.evidence).toEqual([
      expect.objectContaining({
        family: 'results',
        partyKey: 'republican',
        sourceUrl: MEDSL_URL,
        quote: `${OFFICE}|2024-11-05|general|, party republican`,
      }),
    ]);
  });

  it('a minor party keeps its key', () => {
    const minor = result({
      election_date: '2024-11-05',
      candidates: [{ name: 'Ada Member', party: 'constitution', votes: 600, winner: true }],
    });
    const snapshots = [{ url: LIST_URL, labels: ['Constitution Party', 'Democratic'] }];
    const found = partyEvidence(input({ results: [minor] }));
    const resolved = resolveParty(LEGISLATOR.source_key, found.evidence, NOW);
    expect(resolved.party).toBe('constitution');
    const labels = partyLabelRows(found.evidence, snapshots, parties);
    expect(labels).toContainEqual({
      key: 'constitution',
      label: 'Constitution Party',
      source_url: LIST_URL,
      rank: 0,
    });
    // With no register name, the filings label names the key.
    expect(partyName('constitution', { names: {} }, labels)).toEqual({
      name: 'Constitution Party',
      source_url: LIST_URL,
    });
  });

  it('no evidence', () => {
    const director = person('irs990:990000009:ada member', ['irs990'], 'democratic');
    expect(
      knownPartyEvidence(director, {
        state: 'ZZ',
        checkedAt: NOW.toISOString(),
        label: null,
        parties,
      }),
    ).toBeNull();
    const found = partyEvidence(input({ person: director, holdings: [] }));
    expect(found.evidence).toEqual([]);
    expect(resolveParty(director.source_key, found.evidence, NOW)).toEqual({
      party: null,
      meta: null,
      conflict: null,
    });
  });

  it('a hyphenated surname matches its winner written with a space or a hyphen (D-1016)', () => {
    const hyphenated = { ...LEGISLATOR, name: 'Ada Member-Vale', last_name: 'Member-Vale' };
    for (const name of ['ADA MEMBER VALE', 'ADA MEMBER-VALE']) {
      const found = partyEvidence(
        input({
          person: hyphenated,
          results: [
            result({
              election_date: '2024-11-05',
              candidates: [{ name, party: 'republican', votes: 600, winner: true }],
            }),
          ],
        }),
      );
      expect({
        name,
        unmatched: found.counts.result_name_unmatched,
        n: found.evidence.length,
      }).toEqual({ name, unmatched: 0, n: 1 });
    }
  });

  it('a winner whose name does not match', () => {
    const other = result({
      election_date: '2024-11-05',
      candidates: [{ name: 'ADDIE MEMBER', party: 'republican', votes: 600, winner: true }],
    });
    const found = partyEvidence(input({ results: [other] }));
    expect(found.evidence).toEqual([]);
    expect(found.counts.result_name_unmatched).toBe(1);
  });
});

describe('partyEvidence', () => {
  it('a result needs the holder’s since', () => {
    const recent = result({
      election_date: '2024-11-05',
      candidates: [{ name: 'ADA MEMBER', party: 'republican', votes: 600, winner: true }],
    });
    const found = partyEvidence(
      input({ holdings: [{ officeKey: OFFICE, since: null }], results: [recent] }),
    );
    expect(found.evidence).toEqual([]);
    expect(found.counts.result_since_unknown).toBe(1);
  });

  it('reads only the newest certified general of the office', () => {
    const rows = [
      result({
        election_date: '2022-11-08',
        candidates: [{ name: 'ADA MEMBER', party: 'democratic', votes: 600, winner: true }],
      }),
      result({
        election_date: '2024-11-05',
        candidates: [{ name: 'ADA MEMBER', party: 'republican', votes: 600, winner: true }],
      }),
      result({
        election_date: '2026-03-03',
        kind: 'primary',
        party: 'republican',
        candidates: [{ name: 'ADA MEMBER', party: 'libertarian', votes: 600, winner: true }],
      }),
    ];
    const found = partyEvidence(
      input({ holdings: [{ officeKey: OFFICE, since: '2023-01-08' }], results: rows }),
    );
    expect(found.evidence.map((item) => item.partyKey)).toEqual(['republican']);
  });

  it('a filing near match is counted and dropped; a withdrawn or other office filing is not read', () => {
    const near = filing('Addie', 'Member', 'republican');
    const withdrawn = filing('Ada', 'Member', 'green', { status: 'withdrawn' });
    const elsewhere = { ...filing('Ada', 'Member', 'green'), office_hint: 'zz-state-senate-3' };
    const challenger = filing('Fixture', 'Other', 'democratic');
    const found = partyEvidence(
      input({
        filings: [near, withdrawn, elsewhere, challenger].map((row) =>
          filingInput(row, ['Green', 'Republican'], '2026-11-20T00:00:00.000Z'),
        ),
      }),
    );
    expect(found.evidence).toEqual([]);
    expect(found.counts.filing_name_unmatched).toBe(1);
  });

  it('FEC filings are not the state list', () => {
    const row = { ...filing('Ada', 'Member', 'republican'), source: 'fec' };
    const found = partyEvidence(
      input({ filings: [filingInput(row, [], '2026-11-20T00:00:00.000Z')] }),
    );
    expect(found.evidence).toEqual([]);
  });

  it('weball reads the newest cycle with a row, and UNK is no party', () => {
    const at = (cycle: number) => `${String(cycle)}-06-01T00:00:00.000Z`;
    expect(
      weballPartyEvidence(
        [
          { candId: 'H4ZZ00001', party: 'REP', cycle: 2024 },
          { candId: 'S6ZZ00001', party: 'DEM', cycle: 2026 },
        ],
        { checkedAt: at, parties },
      ).map((item) => [item.partyKey, item.sourceUrl, item.checkedAt]),
    ).toEqual([['democratic', weballFile(2026).url, '2026-06-01T00:00:00.000Z']]);
    expect(
      weballPartyEvidence([{ candId: 'S6ZZ00001', party: 'UNK', cycle: 2026 }], {
        checkedAt: at,
        parties,
      }),
    ).toEqual([]);
    expect(
      weballPartyEvidence([{ candId: 'S6ZZ00001', party: null, cycle: 2026 }], {
        checkedAt: at,
        parties,
      }),
    ).toEqual([]);
  });

  it('an executive file gives openstates evidence with its label', () => {
    expect(
      executivePartyEvidence(
        { id: OCD, party: 'Democratic' },
        { state: 'ZZ', checkedAt: NOW.toISOString(), parties },
      ),
    ).toEqual({
      family: 'openstates',
      partyKey: 'democratic',
      label: 'Democratic',
      sourceUrl: 'https://github.com/openstates/people/tree/main/data/zz/executive',
      quote: `${OCD}, party Democratic`,
      checkedAt: NOW.toISOString(),
      rank: 2,
    });
    expect(
      executivePartyEvidence(
        { id: OCD, party: null },
        { state: 'ZZ', checkedAt: NOW.toISOString(), parties },
      ),
    ).toBeNull();
  });

  it('keeps municipal and executive declarations in the same publisher family', () => {
    const opts = { state: 'ZZ', checkedAt: NOW.toISOString(), parties };
    const source = { id: OCD, party: 'Democratic' };
    const municipal = municipalPartyEvidence(source, opts);
    expect(municipal).toEqual({
      family: 'openstates',
      partyKey: 'democratic',
      label: source.party,
      sourceUrl: 'https://github.com/openstates/people/tree/main/data/zz/municipalities',
      quote: `${OCD}, party Democratic`,
      checkedAt: opts.checkedAt,
      rank: 2,
    });
    const executive = executivePartyEvidence(source, opts);
    if (municipal === null || executive === null) throw new Error('missing evidence');
    expect(onePerFamily([municipal, executive])).toHaveLength(1);
    for (const party of [null, 'Nonpartisan', '']) {
      expect(municipalPartyEvidence({ id: OCD, party }, opts)).toBeNull();
    }
  });

  it('a nonpartisan label is no evidence', () => {
    expect(
      legislatorPartyEvidence(OCD, 'Nonpartisan', {
        state: 'ZZ',
        checkedAt: NOW.toISOString(),
        parties,
      }),
    ).toBeNull();
  });
});

describe('helpers', () => {
  it('onePerFamily keeps the newest item of a family and value', () => {
    const base: PartyEvidence = {
      family: 'openstates',
      partyKey: 'republican',
      label: null,
      sourceUrl: 'https://data.openstates.org/people/current/zz.csv',
      quote: 'a',
      checkedAt: '2026-11-01T00:00:00.000Z',
      rank: 2,
    };
    const newer = {
      ...base,
      sourceUrl: 'https://github.com/openstates/people',
      checkedAt: NOW.toISOString(),
    };
    const other = { ...base, partyKey: 'democratic' };
    expect(onePerFamily([base, newer, other])).toEqual([other, newer]);
  });

  it('resultFamily tells MEDSL from a state export', () => {
    expect(resultFamily('https://doi.org/10.7910/DVN/FIXTURE')).toBe('results');
    expect(resultFamily('https://github.com/MEDSL/2024-elections-official')).toBe('results');
    expect(resultFamily('https://er.example.gov/results/2024.csv')).toBe('state');
  });

  it('printedLabel picks the label that normalises to the key', () => {
    expect(printedLabel('green', ['Republican', 'Green Party', 'Green'], parties)).toBe('Green');
    expect(printedLabel('constitution', ['Republican'], parties)).toBeNull();
  });

  it('partyCounts counts known, two sources, conflicts and unknown', () => {
    const meta = {
      source_url: LIST_URL,
      quote: 'q',
      confidence: 'high' as const,
      checked_at: NOW.toISOString(),
    };
      expect(
        partyCounts([
          { party: 'democratic', field_meta: { party: { ...meta, second_source_url: MEDSL_URL } } },
          {
            party: 'republican',
            field_meta: {
              party: {
                ...meta,
                confidence: 'medium',
                conflict: [
                  { value: 'green', source_url: null, quote: null, checked_at: NOW.toISOString() },
                ],
              },
            },
          },
          { party: null, field_meta: {} },
        ]),
      ).toEqual({ party_known: 2, party_two_sources: 1, party_conflict: 1, party_unknown: 1 });
    });

    it('looks back across runoffs, specials, and staggered-board elections', () => {
      const staggered = [
        result({
          election_date: '2022-11-08',
          candidates: [{ name: 'ADA MEMBER', party: 'democratic', votes: 600, winner: true }],
        }),
        result({
          election_date: '2024-11-05',
          candidates: [{ name: 'OTHER WINNER', party: 'republican', votes: 700, winner: true }],
        }),
      ];
      const found = partyEvidence(
        input({ holdings: [{ officeKey: OFFICE, since: '2023-01-08' }], results: staggered }),
      );
      expect(found.evidence.map((item) => item.partyKey)).toEqual(['democratic']);

      const runoff = result({
        election_date: '2024-12-03',
        kind: 'general_runoff',
        candidates: [{ name: 'ADA MEMBER', party: 'republican', votes: 500, winner: true }],
      });
      const runoffFound = partyEvidence(
        input({ holdings: [{ officeKey: OFFICE, since: '2025-01-08' }], results: [runoff] }),
      );
      expect(runoffFound.evidence.map((item) => item.partyKey)).toEqual(['republican']);
    });

    it('resolves party switches by the date the source speaks for rather than fetch time', () => {
      const olderResultRefetchedToday: PartyEvidence = {
        family: 'results',
        partyKey: 'democratic',
        label: null,
        sourceUrl: MEDSL_URL,
        quote: `${OFFICE}|2024-11-05|general|, party democratic`,
        checkedAt: '2026-12-20T00:00:00.000Z',
        effectiveDate: '2024-11-05',
        rank: 1,
      };
      const newerFilingFetchedEarlier: PartyEvidence = {
        family: 'state',
        partyKey: 'republican',
        label: 'Republican',
        sourceUrl: LIST_URL,
        quote: 'zz-sos, party Republican',
        checkedAt: '2026-12-10T00:00:00.000Z',
        effectiveDate: '2026-03-10',
        rank: 0,
      };
      const resolved = resolveParty(
        LEGISLATOR.source_key,
        [olderResultRefetchedToday, newerFilingFetchedEarlier],
        NOW,
      );
      expect(resolved.party).toBe('republican');
      expect(resolved.meta?.conflict?.map((c) => c.value)).toEqual(['democratic']);
    });
  });
