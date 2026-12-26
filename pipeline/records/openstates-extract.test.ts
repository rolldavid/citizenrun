import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RecordsBodyEntry } from '../lib/data-files.ts';
import { openRestoredTables } from '../sources/openstates-dump/source.ts';
import type { DumpTables } from '../sources/openstates-dump/source.ts';
import { quietLog } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import type { RawEvent } from './openstates-build.ts';
import { extractStates, readStateSessions, tallyExtract } from './openstates-extract.ts';
import type { ExtractInput, SessionExtract, SessionShared } from './openstates-extract.ts';

/**
 * A fixture dump of state ZZ with a 2016, a 2017 and a 2023 session (synthetic rows), saved as
 * `zz-<table>.copy` and copied to `<table>.copy` in a temporary folder, the names a restore writes.
 */
const SAVED_DIR = join(import.meta.dirname, '__fixtures__', 'openstates-history');
let restoredDir: string;

beforeAll(async () => {
  restoredDir = await mkdtemp(join(tmpdir(), 'openstates-history-'));
  for (const name of await readdir(SAVED_DIR)) {
    if (name.startsWith('zz-') && name.endsWith('.copy')) {
      await copyFile(join(SAVED_DIR, name), join(restoredDir, name.slice('zz-'.length)));
    }
  }
});

afterAll(async () => {
  await rm(restoredDir, { recursive: true, force: true });
});

const id = (kind: string, tail: string): string =>
  `ocd-${kind}/00000000-0000-4000-8000-${tail.padStart(12, '0')}`;
const vote = (n: number): string => id('vote', `e${String(n)}`);
const bill = (n: number): string => id('bill', `b${String(n)}`);
const S2016 = id('legislative-session', '2016');
const S2017 = id('legislative-session', '2017');
const S2023 = id('legislative-session', '2023');

function body(key: string, windowFrom: string | null, sort: number): RecordsBodyEntry {
  return {
    key,
    name: key === 'zz-house' ? 'Fixture House' : 'Fixture Senate',
    tier: 'state',
    scope: 'ZZ',
    state: 'ZZ',
    office_type_ids: [key === 'zz-house' ? 'state-house' : 'state-senate'],
    jurisdiction: null,
    legistar_client: null,
    source: 'openstates',
    screen: 'off',
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: 'listed',
    window_from: windowFrom,
    minutes_url: null,
    official_hosts: ['legislature.example'],
    sort,
  };
}

/** The House from 2017-01-01 (a session convened in 2016), the Senate from its 2017 session's first day. */
const INPUTS: readonly ExtractInput[] = [
  {
    state: 'ZZ',
    bodies: [body('zz-house', '2017-01-01', 9910), body('zz-senate', '2017-01-10', 9920)],
  },
];

/** The rows a session holds: each event with its counts, votes and sources, each bill with its parts. */
function rowsOf(extract: { events: readonly RawEvent[]; bills: SessionExtract['bills'] }): number {
  let rows = 0;
  for (const event of extract.events) {
    rows += 1 + event.counts.size + event.votes.length + event.sources.length;
  }
  for (const found of extract.bills.values()) {
    rows +=
      1 +
      found.abstracts.length +
      found.versions.length +
      found.sponsors.length +
      found.sources.length;
  }
  return rows;
}

/** An event as plain data, for comparing the two readers. */
function plain(event: RawEvent): unknown {
  return { ...event, counts: [...event.counts] };
}

let spoolDir: string;
let tables: DumpTables;

beforeEach(async () => {
  spoolDir = await mkdtemp(join(tmpdir(), 'openstates-extract-test-'));
  tables = await openRestoredTables(restoredDir);
});

afterEach(async () => {
  await rm(spoolDir, { recursive: true, force: true });
});

describe('readStateSessions', () => {
  it('hands over the 2017 and 2023 sessions in date order, each cut at its body window', async () => {
    const seen: SessionExtract[] = [];
    const read = await readStateSessions(
      tables,
      INPUTS,
      (session) => {
        seen.push(session);
      },
      { log: quietLog(), spoolDir },
    );

    expect(seen.map((s) => [s.session.identifier, s.order])).toEqual([
      ['2017', 0],
      ['2023', 1],
    ]);
    // Within a session the events keep their table order.
    expect(seen[0]?.events.map((e) => e.id)).toEqual([vote(3), vote(5), vote(6)]);
    expect(seen[1]?.events.map((e) => e.id)).toEqual([vote(7), vote(8)]);
    for (const session of seen) {
      for (const event of session.events) {
        expect(event.sessionId).toBe(session.session.id);
        const from = event.bodyKey === 'zz-house' ? '2017-01-01' : '2017-01-10';
        expect(event.voteDate >= from).toBe(true);
      }
    }
    expect([...(seen[0]?.bills.keys() ?? [])].sort()).toEqual([bill(2), bill(4)]);
    expect([...(seen[1]?.bills.keys() ?? [])]).toEqual([bill(3)]);

    // The 2016 events and the Senate's 2017-01-05 vote fall before the window; the committee's
    // vote and the vote with no date are counted and dropped; the other state is not read.
    const zz = read.states.get('ZZ');
    expect(zz?.counts).toEqual({
      vote_events_before_window: 3,
      vote_events_other_org: 1,
      vote_events_no_date: 1,
    });
    expect(read.states.size).toBe(1);
  });

  it('keeps every row exactly as extractStates keeps it', async () => {
    const seen: SessionExtract[] = [];
    let shared: SessionShared | null = null;
    const read = await readStateSessions(
      tables,
      INPUTS,
      (session, all) => {
        seen.push(session);
        shared = all;
      },
      { log: quietLog(), spoolDir },
    );
    const whole = await extractStates(await openRestoredTables(restoredDir), INPUTS, quietLog());
    const state = whole.states.get('ZZ');
    if (state === undefined) throw new Error('no ZZ extract');

    const byId = (a: RawEvent, b: RawEvent): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    expect(
      seen
        .flatMap((s) => s.events)
        .sort(byId)
        .map(plain),
    ).toEqual([...state.events].sort(byId).map(plain));
    const bills = new Map(seen.flatMap((s) => [...s.bills]));
    expect(bills).toEqual(state.bills);
    expect(read.personIds).toEqual(whole.personIds);
    expect(read.memberships).toEqual(whole.memberships);
    expect(read.partyOrgs).toEqual(whole.partyOrgs);
    expect(shared).not.toBeNull();
    expect(read.states.get('ZZ')?.counts).toEqual(state.counts);
    expect(read.states.get('ZZ')?.sessions).toEqual(state.sessions);
    expect(read.states.get('ZZ')?.chambers).toEqual(state.chambers);

    // The member votes keep the artefact flag and never a name.
    const e3 = seen[0]?.events.find((e) => e.id === vote(3));
    expect(e3?.votes).toEqual([
      { option: 'yes', voterId: id('person', 'a1'), artefact: false },
      { option: 'no', voterId: id('person', 'a3'), artefact: false },
      { option: 'other', voterId: null, artefact: true },
    ]);
    expect(JSON.stringify(seen)).not.toContain('Fixture One');
    // The negative count is dropped; the abstract keeps its line break.
    expect([...(e3?.counts ?? [])]).toEqual([
      ['yes', 1],
      ['no', 1],
    ]);
    expect(bills.get(bill(2))?.abstracts).toEqual([
      { id: 'ab2', text: 'Fixture abstract of HB 20.\nSecond line.' },
    ]);
  });

  it('holds no more than one session of rows at once, and reads the next only after the last settles', async () => {
    const heldLog: number[] = [];
    const atHandOver: number[] = [];
    const sessionRows: number[] = [];
    let current = 0;
    let open = false;
    const read = await readStateSessions(
      tables,
      INPUTS,
      async (session) => {
        expect(open).toBe(false);
        open = true;
        atHandOver.push(current);
        sessionRows.push(rowsOf(session));
        // The sink writes the session before the reader moves on.
        await new Promise((resolve) => setTimeout(resolve, 5));
        expect(current).toBe(atHandOver.at(-1));
        open = false;
      },
      {
        log: quietLog(),
        spoolDir,
        onHeld: (rows) => {
          current = rows;
          heldLog.push(rows);
        },
      },
    );

    // The rows held when a session is handed over are that session's rows, no more.
    expect(atHandOver).toEqual(sessionRows);
    const peak = Math.max(...heldLog);
    expect(peak).toBe(Math.max(...sessionRows));
    const total = sessionRows.reduce((a, b) => a + b, 0);
    expect(peak).toBeLessThan(total);
    // Released after each session.
    expect(heldLog.filter((rows) => rows === 0)).toHaveLength(2);
    expect(heldLog.at(-1)).toBe(0);
    expect(read.states.get('ZZ')?.tallies.sessions.map((s) => s.voteEvents)).toEqual([3, 2]);
  });

  it('counts rows per session and per year, and the earliest vote year', async () => {
    const read = await readStateSessions(tables, INPUTS, () => undefined, {
      log: quietLog(),
      spoolDir,
    });
    const tallies = read.states.get('ZZ')?.tallies;
    expect(tallies?.sessions).toEqual([
      {
        sessionId: S2017,
        identifier: '2017',
        startDate: '2017-01-10',
        endDate: '2018-12-31',
        voteEvents: 3,
        memberVotes: 7,
        bills: 2,
        firstVoteDate: '2017-02-01',
        lastVoteDate: '2018-04-01',
      },
      {
        sessionId: S2023,
        identifier: '2023',
        startDate: '2023-01-10',
        endDate: '2024-12-31',
        voteEvents: 2,
        memberVotes: 5,
        bills: 1,
        firstVoteDate: '2023-02-01',
        lastVoteDate: '2024-03-01',
      },
    ]);
    expect(tallies?.years).toEqual([
      { year: 2017, voteEvents: 1, memberVotes: 3 },
      { year: 2018, voteEvents: 2, memberVotes: 4 },
      { year: 2023, voteEvents: 1, memberVotes: 3 },
      { year: 2024, voteEvents: 1, memberVotes: 2 },
    ]);
    expect(tallies?.earliestVoteYear).toBe(2017);
    // The 2016 session ended before the earliest window and is not listed.
    expect(tallies?.sessions.some((s) => s.sessionId === S2016)).toBe(false);
  });

  it('lists a session of the window that kept nothing, with zeros, and reads the old session when the window reaches it', async () => {
    const wide: readonly ExtractInput[] = [
      {
        state: 'ZZ',
        bodies: [body('zz-house', '2016-01-01', 9910), body('zz-senate', null, 9920)],
      },
    ];
    const order: string[] = [];
    const read = await readStateSessions(
      tables,
      wide,
      (session) => {
        order.push(session.session.identifier);
      },
      { log: quietLog(), spoolDir },
    );
    // The Senate's window is not known and falls back to the default (2023-01-01): its 2024 vote
    // is kept and its older votes are not.
    expect(order).toEqual(['2016', '2017', '2023']);
    const tallies = read.states.get('ZZ')?.tallies;
    expect(tallies?.earliestVoteYear).toBe(2016);
    expect(tallies?.sessions.map((s) => [s.identifier, s.voteEvents])).toEqual([
      ['2016', 1],
      ['2017', 2],
      ['2023', 2],
    ]);
    expect(read.states.get('ZZ')?.counts['window_from_unknown']).toBe(1);

    // From 2024-06-01 the House keeps no vote; the 2023 session still runs then and is listed.
    const narrow: readonly ExtractInput[] = [
      { state: 'ZZ', bodies: [body('zz-house', '2024-06-01', 9910)] },
    ];
    const none = await readStateSessions(
      tables,
      narrow,
      () => {
        throw new Error('no session expected');
      },
      { log: quietLog(), spoolDir },
    );
    expect(none.states.get('ZZ')?.tallies).toEqual({
      sessions: [
        {
          sessionId: S2023,
          identifier: '2023',
          startDate: '2023-01-10',
          endDate: '2024-12-31',
          voteEvents: 0,
          memberVotes: 0,
          bills: 0,
          firstVoteDate: null,
          lastVoteDate: null,
        },
      ],
      years: [],
      earliestVoteYear: null,
    });
  });

  it('removes its spool when it ends, and when the sink fails', async () => {
    await readStateSessions(tables, INPUTS, () => undefined, { log: quietLog(), spoolDir });
    expect(await readdir(spoolDir)).toEqual([]);

    let calls = 0;
    await expect(
      readStateSessions(
        tables,
        INPUTS,
        () => {
          calls += 1;
          throw new Error('fixture write failed');
        },
        { log: quietLog(), spoolDir },
      ),
    ).rejects.toThrow('fixture write failed');
    expect(calls).toBe(1);
    expect(await readdir(spoolDir)).toEqual([]);
  });

  it('counts a state the dump does not hold', async () => {
    const read = await readStateSessions(
      tables,
      [{ state: 'ZX', bodies: [] }],
      () => {
        throw new Error('no session expected');
      },
      { log: quietLog(), spoolDir },
    );
    expect(read.states.get('ZX')?.counts).toEqual({ jurisdiction_missing: 1 });
  });
});

describe('tallyExtract', () => {
  it('gives the same per-session and per-year rows from a whole extraction', async () => {
    const whole = await extractStates(tables, INPUTS, quietLog());
    const state = whole.states.get('ZZ');
    if (state === undefined) throw new Error('no ZZ extract');
    const tallies = tallyExtract(state);
    expect(
      tallies.sessions.map((s) => [s.identifier, s.voteEvents, s.memberVotes, s.bills]),
    ).toEqual([
      ['2017', 3, 7, 2],
      ['2023', 2, 5, 1],
    ]);
    expect(tallies.years.map((y) => y.year)).toEqual([2017, 2018, 2023, 2024]);
    expect(tallies.earliestVoteYear).toBe(2017);
  });

  it('re-homes Rhode Island House roll calls filed under ri-senate via /HVotes/votereport.asp (DL-S21-C8)', async () => {
    const riRows = new Map<string, readonly Record<string, string | null>[]>([
      [
        'opencivicdata_jurisdiction',
        [{ id: 'ocd-jurisdiction/country:us/state:ri/government', classification: 'state' }],
      ],
      [
        'opencivicdata_legislativesession',
        [
          {
            id: 'ri-2025',
            identifier: '2025',
            start_date: '2025-01-07',
            end_date: '2025-06-30',
            jurisdiction_id: 'ocd-jurisdiction/country:us/state:ri/government',
          },
        ],
      ],
      [
        'opencivicdata_organization',
        [
          {
            id: 'org-ri-house',
            name: 'House',
            classification: 'lower',
            jurisdiction_id: 'ocd-jurisdiction/country:us/state:ri/government',
          },
          {
            id: 'org-ri-senate',
            name: 'Senate',
            classification: 'upper',
            jurisdiction_id: 'ocd-jurisdiction/country:us/state:ri/government',
          },
        ],
      ],
      [
        'opencivicdata_voteevent',
        [
          {
            id: 'ocd-vote/e1b1e99c-0180-4281-a319-276a44e43641',
            motion_text: 'PASSAGE',
            motion_classification: '{passage}',
            start_date: '2025-06-18',
            result: 'pass',
            organization_id: 'org-ri-senate',
            legislative_session_id: 'ri-2025',
            bill_id: null,
            identifier: '',
            dedupe_key: 'https://webserver.rilegislature.gov/HVotes/votereport.asp?id=20676',
          },
        ],
      ],
    ]);
    const riTables = {
      transport: 'restore' as const,
      read(
        table: string,
        keep: (row: Record<string, string | null>) => boolean,
        onRow: (row: Record<string, string | null>) => void,
      ) {
        const list = riRows.get(table) ?? [];
        let kept = 0;
        for (const r of list) {
          if (keep(r)) {
            kept += 1;
            onRow(r);
          }
        }
        return Promise.resolve({
          table: table as never,
          rows: list.length,
          kept,
          bytes: 0,
          sha256: '0'.repeat(64),
        });
      },
    };
    const riBodies = [
      { ...body('ri-house', '2023-01-01', 1), scope: 'RI', state: 'RI' },
      { ...body('ri-senate', '2023-01-01', 2), scope: 'RI', state: 'RI' },
    ];
    const extracted = await extractStates(
      riTables,
      [{ state: 'RI', bodies: riBodies }],
      quietLog(),
    );
    const ri = extracted.states.get('RI');
    expect(ri?.counts['ri_house_rehomed']).toBe(1);
    expect(ri?.events[0]?.bodyKey).toBe('ri-house');
    expect(ri?.events[0]?.orgId).toBe('org-ri-house');
    expect(ri?.events[0]?.dedupeKey).toContain('votereport.asp?id=20676');
  });

  it('converts UTC +00:00 roll-call timestamps to capital local dates for affected states and counts shifts, while leaving IA untouched', async () => {
    const rows = new Map<string, readonly Record<string, string | null>[]>([
      [
        'opencivicdata_jurisdiction',
        [
          { id: 'ocd-jurisdiction/country:us/state:oh/government', classification: 'state' },
          { id: 'ocd-jurisdiction/country:us/state:ia/government', classification: 'state' },
        ],
      ],
      [
        'opencivicdata_legislativesession',
        [
          {
            id: 'oh-2026',
            identifier: '2026',
            start_date: '2026-01-05',
            end_date: '2026-12-31',
            jurisdiction_id: 'ocd-jurisdiction/country:us/state:oh/government',
          },
          {
            id: 'ia-2026',
            identifier: '2026',
            start_date: '2026-01-12',
            end_date: '2026-05-01',
            jurisdiction_id: 'ocd-jurisdiction/country:us/state:ia/government',
          },
        ],
      ],
      [
        'opencivicdata_organization',
        [
          {
            id: 'org-oh-house',
            name: 'House',
            classification: 'lower',
            jurisdiction_id: 'ocd-jurisdiction/country:us/state:oh/government',
          },
          {
            id: 'org-ia-house',
            name: 'House',
            classification: 'lower',
            jurisdiction_id: 'ocd-jurisdiction/country:us/state:ia/government',
          },
        ],
      ],
      [
        'opencivicdata_voteevent',
        [
          {
            id: 'ocd-vote/00000000-0000-4000-8000-000000000101',
            motion_text: 'Passage',
            motion_classification: '{passage}',
            start_date: '2026-03-19T01:30:00+00:00',
            result: 'pass',
            organization_id: 'org-oh-house',
            legislative_session_id: 'oh-2026',
            bill_id: null,
          },
          {
            id: 'ocd-vote/00000000-0000-4000-8000-000000000102',
            motion_text: 'Passage',
            motion_classification: '{passage}',
            start_date: '2026-03-18T18:00:00+00:00',
            result: 'pass',
            organization_id: 'org-oh-house',
            legislative_session_id: 'oh-2026',
            bill_id: null,
          },
          {
            id: 'ocd-vote/00000000-0000-4000-8000-000000000201',
            motion_text: 'Passage',
            motion_classification: '{passage}',
            start_date: '2026-02-10T05:00:00+00:00',
            result: 'pass',
            organization_id: 'org-ia-house',
            legislative_session_id: 'ia-2026',
            bill_id: null,
          },
        ],
      ],
    ]);
    const fakeTables: DumpTables = {
      transport: 'restore',
      read(table, keep, onRow) {
        const list = rows.get(table) ?? [];
        for (const r of list) {
          if (keep(r)) onRow(r);
        }
        return Promise.resolve({ rows: list.length, bytes: 0, sha256: null });
      },
    };
    const extracted = await extractStates(
      fakeTables,
      [
        {
          state: 'OH',
          bodies: [{ ...body('oh-house', '2025-01-01', 1), scope: 'OH', state: 'OH' }],
        },
        {
          state: 'IA',
          bodies: [{ ...body('ia-house', '2025-01-01', 2), scope: 'IA', state: 'IA' }],
        },
      ],
      quietLog(),
    );
    const oh = extracted.states.get('OH');
    expect(oh?.events.map((e) => e.voteDate)).toEqual(['2026-03-18', '2026-03-18']);
    expect(oh?.counts['vote_events_utc_date_shifted']).toBe(1);

    const ia = extracted.states.get('IA');
    expect(ia?.events.map((e) => e.voteDate)).toEqual(['2026-02-10']);
    expect(ia?.counts['vote_events_utc_date_shifted']).toBeUndefined();
  });

  it('infers Kentucky chamber from named voter count (>= 60 House, < 60 Senate) and keeps 40-voter Senate calls in Senate', async () => {
    const makePersonVotes = (eventId: string, count: number) =>
      Array.from({ length: count }, (_, i) => ({
        vote_event_id: eventId,
        option: 'yes',
        voter_id: id('person', `k${String(i + 1)}`),
        voter_name: `Voter ${String(i + 1)}`,
      }));
    const vHouseInSenate100 = 'ocd-vote/00000000-0000-4000-8000-000000000301';
    const vHouseInSenate60 = 'ocd-vote/00000000-0000-4000-8000-000000000302';
    const vSenate40InSenate = 'ocd-vote/00000000-0000-4000-8000-000000000303';
    const vSenate40InHouse = 'ocd-vote/00000000-0000-4000-8000-000000000304';
    const vTallyOnlyHouse = 'ocd-vote/00000000-0000-4000-8000-000000000305';

    const rows = new Map<string, readonly Record<string, string | null>[]>([
      [
        'opencivicdata_jurisdiction',
        [{ id: 'ocd-jurisdiction/country:us/state:ky/government', classification: 'state' }],
      ],
      [
        'opencivicdata_legislativesession',
        [
          {
            id: 'ky-2024',
            identifier: '2024',
            start_date: '2024-01-02',
            end_date: '2024-04-15',
            jurisdiction_id: 'ocd-jurisdiction/country:us/state:ky/government',
          },
        ],
      ],
      [
        'opencivicdata_organization',
        [
          {
            id: 'org-ky-house',
            name: 'House',
            classification: 'lower',
            jurisdiction_id: 'ocd-jurisdiction/country:us/state:ky/government',
          },
          {
            id: 'org-ky-senate',
            name: 'Senate',
            classification: 'upper',
            jurisdiction_id: 'ocd-jurisdiction/country:us/state:ky/government',
          },
        ],
      ],
      [
        'opencivicdata_voteevent',
        [
          {
            id: vHouseInSenate100,
            motion_text: 'Third Reading',
            motion_classification: '{passage}',
            start_date: '2024-03-01',
            result: 'pass',
            organization_id: 'org-ky-senate',
            legislative_session_id: 'ky-2024',
            bill_id: null,
          },
          {
            id: vHouseInSenate60,
            motion_text: 'Third Reading',
            motion_classification: '{passage}',
            start_date: '2024-03-02',
            result: 'pass',
            organization_id: 'org-ky-senate',
            legislative_session_id: 'ky-2024',
            bill_id: null,
          },
          {
            id: vSenate40InSenate,
            motion_text: 'Third Reading',
            motion_classification: '{passage}',
            start_date: '2024-03-03',
            result: 'pass',
            organization_id: 'org-ky-senate',
            legislative_session_id: 'ky-2024',
            bill_id: null,
          },
          {
            id: vSenate40InHouse,
            motion_text: 'Third Reading',
            motion_classification: '{passage}',
            start_date: '2024-03-04',
            result: 'pass',
            organization_id: 'org-ky-house',
            legislative_session_id: 'ky-2024',
            bill_id: null,
          },
          {
            id: vTallyOnlyHouse,
            motion_text: 'Third Reading',
            motion_classification: '{passage}',
            start_date: '2024-03-05',
            result: 'pass',
            organization_id: 'org-ky-house',
            legislative_session_id: 'ky-2024',
            bill_id: null,
          },
        ],
      ],
      [
        'opencivicdata_personvote',
        [
          ...makePersonVotes(vHouseInSenate100, 100),
          ...makePersonVotes(vHouseInSenate60, 60),
          ...makePersonVotes(vSenate40InSenate, 40),
          ...makePersonVotes(vSenate40InHouse, 40),
        ],
      ],
    ]);
    const fakeTables: DumpTables = {
      transport: 'restore',
      read(table, keep, onRow) {
        const list = rows.get(table) ?? [];
        for (const r of list) {
          if (keep(r)) onRow(r);
        }
        return Promise.resolve({ rows: list.length, bytes: 0, sha256: null });
      },
    };
    const kyInputs: readonly ExtractInput[] = [
      {
        state: 'KY',
        bodies: [
          { ...body('ky-house', '2023-01-01', 1), scope: 'KY', state: 'KY' },
          { ...body('ky-senate', '2023-01-01', 2), scope: 'KY', state: 'KY' },
        ],
      },
    ];

    const extracted = await extractStates(fakeTables, kyInputs, quietLog());
    const ky = extracted.states.get('KY');
    const byId = new Map((ky?.events ?? []).map((e) => [e.id, e]));
    expect(byId.get(vHouseInSenate100)?.bodyKey).toBe('ky-house');
    expect(byId.get(vHouseInSenate100)?.orgId).toBe('org-ky-house');
    expect(byId.get(vHouseInSenate60)?.bodyKey).toBe('ky-house');
    expect(byId.get(vHouseInSenate60)?.orgId).toBe('org-ky-house');
    expect(byId.get(vSenate40InSenate)?.bodyKey).toBe('ky-senate');
    expect(byId.get(vSenate40InSenate)?.orgId).toBe('org-ky-senate');
    expect(byId.get(vSenate40InHouse)?.bodyKey).toBe('ky-senate');
    expect(byId.get(vSenate40InHouse)?.orgId).toBe('org-ky-senate');
    expect(byId.get(vTallyOnlyHouse)?.bodyKey).toBe('ky-house');
    expect(ky?.counts['ky_chamber_rehomed']).toBe(3);

    const sessionEvents: RawEvent[] = [];
    const streamed = await readStateSessions(
      fakeTables,
      kyInputs,
      (session) => {
        sessionEvents.push(...session.events);
      },
      { log: quietLog(), spoolDir },
    );
    const streamedById = new Map(sessionEvents.map((e) => [e.id, e]));
    expect(streamedById.get(vHouseInSenate100)?.bodyKey).toBe('ky-house');
    expect(streamedById.get(vSenate40InSenate)?.bodyKey).toBe('ky-senate');
    expect(streamedById.get(vSenate40InHouse)?.bodyKey).toBe('ky-senate');
    expect(streamedById.get(vTallyOnlyHouse)?.bodyKey).toBe('ky-house');
    expect(streamed.states.get('KY')?.counts['ky_chamber_rehomed']).toBe(3);
  });
});
