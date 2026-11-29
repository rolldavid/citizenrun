/**
 * A fetch that answers the SDK from the response fixtures and records every request. Each listed
 * file answers one request, in order, matched by method and path; any other request throws.
 */
import { readFileSync } from 'node:fs';

export class UnexpectedOutboundCall extends Error {
  constructor(method: string, path: string) {
    super(`Unexpected outbound call: ${method} ${path}`);
    this.name = 'UnexpectedOutboundCall';
  }
}

export type FixtureWrapper = {
  readonly origin: 'reference' | 'recorded';
  readonly recorded_on?: string;
  /** In a recorded results file, the result types still written from the reference. */
  readonly reference_lines?: readonly string[];
  readonly request: { readonly method: string; readonly path: string };
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: unknown;
  readonly bodyText?: string;
};

export type FakeCall = {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  /** The parsed JSON body, or null for a request without one. */
  readonly body: unknown;
};

export type FakeFetch = typeof globalThis.fetch & { readonly calls: readonly FakeCall[] };

export function readFixture(name: string): FixtureWrapper {
  const url = new URL(`./responses/${name}`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8')) as FixtureWrapper;
}

function requestParts(
  input: Parameters<typeof globalThis.fetch>[0],
  init: Parameters<typeof globalThis.fetch>[1],
): { method: string; url: URL; headers: Headers; body: unknown } {
  const request = input instanceof Request ? input : null;
  const url = new URL(
    typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
  );
  const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
  const headers = new Headers(init?.headers ?? request?.headers);
  const raw = init?.body;
  let body: unknown = null;
  if (typeof raw === 'string') {
    body = JSON.parse(raw) as unknown;
  }
  return { method, url, headers, body };
}

export function fakeFetchFrom(files: readonly string[]): FakeFetch {
  const pending = files.map(readFixture);
  const calls: FakeCall[] = [];
  const fake = ((input, init) => {
    const { method, url, headers, body } = requestParts(input, init);
    calls.push({ method, path: url.pathname, headers: Object.fromEntries(headers), body });
    const index = pending.findIndex(
      (wrapper) => wrapper.request.method === method && wrapper.request.path === url.pathname,
    );
    const wrapper = index === -1 ? undefined : pending[index];
    if (wrapper === undefined) {
      return Promise.reject(new UnexpectedOutboundCall(method, url.pathname));
    }
    pending.splice(index, 1);
    const payload = wrapper.bodyText ?? JSON.stringify(wrapper.body);
    return Promise.resolve(
      new Response(payload, { status: wrapper.status, headers: wrapper.headers }),
    );
  }) as FakeFetch;
  Object.defineProperty(fake, 'calls', { get: () => calls });
  return fake;
}
