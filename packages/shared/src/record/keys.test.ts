import { describe, expect, it } from 'vitest';
import { civicId } from '../bundle/civic-id.ts';
import type { CivicTable } from '../bundle/civic-id.ts';
import {
  attendanceKey,
  bodyKey,
  bodyMemberKey,
  committeeKey,
  committeeSeatKey,
  claimEvidenceKey,
  claimKey,
  congressMeasureKey,
  congressMeasureTypeOf,
  executiveActionKey,
  executiveActionLabelKey,
  familyKey,
  isLocalBodyKey,
  isLocalItemKey,
  isLocalVersionCode,
  isLocalVersionKey,
  localMemberVoteKey,
  measureLabelKey,
  measureSlug,
  measureSponsorKey,
  measureVersionKey,
  memberVoteKey,
  openStatesMeasureKey,
  parseAttendanceKey,
  parseBodyKey,
  parseBodyMemberKey,
  parseClaimEvidenceKey,
  parseClaimKey,
  parseCommitteeKey,
  parseCommitteeSeatKey,
  parseExecutiveActionKey,
  parseExecutiveActionLabelKey,
  parseFamilyKey,
  parseLocalMemberVoteKey,
  parseMeasureKey,
  parseMeasureLabelKey,
  parseMeasureSponsorKey,
  parseMeasureVersionKey,
  parseMemberVoteKey,
  parsePersonQuoteKey,
  parseRollCallKey,
  parseSplitClaimsTargetKey,
  personQuoteKey,
  quoteHash16,
  rollCallKey,
  sessionPeriodKey,
  splitClaimsTargetKey,
  textVersionCode,
} from './keys.ts';
import type { ClaimKind } from './vocab.ts';

const BILL = 'ocd-bill/0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b';
const VOTE = 'ocd-vote/a1b2c3d4-e5f6-4a1b-9c2d-3e4f5a6b7c8d';
const SHA = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('body keys', () => {
  it('builds the federal and state forms', () => {
    expect(bodyKey({ scope: 'US', chamber: 'house' })).toBe('us-house');
    expect(bodyKey({ scope: 'US', chamber: 'senate' })).toBe('us-senate');
    expect(bodyKey({ scope: 'WA', chamber: 'house' })).toBe('wa-house');
    expect(bodyKey({ scope: 'NE', chamber: 'legislature' })).toBe('ne-legislature');
    expect(bodyKey({ scope: 'DC', chamber: 'legislature' })).toBe('dc-legislature');
  });

  it('round-trips a parsed key', () => {
    const parsed = parseBodyKey('tx-senate');
    expect(parsed).toEqual({ scope: 'TX', chamber: 'senate' });
    expect(parsed === null ? null : bodyKey(parsed)).toBe('tx-senate');
    expect(parseBodyKey('us-house')).toEqual({ scope: 'US', chamber: 'house' });
  });

  it('refuses what is not a body key', () => {
    expect(parseBodyKey('xx-house')).toBeNull();
    expect(parseBodyKey('wa-council')).toBeNull();
    expect(parseBodyKey('legistar:seattle')).toBeNull();
    expect(parseBodyKey('us-assembly')).toBeNull();
    expect(parseBodyKey('WA-house')).toBeNull();
    expect(() => bodyKey({ scope: 'XX', chamber: 'house' })).toThrow(RangeError);
    expect(() => bodyKey({ scope: 'wa', chamber: 'house' })).toThrow(RangeError);
    expect(() => bodyKey({ scope: 'US', chamber: 'assembly' })).toThrow(RangeError);
  });
});

describe('measure keys', () => {
  it('builds and parses the Congress form', () => {
    expect(congressMeasureKey(119, 'hr', 2102)).toBe('congress:119:hr:2102');
    expect(parseMeasureKey('congress:118:hconres:64')).toEqual({
      source: 'congress',
      congress: 118,
      type: 'hconres',
      number: 64,
    });
  });

  it('builds and parses the Open States form', () => {
    expect(openStatesMeasureKey(BILL)).toBe(`openstates:${BILL}`);
    expect(parseMeasureKey(`openstates:${BILL}`)).toEqual({ source: 'openstates', billId: BILL });
  });

  it('refuses what is not exactly the form', () => {
    expect(parseMeasureKey('congress:119:hr:02102')).toBeNull();
    expect(parseMeasureKey('congress:119:HR:2102')).toBeNull();
    expect(parseMeasureKey('congress:119:hrx:1')).toBeNull();
    expect(parseMeasureKey('congress:201:hr:1')).toBeNull();
    expect(parseMeasureKey('congress:119:hr:0')).toBeNull();
    expect(
      parseMeasureKey(`openstates:${BILL.toUpperCase().replace('OCD-BILL', 'ocd-bill')}`),
    ).toBeNull();
    expect(parseMeasureKey('legistar:seattle:123')).toBeNull();
    expect(() => congressMeasureKey(0, 'hr', 1)).toThrow(RangeError);
    expect(() => congressMeasureKey(119, 'hr', 1.5)).toThrow(RangeError);
    expect(() => openStatesMeasureKey('ocd-bill/not-a-uuid')).toThrow(RangeError);
  });
});

describe('measure version keys', () => {
  it('builds the three version forms', () => {
    expect(measureVersionKey('congress:119:hr:2102', 'eh')).toBe('congress:119:hr:2102@eh');
    expect(textVersionCode(SHA)).toBe('t0123456789ab');
    expect(measureVersionKey(`openstates:${BILL}`, 't0123456789ab')).toBe(
      `openstates:${BILL}@t0123456789ab`,
    );
  });

  it('parses title, text and GovInfo codes', () => {
    expect(parseMeasureVersionKey('congress:119:hr:2102@title')).toEqual({
      measureKey: 'congress:119:hr:2102',
      version: { kind: 'title' },
    });
    expect(parseMeasureVersionKey(`openstates:${BILL}@t0123456789ab`)).toEqual({
      measureKey: `openstates:${BILL}`,
      version: { kind: 'text', hash12: '0123456789ab' },
    });
    expect(parseMeasureVersionKey('congress:119:hr:2102@eas')).toEqual({
      measureKey: 'congress:119:hr:2102',
      version: { kind: 'congress', code: 'eas' },
    });
  });

  it('refuses what is not a version', () => {
    expect(parseMeasureVersionKey('congress:119:hr:2102@EH')).toBeNull();
    expect(parseMeasureVersionKey('congress:119:hr:2102@e')).toBeNull();
    expect(parseMeasureVersionKey('congress:119:hr:2102@t0123')).toBeNull();
    expect(parseMeasureVersionKey(`openstates:${BILL}@eh`)).toBeNull();
    expect(parseMeasureVersionKey('congress:119:hr:2102')).toBeNull();
    expect(parseMeasureVersionKey('congress:119:hr:2102@eh@eh')).toBeNull();
    expect(() => measureVersionKey(`openstates:${BILL}`, 'eh')).toThrow(RangeError);
    expect(() => textVersionCode(SHA.slice(1))).toThrow(RangeError);
    expect(() => textVersionCode(SHA.toUpperCase())).toThrow(RangeError);
  });
});

describe('roll-call keys', () => {
  it('builds and parses the Congress form', () => {
    expect(rollCallKey({ chamber: 'house', congress: 119, session: 2, number: 323 })).toBe(
      'house:119:2:323',
    );
    expect(parseRollCallKey('senate:118:1:7')).toEqual({
      source: 'congress',
      chamber: 'senate',
      congress: 118,
      session: 1,
      number: 7,
    });
  });

  it('round-trips an Open States vote key', () => {
    const key = rollCallKey({ source: 'openstates', voteId: VOTE });
    expect(key).toBe(`openstates:${VOTE}`);
    expect(parseRollCallKey(key)).toEqual({ source: 'openstates', voteId: VOTE });
  });

  it('refuses what is not exactly the form', () => {
    expect(parseRollCallKey('house:119:0:323')).toBeNull();
    expect(parseRollCallKey('house:119:2:0323')).toBeNull();
    expect(parseRollCallKey('house:119:4:323')).toBeNull();
    expect(parseRollCallKey('assembly:119:2:323')).toBeNull();
    expect(parseRollCallKey('openstates:ocd-vote/x')).toBeNull();
    expect(() => rollCallKey({ chamber: 'house', congress: 119, session: 0, number: 1 })).toThrow(
      RangeError,
    );
  });
});

describe('family keys', () => {
  it('builds and parses', () => {
    expect(familyKey('rent-housing', 'limit-rent-increases')).toBe(
      'rent-housing.limit-rent-increases',
    );
    expect(parseFamilyKey('foreign-wars.remove-forces-iran')).toEqual({
      issueId: 'foreign-wars',
      name: 'remove-forces-iran',
    });
  });

  it('refuses an unknown issue, an upper-case name and a doubled hyphen', () => {
    expect(() => familyKey('fixture-issue', 'a')).toThrow(RangeError);
    expect(() => familyKey('climate', 'Emission-limits')).toThrow(RangeError);
    expect(() => familyKey('climate', 'emission--limits')).toThrow(RangeError);
    expect(() => familyKey('climate', 'a'.repeat(61))).toThrow(RangeError);
    expect(familyKey('climate', 'a'.repeat(60))).toBe(`climate.${'a'.repeat(60)}`);
    expect(parseFamilyKey('fixture-issue.a')).toBeNull();
    expect(parseFamilyKey('climate.Emission-limits')).toBeNull();
    expect(parseFamilyKey('climate.emission--limits')).toBeNull();
    expect(parseFamilyKey('climate.')).toBeNull();
    expect(parseFamilyKey('climate.a.b')).toBeNull();
  });
});

describe('congressMeasureTypeOf', () => {
  it.each([
    ['hr', 'bill'],
    ['s', 'bill'],
    ['hjres', 'joint_resolution'],
    ['sjres', 'joint_resolution'],
    ['hconres', 'concurrent_resolution'],
    ['sconres', 'concurrent_resolution'],
    ['hres', 'resolution'],
    ['sres', 'resolution'],
  ] as const)('maps %s to %s', (type, expected) => {
    expect(congressMeasureTypeOf(type)).toBe(expected);
  });
});

describe('fixture body keys', () => {
  it('the fixture state round-trips and other codes stay refused', () => {
    for (const key of ['zz-house', 'zz-senate']) {
      const parsed = parseBodyKey(key);
      expect(parsed).not.toBeNull();
      expect(parsed === null ? null : bodyKey(parsed)).toBe(key);
    }
    expect(parseBodyKey('zz-house')).toEqual({ scope: 'ZZ', chamber: 'house' });
    expect(parseBodyKey('xx-house')).toBeNull();
    expect(parseBodyKey('wa-council')).toBeNull();
  });
});

describe('civic id vectors', () => {
  const VECTORS: [CivicTable, string, string][] = [
    ['record_bodies', 'us-house', '4ed94abb-a35d-5bdd-8ab0-2a95d2210506'],
    ['record_bodies', 'tx-house', '2a598a5c-52e5-5494-b01a-829ff3ac3959'],
    ['measures', 'congress:119:hr:2102', '13863141-1fae-5b4d-8906-5f2ff3ab15b4'],
    ['measure_versions', 'congress:119:hr:2102@eh', '93c6699e-0e0a-5a25-84f3-07cad8cefbab'],
    ['roll_calls', 'house:119:2:323', '1dea14aa-bc1c-5ade-b0a9-f95c4b2278d0'],
    ['issue_families', 'rent-housing.limit-rent-increases', '8521f85f-bd5b-5ae2-aa83-439506e7687e'],
  ];

  it.each(VECTORS)('%s %s', (table, key, id) => {
    expect(civicId(table, key)).toBe(id);
  });
});

describe('measure slug vector', () => {
  it('reproduces the published vector', () => {
    expect(measureSlug('US', '119', 'H.R. 2102', 'congress:119:hr:2102')).toBe(
      'us-119-h-r-2102-084a3040',
    );
  });

  it('a long identifier is cut at a hyphen and ends in the hash', () => {
    const identifier = Array.from({ length: 40 }, (_, i) => `part${String(i)}`)
      .join(' ')
      .slice(0, 200);
    expect(identifier).toHaveLength(200);
    const slug = measureSlug('WA', '2025', identifier, 'openstates:ocd-bill/fixture');
    expect(slug.length).toBeLessThanOrEqual(120);
    expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*-[0-9a-f]{8}$/);
    const head = slug.slice(0, -9);
    const full = `wa-2025-${identifier.replace(/ /g, '-')}`;
    expect(full.startsWith(head)).toBe(true);
    expect(full[head.length]).toBe('-');
  });

  it('a long identifier with no hyphen is cut at the last hyphen before it', () => {
    const slug = measureSlug('US', '119', 'x'.repeat(200), 'congress:119:hr:1');
    expect(slug).toMatch(/^us-119-[0-9a-f]{8}$/);
  });

  it('a kebab with no hyphen at all is cut at 111 characters', () => {
    const slug = measureSlug('', '', 'x'.repeat(200), 'congress:119:hr:1');
    expect(slug).toHaveLength(120);
    expect(slug.slice(0, 112)).toBe(`${'x'.repeat(111)}-`);
    expect(() => measureSlug('', '', '...', 'congress:119:hr:1')).toThrow(RangeError);
  });
});

const VERSION = 'congress:119:hr:2102@eh';
const FAMILY = 'rent-housing.limit-rent-increases';
const PIPE_PERSON =
  'filing:NC|nc-sbe|2028-03-07|nc house of representatives district 012|Jane Q. Doe';

describe('round trips', () => {
  it('a label key parses, with and without a family', () => {
    const key = measureLabelKey({ versionKey: VERSION, issueId: 'rent-housing', familyId: FAMILY });
    expect(key).toBe(`${VERSION}|rent-housing|${FAMILY}`);
    expect(parseMeasureLabelKey(key)).toEqual({
      versionKey: VERSION,
      issueId: 'rent-housing',
      familyId: FAMILY,
    });
    const bare = measureLabelKey({ versionKey: VERSION, issueId: 'rent-housing', familyId: null });
    expect(bare.endsWith('|')).toBe(true);
    expect(parseMeasureLabelKey(bare)).toEqual({
      versionKey: VERSION,
      issueId: 'rent-housing',
      familyId: null,
    });
  });

  it('every new builder round-trips through its parser', () => {
    const sponsor = measureSponsorKey({
      measureKey: 'congress:119:hr:2102',
      personKey: 'bioguide:X000001',
    });
    expect(
      measureSponsorKey(parseMeasureSponsorKey(sponsor) ?? { measureKey: '', personKey: '' }),
    ).toBe(sponsor);
    const vote = memberVoteKey({ rollCallKey: 'house:119:2:323', personKey: 'bioguide:X000001' });
    expect(vote).toBe('house:119:2:323|bioguide:X000001');
    expect(parseMemberVoteKey(vote)).toEqual({
      rollCallKey: 'house:119:2:323',
      personKey: 'bioguide:X000001',
    });
    const member = bodyMemberKey({ bodyKey: 'tx-house', personKey: 'bioguide:X000001' });
    expect(parseBodyMemberKey(member)).toEqual({
      bodyKey: 'tx-house',
      personKey: 'bioguide:X000001',
    });
    const claim = claimKey({
      personKey: 'bioguide:X000001',
      bodyKey: 'us-house',
      familyId: FAMILY,
      kind: 'votes',
    });
    expect(claim).toBe(`bioguide:X000001|us-house|${FAMILY}|votes`);
    expect(parseClaimKey(claim)).toEqual({
      personKey: 'bioguide:X000001',
      bodyKey: 'us-house',
      familyId: FAMILY,
      kind: 'votes',
    });
    const evidence = claimEvidenceKey({ claimKey: claim, ordinal: 12 });
    expect(evidence).toBe(`${claim}#12`);
    expect(parseClaimEvidenceKey(evidence)).toEqual({ claimKey: claim, ordinal: 12 });
    const quote = personQuoteKey({
      personKey: 'bioguide:X000001',
      issueId: 'climate',
      quote: 'A fixture quote.',
    });
    expect(parsePersonQuoteKey(quote)).toEqual({
      personKey: 'bioguide:X000001',
      issueId: 'climate',
      quoteHash: quoteHash16('A fixture quote.'),
    });
    expect(splitClaimsTargetKey('bioguide:X000001')).toBe('bioguide:X000001|*');
    expect(parseSplitClaimsTargetKey('bioguide:X000001|*')).toEqual({
      personKey: 'bioguide:X000001',
    });
  });
});

describe('person keys with pipes', () => {
  it('every key that holds a person key round-trips a filing key', () => {
    const vote = memberVoteKey({ rollCallKey: 'house:119:2:323', personKey: PIPE_PERSON });
    expect(parseMemberVoteKey(vote)).toEqual({
      rollCallKey: 'house:119:2:323',
      personKey: PIPE_PERSON,
    });
    const member = bodyMemberKey({ bodyKey: 'nc-house', personKey: PIPE_PERSON });
    expect(parseBodyMemberKey(member)).toEqual({ bodyKey: 'nc-house', personKey: PIPE_PERSON });
    const sponsor = measureSponsorKey({
      measureKey: 'congress:119:hr:2102',
      personKey: PIPE_PERSON,
    });
    expect(parseMeasureSponsorKey(sponsor)).toEqual({
      measureKey: 'congress:119:hr:2102',
      personKey: PIPE_PERSON,
    });
    for (const kind of [
      'votes',
      'prior_office_votes',
      'sponsorship',
    ] as const satisfies readonly ClaimKind[]) {
      const claim = claimKey({
        personKey: PIPE_PERSON,
        bodyKey: 'nc-house',
        familyId: FAMILY,
        kind,
      });
      expect(parseClaimKey(claim)).toEqual({
        personKey: PIPE_PERSON,
        bodyKey: 'nc-house',
        familyId: FAMILY,
        kind,
      });
      const evidence = claimEvidenceKey({ claimKey: claim, ordinal: 1 });
      expect(parseClaimEvidenceKey(evidence)).toEqual({ claimKey: claim, ordinal: 1 });
    }
    const quote = personQuoteKey({ personKey: PIPE_PERSON, issueId: 'rent-housing', quote: 'Q' });
    expect(parsePersonQuoteKey(quote)?.personKey).toBe(PIPE_PERSON);
    const split = splitClaimsTargetKey(PIPE_PERSON);
    expect(parseSplitClaimsTargetKey(split)).toEqual({ personKey: PIPE_PERSON });
  });
});

describe('quote hash', () => {
  it('normalises to NFC before hashing and gives 16 lower-case hex characters', () => {
    const composed = 'Caf\u00e9 prices';
    const decomposed = 'Cafe\u0301 prices';
    expect(composed).not.toBe(decomposed);
    expect(quoteHash16(composed)).toBe(quoteHash16(decomposed));
    expect(quoteHash16(composed)).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe('malformed parts', () => {
  const claim = claimKey({
    personKey: 'bioguide:X000001',
    bodyKey: 'us-house',
    familyId: FAMILY,
    kind: 'votes',
  });

  it('each builder throws RangeError on an empty or wrong part', () => {
    expect(() =>
      measureLabelKey({ versionKey: '', issueId: 'rent-housing', familyId: null }),
    ).toThrow(RangeError);
    expect(() =>
      measureLabelKey({ versionKey: VERSION, issueId: 'climate', familyId: FAMILY }),
    ).toThrow(RangeError);
    expect(() => measureSponsorKey({ measureKey: 'congress:119:hr:2102', personKey: '' })).toThrow(
      RangeError,
    );
    expect(() => memberVoteKey({ rollCallKey: '', personKey: 'bioguide:X000001' })).toThrow(
      RangeError,
    );
    expect(() => bodyMemberKey({ bodyKey: 'xx-house', personKey: 'bioguide:X000001' })).toThrow(
      RangeError,
    );
    expect(() =>
      claimKey({
        personKey: 'bioguide:X000001',
        bodyKey: 'us-house',
        familyId: FAMILY,
        kind: 'money' as ClaimKind,
      }),
    ).toThrow(RangeError);
    expect(() =>
      claimKey({ personKey: '', bodyKey: 'us-house', familyId: FAMILY, kind: 'votes' }),
    ).toThrow(RangeError);
    expect(() => claimEvidenceKey({ claimKey: claim, ordinal: 0 })).toThrow(RangeError);
    expect(() => claimEvidenceKey({ claimKey: claim, ordinal: 1.5 })).toThrow(RangeError);
    expect(() =>
      personQuoteKey({ personKey: 'bioguide:X000001', issueId: 'climate', quote: '' }),
    ).toThrow(RangeError);
    expect(() => splitClaimsTargetKey('')).toThrow(RangeError);
    expect(() =>
      memberVoteKey({ rollCallKey: 'house:119:2:323', personKey: 'p'.repeat(600) }),
    ).toThrow(RangeError);
  });

  it('each parser returns null for a truncated key', () => {
    expect(parseMeasureLabelKey(`${VERSION}|rent-housing`)).toBeNull();
    expect(parseMeasureLabelKey(`${VERSION}|rent-housing|${FAMILY}|x`)).toBeNull();
    expect(parseMeasureLabelKey(`${VERSION}|climate|${FAMILY}`)).toBeNull();
    expect(parseMeasureSponsorKey('congress:119:hr:2102')).toBeNull();
    expect(parseMeasureSponsorKey('congress:119:hr:2102|')).toBeNull();
    expect(parseMemberVoteKey('house:119:2:323')).toBeNull();
    expect(parseBodyMemberKey('tx-house|')).toBeNull();
    expect(parseClaimKey(`bioguide:X000001|us-house|${FAMILY}`)).toBeNull();
    expect(parseClaimKey(`us-house|${FAMILY}|votes`)).toBeNull();
    expect(parseClaimEvidenceKey(claim)).toBeNull();
    expect(parseClaimEvidenceKey(`${claim}#0`)).toBeNull();
    expect(parseClaimEvidenceKey(`${claim}#`)).toBeNull();
    expect(parsePersonQuoteKey('bioguide:X000001|climate|0123')).toBeNull();
    expect(parsePersonQuoteKey('bioguide:X000001|climate|0123456789ABCDEF')).toBeNull();
    expect(parseSplitClaimsTargetKey('|*')).toBeNull();
    expect(parseSplitClaimsTargetKey('bioguide:X000001')).toBeNull();
  });

  it('a split-claims target key is not a claim key', () => {
    expect(parseClaimKey('bioguide:X000001|*')).toBeNull();
    expect(parseClaimKey(`${PIPE_PERSON}|*`)).toBeNull();
  });
});

describe('committee and attendance keys', () => {
  const ORG = 'ocd-organization/5b8e8d4c-1f2a-4b3c-9d4e-5f6a7b8c9d0e';

  it('committee keys round-trip', () => {
    expect(committeeKey({ congressThomasId: 'HSAG' })).toBe('congress-committee:HSAG');
    expect(parseCommitteeKey('congress-committee:HSAG')).toEqual({
      source: 'congress',
      thomasId: 'HSAG',
      parentThomasId: null,
    });
    expect(committeeKey({ congressThomasId: 'HSAG15' })).toBe('congress-committee:HSAG15');
    expect(parseCommitteeKey('congress-committee:HSAG15')).toEqual({
      source: 'congress',
      thomasId: 'HSAG15',
      parentThomasId: 'HSAG',
    });
    const state = committeeKey({ openstatesOrgId: ORG });
    expect(state).toBe(`openstates:${ORG}`);
    expect(parseCommitteeKey(state)).toEqual({ source: 'openstates', organizationId: ORG });
  });

  it('a five-letter thomas id is refused', () => {
    expect(() => committeeKey({ congressThomasId: 'HSAGX' })).toThrow(RangeError);
    expect(parseCommitteeKey('congress-committee:HSAGX')).toBeNull();
    expect(() => committeeKey({ congressThomasId: 'hsag' })).toThrow(RangeError);
    expect(() => committeeKey({ congressThomasId: 'HSAG1' })).toThrow(RangeError);
    expect(parseCommitteeKey('congress-committee:HSAG123')).toBeNull();
    expect(() => committeeKey({ openstatesOrgId: 'ocd-organization/not-a-uuid' })).toThrow(
      RangeError,
    );
    expect(parseCommitteeKey(`openstates:${ORG.toUpperCase()}`)).toBeNull();
    expect(
      parseCommitteeKey('openstates:ocd-bill/5b8e8d4c-1f2a-4b3c-9d4e-5f6a7b8c9d0e'),
    ).toBeNull();
  });

  it('committee seat keys round-trip, a person key with a pipe included', () => {
    const seat = committeeSeatKey('congress-committee:SSAF', 'bioguide:X000001');
    expect(seat).toBe('congress-committee:SSAF|bioguide:X000001');
    expect(parseCommitteeSeatKey(seat)).toEqual({
      committeeKey: 'congress-committee:SSAF',
      personKey: 'bioguide:X000001',
    });
    const piped = committeeSeatKey(`openstates:${ORG}`, 'filing:ZZ|a|b');
    expect(parseCommitteeSeatKey(piped)).toEqual({
      committeeKey: `openstates:${ORG}`,
      personKey: 'filing:ZZ|a|b',
    });
    expect(() => committeeSeatKey('congress-committee:SSA', 'bioguide:X000001')).toThrow(
      RangeError,
    );
    expect(() => committeeSeatKey('congress-committee:SSAF', '')).toThrow(RangeError);
    expect(parseCommitteeSeatKey('congress-committee:SSAF')).toBeNull();
    expect(parseCommitteeSeatKey('congress-committee:SSAF|')).toBeNull();
  });

  it('session period keys replace spaces', () => {
    expect(sessionPeriodKey('2023 Special Session 1')).toBe('s2023-Special-Session-1');
    expect(sessionPeriodKey('2025-2026')).toBe('s2025-2026');
    expect(sessionPeriodKey('89(1)')).toBe('s89-1-');
    expect(sessionPeriodKey('2023  /  2024')).toBe('s2023-2024');
    expect(() => sessionPeriodKey('')).toThrow(RangeError);
  });

  it('a session period key is cut to 60 characters after the s', () => {
    const key = sessionPeriodKey('x'.repeat(70));
    expect(key).toBe(`s${'x'.repeat(60)}`);
    expect(parseAttendanceKey(`tx-house|openstates:p|${key}`)?.periodKind).toBe('session');
  });

  it('attendance keys round-trip', () => {
    const congress = attendanceKey('us-house', 'bioguide:X000001', 'c119');
    expect(congress).toBe('us-house|bioguide:X000001|c119');
    expect(parseAttendanceKey(congress)).toEqual({
      bodyKey: 'us-house',
      personKey: 'bioguide:X000001',
      periodKey: 'c119',
      periodKind: 'congress',
    });
    const session = attendanceKey(
      'tx-house',
      'openstates:ocd-person/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
      sessionPeriodKey('89(1)'),
    );
    expect(parseAttendanceKey(session)).toEqual({
      bodyKey: 'tx-house',
      personKey: 'openstates:ocd-person/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
      periodKey: 's89-1-',
      periodKind: 'session',
    });
    const term = attendanceKey('us-senate', 'filing:ZZ|a|b', 'term');
    expect(parseAttendanceKey(term)).toEqual({
      bodyKey: 'us-senate',
      personKey: 'filing:ZZ|a|b',
      periodKey: 'term',
      periodKind: 'term',
    });
  });

  it('an attendance key with a bad part is refused', () => {
    expect(() => attendanceKey('us-house', 'bioguide:X000001', 'c0')).toThrow(RangeError);
    expect(() => attendanceKey('us-house', 'bioguide:X000001', 'c1191')).toThrow(RangeError);
    expect(() => attendanceKey('us-house', 'bioguide:X000001', 's')).toThrow(RangeError);
    expect(() => attendanceKey('us-house', 'bioguide:X000001', 's a')).toThrow(RangeError);
    expect(() => attendanceKey('us-house', 'bioguide:X000001', 'terms')).toThrow(RangeError);
    expect(() => attendanceKey('legistar:seattle', 'bioguide:X000001', 'term')).toThrow(RangeError);
    expect(() => attendanceKey('us-house', '', 'term')).toThrow(RangeError);
    expect(parseAttendanceKey('us-house|bioguide:X000001')).toBeNull();
    expect(parseAttendanceKey('us-house||term')).toBeNull();
    expect(parseAttendanceKey('us-house|bioguide:X000001|c007')).toBeNull();
    expect(parseAttendanceKey('xx-house|bioguide:X000001|term')).toBeNull();
  });
});

describe('executive action keys', () => {
  const ROUND_TRIPS: [Parameters<typeof executiveActionKey>[0], string][] = [
    [
      { scope: 'US', kind: 'bill_signed', ref: 'congress:119:hr:2102' },
      'exec:US:bill_signed:congress:119:hr:2102',
    ],
    [
      { scope: 'US', kind: 'bill_vetoed', ref: 'congress:118:sjres:9' },
      'exec:US:bill_vetoed:congress:118:sjres:9',
    ],
    [
      { scope: 'ZZ', kind: 'bill_line_item_veto', ref: `openstates:${BILL}` },
      `exec:ZZ:bill_line_item_veto:openstates:${BILL}`,
    ],
    [
      { scope: 'US', kind: 'bill_pocket_veto', ref: 'congress:118:hr:7' },
      'exec:US:bill_pocket_veto:congress:118:hr:7',
    ],
    [
      { scope: 'ZZ', kind: 'bill_became_law_unsigned', ref: `openstates:${BILL}` },
      `exec:ZZ:bill_became_law_unsigned:openstates:${BILL}`,
    ],
    [
      { scope: 'ZZ', kind: 'veto_overridden', ref: `openstates:${BILL}@2025-04-02` },
      `exec:ZZ:veto_overridden:openstates:${BILL}@2025-04-02`,
    ],
    [{ scope: 'US', kind: 'executive_order', ref: '14148' }, 'exec:US:executive_order:14148'],
    [
      { scope: 'US', kind: 'tie_breaking_vote', ref: 'senate:119:1:72' },
      'exec:US:tie_breaking_vote:senate:119:1:72',
    ],
    [
      { scope: 'ZZ', kind: 'agreement_287g', ref: 'fixture-county-sheriff@2025-02-20' },
      'exec:ZZ:agreement_287g:fixture-county-sheriff@2025-02-20',
    ],
    [
      { scope: 'ZZ', kind: 'matter_vetoed', ref: 'legistar:fixture-city:4410@2025-06-11' },
      'exec:ZZ:matter_vetoed:legistar:fixture-city:4410@2025-06-11',
    ],
  ];

  it.each(ROUND_TRIPS.map(([parts, key]) => [parts.kind, parts, key] as const))(
    '%s round-trips',
    (_kind, parts, key) => {
      expect(executiveActionKey(parts)).toBe(key);
      expect(parseExecutiveActionKey(key)).toEqual(parts);
    },
  );

  it('covers every kind', () => {
    expect(new Set(ROUND_TRIPS.map(([parts]) => parts.kind)).size).toBe(10);
  });

  it('a key over 300 characters is refused by the builder and the parser', () => {
    const ref = '9'.repeat(300 - 'exec:US:executive_order:'.length);
    expect(executiveActionKey({ scope: 'US', kind: 'executive_order', ref })).toHaveLength(300);
    expect(() =>
      executiveActionKey({ scope: 'US', kind: 'executive_order', ref: `${ref}9` }),
    ).toThrow(RangeError);
    expect(parseExecutiveActionKey(`exec:US:executive_order:${ref}9`)).toBeNull();
  });

  it('a reference of the wrong form for its kind is refused', () => {
    expect(() =>
      executiveActionKey({ scope: 'US', kind: 'bill_signed', ref: 'senate:119:1:72' }),
    ).toThrow(RangeError);
    expect(() =>
      executiveActionKey({ scope: 'US', kind: 'veto_overridden', ref: 'congress:118:hr:7' }),
    ).toThrow(RangeError);
    expect(() =>
      executiveActionKey({
        scope: 'ZZ',
        kind: 'agreement_287g',
        ref: 'Fixture Sheriff@2025-02-20',
      }),
    ).toThrow(RangeError);
    expect(() =>
      executiveActionKey({
        scope: 'ZZ',
        kind: 'matter_vetoed',
        ref: 'legistar:fixture-city:4410@2025-02-30',
      }),
    ).toThrow(RangeError);
    expect(() =>
      executiveActionKey({ scope: 'US', kind: 'tie_breaking_vote', ref: 'congress:119:hr:2102' }),
    ).toThrow(RangeError);
    expect(() => executiveActionKey({ scope: 'US', kind: 'executive_order', ref: '' })).toThrow(
      RangeError,
    );
    expect(() => executiveActionKey({ scope: 'us', kind: 'executive_order', ref: '1' })).toThrow(
      RangeError,
    );
  });

  it('the parser returns null for anything that is not exactly the form', () => {
    expect(parseExecutiveActionKey('exec:US:proclamation:10886')).toBeNull();
    expect(parseExecutiveActionKey('exec:USA:executive_order:14148')).toBeNull();
    expect(parseExecutiveActionKey('exec:US:executive_order:')).toBeNull();
    expect(parseExecutiveActionKey('exec:US:bill_signed:congress:119:hr')).toBeNull();
    expect(parseExecutiveActionKey('US:executive_order:14148')).toBeNull();
    expect(parseExecutiveActionKey('exec:US:executive_order:14 148')).toBeNull();
  });
});

describe('executive action label keys', () => {
  const ORDER = 'exec:US:executive_order:14148';
  const AGREEMENT = 'exec:ZZ:agreement_287g:fixture-county-sheriff@2025-02-20';
  const FAMILY = familyKey('policing-justice', 'fixture-family');

  it('round-trips a family label and a label with no family', () => {
    const withFamily = executiveActionLabelKey(ORDER, 'policing-justice', FAMILY);
    expect(withFamily).toBe(`${ORDER}|policing-justice|${FAMILY}`);
    expect(parseExecutiveActionLabelKey(withFamily)).toEqual({
      actionKey: ORDER,
      issueId: 'policing-justice',
      familyId: FAMILY,
    });
    const rule = executiveActionLabelKey(AGREEMENT, 'policing-justice', null);
    expect(rule).toBe(`${AGREEMENT}|policing-justice|`);
    expect(parseExecutiveActionLabelKey(rule)).toEqual({
      actionKey: AGREEMENT,
      issueId: 'policing-justice',
      familyId: null,
    });
  });

  it('reads an order number that holds a bar from the last two parts', () => {
    const action = 'exec:ZZ:executive_order:2025|7';
    expect(parseExecutiveActionKey(action)).not.toBeNull();
    const key = executiveActionLabelKey(action, 'schools', null);
    expect(parseExecutiveActionLabelKey(key)).toEqual({
      actionKey: action,
      issueId: 'schools',
      familyId: null,
    });
  });

  it('refuses a measure key, an unknown issue and a family of another issue', () => {
    expect(() => executiveActionLabelKey('congress:119:hr:1', 'schools', null)).toThrow(RangeError);
    expect(() => executiveActionLabelKey(ORDER, 'not-an-issue', null)).toThrow(RangeError);
    expect(() => executiveActionLabelKey(ORDER, 'schools', FAMILY)).toThrow(RangeError);
    expect(parseExecutiveActionLabelKey(`${ORDER}|schools|${FAMILY}`)).toBeNull();
    expect(parseExecutiveActionLabelKey(`${ORDER}|not-an-issue|`)).toBeNull();
    expect(parseExecutiveActionLabelKey(`congress:119:hr:1|schools|`)).toBeNull();
    expect(parseExecutiveActionLabelKey(ORDER)).toBeNull();
    expect(parseExecutiveActionLabelKey(`${ORDER}|schools`)).toBeNull();
  });
});

describe('local keys', () => {
  const CITY = 'legistar:fixture-city';
  const ITEM = `${CITY}:91001`;

  it('reads a local body, matter or event item and version, and nothing else', () => {
    for (const key of [
      CITY,
      'legistar:socrata-austin',
      'legistar:minutes-fixture-city-zz-council',
    ]) {
      expect(isLocalBodyKey(key), key).toBe(true);
    }
    for (const key of [
      'legistar:',
      'legistar:Fixture-City',
      'legistar:fixture--city',
      ITEM,
      'us-house',
      'zz-house',
    ]) {
      expect(isLocalBodyKey(key), key).toBe(false);
    }
    expect(isLocalItemKey(ITEM)).toBe(true);
    expect(isLocalItemKey(`${CITY}:${'9'.repeat(15)}`)).toBe(true);
    for (const key of [
      CITY,
      `${CITY}:`,
      `${CITY}:9x`,
      `${CITY}:${'9'.repeat(16)}`,
      `openstates:${VOTE}`,
      'house:119:2:323',
    ]) {
      expect(isLocalItemKey(key), key).toBe(false);
    }
    expect(isLocalVersionCode('t0123456789ab')).toBe(true);
    expect(isLocalVersionCode('title')).toBe(true);
    for (const code of ['eh', 't0123456789a', 't0123456789AB', '']) {
      expect(isLocalVersionCode(code), code).toBe(false);
    }
    expect(isLocalVersionKey(`${CITY}:81001@t0123456789ab`)).toBe(true);
    expect(isLocalVersionKey(`${CITY}:81001@title`)).toBe(true);
    expect(isLocalVersionKey(`${CITY}:81001@eh`)).toBe(false);
    expect(isLocalVersionKey(`congress:119:hr:2102@t0123456789ab`)).toBe(false);
  });

  it('the parsers of the Congress and state forms still refuse every local key', () => {
    expect(parseBodyKey(CITY)).toBeNull();
    expect(parseMeasureKey(`${CITY}:81001`)).toBeNull();
    expect(parseRollCallKey(ITEM)).toBeNull();
    expect(parseMemberVoteKey(`${ITEM}|bioguide:A000370`)).toBeNull();
  });

  it('builds and parses a local member vote key, a person key with a pipe included', () => {
    for (const personKey of ['bioguide:A000370', 'filing:ZZ|fixture|2026-11-03|office|Name']) {
      const key = localMemberVoteKey({ rollCallKey: ITEM, personKey });
      expect(key).toBe(`${ITEM}|${personKey}`);
      expect(parseLocalMemberVoteKey(key)).toEqual({ rollCallKey: ITEM, personKey });
    }
    expect(() => localMemberVoteKey({ rollCallKey: CITY, personKey: 'bioguide:A000370' })).toThrow(
      RangeError,
    );
    expect(() => localMemberVoteKey({ rollCallKey: ITEM, personKey: '' })).toThrow(RangeError);
    expect(() => localMemberVoteKey({ rollCallKey: ITEM, personKey: 'x'.repeat(600) })).toThrow(
      RangeError,
    );
    for (const key of [
      ITEM,
      `${ITEM}|`,
      `${CITY}|bioguide:A000370`,
      `house:119:2:323|bioguide:A000370`,
      `${ITEM}|a\u0001b`,
    ]) {
      expect(parseLocalMemberVoteKey(key), key).toBeNull();
    }
  });
});
