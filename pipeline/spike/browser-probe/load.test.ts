import { describe, expect, it } from 'vitest';
import type { RouteDeps } from '../../lib/fetch/browser.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createLoader } from './load.ts';
import type { PageFacts, ProbeBrowser, ProbePage, ProbeRequest, ProbeResponse } from './load.ts';

/** One main document the fake page answers, in navigation order. */
type Doc = { url: string; status: number; body: string; cookies?: readonly string[] };

type Script = {
  documents: readonly Doc[];
  /** Requests the page makes after its first document. */
  subresources?: readonly { url: string; resourceType: string }[];
  facts?: PageFacts;
};

/**
 * A page that plays a script: each document is a main-frame navigation that passes the route and
 * then answers. After the first document it waits for the loader before the next navigation, so a
 * load that ends at the first document never sees a second one.
 */
class FakePage implements ProbePage {
  readonly navigations: string[] = [];
  readonly aborted: { url: string; resourceType: string }[] = [];
  readonly continued: string[] = [];
  closed = false;
  #handler: (request: ProbeRequest) => Promise<void> = () => Promise.resolve();
  #navigation: (url: string) => void = () => undefined;
  #response: (response: ProbeResponse) => void = () => undefined;
  #onClose: () => void = () => undefined;
  readonly #script: Script;

  constructor(script: Script) {
    this.#script = script;
  }

  route(handler: (request: ProbeRequest) => Promise<void>): Promise<void> {
    this.#handler = handler;
    return Promise.resolve();
  }

  onMainNavigation(listener: (url: string) => void): void {
    this.#navigation = listener;
  }

  onMainResponse(listener: (response: ProbeResponse) => void): void {
    this.#response = listener;
  }

  onDownload(): void {
    // The fake gives no download.
  }

  /** Sends one request through the route; true when it was let through. */
  async #request(url: string, resourceType: string, main: boolean): Promise<boolean> {
    const outcome: { action: 'continue' | 'abort' | null } = { action: null };
    const ends: (() => void)[] = [];
    await this.#handler({
      url,
      resourceType,
      isMainNavigation: main,
      continue: () => {
        outcome.action = 'continue';
        this.continued.push(url);
        return Promise.resolve();
      },
      abort: () => {
        outcome.action = 'abort';
        this.aborted.push({ url, resourceType });
        return Promise.resolve();
      },
      onEnd: (listener) => {
        ends.push(listener);
      },
    });
    for (const end of ends) {
      end();
    }
    return outcome.action === 'continue';
  }

  async goto(): Promise<void> {
    for (const [index, doc] of this.#script.documents.entries()) {
      if (index > 0) {
        // The next navigation comes only if the loader is still waiting for the page.
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 20);
        });
        if (this.closed) {
          throw new Error('page closed');
        }
      }
      this.navigations.push(doc.url);
      this.#navigation(doc.url);
      if (!(await this.#request(doc.url, 'document', true))) {
        throw new Error('net::ERR_BLOCKED_BY_CLIENT');
      }
      this.#response({
        url: doc.url,
        status: doc.status,
        setCookieNames: () => Promise.resolve(doc.cookies ?? []),
        bodyHead: (max) => Promise.resolve(doc.body.slice(0, max)),
      });
      if (index === 0) {
        for (const sub of this.#script.subresources ?? []) {
          await this.#request(sub.url, sub.resourceType, false);
        }
      }
    }
    if (this.#script.documents.length > 1) {
      // A page that keeps navigating never reaches load until it is closed.
      if (this.closed) {
        throw new Error('page closed');
      }
      await new Promise<void>((resolve) => {
        this.#onClose = resolve;
      });
      throw new Error('page closed');
    }
  }

  settle(): Promise<void> {
    return Promise.resolve();
  }

  facts(): Promise<PageFacts> {
    return Promise.resolve(this.#script.facts ?? { textChars: 0, hasForm: false, hasTable: false });
  }

  content(): Promise<string> {
    return Promise.resolve(this.#script.documents.at(-1)?.body ?? '');
  }

  close(): Promise<void> {
    this.closed = true;
    this.#onClose();
    return Promise.resolve();
  }
}

class FakeBrowser implements ProbeBrowser {
  readonly pages: FakePage[] = [];
  readonly #script: Script;

  constructor(script: Script) {
    this.#script = script;
  }

  newPage(): Promise<ProbePage> {
    const page = new FakePage(this.#script);
    this.pages.push(page);
    return Promise.resolve(page);
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}

/** Route deps with no robots file, one forbidden host and a count of the slots taken and given. */
function routeDeps(): { deps: RouteDeps; slots: { taken: number; given: number } } {
  const slots = { taken: 0, given: 0 };
  return {
    slots,
    deps: {
      isForbidden: (host) => host === 'forbidden.example',
      robotsFor: () =>
        Promise.resolve({
          verdict: { status: 404, kind: 'absent', rules: null },
          decision: 'absent',
        }),
      acquireHostSlot: () => {
        slots.taken += 1;
        return Promise.resolve(() => {
          slots.given += 1;
        });
      },
    },
  };
}

const PAGE = 'https://site.example/list';
const INCAPSULA_BODY =
  '<html><head><META NAME="robots" CONTENT="noindex"><script src="/_Incapsula_Resource?SWJIYLWA=fixture"></script></head><body></body></html>';
const PLAIN_BODY = `<html><body><table><tr><td>Fixture row</td></tr></table>${'x'.repeat(5000)}</body></html>`;

async function load(script: Script) {
  const browser = new FakeBrowser(script);
  const { deps, slots } = routeDeps();
  const { log, lines } = captureLogger();
  const loader = createLoader(browser, deps, log);
  const result = await loader.load(PAGE);
  return { result, page: browser.pages[0], slots, lines };
}

describe('the probe loader', () => {
  it('a challenge first document ends the load with its marker; no second navigation is waited for', async () => {
    const { result, page, slots } = await load({
      documents: [
        { url: PAGE, status: 200, body: INCAPSULA_BODY },
        { url: PAGE, status: 200, body: PLAIN_BODY },
      ],
    });
    expect(result).toEqual({
      kind: 'challenge',
      status: 200,
      marker: 'incapsula',
      sameUrlReloads: 0,
    });
    expect(page?.navigations).toEqual([PAGE]);
    expect(page?.continued).toEqual([PAGE]);
    expect(page?.closed).toBe(true);
    expect(slots.given).toBe(slots.taken);
  });

  it('a 403 to the first document is forbidden_first', async () => {
    const { result } = await load({ documents: [{ url: PAGE, status: 403, body: 'Forbidden' }] });
    expect(result).toMatchObject({ kind: 'challenge', status: 403, marker: 'forbidden_first' });
  });

  it('an Incapsula cookie on a short body is a challenge', async () => {
    const { result } = await load({
      documents: [{ url: PAGE, status: 200, body: 'Loading', cookies: ['incap_ses_123_456'] }],
    });
    expect(result).toMatchObject({ kind: 'challenge', marker: 'incapsula' });
  });

  it('a second navigation to the same URL is a reload loop', async () => {
    const { result, page } = await load({
      documents: [
        { url: PAGE, status: 200, body: PLAIN_BODY },
        { url: `${PAGE}#again`, status: 200, body: PLAIN_BODY },
      ],
    });
    expect(result).toMatchObject({ kind: 'challenge', marker: 'reload_loop', sameUrlReloads: 1 });
    expect(page?.closed).toBe(true);
  });

  it('an image request is aborted and a script is let through', async () => {
    const { result, page, slots } = await load({
      documents: [{ url: PAGE, status: 200, body: PLAIN_BODY }],
      subresources: [
        { url: 'https://site.example/logo.png', resourceType: 'image' },
        { url: 'https://site.example/app.js', resourceType: 'script' },
      ],
      facts: { textChars: 120, hasForm: true, hasTable: true },
    });
    expect(page?.aborted).toEqual([
      { url: 'https://site.example/logo.png', resourceType: 'image' },
    ]);
    expect(page?.continued).toEqual([PAGE, 'https://site.example/app.js']);
    expect(result).toEqual({
      kind: 'loaded',
      status: 200,
      bodyHead: PLAIN_BODY,
      setCookieNames: [],
      sameUrlReloads: 0,
      textChars: 120,
      hasForm: true,
      hasTable: true,
      dom: null,
    });
    // Every slot taken is given back once the page closes.
    expect(slots.taken).toBe(2);
    expect(slots.given).toBe(2);
  });

  it("a forbidden host's request is aborted and logged with its host only", async () => {
    const { page, lines } = await load({
      documents: [{ url: PAGE, status: 200, body: PLAIN_BODY }],
      subresources: [
        { url: 'https://forbidden.example/track.js?id=secret', resourceType: 'script' },
      ],
    });
    expect(page?.aborted).toEqual([
      { url: 'https://forbidden.example/track.js?id=secret', resourceType: 'script' },
    ]);
    const refused = lines.filter((line) => line.parsed.event === 'browser_probe.request_refused');
    expect(refused.map((line) => line.parsed)).toEqual([
      expect.objectContaining({
        host: 'forbidden.example',
        resourceType: 'script',
        reason: 'forbidden',
      }),
    ]);
    expect(refused[0]?.raw).not.toContain('track.js');
    expect(refused[0]?.raw).not.toContain('secret');
  });

  it('a main document to a forbidden host is refused and never requested', async () => {
    const browser = new FakeBrowser({
      documents: [{ url: 'https://forbidden.example/', status: 200, body: PLAIN_BODY }],
    });
    const { deps, slots } = routeDeps();
    const loader = createLoader(browser, deps, captureLogger().log);
    expect(await loader.load('https://forbidden.example/')).toEqual({
      kind: 'refused',
      reason: 'forbidden',
    });
    expect(browser.pages[0]?.continued).toEqual([]);
    expect(slots.taken).toBe(0);
  });

  it('keeps the DOM only when asked', async () => {
    const browser = new FakeBrowser({ documents: [{ url: PAGE, status: 200, body: PLAIN_BODY }] });
    const loader = createLoader(browser, routeDeps().deps, captureLogger().log);
    expect(await loader.load(PAGE, { keepDom: true })).toMatchObject({
      kind: 'loaded',
      dom: PLAIN_BODY,
    });
  });
});
