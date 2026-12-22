import { describe, expect, it } from 'vitest';
import { textKeys } from '../extract/grounding.ts';
import type {
  CorpusLawAnswer,
  CorpusLawClient,
  CorpusLawNode,
  CorpusLawText,
} from '../lib/fetch/recipes/corpus-law.ts';
import { captureLogger } from '../testing/capture-log.ts';
import {
  CHARTER_EMPTY_RECHECK_DAYS,
  CHARTER_MAX_CALLS,
  CHARTER_QUERIES,
  CHARTER_RECHECK_DAYS,
  CharterRecordSchema,
  charterCandidates,
  charterHitPriority,
  charterJurisdictions,
  charterOfficePatch,
  decideFields,
  dueCharters,
  groundCharterValue,
  hydrateCharters,
  isCharterHit,
  isCharterNode,
  matchCharterUnit,
  parseSearchHits,
  placeKey,
  recordsOfState,
  sentencesOf,
} from './corpus-charters.ts';
import type {
  CharterCandidate,
  CharterField,
  CharterOfficeTarget,
  CharterProof,
  CharterRecord,
  RelevanceDefaults,
} from './corpus-charters.ts';

// A `law.search` answer as Corpus Law wrote it on 2026-12-14 for the Los Angeles jurisdiction,
// cut to two results and their first sentences.
const RECORDED_SEARCH = `3 of 237 results for "number of members of the council" in CA-LA (hybrid):

1. Los Angeles Administrative Code § 2.7 — Quorums.
   Los Angeles · Los Angeles Administrative Code
   Sec. 2.7. Quorums. Two-thirds of the members of the Council shall constitute a quorum for the transaction of business.
   node_id: d2bba225-bc20-4f8a-8619-0056112b133c

2. Los Angeles City Charter § 244 — Quorum and Vote Necessary to Take Action.
   Los Angeles · Los Angeles City Charter
   Sec. 244. Quorum and Vote Necessary to Take Action. Two-thirds of the members of the Council shall constitute a quorum for the transaction of business.
   node_id: 32a9712f-a7a6-402d-9435-c5894d3f97fc
`;

// The `law.get_node` answer for that charter section (2026-12-14), cut to its first paragraph.
const RECORDED_NODE: CorpusLawNode = {
  nodeId: '32a9712f-a7a6-402d-9435-c5894d3f97fc',
  nodeType: 'section',
  citation: 'Los Angeles City Charter § 244',
  heading: 'Quorum and Vote Necessary to Take Action.',
  bodyText:
    'Sec. 244. Quorum and Vote Necessary to Take Action.\n\nTwo-thirds of the members of the Council shall constitute a quorum for the transaction of business.',
  status: 'in_effect',
  effectiveDate: null,
  jurisdiction: {
    id: 'cc6c1239-2d5c-4d90-9837-087654961e67',
    name: 'Los Angeles',
    level: 'municipal',
  },
  codeBody: {
    id: '6e2f1883-3c81-486f-aa32-d4fe6eae1660',
    name: 'Charter of the City of Los Angeles (2026 Rev. 9, current through legislation effective June 30, 2026)',
    abbreviation: 'Los Angeles City Charter',
  },
  breadcrumb: ['Title I', 'Article II', 'Part LEGISLATIVE BRANCH', '§ 244'],
  provenance: [
    {
      publisher:
        'City of Los Angeles, Charter and Codes (American Legal Publishing, codelibrary.amlegal.com)',
      officialUrl: 'https://codelibrary.amlegal.com/codes/los_angeles/latest/laac/0-0-0-658',
      fetchedAt: '2026-10-24T22:58:40.863Z',
    },
  ],
  asOf: { date: '2026-10-24T22:58:40.863Z', basis: 'stated' },
};

// A fixture charter section, written for these tests: it is no real charter's text.
const FIXTURE_BODY = [
  'Sec. 2.01. Composition; terms.',
  '',
  'The Council shall consist of seven (7) members elected by districts. The term of office of each council member shall be four years. No person shall serve more than two consecutive full terms as a council member. Council members shall serve part-time. The general municipal election for council members shall be held in each odd-numbered year. Each council member shall receive a salary of $12,000 per year. The Council shall have power to adopt zoning ordinances and to levy taxes on property. The Planning Commission shall consist of five members appointed by the Council. Members of the Library Commission shall serve four-year terms.',
].join('\n');

const FIXTURE_URL = 'https://codes.example.test/fixture-city/charter/2.01';
const AS_OF = '2026-10-24T22:58:40.863Z';
const NOW = new Date('2026-12-14T16:00:00.000Z');

function fixtureNode(overrides: Partial<CorpusLawNode> = {}): CorpusLawNode {
  return {
    nodeId: 'fixture-node-1',
    nodeType: 'section',
    citation: 'Fixture City Charter § 2.01',
    heading: 'Composition; terms.',
    bodyText: FIXTURE_BODY,
    status: 'in_effect',
    effectiveDate: null,
    jurisdiction: { id: 'fixture-jurisdiction', name: 'Fixture City', level: 'municipal' },
    codeBody: {
      id: 'fixture-body',
      name: 'Charter of Fixture City (fixture)',
      abbreviation: 'Fixture City Charter',
    },
    breadcrumb: [],
    provenance: [{ publisher: 'Fixture publisher', officialUrl: FIXTURE_URL, fetchedAt: AS_OF }],
    asOf: { date: AS_OF, basis: 'stated' },
    ...overrides,
  };
}

function searchText(hits: readonly { citation: string; body: string; id: string }[]): string {
  const lines = [`${String(hits.length)} of ${String(hits.length)} results (hybrid):`, ''];
  hits.forEach((hit, i) => {
    lines.push(
      `${String(i + 1)}. ${hit.citation} — Fixture heading.`,
      `   Fixture City · ${hit.body}`,
      `   ${FIXTURE_BODY.replace(/\s+/g, ' ')}`,
      `   node_id: ${hit.id}`,
      '',
    );
  });
  return lines.join('\n');
}

const CHARTER_HITS = searchText([
  { citation: 'Fixture City Charter § 2.01', body: 'Fixture City Charter', id: 'fixture-node-1' },
  { citation: 'Fixture City Code § 1.1', body: 'Fixture City Code', id: 'fixture-node-2' },
]);
const NO_CHARTER_HITS = searchText([
  { citation: 'Fixture City Code § 1.1', body: 'Fixture City Code', id: 'fixture-node-2' },
]);

const RELEVANCE: RelevanceDefaults = { 'city-council': { 'zoning-land-use': 3 } };

type Call = { tool: 'search' | 'node'; arg: string };

/** A Corpus Law client that answers from fixtures and records every call; it never fetches. */
function fakeClient(opts: {
  search: (jurisdiction: string, n: number) => CorpusLawAnswer<CorpusLawText>;
  node?: (id: string) => CorpusLawAnswer<CorpusLawNode>;
}): { client: CorpusLawClient; calls: Call[] } {
  const calls: Call[] = [];
  const client: CorpusLawClient = {
    listCoverage: () => Promise.reject(new Error('the pass reads no coverage listing')),
    search(args) {
      calls.push({ tool: 'search', arg: args.jurisdiction ?? '' });
      return Promise.resolve(opts.search(args.jurisdiction ?? '', calls.length));
    },
    getNode(id) {
      calls.push({ tool: 'node', arg: id });
      return Promise.resolve(
        opts.node === undefined
          ? { kind: 'ok', value: fixtureNode(), readAt: NOW.toISOString() }
          : opts.node(id),
      );
    },
  };
  return { client, calls };
}

const ok = (text: string): CorpusLawAnswer<CorpusLawText> => ({
  kind: 'ok',
  value: { text, json: null },
  readAt: NOW.toISOString(),
});

function proof(overrides: Partial<CharterProof> = {}): CharterProof {
  return {
    source_url: FIXTURE_URL,
    quote: 'The Council shall consist of seven (7) members elected by districts.',
    citation: 'Fixture City Charter § 2.01',
    node_id: 'fixture-node-1',
    as_of: AS_OF,
    as_of_basis: 'stated',
    ...overrides,
  };
}

function hydratedRecord(overrides: Partial<CharterRecord> = {}): CharterRecord {
  return CharterRecordSchema.parse({
    state: 'DE',
    jurisdiction: 'DE-DOVER',
    status: 'hydrated',
    read_at: NOW.toISOString(),
    calls: 5,
    jurisdiction_name: 'Fixture City',
    level: 'municipal',
    office_type: 'city-council',
    code_body: 'Charter of Fixture City (fixture)',
    fields: {
      body_size: { value: 7, ...proof() },
      arrangement: { value: 'by_district', ...proof() },
      term_years: {
        value: 4,
        ...proof({
          quote: 'The term of office of each council member shall be four years.',
        }),
      },
      term_limit_terms: {
        value: 2,
        ...proof({
          quote: 'No person shall serve more than two consecutive full terms as a council member.',
        }),
      },
      election_cycle: null,
      full_time: {
        value: false,
        ...proof({ quote: 'Council members shall serve part-time.' }),
      },
      pay: {
        value: { kind: 'salary', amount_cents: 1_200_000, period: 'year' },
        ...proof({ quote: 'Each council member shall receive a salary of $12,000 per year.' }),
      },
    },
    powers: [],
    dropped: { no_official_url: 0, not_grounded: 0, value_not_in_quote: 0, conflict: 0 },
    ...overrides,
  });
}

function placeholderOffice(overrides: Partial<CharterOfficeTarget> = {}): CharterOfficeTarget {
  return {
    office_type_id: 'city-council',
    placeholder: true,
    seats: 1,
    body_size: null,
    term_years: null,
    term_limit_terms: null,
    full_time: null,
    pay_kind: null,
    pay_amount_cents: null,
    pay_period: null,
    pay_annual_cents: null,
    field_meta: {},
    ...overrides,
  };
}

describe('the charter list', () => {
  it('holds the 767 mapped charters and scopes by state', () => {
    expect(charterJurisdictions('all')).toHaveLength(767);
    expect(charterJurisdictions(new Set(['DE'])).map((j) => j.code)).toEqual([
      'DE-DOVER',
      'DE-MILFORD',
      'DE-NEWARK',
      'DE-WILMINGTON',
    ]);
    expect(charterJurisdictions(new Set(['AR', 'DC']))).toEqual([]);
  });

  it('is due when never read, or read CHARTER_RECHECK_DAYS ago, oldest first', () => {
    const at = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
    const previous = [
      hydratedRecord({ jurisdiction: 'DE-DOVER', read_at: at(CHARTER_RECHECK_DAYS + 5) }),
      hydratedRecord({ jurisdiction: 'DE-MILFORD', read_at: at(10) }),
      hydratedRecord({ jurisdiction: 'DE-NEWARK', read_at: at(CHARTER_RECHECK_DAYS + 50) }),
    ];
    expect(dueCharters(new Set(['DE']), previous, NOW).map((j) => j.code)).toEqual([
      'DE-WILMINGTON',
      'DE-NEWARK',
      'DE-DOVER',
    ]);
  });

  it('rechecks hydrated records stuck with level=null after CHARTER_EMPTY_RECHECK_DAYS', () => {
    const at = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
    const previous = [
      hydratedRecord({
        jurisdiction: 'DE-DOVER',
        level: null,
        office_type: null,
        read_at: at(CHARTER_EMPTY_RECHECK_DAYS + 1),
      }),
      hydratedRecord({
        jurisdiction: 'DE-MILFORD',
        level: null,
        office_type: null,
        read_at: at(CHARTER_EMPTY_RECHECK_DAYS - 5),
      }),
      hydratedRecord({
        jurisdiction: 'DE-NEWARK',
        read_at: at(CHARTER_EMPTY_RECHECK_DAYS + 10),
      }),
      hydratedRecord({
        jurisdiction: 'DE-WILMINGTON',
        read_at: at(10),
      }),
    ];
    expect(dueCharters(new Set(['DE']), previous, NOW).map((j) => j.code)).toEqual(['DE-DOVER']);
  });
});

describe('search answers', () => {
  it('reads each result of a recorded answer and tells a charter section from a code section', () => {
    const hits = parseSearchHits(RECORDED_SEARCH);
    expect(hits).toHaveLength(2);
    expect(hits[1]).toEqual({
      citation: 'Los Angeles City Charter § 244',
      heading: 'Quorum and Vote Necessary to Take Action.',
      jurisdictionName: 'Los Angeles',
      codeBody: 'Los Angeles City Charter',
      text: 'Sec. 244. Quorum and Vote Necessary to Take Action. Two-thirds of the members of the Council shall constitute a quorum for the transaction of business.',
      nodeId: '32a9712f-a7a6-402d-9435-c5894d3f97fc',
    });
    expect(hits.map(isCharterHit)).toEqual([false, true]);
  });

  it('skips a result with no node id and reads an empty answer as no result', () => {
    expect(parseSearchHits('1. A § 1 — B.\n   X · Y Charter\n   text\n')).toEqual([]);
    expect(parseSearchHits('0 of 0 results (hybrid):\n')).toEqual([]);
  });
});

describe('what a charter section states', () => {
  it('splits sentences as exact slices, never after an abbreviation', () => {
    const sentences = sentencesOf(FIXTURE_BODY);
    expect(sentences[0]).toBe('Sec. 2.01.');
    expect(sentences[1]).toBe('Composition; terms.');
    for (const sentence of sentences) {
      expect(FIXTURE_BODY).toContain(sentence);
    }
  });

  it('reads the body size, arrangement, term, limit, cycle, part-time, pay and powers', () => {
    const found = charterCandidates(FIXTURE_BODY, 'municipal');
    const by = (field: CharterCandidate['field']) => found.filter((c) => c.field === field);
    expect(by('body_size').map((c) => c.value)).toEqual([7]);
    expect(by('arrangement').map((c) => c.value)).toEqual(['by_district']);
    expect(by('term_years').map((c) => c.value)).toEqual([4]);
    expect(by('term_limit_terms').map((c) => c.value)).toEqual([2]);
    expect(by('election_cycle').map((c) => c.value)).toEqual([{ parity: 'odd' }]);
    expect(by('full_time').map((c) => c.value)).toEqual([false]);
    expect(by('pay').map((c) => c.value)).toEqual([
      { kind: 'salary', amount_cents: 1_200_000, period: 'year' },
    ]);
    expect(by('power').map((c) => c.value)).toEqual(['zoning-land-use', 'property-tax-levy']);
    // The planning commission's five appointed members and the library board's terms are not
    // the council's.
    expect(found.some((c) => c.value === 5)).toBe(false);
    expect(by('term_years')[0]?.quote).toBe(
      'The term of office of each council member shall be four years.',
    );
  });

  it('states nothing for an appointed body, a transition, or the mayor', () => {
    const none = [
      'The Board of Supervisors shall consist of five members appointed by the Governor.',
      'Council members elected in 2027 shall serve two-year terms.',
      'The Mayor shall serve no more than two terms.',
      'The Mayor and each council member shall receive a salary of $500 per month.',
      'Each council member shall receive compensation not to exceed $1,000 per month.',
      'Each council member shall receive $100 per meeting and $50 per month.',
      'The Neighborhood Council shall consist of nine members.',
    ];
    for (const sentence of none) {
      expect(charterCandidates(sentence, 'municipal')).toEqual([]);
    }
  });

  it('reads how members are elected from a sentence that elects them, never from the mayor', () => {
    const mixed =
      'The four district council members shall be elected by the voters of their districts and the other three council members shall be elected at large.';
    expect(charterCandidates(mixed, 'municipal').map((c) => [c.field, c.value])).toEqual([
      ['arrangement', 'mixed'],
    ]);
    expect(
      charterCandidates(
        'The mayor shall be elected at large and the council members by districts.',
        'municipal',
      ),
    ).toEqual([]);
  });

  it('reads pay per meeting and a county board in a county charter', () => {
    expect(
      charterCandidates(
        'Each council member shall be paid $100 for each regular meeting attended.',
        'municipal',
      ),
    ).toEqual([
      {
        field: 'pay',
        value: { kind: 'per_meeting', amount_cents: 10_000, period: 'meeting' },
        quote: 'Each council member shall be paid $100 for each regular meeting attended.',
      },
    ]);
    const county = charterCandidates(
      'The Board of County Commissioners shall consist of five commissioners elected at large.',
      'county',
    );
    expect(county.map((c) => [c.field, c.value])).toEqual([
      ['body_size', 5],
      ['arrangement', 'at_large'],
    ]);
  });

  it('reads modern present-tense composition, hyphenated modifiers, compound counts, and broader term phrasings', () => {
    const cases: readonly [string, number | null, number | null][] = [
      [
        'The City Council consists of five (5) at-large members who serve four-year staggered terms.',
        5,
        4,
      ],
      ['City Council is composed of seven councilmembers elected for terms of four years.', 7, 4],
      [
        'The governing body of the City has nine (9) members serving a term of two (2) years.',
        9,
        2,
      ],
      ['There shall be a City Council of six (6) councilmembers.', 6, null],
      [
        'The legislative power of the City shall be vested in a Council of eleven (11) members.',
        11,
        null,
      ],
      ['The City shall be governed by a five-member City Council.', 5, null],
      ['The Board of Trustees consists of six trustees who hold office for four (4) years.', 6, 4],
      ['The Board of Mayor and Aldermen shall consist of a Mayor and six (6) Aldermen.', 6, null],
      ['The City Council shall consist of twenty-five (25) members.', 25, null],
      ['The regular term of the mayor and council members is four years.', null, 4],
      [
        'The Mayor shall serve a two-year term and Council members shall serve four-year terms.',
        null,
        4,
      ],
      ['Terms of council members shall be four (4) years.', null, 4],
    ];
    for (const [sentence, expectedSize, expectedTerm] of cases) {
      const found = charterCandidates(sentence, 'municipal');
      const size = found.find((c) => c.field === 'body_size')?.value ?? null;
      const term = found.find((c) => c.field === 'term_years')?.value ?? null;
      expect([size, term], sentence).toEqual([expectedSize, expectedTerm]);
    }

    // Strict safety rejections: mayor-included ambiguity, quorum, mismatched parens, residency, vacancy.
    const rejected = [
      'The City Council shall consist of seven (7) members, including the Mayor.',
      'The City Council shall consist of five members, one of whom shall be the Mayor.',
      'The City Council shall consist of twenty-five (5) members.',
      'Five members of the City Council shall constitute a quorum for the transaction of business.',
      'Each council member shall have been a resident of the city for at least two years preceding the election.',
      'A person appointed to fill a vacancy on the City Council shall serve the unexpired term of two years.',
      'The Charter Review Commission shall consist of nine members.',
    ];
    for (const sentence of rejected) {
      const found = charterCandidates(sentence, 'municipal');
      expect(
        found.filter((c) => c.field === 'body_size' || c.field === 'term_years'),
        sentence,
      ).toEqual([]);
    }
  });
});

describe('citation grounding', () => {
  const candidate: CharterCandidate = {
    field: 'body_size',
    value: 7,
    quote: 'The Council shall consist of seven (7) members elected by districts.',
  };

  it('cites the official source, the section and the date Corpus Law states', () => {
    const node = fixtureNode();
    expect(groundCharterValue(candidate, node, textKeys(FIXTURE_BODY))).toEqual({
      kept: true,
      proof: {
        source_url: FIXTURE_URL,
        quote: candidate.quote,
        citation: 'Fixture City Charter § 2.01',
        node_id: 'fixture-node-1',
        as_of: AS_OF,
        as_of_basis: 'stated',
      },
    });
  });

  it('drops a quote the section does not hold', () => {
    const tampered = { ...candidate, quote: 'The Council shall consist of nine members.' };
    expect(
      groundCharterValue({ ...tampered, value: 9 }, fixtureNode(), textKeys(FIXTURE_BODY)),
    ).toEqual({ kept: false, reason: 'not_grounded' });
  });

  it('drops a value its quote does not state', () => {
    expect(
      groundCharterValue({ ...candidate, value: 9 }, fixtureNode(), textKeys(FIXTURE_BODY)),
    ).toEqual({ kept: false, reason: 'value_not_in_quote' });
  });

  it('drops a value whose section names no https source', () => {
    const node = fixtureNode({
      provenance: [
        { publisher: 'Fixture', officialUrl: 'http://codes.example.test/x', fetchedAt: null },
      ],
    });
    expect(groundCharterValue(candidate, node, textKeys(FIXTURE_BODY))).toEqual({
      kept: false,
      reason: 'no_official_url',
    });
  });

  it('grounds against the recorded charter node and cites its publisher page', () => {
    const quote =
      'Two-thirds of the members of the Council shall constitute a quorum for the transaction of business.';
    const grounded = groundCharterValue(
      { field: 'power', value: 'zoning-land-use', quote },
      RECORDED_NODE,
      textKeys(RECORDED_NODE.bodyText ?? ''),
    );
    // The quote is in the section, but it states no zoning power.
    expect(grounded).toEqual({ kept: false, reason: 'value_not_in_quote' });
  });

  it('leaves a field two sections state differently unknown', () => {
    const dropped = { no_official_url: 0, not_grounded: 0, value_not_in_quote: 0, conflict: 0 };
    const fields = decideFields(
      new Map<CharterField, { value: unknown; proof: CharterProof }[]>([
        [
          'term_years',
          [
            { value: 4, proof: proof() },
            { value: 2, proof: proof({ node_id: 'fixture-node-3' }) },
          ],
        ],
        [
          'body_size',
          [
            { value: 7, proof: proof() },
            { value: 7, proof: proof() },
          ],
        ],
      ]),
      dropped,
    );
    expect(fields.term_years).toBeNull();
    expect(fields.body_size?.value).toBe(7);
    expect(dropped.conflict).toBe(1);
  });
});

describe('the paced pass', () => {
  it('hydrates a charter from its searches and its section, and records charters it cannot find', async () => {
    const { log } = captureLogger();
    const other = hydratedRecord({ state: 'WI', jurisdiction: 'WI-RACINE' });
    const { client, calls } = fakeClient({
      search: (jurisdiction) => ok(jurisdiction === 'DE-DOVER' ? CHARTER_HITS : NO_CHARTER_HITS),
    });
    const result = await hydrateCharters({
      client,
      states: new Set(['DE']),
      previous: [other],
      now: NOW,
      relevance: RELEVANCE,
      log,
    });
    expect(result.stopped).toBeNull();
    // Four searches a charter, and the one charter section read in full; the code section never.
    expect(calls.filter((c) => c.tool === 'node')).toEqual([
      { tool: 'node', arg: 'fixture-node-1' },
    ]);
    expect(result.counts).toEqual({
      due: 4,
      read: 4,
      hydrated: 1,
      no_charter: 3,
      skipped_failed: 0,
      calls: 4 * CHARTER_QUERIES.length + 1,
    });
    const dover = result.records.find((r) => r.jurisdiction === 'DE-DOVER');
    expect(dover).toMatchObject({
      status: 'hydrated',
      jurisdiction_name: 'Fixture City',
      level: 'municipal',
      office_type: 'city-council',
      code_body: 'Charter of Fixture City (fixture)',
    });
    expect(dover?.fields.body_size).toEqual({
      value: 7,
      ...proof(),
    });
    expect(dover?.fields.term_years?.value).toBe(4);
    expect(dover?.fields.term_limit_terms?.value).toBe(2);
    expect(dover?.fields.election_cycle?.value).toEqual({ parity: 'odd' });
    expect(dover?.fields.full_time?.value).toBe(false);
    expect(dover?.fields.pay?.value).toEqual({
      kind: 'salary',
      amount_cents: 1_200_000,
      period: 'year',
    });
    // Only powers the office type has a national default for, at that relevance.
    expect(dover?.powers.map((p) => [p.power, p.relevance])).toEqual([['zoning-land-use', 3]]);
    expect(result.records.find((r) => r.jurisdiction === 'DE-MILFORD')?.status).toBe('no_charter');
    // Every record parses as the stage file's row; the other state's record is kept.
    for (const record of result.records) {
      expect(CharterRecordSchema.parse(record)).toEqual(record);
    }
    expect(result.records.map((r) => r.jurisdiction)).toEqual([
      'DE-DOVER',
      'DE-MILFORD',
      'DE-NEWARK',
      'DE-WILMINGTON',
      'WI-RACINE',
    ]);
    expect(recordsOfState(result.records, 'WI')).toEqual([other]);
  });

  it('stops at its first call and keeps every record without the key', async () => {
    const { log } = captureLogger();
    const previous = [hydratedRecord()];
    const { client, calls } = fakeClient({ search: () => ({ kind: 'no_key' }) });
    const result = await hydrateCharters({
      client,
      states: 'all',
      previous,
      now: NOW,
      relevance: RELEVANCE,
      log,
    });
    expect(result.stopped).toBe('no_key');
    expect(result.records).toEqual(previous);
    expect(calls).toHaveLength(1);
    expect(result.counts.read).toBe(0);
  });

  it('starts no charter its budget cannot finish', async () => {
    const { log } = captureLogger();
    const { client, calls } = fakeClient({ search: () => ok(NO_CHARTER_HITS) });
    const result = await hydrateCharters({
      client,
      states: new Set(['DE']),
      previous: [],
      now: NOW,
      maxCalls: CHARTER_MAX_CALLS * 2 + 1,
      relevance: RELEVANCE,
      log,
    });
    expect(result.stopped).toBe('budget');
    expect(result.counts.read).toBe(3);
    expect(calls).toHaveLength(3 * CHARTER_QUERIES.length);
  });

  it('stops at the month cap, keeping what it read, and skips a charter whose search failed', async () => {
    const { log } = captureLogger();
    const previous = [
      hydratedRecord({ jurisdiction: 'DE-MILFORD', read_at: AS_OF.replace('2026', '2024') }),
    ];
    const { client } = fakeClient({
      search: (jurisdiction, n) => {
        if (jurisdiction === 'DE-NEWARK') {
          return { kind: 'refused', code: null, reason: 'tool_error' };
        }
        return n > 3 * CHARTER_QUERIES.length
          ? { kind: 'cap', calls: 900, cap: 900 }
          : ok(NO_CHARTER_HITS);
      },
    });
    const result = await hydrateCharters({
      client,
      states: new Set(['DE']),
      previous,
      now: NOW,
      relevance: RELEVANCE,
      log,
    });
    expect(result.stopped).toBe('cap');
    expect(result.counts.skipped_failed).toBe(1);
    // DOVER and WILMINGTON were read before the cap; MILFORD's earlier record is kept.
    expect(result.records.map((r) => [r.jurisdiction, r.status])).toEqual([
      ['DE-DOVER', 'no_charter'],
      ['DE-MILFORD', 'hydrated'],
      ['DE-WILMINGTON', 'no_charter'],
    ]);
  });

  it('reads nothing from a repealed section or a section outside the charter', async () => {
    const { log } = captureLogger();
    const { client } = fakeClient({
      search: (jurisdiction) => ok(jurisdiction === 'DE-DOVER' ? CHARTER_HITS : NO_CHARTER_HITS),
      node: () => ({
        kind: 'ok',
        value: fixtureNode({ status: 'repealed' }),
        readAt: NOW.toISOString(),
      }),
    });
    const result = await hydrateCharters({
      client,
      states: new Set(['DE']),
      previous: [],
      now: NOW,
      relevance: RELEVANCE,
      log,
    });
    const dover = result.records.find((r) => r.jurisdiction === 'DE-DOVER');
    expect(dover?.status).toBe('hydrated');
    expect(dover?.level).toBeNull();
    expect(Object.values(dover?.fields ?? {}).every((v) => v === null)).toBe(true);
  });

  it('fetches truncated composition-heading hits and keeps charter nodes embedded in a municipal code', async () => {
    const { log } = captureLogger();
    const truncatedSearch = [
      '2 of 2 results (hybrid):',
      '',
      '1. Fixture City Charter § 2.01 — Composition; Number and Term of Council.',
      '   Fixture City · Fixture City Charter',
      '   Sec. 2.01. Composition; Number and Term of Council. (a) General provisions...',
      '   node_id: truncated-comp-node',
      '',
      '2. Fixture City Charter § 2.10 — Quorum and Vote Necessary to Take Action.',
      '   Fixture City · Fixture City Charter',
      '   Sec. 2.10. Two-thirds of the Council shall constitute a quorum.',
      '   node_id: quorum-node',
      '',
    ].join('\n');
    const embeddedNode = fixtureNode({
      nodeId: 'truncated-comp-node',
      citation: 'Fixture City Charter § 2.01',
      codeBody: {
        id: 'code-body',
        name: 'Code of Ordinances of Fixture City',
        abbreviation: 'Fixture City Code',
      },
      breadcrumb: ['Part I - CHARTER', 'Article II - The Council'],
      jurisdiction: { id: 'fix', name: 'Fixture City', level: 'city' },
    });
    expect(isCharterNode(embeddedNode)).toBe(true);
    const [compHit, quorumHit] = parseSearchHits(truncatedSearch);
    expect(compHit).toBeDefined();
    expect(quorumHit).toBeDefined();
    if (compHit !== undefined) expect(charterHitPriority(compHit)).toBe(1);
    if (quorumHit !== undefined) expect(charterHitPriority(quorumHit)).toBe(0);

    const { client, calls } = fakeClient({
      search: (jurisdiction) => ok(jurisdiction === 'DE-DOVER' ? truncatedSearch : NO_CHARTER_HITS),
      node: () => ({ kind: 'ok', value: embeddedNode, readAt: NOW.toISOString() }),
    });
    const result = await hydrateCharters({
      client,
      states: new Set(['DE']),
      previous: [],
      now: NOW,
      relevance: RELEVANCE,
      log,
    });
    // Reads the truncated composition node and skips the quorum-only node.
    expect(calls.filter((c) => c.tool === 'node')).toEqual([
      { tool: 'node', arg: 'truncated-comp-node' },
    ]);
    const dover = result.records.find((r) => r.jurisdiction === 'DE-DOVER');
    expect(dover?.level).toBe('municipal');
    expect(dover?.fields.body_size?.value).toBe(7);
    expect(dover?.fields.term_years?.value).toBe(4);
  });
});

describe('the unit of a charter', () => {
  const units = [
    { key: 'u-la', name: 'Los Angeles city', kind: 'city' as const },
    { key: 'u-lac', name: 'Los Angeles County', kind: 'county' as const },
    { key: 'u-stl', name: 'St. Louis city', kind: 'city' as const },
    { key: 'u-x1', name: 'Fairview city', kind: 'city' as const },
    { key: 'u-x2', name: 'Fairview town', kind: 'city' as const },
  ];
  const named = (name: string, level: 'municipal' | 'county') =>
    hydratedRecord({ jurisdiction_name: name, level });

  it('keys place names without their legal kind', () => {
    expect(placeKey('City of St. Louis')).toBe(placeKey('St. Louis city'));
    expect(placeKey('City and County of Denver')).toBe('denver');
    expect(placeKey('Montgomery County')).toBe('montgomery');
    expect(placeKey('Saint Paul')).toBe(placeKey('St. Paul city'));
    expect(placeKey('Lexington-Fayette urban county government')).toBe('lexingtonfayette');
    expect(placeKey('Austin, TX')).toBe('austin');
  });

  it('matches exactly one unit of the right kind and never guesses', () => {
    const withTownship = [
      ...units,
      { key: 'u-roch-city', name: 'Rochester city', kind: 'city' as const },
      { key: 'u-roch-town', name: 'Rochester town', kind: 'township' as const },
    ];
    expect(matchCharterUnit(named('Los Angeles', 'municipal'), units)).toEqual({
      kind: 'matched',
      unitKey: 'u-la',
    });
    expect(matchCharterUnit(named('Los Angeles County', 'county'), units)).toEqual({
      kind: 'matched',
      unitKey: 'u-lac',
    });
    expect(matchCharterUnit(named('City of St. Louis', 'municipal'), units)).toEqual({
      kind: 'matched',
      unitKey: 'u-stl',
    });
    // Disambiguates city vs township when code_body names the city charter of that place.
    expect(
      matchCharterUnit(
        hydratedRecord({
          jurisdiction_name: 'Rochester',
          code_body: 'Charter of the City of Rochester',
          level: 'municipal',
        }),
        withTownship,
      ),
    ).toEqual({
      kind: 'matched',
      unitKey: 'u-roch-city',
    });
    // Still ambiguous when two units share kind='city' and jurisdiction_name is bare.
    expect(matchCharterUnit(named('Fairview', 'municipal'), units)).toEqual({
      kind: 'unmatched',
      reason: 'ambiguous',
    });
    expect(matchCharterUnit(named('Springfield', 'municipal'), units)).toEqual({
      kind: 'unmatched',
      reason: 'no_unit',
    });
    expect(matchCharterUnit(hydratedRecord({ jurisdiction_name: null }), units)).toEqual({
      kind: 'unmatched',
      reason: 'no_name',
    });
  });
});

describe('placeholder replacement', () => {
  it('replaces a placeholder office when the charter states the body size, with every proof', () => {
    const patch = charterOfficePatch(placeholderOffice(), hydratedRecord());
    expect(patch.action).toBe('replace');
    if (patch.action !== 'replace') return;
    expect(patch.set).toEqual({
      placeholder: false,
      seats: 7,
      body_size: 7,
      term_years: 4,
      term_limit_terms: 2,
      full_time: false,
      pay_kind: 'salary',
      pay_amount_cents: 1_200_000,
      pay_period: 'year',
      pay_annual_cents: 1_200_000,
    });
    expect(patch.field_meta.seats).toEqual({
      source_url: FIXTURE_URL,
      quote: 'The Council shall consist of seven (7) members elected by districts.',
      confidence: 'medium',
      checked_at: NOW.toISOString(),
      rule_citation: 'Fixture City Charter § 2.01',
    });
    expect(patch.field_meta.pay_annual_cents?.quote).toBe(
      'Each council member shall receive a salary of $12,000 per year.',
    );
    expect(Object.keys(patch.field_meta).sort()).toEqual(
      Object.keys(patch.set)
        .filter((k) => k !== 'placeholder')
        .sort(),
    );
  });

  it('keeps a placeholder when the charter does not state the body size', () => {
    const record = hydratedRecord();
    const fields = { ...record.fields, body_size: null };
    expect(charterOfficePatch(placeholderOffice(), { ...record, fields })).toEqual({
      action: 'none',
      reason: 'no_body_size',
      conflicts: [],
    });
  });

  it('leaves an office of another type, and a charter not hydrated, alone', () => {
    expect(
      charterOfficePatch(placeholderOffice({ office_type_id: 'mayor' }), hydratedRecord()),
    ).toMatchObject({ action: 'none', reason: 'office_type' });
    expect(
      charterOfficePatch(
        placeholderOffice(),
        hydratedRecord({ status: 'no_charter', office_type: null }),
      ),
    ).toMatchObject({ action: 'none', reason: 'not_hydrated' });
  });

  it('fills only the nulls of a cited office, never its seats, and lists a different value', () => {
    const office = placeholderOffice({
      placeholder: false,
      seats: 1,
      body_size: 7,
      term_years: 2,
      field_meta: {
        term_years: {
          source_url: 'https://www.example.test/statute',
          quote: 'two years',
          confidence: 'medium',
          checked_at: AS_OF,
        },
      },
    });
    const patch = charterOfficePatch(office, hydratedRecord());
    expect(patch.action).toBe('fill');
    if (patch.action !== 'fill') return;
    expect(patch.set).toEqual({
      term_limit_terms: 2,
      full_time: false,
      pay_kind: 'salary',
      pay_amount_cents: 1_200_000,
      pay_period: 'year',
      pay_annual_cents: 1_200_000,
    });
    expect(patch.conflicts).toEqual([{ column: 'term_years', office_value: 2, charter_value: 4 }]);
  });

  it('gives monthly pay an annual amount and pay per meeting none', () => {
    const record = hydratedRecord();
    const monthly = {
      ...record.fields,
      pay: {
        value: { kind: 'salary' as const, amount_cents: 50_000, period: 'month' as const },
        ...proof({ quote: 'Each council member shall receive a salary of $500 per month.' }),
      },
    };
    const patch = charterOfficePatch(placeholderOffice(), { ...record, fields: monthly });
    expect(patch.action === 'replace' && patch.set.pay_annual_cents).toBe(600_000);
    const perMeeting = {
      ...record.fields,
      pay: {
        value: { kind: 'per_meeting' as const, amount_cents: 10_000, period: 'meeting' as const },
        ...proof({ quote: 'Each council member shall be paid $100 for each regular meeting.' }),
      },
    };
    const meetingPatch = charterOfficePatch(placeholderOffice(), { ...record, fields: perMeeting });
    expect(meetingPatch.action === 'replace' && 'pay_annual_cents' in meetingPatch.set).toBe(false);
  });
});
