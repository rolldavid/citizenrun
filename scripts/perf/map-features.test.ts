import { LEGAL_VERSIONS } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  CAMERA,
  FEATURES_LIMIT,
  MAP_FEATURES_VIEWPORT,
  buildFeaturesRecord,
  effectiveMinZoom,
  main,
  parseMapFeaturesArgs,
  viewPlan,
} from './map-features.ts';
import type {
  FeatureSample,
  MapFeaturesDeps,
  PwBrowser,
  PwContext,
  PwContextOptions,
  PwPage,
} from './map-features.ts';
import { PERF_POINTS } from './points.ts';

const LOWER48_MAX = [-131, 20.5, -60.5, 52.5] as const;
const CODE = '123456';
// The fake map's size and the floor the lower 48's max box gives it, to two decimals.
const FLOOR = Math.round(effectiveMinZoom({ width: 880, height: 840 }, LOWER48_MAX) * 100) / 100;

describe('arguments', () => {
  it('arguments', () => {
    expect(
      parseMapFeaturesArgs(['--base-url', 'http://localhost:8080/', '--out', 'x.json']),
    ).toEqual({
      baseUrl: 'http://localhost:8080',
      out: 'x.json',
      email: 'perf_01@example.test',
    });
    expect(
      parseMapFeaturesArgs([
        '--base-url',
        'https://staging.example.test',
        '--out',
        'x.json',
        '--email',
        'load_02@example.test',
      ]).email,
    ).toBe('load_02@example.test');
    const cases: [string[], string][] = [
      [['--out', 'x.json'], '--base-url'],
      [['--base-url', 'http://localhost:8080'], '--out'],
      [['--base-url', 'http://localhost:8080', '--out', 'x.txt'], '--out'],
      [['--base-url', 'http://example.test', '--out', 'x.json'], '--base-url'],
      [
        [
          '--base-url',
          'http://localhost:8080',
          '--out',
          'x.json',
          '--email',
          'someone@example.test',
        ],
        '--email',
      ],
    ];
    for (const [argv, flag] of cases) {
      let message = '';
      try {
        parseMapFeaturesArgs(argv);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message, argv.join(' ')).toContain(flag);
      expect(message).not.toContain('someone');
    }
  });
});

describe('the plan and the floor', () => {
  it('the view plan', () => {
    const plan = viewPlan();
    expect(plan).toHaveLength(15);
    expect(plan.filter((step) => step.measured)).toHaveLength(14);
    expect(plan.map((step) => [step.action, step.zoom, step.measured])).toEqual([
      ['nearMe', 11, true],
      ['zoomOut', 10, true],
      ['zoomOut', 9, true],
      ['zoomOut', 8, true],
      ['zoomOut', 7, true],
      ['zoomOut', 6, true],
      ['zoomOut', 5, true],
      ['zoomOut', 4, true],
      ['zoomOut', 3, true],
      ['nearMe', 11, false],
      ['zoomIn', 12, true],
      ['zoomIn', 13, true],
      ['zoomIn', 14, true],
      ['zoomIn', 15, true],
      ['zoomIn', 16, true],
    ]);
    expect(CAMERA).toEqual({ minZoom: 3, maxZoom: 16, nearMeZoom: 11 });
    expect(MAP_FEATURES_VIEWPORT).toEqual({ width: 1440, height: 900 });
    expect(FEATURES_LIMIT).toBe(2000);
  });

  it('the lowest zoom', () => {
    const zoom = effectiveMinZoom({ width: 880, height: 840 }, LOWER48_MAX);
    expect(zoom).toBeGreaterThan(3.85);
    expect(zoom).toBeLessThan(3.87);
    expect(effectiveMinZoom({ width: 400, height: 300 }, LOWER48_MAX)).toBe(3);
  });
});

const META = {
  date: '2026-12-01T00:00:00.000Z',
  gitSha: 'a'.repeat(40),
  environment: 'local' as const,
  device: {
    kind: 'host' as const,
    model: 'Fixture1,1',
    cpu: 'Fixture CPU',
    browser: 'chromium 140.0',
    viewport: '1440x900',
    mapSize: '880x840',
  },
  method: 'fixture method',
  notes: ['fixture note'],
};

function fixtureSamples(largest: number): FeatureSample[] {
  const samples: FeatureSample[] = [];
  for (const point of PERF_POINTS.slice(0, 10)) {
    for (const step of viewPlan().filter((s) => s.measured)) {
      const clamped = step.zoom === 3;
      samples.push({
        viewport: point.state,
        requestedZoom: step.zoom,
        effectiveZoom: clamped ? 3.85 : step.zoom,
        clamped,
        features: point.state === 'TX' && step.zoom === 8 ? largest : 100 + step.zoom,
        styleErrors: 0,
        note: null,
      });
    }
  }
  return samples;
}

describe('buildFeaturesRecord', () => {
  it('the record', () => {
    const samples = fixtureSamples(1980);
    expect(samples).toHaveLength(140);
    const record = buildFeaturesRecord(samples, META);
    expect(record.budget).toBe('BUD-map-features');
    expect(record.sampleSize).toBe(140);
    expect(record.statistic).toEqual({
      kind: 'maximum',
      value: 1980,
      viewport: 'TX',
      requestedZoom: 8,
    });
    expect(record.target).toEqual({ max: 2000 });
    expect(record.pass).toBe(true);
    expect(record.samples.filter((s) => s.clamped)).toHaveLength(10);
    expect(buildFeaturesRecord(fixtureSamples(2000), META).pass).toBe(true);
    expect(buildFeaturesRecord(fixtureSamples(2001), META).pass).toBe(false);

    const text = JSON.stringify(record);
    expect(text).not.toContain('@');
    expect(text).not.toMatch(/"(lat|lng|latitude|longitude)"/);
    expect(text).not.toMatch(/\d\.\d{4}/);
    expect(() => buildFeaturesRecord([], META)).toThrow();
  });
});

// A fake browser: the page answers the selectors, writes the count after each press and reports
// counts from a table; the clock moves only with waitForTimeout.

type FakeOptions = {
  /** No write after this press (a `<state> zoom <n>` label of the camera after it). */
  silentAt?: (state: string, zoom: number) => boolean;
  styleErrors?: string;
  mapSize?: { width: number; height: number };
  me?: string;
  /** The agreements the account is asked again; the notice covers the map until none is left. */
  consentsNeeded?: string[];
  /** Something else lies over the map's controls. */
  covered?: boolean;
  countOf?: (state: string, zoom: number) => number;
};

function countFor(state: string, zoom: number): number {
  return state.charCodeAt(0) * 3 + zoom * 50;
}

function fakeBrowser(options: FakeOptions = {}) {
  const presses: string[] = [];
  const geolocations: { latitude: number; longitude: number }[] = [];
  const contextOptions: PwContextOptions[] = [];
  const requests: {
    url: string;
    method: string;
    headers: Record<string, string>;
    data?: string;
  }[] = [];
  const needed = new Set(options.consentsNeeded ?? []);
  let clockMs = 0;
  let closed = false;
  let writes = 0;
  let installed = false;
  let zoom = 3;
  let features = 0;
  let state = '';
  let gotos = 0;
  // A browser answers getCurrentPosition from the document's last fix while it is younger than
  // maximumAge, as Chromium does: a new document asks the position again.
  let documentFix: { latitude: number; longitude: number } | null = null;
  const size = options.mapSize ?? { width: 880, height: 840 };
  const minZoom = effectiveMinZoom(size, LOWER48_MAX);

  const page: PwPage = {
    goto: () => {
      gotos += 1;
      documentFix = null;
      installed = false;
      return Promise.resolve(null);
    },
    waitForSelector: () => Promise.resolve(null),
    click: (selector) => {
      if (needed.size > 0 || options.covered === true) {
        return Promise.reject(new Error('page.click: Timeout 30000ms exceeded.'));
      }
      presses.push(selector);
      if (selector.includes('near-me')) {
        documentFix ??= geolocations.at(-1) ?? null;
        state = PERF_POINTS.find((p) => p.lat === documentFix?.latitude)?.state ?? 'ZZ';
        zoom = 11;
      } else if (selector.includes('zoom-out')) {
        zoom -= 1;
      } else {
        zoom += 1;
      }
      if (options.silentAt?.(state, zoom) !== true) {
        writes += installed ? 1 : 0;
        features = Math.round((options.countOf ?? countFor)(state, Math.max(zoom, minZoom)));
      }
      return Promise.resolve();
    },
    evaluate: (expression) => {
      if (expression.includes('MutationObserver')) {
        installed = true;
        return Promise.resolve(true);
      }
      return Promise.resolve({
        writes,
        features: String(features),
        state: 'ready',
        styleErrors: options.styleErrors ?? '0',
        width: size.width,
        height: size.height,
      });
    },
    waitForTimeout: (ms) => {
      clockMs += ms;
      return Promise.resolve();
    },
    on: () => undefined,
  };
  const context: PwContext = {
    request: {
      fetch: (url, init) => {
        requests.push({
          url,
          method: init.method,
          headers: init.headers,
          ...(init.data === undefined ? {} : { data: init.data }),
        });
        const path = new URL(url).pathname;
        if (path === '/v1/me/consents') {
          needed.delete((JSON.parse(init.data ?? '{}') as { kind: string }).kind);
        }
        const body =
          path === '/v1/auth/email/start'
            ? { pendingToken: 'p'.repeat(43) }
            : path === '/v1/auth/email/verify'
              ? { token: null, created: false }
              : {
                  email: 'perf_01@example.test',
                  onboardingStep: options.me ?? 'done',
                  consents: { needed: [...needed] },
                };
        return Promise.resolve({
          status: () => 200,
          text: () => Promise.resolve(JSON.stringify(body)),
        });
      },
    },
    newPage: () => Promise.resolve(page),
    setGeolocation: (geolocation) => {
      geolocations.push(geolocation);
      return Promise.resolve();
    },
  };
  const browser: PwBrowser = {
    newContext: (contextOption) => {
      contextOptions.push(contextOption);
      return Promise.resolve(context);
    },
    version: () => '140.0.0.0',
    close: () => {
      closed = true;
      return Promise.resolve();
    },
  };
  return {
    browser,
    presses,
    geolocations,
    contextOptions,
    requests,
    clockMs: () => clockMs,
    closed: () => closed,
    gotos: () => gotos,
  };
}

function harness(
  fake: ReturnType<typeof fakeBrowser>,
  env: Record<string, string> = { PERF_REVIEW_CODE: CODE },
) {
  const printed: string[] = [];
  const written = new Map<string, string>();
  const deps: MapFeaturesDeps = {
    launchBrowser: () => Promise.resolve(fake.browser),
    nowIso: () => '2026-12-01T00:00:00.000Z',
    gitSha: () => 'a'.repeat(40),
    hostInfo: () => ({ kind: 'host', model: 'Fixture1,1', cpu: 'Fixture CPU' }),
    writeFile: (path, text) => {
      written.set(path, text);
      return Promise.resolve();
    },
    print: (line) => {
      printed.push(line);
    },
    env,
  };
  return { deps, printed, written };
}

const ARGS = ['--base-url', 'http://localhost:8080', '--out', '/p/m03-BUD-map-features.json'];

describe('main', () => {
  it('a full run on a fake page', async () => {
    const fake = fakeBrowser();
    const h = harness(fake);
    expect(await main(ARGS, h.deps)).toBe(0);
    const record = JSON.parse(h.written.get('/p/m03-BUD-map-features.json') ?? '{}') as {
      samples: FeatureSample[];
      sampleSize: number;
      environment: string;
      device: Record<string, unknown>;
      notes: string[];
      pass: boolean;
      statistic: Record<string, unknown>;
    };
    expect(record.sampleSize).toBe(140);
    expect(record.environment).toBe('local');
    expect([...new Set(record.samples.map((s) => s.viewport))]).toEqual(
      PERF_POINTS.slice(0, 10).map((p) => p.state),
    );
    expect(fake.geolocations).toEqual(
      PERF_POINTS.slice(0, 10).map((p) => ({ latitude: p.lat, longitude: p.lng })),
    );
    const count = (id: string): number =>
      fake.presses.filter((p) => p === `[data-testid="${id}"]`).length;
    expect(count('explore.map-near-me')).toBe(20);
    expect(count('explore.map-zoom-out')).toBe(80);
    expect(count('explore.map-zoom-in')).toBe(50);
    expect(record.device).toEqual({
      kind: 'host',
      model: 'Fixture1,1',
      cpu: 'Fixture CPU',
      browser: 'chromium 140.0.0.0',
      viewport: '1440x900',
      mapSize: '880x840',
    });
    expect(record.notes[0]).toContain(`zoom 3 is clamped to ${FLOOR.toFixed(2)} `);
    const clamped = record.samples.filter((s) => s.clamped);
    expect(clamped.map((s) => [s.requestedZoom, s.effectiveZoom])).toEqual(
      Array.from({ length: 10 }, () => [3, FLOOR]),
    );
    expect(record.pass).toBe(true);
    expect(record.statistic).toEqual({
      kind: 'maximum',
      value: countFor('WA', 16),
      viewport: 'WA',
      requestedZoom: 16,
    });

    expect(fake.contextOptions).toEqual([
      {
        viewport: { width: 1440, height: 900 },
        deviceScaleFactor: 1,
        colorScheme: 'light',
        reducedMotion: 'reduce',
        locale: 'en-US',
        timezoneId: 'America/New_York',
        permissions: ['geolocation'],
      },
    ]);
    // Signed in as a web client through the context, so its cookie stays in the context.
    expect(fake.requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
      'POST /v1/auth/email/start',
      'POST /v1/auth/email/verify',
      'GET /v1/me',
      'GET /v1/me',
    ]);
    for (const request of fake.requests) {
      expect(request.headers['X-OS-Client']).toBe('web');
      expect(request.headers.Origin).toBe('http://localhost:8080');
    }
    expect(fake.closed()).toBe(true);

    expect(h.printed).toHaveLength(11);
    expect(h.printed[0]?.startsWith('NC ')).toBe(true);
    expect(h.printed[0]?.split(' ')).toHaveLength(15);
    expect(h.printed.at(-1)).toBe(
      `BUD-map-features max ${String(countFor('WA', 16))} at WA zoom 16 (target at most 2000): pass`,
    );
    const text = [...h.printed, ...h.written.values()].join('\n');
    expect(text).not.toContain(CODE);
    expect(text).not.toContain('@');
    for (const point of PERF_POINTS) {
      expect(text).not.toContain(String(point.lat));
    }
  });

  it('each capitol opens Explore again, so Near me reads that capitol and not the last fix', async () => {
    const fake = fakeBrowser();
    const h = harness(fake);
    expect(await main(ARGS, h.deps)).toBe(0);
    const record = JSON.parse(h.written.get('/p/m03-BUD-map-features.json') ?? '{}') as {
      samples: FeatureSample[];
    };
    expect(fake.gotos()).toBe(10);
    for (const point of PERF_POINTS.slice(0, 10)) {
      const at11 = record.samples.find((s) => s.viewport === point.state && s.requestedZoom === 11);
      expect(at11?.features).toBe(countFor(point.state, 11));
    }
    expect(h.printed[1]?.split(' ').slice(1)).not.toEqual(h.printed[0]?.split(' ').slice(1));
  });

  it('agrees to documents asked again before it opens the map', async () => {
    const fake = fakeBrowser({ consentsNeeded: ['terms', 'privacy_policy'] });
    const h = harness(fake);
    expect(await main(ARGS, h.deps)).toBe(0);
    const sent = fake.requests
      .filter((r) => new URL(r.url).pathname === '/v1/me/consents')
      .map((r): unknown => JSON.parse(r.data ?? '{}'));
    expect(sent).toEqual([
      { kind: 'terms', version: LEGAL_VERSIONS.terms, granted: true },
      { kind: 'privacy_policy', version: LEGAL_VERSIONS.privacy_policy, granted: true },
    ]);
  });

  it('a covered control fails the view and is no figure over the limit', async () => {
    const fake = fakeBrowser({ covered: true });
    const h = harness(fake);
    expect(await main(ARGS, h.deps)).toBe(4);
    expect(h.printed.at(-1)).toBe(
      'map-features: the control for NC zoom 11 could not be pressed within 30 s',
    );
    expect(h.written.size).toBe(0);
    expect(fake.closed()).toBe(true);
  });

  it('a view that never settles fails', async () => {
    const fake = fakeBrowser({ silentAt: (state, zoom) => state === 'TX' && zoom === 12 });
    const h = harness(fake);
    const before = fake.clockMs();
    expect(await main(ARGS, h.deps)).toBe(4);
    expect(h.printed.at(-1)).toBe(
      'map-features: the view at TX zoom 12 did not settle within 30 s',
    );
    expect(fake.clockMs() - before).toBeGreaterThanOrEqual(30_000);
    expect(h.written.size).toBe(0);
    expect(fake.closed()).toBe(true);
  });

  it('the floor is measured as it stands', async () => {
    const fake = fakeBrowser({ silentAt: (_state, zoom) => zoom === 3 });
    const h = harness(fake);
    expect(await main(ARGS, h.deps)).toBe(0);
    const record = JSON.parse(h.written.get('/p/m03-BUD-map-features.json') ?? '{}') as {
      samples: FeatureSample[];
    };
    const floor = record.samples.filter((s) => s.requestedZoom === 3);
    expect(floor).toHaveLength(10);
    for (const sample of floor) {
      expect(sample.clamped).toBe(true);
      expect(sample.note).toBe('camera at its minimum');
      expect(sample.effectiveZoom).toBe(FLOOR);
    }
    expect(record.samples.filter((s) => s.note !== null)).toHaveLength(10);
  });

  it('a count over the limit writes its record and exits 1', async () => {
    const fake = fakeBrowser({
      countOf: (state, zoom) => (state === 'NE' && zoom === 14 ? 2001 : 10),
    });
    const h = harness(fake);
    expect(await main(ARGS, h.deps)).toBe(1);
    const record = JSON.parse(h.written.get('/p/m03-BUD-map-features.json') ?? '{}') as {
      pass: boolean;
      statistic: Record<string, unknown>;
    };
    expect(record.pass).toBe(false);
    expect(record.statistic).toEqual({
      kind: 'maximum',
      value: 2001,
      viewport: 'NE',
      requestedZoom: 14,
    });
    expect(h.printed.at(-1)).toBe(
      'BUD-map-features max 2001 at NE zoom 14 (target at most 2000): miss',
    );
  });

  it('style errors fail', async () => {
    const fake = fakeBrowser({ styleErrors: '2' });
    const h = harness(fake);
    expect(await main(ARGS, h.deps)).toBe(4);
    expect(h.printed.at(-1)).toBe('map-features: the map reports style errors');
    expect(h.written.size).toBe(0);
  });

  it('a missing browser, a missing code and bad arguments', async () => {
    const fake = fakeBrowser();
    const h = harness(fake);
    const noBrowser: MapFeaturesDeps = {
      ...h.deps,
      launchBrowser: () => Promise.reject(new Error('Executable does not exist')),
    };
    expect(await main(ARGS, noBrowser)).toBe(2);
    expect(h.printed.at(-1)).toContain(
      'run pnpm --filter @citizenrun/mobile exec playwright install chromium',
    );

    const noCode = harness(fakeBrowser(), {});
    expect(await main(ARGS, noCode.deps)).toBe(3);
    expect(noCode.printed).toEqual(['map-features: PERF_REVIEW_CODE is not set']);

    expect(await main(['--out', 'x.json'], h.deps)).toBe(2);
    expect(h.printed.at(-1)).toContain('--base-url');
  });
});
