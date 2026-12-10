import { createReadStream, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { decodeRestoredTable } from '../../../sources/openstates-dump/tables.ts';
import type { DumpRow, DumpTableName } from '../../../sources/openstates-dump/tables.ts';
import type { RawMembership } from '../../openstates-build.ts';
import { NameIndex, OwnSiteFormatError, billKey, dumpNameLinks } from './common.ts';
import type { OwnSiteContext } from './common.ts';
import {
  easternTime,
  parseRollCalls,
  parseVoteHistory,
  rollCallsFrom,
  transcriptUrl,
  voteHistoryUrl,
} from './nc-votes.ts';

const HERE = import.meta.dirname;
const PAGES = join(HERE, '__fixtures__', 'nc-votes');
/** The excerpt of the 2026-11 Open States dump that the records tests already keep. */
const DUMP = join(HERE, '..', '..', '__fixtures__', 'openstates');

const page = (name: string): string => readFileSync(join(PAGES, name), 'utf8');

async function table(name: DumpTableName): Promise<DumpRow[]> {
  const rows: DumpRow[] = [];
  for await (const row of decodeRestoredTable(
    createReadStream(join(DUMP, `${name}.txt`)),
    name,
    () => true,
  )) {
    rows.push(row);
  }
  return rows;
}

const NC = 'ocd-jurisdiction/country:us/state:nc/government';
/** The dump's vote events of the three transcripts kept here. */
const H2 = 'ocd-vote/f9512d52-0e9c-4f1f-9a0e-815b5a444bc1';
const H7 = 'ocd-vote/f56d9c66-6340-462a-9761-1b2951f58ede';
const S697 = 'ocd-vote/96b6d2db-d97d-48b2-ae4d-6d3adc64a965';

type Dump = {
  events: DumpRow[];
  counts: DumpRow[];
  votes: DumpRow[];
  sources: DumpRow[];
  memberships: Map<string, RawMembership[]>;
  chambers: Record<string, string>;
  sessions: OwnSiteContext['sessions'];
  bills: Map<string, string>;
};

let dump: Dump;

beforeAll(async () => {
  const [events, counts, votes, sources, memberRows, orgs, sessions, bills] = await Promise.all([
    table('opencivicdata_voteevent'),
    table('opencivicdata_votecount'),
    table('opencivicdata_personvote'),
    table('opencivicdata_votesource'),
    table('opencivicdata_membership'),
    table('opencivicdata_organization'),
    table('opencivicdata_legislativesession'),
    table('opencivicdata_bill'),
  ]);
  const memberships = new Map<string, RawMembership[]>();
  for (const row of memberRows) {
    const person = row['person_id'] ?? '';
    const list = memberships.get(person) ?? [];
    list.push({
      orgId: row['organization_id'] ?? '',
      start: row['start_date'] === '' ? null : (row['start_date'] ?? null),
      end: row['end_date'] === '' ? null : (row['end_date'] ?? null),
    });
    memberships.set(person, list);
  }
  const chambers: Record<string, string> = {};
  for (const org of orgs) {
    if (org['jurisdiction_id'] !== NC) continue;
    if (org['classification'] === 'lower') chambers['nc-house'] = org['id'] ?? '';
    if (org['classification'] === 'upper') chambers['nc-senate'] = org['id'] ?? '';
  }
  dump = {
    events,
    counts,
    votes,
    sources,
    memberships,
    chambers,
    sessions: sessions
      .filter((s) => s['jurisdiction_id'] === NC)
      .map((s) => ({
        id: s['id'] ?? '',
        identifier: s['identifier'] ?? '',
        start: s['start_date'] ?? null,
        end: s['end_date'] ?? null,
      })),
    bills: new Map(
      bills.map((b) => [
        billKey(b['legislative_session_id'] ?? '', b['identifier'] ?? ''),
        b['id'] ?? '',
      ]),
    ),
  };
});

/**
 * A context whose name links come from the dump's linked rows of every vote event but `hide`, so
 * a transcript's names are linked through the other roll calls Open States linked them on.
 */
function context(
  url: string,
  hide: string,
  extra: Partial<OwnSiteContext> & {
    aliases?: { source_name: string; person: string }[];
    memberships?: Map<string, RawMembership[]>;
  } = {},
): OwnSiteContext {
  const events = dump.events.filter((e) => e['id'] !== hide);
  const votes = dump.votes.filter((v) => v['vote_event_id'] !== hide);
  return {
    url,
    chambers: dump.chambers,
    sessions: dump.sessions,
    bills: dump.bills,
    names: new NameIndex({
      dumpLinks: dumpNameLinks(events, votes),
      aliases: extra.aliases ?? [],
      memberships: extra.memberships ?? dump.memberships,
    }),
    ...(extra.from === undefined ? {} : { from: extra.from }),
  };
}

function dumpEvent(id: string): DumpRow {
  const event = dump.events.find((e) => e['id'] === id);
  if (event === undefined) throw new Error(`no dump event ${id}`);
  return event;
}

function dumpCounts(id: string): Map<string, string> {
  return new Map(
    dump.counts.filter((c) => c['vote_event_id'] === id).map((c) => [c['option'], c['value']]),
  ) as Map<string, string>;
}

function dumpVotes(id: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const v of dump.votes) {
    if (v['vote_event_id'] === id && (v['voter_id'] ?? '') !== '') {
      out.set(v['voter_id'] ?? '', v['option'] ?? '');
    }
  }
  return out;
}

describe('nc-votes transcripts', () => {
  it('reads House roll call 2 of the 2026 extra session as the dump holds it', () => {
    const url = transcriptUrl('2025E1', 'H', 2);
    const result = parseRollCalls(page('RollCallVoteTranscript-2025E1-H-2.html'), context(url, H2));
    const event = dumpEvent(H2);
    expect(result.rows.opencivicdata_voteevent).toHaveLength(1);
    const row = result.rows.opencivicdata_voteevent[0];
    expect(row?.['id']).toMatch(
      /^ocd-vote\/[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );
    expect(row?.['motion_text']).toBe(event['motion_text']);
    expect(row?.['motion_text']).toBe('R2 For Adoption M4 Previous Question');
    expect(row?.['motion_classification']).toBe(event['motion_classification']);
    expect(row?.['start_date']).toBe(event['start_date']);
    expect(row?.['start_date']).toBe('2026-10-07T13:15:00-04:00');
    expect(row?.['result']).toBe(event['result']);
    expect(row?.['organization_id']).toBe(event['organization_id']);
    expect(row?.['legislative_session_id']).toBe(event['legislative_session_id']);
    expect(row?.['bill_id']).toBe(event['bill_id']);

    // The tallies are the dump's vote counts, option for option.
    const counts = new Map(
      result.rows.opencivicdata_votecount.map((c) => [c['option'], c['value']]),
    );
    expect(counts).toEqual(dumpCounts(H2));
    expect([...counts]).toEqual([
      ['yes', '70'],
      ['no', '43'],
      ['not voting', '1'],
      ['absent', '6'],
      ['excused', '0'],
    ]);

    // The source is the dump's source URL and dedupe key.
    const source = dump.sources.find((s) => s['vote_event_id'] === H2)?.['url'];
    expect(result.rows.opencivicdata_votesource.map((s) => s['url'])).toEqual([source]);
    expect(result.rollCalls[0]?.dedupeKey).toBe(source);
    expect(result.rollCalls[0]).toMatchObject({
      bodyKey: 'nc-house',
      voteDate: '2026-10-07',
      billIdentifier: 'HR 1',
    });

    // Every member vote written is the dump's vote for that person; no name is kept.
    const theirs = dumpVotes(H2);
    const ours = result.rows.opencivicdata_personvote;
    for (const vote of ours) {
      expect(vote['voter_name']).toBeNull();
      expect(theirs.get(vote['voter_id'] ?? '')).toBe(vote['option']);
    }
    const listed = 70 + 43 + 1 + 6;
    expect(
      (result.counts['members_linked'] ?? 0) +
        (result.counts['members_unmatched'] ?? 0) +
        (result.counts['members_ambiguous'] ?? 0),
    ).toBe(listed);
    expect(ours).toHaveLength(result.counts['members_linked'] ?? 0);
    expect(result.counts['members_linked']).toBe(116);
    // Four names no other roll call of the excerpt links to a person (the dump itself carries no
    // id for `JohnLowery` and `Helfrich`): counted, never written.
    expect(result.counts['members_unmatched']).toBe(4);
    expect(result.reports).toEqual([]);
  });

  it('reads House roll call 7 and Senate roll call 697 with the dump values', () => {
    for (const [name, url, id] of [
      ['RollCallVoteTranscript-2025E1-H-7.html', transcriptUrl('2025E1', 'H', 7), H7],
      ['RollCallVoteTranscript-2025-S-697.html', transcriptUrl('2025', 'S', 697), S697],
    ] as const) {
      const result = parseRollCalls(page(name), context(url, id));
      const event = dumpEvent(id);
      const row = result.rows.opencivicdata_voteevent[0];
      for (const column of [
        'motion_text',
        'start_date',
        'result',
        'organization_id',
        'legislative_session_id',
        'bill_id',
      ]) {
        expect(row?.[column], `${name} ${column}`).toBe(event[column]);
      }
      expect(
        new Map(result.rows.opencivicdata_votecount.map((c) => [c['option'], c['value']])),
      ).toEqual(dumpCounts(id));
      const theirs = dumpVotes(id);
      for (const vote of result.rows.opencivicdata_personvote) {
        expect(theirs.get(vote['voter_id'] ?? ''), name).toBe(vote['option']);
      }
      expect(result.reports).toEqual([]);
    }
  });

  it('counts a member it cannot link and writes no row for them', () => {
    const url = transcriptUrl('2025', 'S', 697);
    const body = page('RollCallVoteTranscript-2025-S-697.html');
    const full = parseRollCalls(body, context(url, ''));
    expect(full.counts['members_unmatched'] ?? 0).toBe(0);
    expect(full.rows.opencivicdata_personvote).toHaveLength(50);

    // Without the dump's link for one member, that member is counted and left out.
    const hidden = dump.votes.find(
      (v) => v['vote_event_id'] === S697 && v['voter_name'] === 'Berger',
    );
    const person = hidden?.['voter_id'] ?? '';
    expect(person).not.toBe('');
    const votes = dump.votes.filter((v) => v['voter_id'] !== person);
    const ctx: OwnSiteContext = {
      ...context(url, ''),
      names: new NameIndex({
        dumpLinks: dumpNameLinks(dump.events, votes),
        aliases: [],
        memberships: dump.memberships,
      }),
    };
    const result = parseRollCalls(body, ctx);
    expect(result.counts['members_unmatched']).toBe(1);
    expect(result.rows.opencivicdata_personvote).toHaveLength(49);
    expect(result.rows.opencivicdata_personvote.map((v) => v['voter_id'])).not.toContain(person);
    // The tallies stay the page's.
    expect(result.rows.opencivicdata_votecount.find((c) => c['option'] === 'yes')?.['value']).toBe(
      '34',
    );

    // A reviewed alias links the name again, inside the person's Senate service.
    const aliased = parseRollCalls(body, {
      ...ctx,
      names: new NameIndex({
        dumpLinks: dumpNameLinks(dump.events, votes),
        aliases: [{ source_name: 'Berger', person: `openstates:${person}` }],
        memberships: dump.memberships,
      }),
    });
    expect(aliased.counts['members_unmatched'] ?? 0).toBe(0);
    expect(aliased.rows.opencivicdata_personvote.map((v) => v['voter_id'])).toContain(person);

    // With the person's Senate service ending the day before the vote, the alias links nothing.
    const ended = new Map(dump.memberships);
    ended.set(
      person,
      (dump.memberships.get(person) ?? []).map((m) =>
        m.orgId === dump.chambers['nc-senate'] ? { ...m, end: '2026-07-28' } : m,
      ),
    );
    const outside = parseRollCalls(body, {
      ...ctx,
      names: new NameIndex({
        dumpLinks: dumpNameLinks(dump.events, votes),
        aliases: [{ source_name: 'Berger', person: `openstates:${person}` }],
        memberships: ended,
      }),
    });
    expect(outside.counts['members_unmatched']).toBe(1);
    expect(outside.rows.opencivicdata_personvote.map((v) => v['voter_id'])).not.toContain(person);
  });

  it('leaves a name two serving people answer to unlinked, counted ambiguous', () => {
    const url = transcriptUrl('2025', 'S', 697);
    const other = dump.votes.find((v) => v['vote_event_id'] === S697 && v['voter_name'] === 'Hise');
    const result = parseRollCalls(page('RollCallVoteTranscript-2025-S-697.html'), {
      ...context(url, ''),
      names: new NameIndex({
        dumpLinks: dumpNameLinks(dump.events, dump.votes),
        aliases: [{ source_name: 'Berger', person: `openstates:${other?.['voter_id'] ?? ''}` }],
        memberships: dump.memberships,
      }),
    });
    expect(result.counts['members_ambiguous']).toBe(1);
    expect(result.rows.opencivicdata_personvote).toHaveLength(49);
  });

  it('reports a roll call whose stated tally differs from the names listed', () => {
    const url = transcriptUrl('2025', 'S', 697);
    const body = page('RollCallVoteTranscript-2025-S-697.html').replace(
      '<span class="fw-bold">Ayes:</span> 34',
      '<span class="fw-bold">Ayes:</span> 35',
    );
    const result = parseRollCalls(body, context(url, ''));
    expect(result.counts['tally_mismatch']).toBe(1);
    expect(result.reports).toEqual([
      {
        voteEventId: result.rollCalls[0]?.voteEventId,
        sourceUrl: url,
        reason: 'tally_mismatch',
        detail: 'yes stated 35 listed 34',
      },
    ]);
    // The roll call is still written, with the page's stated tally.
    expect(result.rows.opencivicdata_votecount.find((c) => c['option'] === 'yes')?.['value']).toBe(
      '35',
    );
  });

  it('gives one roll call the same id on every read', () => {
    const url = transcriptUrl('2025', 'S', 697);
    const body = page('RollCallVoteTranscript-2025-S-697.html');
    const a = parseRollCalls(body, context(url, ''));
    const b = parseRollCalls(body, context(url, S697));
    expect(a.rollCalls[0]?.voteEventId).toBe(b.rollCalls[0]?.voteEventId);
    expect(a.rows.opencivicdata_votesource[0]?.['vote_event_id']).toBe(a.rollCalls[0]?.voteEventId);
  });

  it('leaves out a roll call before `from`, or of an unknown session or chamber', () => {
    const url = transcriptUrl('2025', 'S', 697);
    const body = page('RollCallVoteTranscript-2025-S-697.html');
    const early = parseRollCalls(body, { ...context(url, ''), from: '2026-07-30' });
    expect(early.rollCalls).toEqual([]);
    expect(early.counts['before_from']).toBe(1);
    const noSession = parseRollCalls(body, { ...context(url, ''), sessions: [] });
    expect(noSession.counts['session_unknown']).toBe(1);
    expect(noSession.rows.opencivicdata_voteevent).toEqual([]);
    const noChamber = parseRollCalls(body, { ...context(url, ''), chambers: {} });
    expect(noChamber.counts['chamber_unknown']).toBe(1);
  });

  it('refuses a page that is not the roll call its URL names', () => {
    const body = page('RollCallVoteTranscript-2025-S-697.html');
    expect(() => parseRollCalls(body, context(transcriptUrl('2025', 'S', 698), ''))).toThrow(
      OwnSiteFormatError,
    );
    expect(() =>
      parseRollCalls(
        '<html><body>Not found</body></html>',
        context(transcriptUrl('2025', 'S', 697), ''),
      ),
    ).toThrow(OwnSiteFormatError);
    expect(() =>
      parseRollCalls(body, context('https://www.ncleg.gov/Legislation/Votes/2025', '')),
    ).toThrow(OwnSiteFormatError);
  });
});

describe('nc-votes listing', () => {
  it('reads a chamber’s roll-call vote history', () => {
    const url = voteHistoryUrl('2025E1', 'H');
    const listed = parseVoteHistory(page('RollCallVoteHistory-2025E1-H.html'), url);
    expect(listed.length).toBeGreaterThan(0);
    const two = listed.find((rc) => rc.rollCall === 2);
    expect(two).toEqual({
      session: '2025E1',
      chamber: 'H',
      rollCall: 2,
      transcriptUrl: transcriptUrl('2025E1', 'H', 2),
      billIdentifier: 'HR 1',
      voteDate: '2026-10-07',
    });
    expect(listed.find((rc) => rc.rollCall === 1)?.billIdentifier).toBeNull();
    const numbers = rollCallsFrom(listed, '2026-10-07').map((rc) => rc.rollCall);
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
    expect(numbers).toContain(7);
    expect(rollCallsFrom(listed, '2026-10-09')).toEqual([]);
  });

  it('refuses a page without the vote-report table or a URL that is not a history', () => {
    expect(() => parseVoteHistory('<main></main>', voteHistoryUrl('2025', 'S'))).toThrow(
      OwnSiteFormatError,
    );
    expect(() =>
      parseVoteHistory(page('RollCallVoteHistory-2025E1-H.html'), transcriptUrl('2025', 'S', 1)),
    ).toThrow(OwnSiteFormatError);
  });
});

describe('easternTime', () => {
  it('writes daylight and standard time with their offsets', () => {
    expect(easternTime('7/29/2026 11:25 a.m.')).toBe('2026-07-29T11:25:00-04:00');
    expect(easternTime('10/7/2026 1:19 PM')).toBe('2026-10-07T13:19:00-04:00');
    expect(easternTime('1/14/2026 12:05 p.m.')).toBe('2026-01-14T12:05:00-05:00');
    expect(easternTime('1/14/2026 12:05 a.m.')).toBe('2026-01-14T00:05:00-05:00');
    expect(easternTime('yesterday')).toBeNull();
  });
});
