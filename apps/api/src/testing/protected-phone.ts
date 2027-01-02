import { randomBytes, randomUUID } from 'node:crypto';
import {
  fakeBytes,
  fakeHash,
  fakePackage,
  fakeSignatureChecks,
  idAt,
  insertUser,
} from '@citizenrun/db/testing';
import { CHAT_DEVICE_HEADER } from '@citizenrun/shared';
import type { ProtectedQueue } from '../services/protected/wire.ts';
import type { TestApp } from './app.ts';
import { signIn } from './auth.ts';
import type { FakeEntry } from '@citizenrun/db/testing';
import type { TestAuth, TestRequestOptions, TestResponse } from './request.ts';

// A phone of a test: a session with a device, which makes the bodies of protected chats. What it calls
// encrypted are random bytes.

export const some = (bytes = 40): string => randomBytes(bytes).toString('base64url');
/** The hash of bytes as they stand on the wire. */
export const hashOfText = (text: string): string =>
  fakeSignatureChecks.hashOf(Buffer.from(text, 'base64url'));
export const wire = (bytes: Buffer): string => bytes.toString('base64url');

export class TestPhone {
  readonly testApp: TestApp;
  readonly account: string;
  readonly handle: string;
  readonly auth: TestAuth;
  readonly device = randomUUID();
  /** What its requests say of themselves. An older version of the app says nothing. */
  private headers: Record<string, string> = {};
  /** The next number of what this device sends in a chat. */
  private sent = 0;

  private constructor(
    testApp: TestApp,
    row: { id: string; handle: string | null },
    auth: TestAuth,
  ) {
    this.testApp = testApp;
    this.account = row.id;
    this.handle = row.handle ?? '';
    this.auth = auth;
  }

  /** Somebody signed in who has no device yet. */
  static async signedIn(
    testApp: TestApp,
    overrides: Parameters<typeof insertUser>[1] = {},
  ): Promise<TestPhone> {
    const row = await insertUser(testApp.deps.db, overrides);
    return new TestPhone(testApp, row, await signIn(testApp.deps.db, row, 'bearer'));
  }

  /** Somebody with a first device, its packages and the own chat. */
  static async ready(
    testApp: TestApp,
    overrides: Parameters<typeof insertUser>[1] = {},
  ): Promise<TestPhone> {
    const phone = await TestPhone.signedIn(testApp, overrides);
    await phone.took(await phone.post('/chat-devices/entries', phone.firstEntry()));
    await phone.took(await phone.post('/chat-devices/packages', phone.packages(3)));
    const start = { ...phone.startOf([]), text: null };
    const own = { chat: randomUUID(), kind: 'own', person: null, room: null, start };
    await phone.took(await phone.post('/protected-chats', own));
    return phone;
  }

  /** The same person on another phone, which is on no list yet. */
  async another(testApp = this.testApp): Promise<TestPhone> {
    const row = { id: this.account, handle: this.handle };
    return new TestPhone(testApp, row, await signIn(testApp.deps.db, row, 'bearer'));
  }

  /** From now on its requests name a device: its own, or the one a test gives. */
  naming(device = this.device): this {
    this.headers = { [CHAT_DEVICE_HEADER]: device };
    return this;
  }

  /** The same person in a session that is there already. */
  withToken(token: string): TestPhone {
    const row = { id: this.account, handle: this.handle };
    return new TestPhone(this.testApp, row, { ...this.auth, token });
  }

  get(path: string, options: TestRequestOptions = {}): Promise<TestResponse> {
    return this.testApp.request.get(`/v1${path}`, {
      ...options,
      auth: this.auth,
      headers: { ...options.headers, ...this.headers },
    });
  }

  post(path: string, body?: unknown, options: TestRequestOptions = {}): Promise<TestResponse> {
    return this.testApp.request.post(`/v1${path}`, {
      ...options,
      auth: this.auth,
      body,
      headers: this.headers,
    });
  }

  /** The answer, which must be a yes. */
  async took<T = unknown>(response: TestResponse): Promise<T> {
    const text = await response.text();
    if (response.status !== 200 && response.status !== 204) {
      throw new Error(`Refused with ${String(response.status)}: ${text}`);
    }
    return (text === '' ? null : JSON.parse(text)) as T; // the route has checked its shape
  }

  /** The way a signed entry looks for the checks of tests. */
  entry(change: Partial<FakeEntry>): string {
    const { account, device } = this;
    const time = Math.floor(this.testApp.deps.clock.now().getTime() / 1000);
    return wire(
      fakeBytes({
        account,
        identity: fakeHash(`identity ${account}`),
        number: 1,
        previous: null,
        action: 'first',
        device,
        deviceClass: 'ios',
        by: device,
        time,
        request: null,
        ...change,
      }),
    );
  }

  firstEntry() {
    return { entry: this.entry({}), expected: 0, device: null };
  }

  private daysOn(days: number): number {
    return Math.floor(this.testApp.deps.clock.now().getTime() / 1000) + days * 86_400;
  }

  onePackage(expiresAt = this.daysOn(80)): string {
    return wire(fakePackage(this.device, randomUUID(), expiresAt));
  }

  packages(count: number, days = 80) {
    const expiresAt = this.daysOn(days);
    const make = (lastResort: boolean) => ({
      package: this.onePackage(expiresAt),
      lastResort,
      expiresAt,
    });
    return { packages: [...Array.from({ length: count }, () => make(false)), make(true)] };
  }

  text(message = idAt(this.testApp.deps.clock.now()), epoch = 1) {
    this.sent += 1;
    const token = some(32);
    return {
      token,
      body: {
        message,
        period: 1,
        epoch,
        envelope: some(),
        sendNumber: this.sent,
        lists: 1,
        removeHash: hashOfText(token),
        files: [],
      },
    };
  }

  startOf(others: readonly TestPhone[]) {
    const pieces = [some(), some()];
    return {
      period: 1,
      epoch: others.length === 0 ? 0 : 1,
      previousPlace: null,
      invitation:
        others.length === 0
          ? null
          : {
              welcome: some(),
              roster: some(),
              tree: pieces.map((piece) => hashOfText(piece)),
              pieces,
              devices: others.map(({ account, device }) => ({ account, device, secrets: some() })),
            },
    };
  }

  /** The body of a chat with somebody, and the first text in it. */
  chatWith(other: TestPhone, message?: string) {
    const { token, body } = this.text(message);
    const chat = randomUUID();
    const start = { ...this.startOf([other]), text: body };
    return {
      token,
      text: body,
      chat: { chat, kind: 'dm', person: other.account, room: null, start },
    };
  }

  async chats(): Promise<ProtectedQueue[]> {
    const page = await this.took<{ queues: ProtectedQueue[] }>(await this.get('/chat-queues'));
    return page.queues.filter(({ kind }) => kind !== 'own');
  }
}
