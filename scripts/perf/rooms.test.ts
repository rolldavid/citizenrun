import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { repoRoot } from '../lib/repo-root.ts';
import { KINDS, Times, missedLimits, roomsMarkdown, spreadOf } from './rooms-report.ts';
import type { Kind, PhaseResult, RoomsReport, StepResults, Tally } from './rooms-report.ts';
import { RoomsArgsError, parseRoomsArgs } from './rooms.ts';

const SERVER = 'postgres://citizenrun:citizenrun@127.0.0.1:5432/citizenrun';

describe('the arguments', () => {
  it('have the numbers of the real run by default', () => {
    expect(parseRoomsArgs(['--server-url', SERVER])).toEqual({
      serverUrl: SERVER,
      out: null,
      members: 99_900,
      apps: [1_000, 5_000],
      rates: [1, 5, 20],
      minutes: 3,
      fill: 10_000,
      joins: 5_000,
      chats: 2_000,
      delayMs: 1,
      onlyRush: false,
    });
  });

  it('may name the rush alone', () => {
    expect(parseRoomsArgs(['--server-url', SERVER, '--only', 'rush']).onlyRush).toBe(true);
  });

  it.each([
    [[]],
    [['--server-url', 'postgres://a:b@db.example.test:5432/x']],
    [['--server-url', SERVER, '--apps', '10,x']],
    [['--server-url', SERVER, '--members', '400', '--apps', '500']],
    [
      [
        '--server-url',
        SERVER,
        '--members',
        '400',
        '--apps',
        '100',
        '--fill',
        '0',
        '--joins',
        '200',
      ],
    ],
    [['--server-url', SERVER, '--minutes']],
    [['--server-url', SERVER, '--more', '1']],
    [['--server-url', SERVER, '--only', 'fill']],
  ])('are refused when they are wrong or name another machine: %j', (argv) => {
    expect(() => parseRoomsArgs(argv)).toThrow(RoomsArgsError);
  });
});

describe('Times', () => {
  it('knows within which time a share of all stayed', () => {
    const times = new Times();
    expect(spreadOf(times)).toEqual({ p50: null, p95: null, p99: null });
    for (let ms = 1; ms <= 100; ms += 1) {
      times.add(ms);
    }
    expect(spreadOf(times)).toEqual({ p50: 50, p95: 95, p99: 99 });
    times.add(10_000_000);
    expect(times.within(1)).toBe(120_000);
  });
});

function reportOf(change: {
  phase?: Partial<PhaseResult>;
  requests?: Partial<Record<Kind, Partial<Tally>>>;
  report?: Partial<RoomsReport>;
  sockets?: Partial<StepResults['sockets']>;
  chatList?: Partial<StepResults['chatList']>;
  rush?: Partial<StepResults['rush']>;
}): RoomsReport {
  const fine: Tally = { asked: 100, refused: 0, p50: 20, p95: 90, p99: 200 };
  const requests = Object.fromEntries(
    KINDS.map((kind) => [kind, { ...fine, ...change.requests?.[kind] }]),
  ) as Record<Kind, Tally>;
  const spread = { p50: 1, p95: 2, p99: 3 };
  return {
    members: 99_900,
    minutes: 3,
    databaseDelayMs: 1,
    phases: [
      {
        name: 'a part',
        apps: 1_000,
        perSecond: 5,
        seconds: 180,
        requests,
        seen: spread,
        answered: spread,
        behind: 0,
        socketsLost: 0,
        connections: { open: 11, busy: 5 },
        memoryMb: 300,
        cpu: 0.4,
        testLateMs: 12,
        ...change.phase,
      },
    ],
    cost: {
      small: { rowsRead: 60, rowsWritten: 8, notices: 1 },
      large: { rowsRead: 70, rowsWritten: 8, notices: 1 },
      smallMembers: 10,
    },
    fill: { people: 10_000, joined: 10_000, seconds: 60 },
    steps: {
      sockets: { apps: 5_000, away: 50, back: spread, ...change.sockets },
      chatList: { chats: 2_000, shown: 2_000, tally: fine, ...change.chatList },
      rush: {
        people: 5_000,
        joined: 5_000,
        counted: 99_900,
        members: 99_900,
        seconds: 40,
        tally: { ...fine, refused: 900 },
        opened: 5_000,
        open: fine,
        ...change.rush,
      },
    },
    ...change.report,
  };
}

describe('the limits', () => {
  it('are kept by a run without a refused send', () => {
    expect(missedLimits(reportOf({}))).toEqual([]);
    // More than normal use: counted, and no failure.
    const rush = { phase: { perSecond: 20 }, requests: { send: { refused: 3 } } };
    expect(missedLimits(reportOf(rush))).toEqual([]);
  });

  it('of the rush count where it runs alone, and nothing is said of the other steps', () => {
    const report = reportOf({});
    const alone = { ...report, steps: { ...report.steps, sockets: null, chatList: null } };
    expect(missedLimits(alone)).toEqual([]);
    expect(roomsMarkdown(alone)).not.toMatch(/sockets lost at once|List of/);
    const { rush } = report.steps;
    const short = { ...alone, steps: { ...alone.steps, rush: { ...rush, joined: 1, opened: 1 } } };
    expect(missedLimits(short)).toHaveLength(1);
  });

  it.each<[string, Parameters<typeof reportOf>[0]]>([
    ['a refused send', { requests: { send: { refused: 1 } } }],
    ['slow reads', { requests: { read: { p95: 1_000 } } }],
    ['a part in which nothing was read', { requests: { read: { p95: null } } }],
    ['apps that were left behind', { phase: { behind: 11 } }],
    [
      'work for each member',
      {
        report: {
          cost: {
            small: { rowsRead: 60, rowsWritten: 8, notices: 1 },
            large: { rowsRead: 99_060, rowsWritten: 8, notices: 1 },
            smallMembers: 10,
          },
        },
      },
    ],
    [
      'a notice for each member',
      {
        report: {
          cost: {
            small: { rowsRead: 60, rowsWritten: 8, notices: 1 },
            large: { rowsRead: 60, rowsWritten: 8, notices: 2 },
            smallMembers: 10,
          },
        },
      },
    ],
    ['apps that stay away once all sockets are lost', { sockets: { away: 51 } }],
    [
      'a slow long list of chats',
      { chatList: { tally: { asked: 9, refused: 0, p50: 20, p95: 1_000, p99: 1_100 } } },
    ],
    ['a long list that is cut short', { chatList: { shown: 1_999 } }],
    ['somebody who does not get in with the rush', { rush: { joined: 4_999, opened: 4_999 } }],
    ['somebody who is in and cannot open the room', { rush: { opened: 4_999 } }],
    ['a room that counts wrongly after the rush', { rush: { counted: 99_899 } }],
    ['people the fill-in forgot', { report: { fill: { people: 10, joined: 9, seconds: 1 } } }],
  ])('are missed by %s', (_, change) => {
    const report = reportOf(change);
    expect(missedLimits(report)).toHaveLength(1);
    expect(roomsMarkdown(report)).toContain('Limits that were not kept');
  });
});

describe("perf.yml's rooms job", () => {
  it('needs neither staging nor a secret', () => {
    const text = readFileSync(join(repoRoot(), '.github/workflows/perf.yml'), 'utf8');
    const { rooms } = (parse(text) as { jobs: Record<string, Record<string, unknown>> }).jobs;
    expect(rooms?.if).toBe("inputs.run == 'rooms'");
    expect(rooms).not.toHaveProperty('environment');
    expect(JSON.stringify(rooms)).not.toMatch(/secrets|vars\./);
  });
});
