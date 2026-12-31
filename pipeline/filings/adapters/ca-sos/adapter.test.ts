import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import { captureLogger } from '../../../testing/capture-log.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { filingKey } from '../../filing-key.ts';
import { FilingSidecarSchema } from '../../raw-snapshot.ts';
import { PartsFileSchema, mergeParts } from '../../state-files.ts';
import { FilingFormatError } from '../../types.ts';
import { caParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { CA_SOS_NAME_FORMAT, caSos, combineCaSosRawParts, createCaSos } from './adapter.ts';
import {
  CA_SOS_INDEX_URL,
  CA_SOS_OFFICIAL_INDEX_URL,
  CA_SOS_PRIOR_INDEX_URL,
  caSosElectionPageLinks,
  caSosTextLayer,
  combineCaSosParts,
  parseCaSosTitle,
} from './parts.ts';
import { CA_SOS_PARTY_ALIASES, CA_SOS_PRESENCE, caSosParty } from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'ca-sos-2026-12-05.txt'));
const MALFORMED = readFileSync(join(FIXTURES, 'ca-sos-malformed.txt'));

const CDN = 'https://elections.cdn.sos.ca.gov/statewide-elections';
const GENERAL_URL = `${CDN}/2026-general/cert-list-candidates.pdf`;
const PRIMARY_URL = `${CDN}/2026-primary/cert-list-candidates.pdf`;

function parseText(text: string) {
  return caSos.parse(new Uint8Array(Buffer.from(text, 'utf8')), caParseContext);
}

/** A one-part body of the saved layout: header, running header, then the given lines. */
function onePart(lines: readonly string[], url = GENERAL_URL): string {
  return [
    `#PART\t${url}\tGeneral Election - November 3, 2026\t2026-11-03`,
    'General Election - November 3, 2026',
    'Official Certified List of Candidates',
    '8/27/2026',
    'Page 1 of 1',
    ...lines,
    '',
  ].join('\n');
}

/** A PDF whose pages hold the given lines, each page's lines top to bottom. */
async function pdfOf(pages: readonly (readonly string[])[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([612, 792]);
    lines.forEach((line, index) => {
      page.drawText(line, { x: 72, y: 700 - index * 20, size: 12, font });
    });
  }
  return doc.save();
}

describe('ca-sos adapter', () => {
  it('parses the saved list', () => {
    const result = caSos.parse(LIST, caParseContext);
    // 18 candidate lines in the fixture; every other line is a heading, a designation, page furniture,
    // the certification text or the retention section, none of them inside a candidate block unread.
    expect(result.rows).toHaveLength(18);
    expect(result.errors).toBe(0);
    for (const filing of result.rows) {
      expect(() => AllowedFilingRowSchema.parse(filing.row)).not.toThrow();
      expect(filing.facts).toEqual([]);
    }
    expect(result.statusLabels).toEqual([]);
    // The retention section's justices are not candidate lines.
    expect(result.rows.some((filing) => filing.row.name.includes('EVANS'))).toBe(false);
  });

  it('refuses a body without parts', () => {
    const text = LIST.toString('utf8');
    const withoutHeader = text.slice(text.indexOf('\n') + 1);
    expect(() => parseText(withoutHeader)).toThrow(FilingFormatError);
    expect(() => caSos.parse(MALFORMED, caParseContext)).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    expect(() => parseText('<html><body>Service Unavailable</body></html>')).toThrow(
      FilingFormatError,
    );
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(caSos.parse(LIST, caParseContext).rows);
    const result = parseText(
      onePart([
        'Governor',
        'Jane Fixture Democratic',
        '123 Fixture St, Testville, ZZ 00000 919-555-0100 fixture@example.test',
        'John Fixture Republican',
        'Fixture Designation 919-555-0100',
        '123 Fixture St, Testville, ZZ 00000',
        'fixture@example.test',
      ]),
    );
    expect(result.rows.map((filing) => filing.row.name)).toEqual(['Jane Fixture', 'John Fixture']);
    // The two stray lines after a designation are unparsed lines inside the candidate block.
    expect(result.errors).toBe(2);
    expectNoPersonalData(result.rows);
    const text = JSON.stringify(result);
    for (const value of ['123 Fixture St', '919-555-0100', 'fixture@example.test']) {
      expect(text.includes(value)).toBe(false);
    }
  });

  it('name parts of five rows', () => {
    expect(CA_SOS_NAME_FORMAT).toBe('first_last');
    const rows = new Map(caSos.parse(LIST, caParseContext).rows.map((f) => [f.row.name, f.row]));
    const parts = (name: string) => {
      const row = rows.get(name);
      return [row?.first_name, row?.middle_name, row?.last_name, row?.suffix];
    };
    expect(parts('Shirley N. Weber')).toEqual(['Shirley', 'N.', 'Weber', null]);
    expect(parts('Malia M. Cohen')).toEqual(['Malia', 'M.', 'Cohen', null]);
    expect(parts('James Athans Jr.')).toEqual(['James', null, 'Athans', 'jr']);
    expect(parts('Victor Aguilar, Jr.')).toEqual(['Victor', null, 'Aguilar', 'jr']);
    expect(parts('Naomi Bar-Lev')).toEqual(['Naomi', null, 'Bar-Lev', null]);
  });

  it('presence maps to on_ballot', () => {
    expect(CA_SOS_PRESENCE).toBe('on_ballot');
    const rows = caSos.parse(LIST, caParseContext).rows;
    // The lists state no withdrawal.
    expect(new Set(rows.map((filing) => filing.row.status))).toEqual(new Set(['on_ballot']));
    expect(rows.every((filing) => filing.row.filed_on === null)).toBe(true);
  });

  it('every party label is listed', () => {
    const result = caSos.parse(LIST, caParseContext);
    expect(result.partyLabels).toEqual([
      'American Independent',
      'Democratic',
      'Green',
      'Libertarian',
      'No Party Preference',
      'Non-Partisan',
      'Peace and Freedom',
      'Republican',
    ]);
    expect(CA_SOS_PARTY_ALIASES.size).toBe(0);
    const resolved = Object.fromEntries(
      result.partyLabels.map((label) => [label, caSosParty(label)]),
    );
    expect(resolved).toEqual({
      'American Independent': 'american_independent',
      Democratic: 'democratic',
      Green: 'green',
      Libertarian: 'libertarian',
      'No Party Preference': 'independent',
      'Non-Partisan': null,
      'Peace and Freedom': 'peace_and_freedom',
      Republican: 'republican',
    });
    // The two labels that fall through to snake case (PIPE-data-parties).
    const snake = ['american_independent', 'peace_and_freedom'];
    for (const label of result.partyLabels) {
      const party = caSosParty(label);
      expect(
        party === null ||
          ['democratic', 'republican', 'green', 'libertarian', 'independent', ...snake].includes(
            party,
          ),
      ).toBe(true);
    }
  });

  it("a top-two row carries the candidate's preference only", () => {
    const row = caSos
      .parse(LIST, caParseContext)
      .rows.find((filing) => filing.row.name === 'Akinyemi Agbede');
    expect(row?.row.party).toBe('democratic');
    expect(row?.row.election_date).toBe('2026-06-02');
    expect(row?.electionKind).toBe('primary');
    expect(row?.officeHint).toBe('ca-california-governor');
    const elections = caParseContext.elections.filter(
      (election) =>
        election.officeSlug === 'ca-california-governor' &&
        election.date === '2026-06-02' &&
        election.kind === 'primary',
    );
    expect(elections.map((election) => election.party)).toEqual([null]);
  });

  it('the election comes from the part title', () => {
    const rows = caSos.parse(LIST, caParseContext).rows;
    const byPart = new Map<string, Set<string>>();
    for (const filing of rows) {
      const set = byPart.get(filing.row.source_url) ?? new Set<string>();
      set.add(`${filing.row.election_date} ${filing.electionKind}`);
      byPart.set(filing.row.source_url, set);
    }
    expect(byPart).toEqual(
      new Map([
        [GENERAL_URL, new Set(['2026-11-03 general'])],
        [PRIMARY_URL, new Set(['2026-06-02 primary'])],
      ]),
    );
    expect(parseCaSosTitle('Statewide Direct Primary Election - June 2, 2026')).toEqual({
      electionDate: '2026-06-02',
      kind: 'primary',
    });
    expect(parseCaSosTitle('General Election - November 3, 2026')).toEqual({
      electionDate: '2026-11-03',
      kind: 'general',
    });
    expect(parseCaSosTitle('Official Certified List of Candidates')).toBeNull();
  });

  it('a row outside the rules keeps a null hint', () => {
    const result = parseText(
      onePart(['President of the United States', 'Jane Fixture Democratic', 'Fixture Designation']),
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.row.office_text).toBe('President of the United States');
    expect(result.rows[0]?.officeHint).toBeNull();
    expect(result.errors).toBe(0);
  });

  it('filing key of one row', () => {
    const row = caSos
      .parse(LIST, caParseContext)
      .rows.find((filing) => filing.row.name === 'Nelson Esparza');
    expect(row?.row.district_text).toBe('District 1');
    expect(row?.row.jurisdiction_text).toBe('California');
    expect(
      filingKey({
        state: 'CA',
        source: 'ca-sos',
        electionDate: row?.row.election_date ?? '',
        officeText: row?.row.office_text ?? '',
        rawName: row?.row.name ?? '',
      }),
    ).toBe('CA|ca-sos|2026-11-03|board of equalization member district 1|Nelson Esparza');
  });

  it('combining parts is stable', () => {
    const general = {
      url: GENERAL_URL,
      label: 'General Election - November 3, 2026',
      text: 'General Election - November 3, 2026\nGovernor\n#PART not a header',
    };
    const primary = {
      url: PRIMARY_URL,
      label: 'Primary Election - June 2, 2026',
      text: 'Statewide Direct Primary Election - June 2, 2026\nGovernor',
    };
    const one = combineCaSosParts([general, primary]);
    expect(combineCaSosParts([primary, general])).toBe(one);
    expect(one).toBe(
      [
        `#PART\t${GENERAL_URL}\tGeneral Election - November 3, 2026\t2026-11-03`,
        'General Election - November 3, 2026',
        'Governor',
        ' #PART not a header',
        `#PART\t${PRIMARY_URL}\tPrimary Election - June 2, 2026\t2026-06-02`,
        'Statewide Direct Primary Election - June 2, 2026',
        'Governor',
        '',
      ].join('\n'),
    );
    const raw = (part: typeof general) => ({
      url: part.url,
      label: part.label,
      fetchedAt: '2026-12-05T02:15:22.180Z',
      body: new Uint8Array(Buffer.from(part.text, 'utf8')),
    });
    expect(Buffer.from(combineCaSosRawParts([raw(primary), raw(general)])).toString('utf8')).toBe(
      one,
    );
    expect(() =>
      combineCaSosRawParts([{ ...raw(general), body: new Uint8Array(Buffer.from('%PDF-1.7')) }]),
    ).toThrow(FilingFormatError);
  });

  it('reads the text layer of a PDF', async () => {
    const pdf = await pdfOf([['Governor', 'Jane Q. Fixture Democratic'], ['Fixture Designation']]);
    expect(await caSosTextLayer(pdf)).toBe(
      'Governor\nJane Q. Fixture Democratic\nFixture Designation',
    );
  });

  it('a PDF without text fails', async () => {
    await expect(caSosTextLayer(await pdfOf([[]]))).rejects.toThrow(FilingFormatError);
    await expect(
      caSosTextLayer(new Uint8Array(Buffer.from('<html>not a pdf</html>'))),
    ).rejects.toThrow(FilingFormatError);
  });

  it('declares the source', () => {
    expect(caSos).toMatchObject({
      id: 'ca-sos',
      state: 'CA',
      class: 'fragmented',
      conditional: false,
      coversLocalOffices: false,
    });
  });

  describe('fetch', () => {
    const NOW = '2026-12-05T03:00:00.000Z';
    const CONTACT_URL = `${CDN}/2026-general/contact-list.pdf`;
    const OLDER_URL = `${CDN}/2026-primary/cert-list-candidates.pdf`;
    const TOO_OLD_URL = `${CDN}/2024-general/cert-list-candidates.pdf`;
    const INDEX = Buffer.from(
      [
        '<html><body><h1>General Election - November 3, 2026</h1>',
        `<a href="${GENERAL_URL}">Certified List of Candidates (PDF)</a>`,
        `<a href="${CONTACT_URL}">Official Candidate Contact List (PDF)</a>`,
        `<a href="${CDN}/2026-general/pph.pdf">Party Preference History (PDF)</a>`,
        '</body></html>',
      ].join('\n'),
    );
    type Refusal = Exclude<FetchResult, { kind: 'ok' }>;

    async function setup(opts: {
      index?: Refusal;
      part?: Refusal;
      recorded?: readonly { url: string; label: string }[];
      gone?: readonly string[];
    }) {
      const bucket = memoryBucket();
      const capture = captureLogger();
      if (opts.recorded !== undefined) {
        await mergeParts(
          bucket,
          'ca-sos',
          opts.recorded.map((part) => ({ ...part, seenAt: '2026-06-10T00:00:00.000Z' })),
        );
      }
      const pdfs: Record<string, Uint8Array> = {
        [GENERAL_URL]: await pdfOf([
          [
            'General Election - November 3, 2026',
            'Governor',
            'Jane Fixture Democratic',
            'Fixture Designation',
          ],
        ]),
        [OLDER_URL]: await pdfOf([
          [
            'Statewide Direct Primary Election - June 2, 2026',
            'Governor',
            'John Fixture Republican',
            'Fixture Designation',
          ],
        ]),
        [TOO_OLD_URL]: await pdfOf([['General Election - November 5, 2024']]),
      };
      const calls: { method: 'fetch' | 'download'; url: string; key: string | null }[] = [];
      const fetcher: Fetcher = {
        async fetch(req) {
          calls.push({ method: 'fetch', url: req.url, key: null });
          if (opts.index !== undefined) {
            return opts.index;
          }
          const stored = await bucket.putBytes('cache/raw/fixture-index.html', INDEX, 'text/html');
          return {
            kind: 'ok',
            finalUrl: CA_SOS_INDEX_URL,
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            sha256: stored.sha256,
            bytes: stored.bytes,
            cacheKey: 'cache/raw/fixture-index.html',
          };
        },
        async download(req, key) {
          calls.push({ method: 'download', url: req.url, key });
          if (opts.part !== undefined) {
            return opts.part;
          }
          const bytes = pdfs[req.url];
          if (bytes === undefined || opts.gone?.includes(req.url) === true) {
            return { kind: 'error', status: 404, reason: 'http_status' };
          }
          const stored = await bucket.putBytes(key, bytes, 'application/pdf');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/pdf',
            etag: null,
            lastModified: null,
            sha256: stored.sha256,
            bytes: stored.bytes,
            cacheKey: key,
          };
        },
        stream() {
          return Promise.reject(new Error('stream is not used'));
        },
      };
      const adapter = createCaSos({ fetcher, clock: () => new Date(NOW) });
      const ctx = {
        run: filingsRunContext({ bucket, now: NOW, log: capture.log }),
        parse: caParseContext,
        previous: null,
      };
      return { bucket, calls, adapter, ctx, lines: capture.lines };
    }

    it('recorded parts outlive the index page', async () => {
      const { bucket, calls, adapter, ctx } = await setup({
        recorded: [
          { url: OLDER_URL, label: 'Primary Election - June 2, 2026' },
          { url: TOO_OLD_URL, label: 'General Election - November 5, 2024' },
        ],
      });
      const snapshot = await adapter.fetch(ctx);
      expect(calls.map((call) => [call.method, call.url])).toEqual([
        ['fetch', CA_SOS_INDEX_URL],
        ['download', GENERAL_URL],
        ['download', OLDER_URL],
      ]);
      expect(calls.filter((call) => call.method === 'download').map((call) => call.key)).toEqual([
        'raw/filings/CA/2026-12-05/ca-sos/030001Z.pdf',
        'raw/filings/CA/2026-12-05/ca-sos/030002Z.pdf',
      ]);
      expect(snapshot?.bodyKey).toBe('raw/filings/CA/2026-12-05/ca-sos/030000Z.txt');
      const sidecar = FilingSidecarSchema.parse(
        JSON.parse(
          Buffer.from(
            (await bucket.getBytes('raw/filings/CA/2026-12-05/ca-sos/030000Z.json')) ?? [],
          ).toString('utf8'),
        ),
      );
      expect(sidecar.parts).toEqual([GENERAL_URL, OLDER_URL]);
      const parts = await bucket.getJson(bucketKeys.filingsParts('ca-sos'), PartsFileSchema);
      expect(parts?.[GENERAL_URL]?.label).toBe('General Election - November 3, 2026');
      const body = (await bucket.getBytes(snapshot?.bodyKey ?? '')) ?? new Uint8Array();
      const result = caSos.parse(body, caParseContext);
      expect(
        result.rows.map((filing) => [
          filing.row.name,
          filing.row.election_date,
          filing.electionKind,
        ]),
      ).toEqual([
        ['Jane Fixture', '2026-11-03', 'general'],
        ['John Fixture', '2026-06-02', 'primary'],
      ]);
    });

    it('a gone part is dropped', async () => {
      const { bucket, adapter, ctx, lines } = await setup({
        recorded: [{ url: OLDER_URL, label: 'Primary Election - June 2, 2026' }],
        gone: [OLDER_URL],
      });
      const snapshot = await adapter.fetch(ctx);
      const body = Buffer.from((await bucket.getBytes(snapshot?.bodyKey ?? '')) ?? []).toString(
        'utf8',
      );
      expect(body.includes(OLDER_URL)).toBe(false);
      const gone = lines.filter((line) => line.parsed['event'] === 'part_gone');
      expect(gone).toHaveLength(1);
      const fields = Object.keys(gone[0]?.parsed ?? {}).filter(
        (key) => !['time', 'level', 'service', 'event'].includes(key),
      );
      expect(fields).toEqual(['partUrl']);
      expect(gone[0]?.parsed['partUrl']).toBe(OLDER_URL);
    });

    it('the contact list is never requested', async () => {
      const { calls, adapter, ctx } = await setup({});
      await adapter.fetch(ctx);
      expect(calls.map((call) => call.url)).toEqual([CA_SOS_INDEX_URL, GENERAL_URL]);
      expect(calls.some((call) => call.url.includes('contact'))).toBe(false);
    });

    it("fetch maps the fetch layer's refusals", async () => {
      const disallowed = await setup({ index: { kind: 'disallowed', reason: 'blocked_host' } });
      await expect(disallowed.adapter.fetch(disallowed.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'disallowed',
      });
      const challenge = await setup({ part: { kind: 'challenge', status: 403 } });
      await expect(challenge.adapter.fetch(challenge.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'challenge',
      });
      expect(challenge.calls.map((call) => call.method)).toEqual(['fetch', 'download']);
      const failed = await setup({ part: { kind: 'error', status: null, reason: 'network' } });
      await expect(failed.adapter.fetch(failed.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'fetch_failed',
      });
    });

    it('resolves a moved certified list from the official CA SOS index when the pinned election page returns 404', async () => {
      const bucket = memoryBucket();
      const movedPageUrl =
        'https://www.sos.ca.gov/elections/upcoming-elections/primary-election-june-6-2028';
      const movedPdfUrl = `${CDN}/2028-primary/cert-list-candidates.pdf`;
      const pdfBytes = await pdfOf([
        [
          'Statewide Direct Primary Election - June 6, 2028',
          'Official Certified List of Candidates',
          'Governor',
          'Alex Sample Democratic',
          'Public Servant',
        ],
      ]);
      const calls: string[] = [];
      const fetcher: Fetcher = {
        async fetch(req) {
          calls.push(req.url);
          if (req.url === CA_SOS_INDEX_URL) {
            return { kind: 'error', status: 404, reason: 'http_status' };
          }
          if (req.url === CA_SOS_OFFICIAL_INDEX_URL) {
            const key = 'cache/raw/official-index.html';
            await bucket.putBytes(
              key,
              Buffer.from(
                `<html><body><a href="${movedPageUrl}">June 6, 2028 Primary</a></body></html>`,
              ),
              'text/html',
            );
            return {
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              contentType: 'text/html',
              etag: null,
              lastModified: null,
              sha256: 'a'.repeat(64),
              bytes: 100,
              cacheKey: key,
            };
          }
          if (req.url === movedPageUrl) {
            const key = 'cache/raw/moved-page.html';
            await bucket.putBytes(
              key,
              Buffer.from(
                `<html><body><h1>Primary Election - June 6, 2028</h1><a href="${movedPdfUrl}">Certified List</a></body></html>`,
              ),
              'text/html',
            );
            return {
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              contentType: 'text/html',
              etag: null,
              lastModified: null,
              sha256: 'b'.repeat(64),
              bytes: 100,
              cacheKey: key,
            };
          }
          return { kind: 'error', status: 404, reason: 'http_status' };
        },
        async download(req, key) {
          calls.push(req.url);
          await bucket.putBytes(key, pdfBytes, 'application/pdf');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/pdf',
            etag: null,
            lastModified: null,
            sha256: 'c'.repeat(64),
            bytes: pdfBytes.byteLength,
            cacheKey: key,
          };
        },
        stream() {
          return Promise.resolve({ kind: 'error', status: 500, reason: 'network' });
        },
      };
      const adapter = createCaSos({ fetcher, clock: () => new Date('2026-12-29T09:29:00.000Z') });
      const run = filingsRunContext({ bucket, now: '2026-12-29T09:29:00.000Z' });
      const snapshot = await adapter.fetch({ run, parse: caParseContext, previous: null });
      expect(calls).toEqual([
        CA_SOS_INDEX_URL,
        CA_SOS_OFFICIAL_INDEX_URL,
        movedPageUrl,
        movedPdfUrl,
      ]);
      const parsed = adapter.parse(
        (await bucket.getBytes(snapshot?.bodyKey ?? '')) ?? new Uint8Array(),
        caParseContext,
      );
      expect(parsed.rows.map((r) => r.row.name)).toEqual(['Alex Sample']);
    });

    it('follows archived statewide prior-election pages when the pinned election moves to prior-elections', async () => {
      const bucket = memoryBucket();
      const archivedPageUrl =
        'https://www.sos.ca.gov/elections/prior-elections/statewide-election-results/general-election-november-3-2026';
      const oldPageUrl =
        'https://www.sos.ca.gov/elections/prior-elections/statewide-election-results/general-election-nov-5-2024';
      const pdfBytes = await pdfOf([
        [
          'General Election - November 3, 2026',
          'Official Certified List of Candidates',
          'Governor',
          'Jordan Sample Republican',
          'Public Servant',
        ],
      ]);
      expect(
        caSosElectionPageLinks(
          `<html><body>
            <a href="${archivedPageUrl}/statement-vote">2026 Statement of Vote</a>
            <a href="${oldPageUrl}/statement-vote">2024 Statement of Vote</a>
          </body></html>`,
          CA_SOS_PRIOR_INDEX_URL,
          2025,
        ),
      ).toEqual([archivedPageUrl]);

      const calls: string[] = [];
      const fetcher: Fetcher = {
        async fetch(req) {
          calls.push(req.url);
          if (req.url === CA_SOS_INDEX_URL) {
            return { kind: 'error', status: 404, reason: 'http_status' };
          }
          if (req.url === CA_SOS_OFFICIAL_INDEX_URL) {
            const key = 'cache/raw/official-upcoming.html';
            await bucket.putBytes(
              key,
              Buffer.from(
                `<html><body><a href="https://www.sos.ca.gov/elections/upcoming-elections/county-administered-elections">County</a><a href="${archivedPageUrl}">Nov 3, 2026 General</a></body></html>`,
              ),
              'text/html',
            );
            return {
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              contentType: 'text/html',
              etag: null,
              lastModified: null,
              sha256: 'a'.repeat(64),
              bytes: 120,
              cacheKey: key,
            };
          }
          if (req.url === archivedPageUrl) {
            const key = 'cache/raw/archived-general.html';
            await bucket.putBytes(
              key,
              Buffer.from(
                `<html><body><h1>General Election - November 3, 2026</h1><a href="${GENERAL_URL}">Certified List of Candidates (PDF)</a></body></html>`,
              ),
              'text/html',
            );
            return {
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              contentType: 'text/html',
              etag: null,
              lastModified: null,
              sha256: 'b'.repeat(64),
              bytes: 120,
              cacheKey: key,
            };
          }
          const emptyKey = 'cache/raw/empty.html';
          await bucket.putBytes(emptyKey, Buffer.from('<html><body></body></html>'), 'text/html');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            sha256: 'd'.repeat(64),
            bytes: 26,
            cacheKey: emptyKey,
          };
        },
        async download(req, key) {
          calls.push(req.url);
          await bucket.putBytes(key, pdfBytes, 'application/pdf');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'application/pdf',
            etag: null,
            lastModified: null,
            sha256: 'c'.repeat(64),
            bytes: pdfBytes.byteLength,
            cacheKey: key,
          };
        },
        stream() {
          return Promise.resolve({ kind: 'error', status: 500, reason: 'network' });
        },
      };
      const adapter = createCaSos({ fetcher, clock: () => new Date('2026-12-30T09:29:00.000Z') });
      const run = filingsRunContext({ bucket, now: '2026-12-30T09:29:00.000Z' });
      const snapshot = await adapter.fetch({ run, parse: caParseContext, previous: null });
      expect(calls).toContain(archivedPageUrl);
      expect(calls).toContain(GENERAL_URL);
      const parsed = adapter.parse(
        (await bucket.getBytes(snapshot?.bodyKey ?? '')) ?? new Uint8Array(),
        caParseContext,
      );
      expect(parsed.rows.map((r) => r.row.name)).toEqual(['Jordan Sample']);
    });
  });
});
