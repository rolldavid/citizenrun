// The form session's pure parts: the sign-in refusal, the pacing summary and the route handler
// every request passes. No case starts a browser; the real session runs in the capture tool and
// the real draft run.
import { describe, expect, it } from 'vitest';
import type { GateRequest, GateRoute, RouteDeps } from './browser.ts';
import {
  FormExportError,
  makeRouteHandler,
  pacing,
  releaseFor,
  validateSteps,
} from './form-export.ts';
import type { FormStep, RequestStart } from './form-export.ts';

type Robots = Awaited<ReturnType<RouteDeps['robotsFor']>>;

const ALLOWED: Robots = {
  verdict: { status: 200, kind: 'rules', rules: { groups: [] } },
  decision: 'allowed',
};
const DISALLOWED: Robots = {
  verdict: { status: 200, kind: 'rules', rules: { groups: [] } },
  decision: 'disallowed',
};

/** Route deps that record their calls and count each slot's releases. */
function deps(opts: { forbidden?: readonly string[]; robots?: (url: string) => Robots } = {}) {
  const calls = { robots: [] as string[], slots: [] as string[], released: 0 };
  const routeDeps: RouteDeps = {
    isForbidden: (host) => (opts.forbidden ?? []).includes(host),
    robotsFor: (url) => {
      calls.robots.push(url);
      return Promise.resolve(opts.robots?.(url) ?? ALLOWED);
    },
    acquireHostSlot: (host) => {
      calls.slots.push(host);
      return Promise.resolve(() => {
        calls.released += 1;
      });
    },
  };
  return { routeDeps, calls };
}

/** A request of a page that has not closed; `main` makes it the page's own document. */
function fakeRequest(url: string, resourceType: string, main = false): GateRequest {
  const page = { isClosed: () => false };
  return {
    url: () => url,
    method: () => 'GET',
    resourceType: () => resourceType,
    isNavigationRequest: () => main,
    frame: () => ({ parentFrame: () => null, page: () => page }),
  };
}

function fakeRoute(request: GateRequest): GateRoute & { readonly outcome: string[] } {
  const outcome: string[] = [];
  return {
    outcome,
    request: () => request,
    abort(code) {
      outcome.push(`abort:${code ?? ''}`);
      return Promise.resolve();
    },
    continue() {
      outcome.push('continue');
      return Promise.resolve();
    },
  };
}

async function handle(
  handler: ReturnType<typeof makeRouteHandler>,
  request: GateRequest,
): Promise<string[]> {
  const route = fakeRoute(request);
  await handler(route, request);
  return route.outcome;
}

describe('validateSteps', () => {
  it('a fill into a password, user, login or email selector is refused with sign_in_form', () => {
    for (const selector of ['#Password', 'input[name=username]', '#LoginName', '#txtEmail']) {
      const steps: FormStep[] = [{ kind: 'fill', selector, value: 'fixture' }];
      expect(() => {
        validateSteps(steps);
      }).toThrow(FormExportError);
      try {
        validateSteps(steps);
      } catch (error) {
        expect(error).toMatchObject({ reason: 'sign_in_form', status: null });
      }
    }
    // A search form's own fields and controls pass.
    expect(() => {
      validateSteps([
        { kind: 'check', selector: '#chkReceiptAll' },
        { kind: 'fill', selector: '#Filter_StartDate', value: '01/01/2025' },
        { kind: 'click', selector: '#btnSearch', waitForUrl: /\/Results/u },
        // Only a fill is a typed value: checking or clicking a control is never typing.
        { kind: 'click', selector: '#userGuide', waitForUrl: null },
      ]);
    }).not.toThrow();
  });
});

describe('pacing', () => {
  it('pacing gives requests and the smallest gap per host', () => {
    const log: RequestStart[] = [
      { host: 'a.example.test', path: '/one', at: 0 },
      { host: 'b.example.test', path: '/solo', at: 100 },
      { host: 'a.example.test', path: '/two', at: 2_000 },
      { host: 'a.example.test', path: '/three', at: 4_500 },
    ];
    expect(pacing(log)).toEqual({
      'a.example.test': { requests: 3, minGapMs: 2_000 },
      'b.example.test': { requests: 1, minGapMs: null },
    });
    expect(pacing([])).toEqual({});
  });
});

describe('makeRouteHandler', () => {
  it('the route handler records a start only for requests decideRoute lets through, and records the path without its query', async () => {
    const { routeDeps, calls } = deps({
      forbidden: ['forbidden.example.test'],
      robots: (url) => (url.includes('/private') ? DISALLOWED : ALLOWED),
    });
    const starts: RequestStart[] = [];
    const handler = makeRouteHandler(routeDeps, (start) => starts.push(start), {
      documentOnly: false,
    });

    const page = fakeRequest(
      'https://cf.example.test/Search/Results?name=FIXTURE&x=1',
      'document',
      true,
    );
    expect(await handle(handler, page)).toEqual(['continue']);
    expect(starts).toHaveLength(1);
    expect(starts[0]).toMatchObject({ host: 'cf.example.test', path: '/Search/Results' });
    expect(typeof starts[0]?.at).toBe('number');

    // A forbidden host is aborted and records nothing; so is an image.
    expect(
      await handle(handler, fakeRequest('https://forbidden.example.test/x', 'document', true)),
    ).toEqual(['abort:blockedbyclient']);
    expect(await handle(handler, fakeRequest('https://cf.example.test/logo.png', 'image'))).toEqual(
      ['abort:blockedbyclient'],
    );
    // Plain http is never requested.
    expect(await handle(handler, fakeRequest('http://cf.example.test/x', 'script'))).toEqual([
      'abort:blockedbyclient',
    ]);
    expect(starts).toHaveLength(1);

    // A path robots.txt disallows is read and recorded, never refused (D-982).
    expect(
      await handle(handler, fakeRequest('https://cf.example.test/private/Export', 'xhr')),
    ).toEqual(['continue']);
    expect(starts.map((start) => start.path)).toEqual(['/Search/Results', '/private/Export']);
    expect(starts.every((start) => !start.path.includes('?'))).toBe(true);
    expect(calls.slots).toEqual(['cf.example.test', 'cf.example.test']);
  });

  it('aborts Google analytics hosts before robots or host slots and records nothing', async () => {
    const { routeDeps, calls } = deps();
    const starts: RequestStart[] = [];
    const handler = makeRouteHandler(routeDeps, (start) => starts.push(start), {
      documentOnly: false,
    });
    for (const url of [
      'https://www.googletagmanager.com/gtag/js?id=G-123',
      'https://www.google-analytics.com/g/collect?v=2',
      'https://region1.google-analytics.com/g/collect?v=2',
      'https://analytics.google.com/g/collect',
      'https://stats.g.doubleclick.net/r/collect',
    ]) {
      expect(await handle(handler, fakeRequest(url, 'script')), url).toEqual([
        'abort:blockedbyclient',
      ]);
    }
    expect(starts).toEqual([]);
    expect(calls.robots).toEqual([]);
    expect(calls.slots).toEqual([]);
    expect(
      await handle(
        handler,
        fakeRequest('https://data.iowa.gov/catalog/dataset/917', 'document', true),
      ),
    ).toEqual(['continue']);
    expect(starts.map((start) => start.host)).toEqual(['data.iowa.gov']);
  });

  it('with documentOnly a script or stylesheet request is aborted and records nothing', async () => {
    const { routeDeps, calls } = deps();
    const starts: RequestStart[] = [];
    const handler = makeRouteHandler(routeDeps, (start) => starts.push(start), {
      documentOnly: true,
    });
    for (const type of ['script', 'stylesheet', 'xhr', 'fetch']) {
      expect(
        await handle(handler, fakeRequest(`https://cf.example.test/asset.${type}`, type)),
      ).toEqual(['abort:blockedbyclient']);
    }
    expect(starts).toEqual([]);
    expect(calls.robots).toEqual([]);
    expect(calls.slots).toEqual([]);
    // The page's own document is let through, once its host's slot is granted.
    expect(
      await handle(handler, fakeRequest('https://cf.example.test/Lookup?name=X', 'document', true)),
    ).toEqual(['continue']);
    expect(starts.map((start) => start.path)).toEqual(['/Lookup']);
    expect(calls.slots).toEqual(['cf.example.test']);
  });

  it('a slot granted to a request is released once by releaseFor', async () => {
    const { routeDeps, calls } = deps();
    const handler = makeRouteHandler(routeDeps, () => undefined, { documentOnly: false });
    const request = fakeRequest('https://cf.example.test/page', 'document', true);
    expect(await handle(handler, request)).toEqual(['continue']);
    expect(calls.released).toBe(0);
    releaseFor(request);
    releaseFor(request);
    expect(calls.released).toBe(1);
    // A request that never held a slot releases nothing.
    releaseFor(fakeRequest('https://cf.example.test/other', 'document'));
    expect(calls.released).toBe(1);
  });

  it('a request whose continue fails gives its slot back at once', async () => {
    const { routeDeps, calls } = deps();
    const handler = makeRouteHandler(routeDeps, () => undefined, { documentOnly: false });
    const request = fakeRequest('https://cf.example.test/page', 'document', true);
    const route: GateRoute = {
      request: () => request,
      abort: () => Promise.resolve(),
      continue: () => Promise.reject(new Error('the page closed')),
    };
    await handler(route, request);
    expect(calls.released).toBe(1);
    releaseFor(request);
    expect(calls.released).toBe(1);
  });
});

describe('FormExportError', () => {
  it('names its reason, status and a missing control, never a URL', () => {
    const missing = new FormExportError('control_missing', null, '#btnExportResults');
    expect(missing.reason).toBe('control_missing');
    expect(missing.selector).toBe('#btnExportResults');
    expect(missing.message).toBe('form_export_control_missing (#btnExportResults)');
    expect(new FormExportError('http_status', 503).message).toBe('form_export_http_status: 503');
  });
});
