// What the load test of a discussion counts, what it must keep to, and its report. Numbers only: no
// account, no token and no message.

/** Counts times in whole milliseconds, however many there are. */
export class Times {
  private readonly counts = new Uint32Array(120_001);
  private many = 0;

  add(ms: number): void {
    const at = Math.min(this.counts.length - 1, Math.max(0, Math.round(ms)));
    this.counts[at] = (this.counts[at] ?? 0) + 1;
    this.many += 1;
  }

  get size(): number {
    return this.many;
  }

  /** The time that `share` of all are not above; null when there is none. */
  within(share: number): number | null {
    if (this.many === 0) {
      return null;
    }
    const wanted = Math.max(1, Math.ceil(this.many * share));
    let seen = 0;
    for (const [ms, count] of this.counts.entries()) {
      seen += count;
      if (seen >= wanted) {
        return ms;
      }
    }
    return this.counts.length - 1;
  }
}

export const KINDS = ['open', 'send', 'read', 'mark', 'join', 'leave', 'chats', 'members'] as const;
export type Kind = (typeof KINDS)[number];

export type Spread = { p50: number | null; p95: number | null; p99: number | null };
/** `asked` counts every try. A time runs from the first try to the answer, waits included. */
export type Tally = Spread & { asked: number; refused: number };

export function spreadOf(times: Times): Spread {
  return { p50: times.within(0.5), p95: times.within(0.95), p99: times.within(0.99) };
}

export type PhaseResult = {
  name: string;
  apps: number;
  perSecond: number;
  seconds: number;
  requests: Record<Kind, Tally>;
  /** From pressing Send to an open app that has the message. */
  seen: Spread;
  /** The same for the one person whom the message answers. */
  answered: Spread;
  /** Open apps that did not have the newest message once it was quiet again. */
  behind: number;
  /** Sockets that closed by themselves. */
  socketsLost: number;
  connections: { open: number; busy: number };
  memoryMb: number;
  /** Seconds of processor time of the server for one second; null where it cannot be read. */
  cpu: number | null;
  /** How late this test itself was: its own limit, when it is high. */
  testLateMs: number;
};

/** What one message costs the database while nobody has the room open. */
export type MessageCost = { rowsRead: number; rowsWritten: number; notices: number };

export type FillResult = { people: number; joined: number; seconds: number };

/** All sockets lost at one moment: open apps, those not back in time, and when the others were. */
export type ReturnResult = { apps: number; away: number; back: Spread };

/** People with a long list of chats: how long it is, how much of it one of them came across. */
export type ChatListResult = { chats: number; shown: number; tally: Tally };

/** People who pressed Discuss at one moment: how many are in, and what the room counts and holds. */
export type RushResult = {
  people: number;
  joined: number;
  counted: number;
  members: number;
  seconds: number;
  tally: Tally;
  /** Of those who came in, how many have the room open; and what they asked for it. */
  opened: number;
  open: Tally;
};

/** The steps after the parts of the one room. */
export type StepResults = {
  /** Null in a run of the rush alone, as is the list of chats. */
  sockets: ReturnResult | null;
  chatList: ChatListResult | null;
  rush: RushResult;
};

export type RoomsReport = {
  members: number;
  minutes: number;
  databaseDelayMs: number;
  phases: PhaseResult[];
  cost: { small: MessageCost; large: MessageCost; smallMembers: number };
  fill: FillResult | null;
  steps: StepResults;
};

export const ROOMS_LIMITS = {
  /** Up to so many messages a second in one room no send is refused. */
  normalPerSecond: 5,
  readP95Ms: 1_000,
  /** Open apps that may still be behind when it is quiet again, or away a minute after a loss. */
  behindShare: 0.01,
  backWithinMs: 60_000,
} as const;

const cell = (value: number | null): string => (value === null ? '-' : String(value));

/** More than this in a full room, against a small one, is work for each member. */
function costLimit(small: number): number {
  return small * 2 + 50;
}

/** What the run did not keep to, in words; empty when it passed. */
export function missedLimits(report: RoomsReport): string[] {
  const missed: string[] = [];
  for (const { name, apps, perSecond, requests, behind } of report.phases) {
    const { send, read } = requests;
    if (send.asked === 0 || read.p95 === null) {
      missed.push(`${name}: nothing was sent or read`);
      continue;
    }
    if (perSecond <= ROOMS_LIMITS.normalPerSecond && send.refused > 0) {
      missed.push(`${name}: ${String(send.refused)} of ${String(send.asked)} sends refused`);
    }
    if (read.p95 >= ROOMS_LIMITS.readP95Ms) {
      missed.push(`${name}: 95 percent of the reads took up to ${String(read.p95)} ms`);
    }
    if (behind > apps * ROOMS_LIMITS.behindShare) {
      missed.push(`${name}: ${String(behind)} of ${String(apps)} apps were left behind`);
    }
  }
  const { small, large } = report.cost;
  for (const key of ['rowsRead', 'rowsWritten'] as const) {
    if (large[key] > costLimit(small[key])) {
      missed.push(
        `one message: ${key} is ${String(large[key])} with ${String(report.members)} members and ${String(small[key])} with ${String(report.cost.smallMembers)}`,
      );
    }
  }
  if (large.notices > small.notices) {
    missed.push('one message: more notices in the full room than in the small one');
  }
  const { fill } = report;
  if (fill !== null && fill.joined !== fill.people) {
    missed.push(`fill-in: ${String(fill.joined)} of ${String(fill.people)} people were added`);
  }
  return [...missed, ...missedInSteps(report.steps)];
}

function missedInSteps({ sockets, chatList, rush }: StepResults): string[] {
  const missed: string[] = [];
  if (
    sockets !== null &&
    (sockets.apps === 0 || sockets.away > sockets.apps * ROOMS_LIMITS.behindShare)
  ) {
    missed.push(
      `all sockets lost: ${String(sockets.away)} of ${String(sockets.apps)} apps were not back within a minute`,
    );
  }
  if (chatList !== null) {
    const { p95 } = chatList.tally;
    if (p95 === null || p95 >= ROOMS_LIMITS.readP95Ms) {
      missed.push(
        `list of ${String(chatList.chats)} chats: 95 percent of the reads took up to ${cell(p95)} ms`,
      );
    }
    if (chatList.shown !== chatList.chats) {
      missed.push(
        `list of ${String(chatList.chats)} chats: ${String(chatList.shown)} of them were in it`,
      );
    }
  }
  if (rush.joined !== rush.people) {
    missed.push(
      `joins at once: ${String(rush.joined)} of ${String(rush.people)} people came into the room`,
    );
  }
  if (rush.opened !== rush.joined) {
    missed.push(
      `joins at once: ${String(rush.opened)} of ${String(rush.joined)} people could open the room`,
    );
  }
  if (rush.counted !== rush.members) {
    missed.push(
      `joins at once: the room counts ${String(rush.counted)} members and has ${String(rush.members)}`,
    );
  }
  return missed;
}

const times = ({ p50, p95, p99 }: Spread): string => `${cell(p50)} / ${cell(p95)} / ${cell(p99)}`;
const tally = (counted: Tally): string =>
  counted.asked === 0
    ? '-'
    : `${String(counted.refused)} of ${String(counted.asked)}<br>${times(counted)}`;

function table(head: readonly string[], rows: readonly (readonly string[])[]): string {
  const line = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;
  return [line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n');
}

/** The report for the summary of the job. */
export function roomsMarkdown(report: RoomsReport): string {
  const { phases, cost, fill, steps } = report;
  const { sockets, chatList, rush } = steps;
  const missed = missedLimits(report);
  const parts = [
    `## One discussion with ${String(report.members)} members`,
    missed.length === 0
      ? 'All limits were kept.'
      : ['Limits that were not kept:', ...missed.map((line) => `- ${line}`)].join('\n'),
    `Each part ran for ${String(report.minutes)} minutes. The database is ${String(report.databaseDelayMs)} ms away. Refused of asked, and below it the time 50 / 95 / 99 percent stayed within, in ms, tries again included.`,
    table(
      ['Part', ...KINDS],
      phases.map(({ name, requests }) => [name, ...KINDS.map((kind) => tally(requests[kind]))]),
    ),
    table(
      [
        'Part',
        'seen by an open app, ms',
        'seen by who was answered, ms',
        'left behind',
        'sockets lost',
        'connections open / busy',
        'memory, MB',
        'processor',
        'test late, ms',
      ],
      phases.map((phase) => [
        phase.name,
        times(phase.seen),
        times(phase.answered),
        String(phase.behind),
        String(phase.socketsLost),
        `${String(phase.connections.open)} / ${String(phase.connections.busy)}`,
        String(phase.memoryMb),
        phase.cpu === null ? '-' : phase.cpu.toFixed(2),
        String(phase.testLateMs),
      ]),
    ),
    table(
      ['One message, no app open', 'rows read', 'rows written', 'notices'],
      (
        [
          [`${String(cost.smallMembers)} members`, cost.small],
          [`${String(report.members)} members`, cost.large],
        ] as const
      ).map(([name, one]) => [
        name,
        String(one.rowsRead),
        String(one.rowsWritten),
        String(one.notices),
      ]),
    ),
    ...(fill === null
      ? []
      : [
          `Fill-in: ${String(fill.joined)} of ${String(fill.people)} people in ${String(fill.seconds)} seconds, beside the part of that name.`,
        ]),
    table(
      ['Step', 'done', 'refused of asked, ms 50 / 95 / 99'],
      [
        ...(sockets === null
          ? []
          : [
              [
                'All sockets lost at once',
                `${String(sockets.apps - sockets.away)} of ${String(sockets.apps)} apps back within a minute`,
                times(sockets.back),
              ],
            ]),
        ...(chatList === null
          ? []
          : [
              [
                `List of ${String(chatList.chats)} chats`,
                `${String(chatList.shown)} chats in it, page by page`,
                tally(chatList.tally),
              ],
            ]),
        [
          `${String(rush.people)} joins at once`,
          `${String(rush.joined)} in after ${String(rush.seconds)} seconds; the room counts ${String(rush.counted)} and has ${String(rush.members)}`,
          tally(rush.tally),
        ],
        ['Whoever came in opens the room', `${String(rush.opened)} have it open`, tally(rush.open)],
      ],
    ),
    'Not carried by this runner: more open apps than named, more than one server beside another, a worker that sends notices to phones, phones and their networks. The database, the server and all apps share its processors, so a time here is the longer one.',
  ];
  return `${parts.join('\n\n')}\n`;
}
