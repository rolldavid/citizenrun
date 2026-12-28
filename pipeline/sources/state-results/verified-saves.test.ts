import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { laResultsParseContext } from '../../__fixtures__/state-results/la/zz-parse-context.fixtures.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { loadOwnerSaves } from '../../lib/data-files-owner-saves.ts';
import { fixtureContext } from '../../owner-saves/__fixtures__/zz-fixtures.ts';
import { buildOwnerSavesIndex, writeOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { contentTypeOf, extOf, matchSave } from '../../owner-saves/match.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { SOURCE as akSource } from './ak.ts';
import { SOURCE as flSource } from './fl.ts';
import { SOURCE as okSource } from './ok.ts';
import { SOURCE as miSource } from './mi.ts';
import { SOURCE as mnSource } from './mn.ts';
import { SOURCE as neSource } from './ne.ts';
import { SOURCE as nySource } from './ny.ts';
import { SOURCE as ohSource } from './oh.ts';
import { hiElectionOf, hiMediaUrls, hiResults } from './hi.ts';
import { runHistory } from './history.ts';
import { certifiedOf, runStateResults } from './index.ts';
import { laResults, laWorkbookUrl } from './la.ts';
import { MD_SOURCES, mdDataPageUrls, mdPartDate, mdPartLink } from './md.ts';
import { ExportSidecarSchema, exportKey, listReadableExports, readDateTallies } from './store.ts';
import {
  REVIEWED_EXPORTS,
  SAMPLED_EXPORTS,
  canReadStored,
  reviewedFor,
  withVerifiedSaves,
} from './verified-saves.ts';

const LA = join(
  import.meta.dirname,
  '../../__fixtures__/state-results/la/election-results-2026-06-27.xlsx',
);
const SAMPLES = join(import.meta.dirname, '../__fixtures__/state-results-2');
const DATE = '2026-06-27';
const NAME = 'Election Results (06-27-2026).xlsx';
const items = loadOwnerSaves();

async function stage(folder: string, name: string, bytes: Uint8Array, claimedHash?: string) {
  const bucket = createMemoryBucket();
  const { log, lines } = captureLogger();
  const ctx = fixtureContext(bucket, { now: new Date('2026-12-16T12:00:00Z'), log });
  const item = matchSave(folder, name, await items);
  if (!item) throw new Error('not recognized by the intake manifest');
  const saveId = 'u-00000000-0000-4000-8000-000000000000';
  const objectKey = bucketKeys.ownerSave(folder, saveId, extOf(name));
  const written = await bucket.putBytes(objectKey, bytes, contentTypeOf(name));
  const save = {
    version: 1,
    save_id: saveId,
    name,
    folder,
    item_id: item.id,
    sha256: claimedHash ?? written.sha256,
    bytes: written.bytes,
    saved_at: ctx.now.toISOString(),
    content_type: contentTypeOf(name),
    via: 'upload',
    seeded: null,
    seed_error: null,
  } as const;
  await writeOwnerSavesIndex(
    ctx,
    buildOwnerSavesIndex({ now: ctx.now, previous: null, saves: [save], unmatched: [] }),
  );
  return { bucket, ctx, objectKey, lines };
}

describe('reviewed hand saves in the results store', () => {
  it('binds every approved digest to its original source, full election date and ballot', async () => {
    const dates = new Set<string>();
    for (const entry of REVIEWED_EXPORTS) {
      expect(entry.sha256).toMatch(/^[a-f0-9]{64}$/u);
      expect(matchSave(entry.state.toLowerCase(), entry.name, await items)).not.toBeNull();
      expect(entry.date < entry.fetchedAt.slice(0, 10)).toBe(true);
      const slot =
        entry.source === mnSource.id
          ? `${entry.source}:${entry.date}:${entry.url}`
          : `${entry.source}:${entry.date}`;
      dates.add(slot);
      if (!SAMPLED_EXPORTS.includes(entry)) {
        const url = new URL(entry.url);
        expect(url.protocol).toBe('https:');
        if (entry.state === 'LA') {
          expect(entry.source).toBe(laResults.id);
          expect(entry.url).toBe(laWorkbookUrl(entry.date));
          expect(entry.name).toBe(
            decodeURIComponent(url.pathname.split('/').pop() ?? '').replaceAll('+', ' '),
          );
        } else if (entry.state === 'MD') {
          const part = (['general', 'democratic', 'republican', 'nonpartisan'] as const).find(
            (_, i) => MD_SOURCES[i]?.id === entry.source,
          );
          if (!part) throw new Error('unrecognized Maryland ballot');
          const year = Number(entry.date.slice(0, 4));
          expect(mdPartDate(part, year)).toBe(entry.date);
          expect(
            mdDataPageUrls(year).map((page) =>
              mdPartLink('<a href="' + entry.name + '"></a>', page, part),
            ),
          ).toContain(entry.url);
        } else if (entry.state === 'AK') {
          expect(entry.source).toBe('ak-doe-results');
          expect(url.host).toBe('www.elections.alaska.gov');
          expect(url.pathname).toContain('/' + entry.date.slice(2, 4) + 'GENR/');
          expect(url.pathname.endsWith('/' + entry.name)).toBe(true);
        } else if (entry.state === 'HI') {
          expect(entry.source).toBe(hiResults.id);
          expect(hiElectionOf(entry.date)).toBe('general');
          expect(hiMediaUrls(entry.date, 'general')).toContain(entry.url);
        } else if (entry.state === 'FL') {
          expect(entry.source).toBe(flSource.id);
          expect(url.host).toBe('results.elections.myflorida.com');
          expect(entry.name).toContain(entry.date.replaceAll('-', ''));
        } else if (entry.state === 'MN') {
          expect(entry.source).toBe(mnSource.id);
          expect(url.host).toBe('electionresultsfiles.sos.mn.gov');
          expect(url.pathname).toContain('/' + entry.date.replaceAll('-', '') + '/');
        } else if (entry.state === 'NE') {
          expect(entry.source).toBe(neSource.id);
          expect(url.host).toBe('electionresults.nebraska.gov');
          expect(entry.name).toContain(entry.date.slice(0, 4));
        } else if (entry.state === 'NY') {
          expect(entry.source).toBe(nySource.id);
          expect(url.host).toBe('elections.ny.gov');
          expect(entry.name).toContain(entry.date.slice(0, 4));
        } else if (entry.state === 'OH') {
          expect(entry.source).toBe(ohSource.id);
          expect(url.host).toBe('publicfiles.ohiosos.gov');
          expect(url.pathname).toContain('/' + entry.date.slice(0, 4) + '/');
          expect(url.pathname.endsWith('/' + entry.name)).toBe(true);
        } else {
          expect(['MI', 'OK']).toContain(entry.state);
          expect(entry.source).toBe(entry.state === 'MI' ? miSource.id : okSource.id);
          expect(url.host).toBe(
            entry.state === 'MI' ? 'mvic.sos.state.mi.us' : 'results.okelections.gov',
          );
          expect(entry.name).toContain(entry.date.replaceAll('-', ''));
        }
        continue;
      }
      let path: string;
      if (entry.state === 'LA') {
        path = LA;
        expect(entry.source).toBe(laResults.id);
        expect(entry.url).toBe(laWorkbookUrl(entry.date));
        expect(entry.name).toBe(NAME);
      } else if (entry.state === 'HI') {
        path = join(SAMPLES, 'hi', entry.name.slice(3));
        expect(entry.source).toBe(hiResults.id);
        expect(hiElectionOf(entry.date)).toBe('general');
        expect(entry.url).toBe(hiMediaUrls(entry.date, 'general')[0]);
      } else {
        path = join(SAMPLES, 'md', entry.name);
        const part = (['general', 'democratic', 'republican', 'nonpartisan'] as const).find(
          (_, i) => MD_SOURCES[i]?.id === entry.source,
        );
        if (!part) throw new Error('unrecognized ballot');
        const year = Number(entry.date.slice(0, 4));
        expect(mdPartDate(part, year)).toBe(entry.date);
        const page = mdDataPageUrls(year)[0] ?? '';
        expect(mdPartLink('<a href="' + entry.name + '"></a>', page, part)).toBe(entry.url);
      }
      const { meta } = await readSavedSample(path);
      expect(entry.url).toBe(meta.url);
      expect(entry.fetchedAt).toBe(meta.fetchedAt);
      expect(entry.sha256).toBe(meta.originalSha256 ?? meta.sha256);
      expect(matchSave(entry.state.toLowerCase(), entry.name, await items)).not.toBeNull();
      expect(entry.date < entry.fetchedAt.slice(0, 10)).toBe(true);
      const sampledSlot =
        entry.source === mnSource.id
          ? `${entry.source}:${entry.date}:${entry.url}`
          : `${entry.source}:${entry.date}`;
      dates.add(sampledSlot);
    }
    expect(dates.size).toBe(REVIEWED_EXPORTS.length);
  });

  it('registers both MN 2026 county and local precinct files on the same election date without collision', () => {
    const mn2026 = REVIEWED_EXPORTS.filter(
      (entry) =>
        entry.state === 'MN' && entry.source === mnSource.id && entry.date === '2026-11-03',
    );
    expect(mn2026.map((entry) => entry.name).sort()).toEqual([
      'mn-sos-results-files-2026-allracesbycounty.txt',
      'mn-sos-results-files-2026-localprct.txt',
    ]);
    expect(new Set(mn2026.map((entry) => entry.url)).size).toBe(2);
    for (const entry of mn2026) {
      const stored = {
        date: entry.date,
        objectKey: bucketKeys.ownerSave(
          'mn',
          'u-00000000-0000-4000-8000-000000000000',
          extOf(entry.name),
        ),
        url: entry.url,
        sha256: entry.sha256,
        etag: null,
        lastModified: null,
        fetchedAt: entry.fetchedAt,
      };
      expect(reviewedFor(mnSource, entry.date, stored), entry.name).toBe(true);
    }
  });

  it('keeps closed hosts offline and excludes unrelated native objects', async () => {
    const { ctx } = await stage(
      'ok',
      'ok-sos-results-exports-20261103-race.csv',
      new TextEncoder().encode('untrusted'),
    );
    for (const source of [okSource, miSource, nySource, ohSource]) {
      expect(canReadStored(source)).toBe(true);
      expect(canReadStored({ ...source, state: 'LA' })).toBe(false);
      expect(
        await withVerifiedSaves(
          ctx,
          source,
          [
            {
              url: 'https://example.org/',
              objectKey: 'elsewhere',
              date: DATE,
              sha256: '0'.repeat(64),
              etag: null,
              lastModified: null,
              fetchedAt: '2026-07-01T00:00:00.000Z',
            },
          ],
          10000,
        ),
      ).toEqual([]);
    }
    for (const termsOnly of [flSource, neSource]) {
      expect(termsOnly.status).toBe('terms');
      expect(canReadStored(termsOnly)).toBe(true);
    }
    for (const unlocked of [mnSource, hiResults]) {
      expect(unlocked.status).toBe('export');
      expect(canReadStored(unlocked)).toBe(true);
    }
  });

  it('certifies reviewed hand saves for LA when fetched after certification day, and keeps saves on or before certification uncertified', async () => {
    const { bytes } = await readSavedSample(LA);
    const { ctx, bucket, objectKey } = await stage('la', NAME, bytes);
    const parseWith2026 = {
      ...laResultsParseContext,
      elections: [
        ...laResultsParseContext.elections,
        ...laResultsParseContext.offices.map((office) => ({
          key: `${office.slug}|${DATE}|primary|`,
          officeSlug: office.slug,
          date: DATE,
          kind: 'primary' as const,
          party: null,
        })),
        ...laResultsParseContext.offices.map((office) => ({
          key: `${office.slug}|${DATE}|general|`,
          officeSlug: office.slug,
          date: DATE,
          kind: 'general' as const,
          party: null,
        })),
      ],
    };
    // The reviewed LA 2026-06-27 save has fetchedAt 2026-12-04: after 2026-07-01 certification.
    const afterCertDates = new Map(parseWith2026.elections.map((e) => [e.key, '2026-07-01']));
    const first = await runHistory(ctx, laResults, DATE, parseWith2026, afterCertDates);
    const second = await runStateResults(ctx, 'LA', {
      parseContext: parseWith2026,
      certificationByElectionKey: afterCertDates,
      archivedCertification: () => '2026-07-01',
      history: { fromYear: 2018 },
      sources: [laResults],
    });
    for (const result of [first, second]) {
      expect(result.coverage).toMatchObject({ status: 'loaded', dates: 1, contests: 134 });
      expect(result.rows.length).toBeGreaterThan(0);
      expect(result.rows.every((row) => row.certified)).toBe(true);
      expect(result.datasets[laResults.id]?.source_url).toBe(laWorkbookUrl(DATE));
      expect(JSON.stringify(result)).not.toContain(objectKey);
    }
    expect(bucket.keys().filter((key) => key.startsWith(bucketKeys.datasetsRoot()))).toEqual([]);

    // When certification day is on or after the save's fetch date (2026-12-04), stay uncertified.
    for (const certDay of ['2026-12-04', '2026-12-05']) {
      const notAfter = new Map(parseWith2026.elections.map((e) => [e.key, certDay]));
      const hist = await runHistory(ctx, laResults, DATE, parseWith2026, notAfter);
      const stateRun = await runStateResults(ctx, 'LA', {
        parseContext: parseWith2026,
        certificationByElectionKey: notAfter,
        archivedCertification: () => certDay,
        history: { fromYear: 2018 },
        sources: [laResults],
      });
      expect(
        hist.rows.every((row) => !row.certified),
        certDay,
      ).toBe(true);
      expect(
        stateRun.rows.every((row) => !row.certified),
        certDay,
      ).toBe(true);
    }
  });

  it('certifies MD, MI, OK, AK, and LA reviewed 2026 saves dated after certification while holding saves on or before certification', () => {
    const [mdGeneral] = MD_SOURCES;
    if (mdGeneral === undefined) throw new Error('missing Maryland general results source');
    const cases = [
      { state: 'MD', source: mdGeneral, date: '2026-11-03', certifiedOn: '2026-12-03' },
      { state: 'MI', source: miSource, date: '2026-11-03', certifiedOn: '2026-11-23' },
      { state: 'OK', source: okSource, date: '2026-11-03', certifiedOn: '2026-11-10' },
      { state: 'AK', source: akSource, date: '2026-11-03', certifiedOn: '2026-12-01' },
      { state: 'LA', source: laResults, date: '2026-11-03', certifiedOn: '2026-11-16' },
      { state: 'NY', source: nySource, date: '2026-11-03', certifiedOn: '2026-11-28' },
      { state: 'OH', source: ohSource, date: '2026-11-03', certifiedOn: '2026-11-24' },
    ] as const;

    for (const item of cases) {
      const entry = REVIEWED_EXPORTS.find(
        (e) => e.state === item.state && e.source === item.source.id && e.date === item.date,
      );
      expect(entry, `${item.state} reviewed entry`).toBeDefined();
      if (entry === undefined) continue;
      const stored = {
        date: entry.date,
        objectKey: bucketKeys.ownerSave(
          item.state.toLowerCase(),
          'u-00000000-0000-4000-8000-000000000000',
          extOf(entry.name),
        ),
        url: entry.url,
        sha256: entry.sha256,
        etag: null,
        lastModified: null,
        fetchedAt: entry.fetchedAt,
      };
      expect(reviewedFor(item.source, entry.date, stored), item.state).toBe(true);
      const contest = {
        officeSlug: `${item.state.toLowerCase()}-fixture-office`,
        kind: 'general' as const,
        party: null,
        electionKey: `${item.state.toLowerCase()}-fixture-office|${entry.date}|general|`,
      };
      // Fetched after certification day -> certified: true.
      expect(
        certifiedOf({
          today: '2026-12-24',
          contest,
          date: entry.date,
          fetchedAt: stored.fetchedAt,
          certifiedStated: false,
          certification: new Map([[contest.electionKey, item.certifiedOn]]),
          archivedCertification: null,
        }),
        `${item.state} after cert`,
      ).toBe(true);
      // Fetched on certification day -> certified: false.
      const fetchDay = stored.fetchedAt.slice(0, 10);
      expect(
        certifiedOf({
          today: '2026-12-24',
          contest,
          date: entry.date,
          fetchedAt: stored.fetchedAt,
          certifiedStated: false,
          certification: new Map([[contest.electionKey, fetchDay]]),
          archivedCertification: null,
        }),
        `${item.state} on cert day`,
      ).toBe(false);
      // Fetched before certification day -> certified: false.
      const dayAfterFetch = new Date(Date.parse(`${fetchDay}T00:00:00Z`) + 86_400_000)
        .toISOString()
        .slice(0, 10);
      expect(
        certifiedOf({
          today: '2026-12-25',
          contest,
          date: entry.date,
          fetchedAt: stored.fetchedAt,
          certifiedStated: false,
          certification: new Map([[contest.electionKey, dayAfterFetch]]),
          archivedCertification: null,
        }),
        `${item.state} before cert`,
      ).toBe(false);
    }
  });

  it('never replaces a native source/date, regardless of download order', async () => {
    const { bytes } = await readSavedSample(LA);
    const { ctx, bucket } = await stage('la', NAME, bytes);
    const key = exportKey(laResults, DATE, '2026-07-01', 'original.xlsx');
    const written = await bucket.putBytes(key, bytes, 'application/octet-stream');
    await bucket.putJson(
      key + '.json',
      {
        ...written,
        url: laWorkbookUrl(DATE),
        fetched_at: '2026-07-01T20:00:00.000Z',
        etag: null,
        last_modified: null,
      },
      ExportSidecarSchema,
    );
    const before = bucket.keys();
    expect((await listReadableExports(ctx, laResults)).map((s) => s.objectKey)).toEqual([key]);
    expect(bucket.keys()).toEqual(before);
  });

  it('holds renamed or altered files and rechecks bytes before parsing', async () => {
    const { bytes, meta } = await readSavedSample(LA);
    const { ctx: wrong } = await stage('la', 'Election Results (05-16-2026).xlsx', bytes);
    expect(await listReadableExports(wrong, laResults)).toEqual([]);
    const { ctx, bucket, objectKey } = await stage('la', NAME, bytes);
    const stored = await listReadableExports(ctx, laResults);
    const edited = bytes.slice();
    edited[100] = 0xff;
    await bucket.putBytes(objectKey, edited, meta.contentType);
    expect(await listReadableExports(ctx, laResults)).toEqual([]);
    const result = await readDateTallies(ctx, laResults, DATE, stored);
    expect(result.read).toHaveLength(0);
    expect(result.failed).toHaveLength(1);
  });

  it('refuses a reviewed object under another date, even when tallies are cached', async () => {
    const { bytes } = await readSavedSample(LA);
    const { ctx } = await stage('la', NAME, bytes);
    const stored = await listReadableExports(ctx, laResults);
    expect((await readDateTallies(ctx, laResults, DATE, stored)).read).toHaveLength(1);
    const changed = stored.map((s) => ({ ...s, date: '2026-05-16' }));
    expect((await readDateTallies(ctx, laResults, DATE, changed)).failed).toHaveLength(1);
    expect((await readDateTallies(ctx, laResults, '2026-05-16', stored)).failed).toHaveLength(1);
  });

  it('holds shortened Maryland files even if the index claims the original digest', async () => {
    const name = 'GP22_AllPrecinctsDemocratic.csv';
    const { bytes, meta } = await readSavedSample(join(SAMPLES, 'md', name));
    const { ctx, lines } = await stage('md', name, bytes, meta.originalSha256);
    for (const source of MD_SOURCES) expect(await listReadableExports(ctx, source)).toEqual([]);
    expect(lines.some((line) => line.parsed['held'] === 1)).toBe(true);
    expect(JSON.stringify(lines)).not.toContain(name);
  });

  it('keeps a terms-status source offline and does not load an unverified excerpt or contact the host', async () => {
    const { bytes } = await readSavedSample(join(SAMPLES, 'hi', 'media-2024-general.txt'));
    const { ctx, lines } = await stage('hi', 'hi-media-2024-general.txt', bytes);
    const source = {
      ...hiResults,
      status: 'terms' as const,
      listDates: () => {
        throw new Error('no listing');
      },
      fetchDate: () => {
        throw new Error('no request');
      },
    };
    const result = await runStateResults(ctx, 'HI', {
      parseContext: { ...laResultsParseContext, elections: [] },
      certificationByElectionKey: new Map(),
      history: { fromYear: 2018 },
      sources: [source],
    });
    expect(result.coverage.status).toBe('robots');
    expect(result.rows).toEqual([]);
    expect(lines.some((line) => line.parsed['held'] === 1)).toBe(true);
    const date = await runHistory(ctx, source, '2024-11-05', laResultsParseContext, new Map());
    expect(date.coverage.status).toBe('robots');
  });
});
