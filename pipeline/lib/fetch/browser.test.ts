import { describe, expect, it } from 'vitest';
import {
  BrowserExportError,
  decideRoute,
  downloadOnPageOrPopup,
  electionIdsFromHtml,
  exportAfterChoicesOn,
  mainDocumentError,
  readSelectOptionsOn,
  readTablePagesOn,
  selectOptionsFromHtml,
} from './browser.ts';
import type { ExportResult, FormPage, RouteDecision, RouteDeps } from './browser.ts';
import { DailyCapError } from './rate.ts';

type Robots = Awaited<ReturnType<RouteDeps['robotsFor']>>;

const ALLOWED: Robots = {
  verdict: { status: 200, kind: 'rules', rules: { groups: [] } },
  decision: 'allowed',
};

/** Route deps that record their calls; the host slot is granted when the test says so. */
function deps(opts: {
  forbidden?: readonly string[];
  robots?: (url: string) => Robots;
  slot?: (host: string) => Promise<() => void>;
}) {
  const calls = { robots: [] as string[], slots: [] as string[], released: 0 };
  const routeDeps: RouteDeps = {
    isForbidden: (host) => (opts.forbidden ?? []).includes(host),
    robotsFor: (url) => {
      calls.robots.push(url);
      return Promise.resolve(opts.robots?.(url) ?? ALLOWED);
    },
    acquireHostSlot: (host) => {
      calls.slots.push(host);
      return (
        opts.slot?.(host) ??
        Promise.resolve(() => {
          calls.released += 1;
        })
      );
    },
  };
  return { routeDeps, calls };
}

describe('decideRoute', () => {
  it('aborts images, fonts and media without asking robots or taking a slot', async () => {
    const { routeDeps, calls } = deps({});
    for (const resourceType of ['image', 'font', 'media']) {
      expect(
        await decideRoute({ url: 'https://a.example.test/x', resourceType }, routeDeps),
      ).toEqual({ action: 'abort', reason: 'resource_type' });
    }
    expect(calls.robots).toEqual([]);
    expect(calls.slots).toEqual([]);
  });

  it('aborts a forbidden host', async () => {
    const { routeDeps, calls } = deps({ forbidden: ['forbidden.example.test'] });
    expect(
      await decideRoute(
        { url: 'https://forbidden.example.test/page', resourceType: 'document' },
        routeDeps,
      ),
    ).toEqual({ action: 'abort', reason: 'forbidden' });
    expect(calls.robots).toEqual([]);
    expect(calls.slots).toEqual([]);
  });

  it('a robots-disallowed path continues once the slot is granted, recorded disallowed_read (D-982)', async () => {
    const { routeDeps, calls } = deps({
      robots: () => ({
        verdict: { status: 200, kind: 'rules', rules: { groups: [] } },
        decision: 'disallowed',
      }),
    });
    const decision = await decideRoute(
      { url: 'https://a.example.test/CandidateInquiry/Statewide/x', resourceType: 'xhr' },
      routeDeps,
    );
    expect(decision).toMatchObject({ action: 'continue', robots: 'disallowed_read' });
    expect(calls.robots).toEqual(['https://a.example.test/CandidateInquiry/Statewide/x']);
    // The host slot (the pace and the daily cap) is still taken.
    expect(calls.slots).toEqual(['a.example.test']);
  });

  it('a challenged robots.txt aborts; an unavailable one continues, recorded unavailable', async () => {
    const challenged = deps({
      robots: () => ({
        verdict: { status: 403, kind: 'challenge', rules: null },
        decision: 'disallowed',
      }),
    });
    expect(
      await decideRoute(
        { url: 'https://a.example.test/', resourceType: 'document' },
        challenged.routeDeps,
      ),
    ).toEqual({ action: 'abort', reason: 'challenge' });
    const unavailable = deps({
      robots: () => ({
        verdict: { status: 503, kind: 'unavailable', rules: null },
        decision: 'disallowed',
      }),
    });
    expect(
      await decideRoute(
        { url: 'https://a.example.test/', resourceType: 'document' },
        unavailable.routeDeps,
      ),
    ).toMatchObject({ action: 'continue', robots: 'unavailable' });
    expect(challenged.calls.slots).toEqual([]);
    expect(unavailable.calls.slots).toEqual(['a.example.test']);
  });

  it('aborts a request that is not https', async () => {
    const { routeDeps, calls } = deps({});
    expect(
      await decideRoute({ url: 'http://a.example.test/x', resourceType: 'script' }, routeDeps),
    ).toEqual({ action: 'abort', reason: 'not_https' });
    expect(calls.robots).toEqual([]);
  });

  it('an allowed request continues only after the host slot is granted', async () => {
    let grant: ((release: () => void) => void) | null = null;
    const { routeDeps, calls } = deps({
      robots: () => ({ verdict: { status: 404, kind: 'absent', rules: null }, decision: 'absent' }),
      slot: () =>
        new Promise((resolve) => {
          grant = resolve;
        }),
    });
    let decided: RouteDecision | null = null;
    const pending = decideRoute(
      { url: 'https://A.example.test/export', resourceType: 'document' },
      routeDeps,
    ).then((decision) => {
      decided = decision;
      return decision;
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(decided).toBeNull();
    expect(calls.slots).toEqual(['a.example.test']);
    let released = 0;
    (grant as ((release: () => void) => void) | null)?.(() => {
      released += 1;
    });
    const decision = await pending;
    expect(decision).toMatchObject({ action: 'continue', robots: 'absent' });
    if (decision.action === 'continue') {
      decision.release();
    }
    expect(released).toBe(1);
  });

  it('a request whose page closed while it waited gives its slot back at once', async () => {
    // Regression: such a request held its host's slot until the hold limit, stalling the next page.
    const { routeDeps, calls } = deps({});
    let closed = false;
    const decision = await decideRoute(
      {
        url: 'https://a.example.test/CandidateInquiry/StatewideCandidate/OfficeList',
        resourceType: 'xhr',
        pageClosed: () => closed,
      },
      routeDeps,
    );
    expect(decision.action).toBe('continue');
    if (decision.action === 'continue') {
      decision.release();
    }
    expect(calls.released).toBe(1);
    closed = true;
    expect(
      await decideRoute(
        {
          url: 'https://a.example.test/GetClientIpAddress',
          resourceType: 'xhr',
          pageClosed: () => closed,
        },
        routeDeps,
      ),
    ).toEqual({ action: 'abort', reason: 'page_closed' });
    expect(calls.slots).toEqual(['a.example.test', 'a.example.test']);
    expect(calls.released).toBe(2);
    expect(mainDocumentError('page_closed')).toMatchObject({ result: 'error', reason: 'load' });
  });

  it('with a host list, a request to any other host is aborted before robots.txt is asked', async () => {
    const { routeDeps, calls } = deps({});
    const hosts = new Set(['portal.example.test']);
    expect(
      await decideRoute(
        { url: 'https://analytics.example.test/collect', resourceType: 'ping' },
        routeDeps,
        undefined,
        hosts,
      ),
    ).toEqual({ action: 'abort', reason: 'other_host' });
    expect(calls.robots).toEqual([]);
    expect(calls.slots).toEqual([]);
    const own = await decideRoute(
      { url: 'https://PORTAL.example.test/candidateinquiry', resourceType: 'document' },
      routeDeps,
      undefined,
      hosts,
    );
    expect(own.action).toBe('continue');
    expect(mainDocumentError('other_host')).toMatchObject({
      result: 'disallowed',
      reason: 'blocked_host',
    });
  });

  it('a daily cap aborts the request', async () => {
    const { routeDeps } = deps({
      slot: (host) => Promise.reject(new DailyCapError(host)),
    });
    expect(
      await decideRoute({ url: 'https://a.example.test/x', resourceType: 'fetch' }, routeDeps),
    ).toEqual({ action: 'abort', reason: 'daily_cap' });
  });
});

describe('electionIdsFromHtml', () => {
  const page = `
    <select id="ddlCounty"><option value="1">Adams 2027</option></select>
    <select id="ddlElection" name="ctl00$ddlElection">
      <option value="">Select an election</option>
      <option value="901">November 2027 General</option>
      <option value="894">February 10, 2026 Special</option>
      <option value="870">November 2025 General</option>
      <option value="abc">2027 Other</option>
      <option value="0">2027 None</option>
      <option value="901">November 2027 General (again)</option>
    </select>`;

  it('reads the first select whose id or name holds "lection", current and later years only', () => {
    expect(electionIdsFromHtml(page, null, 2026)).toEqual([901, 894]);
    expect(electionIdsFromHtml(page, null, 2027)).toEqual([901]);
  });

  it('uses the given selector', () => {
    expect(electionIdsFromHtml(page, '#ddlCounty', 2026)).toEqual([1]);
  });

  it('a selector that matches no select is election_select', () => {
    expect(() => electionIdsFromHtml(page, '#missing', 2026)).toThrow(BrowserExportError);
    const caught = ((): unknown => {
      try {
        electionIdsFromHtml(page, 'div', 2026);
        return null;
      } catch (error) {
        return error;
      }
    })();
    expect(caught).toMatchObject({ result: 'error', reason: 'election_select' });
  });

  it('a page without an election list has no ids', () => {
    expect(electionIdsFromHtml('<select name="county"></select>', null, 2026)).toEqual([]);
  });
});

/** What a fake page's step threw, or null. */
async function thrown(step: () => Promise<unknown>): Promise<unknown> {
  try {
    await step();
    return null;
  } catch (error) {
    return error;
  }
}

/**
 * A fake page: `views` are the page's HTML, one per state; choosing an option, pressing a control
 * or waiting moves to the state `move` names. It records every call, so a test sees what was chosen and pressed.
 */
function fakePage(opts: {
  views: Record<string, string>;
  start: string;
  move?: (view: string, step: string) => string;
  controls?: (view: string) => readonly string[];
  download?: ExportResult;
}) {
  let view = opts.start;
  const calls: string[] = [];
  const page: FormPage = {
    url: () => `https://portal.example.test/list?view=${view}`,
    content: () => Promise.resolve(opts.views[view] ?? ''),
    selectOption(select, value) {
      calls.push(`select ${select}=${value}`);
      view = opts.move?.(view, `${select}=${value}`) ?? view;
      return Promise.resolve();
    },
    hasControl(text) {
      return Promise.resolve((opts.controls?.(view) ?? []).includes(text));
    },
    waitForControl(text) {
      calls.push(`wait for ${text}`);
      view = opts.move?.(view, `wait for ${text}`) ?? view;
      return Promise.resolve();
    },
    waitFor(selector) {
      calls.push(`wait ${selector}`);
      view = opts.move?.(view, `wait ${selector}`) ?? view;
      return Promise.resolve();
    },
    press(text) {
      calls.push(`press ${text}`);
      view = opts.move?.(view, `press ${text}`) ?? view;
      return Promise.resolve();
    },
    pressForDownload(text) {
      calls.push(`download ${text}`);
      return opts.download === undefined
        ? Promise.reject(new BrowserExportError('error', 'no_download'))
        : Promise.resolve(opts.download);
    },
  };
  return { page, calls, view: () => view };
}

const FORM = `
  <select id="ElectionId" name="ElectionId">
    <option value="351">10/09/2027</option>
    <option value="345" selected>12/12/2026</option>
    <option value="344">  11/03/2026 </option>
  </select>
  <select id="scope"><option value="S">Statewide</option><option value="P">Parish</option></select>`;

describe('refusePath', () => {
  it('a refused path is aborted before robots.txt is asked, and ends the step as refused_path', async () => {
    const { routeDeps, calls } = deps({});
    const refuse = (host: string, path: string): boolean =>
      host === 'portal.example.test' &&
      path.toLowerCase().startsWith('/candidateinquiry/statewide/');
    expect(
      await decideRoute(
        {
          url: 'https://portal.example.test/CANDIDATEINQUIRY/Statewide/Export?id=1',
          resourceType: 'document',
        },
        routeDeps,
        refuse,
      ),
    ).toEqual({ action: 'abort', reason: 'refused_path' });
    expect(calls.robots).toEqual([]);
    expect(calls.slots).toEqual([]);
    // A path it does not refuse goes on to robots.txt and the host slot.
    const allowed = await decideRoute(
      {
        url: 'https://portal.example.test/CandidateInquiry/StatewideCandidate/List',
        resourceType: 'xhr',
      },
      routeDeps,
      refuse,
    );
    expect(allowed.action).toBe('continue');
    expect(calls.robots).toEqual([
      'https://portal.example.test/CandidateInquiry/StatewideCandidate/List',
    ]);
    expect(mainDocumentError('refused_path')).toMatchObject({
      result: 'disallowed',
      reason: 'refused_path',
    });
  });
});

describe('readSelectOptions', () => {
  it('lists the options of a select with their labels as shown, in page order', async () => {
    const { page, calls } = fakePage({ views: { form: FORM }, start: 'form' });
    expect(await readSelectOptionsOn(page, '#ElectionId')).toEqual([
      { value: '351', label: '10/09/2027' },
      { value: '345', label: '12/12/2026' },
      { value: '344', label: '11/03/2026' },
    ]);
    // Reading the options chooses nothing.
    expect(calls).toEqual([]);
    expect(await thrown(() => readSelectOptionsOn(page, '#missing'))).toMatchObject({
      result: 'error',
      reason: 'select',
    });
    // A selector that finds an element that is not a select is refused too.
    expect(() => selectOptionsFromHtml('<div id="x"></div>', '#x')).toThrow(BrowserExportError);
  });
});

describe('exportAfterChoices', () => {
  const download: ExportResult = {
    bytes: new TextEncoder().encode('fixture'),
    suggestedName: 'list.csv',
    finalUrl: 'https://portal.example.test/export',
    status: 200,
  };

  it('chooses each option in order, then presses the export control', async () => {
    const { page, calls } = fakePage({ views: { form: FORM }, start: 'form', download });
    const result = await exportAfterChoicesOn(
      page,
      [
        { select: '#ElectionId', value: '344' },
        { select: '#scope', value: 'S' },
      ],
      'Export to CSV',
    );
    expect(result).toBe(download);
    expect(calls).toEqual(['select #ElectionId=344', 'select #scope=S', 'download Export to CSV']);
  });

  it('a value the select does not offer is never typed in, and nothing is pressed', async () => {
    const { page, calls } = fakePage({ views: { form: FORM }, start: 'form', download });
    expect(
      await thrown(() =>
        exportAfterChoicesOn(page, [{ select: '#ElectionId', value: '999' }], 'Export to CSV'),
      ),
    ).toMatchObject({ result: 'error', reason: 'select_option' });
    expect(calls).toEqual([]);
  });

  it('presses the given controls in order, each once it is on the page, before the export control', async () => {
    const { page, calls } = fakePage({ views: { form: FORM }, start: 'form', download });
    const result = await exportAfterChoicesOn(
      page,
      [{ select: '#ElectionId', value: '345' }],
      'Export to CSV',
      ['Select All', 'View Candidates for Selected Race(s)'],
    );
    expect(result).toBe(download);
    expect(calls).toEqual([
      'select #ElectionId=345',
      'wait for Select All',
      'press Select All',
      'wait for View Candidates for Selected Race(s)',
      'press View Candidates for Selected Race(s)',
      'download Export to CSV',
    ]);
  });

  it('takes the download from the page or from a pop-up the press opens', async () => {
    const never = new Promise<never>(() => undefined);
    const fromPopup = await downloadOnPageOrPopup(
      Promise.reject(new Error('no download on the page')),
      Promise.resolve({ download: () => Promise.resolve('popup file') }),
    );
    expect(fromPopup).toBe('popup file');
    const fromPage = await downloadOnPageOrPopup(Promise.resolve('page file'), never);
    expect(fromPage).toBe('page file');
    await expect(
      downloadOnPageOrPopup(
        Promise.reject(new Error('no download')),
        Promise.reject(new Error('no pop-up')),
      ),
    ).rejects.toBeInstanceOf(AggregateError);
  });
});

describe('readTablePages', () => {
  const table = (rows: string): string =>
    `${FORM}<table id="results"><tr><th>Name</th></tr>${rows}</table>`;
  const views = {
    form: FORM,
    p1: table('<tr><td>Fixture One</td></tr>'),
    p2: table('<tr><td>Fixture Two</td></tr>'),
    p3: table('<tr><td>Fixture Three</td></tr>'),
  };
  const move = (view: string, step: string): string => {
    if (step === '#pageSize=100') return 'p1';
    if (step === 'press Next') return view === 'p1' ? 'p2' : view === 'p2' ? 'p3' : view;
    return view;
  };
  const withPageSize = `${FORM}<select id="pageSize"><option value="10">10</option><option value="100">100</option></select>`;

  it('chooses the options and the page size, then keeps each page of the table until no next control', async () => {
    const { page, calls } = fakePage({
      views: { ...views, form: withPageSize },
      start: 'form',
      move,
      controls: (view) => (view === 'p3' ? [] : ['Next']),
    });
    const pages = await readTablePagesOn(page, {
      choices: [{ select: '#ElectionId', value: '345' }],
      table: '#results',
      pageSize: { select: '#pageSize', value: '100' },
      nextText: 'Next',
      maxPages: 10,
    });
    expect(calls).toEqual([
      'select #ElectionId=345',
      'select #pageSize=100',
      'press Next',
      'press Next',
    ]);
    expect(pages.map((p) => p.url)).toEqual([
      'https://portal.example.test/list?view=p1',
      'https://portal.example.test/list?view=p2',
      'https://portal.example.test/list?view=p3',
    ]);
    expect(pages[0]?.html).toMatch(/^<table id="results">.*Fixture One.*<\/table>$/s);
    expect(pages[2]?.html).toContain('Fixture Three');
  });

  it('presses the given controls in order after the choices and before the first table read', async () => {
    const chooser = `${FORM}<a>Select All</a><button>View Candidates for Selected Race(s)</button>`;
    const pressMove = (view: string, step: string): string => {
      if (view === 'form' && step === '#ElectionId=344') return 'loading';
      // The office list arrives while the page waits for its first control.
      if (view === 'loading' && step === 'wait for Select All') return 'chooser';
      if (view === 'chooser' && step === 'press Select All') return 'checked';
      if (view === 'checked' && step === 'press View Candidates for Selected Race(s)')
        return 'pending';
      // The table arrives only after the press has settled, while the read waits for it.
      if (view === 'pending' && step === 'wait #results') return 'p1';
      return move(view, step);
    };
    const { page, calls } = fakePage({
      views: { ...views, loading: FORM, chooser, checked: chooser, pending: chooser },
      start: 'form',
      move: pressMove,
      controls: (view) => (view === 'p1' || view === 'p2' ? ['Next'] : []),
    });
    const pages = await readTablePagesOn(page, {
      choices: [{ select: '#ElectionId', value: '344' }],
      presses: ['Select All', 'View Candidates for Selected Race(s)'],
      table: '#results',
      pageSize: null,
      nextText: 'Next',
      maxPages: 10,
    });
    expect(calls).toEqual([
      'select #ElectionId=344',
      'wait for Select All',
      'press Select All',
      'wait for View Candidates for Selected Race(s)',
      'press View Candidates for Selected Race(s)',
      'wait #results',
      'press Next',
      'press Next',
    ]);
    expect(pages.map((p) => p.html.includes('Fixture One'))).toEqual([true, false, false]);
    expect(pages).toHaveLength(3);

    // With no presses given, nothing is pressed or waited for before the first read.
    const plain = fakePage({ views, start: 'p3', move, controls: () => [] });
    await readTablePagesOn(plain.page, {
      choices: [],
      presses: [],
      table: '#results',
      pageSize: null,
      nextText: 'Next',
      maxPages: 1,
    });
    expect(plain.calls).toEqual([]);
  });

  it('a table that loads after its press is read once it appears, not before', async () => {
    // Regression: the read used to take the page as the press left it, before the list arrived.
    const pending = `${FORM}<button>View</button><div id="content"></div>`;
    const { page } = fakePage({
      views: { pending, p1: views.p1 },
      start: 'pending',
      move: (view, step) => (view === 'pending' && step === 'wait #results' ? 'p1' : view),
    });
    const pages = await readTablePagesOn(page, {
      choices: [],
      presses: ['View'],
      table: '#results',
      pageSize: null,
      nextText: null,
      maxPages: 1,
    });
    expect(pages[0]?.html).toContain('Fixture One');
  });

  it('stops when a press leaves the table as it was, and refuses to cut a longer table short', async () => {
    const stuck = fakePage({ views, start: 'p3', move, controls: () => ['Next'] });
    const pages = await readTablePagesOn(stuck.page, {
      choices: [],
      table: '#results',
      pageSize: null,
      nextText: 'Next',
      maxPages: 5,
    });
    expect(pages).toHaveLength(1);
    expect(stuck.calls).toEqual(['press Next']);

    const long = fakePage({ views, start: 'p1', move, controls: () => ['Next'] });
    expect(
      await thrown(() =>
        readTablePagesOn(long.page, {
          choices: [],
          table: '#results',
          pageSize: null,
          nextText: 'Next',
          maxPages: 2,
        }),
      ),
    ).toMatchObject({ result: 'error', reason: 'max_pages' });

    const none = fakePage({ views, start: 'form' });
    expect(
      await thrown(() =>
        readTablePagesOn(none.page, {
          choices: [],
          table: '#results',
          pageSize: null,
          nextText: null,
          maxPages: 1,
        }),
      ),
    ).toMatchObject({ result: 'error', reason: 'table' });
  });
});
