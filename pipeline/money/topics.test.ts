import { BEntityTopicLinkSchema, BIssueMoneyListSchema } from '@citizenrun/shared/kinds';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  ABOUT_QUOTE,
  ABOUT_SHA,
  ABOUT_URL,
  cmCommittees,
  fixtureBlocks,
  fixtureCommittees,
  fixtureDecisionFile,
  fixtureDecisions,
} from './topics-testing.ts';
import {
  applyTopicDecisions,
  containsWords,
  listableKind,
  normaliseWords,
  scanCommittees,
  scanNames,
  topicLabelChanges,
  topicLinesQueueOpen,
} from './topics.ts';
import type {
  BEntityTopicLink,
  BIssueMoneyList,
  Grounding,
  TopicBuildInput,
  TopicCommittee,
  TopicDecision,
} from './topics.ts';

// Real rows of M14's saved cm26 excerpt.
const AIPAC_PAC = 'C00797670';
const NORPAC = 'C00247403';
const JSTREETPAC = 'C00441949';
const SEIU_COPE = 'C00004036';
// Made-up rows in the cm layout (zz-cm-names.txt) and made-up topic committees (zz-committees.json).
const SHIELD_AI = 'C99999401';
const ZIONS_PAC = 'C99999402';
const COALITION_PAC = 'C99999403';
const PARTY = 'C99999411';
const CANDIDATE = 'C99999412';
const LEADERSHIP = 'C99999413';
const PLATFORM = 'C99999414';
const CONNECTED_ISRAEL = 'C99999415';
const PRO_ISRAEL = 'C99999416';
const HOUSING_AUTHORITY = 'C99999417';
const OWN_WORDS = 'C99999418';
const CONNECTED = 'C99999419';

const ISSUE = 'defund-israel';
const NOW = '2026-12-04T12:00:00.000Z';
const TODAY = '2026-12-04';

const { blocks: BLOCKS, identityTerms: IDENTITY } = fixtureBlocks();
const FIXTURES = fixtureCommittees();
const CM = await cmCommittees();
const ALL = new Map<string, TopicCommittee>([...CM, ...FIXTURES]);

function committee(id: string): TopicCommittee {
  const found = ALL.get(id);
  if (found === undefined) {
    throw new Error(`no fixture committee ${id}`);
  }
  return found;
}

const scan = (...ids: string[]) => scanCommittees(BLOCKS, ids.map(committee), IDENTITY);

const grounded = (status: Grounding['status'] = 'grounded'): Grounding => ({
  status,
  newCopySha256: null,
});

/** The decisions applied to the scan of `ids`, with every fixture committee known. */
function apply(
  ids: readonly string[],
  over: Partial<TopicBuildInput> = {},
): ReturnType<typeof applyTopicDecisions> {
  return applyTopicDecisions({
    blocks: BLOCKS,
    hits: scanCommittees(BLOCKS, ids.map(committee), IDENTITY).hits,
    decisions: new Map(),
    committees: ALL,
    groundings: new Map(),
    rechecks: new Map(),
    previousLinks: [],
    previousQueues: [],
    identityTerms: IDENTITY,
    issueIds: BLOCKS.map((b) => b.issueId),
    now: NOW,
    ...over,
  });
}

const queueOf = (build: ReturnType<typeof applyTopicDecisions>, issueId = ISSUE) =>
  build.queues.find((q) => q.issue_id === issueId);
const listOf = (build: ReturnType<typeof applyTopicDecisions>, issueId = ISSUE) =>
  build.lists.find((l) => l.issue_id === issueId);

describe('whole words', () => {
  it('a term inside a longer word never matches; a hyphen and an apostrophe are boundaries', () => {
    expect(normaliseWords("Pro-Israel  Workers' PAC")).toEqual(['PRO', 'ISRAEL', 'WORKERS', 'PAC']);
    expect(normaliseWords('')).toEqual([]);
    expect(normaliseWords('Café Zürich')).toEqual(['CAFE', 'ZURICH']);
    expect(containsWords('FIXTURE SHIELD AI (SAIPAC)', 'AIPAC')).toBe(false);
    expect(containsWords('FIXTURE ISRAELI AMERICAN PAC', 'ISRAEL')).toBe(false);
    expect(containsWords('FIXTURE ZIONS BANCORPORATION PAC', 'ZION')).toBe(false);
    expect(containsWords('PRO-ISRAEL AMERICA PAC', 'ISRAEL')).toBe(true);
    expect(containsWords('FIXTURE HOUSING AUTHORITY PAC', 'HOUSING AUTHORITY')).toBe(true);
    expect(containsWords('FIXTURE AUTHORITY HOUSING PAC', 'HOUSING AUTHORITY')).toBe(false);
    expect(containsWords('ANY NAME', '')).toBe(false);
  });

  it('the kinds money_gate_10 never lists are not listable', () => {
    expect(listableKind(committee(PARTY))).toBe(false);
    expect(listableKind(committee(CANDIDATE))).toBe(false);
    expect(listableKind(committee(LEADERSHIP))).toBe(false);
    expect(listableKind(committee(PLATFORM))).toBe(false);
    expect(listableKind(committee(PRO_ISRAEL))).toBe(true);
  });
});

describe('scanNames', () => {
  const housing = BLOCKS.find((b) => b.issueId === 'rent-housing');
  const israel = BLOCKS.find((b) => b.issueId === ISSUE);
  if (housing === undefined || israel === undefined) {
    throw new Error('the fixture blocks lack an issue');
  }

  it('finds whole-word terms in any of the names, in the block order', () => {
    expect(scanNames(['FIXTURE AIPAC FRIENDS', 'Fixture Israel Fund'], israel, IDENTITY)).toEqual({
      terms: ['ISRAEL', 'AIPAC'],
      exclusions: [],
      identityName: false,
    });
    expect(
      scanNames(['FIXTURE SHIELD AI (SAIPAC)', 'FIXTURE ISRAELI FUND'], israel, IDENTITY),
    ).toMatchObject({ terms: [] });
  });

  it('finds an exclusion as consecutive whole words', () => {
    expect(scanNames(['FIXTURE HOUSING AUTHORITY FUND'], housing, IDENTITY)).toMatchObject({
      terms: ['HOUSING'],
      exclusions: ['HOUSING AUTHORITY'],
    });
    expect(scanNames(['FIXTURE AUTHORITY ON HOUSING'], housing, IDENTITY).exclusions).toEqual([]);
  });

  it('flags an identity term matched or held in a name', () => {
    expect(scanNames(['FIXTURE JEWISH FUND'], israel, IDENTITY)).toMatchObject({
      terms: ['JEWISH'],
      identityName: true,
    });
    expect(scanNames(['FIXTURE ISRAELI HOUSING FUND'], housing, IDENTITY)).toMatchObject({
      terms: ['HOUSING'],
      identityName: true,
    });
    expect(scanNames([], housing, IDENTITY)).toEqual({
      terms: [],
      exclusions: [],
      identityName: false,
    });
  });
});

describe('scanCommittees', () => {
  it('SHIELD AI PAC is no AIPAC hit', () => {
    expect(committee(SHIELD_AI).nameAsFiled).toBe(
      'FIXTURE SHIELD AI POLITICAL ACTION COMMITTEE (SAIPAC)',
    );
    expect(scan(SHIELD_AI).hits).toEqual([]);
  });

  it("Zions Bancorporation's PAC is no hit on ZION or ISRAEL", () => {
    expect(scan(ZIONS_PAC).hits).toEqual([]);
  });

  it('the real excerpt rows hit only where a whole word matches', () => {
    expect(scan(NORPAC, JSTREETPAC).hits).toEqual([]);
    expect(scan(AIPAC_PAC).hits).toEqual([
      {
        issueId: ISSUE,
        committeeId: AIPAC_PAC,
        entityKey: `fec:${AIPAC_PAC}`,
        matches: [{ term: 'ISRAEL', in: 'name' }],
        labourRegistration: false,
        identityName: false,
        method: 'term_scan',
      },
    ]);
  });

  it('a candidate committee named Israel is skipped', () => {
    const result = scan(CANDIDATE);
    expect(result.hits).toEqual([]);
    expect(result.skippedKind).toBe(1);
    // No field can carry a person's or a candidate's name.
    expectTypeOf<keyof TopicCommittee>().toEqualTypeOf<
      | 'committeeId'
      | 'entityKey'
      | 'nameAsFiled'
      | 'spellings'
      | 'connectedOrgName'
      | 'connectedOrgSource'
      | 'committeeType'
      | 'designation'
      | 'orgType'
      | 'isPlatform'
    >();
  });

  it('the Republican Jewish Coalition PAC is queued as an identity name', () => {
    const { hits } = scan(COALITION_PAC);
    expect(hits).toEqual([
      expect.objectContaining({
        issueId: ISSUE,
        committeeId: COALITION_PAC,
        matches: [{ term: 'JEWISH', in: 'name' }],
        identityName: true,
        method: 'term_scan',
      }),
    ]);
    const build = apply([COALITION_PAC]);
    expect(build.links).toEqual([]);
    expect(queueOf(build)?.entries).toEqual([
      expect.objectContaining({
        fec_id: COALITION_PAC,
        reason: 'new_hit',
        identity_name: true,
        method: 'term_scan',
      }),
    ]);
  });

  it('a labour registration queues for wages and workers only', () => {
    expect(committee(SEIU_COPE).orgType).toBe('L');
    expect(containsWords(committee(SEIU_COPE).nameAsFiled, 'WORKERS')).toBe(false);
    const { hits } = scan(SEIU_COPE);
    expect(hits).toEqual([
      {
        issueId: 'wages-workers',
        committeeId: SEIU_COPE,
        entityKey: `fec:${SEIU_COPE}`,
        matches: [],
        labourRegistration: true,
        identityName: false,
        method: 'registration_queue',
      },
    ]);
    const build = apply([SEIU_COPE]);
    expect(build.links).toEqual([]);
    expect(queueOf(build, 'wages-workers')?.entries).toEqual([
      expect.objectContaining({
        fec_id: SEIU_COPE,
        reason: 'new_hit',
        method: 'registration_queue',
        labour_registration: true,
        fec_org_type: 'L',
      }),
    ]);
  });

  it("a hit by the connected organisation's name", () => {
    expect(scan(CONNECTED_ISRAEL).hits).toEqual([
      expect.objectContaining({
        committeeId: CONNECTED_ISRAEL,
        matches: [{ term: 'ISRAEL', in: 'connected_org' }],
      }),
    ]);
  });

  it('a hyphen is a word boundary', () => {
    expect(scan(PRO_ISRAEL).hits).toEqual([
      expect.objectContaining({
        committeeId: PRO_ISRAEL,
        matches: [{ term: 'ISRAEL', in: 'name' }],
      }),
    ]);
  });

  it('an exclusion drops the hit', () => {
    const result = scan(HOUSING_AUTHORITY);
    expect(result.hits).toEqual([]);
    expect(result.droppedByExclusion).toEqual([
      { issueId: 'rent-housing', committeeId: HOUSING_AUTHORITY, exclusion: 'HOUSING AUTHORITY' },
    ]);
  });

  it('party, leadership and platform committees are skipped', () => {
    const result = scan(PARTY, LEADERSHIP, PLATFORM);
    expect(result.hits).toEqual([]);
    expect(result.skippedKind).toBe(3);
  });

  it('a block with no scan term scans nothing', () => {
    const empty = BLOCKS.map((b) => ({ ...b, scanTerms: [] }));
    expect(
      scanCommittees(empty, [committee(PRO_ISRAEL), committee(SEIU_COPE)], IDENTITY).hits,
    ).toEqual([]);
  });
});

describe('applyTopicDecisions', () => {
  it('a listed name decision gives a listed row', () => {
    const build = apply([AIPAC_PAC], { decisions: fixtureDecisions('zz-name-listed.yaml') });
    expect(build.links).toEqual([
      {
        source_key: `fec:${AIPAC_PAC}|${ISSUE}`,
        entity_key: `fec:${AIPAC_PAC}`,
        issue_id: ISSUE,
        basis: 'name',
        term: 'ISRAEL',
        quote: null,
        quote_url: null,
        quote_read_on: null,
        saved_copy_sha256: null,
        connected_org_name: null,
        connected_org_source: null,
        status: 'listed',
        method: 'term_scan',
        reviewed_on: '2026-11-20',
      },
    ]);
    expect(BEntityTopicLinkSchema.parse(build.links[0])).toEqual(build.links[0]);
    expect(queueOf(build)?.entries).toEqual([]);
    expect(listOf(build)?.listed_count).toBe(1);
    expect(build.topicCommitteeIds).toEqual(new Set([AIPAC_PAC]));
  });

  it('a decision for a committee the scan did not find has method owner', () => {
    const build = apply([], {
      decisions: fixtureDecisions('zz-owner-method.yaml'),
      groundings: new Map([[`fec:${OWN_WORDS}|${ISSUE}`, grounded()]]),
    });
    expect(build.links).toEqual([
      expect.objectContaining({
        entity_key: `fec:${OWN_WORDS}`,
        basis: 'own_statement',
        quote: ABOUT_QUOTE,
        quote_url: ABOUT_URL,
        quote_read_on: '2026-11-18',
        saved_copy_sha256: ABOUT_SHA,
        status: 'listed',
        method: 'owner',
        reviewed_on: '2026-11-21',
      }),
    ]);
    expect(build.topicCommitteeIds).toEqual(new Set([OWN_WORDS]));
  });

  it('a name term absent from the name is refused', () => {
    const build = apply([AIPAC_PAC], { decisions: fixtureDecisions('zz-term-absent.yaml') });
    expect(build.links).toEqual([]);
    expect(queueOf(build)?.entries).toEqual([
      expect.objectContaining({ fec_id: AIPAC_PAC, reason: 'basis_term_absent' }),
    ]);
  });

  it('an identity term is never a name basis', () => {
    const build = apply([COALITION_PAC], { decisions: fixtureDecisions('zz-identity-name.yaml') });
    expect(build.links).toEqual([]);
    expect(queueOf(build)?.entries).toEqual([
      expect.objectContaining({
        fec_id: COALITION_PAC,
        reason: 'identity_term',
        identity_name: true,
      }),
    ]);
  });

  it('own words: grounded, ungrounded, missing copy', () => {
    const build = apply([PRO_ISRAEL], {
      decisions: fixtureDecisions('zz-own-words.yaml'),
      groundings: new Map([
        [`fec:${PRO_ISRAEL}|${ISSUE}`, grounded('grounded')],
        [`fec:${HOUSING_AUTHORITY}|${ISSUE}`, grounded('ungrounded')],
        [`fec:${OWN_WORDS}|${ISSUE}`, grounded('copy_missing')],
      ]),
    });
    expect(build.links.map((l) => [l.entity_key, l.status, l.method])).toEqual([
      [`fec:${PRO_ISRAEL}`, 'listed', 'term_scan'],
    ]);
    expect(queueOf(build)?.entries.map((e) => [e.fec_id, e.reason, e.method])).toEqual([
      [HOUSING_AUTHORITY, 'quote_ungrounded', 'owner'],
      [OWN_WORDS, 'saved_copy_missing', 'owner'],
    ]);
    expect(listOf(build)).toMatchObject({ queued_count: 2, listed_count: 1, rejected_count: 0 });
  });

  it('a copy with another hash queues saved_copy_missing with the new hash', () => {
    const other = 'a'.repeat(64);
    const build = apply([], {
      decisions: fixtureDecisions('zz-owner-method.yaml'),
      groundings: new Map([
        [`fec:${OWN_WORDS}|${ISSUE}`, { status: 'copy_hash_differs', newCopySha256: other }],
      ]),
    });
    expect(build.links).toEqual([]);
    expect(queueOf(build)?.entries).toEqual([
      expect.objectContaining({ fec_id: OWN_WORDS, reason: 'saved_copy_missing', detail: other }),
    ]);
  });

  it("connected organisation must match the build's", () => {
    const groundings = new Map([[`fec:${CONNECTED}|${ISSUE}`, grounded()]]);
    const mismatch = apply([], {
      decisions: fixtureDecisions('zz-connected-org-mismatch.yaml'),
      groundings,
    });
    expect(mismatch.links).toEqual([]);
    expect(queueOf(mismatch)?.entries).toEqual([
      expect.objectContaining({ fec_id: CONNECTED, reason: 'connected_org_mismatch' }),
    ]);
    const match = apply([], {
      decisions: fixtureDecisions('zz-connected-org-match.yaml'),
      groundings,
    });
    expect(match.links).toEqual([
      expect.objectContaining({
        entity_key: `fec:${CONNECTED}`,
        basis: 'connected_org_statement',
        connected_org_name: 'FIXTURE CIVIC FOUNDATION',
        connected_org_source: 'bulk_cm',
        quote: ABOUT_QUOTE,
        status: 'listed',
      }),
    ]);
    expect(queueOf(match)?.entries).toEqual([]);
  });

  it('a listed party committee stays queued', () => {
    const build = apply([PARTY], { decisions: fixtureDecisions('zz-party-listed.yaml') });
    expect(build.links).toEqual([]);
    expect(queueOf(build)?.entries).toEqual([
      expect.objectContaining({ fec_id: PARTY, reason: 'kind_not_allowed', method: 'owner' }),
    ]);
  });

  it('a listed decision for a committee in no loaded cm is queued committee_unknown', () => {
    const [named] = fixtureDecisionFile('zz-name-listed.yaml').decisions;
    if (named === undefined) {
      throw new Error('the fixture file has no decision');
    }
    const unknown: TopicDecision = { ...named, entity: 'fec:C99999499' };
    const build = apply([], { decisions: new Map([[ISSUE, [unknown]]]) });
    expect(build.links).toEqual([]);
    expect(queueOf(build)?.entries).toEqual([
      expect.objectContaining({
        entity_key: 'fec:C99999499',
        fec_id: 'C99999499',
        name_as_filed: '',
        connected_org_name: null,
        fec_committee_type: null,
        matches: [],
        labour_registration: false,
        identity_name: false,
        method: 'owner',
        reason: 'committee_unknown',
        fec_page_url: 'https://www.fec.gov/data/committee/C99999499/',
      }),
    ]);
  });

  it('rejected is counted and travels nowhere', () => {
    const build = apply([PRO_ISRAEL], { decisions: fixtureDecisions('zz-rejected.yaml') });
    expect(build.links).toEqual([]);
    expect(queueOf(build)?.entries).toEqual([]);
    expect(listOf(build)).toMatchObject({ rejected_count: 1, queued_count: 0, listed_count: 0 });
  });

  it('withdrawn carries its basis', () => {
    const previous: BEntityTopicLink = BEntityTopicLinkSchema.parse({
      source_key: `fec:${OWN_WORDS}|${ISSUE}`,
      entity_key: `fec:${OWN_WORDS}`,
      issue_id: ISSUE,
      basis: 'own_statement',
      term: null,
      quote: ABOUT_QUOTE,
      quote_url: ABOUT_URL,
      quote_read_on: '2026-11-18',
      saved_copy_sha256: ABOUT_SHA,
      connected_org_name: null,
      connected_org_source: null,
      status: 'listed',
      method: 'owner',
      reviewed_on: '2026-11-21',
    });
    const build = apply([PRO_ISRAEL], {
      decisions: fixtureDecisions('zz-withdrawn.yaml'),
      previousLinks: [previous],
    });
    expect(build.links).toEqual([
      expect.objectContaining({
        entity_key: `fec:${PRO_ISRAEL}`,
        status: 'withdrawn',
        basis: 'name',
        term: 'ISRAEL',
        method: 'term_scan',
        reviewed_on: '2026-12-01',
      }),
      {
        ...previous,
        status: 'withdrawn',
        method: 'owner',
        reviewed_on: '2026-12-01',
      },
    ]);
    expect(build.withdrawnWithoutBasis).toBe(1);
    expect(build.links.some((l) => l.entity_key === `fec:${CONNECTED_ISRAEL}`)).toBe(false);
    expect(listOf(build)).toMatchObject({ listed_count: 0, queued_count: 0 });
    expect(build.topicCommitteeIds).toEqual(new Set([PRO_ISRAEL, OWN_WORDS, CONNECTED_ISRAEL]));
  });

  it('a quote gone from the live page stays listed', () => {
    const key = `fec:${OWN_WORDS}|${ISSUE}`;
    const build = apply([], {
      decisions: fixtureDecisions('zz-owner-method.yaml'),
      groundings: new Map([[key, grounded()]]),
      rechecks: new Map([[key, { liveGrounded: false, checkedAt: NOW }]]),
    });
    expect(build.links).toEqual([expect.objectContaining({ status: 'listed' })]);
    expect(queueOf(build)?.entries).toEqual([
      expect.objectContaining({ fec_id: OWN_WORDS, reason: 'quote_gone' }),
    ]);
    expect(listOf(build)).toMatchObject({ queued_count: 0, listed_count: 1 });
    expect(queueOf(build)?.counts).toEqual({ queued: 0, listed: 1, rejected: 0 });
  });

  it('the lists carry the block and its approval date', () => {
    const two = BLOCKS.slice(0, 2);
    const build = applyTopicDecisions({
      blocks: two,
      hits: scanCommittees(two, [committee(SEIU_COPE)], IDENTITY).hits,
      decisions: new Map(),
      committees: ALL,
      groundings: new Map(),
      rechecks: new Map(),
      previousLinks: [],
      previousQueues: [],
      identityTerms: IDENTITY,
      issueIds: two.map((b) => b.issueId),
      now: NOW,
    });
    expect(build.lists).toEqual([
      {
        source_key: 'rent-housing',
        issue_id: 'rent-housing',
        subject: 'Fixture housing subject',
        scan_terms: ['HOUSING'],
        exclusions: ['HOUSING AUTHORITY'],
        queued_count: 0,
        listed_count: 0,
        rejected_count: 0,
        equal_treatment: null,
        approved_on: null,
        rubric_version: '2026.1',
        checked_at: NOW,
      },
      {
        source_key: 'wages-workers',
        issue_id: 'wages-workers',
        subject: 'Fixture wages subject',
        scan_terms: ['WORKERS'],
        exclusions: [],
        queued_count: 1,
        listed_count: 0,
        rejected_count: 0,
        equal_treatment: null,
        approved_on: '2026-11-30',
        rubric_version: '2026.1',
        checked_at: NOW,
      },
    ]);
    for (const row of build.lists) {
      expect(BIssueMoneyListSchema.parse(row)).toEqual(row);
    }
    expect(build.queues.map((q) => q.issue_id)).toEqual(['rent-housing', 'wages-workers']);
  });

  it('an empty draft block has a queue file and no list row', () => {
    const empty = BLOCKS.map((b) => (b.issueId === ISSUE ? { ...b, scanTerms: [] } : b));
    const build = applyTopicDecisions({
      blocks: empty,
      hits: scanCommittees(empty, [committee(AIPAC_PAC)], IDENTITY).hits,
      decisions: new Map(),
      committees: ALL,
      groundings: new Map(),
      rechecks: new Map(),
      previousLinks: [],
      previousQueues: [],
      identityTerms: IDENTITY,
      issueIds: empty.map((b) => b.issueId),
      now: NOW,
    });
    expect(build.lists.map((l) => l.issue_id)).toEqual(['rent-housing', 'wages-workers']);
    expect(queueOf(build)?.entries).toEqual([]);
  });

  it('since is carried from the previous queue', () => {
    const first = apply([COALITION_PAC, AIPAC_PAC]);
    const previous = (queueOf(first)?.entries ?? [])
      .filter((e) => e.fec_id === COALITION_PAC)
      .map((e) => ({ ...e, since: '2026-10-05' }));
    const build = apply([COALITION_PAC, AIPAC_PAC], {
      previousQueues: [
        {
          issue_id: ISSUE,
          built_at: NOW,
          counts: { queued: 1, listed: 0, rejected: 0 },
          entries: previous,
        },
      ],
    });
    expect(queueOf(build)?.entries.map((e) => [e.fec_id, e.reason, e.since])).toEqual([
      [AIPAC_PAC, 'new_hit', TODAY],
      [COALITION_PAC, 'new_hit', '2026-10-05'],
    ]);
  });
});

describe('topicLinesQueueOpen', () => {
  const ISSUES = [
    'rent-housing',
    'utility-bills',
    'data-centers-ai',
    'climate',
    'corporate-subsidies',
    'property-taxes',
    'wages-workers',
    'policing-justice',
    'healthcare',
    'medicare-for-all',
    'schools',
    'water-land',
    'transit',
    'voting-access',
    'money-in-politics',
    'nominations',
    'public-money',
    'defund-israel',
    'foreign-wars',
  ];
  const row = (issueId: string, over: Partial<BIssueMoneyList> = {}): BIssueMoneyList =>
    BIssueMoneyListSchema.parse({
      source_key: issueId,
      issue_id: issueId,
      subject: 'Fixture subject',
      scan_terms: ['FIXTURE'],
      exclusions: [],
      queued_count: 0,
      listed_count: 0,
      rejected_count: 0,
      equal_treatment: null,
      approved_on: '2026-11-30',
      rubric_version: '2026.1',
      checked_at: NOW,
      ...over,
    });
  const closed = ISSUES.map((id) => row(id));

  it('topic lines queue open', () => {
    const queued = closed.map((r) => (r.issue_id === ISSUE ? row(ISSUE, { queued_count: 1 }) : r));
    expect(topicLinesQueueOpen(queued, ISSUES, false)).toEqual({ open: false, detail: 'not live' });
    const open = topicLinesQueueOpen(queued, ISSUES, true);
    expect(open).toEqual({ open: true, detail: 'defund-israel: queued 1' });
    expect(topicLinesQueueOpen(closed.slice(0, 18), ISSUES, true)).toEqual({
      open: true,
      detail: 'foreign-wars: no row',
    });
    const draft = closed.map((r) =>
      r.issue_id === 'climate' ? row('climate', { approved_on: null }) : r,
    );
    expect(topicLinesQueueOpen(draft, ISSUES, true)).toEqual({
      open: true,
      detail: 'climate: not approved',
    });
    expect(topicLinesQueueOpen(closed, ISSUES, true)).toEqual({
      open: false,
      detail: 'every queue closed',
    });
  });
});

describe('topicLabelChanges', () => {
  const link = (id: string, over: Partial<BEntityTopicLink> = {}): BEntityTopicLink =>
    BEntityTopicLinkSchema.parse({
      source_key: `fec:${id}|${ISSUE}`,
      entity_key: `fec:${id}`,
      issue_id: ISSUE,
      basis: 'name',
      term: 'ISRAEL',
      quote: null,
      quote_url: null,
      quote_read_on: null,
      saved_copy_sha256: null,
      connected_org_name: null,
      connected_org_source: null,
      status: 'listed',
      method: 'term_scan',
      reviewed_on: '2026-11-20',
      ...over,
    });

  it('change log rows', () => {
    const reportId = '0b6c3f1e-8d2a-4c5b-9e7f-1a2b3c4d5e6f';
    const previous = [link(PRO_ISRAEL), link(AIPAC_PAC)];
    const next = [
      link(PRO_ISRAEL, { status: 'withdrawn', reviewed_on: '2026-12-01' }),
      link(AIPAC_PAC, { reviewed_on: '2026-12-02' }),
      link(COALITION_PAC),
    ];
    const rows = topicLabelChanges(
      previous,
      next,
      [
        { targetKey: `fec:${PRO_ISRAEL}|${ISSUE}`, reportId },
        { targetKey: `fec:${COALITION_PAC}|${ISSUE}`, reportId: null },
      ],
      TODAY,
    );
    expect(rows).toEqual([
      {
        source_key: `entity_topic_link|fec:${COALITION_PAC}|${ISSUE}|${TODAY}|1`,
        subject_type: 'entity_topic_link',
        subject_key: `fec:${COALITION_PAC}|${ISSUE}`,
        measure_key: null,
        entity_key: `fec:${COALITION_PAC}`,
        issue_id: ISSUE,
        old_value: null,
        new_value: { issue_id: ISSUE, status: 'listed', basis: 'name' },
        reason: 'owner_review',
        report_id: null,
        changed_on: TODAY,
      },
      {
        source_key: `entity_topic_link|fec:${PRO_ISRAEL}|${ISSUE}|${TODAY}|1`,
        subject_type: 'entity_topic_link',
        subject_key: `fec:${PRO_ISRAEL}|${ISSUE}`,
        measure_key: null,
        entity_key: `fec:${PRO_ISRAEL}`,
        issue_id: ISSUE,
        old_value: { issue_id: ISSUE, status: 'listed', basis: 'name' },
        new_value: { issue_id: ISSUE, status: 'withdrawn', basis: 'name' },
        reason: 'dispute_upheld',
        report_id: reportId,
        changed_on: TODAY,
      },
    ]);

    // A second change to the same topic link on the same day increments past carried rows.
    const secondRun = topicLabelChanges(
      next,
      [
        link(PRO_ISRAEL, { status: 'listed', reviewed_on: TODAY }),
        link(AIPAC_PAC),
        link(COALITION_PAC),
      ],
      [],
      TODAY,
      rows,
    );
    expect(secondRun.map((row) => row.source_key)).toEqual([
      `entity_topic_link|fec:${PRO_ISRAEL}|${ISSUE}|${TODAY}|2`,
    ]);
  });
});

describe('DATA-funding-topics', () => {
  it('the topics schema refuses a connected organisation basis without a quote', () => {
    expect(() => fixtureDecisionFile('zz-no-quote.yaml')).toThrow();
    expect(fixtureDecisionFile('zz-connected-org-match.yaml').decisions).toHaveLength(1);
  });
});
