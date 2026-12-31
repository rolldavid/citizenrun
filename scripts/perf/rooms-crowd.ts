// People who have one discussion open, as their apps do it: a socket that watches the room, a random
// wait after each notice, one question for what changed, a read mark at most every ten seconds. Beside
// them people who write, join, leave and look at their lists. Nothing here prints an account or a text.
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { RECONNECT_BASE_MS, RECONNECT_MAX_MS, WS_PATH, newId } from '@citizenrun/shared';
import { PERF_CLIENT } from './api.ts';
import { KINDS, Times, spreadOf } from './rooms-report.ts';
import type { Kind, PhaseResult, ReturnResult, RushResult, Spread, Tally } from './rooms-report.ts';

const READ_MARK_EVERY_MS = 10_000;
const TRIES = 8;
const FAILED_WAIT_MS = 1_000;
/** As in the app: a press goes on this long, with pauses that grow up to so much, and more by chance. */
export const PRESS_LASTS_MS = 5 * 60_000;
const PRESS_PAUSE_MAX_MS = 30_000;
const OPENED_PER_SECOND = 100;
const STAY_MS = 5_000;
/** One in so many messages answers the last one of somebody who has the room open. */
const ANSWER_EVERY = 10;
/** One in so many apps reads every message it gets; the others only how far the answer goes. */
const FULL_READER_EVERY = 10;
const QUIET_LIMIT_MS = 90_000;
/** As in the app: the first try after an open socket was lost comes within this much more time. */
const LOSS_SPREAD_MS = 5_000;
const MESSAGE = /^Message (\d+)$/;

export type Account = { token: string };

export type CrowdInput = {
  baseUrl: string;
  roomId: string;
  officeId: string;
  groupId: string;
  /** Members of the discussion, one for each app; the first `groupMembers` are in the group too. */
  members: readonly Account[];
  groupMembers: number;
  /** People who are not in the discussion; each joins once. */
  joiners: readonly Account[];
};

type Body = Record<string, unknown>;

function field(value: unknown, key: string): unknown {
  // Any object can be read by key; the caller narrows what it finds.
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

class Counted {
  private readonly times = new Map(KINDS.map((kind) => [kind, new Times()]));
  private readonly refusals = new Map<Kind, number>();
  readonly seen = new Times();
  readonly answered = new Times();
  socketsLost = 0;

  add(kind: Kind, ms: number): void {
    this.times.get(kind)?.add(ms);
  }

  refuse(kind: Kind): void {
    this.refusals.set(kind, (this.refusals.get(kind) ?? 0) + 1);
  }

  tally(kind: Kind): Tally {
    const times = this.times.get(kind) ?? new Times();
    const refused = this.refusals.get(kind) ?? 0;
    return { asked: times.size + refused, refused, ...spreadOf(times) };
  }
}

/** One open app. */
class App {
  readonly account: Account;
  private readonly crowd: Crowd;
  /** Reads every message it gets, not only how far an answer goes. */
  readonly full: boolean;
  private socket: WebSocket | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private due = 0;
  private reading = false;
  private wanted = 0;
  private lastSpreadMs = 0;
  private markedAt = -READ_MARK_EVERY_MS;
  private closed = false;
  revision = 0;

  constructor(crowd: Crowd, account: Account, full: boolean) {
    this.crowd = crowd;
    this.account = account;
    this.full = full;
  }

  async open(): Promise<void> {
    const start = performance.now();
    const { roomId } = this.crowd.input;
    const door = await this.crowd.ask('open', this.account, 'GET', `/v1/rooms/${roomId}`);
    const page = await this.newestPage();
    if (door === null || !page) {
      throw new Error('An app could not open the room.');
    }
    await this.connect();
    this.crowd.counted.add('open', performance.now() - start);
  }

  private async newestPage(): Promise<boolean> {
    const { roomId } = this.crowd.input;
    const text = await this.crowd.ask('open', this.account, 'GET', `/v1/rooms/${roomId}/messages`);
    const revision = text === null ? null : field(JSON.parse(text), 'revision');
    if (typeof revision !== 'number') {
      return false;
    }
    this.revision = Math.max(this.revision, revision);
    return true;
  }

  private connect(): Promise<void> {
    const { baseUrl, roomId } = this.crowd.input;
    const socket = new WebSocket(`${baseUrl.replace(/^http/, 'ws')}${WS_PATH}`, {
      headers: headersOf(this.account),
    });
    this.socket = socket;
    let isWatching = false;
    return new Promise((resolve, reject) => {
      socket.addEventListener('open', () => {
        socket.send(JSON.stringify({ type: 'watch', roomId, seq: 1 }));
      });
      socket.addEventListener('message', (event) => {
        const frame: unknown = JSON.parse(String(event.data));
        const type = field(frame, 'type');
        if (type === 'watching') {
          isWatching = true;
          resolve();
        }
        const [revision, spreadMs] = [field(frame, 'revision'), field(frame, 'spreadMs')];
        if (
          (type === 'watching' || type === 'room') &&
          typeof revision === 'number' &&
          typeof spreadMs === 'number'
        ) {
          this.hear(revision, spreadMs);
        }
      });
      socket.addEventListener('close', () => {
        if (this.closed || this.socket !== socket) {
          return;
        }
        if (isWatching) {
          this.crowd.counted.socketsLost += 1;
        } else {
          reject(new Error('A socket closed while the room was opened.'));
        }
      });
    });
  }

  /** Loses the socket and comes back as the app does; true once the room is watched again. */
  async loseSocket(): Promise<boolean> {
    const lost = this.socket;
    this.socket = null;
    lost?.close();
    let mostMs = RECONNECT_BASE_MS;
    let spreadMs = LOSS_SPREAD_MS;
    while (!this.closed) {
      await sleep(mostMs / 2 + Math.random() * spreadMs);
      try {
        await this.connect();
        return true;
      } catch {
        mostMs = Math.min(RECONNECT_MAX_MS, mostMs * 2);
        spreadMs = mostMs / 2;
      }
    }
    return false;
  }

  /** A notice: asks within `spreadMs`, or earlier when it was about to. */
  private hear(revision: number, spreadMs: number): void {
    this.wanted = Math.max(this.wanted, revision);
    this.lastSpreadMs = spreadMs;
    if (this.wanted <= this.revision || this.reading || this.closed) {
      return;
    }
    const due = performance.now() + Math.random() * spreadMs;
    if (this.timer !== null) {
      if (due >= this.due) {
        return;
      }
      clearTimeout(this.timer);
    }
    this.due = due;
    this.timer = setTimeout(
      () => {
        this.timer = null;
        void this.catchUp();
      },
      Math.max(0, due - performance.now()),
    );
  }

  private async catchUp(): Promise<void> {
    this.reading = true;
    try {
      const { roomId } = this.crowd.input;
      for (let more = true; more && !this.closed;) {
        const text = await this.crowd.timed(
          'read',
          this.account,
          'GET',
          `/v1/rooms/${roomId}/changes?after=${String(this.revision)}`,
        );
        if (text === null) {
          return;
        }
        // The end of the answer says how far it goes. Its messages are read by some apps only, since
        // all of them share one process here and each has a phone of its own in life.
        const end: unknown = JSON.parse(`{${text.slice(text.lastIndexOf('"removedIds"'))}`);
        if (field(end, 'reset') === true) {
          await this.newestPage();
          more = false;
        } else {
          this.revision = Math.max(this.revision, Number(field(end, 'revision')));
          more = field(end, 'more') === true;
        }
        if (this.full) {
          this.look(text);
        }
        this.mark(text);
      }
    } finally {
      this.reading = false;
      if (this.wanted > this.revision) {
        this.hear(this.wanted, this.lastSpreadMs);
      }
    }
  }

  private look(text: string): void {
    const changed = field(JSON.parse(text), 'changed');
    for (const message of Array.isArray(changed) ? (changed as unknown[]) : []) {
      const number = MESSAGE.exec(String(field(message, 'body')))?.[1];
      if (number !== undefined) {
        this.crowd.saw(this, Number(number));
      }
    }
  }

  private mark(text: string): void {
    const at = text.lastIndexOf('"position":');
    const position = at < 0 ? NaN : parseInt(text.slice(at + '"position":'.length), 10);
    if (Number.isNaN(position) || performance.now() - this.markedAt < READ_MARK_EVERY_MS) {
      return;
    }
    this.markedAt = performance.now();
    void this.crowd.timed(
      'mark',
      this.account,
      'POST',
      `/v1/rooms/${this.crowd.input.roomId}/read`,
      { epoch: 1, position },
    );
  }

  close(): void {
    this.closed = true;
    if (this.timer !== null) {
      clearTimeout(this.timer);
    }
    this.socket?.close(1000);
  }
}

function headersOf(account: Account): Record<string, string> {
  return {
    Authorization: `Bearer ${account.token}`,
    'X-OS-Client': PERF_CLIENT,
    'X-Real-IP': '127.0.0.1',
  };
}

type Sent = { at: number; answers: App | null };

export type CrowdPhase = Pick<PhaseResult, 'requests' | 'behind' | 'socketsLost' | 'testLateMs'> & {
  seen: Spread;
  answered: Spread;
};

export class Crowd {
  readonly input: CrowdInput;
  counted = new Counted();
  private readonly apps: App[] = [];
  private readonly sent = new Map<number, Sent>();
  private messages = 0;
  /** The last message of somebody whose app reads every message, for the next one to answer. */
  private answerable: { app: App; id: string } | null = null;
  private joined = 0;

  constructor(input: CrowdInput) {
    this.input = input;
  }

  /** Opens the room in more apps, until so many have it open. */
  async openApps(count: number): Promise<void> {
    const opening: Promise<void>[] = [];
    while (this.apps.length < count) {
      const account = this.input.members[this.apps.length];
      if (account === undefined) {
        throw new Error('There are fewer members than apps.');
      }
      const app = new App(this, account, this.apps.length % FULL_READER_EVERY === 0);
      this.apps.push(app);
      opening.push(app.open());
      await sleep(1_000 / OPENED_PER_SECOND);
    }
    await Promise.all(opening);
  }

  /** Every open app loses its socket at one moment; how many are back within `withinMs`, and when. */
  async loseSockets(withinMs: number): Promise<ReturnResult> {
    const back = new Times();
    const start = performance.now();
    const returning = this.apps.map(async (app) => {
      if (await app.loseSocket()) {
        back.add(performance.now() - start);
      }
    });
    await Promise.race([Promise.all(returning), sleep(withinMs)]);
    return { apps: this.apps.length, away: this.apps.length - back.size, back: spreadOf(back) };
  }

  /**
   * So many people press Discuss at one moment. As in the app, a press that is refused is sent again
   * until it is decided, and whoever is in opens the room. Everybody has it open until the crowd closes.
   */
  async rush(people: readonly Account[]): Promise<Pick<RushResult, 'tally' | 'opened' | 'open'>> {
    const until = performance.now() + PRESS_LASTS_MS;
    const path = `/v1/discussions/office/${this.input.officeId}/join`;
    let opened = 0;
    await Promise.all(
      people.map(async (person) => {
        if ((await this.timed('join', person, 'POST', path, undefined, until)) === null) {
          return;
        }
        const app = new App(this, person, false);
        this.apps.push(app);
        await app.open().then(
          () => {
            opened += 1;
          },
          () => undefined,
        );
      }),
    );
    return { tally: this.counted.tally('join'), opened, open: this.counted.tally('open') };
  }

  /**
   * So many messages a second for so long, with people who come, go and look at their lists. With
   * `readers` it is their chats that are read, so many times a second.
   */
  async run(input: {
    perSecond: number;
    seconds: number;
    newestRevision: () => Promise<number>;
    readers?: { accounts: readonly Account[]; perSecond: number };
  }): Promise<CrowdPhase> {
    const { perSecond, seconds, newestRevision, readers } = input;
    const late = monitorEventLoopDelay({ resolution: 10 });
    late.enable();
    const all: Promise<unknown>[] = [];
    const start = performance.now();
    const until = async (ms: number): Promise<void> => {
      await sleep(Math.max(0, start + ms - performance.now()));
    };
    const writing = (async () => {
      for (let n = 0; n < perSecond * seconds; n += 1) {
        await until((n * 1_000) / perSecond);
        all.push(this.write());
      }
    })();
    for (let second = 0; second < seconds; second += 1) {
      await until(second * 1_000);
      all.push(this.comeAndGo());
      if (readers === undefined) {
        all.push(this.lookAtLists(second));
        continue;
      }
      for (let n = 0; n < readers.perSecond; n += 1) {
        const reader = readers.accounts[(second * readers.perSecond + n) % readers.accounts.length];
        if (reader !== undefined) {
          all.push(this.timed('chats', reader, 'GET', '/v1/chats'));
        }
      }
    }
    await writing;
    await Promise.all(all);
    const behind = await this.quiet(newestRevision);
    late.disable();
    const { counted } = this;
    this.counted = new Counted();
    this.sent.clear();
    return {
      requests: Object.fromEntries(KINDS.map((kind) => [kind, counted.tally(kind)])) as Record<
        Kind,
        Tally
      >,
      seen: spreadOf(counted.seen),
      answered: spreadOf(counted.answered),
      behind,
      socketsLost: counted.socketsLost,
      testLateMs: Math.round(late.percentile(99) / 1e6),
    };
  }

  /** Waits until every open app has the newest message, and returns how many never got it. */
  private async quiet(newestRevision: () => Promise<number>): Promise<number> {
    const deadline = performance.now() + QUIET_LIMIT_MS;
    for (;;) {
      const newest = await newestRevision();
      const behind = this.apps.filter(({ revision }) => revision < newest).length;
      if (behind === 0 || performance.now() > deadline) {
        return behind;
      }
      await sleep(500);
    }
  }

  private async write(): Promise<void> {
    const number = this.messages;
    this.messages += 1;
    const writer = this.apps[(number * 7) % this.apps.length];
    if (writer === undefined) {
      return;
    }
    const answers = number % ANSWER_EVERY === 0 ? this.answerable : null;
    this.sent.set(number, { at: performance.now(), answers: answers?.app ?? null });
    const text = await this.timed(
      'send',
      writer.account,
      'POST',
      `/v1/rooms/${this.input.roomId}/messages`,
      {
        sendKey: newId(),
        epoch: 1,
        body: `Message ${String(number)}`,
        ...(answers === null ? {} : { replyToId: answers.id }),
      },
    );
    const id = text === null ? null : field(JSON.parse(text), 'id');
    if (typeof id === 'string' && writer.full) {
      this.answerable = { app: writer, id };
    }
  }

  saw(app: App, number: number): void {
    const sent = this.sent.get(number);
    if (sent === undefined) {
      return;
    }
    const ms = performance.now() - sent.at;
    (sent.answers === app ? this.counted.answered : this.counted.seen).add(ms);
  }

  private async comeAndGo(): Promise<void> {
    const account = this.input.joiners[this.joined];
    this.joined += 1;
    if (account === undefined) {
      return;
    }
    const { officeId } = this.input;
    const text = await this.timed(
      'join',
      account,
      'POST',
      `/v1/discussions/office/${officeId}/join`,
    );
    const roomId = text === null ? null : field(JSON.parse(text), 'roomId');
    if (typeof roomId !== 'string') {
      return;
    }
    await sleep(STAY_MS);
    await this.timed('leave', account, 'POST', `/v1/rooms/${roomId}/leave`, { epoch: 1 });
  }

  private async lookAtLists(second: number): Promise<void> {
    const { members, groupMembers, groupId } = this.input;
    const account = members[second % groupMembers];
    if (account === undefined) {
      return;
    }
    await this.timed('chats', account, 'GET', '/v1/chats');
    await this.timed('members', account, 'GET', `/v1/rooms/${groupId}/members`);
  }

  /** How many chats a person comes across who goes through the whole list, page by page. */
  async countChats(account: Account): Promise<number> {
    const seen = new Set<unknown>();
    for (let cursor: string | null = ''; cursor !== null;) {
      const text = await this.ask(
        'chats',
        account,
        'GET',
        `/v1/chats${cursor === '' ? '' : `?cursor=${encodeURIComponent(cursor)}`}`,
      );
      if (text === null) {
        break;
      }
      const page: unknown = JSON.parse(text);
      const threads = field(page, 'threads');
      for (const thread of Array.isArray(threads) ? (threads as unknown[]) : []) {
        seen.add(field(thread, 'id'));
      }
      const next = field(page, 'nextCursor');
      cursor = typeof next === 'string' ? next : null;
    }
    return seen.size;
  }

  /** Asks and counts the time to the answer. */
  async timed(
    kind: Kind,
    account: Account,
    method: 'GET' | 'POST',
    path: string,
    body?: Body,
    until?: number,
  ): Promise<string | null> {
    const start = performance.now();
    const text = await this.ask(kind, account, method, path, body, until);
    if (text !== null) {
      this.counted.add(kind, performance.now() - start);
    }
    return text;
  }

  /**
   * Asks until there is an answer, as an app does; null when there is none after some tries, or with
   * `until`, for a press, when that time has come.
   */
  async ask(
    kind: Kind,
    account: Account,
    method: 'GET' | 'POST',
    path: string,
    body?: Body,
    until?: number,
  ): Promise<string | null> {
    const mayTry = (attempt: number): boolean =>
      until === undefined ? attempt < TRIES : performance.now() < until;
    for (let attempt = 0; mayTry(attempt); attempt += 1) {
      let waitMs = FAILED_WAIT_MS;
      try {
        const response = await fetch(`${this.input.baseUrl}${path}`, {
          method,
          headers: {
            ...headersOf(account),
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        const text = await response.text();
        if (response.ok) {
          return text;
        }
        waitMs = Math.max(1, Number(response.headers.get('Retry-After') ?? 1)) * 1_000;
      } catch {
        // No answer at all counts as a refusal too.
      }
      this.counted.refuse(kind);
      if (until === undefined) {
        await sleep(waitMs * (1 + Math.random() / 2));
        continue;
      }
      const grown = Math.min(PRESS_PAUSE_MAX_MS, 1_000 * 2 ** attempt);
      await sleep(Math.max(waitMs, grown) + (attempt === 0 ? 0 : (grown / 2) * Math.random()));
    }
    return null;
  }

  close(): void {
    for (const app of this.apps) {
      app.close();
    }
  }
}
