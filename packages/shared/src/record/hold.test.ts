import { describe, expect, it } from 'vitest';
import type { RecordReportReason, RecordTargetType } from '../schemas/record.ts';
import { HOLD_GUARD_DAYS, decideHold, normaliseSourceUrl, reasonsFor } from './hold.ts';
import { FEC_HOSTS } from './source-hosts.ts';

const MEASURE = 'congress:119:hr:1234';
const OTHER_MEASURE = 'congress:119:hr:1235';
const VOTE_PAGE = 'https://clerk.house.gov/Votes/2025123';
const FEC_PAGE = 'https://docquery.fec.gov/cgi-bin/forms/C99999901/90000001/';
const QUOTE_PAGE = 'https://fixture-person.example.test/issues';
const BODY_HOSTS = ['clerk.house.gov', 'www.congress.gov'];
const PERSON_HOSTS = ['fixture-person.example.test'];

const TARGETS: Readonly<Record<RecordTargetType, { key: string; page: string; hosts: string[] }>> =
  {
    member_vote: {
      key: 'house:119:1:123|bioguide:X000001',
      page: VOTE_PAGE,
      hosts: BODY_HOSTS,
    },
    measure_label: { key: MEASURE, page: VOTE_PAGE, hosts: BODY_HOSTS },
    claim: {
      key: 'bioguide:X000001|us-house|fixture.family|votes',
      page: VOTE_PAGE,
      hosts: BODY_HOSTS,
    },
    person_quote: {
      key: 'bioguide:X000001|fixture|0123456789abcdef',
      page: QUOTE_PAGE,
      hosts: PERSON_HOSTS,
    },
    money_row: {
      key: 'fec:2026:C99999801:C99999901:direct',
      page: FEC_PAGE,
      hosts: [...FEC_HOSTS],
    },
    topic_line: { key: 'bioguide:X000001|fixture', page: FEC_PAGE, hosts: [...FEC_HOSTS] },
    entity_topic_link: { key: 'fec:C99999901|fixture', page: FEC_PAGE, hosts: [...FEC_HOSTS] },
    entity_link: {
      key: 'fec:C99999901|connected_org|fec:C99999902|',
      page: FEC_PAGE,
      hosts: [...FEC_HOSTS],
    },
    entity_platform: { key: 'fec:C99999901', page: FEC_PAGE, hosts: [...FEC_HOSTS] },
    finance_link: { key: 'bioguide:X000001|H9ZZ00001|2026', page: FEC_PAGE, hosts: [...FEC_HOSTS] },
    funding_none: {
      key: 'bioguide:X000001|federal|2026|ie_none',
      page: FEC_PAGE,
      hosts: [...FEC_HOSTS],
    },
    person_document: {
      key: 'doc:house-ethics:0123456789abcdef0123456789abcdef01234567',
      page: 'https://ethics.house.gov/fixture-statement/',
      hosts: ['ethics.house.gov'],
    },
    committee_assignment: {
      key: 'congress-committee:HSAG|bioguide:X000001',
      page: 'https://clerk.house.gov/committees/AG00',
      hosts: ['clerk.house.gov'],
    },
    executive_action: {
      key: 'exec:ZZ:governor:fixture-1',
      page: 'https://governor.fixture.example.test/actions/1',
      hosts: ['governor.fixture.example.test'],
    },
  };

const ALL_TARGETS = Object.keys(TARGETS) as RecordTargetType[];

function decide(
  targetType: RecordTargetType,
  over: {
    reason?: RecordReportReason;
    sourceUrl?: string;
    activeHoldId?: string | null;
    measureKey?: string | null;
    measureInEvidence?: boolean;
    rejectedSources?: readonly string[];
  } = {},
) {
  const t = TARGETS[targetType];
  return decideHold({
    targetType,
    targetKey: t.key,
    reason: over.reason ?? reasonsFor(targetType)[0] ?? 'wrong_value',
    measureKey: over.measureKey === undefined ? null : over.measureKey,
    measureInEvidence: over.measureInEvidence ?? false,
    sourceUrl: over.sourceUrl ?? t.page,
    allowedHosts: t.hosts,
    activeHoldId: over.activeHoldId ?? null,
    rejectedSources: over.rejectedSources ?? [],
  });
}

describe('reasonsFor', () => {
  it("each target's reasons in the table's order", () => {
    expect(reasonsFor('member_vote')).toEqual(['wrong_value', 'wrong_person']);
    expect(reasonsFor('measure_label')).toEqual(['wrong_value', 'wrong_placement']);
    expect(reasonsFor('claim')).toEqual(['wrong_value']);
    expect(reasonsFor('person_quote')).toEqual(['not_theirs', 'newer_statement']);
    expect(reasonsFor('money_row')).toEqual(['wrong_value', 'wrong_person', 'not_netted']);
    expect(reasonsFor('topic_line')).toEqual(['missing', 'wrong_value']);
    expect(reasonsFor('entity_topic_link')).toEqual(['wrong_placement']);
    expect(reasonsFor('entity_link')).toEqual(['wrong_value']);
    expect(reasonsFor('entity_platform')).toEqual(['wrong_value']);
    expect(reasonsFor('finance_link')).toEqual(['wrong_person']);
    expect(reasonsFor('funding_none')).toEqual(['missing']);
    expect(reasonsFor('person_document')).toEqual(['wrong_person', 'wrong_value']);
    expect(reasonsFor('committee_assignment')).toEqual([
      'wrong_value',
      'wrong_person',
      'not_theirs',
      'missing',
    ]);
    expect(reasonsFor('executive_action')).toEqual([
      'wrong_value',
      'wrong_person',
      'not_theirs',
      'missing',
    ]);
  });
});

describe('decideHold, each row of the table with an allowed host', () => {
  it('member_vote holds itself, for each of its reasons', () => {
    for (const reason of reasonsFor('member_vote')) {
      expect(decide('member_vote', { reason })).toEqual({
        kind: 'hold',
        holdTargetType: 'member_vote',
        holdTargetKey: TARGETS.member_vote.key,
      });
    }
  });

  it('measure_label holds the measure, for each of its reasons', () => {
    for (const reason of reasonsFor('measure_label')) {
      expect(decide('measure_label', { reason, measureKey: MEASURE })).toEqual({
        kind: 'hold',
        holdTargetType: 'measure_label',
        holdTargetKey: MEASURE,
      });
    }
    // With no measure key passed, the target key is the measure key.
    expect(decide('measure_label')).toEqual({
      kind: 'hold',
      holdTargetType: 'measure_label',
      holdTargetKey: MEASURE,
    });
  });

  it('claim with a measure in its evidence holds that measure', () => {
    expect(decide('claim', { measureKey: MEASURE, measureInEvidence: true })).toEqual({
      kind: 'hold',
      holdTargetType: 'measure_label',
      holdTargetKey: MEASURE,
    });
  });

  it('claim without a measure key, or with one not in its evidence, queues', () => {
    expect(decide('claim')).toEqual({ kind: 'queue' });
    expect(decide('claim', { measureKey: MEASURE, measureInEvidence: false })).toEqual({
      kind: 'queue',
    });
  });

  it('person_quote: not_theirs holds the quote, newer_statement queues', () => {
    expect(decide('person_quote', { reason: 'not_theirs' })).toEqual({
      kind: 'hold',
      holdTargetType: 'person_quote',
      holdTargetKey: TARGETS.person_quote.key,
    });
    expect(decide('person_quote', { reason: 'newer_statement' })).toEqual({ kind: 'queue' });
  });

  it('topic_line holds the line, for each of its reasons', () => {
    for (const reason of reasonsFor('topic_line')) {
      expect(decide('topic_line', { reason })).toEqual({
        kind: 'hold',
        holdTargetType: 'topic_line',
        holdTargetKey: TARGETS.topic_line.key,
      });
    }
  });

  it('entity_topic_link holds the placement', () => {
    expect(decide('entity_topic_link')).toEqual({
      kind: 'hold',
      holdTargetType: 'entity_topic_link',
      holdTargetKey: TARGETS.entity_topic_link.key,
    });
  });

  it('entity_platform queues with no hold', () => {
    expect(decide('entity_platform')).toEqual({ kind: 'queue' });
  });

  it('a money row, a fact, a finance link and a none line hold themselves', () => {
    for (const targetType of [
      'money_row',
      'entity_link',
      'finance_link',
      'funding_none',
    ] as const) {
      for (const reason of reasonsFor(targetType)) {
        expect(decide(targetType, { reason })).toEqual({
          kind: 'hold',
          holdTargetType: targetType,
          holdTargetKey: TARGETS[targetType].key,
        });
      }
    }
  });
});

describe('decideHold, refusals, joins and the guard', () => {
  it('each target with a host that is not allowed refuses source_not_official', () => {
    for (const targetType of ALL_TARGETS) {
      for (const sourceUrl of [
        'https://example.test/x',
        'https://voteview.com/rollcall/RH1190123',
        'http://clerk.house.gov/Votes/2025123',
        'https://docquery.fec.gov.example.com/x',
      ]) {
        expect(
          decide(targetType, { sourceUrl, measureKey: MEASURE, measureInEvidence: true }),
        ).toEqual({ kind: 'refuse', code: 'source_not_official' });
      }
    }
  });

  it('a queue-only report without an official source is refused too', () => {
    expect(decide('entity_platform', { sourceUrl: 'https://example.test/x' })).toEqual({
      kind: 'refuse',
      code: 'source_not_official',
    });
    expect(
      decide('person_quote', { reason: 'newer_statement', sourceUrl: 'https://example.test/x' }),
    ).toEqual({ kind: 'refuse', code: 'source_not_official' });
  });

  it('a second report on a held measure joins', () => {
    const holdId = '01900000-0000-7000-8000-000000000001';
    expect(decide('measure_label', { measureKey: MEASURE, activeHoldId: holdId })).toEqual({
      kind: 'join',
      holdId,
    });
    expect(
      decide('claim', { measureKey: MEASURE, measureInEvidence: true, activeHoldId: holdId }),
    ).toEqual({ kind: 'join', holdId });
    expect(decide('member_vote', { activeHoldId: holdId })).toEqual({ kind: 'join', holdId });
    // The join comes before the guard: a held measure takes every further report.
    expect(
      decide('measure_label', {
        measureKey: MEASURE,
        activeHoldId: holdId,
        rejectedSources: [normaliseSourceUrl(VOTE_PAGE) ?? ''],
      }),
    ).toEqual({ kind: 'join', holdId });
  });

  it('a rejected source on the same measure refuses measure_recently_reviewed and a different page holds', () => {
    const rejected = [normaliseSourceUrl(`${VOTE_PAGE}/#top`) ?? ''];
    expect(decide('measure_label', { measureKey: MEASURE, rejectedSources: rejected })).toEqual({
      kind: 'refuse',
      code: 'measure_recently_reviewed',
    });
    expect(
      decide('claim', { measureKey: MEASURE, measureInEvidence: true, rejectedSources: rejected }),
    ).toEqual({ kind: 'refuse', code: 'measure_recently_reviewed' });
    expect(
      decide('measure_label', {
        measureKey: MEASURE,
        sourceUrl: 'https://clerk.house.gov/Votes/2025124',
        rejectedSources: rejected,
      }),
    ).toEqual({ kind: 'hold', holdTargetType: 'measure_label', holdTargetKey: MEASURE });
    // With nothing rejected in the window (the caller leaves older rejections out), it holds.
    expect(decide('measure_label', { measureKey: OTHER_MEASURE, rejectedSources: [] })).toEqual({
      kind: 'hold',
      holdTargetType: 'measure_label',
      holdTargetKey: OTHER_MEASURE,
    });
  });

  it('the guard applies to measures only', () => {
    const rejected = [normaliseSourceUrl(VOTE_PAGE) ?? ''];
    expect(decide('member_vote', { rejectedSources: rejected })).toEqual({
      kind: 'hold',
      holdTargetType: 'member_vote',
      holdTargetKey: TARGETS.member_vote.key,
    });
  });

  it('the guard is 30 days', () => {
    expect(HOLD_GUARD_DAYS).toBe(30);
  });

  it('a reason outside the target list throws RangeError', () => {
    expect(() => decide('finance_link', { reason: 'wrong_value' })).toThrow(RangeError);
    expect(() => decide('funding_none', { reason: 'not_netted' })).toThrow(RangeError);
    expect(() => decide('member_vote', { reason: 'missing' })).toThrow(RangeError);
    expect(() => decide('claim', { reason: 'wrong_placement' })).toThrow(RangeError);
    expect(() => decide('person_quote', { reason: 'wrong_value' })).toThrow(RangeError);
  });
});

describe('normaliseSourceUrl', () => {
  it('drops the fragment and one trailing slash and lower-cases the host', () => {
    expect(normaliseSourceUrl('https://Clerk.House.GOV/Votes/2025123/#section')).toBe(
      'https://clerk.house.gov/Votes/2025123',
    );
    expect(normaliseSourceUrl('https://clerk.house.gov/Votes/2025123?a=1#x')).toBe(
      'https://clerk.house.gov/Votes/2025123?a=1',
    );
    expect(normaliseSourceUrl('https://clerk.house.gov/Votes//')).toBe(
      'https://clerk.house.gov/Votes/',
    );
  });

  it('two spellings of one page compare equal', () => {
    expect(normaliseSourceUrl('https://CLERK.house.gov/Votes/2025123/')).toBe(
      normaliseSourceUrl('https://clerk.house.gov/Votes/2025123#top'),
    );
  });

  it('a URL parseSafeUrl refuses is null', () => {
    expect(normaliseSourceUrl('http://clerk.house.gov/Votes/2025123')).toBeNull();
    expect(normaliseSourceUrl('https://user:pw@clerk.house.gov/x')).toBeNull();
    expect(normaliseSourceUrl(`https://clerk.house.gov/${'a'.repeat(200)}`)).toBeNull();
  });
});
