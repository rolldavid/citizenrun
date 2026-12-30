import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import type { Answer } from '../__fixtures__/s09/zz-s09.ts';
import type { FetchRequest } from '../lib/fetch/types.ts';
import { loadSources } from '../lib/data-files.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  AGREED_TEXT,
  DOCUMENT_URL,
  INDEX_URL,
  SITE,
  documentHtml,
  homeHtml,
  indexHtml,
} from './__fixtures__/minutes/zz-minutes.ts';
import { checkMinutesBody } from './minutes.ts';
import {
  buildJanuaryOrgProbeUrls,
  classifyIndexLinks,
  classifyJanuaryOrgLinks,
  crawlUnit,
  discoverMinutesBodies,
  extractStrictJanuaryDate,
  isEligibleForJanuaryOrgRound,
  isJanuaryOrgRoundDate,
  januaryOrgRoundWindow,
  logJanuaryOrgDiscovery,
  minutesBodyIdentity,
  MinutesBodySchema,
  newIndexRow,
  pageLinks,
  publicationLagDays,
  readMinutesBodies,
} from './minutes-index.ts';
import type { MinutesBody, MinutesUnit } from './minutes-index.ts';
import {
  MINUTES_DENY_HOSTS,
  MINUTES_DENY_SOURCE_IDS,
  isMinutesDeniedHost,
} from './minutes-policy.ts';

const HTML = 'text/html; charset=utf-8';
const NOW = '2026-03-01T15:00:00.000Z';

function harness(script: (url: URL, req: FetchRequest) => Answer | undefined) {
  const bucket = createMemoryBucket();
  const fetcher = scriptFetcher(bucket, (req) => script(new URL(req.url), req));
  return { bucket, fetcher, ctx: s09Context(bucket, fetcher, { now: NOW }) };
}

const UNIT: MinutesUnit = {
  key: 'census:999004',
  name: 'Fixture City',
  population: 12000,
  website: `${SITE}/`,
  officeTypeIds: ['city-council'],
};

const BODY: MinutesBody = {
  key: 'legistar:minutes-fixture-city-zz-city-council',
  jurisdiction_key: 'census:999004',
  name: 'Fixture City City Council',
  office_type_ids: ['city-council'],
  minutes_url: INDEX_URL,
  official_hosts: ['www.fixture-city.example'],
  discovered_on: '2026-02-01',
};

describe('minutes discovery', () => {
  it('keeps a refusal local and does not swallow unexpected failures', async () => {
    const denied = harness(() => {
      throw new ForbiddenHostError('refused.example.test');
    });
    expect(await crawlUnit(denied.ctx, UNIT, 'ZZ')).toEqual({
      index: null,
      pages: 1,
      forbiddenPlatform: 1,
      refused: true,
    });
    const broken = harness(() => {
      throw new Error('unexpected fixture failure');
    });
    await expect(crawlUnit(broken.ctx, UNIT, 'ZZ')).rejects.toThrow('unexpected fixture failure');
  });
  it('a deny host is never fetched', async () => {
    const h = harness((url) => {
      if (url.pathname === '/') return { body: homeHtml(), contentType: HTML };
      if (url.pathname === '/government/council-minutes') {
        return { body: indexHtml(), contentType: HTML };
      }
      return undefined;
    });
    const crawl = await crawlUnit(h.ctx, UNIT, 'ZZ');
    expect(crawl.index?.url).toBe(INDEX_URL);
    expect(crawl.forbiddenPlatform).toBeGreaterThan(0);
    const hosts = h.fetcher.requests.map((r) => new URL(r.req.url).hostname);
    expect(hosts.every((host) => !isMinutesDeniedHost(host))).toBe(true);
    // A unit whose own site is on a denied platform makes no request at all.
    const denied = harness(() => ({ body: homeHtml(), contentType: HTML }));
    const none = await crawlUnit(
      denied.ctx,
      { ...UNIT, website: 'https://go.boarddocs.com/zz/fixture/Board.nsf/Public' },
      'ZZ',
    );
    expect(none).toEqual({ index: null, pages: 0, forbiddenPlatform: 1, refused: false });
    expect(denied.fetcher.requests).toEqual([]);
  });

  it('an index needs two dated document links', async () => {
    const oneDated = `<html><head><title>Meeting Minutes</title></head><body>
<a href="/minutes/2026-01-13.pdf">Minutes January 13, 2026</a><a href="/minutes/all">All minutes</a></body></html>`;
    const one = harness((url) => {
      if (url.pathname === '/') return { body: homeHtml(), contentType: HTML };
      if (url.pathname === '/government/council-minutes')
        return { body: oneDated, contentType: HTML };
      return undefined;
    });
    expect((await crawlUnit(one.ctx, UNIT, 'ZZ')).index).toBeNull();
    const two = harness((url) => {
      if (url.pathname === '/') return { body: homeHtml(), contentType: HTML };
      if (url.pathname === '/government/council-minutes') {
        return {
          body: oneDated.replace(
            '</body>',
            '<a href="/minutes/2025-12-09.pdf">December 9, 2025</a></body>',
          ),
          contentType: HTML,
        };
      }
      return undefined;
    });
    expect((await crawlUnit(two.ctx, UNIT, 'ZZ')).index?.url).toBe(INDEX_URL);
  });

  it('a pass writes the bodies found, keeps a known unit key, and completes', async () => {
    const h = harness((url) => {
      if (url.pathname === '/') return { body: homeHtml(), contentType: HTML };
      if (url.pathname === '/government/council-minutes')
        return { body: indexHtml(), contentType: HTML };
      return undefined;
    });
    const first = await discoverMinutesBodies(h.ctx, 'ZZ', 1, [
      UNIT,
      { ...UNIT, key: 'census:999005' },
    ]);
    expect(first.completed).toBe(false);
    expect(first.file.bodies.map((body) => body.key)).toEqual([BODY.key]);
    const second = await discoverMinutesBodies(h.ctx, 'ZZ', 5, [
      UNIT,
      { ...UNIT, key: 'census:999005' },
    ]);
    expect(second.completed).toBe(true);
    const file = await readMinutesBodies(h.bucket, 'ZZ');
    expect(file?.completed_on).toBe('2026-03-01');
    expect(file?.pass).toBeNull();
    // The second unit of the same name takes its key's digits; the first keeps its key.
    expect(file?.bodies.map((body) => body.key)).toEqual([
      'legistar:minutes-fixture-city-zz-999005-city-council',
      BODY.key,
    ]);
    expect(file?.bodies.find((body) => body.key === BODY.key)?.official_hosts).toEqual([
      'www.fixture-city.example',
    ]);
  });

  it('keeps long, similarly named jurisdictions distinct through discovery and a second pass', async () => {
    const h = harness((url) => {
      if (url.pathname === '/') return { body: homeHtml(), contentType: HTML };
      if (url.pathname === '/government/council-minutes') {
        return { body: indexHtml(), contentType: HTML };
      }
      return undefined;
    });
    const units = ['North', 'South'].map((direction) => ({
      ...UNIT,
      key: `census:${direction}-1234567890`,
      name: `Regional River Valley Fire Protection and Emergency Services ${direction}`,
      officeTypeIds: ['fire-district-board'],
    }));
    const first = await discoverMinutesBodies(h.ctx, 'ZZ', 2, units);
    expect(first.completed).toBe(true);
    expect(first.file.bodies).toHaveLength(2);
    const keys = new Set(first.file.bodies.map((body) => body.key));
    expect(keys.size).toBe(2);
    for (const unit of units) {
      const body = first.file.bodies.find((item) => item.jurisdiction_key === unit.key);
      expect(body?.key).toBe(minutesBodyIdentity(unit, 'ZZ', new Set()).key);
      expect(body?.key).toMatch(/^legistar:minutes-.+-zz-[a-f0-9]{12}-board-of-directors$/);
      expect(body?.key.length).toBeLessThanOrEqual(80);
      expect(body?.name).toBe(`${unit.name} Board of Directors`);
    }
    const next = await discoverMinutesBodies(h.ctx, 'ZZ', 2, units.reverse());
    expect(next.file.bodies).toEqual(first.file.bodies);
  });

  it('accepts an exact-fit key and handles collisions without overstepping the schema', () => {
    const unit = { ...UNIT, name: 'a'.repeat(80 - 'legistar:minutes--zz-city-council'.length) };
    const taken = new Set<string>();
    const plain = minutesBodyIdentity(unit, 'ZZ', taken);
    expect(plain.key).toBe(`legistar:minutes-${unit.name}-zz-city-council`);
    expect(plain.key.length).toBe(80);
    taken.add(plain.key);
    for (let i = 0; i < 2; i += 1) {
      const identity = minutesBodyIdentity(unit, 'ZZ', taken);
      expect(MinutesBodySchema.parse({ ...BODY, ...identity }).key).toBe(identity.key);
      expect(taken.has(identity.key)).toBe(false);
      taken.add(identity.key);
    }
  });

  it('the deny list holds the hosts of the forbidden platform rows', async () => {
    const sources = await loadSources();
    for (const id of MINUTES_DENY_SOURCE_IDS) {
      const entry = sources.find((row) => row.id === id);
      expect(entry?.forbidden, id).toBe(true);
      for (const host of entry?.hosts ?? []) {
        expect(isMinutesDeniedHost(host), host).toBe(true);
      }
    }
    expect(MINUTES_DENY_HOSTS).toEqual(['boarddocs.com', 'civicclerk.com']);
    expect(isMinutesDeniedHost('go.boarddocs.com')).toBe(true);
    expect(isMinutesDeniedHost('fixture.portal.civicclerk.com')).toBe(true);
    expect(isMinutesDeniedHost('fixture.civicweb.net')).toBe(false);
    expect(isMinutesDeniedHost('fixture.municodemeetings.com')).toBe(false);
    expect(isMinutesDeniedHost('fixture.MEETINGS.municode.com.')).toBe(false);
    expect(isMinutesDeniedHost('library.municode.com')).toBe(false);
    expect(isMinutesDeniedHost('mccmeetingspublic.blob.core.usgovcloudapi.net')).toBe(false);
    expect(isMinutesDeniedHost('stjoseph.api.civicclerk.com')).toBe(false);
  });
});

describe('the daily check', () => {
  it('a 304 index fetches nothing more', async () => {
    const h = harness(() => ({ kind: 'not_modified', finalUrl: INDEX_URL }));
    const previous = { ...newIndexRow(BODY), etag: '"fixture-etag"', text_sha256: 'a'.repeat(64) };
    const check = await checkMinutesBody(h.ctx, 'ZZ', BODY, previous);
    expect(check.checked).toBe('unchanged');
    expect(check.units).toEqual([]);
    expect(h.fetcher.requests).toHaveLength(1);
    expect(h.fetcher.requests[0]?.req.conditional).toEqual({
      etag: '"fixture-etag"',
      lastModified: null,
    });
    expect(check.row.last_ok_on).toBe('2026-03-01');
  });

  it('an agenda link only refreshes last_agenda_on', async () => {
    const agendaOnly = `<html><body><main><a href="/agendas/2026-02-10-agenda.pdf">Agenda February 10, 2026</a></main></body></html>`;
    const h = harness(() => ({ body: agendaOnly, contentType: HTML }));
    const check = await checkMinutesBody(h.ctx, 'ZZ', BODY, undefined);
    expect(check.checked).toBe('changed');
    expect(check.row.last_agenda_on).toBe('2026-02-10');
    expect(check.row.documents).toEqual([]);
    expect(h.fetcher.requests).toHaveLength(1);
  });

  it('a changed index fetches each new minutes document once, never a denied host', async () => {
    const h = harness((url) => {
      if (url.href === INDEX_URL) return { body: indexHtml(), contentType: HTML };
      if (url.href === DOCUMENT_URL) return { body: documentHtml(AGREED_TEXT), contentType: HTML };
      return undefined;
    });
    const check = await checkMinutesBody(h.ctx, 'ZZ', BODY, undefined);
    expect(check.units).toHaveLength(1);
    expect(check.row.documents.map((d) => [d.url, d.date, d.status])).toEqual([
      [DOCUMENT_URL, '2026-01-13', 'text'],
    ]);
    expect(check.counts['forbidden_platform']).toBe(1);
    expect(h.fetcher.requests.map((r) => r.req.url)).toEqual([INDEX_URL, DOCUMENT_URL]);
    // The index page changed again but links the same document: it is not fetched twice.
    const again = harness((url) =>
      url.href === INDEX_URL
        ? { body: indexHtml('<li>New text</li>'), contentType: HTML }
        : undefined,
    );
    const second = await checkMinutesBody(again.ctx, 'ZZ', BODY, check.row);
    expect(second.units).toEqual([]);
    expect(again.fetcher.requests).toHaveLength(1);
  });

  it('links outside the window or the site are not documents', () => {
    const links = pageLinks(
      `<a href="/minutes/2023-01-10.pdf">Minutes January 10, 2023</a>
       <a href="https://docs.other-host.example/minutes/2026-01-13.pdf">Minutes January 13, 2026</a>
       <a href="/minutes/2026-01-13.pdf">Minutes January 13, 2026</a>`,
      INDEX_URL,
    );
    const out = classifyIndexLinks(links, INDEX_URL, { from: '2024-03-01', today: '2026-03-01' });
    expect(out.documents).toEqual([{ url: `${SITE}/minutes/2026-01-13.pdf`, date: '2026-01-13' }]);
    expect(out.offSite).toBe(1);
  });
});

describe('January organization-meeting discovery round', () => {
  it('enforces the Jan 18 to Mar 31 look window and excludes PA boroughs/cities in odd years', () => {
    expect(januaryOrgRoundWindow(2027)).toEqual({
      year: 2027,
      firstLookOn: '2027-01-18',
      lastLookOn: '2027-03-31',
      meetingFrom: '2027-01-01',
      meetingTo: '2027-01-31',
    });
    expect(isJanuaryOrgRoundDate('2027-01-17')).toBe(false);
    expect(isJanuaryOrgRoundDate('2027-01-18')).toBe(true);
    expect(isJanuaryOrgRoundDate('2027-03-31')).toBe(true);
    expect(isJanuaryOrgRoundDate('2027-04-01')).toBe(false);

    // PA townships organize every year; PA boroughs/cities only in even years (8 Pa.C.S. 1001).
    const paTwp = {
      state: 'PA',
      name: 'Perry township',
      kind: 'township',
      website: 'https://perrytwp.example.gov/',
    };
    const paBoro = {
      state: 'PA',
      name: 'Sample borough',
      kind: 'borough',
      website: 'https://sampleboro.example.gov/',
    };
    const paCity = {
      state: 'PA',
      name: 'Sample city',
      kind: 'city',
      website: 'https://samplecity.example.gov/',
    };
    expect(isEligibleForJanuaryOrgRound(paTwp, 2027)).toBe(true);
    expect(isEligibleForJanuaryOrgRound(paBoro, 2027)).toBe(false);
    expect(isEligibleForJanuaryOrgRound(paCity, 2027)).toBe(false);
    expect(isEligibleForJanuaryOrgRound(paBoro, 2028)).toBe(true);
    expect(isEligibleForJanuaryOrgRound(paCity, 2028)).toBe(true);

    // NY targets towns only (not villages or cities); NJ and OH include municipalities & townships.
    expect(
      isEligibleForJanuaryOrgRound(
        {
          state: 'NY',
          name: 'Oakfield town',
          kind: 'township',
          website: 'https://oakfield.example.gov/',
        },
        2027,
      ),
    ).toBe(true);
    expect(
      isEligibleForJanuaryOrgRound(
        {
          state: 'NY',
          name: 'Oakfield village',
          kind: 'village',
          website: 'https://oakfieldv.example.gov/',
        },
        2027,
      ),
    ).toBe(false);
    expect(
      isEligibleForJanuaryOrgRound(
        {
          state: 'NJ',
          name: 'Cedar township',
          kind: 'township',
          website: 'https://cedar.example.gov/',
        },
        2027,
      ),
    ).toBe(true);
    expect(
      isEligibleForJanuaryOrgRound(
        {
          state: 'OH',
          name: 'Maple township',
          kind: 'township',
          website: 'https://maple.example.gov/',
        },
        2027,
      ),
    ).toBe(true);
  });

  it('builds CivicPlus AgendaCenter and WordPress Jan-Mar upload probe URLs and enforces strict January dates', () => {
    const probes = buildJanuaryOrgProbeUrls('https://www.perrytwp.example.gov/', 2027);
    expect(probes).toEqual({
      civicPlusSearchUrl:
        'https://www.perrytwp.example.gov/AgendaCenter/Search/?term=&CIDs=all,&startDate=01/01/2027&endDate=01/31/2027&dateRange=&dateSelector=',
      wordPressUploadUrls: [
        'https://www.perrytwp.example.gov/wp-content/uploads/2027/01/',
        'https://www.perrytwp.example.gov/wp-content/uploads/2027/02/',
        'https://www.perrytwp.example.gov/wp-content/uploads/2027/03/',
      ],
    });

    // Strict January date parsing: 11-19-2026 MUST NEVER match January!
    expect(extractStrictJanuaryDate('11-19-2026 Board Minutes', 2026)).toBeNull();
    expect(
      extractStrictJanuaryDate('/wp-content/uploads/2026/01/minutes-11-19-2026.pdf', 2026),
    ).toBeNull();
    expect(
      extractStrictJanuaryDate('/AgendaCenter/ViewFile/Minutes/_11192026-412', 2026),
    ).toBeNull();
    expect(extractStrictJanuaryDate('/AgendaCenter/ViewFile/Minutes/_01052026-409', 2026)).toBe(
      '2026-01-05',
    );
    expect(extractStrictJanuaryDate('Organizational Meeting Minutes January 6, 2026', 2026)).toBe(
      '2026-01-06',
    );
    expect(publicationLagDays('2026-01-05', '2026-01-19')).toBe(14);
  });

  it('classifies January organizational minutes vs agenda signals and logs publication lag days', () => {
    const indexUrl = 'https://www.perrytwp.example.gov/AgendaCenter';
    const links = pageLinks(
      `<a href="/AgendaCenter/ViewFile/Minutes/_01052026-409">Reorganization Meeting Minutes</a>
       <a href="/AgendaCenter/ViewFile/Agenda/_01052026-409">Reorganization Meeting Agenda</a>
       <a href="/wp-content/uploads/2026/02/2026-01-06-organizational-minutes.pdf">Organizational Minutes Jan 6, 2026</a>
       <a href="/wp-content/uploads/2026/01/minutes-11-19-2026.pdf">Minutes 11-19-2026</a>`,
      indexUrl,
    );
    const classified = classifyJanuaryOrgLinks(links, indexUrl, 2026, '2026-01-20');
    expect(classified.minutesDocuments).toHaveLength(2);
    expect(
      classified.minutesDocuments.every((d) => d.kind === 'minutes' && d.isOrganizational),
    ).toBe(true);
    expect(
      classified.minutesDocuments.map((d) => [d.meetingDate, d.addressRule, d.publicationLagDays]),
    ).toEqual([
      ['2026-01-06', 'wordpress', 14],
      ['2026-01-05', 'civicplus', 15],
    ]);
    expect(classified.agendaSignals).toHaveLength(1);
    expect(classified.agendaSignals[0]?.kind).toBe('agenda');
    expect(classified.skippedNonJanuary).toBe(1);

    const logged: Record<string, unknown>[] = [];
    logJanuaryOrgDiscovery(
      {
        today: '2026-01-20',
        log: {
          info: (_event: string, data?: Record<string, unknown>) => {
            if (data) logged.push(data);
          },
        } as unknown as Parameters<typeof logJanuaryOrgDiscovery>[0]['log'],
      },
      {
        state: 'PA',
        jurisdictionKey: 'census:999001',
        year: 2026,
        classification: classified,
      },
    );
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      state: 'PA',
      minutesCount: 2,
      organizationalMinutesCount: 2,
      agendaSignalCount: 1,
      publicationLagDays: [14, 15],
      minPublicationLagDays: 14,
      maxPublicationLagDays: 15,
    });
  });

  it('probes January 2027 organizational meetings from checkMinutesBody for eligible units and skips odd-year PA boroughs', async () => {
    const janDocUrl = `${SITE}/AgendaCenter/ViewFile/Minutes/_01052027-409`;
    const civicPlusProbe = `${SITE}/AgendaCenter/Search/?term=&CIDs=all,&startDate=01/01/2027&endDate=01/31/2027&dateRange=&dateSelector=`;
    const probedUrls: string[] = [];

    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, (req) => {
      probedUrls.push(req.url);
      if (req.url === INDEX_URL) {
        return {
          body: '<html><body><h1>Minutes</h1><p>No January link yet</p></body></html>',
          contentType: HTML,
        };
      }
      if (req.url === civicPlusProbe) {
        return {
          body: `<html><body><a href="${janDocUrl}">Organizational Meeting Minutes</a></body></html>`,
          contentType: HTML,
        };
      }
      if (req.url === janDocUrl) {
        return {
          body: documentHtml(AGREED_TEXT),
          contentType: HTML,
        };
      }
      return undefined;
    });

    const ctx = s09Context(bucket, fetcher, { now: '2027-01-20T15:00:00.000Z' });
    const nyCheck = await checkMinutesBody(ctx, 'NY', BODY, undefined, {
      source_key: BODY.jurisdiction_key,
      kind: 'township',
      name: 'Fixture town',
      website: `${SITE}/`,
    });
    expect(probedUrls).toContain(civicPlusProbe);
    expect(nyCheck.counts['january_org_minutes']).toBe(1);
    expect(nyCheck.row.documents.some((d) => d.url === janDocUrl && d.date === '2027-01-05')).toBe(
      true,
    );
    expect(nyCheck.units.some((u) => u.date === '2027-01-05')).toBe(true);

    // Pennsylvania boroughs organize only in even years, so 2027 must skip the January probe.
    probedUrls.length = 0;
    const paCheck = await checkMinutesBody(ctx, 'PA', BODY, undefined, {
      source_key: BODY.jurisdiction_key,
      kind: 'borough',
      name: 'Fixture Borough',
      website: `${SITE}/`,
    });
    expect(probedUrls).not.toContain(civicPlusProbe);
    expect(paCheck.counts['january_org_minutes']).toBeUndefined();
  });
});
