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
import { njParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  NJ_SOS_NAME_FORMAT,
  combineNjRawParts,
  createNjSos,
  njSos,
  ordinalNumber,
} from './adapter.ts';
import {
  NJ_SOS_LINK_PATTERN,
  combineNjParts,
  isContactList,
  njIndexUrl,
  njTextLayer,
  officialListLinks,
  parseNjTitle,
} from './parts.ts';
import { NJ_SOS_PARTY_ALIASES, NJ_SOS_PRESENCE, njRowParty, njSosParty } from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'nj-sos-2026-11-29.txt'));
const MALFORMED = readFileSync(join(FIXTURES, 'nj-sos-malformed.txt'));

const LISTS = 'https://www.nj.gov/state/elections/assets/pdf/election-results';
const GENERAL_HOUSE_URL = `${LISTS}/2026/2026-official-general-candidates-us-house-0904.pdf`;
const PRIMARY_SENATE_URL = `${LISTS}/2026/2026-official-primary-candidates-us-senate.pdf`;
const GENERAL_SENATE_URL = `${LISTS}/2026/2026-official-general-candidates-us-senate.pdf`;

const GENERAL_TITLE = 'For GENERAL ELECTION 11/03/2026 Election, * denotes incumbent';
const PRIMARY_TITLE = 'For PRIMARY ELECTION 06/02/2026 Election, * denotes incumbent';

function parseText(text: string) {
  return njSos.parse(new Uint8Array(Buffer.from(text, 'utf8')), njParseContext);
}

/** A one-part body of the saved layout: header, page line, office heading, column header, the lines, the title. */
function onePart(
  office: string,
  lines: readonly string[],
  title = GENERAL_TITLE,
  url = GENERAL_HOUSE_URL,
): string {
  return [
    `#PART\t${url}\tFixture list; ${title}\t2026-11-03`,
    '09/04/2026 Page 1 of 1Official List',
    `Candidates for ${office}`,
    'SloganCountyPartyName Address',
    ...lines,
    title,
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

function rowsByName() {
  return new Map(njSos.parse(LIST, njParseContext).rows.map((f) => [f.row.name, f]));
}

describe('nj-sos adapter', () => {
  it('parses the saved list', () => {
    const result = njSos.parse(LIST, njParseContext);
    // 18 candidate lines in the fixture (13 in the general U.S. House part, 5 in the primary U.S.
    // Senate part); every other line is page furniture, a heading, an address line, a designation or
    // a county slogan line, none of them unread inside a candidate block.
    expect(result.rows).toHaveLength(18);
    expect(result.errors).toBe(0);
    for (const filing of result.rows) {
      expect(() => AllowedFilingRowSchema.parse(filing.row)).not.toThrow();
      expect(filing.facts).toEqual([]);
      expect(filing.row.jurisdiction_text).toBe('New Jersey');
    }
    expect(result.statusLabels).toEqual([]);
    // No county slogan, address or totals line became a row.
    for (const filing of result.rows) {
      expect(filing.row.name).toMatch(/^[A-Z][A-Z.' -]+$/u);
      expect(filing.row.name.includes('DEMOCRATIC')).toBe(false);
    }
  });

  it('counts a candidate the totals name and no line gives', () => {
    const text = LIST.toString('utf8').replace('Total Candidates 13', 'Total Candidates 14');
    expect(parseText(text).errors).toBe(1);
  });

  it('refuses a body without parts', () => {
    const text = LIST.toString('utf8');
    const withoutHeader = text.slice(text.indexOf('\n') + 1);
    expect(() => parseText(withoutHeader)).toThrow(FilingFormatError);
    expect(() => njSos.parse(MALFORMED, njParseContext)).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    expect(() => parseText('<html><body>Service Unavailable</body></html>')).toThrow(
      FilingFormatError,
    );
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(njSos.parse(LIST, njParseContext).rows);
    const result = parseText(
      onePart('House of Representatives', [
        'First Congressional District: CAMDEN Counties',
        'JANE FIXTURE 123 Fixture St, Testville, ZZ 00000',
        'Democratic',
        'CAMDEN 919-555-0100 fixture@example.test',
        'JOHN FIXTURE * 919-555-0100',
        'fixture@example.test',
        'Testville, ZZ 00000',
        'Republican',
        'CAMDEN 123 Fixture St, Testville, ZZ 00000',
      ]),
    );
    expect(result.rows.map((filing) => filing.row.name)).toEqual(['JANE FIXTURE', 'JOHN FIXTURE']);
    expect(result.errors).toBe(0);
    expectNoPersonalData(result.rows);
    const text = JSON.stringify(result);
    for (const value of ['123 Fixture St', '919-555-0100', 'fixture@example.test', 'Testville']) {
      expect(text.includes(value)).toBe(false);
    }
  });

  it('name parts of five rows', () => {
    expect(NJ_SOS_NAME_FORMAT).toBe('first_last');
    const rows = rowsByName();
    const parts = (name: string) => {
      const row = rows.get(name)?.row;
      return [row?.first_name, row?.middle_name, row?.last_name, row?.suffix];
    };
    expect(parts('CORY BOOKER')).toEqual(['CORY', null, 'BOOKER', null]);
    expect(parts('ROBERT S. LEBOVICS')).toEqual(['ROBERT', 'S.', 'LEBOVICS', null]);
    expect(parts('RAMON MORA JR.')).toEqual(['RAMON', null, 'MORA', 'jr']);
    expect(parts("SEAMUS PATRICK O'TOOLE")).toEqual(['SEAMUS', 'PATRICK', "O'TOOLE", null]);
    expect(parts('JEFF VAN DREW')).toEqual(['JEFF', null, 'VAN DREW', null]);
  });

  it('an incumbent mark is not part of the name', () => {
    const rows = rowsByName();
    expect(rows.has('FRANK PALLONE JR.')).toBe(true);
    expect([...rows.keys()].some((name) => name.includes('*'))).toBe(false);
  });

  it('a name wrapped at its hyphen is joined', () => {
    const result = parseText(
      onePart('House of Representatives', [
        'Twelfth Congressional District: MERCER (part) Counties',
        'JANE FIXTURE-',
        'SMITH',
        '123 Fixture St',
        'Testville, ZZ 00000',
        'Democratic',
        'MERCER DEMOCRATIC',
      ]),
    );
    expect(result.rows.map((filing) => filing.row.name)).toEqual(['JANE FIXTURE-SMITH']);
    expect(result.errors).toBe(0);
  });

  it('presence maps as the title says', () => {
    expect(NJ_SOS_PRESENCE).toBe('on_ballot');
    const rows = njSos.parse(LIST, njParseContext).rows;
    // The lists state no withdrawal.
    expect(new Set(rows.map((filing) => filing.row.status))).toEqual(new Set(['on_ballot']));
    expect(rows.every((filing) => filing.row.filed_on === null)).toBe(true);
  });

  it("a primary row takes its section's party", () => {
    const rows = rowsByName();
    const primary = [...rows.values()].filter((f) => f.electionKind === 'primary');
    expect(primary.map((f) => [f.row.name, f.row.party])).toEqual([
      ['CORY BOOKER', 'democratic'],
      ['ROBERT S. LEBOVICS', 'republican'],
      ['JUSTIN MURPHY', 'republican'],
      ['RICHARD TABOR', 'republican'],
      ['ALEX ZDAN', 'republican'],
    ]);
  });

  it("a petition candidate's slogan is independent", () => {
    const result = parseText(
      onePart('US Senate', [
        'JANE FIXTURE 123 Fixture St',
        'Testville, ZZ 00000',
        'END THE CORRUPTION!',
        'ATLANTIC END THE CORRUPTION!',
      ]),
    );
    expect(result.rows[0]?.row.party).toBe('independent');
    expect(result.partyLabels).toEqual(['END THE CORRUPTION!']);
    const rows = rowsByName();
    expect(rows.get('RAMON MORA JR.')?.row.party).toBe('independent');
    expect(rows.get('STEVEN WELZER')?.row.party).toBe('green');
    expect(njRowParty('A FIXTURE SLOGAN', 'general')).toBe('independent');
    // In a primary list the designation is the party itself.
    expect(njRowParty('Republican', 'primary')).toBe('republican');
  });

  it('every party label is listed', () => {
    const result = njSos.parse(LIST, njParseContext);
    expect(result.partyLabels).toEqual([
      'AFFORDABILITY, ACCOUNTABILITY, PEOPLE',
      'Democratic',
      'Green Party',
      'INDEPENDENT',
      'Republican',
      'SOCIALIST WORKERS PARTY',
      "STOP ISRAEL'S GENOCIDE",
      'WE THE PEOPLE',
    ]);
    expect(NJ_SOS_PARTY_ALIASES.size).toBe(0);
    expect(Object.fromEntries(result.partyLabels.map((l) => [l, njSosParty(l)]))).toEqual({
      'AFFORDABILITY, ACCOUNTABILITY, PEOPLE': 'affordability_accountability_people',
      Democratic: 'democratic',
      'Green Party': 'green',
      INDEPENDENT: 'independent',
      Republican: 'republican',
      'SOCIALIST WORKERS PARTY': 'socialist_workers',
      "STOP ISRAEL'S GENOCIDE": 'stop_israel_s_genocide',
      'WE THE PEOPLE': 'we_the_people',
    });
    // The rows' parties: a designation that is a register key keeps it; the two that fall through
    // to snake case (PIPE-data-parties) are slogans, so their rows are independent.
    expect(
      Object.fromEntries(result.partyLabels.map((l) => [l, njRowParty(l, 'general')])),
    ).toEqual({
      'AFFORDABILITY, ACCOUNTABILITY, PEOPLE': 'independent',
      Democratic: 'democratic',
      'Green Party': 'green',
      INDEPENDENT: 'independent',
      Republican: 'republican',
      'SOCIALIST WORKERS PARTY': 'socialist_workers',
      "STOP ISRAEL'S GENOCIDE": 'independent',
      'WE THE PEOPLE': 'we_the_people',
    });
  });

  it('a ticket line gives two offices', () => {
    const title = 'For GENERAL ELECTION 11/06/2029 Election, * denotes incumbent';
    const result = parseText(
      onePart(
        'Governor',
        ['JANE FIXTURE AND JOHN FIXTURE 123 Fixture St', 'Testville, ZZ 00000', 'Democratic'],
        title,
      ),
    );
    expect(
      result.rows.map((f) => [f.row.name, f.row.office_text, f.officeHint, f.row.election_date]),
    ).toEqual([
      ['JANE FIXTURE', 'Governor', 'nj-governor-of-new-jersey', '2029-11-06'],
      ['JOHN FIXTURE', 'Lieutenant Governor', 'nj-lieutenant-governor-of-new-jersey', '2029-11-06'],
    ]);
    expect(result.errors).toBe(0);
  });

  it('the election comes from the part title', () => {
    const rows = njSos.parse(LIST, njParseContext).rows;
    const byPart = new Map<string, Set<string>>();
    for (const filing of rows) {
      const set = byPart.get(filing.row.source_url) ?? new Set<string>();
      set.add(`${filing.row.election_date} ${filing.electionKind}`);
      byPart.set(filing.row.source_url, set);
    }
    expect(byPart).toEqual(
      new Map([
        [GENERAL_HOUSE_URL, new Set(['2026-11-03 general'])],
        [PRIMARY_SENATE_URL, new Set(['2026-06-02 primary'])],
      ]),
    );
    expect(parseNjTitle(PRIMARY_TITLE)).toEqual({ electionDate: '2026-06-02', kind: 'primary' });
    expect(parseNjTitle(`Fixture\n${GENERAL_TITLE}`)).toEqual({
      electionDate: '2026-11-03',
      kind: 'general',
    });
    expect(parseNjTitle('Official List')).toBeNull();
    expect(parseNjTitle('For GENERAL ELECTION 02/30/2026 Election')).toBeNull();
  });

  it('the districts come from the district headings', () => {
    const rows = rowsByName();
    expect(rows.get('JEFF VAN DREW')?.row.office_text).toBe('House of Representatives District 2');
    expect(rows.get('JEFF VAN DREW')?.row.district_text).toBe('District 2');
    expect(rows.get('JEFF VAN DREW')?.officeHint).toBe(
      'nj-new-jersey-u-s-representative-congressional-district-2',
    );
    expect(rows.get("DA'SHONE HUGHEY")?.officeHint).toBe(
      'nj-new-jersey-u-s-representative-congressional-district-8',
    );
    expect(rows.get('CORY BOOKER')?.officeHint).toBe('nj-new-jersey-u-s-senator-class-2');
    expect(rows.get('CORY BOOKER')?.row.district_text).toBeNull();
    expect([
      ordinalNumber('Twenty-First'),
      ordinalNumber('Fortieth'),
      ordinalNumber('12th'),
    ]).toEqual([21, 40, 12]);
    expect(ordinalNumber('Fixture')).toBeNull();
  });

  it('a row outside the rules keeps a null hint', () => {
    const result = parseText(
      onePart('President of the United States', [
        'JANE FIXTURE 123 Fixture St',
        'Testville, ZZ 00000',
        'Democratic',
      ]),
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.row.office_text).toBe('President of the United States');
    expect(result.rows[0]?.officeHint).toBeNull();
    expect(result.errors).toBe(0);
  });

  it('filing key of one row', () => {
    const row = rowsByName().get('RAMON MORA JR.')?.row;
    expect(
      filingKey({
        state: 'NJ',
        source: 'nj-sos',
        electionDate: row?.election_date ?? '',
        officeText: row?.office_text ?? '',
        rawName: row?.name ?? '',
      }),
    ).toBe('NJ|nj-sos|2026-11-03|house of representatives district 2|RAMON MORA JR.');
  });

  it('combining parts is stable', () => {
    const general = {
      url: GENERAL_SENATE_URL,
      label: 'Official General Election Candidates: U.S. Senate',
      electionDate: '2026-11-03',
      text: `Candidates for US Senate\n${GENERAL_TITLE}\n#PART not a header`,
    };
    const primary = {
      url: PRIMARY_SENATE_URL,
      label: 'Official Primary Election Candidates: U.S. Senate',
      electionDate: '2026-06-02',
      text: `Candidates for US Senate\n${PRIMARY_TITLE}`,
    };
    const one = combineNjParts([general, primary]);
    expect(combineNjParts([primary, general])).toBe(one);
    expect(one).toBe(
      [
        `#PART\t${GENERAL_SENATE_URL}\tOfficial General Election Candidates: U.S. Senate\t2026-11-03`,
        'Candidates for US Senate',
        GENERAL_TITLE,
        ' #PART not a header',
        `#PART\t${PRIMARY_SENATE_URL}\tOfficial Primary Election Candidates: U.S. Senate\t2026-06-02`,
        'Candidates for US Senate',
        PRIMARY_TITLE,
        '',
      ].join('\n'),
    );
  });

  it('combineParts matches combineNjParts', () => {
    const texts = [
      {
        url: GENERAL_SENATE_URL,
        label: 'General',
        electionDate: '2026-11-03',
        text: `${GENERAL_TITLE}\nCandidates for US Senate`,
      },
      {
        url: PRIMARY_SENATE_URL,
        label: '',
        electionDate: '2026-06-02',
        text: `${PRIMARY_TITLE}\nCandidates for US Senate`,
      },
    ];
    const raw = texts.map((part) => ({
      url: part.url,
      label: part.label === '' ? null : part.label,
      fetchedAt: '2026-11-29T17:44:29.811Z',
      body: new Uint8Array(Buffer.from(part.text, 'utf8')),
    }));
    expect(Buffer.from(njSos.combineParts(raw)).toString('utf8')).toBe(combineNjParts(texts));
    // A text part whose title names no election.
    expect(() =>
      combineNjRawParts([
        {
          url: GENERAL_SENATE_URL,
          label: null,
          fetchedAt: '2026-11-29T17:44:29.811Z',
          body: new Uint8Array(Buffer.from('Candidates for US Senate')),
        },
      ]),
    ).toThrow(FilingFormatError);
  });

  it('combining raw PDF parts refuses', async () => {
    const pdf = await pdfOf([['Candidates for US Senate', GENERAL_TITLE]]);
    expect(() =>
      njSos.combineParts([
        { url: GENERAL_SENATE_URL, label: null, fetchedAt: '2026-11-29T17:44:29.811Z', body: pdf },
      ]),
    ).toThrow(new FilingFormatError('pdf_needs_text_layer'));
  });

  it('reads the text layer of a PDF', async () => {
    const pdf = await pdfOf([
      ['Candidates for US Senate', 'JANE Q. FIXTURE * 123 Fixture St'],
      ['Testville, ZZ 00000'],
    ]);
    expect(await njTextLayer(pdf)).toBe(
      'Candidates for US Senate\nJANE Q. FIXTURE * 123 Fixture St\nTestville, ZZ 00000',
    );
  });

  it('a PDF without text fails', async () => {
    await expect(njTextLayer(await pdfOf([[]]))).rejects.toThrow(FilingFormatError);
    await expect(
      njTextLayer(new Uint8Array(Buffer.from('<html>not a pdf</html>'))),
    ).rejects.toThrow(FilingFormatError);
  });

  it('declares the source', () => {
    expect(njSos).toMatchObject({
      id: 'nj-sos',
      state: 'NJ',
      class: 'fragmented',
      conditional: false,
      coversLocalOffices: false,
    });
  });

  it('reads only the official lists of a year page', () => {
    const page = njIndexUrl(2026);
    const html = [
      '<a href="assets/pdf/election-results/2026/2026-official-general-candidates-us-senate.pdf">Official General Election Candidates: <strong>U.S. Senate</strong></a>',
      '<a href="assets/pdf/election-results/2026/2026-unofficial-general-candidates-us-senate-emails-0727.pdf">Unofficial General Election Candidates Email: U.S. Senate</a>',
      '<a href="assets/pdf/election-results/2026/2026-unofficial-general-candidates-us-senate-0612.pdf">Unofficial General Election Candidates: U.S. Senate</a>',
      '<a href="assets/pdf/election-results/2026/2026-official-special-general-candidates-us-house-11cd.pdf">Official Special General Election Candidates: U.S. House</a>',
      '<a href="assets/pdf/election-results/2026/audits/2026-post-election-audit-report-salem.pdf">Audit</a>',
    ].join('\n');
    expect(officialListLinks(html, page)).toEqual([
      { url: GENERAL_SENATE_URL, label: 'Official General Election Candidates: U.S. Senate' },
    ]);
    expect(
      NJ_SOS_LINK_PATTERN.test(
        '/state/elections/assets/pdf/election-results/2027/2027-official-primary-candidates-general-assembly.pdf',
      ),
    ).toBe(true);
    expect(
      isContactList(`${LISTS}/2026/fixture.pdf`, 'Official Candidates Email: U.S. Senate'),
    ).toBe(true);
  });

  describe('fetch', () => {
    const NOW = '2026-12-13T03:00:00.000Z';
    const EMAILS_URL = `${LISTS}/2026/2026-unofficial-general-candidates-us-senate-emails-0727.pdf`;
    const UNOFFICIAL_URL = `${LISTS}/2026/2026-unofficial-general-candidates-us-senate-0612.pdf`;
    const TOO_OLD_URL = `${LISTS}/2024/2024-official-general-candidates-us-senate.pdf`;
    const INDEX = Buffer.from(
      [
        '<html><body><h1>2026 Election Year Information</h1>',
        '<a href="assets/pdf/election-results/2026/2026-official-general-candidates-us-senate.pdf">Official General Election Candidates: <strong>U.S. Senate</strong></a>',
        '<a href="assets/pdf/election-results/2026/2026-unofficial-general-candidates-us-senate-emails-0727.pdf">Unofficial General Election Candidates Email: U.S. Senate</a>',
        '<a href="assets/pdf/election-results/2026/2026-unofficial-general-candidates-us-senate-0612.pdf">Unofficial General Election Candidates: U.S. Senate</a>',
        '</body></html>',
      ].join('\n'),
    );
    type Refusal = Exclude<FetchResult, { kind: 'ok' }>;

    async function setup(opts: {
      now?: string;
      index?: Refusal;
      missingPages?: readonly string[];
      part?: Refusal;
      recorded?: readonly { url: string; label: string }[];
      gone?: readonly string[];
    }) {
      const bucket = memoryBucket();
      const capture = captureLogger();
      if (opts.recorded !== undefined) {
        await mergeParts(
          bucket,
          'nj-sos',
          opts.recorded.map((part) => ({ ...part, seenAt: '2026-06-10T00:00:00.000Z' })),
        );
      }
      const pdfs: Record<string, Uint8Array> = {
        [GENERAL_SENATE_URL]: await pdfOf([
          [
            'Candidates for US Senate',
            'JANE FIXTURE 123 Fixture St',
            'Testville, ZZ 00000',
            'Democratic',
            GENERAL_TITLE,
          ],
        ]),
        [PRIMARY_SENATE_URL]: await pdfOf([
          [
            'Candidates for US Senate',
            'JOHN FIXTURE 123 Fixture St',
            'Testville, ZZ 00000',
            'Republican',
            PRIMARY_TITLE,
          ],
        ]),
        [TOO_OLD_URL]: await pdfOf([['For GENERAL ELECTION 11/05/2024 Election']]),
      };
      const calls: { method: 'fetch' | 'download'; url: string; key: string | null }[] = [];
      const fetcher: Fetcher = {
        async fetch(req) {
          calls.push({ method: 'fetch', url: req.url, key: null });
          if (opts.index !== undefined) {
            return opts.index;
          }
          if (opts.missingPages?.includes(req.url) === true) {
            return { kind: 'error', status: 404, reason: 'http_status' };
          }
          const stored = await bucket.putBytes('cache/raw/fixture-index.html', INDEX, 'text/html');
          return {
            kind: 'ok',
            finalUrl: req.url,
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
      const now = opts.now ?? NOW;
      const adapter = createNjSos({ fetcher, clock: () => new Date(now) });
      const ctx = {
        run: filingsRunContext({ bucket, now, log: capture.log }),
        parse: njParseContext,
        previous: null,
      };
      return { bucket, calls, adapter, ctx, lines: capture.lines };
    }

    it('recorded parts outlive the index page', async () => {
      const { bucket, calls, adapter, ctx } = await setup({
        recorded: [
          {
            url: PRIMARY_SENATE_URL,
            label: `Official Primary Election Candidates: U.S. Senate; For PRIMARY ELECTION 06/02/2026 Election`,
          },
          {
            url: TOO_OLD_URL,
            label:
              'Official General Election Candidates: U.S. Senate; For GENERAL ELECTION 11/05/2024 Election',
          },
        ],
      });
      const snapshot = await adapter.fetch(ctx);
      expect(calls.map((call) => [call.method, call.url])).toEqual([
        ['fetch', njIndexUrl(2026)],
        ['download', GENERAL_SENATE_URL],
        ['download', PRIMARY_SENATE_URL],
      ]);
      expect(calls.filter((call) => call.method === 'download').map((call) => call.key)).toEqual([
        'raw/filings/NJ/2026-12-13/nj-sos/030001Z.pdf',
        'raw/filings/NJ/2026-12-13/nj-sos/030002Z.pdf',
      ]);
      expect(snapshot?.bodyKey).toBe('raw/filings/NJ/2026-12-13/nj-sos/030000Z.txt');
      const sidecar = FilingSidecarSchema.parse(
        JSON.parse(
          Buffer.from(
            (await bucket.getBytes('raw/filings/NJ/2026-12-13/nj-sos/030000Z.json')) ?? [],
          ).toString('utf8'),
        ),
      );
      expect(sidecar.parts).toEqual([GENERAL_SENATE_URL, PRIMARY_SENATE_URL]);
      const parts = await bucket.getJson(bucketKeys.filingsParts('nj-sos'), PartsFileSchema);
      // The linked part's label gains its list's title, so its election date outlives the page.
      expect(parts?.[GENERAL_SENATE_URL]?.label).toBe(
        'Official General Election Candidates: U.S. Senate; For GENERAL ELECTION 11/03/2026 Election',
      );
      const body = (await bucket.getBytes(snapshot?.bodyKey ?? '')) ?? new Uint8Array();
      const result = njSos.parse(body, njParseContext);
      expect(
        result.rows.map((filing) => [
          filing.row.name,
          filing.row.election_date,
          filing.electionKind,
        ]),
      ).toEqual([
        ['JANE FIXTURE', '2026-11-03', 'general'],
        ['JOHN FIXTURE', '2026-06-02', 'primary'],
      ]);
      expect(result.errors).toBe(0);
    });

    it("falls back to last year's page while this year's is not published", async () => {
      const { calls, adapter, ctx } = await setup({
        now: '2027-01-05T03:00:00.000Z',
        missingPages: [njIndexUrl(2027)],
      });
      await adapter.fetch(ctx);
      expect(calls.filter((call) => call.method === 'fetch').map((call) => call.url)).toEqual([
        njIndexUrl(2027),
        njIndexUrl(2026),
      ]);
    });

    it('a gone part is dropped', async () => {
      const { bucket, adapter, ctx, lines } = await setup({
        recorded: [
          {
            url: PRIMARY_SENATE_URL,
            label:
              'Official Primary Election Candidates: U.S. Senate; For PRIMARY ELECTION 06/02/2026 Election',
          },
        ],
        gone: [PRIMARY_SENATE_URL],
      });
      const snapshot = await adapter.fetch(ctx);
      const body = Buffer.from((await bucket.getBytes(snapshot?.bodyKey ?? '')) ?? []).toString(
        'utf8',
      );
      expect(body.includes(PRIMARY_SENATE_URL)).toBe(false);
      const gone = lines.filter((line) => line.parsed['event'] === 'part_gone');
      expect(gone).toHaveLength(1);
      const fields = Object.keys(gone[0]?.parsed ?? {}).filter(
        (key) => !['time', 'level', 'service', 'event'].includes(key),
      );
      expect(fields).toEqual(['partUrl']);
      // The logger writes the URL with its long last segment made opaque.
      expect(gone[0]?.parsed['partUrl']).toBe(`${LISTS}/2026/[opaque].pdf`);
    });

    it('the list with emails is never requested', async () => {
      const { calls, adapter, ctx } = await setup({
        // A recorded part the Division labels unofficial is not requested either.
        recorded: [
          {
            url: EMAILS_URL,
            label:
              'Unofficial General Election Candidates Email: U.S. Senate; For GENERAL ELECTION 11/03/2026 Election',
          },
        ],
      });
      await adapter.fetch(ctx);
      expect(calls.map((call) => call.url)).toEqual([njIndexUrl(2026), GENERAL_SENATE_URL]);
      expect(calls.some((call) => call.url === EMAILS_URL || call.url === UNOFFICIAL_URL)).toBe(
        false,
      );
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
  });
});
