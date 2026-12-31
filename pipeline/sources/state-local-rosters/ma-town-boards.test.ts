import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { FetchRequest, Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { mergeRosterHolders } from '../../stages/s09-local.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import type { CivicDataLead, CivicDataPostSummary } from '../civic-data.ts';
import {
  MA_COTUIT_ANNUAL_ELECTION_RESULTS_URL,
  MA_TOWN_BOARDS,
  MA_TOWN_ELECTED_OFFICERS_PAGES,
  candidateTownPageUrls,
  compareCivicDataPostsWithMaTemplate,
  extractInlinePrintedTermEnd,
  extractTownPageDocument,
  isMaTermExpired,
  isMaTownPageOlderThanElection,
  isOfficialMaTownUrl,
  loadMaMunicipalTemplate,
  parseCotuitAnnualElectionResults,
  parseTermEndCell,
  readMaTownBoards,
  readMaTownBoardsDetailed,
  verifyLeadOnTownPage,
} from './ma-town-boards.ts';
import { rowCarriesContact } from './types.ts';

const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), '__fixtures__', 'ma-town-boards');

const DAY = '2026-12-27';

function makeLead(overrides: Partial<CivicDataLead> = {}): CivicDataLead {
  return {
    membershipId: 'abington-ma-planning-board-member-bruce-hughes',
    state: 'MA',
    tier: 'municipal',
    jurisdictionId: 'ocd-jurisdiction/country:us/state:ma/place:abington/government',
    jurisdictionName: 'Town of Abington',
    municipalityName: 'Abington',
    unitKind: 'town',
    organizationId: 'ocd-organization/3d57277c-8c83-52d6-8803-563a69aa1ef5',
    organizationName: 'Planning Board',
    postId: 'abington-ma/planning-board-member',
    postTitle: 'Planning Board Member',
    postSeats: 5,
    personId: 'ocd-person/3fe68bd9-55e6-52cc-afd7-173b19ea20ad',
    personName: 'Bruce Hughes',
    role: 'Planning Board Member',
    seat: null,
    howSeated: 'elected',
    termStart: '2025',
    termEnd: '2028',
    termEndYear: 2028,
    termEndSource: 'printed',
    termEndDerived: false,
    jurisdictionWebsite: 'https://www.abingtonma.gov/',
    officialsDirectoryUrl: 'https://www.abingtonma.gov/page/town-clerk',
    sourceUrls: ['https://www.abingtonma.gov/page/planning-board'],
    retrievedOn: '2026-09-20',
    ...overrides,
  };
}

type MockStreamReply =
  | { readonly kind: 'ok'; readonly body: string | Uint8Array; readonly contentType?: string }
  | { readonly kind: 'challenge'; readonly status: number }
  | { readonly kind: 'blocked_host' }
  | { readonly kind: 'daily_cap' }
  | { readonly kind: 'error'; readonly status: number };

function mockContext(routes: Readonly<Record<string, MockStreamReply>>): {
  ctx: RunContext;
  requests: FetchRequest[];
  fetchSpy: ReturnType<typeof vi.fn>;
  downloadSpy: ReturnType<typeof vi.fn>;
  bucketPutSpy: ReturnType<typeof vi.fn>;
} {
  const requests: FetchRequest[] = [];
  const fetchSpy = vi.fn();
  const downloadSpy = vi.fn();
  const bucketPutSpy = vi.fn();
  const fetcher: Fetcher = {
    fetch: fetchSpy,
    download: downloadSpy,
    stream: async (req, consume): Promise<StreamResult> => {
      requests.push(req);
      const reply = routes[req.url];
      if (reply === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      if (reply.kind === 'challenge') {
        return { kind: 'challenge', status: reply.status };
      }
      if (reply.kind === 'blocked_host') {
        return { kind: 'disallowed', reason: 'blocked_host' };
      }
      if (reply.kind === 'daily_cap') {
        return { kind: 'disallowed', reason: 'daily_cap' };
      }
      if (reply.kind === 'error') {
        return { kind: 'error', status: reply.status, reason: 'http_status' };
      }
      const buf =
        typeof reply.body === 'string' ? Buffer.from(reply.body, 'utf8') : Buffer.from(reply.body);
      const meta: StreamMeta = {
        status: 200,
        contentType: reply.contentType ?? 'text/html; charset=utf-8',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: buf.byteLength,
      };
      const outcome = await consume(Readable.from([buf]), meta);
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: buf.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
  const ctx = {
    runId: 'test-run',
    today: DAY,
    now: new Date('2026-12-27T12:00:00Z'),
    fetcher,
    bucket: { put: bucketPutSpy, getBytes: vi.fn() },
    log: {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    },
  } as unknown as RunContext;
  return { ctx, requests, fetchSpy, downloadSpy, bucketPutSpy };
}

describe('official Massachusetts town URL guard', () => {
  it('accepts official town hosts and rejects news, charter libraries, wikis, and state portals', () => {
    expect(
      isOfficialMaTownUrl('https://www.abingtonma.gov/page/planning-board', {
        municipalityName: 'Abington',
        jurisdictionWebsite: 'https://www.abingtonma.gov/',
      }),
    ).toBe(true);
    expect(
      isOfficialMaTownUrl('https://www.sherbornma.org/assessors', {
        municipalityName: 'Sherborn',
        jurisdictionWebsite: 'https://www.sherbornma.org/',
      }),
    ).toBe(true);
    expect(
      isOfficialMaTownUrl('https://www.agawam.ma.us/190/City-Council', {
        municipalityName: 'Agawam',
      }),
    ).toBe(true);

    for (const nonTown of [
      'https://www.southshore.news/p/2026-unofficial-abington-town-election',
      'https://ecode360.com/34424196',
      'https://library.municode.com/ma/chelsea/codes/code_of_ordinances',
      'https://malegislature.gov/Laws/SessionLaws/Acts/2021/Chapter46',
      'https://api.ocpf.us/filers/listings/C',
      'https://www.mass.gov/orgs/division-of-local-services',
      'https://en.wikipedia.org/wiki/Abington,_Massachusetts',
      'https://www.facebook.com/TownOfAbington',
    ]) {
      expect(
        isOfficialMaTownUrl(nonTown, {
          municipalityName: 'Abington',
          jurisdictionWebsite: 'https://www.abingtonma.gov/',
        }),
        nonTown,
      ).toBe(false);
    }
  });

  it('orders candidate official town URLs while dropping third-party links', () => {
    const lead = makeLead({
      sourceUrls: [
        'https://ecode360.com/34424196',
        'https://www.abingtonma.gov/page/planning-board',
      ],
      officialsDirectoryUrl: 'https://www.abingtonma.gov/page/town-clerk',
    });
    expect(candidateTownPageUrls(lead)).toEqual([
      'https://www.abingtonma.gov/page/planning-board',
      'https://www.abingtonma.gov/page/town-clerk',
    ]);
  });
});

describe('town-page verification, term-end provenance, and non-incumbent guards', () => {
  it('proves a name standing beside its post on the town own page and captures printed term end', async () => {
    const html = `<!doctype html><html><head><title>Planning Board - Town of Abington</title></head><body>
      <h1>Planning Board</h1>
      <ul>
        <li>Bruce Hughes, Chair - Term Expires 2028 - bruce.home@example.org - 781-555-0192 - 14 Maple Ave</li>
        <li>Jeff Rangel, Vice Chair - Term Expires 2029</li>
      </ul>
    </body></html>`;
    const doc = await extractTownPageDocument(
      Buffer.from(html, 'utf8'),
      'text/html',
      'https://www.abingtonma.gov/page/planning-board',
    );
    expect(doc.kind).toBe('text');
    if (doc.kind !== 'text') return;

    const lead = makeLead({
      termEnd: '2028',
      termEndYear: 2028,
      termEndSource: 'printed',
      termEndDerived: false,
    });
    const outcome = verifyLeadOnTownPage(lead, doc, {
      verifiedUrl: 'https://www.abingtonma.gov/page/planning-board',
      readOn: DAY,
    });
    expect(outcome.kind).toBe('verified');
    if (outcome.kind !== 'verified') return;

    expect(outcome.entry.termEndYear).toBe(2028);
    expect(outcome.entry.termEndProvenance).toBe('printed_on_page');
    expect(outcome.entry.termEndInferred).toBe(false);
    expect(outcome.entry.row.termEnd).toBe('2028');
    expect(outcome.entry.row.sourceUrl).toBe('https://www.abingtonma.gov/page/planning-board');
    expect(outcome.entry.row.quote).toContain('term end 2028 printed on town page');
    expect(rowCarriesContact(outcome.entry.row)).toBe(false);
    expect(JSON.stringify(outcome.entry.row)).not.toMatch(/example\.org|781-555|Maple Ave/iu);
  });

  it('marks election-cycle-derived term ends as inferred when not printed on the town page', async () => {
    const html = `<!doctype html><html><head><title>Town Moderator - Town of Abington</title></head><body>
      <h1>Town Moderator</h1>
      <p>Current Town Moderator: Shawn P. Reilly</p>
      <p>Presides over Annual and Special Town Meetings in Abington, Massachusetts.</p>
    </body></html>`;
    const doc = await extractTownPageDocument(
      Buffer.from(html, 'utf8'),
      'text/html',
      'https://www.abingtonma.gov/page/moderator',
    );
    expect(doc.kind).toBe('text');
    if (doc.kind !== 'text') return;

    const lead = makeLead({
      organizationName: 'Moderator',
      postId: 'abington-ma/moderator',
      postTitle: 'Town Moderator',
      postSeats: 1,
      personName: 'Shawn P. Reilly',
      role: 'Town Moderator',
      termEnd: '2029',
      termEndYear: 2029,
      termEndSource: 'derived',
      termEndDerived: true,
    });
    const outcome = verifyLeadOnTownPage(lead, doc, {
      verifiedUrl: 'https://www.abingtonma.gov/page/moderator',
      readOn: DAY,
    });
    expect(outcome.kind).toBe('verified');
    if (outcome.kind !== 'verified') return;

    expect(outcome.entry.termEndYear).toBe(2029);
    expect(outcome.entry.termEndProvenance).toBe('derived_from_cycle');
    expect(outcome.entry.termEndInferred).toBe(true);
    expect(outcome.entry.row.termEnd).toBe('2029');
    expect(outcome.entry.row.quote).toContain('term end 2029 inferred from election cycle');
  });

  it('prevents cross-board false positives on multi-board Elected Officials pages', async () => {
    const html = `<!doctype html><html><head><title>Elected Officials</title></head><body>
      <h1>Elected Officials</h1>
      <h2>Board of Assessors</h2>
      <p>Alice Turner (2028)</p>
      <h2>Board of Health</h2>
      <p>Robert Vance (2027)</p>
    </body></html>`;
    const doc = await extractTownPageDocument(
      Buffer.from(html, 'utf8'),
      'text/html',
      'https://www.actonma.gov/elected-officials',
    );
    expect(doc.kind).toBe('text');
    if (doc.kind !== 'text') return;

    const correctLead = makeLead({
      municipalityName: 'Acton',
      organizationName: 'Board of Assessors',
      postTitle: 'Assessor',
      personName: 'Alice Turner',
      role: 'Assessor',
      termEnd: '2028',
      termEndYear: 2028,
    });
    const wrongBoardLead = makeLead({
      municipalityName: 'Acton',
      organizationName: 'Board of Assessors',
      postTitle: 'Assessor',
      personName: 'Robert Vance',
      role: 'Assessor',
      termEnd: '2027',
      termEndYear: 2027,
    });

    expect(
      verifyLeadOnTownPage(correctLead, doc, {
        verifiedUrl: 'https://www.actonma.gov/elected-officials',
        readOn: DAY,
      }).kind,
    ).toBe('verified');

    expect(
      verifyLeadOnTownPage(wrongBoardLead, doc, {
        verifiedUrl: 'https://www.actonma.gov/elected-officials',
        readOn: DAY,
      }),
    ).toEqual({ kind: 'rejected', reason: 'not_found_on_page' });
  });

  it('rejects former members, in-memoriam mentions, candidates, and expired terms', async () => {
    const html = `<!doctype html><html><head><title>Planning Board</title></head><body>
      <h1>Planning Board</h1>
      <p>Former Planning Board member: Carl Sample served from 2015 to 2023.</p>
      <p>In memory of Helen Brooks, Planning Board trustee.</p>
      <p>Candidate for Planning Board: Dana Mills.</p>
      <p>Active member: Nora Fields (Term Expires 2024)</p>
    </body></html>`;
    const doc = await extractTownPageDocument(
      Buffer.from(html, 'utf8'),
      'text/html',
      'https://www.abingtonma.gov/page/planning-board',
    );
    expect(doc.kind).toBe('text');
    if (doc.kind !== 'text') return;

    for (const name of ['Carl Sample', 'Helen Brooks', 'Dana Mills']) {
      const outcome = verifyLeadOnTownPage(
        makeLead({ personName: name, termEnd: '2028', termEndYear: 2028 }),
        doc,
        { verifiedUrl: 'https://www.abingtonma.gov/page/planning-board', readOn: DAY },
      );
      expect(outcome, name).toEqual({ kind: 'rejected', reason: 'past_or_former' });
    }

    const expiredOutcome = verifyLeadOnTownPage(
      makeLead({ personName: 'Nora Fields', termEnd: '2024', termEndYear: 2024 }),
      doc,
      { verifiedUrl: 'https://www.abingtonma.gov/page/planning-board', readOn: DAY },
    );
    expect(expiredOutcome).toEqual({ kind: 'rejected', reason: 'expired_term' });
  });

  it('classifies scanned PDFs and JS-only script shells without guessing', async () => {
    const fakeScannedPdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF', 'utf8');
    const scanDoc = await extractTownPageDocument(
      fakeScannedPdf,
      'application/pdf',
      'https://www.actonma.gov/DocumentCenter/View/99/Roster.pdf',
    );
    expect(scanDoc.kind).toBe('scan_pdf');

    const spaHtml = `<!doctype html><html><head><title>Town Portal</title></head><body>
      <div id="root"></div>
      <noscript>Please enable JavaScript to view elected officials.</noscript>
      <script src="/bundle.js"></script>
    </body></html>`;
    const shellDoc = await extractTownPageDocument(
      Buffer.from(spaHtml, 'utf8'),
      'text/html',
      'https://www.actonma.gov/boards',
    );
    expect(shellDoc.kind).toBe('script_shell');
  });
});

describe('readMaTownBoardsDetailed end-to-end guards and diagnostics', () => {
  it('streams town pages in memory, publishes only verified elected leads, and records scans and refused hosts', async () => {
    const verifiedHtml = `<!doctype html><html><head><title>Board of Assessors - Town of Abington</title></head><body>
      <h1>Board of Assessors</h1>
      <p>The Town of Abington elects three assessors to staggered three-year terms.</p>
      <table>
        <tr><td>Bruce Hughes</td><td>Chair</td><td>Term Expires 2028</td><td>bruce@private.example</td><td>781-555-0101</td></tr>
        <tr><td>Jeff Rangel</td><td>Member</td><td>Term Expires 2029</td><td>12 Oak St, Abington, MA</td></tr>
      </table>
    </body></html>`;

    const moderatorHtml = `<!doctype html><html><head><title>Town Moderator - Town of Abington</title></head><body>
      <h1>Town Moderator</h1>
      <p>The Town Moderator presides over annual town meeting and special town meetings.</p>
      <p>Town Moderator: Shawn P. Reilly</p>
    </body></html>`;

    const spaHtml = `<!doctype html><html><head><title>Health Board</title></head><body>
      <div id="app"></div><script src="/app.js"></script>
    </body></html>`;

    const scanPdf = Buffer.from('%PDF-1.4\n%%EOF', 'utf8');

    const leads: CivicDataLead[] = [
      // 1. Verified on page with printed term end
      makeLead({
        membershipId: 'm1',
        organizationName: 'Board of Assessors',
        postId: 'abington-ma/assessor',
        postTitle: 'Assessor',
        postSeats: 3,
        personName: 'Bruce Hughes',
        role: 'Assessor',
        termEnd: '2028',
        termEndYear: 2028,
        termEndSource: 'printed',
        termEndDerived: false,
        sourceUrls: ['https://www.abingtonma.gov/assessors'],
        officialsDirectoryUrl: null,
      }),
      // 2. Verified on page with derived term end
      makeLead({
        membershipId: 'm2',
        organizationName: 'Moderator',
        postId: 'abington-ma/moderator',
        postTitle: 'Town Moderator',
        postSeats: 1,
        personName: 'Shawn P. Reilly',
        role: 'Town Moderator',
        termEnd: '2029',
        termEndYear: 2029,
        termEndSource: 'derived',
        termEndDerived: true,
        sourceUrls: ['https://www.abingtonma.gov/moderator'],
        officialsDirectoryUrl: null,
      }),
      // 3. Refused host (403 challenge) -> MUST NOT publish, MUST record in refused & diagnostics
      makeLead({
        membershipId: 'm3',
        municipalityName: 'Acton',
        organizationName: 'Planning Board',
        postTitle: 'Planning Board Member',
        personName: 'Patricia Chen',
        jurisdictionWebsite: 'https://www.actonma.gov/',
        officialsDirectoryUrl: null,
        sourceUrls: ['https://www.actonma.gov/planning'],
      }),
      // 4. Scanned PDF -> MUST NOT publish, MUST record in pagesScanPdf & unreadLines
      makeLead({
        membershipId: 'm4',
        municipalityName: 'Sherborn',
        organizationName: 'Library Trustees',
        postTitle: 'Library Trustee',
        personName: 'David Park',
        jurisdictionWebsite: 'https://www.sherbornma.org/',
        officialsDirectoryUrl: null,
        sourceUrls: ['https://www.sherbornma.org/DocumentCenter/View/10/Trustees.pdf'],
      }),
      // 5. JS-only script shell -> MUST NOT publish, MUST record in pagesScriptShell
      makeLead({
        membershipId: 'm5',
        municipalityName: 'Millbury',
        organizationName: 'Board of Health',
        postTitle: 'Board of Health Member',
        personName: 'Elena Gomez',
        jurisdictionWebsite: 'https://www.millburyma.gov/',
        officialsDirectoryUrl: null,
        sourceUrls: ['https://www.millburyma.gov/health'],
      }),
      // 6. Appointed member -> MUST NOT publish or fetch
      makeLead({
        membershipId: 'm6',
        municipalityName: 'Abington',
        organizationName: 'Finance Committee',
        postTitle: 'Finance Committee Member',
        personName: 'Mark Stone',
        howSeated: 'appointed',
        sourceUrls: ['https://www.abingtonma.gov/finance-never-fetched'],
        officialsDirectoryUrl: null,
      }),
      // 7. Unknown selection mode -> MUST NOT publish or fetch
      makeLead({
        membershipId: 'm7',
        municipalityName: 'Abington',
        organizationName: 'Conservation Commission',
        postTitle: 'Conservation Member',
        personName: 'Claire Bell',
        howSeated: null,
        sourceUrls: ['https://www.abingtonma.gov/conservation-never-fetched'],
        officialsDirectoryUrl: null,
      }),
      // 8. Only third-party news URL (no official town page) -> MUST NOT publish
      makeLead({
        membershipId: 'm8',
        municipalityName: 'Abington',
        organizationName: 'Constable',
        postTitle: 'Constable',
        personName: 'Samuel Ortiz',
        jurisdictionWebsite: 'https://www.abingtonma.gov/',
        officialsDirectoryUrl: null,
        sourceUrls: ['https://www.southshore.news/p/abington-results'],
      }),
      // 9. Name absent from live town page -> MUST NOT publish from archive alone
      makeLead({
        membershipId: 'm9',
        organizationName: 'Board of Assessors',
        postTitle: 'Assessor',
        personName: 'Ghost Member',
        sourceUrls: ['https://www.abingtonma.gov/assessors'],
        officialsDirectoryUrl: null,
      }),
    ];

    const { ctx, requests, fetchSpy, downloadSpy, bucketPutSpy } = mockContext({
      'https://www.abingtonma.gov/assessors': { kind: 'ok', body: verifiedHtml },
      'https://www.abingtonma.gov/moderator': { kind: 'ok', body: moderatorHtml },
      'https://www.actonma.gov/planning': { kind: 'challenge', status: 403 },
      'https://www.sherbornma.org/DocumentCenter/View/10/Trustees.pdf': {
        kind: 'ok',
        body: scanPdf,
        contentType: 'application/pdf',
      },
      'https://www.millburyma.gov/health': { kind: 'ok', body: spaHtml },
    });

    const result = await readMaTownBoardsDetailed(ctx, { leads });

    // Strict zero-persistence streaming guard on town pages
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(downloadSpy).not.toHaveBeenCalled();
    expect(bucketPutSpy).not.toHaveBeenCalled();
    expect(requests.every((r) => r.transientStream === true && r.class === 'crawl')).toBe(true);
    // Appointed and unknown-selection URLs were never fetched
    expect(requests.map((r) => r.url)).not.toContain(
      'https://www.abingtonma.gov/finance-never-fetched',
    );
    expect(requests.map((r) => r.url)).not.toContain(
      'https://www.abingtonma.gov/conservation-never-fetched',
    );
    // Each unique town page fetched only once (m1 and m9 share /assessors)
    expect(requests.filter((r) => r.url === 'https://www.abingtonma.gov/assessors')).toHaveLength(
      1,
    );

    expect(result.read.kind).toBe('ok');
    if (result.read.kind !== 'ok') return;

    // Only the 2 verified elected holders are published
    expect(result.read.directory).toBe(MA_TOWN_BOARDS.key);
    expect(result.read.rows).toHaveLength(2);
    expect(result.read.rows.map((r) => r.holder?.full)).toEqual([
      'Bruce Hughes',
      'Shawn P. Reilly',
    ]);
    expect(result.read.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(result.read.counts.droppedContact).toBe(0);

    // Structured diagnostics record scans, script shells, refused hosts, and provenance counts
    expect(result.diagnostics.totalLeads).toBe(9);
    expect(result.diagnostics.eligibleElectedLeads).toBe(6);
    expect(result.diagnostics.verifiedCount).toBe(2);
    expect(result.diagnostics.verifiedWithTermEnd).toBe(2);
    expect(result.diagnostics.verifiedWithPrintedTermEnd).toBe(1);
    expect(result.diagnostics.verifiedWithDerivedTermEnd).toBe(1);
    expect(result.diagnostics.pagesRefused).toEqual(['https://www.actonma.gov/planning']);
    expect(result.diagnostics.pagesScanPdf).toEqual([
      'https://www.sherbornma.org/DocumentCenter/View/10/Trustees.pdf',
    ]);
    expect(result.diagnostics.pagesScriptShell).toEqual(['https://www.millburyma.gov/health']);
    expect(result.diagnostics.unverifiedByReason).toMatchObject({
      refused_host: 1,
      scan_pdf: 1,
      script_shell: 1,
      not_elected: 1,
      unknown_selection: 1,
      no_official_page: 1,
      not_found_on_page: 1,
    });

    // DirectoryRead also carries refused URLs and concise non-PII skip summary lines
    expect(result.read.refused).toEqual(['https://www.actonma.gov/planning']);
    expect(result.read.unreadLines).toEqual([
      'refused_host | Acton | Planning Board Member | https://www.actonma.gov/planning (1 lead)',
      'scan_pdf | Sherborn | Library Trustee | https://www.sherbornma.org/DocumentCenter/View/10/Trustees.pdf (1 lead)',
      'script_shell | Millbury | Board of Health Member | https://www.millburyma.gov/health (1 lead)',
    ]);

    // Convenience wrapper returns the same DirectoryRead
    const readOnly = await readMaTownBoards(ctx, { leads });
    expect(readOnly.kind).toBe('ok');
    if (readOnly.kind === 'ok') {
      expect(readOnly.rows).toHaveLength(2);
    }
  });
});

describe('Massachusetts municipal template comparison helper', () => {
  it('compares archive posts against real data/templates/ma/municipal.yaml and flags unknown/appointed modes', async () => {
    const templateSpecs = await loadMaMunicipalTemplate();
    expect(templateSpecs.length).toBeGreaterThan(10);

    const posts: CivicDataPostSummary[] = [
      {
        state: 'MA',
        tier: 'municipal',
        jurisdictionId: 'ocd-jurisdiction/country:us/state:ma/place:abington/government',
        jurisdictionName: 'Town of Abington',
        municipalityName: 'Abington',
        unitKind: 'town',
        organizationId: 'org-clerk',
        organizationName: 'Town Clerk',
        postId: 'abington-ma/town-clerk',
        postTitle: 'Town Clerk',
        seats: 1,
        membershipCount: 1,
        selectionMode: 'elected',
        sourceUrls: ['https://www.abingtonma.gov/clerk'],
      },
      {
        state: 'MA',
        tier: 'municipal',
        jurisdictionId: 'ocd-jurisdiction/country:us/state:ma/place:abington/government',
        jurisdictionName: 'Town of Abington',
        municipalityName: 'Abington',
        unitKind: 'town',
        organizationId: 'org-sb',
        organizationName: 'Select Board',
        postId: 'abington-ma/select-board',
        postTitle: 'Select Board Member',
        seats: 5,
        membershipCount: 5,
        selectionMode: 'elected',
        sourceUrls: ['https://www.abingtonma.gov/select-board'],
      },
      {
        state: 'MA',
        tier: 'municipal',
        jurisdictionId: 'ocd-jurisdiction/country:us/state:ma/place:abington/government',
        jurisdictionName: 'Town of Abington',
        municipalityName: 'Abington',
        unitKind: 'town',
        organizationId: 'org-mod',
        organizationName: 'Moderator',
        postId: 'abington-ma/moderator',
        postTitle: 'Town Moderator',
        seats: 2,
        membershipCount: 2,
        selectionMode: 'elected',
        sourceUrls: ['https://www.abingtonma.gov/moderator'],
      },
      {
        state: 'MA',
        tier: 'municipal',
        jurisdictionId: 'ocd-jurisdiction/country:us/state:ma/place:abington/government',
        jurisdictionName: 'Town of Abington',
        municipalityName: 'Abington',
        unitKind: 'town',
        organizationId: 'org-fence',
        organizationName: 'Fence Viewer',
        postId: 'abington-ma/fence-viewer',
        postTitle: 'Fence Viewer',
        seats: 2,
        membershipCount: 2,
        selectionMode: 'elected',
        sourceUrls: ['https://www.abingtonma.gov/elected-officials'],
      },
      {
        state: 'MA',
        tier: 'municipal',
        jurisdictionId: 'ocd-jurisdiction/country:us/state:ma/place:abington/government',
        jurisdictionName: 'Town of Abington',
        municipalityName: 'Abington',
        unitKind: 'town',
        organizationId: 'org-assessors',
        organizationName: 'Board of Assessors',
        postId: 'abington-ma/assessor',
        postTitle: 'Assessor',
        seats: 3,
        membershipCount: 3,
        selectionMode: 'elected',
        sourceUrls: ['https://www.abingtonma.gov/assessors'],
      },
      {
        state: 'MA',
        tier: 'municipal',
        jurisdictionId: 'ocd-jurisdiction/country:us/state:ma/place:boston/government',
        jurisdictionName: 'City of Boston',
        municipalityName: 'Boston',
        unitKind: 'city',
        organizationId: 'org-boston-council',
        organizationName: 'City Council',
        postId: 'boston-ma/city-council',
        postTitle: 'City Council Member',
        seats: 13,
        membershipCount: 13,
        selectionMode: 'elected',
        sourceUrls: ['https://www.boston.gov/departments/city-council'],
      },
      {
        state: 'MA',
        tier: 'municipal',
        jurisdictionId: 'ocd-jurisdiction/country:us/state:ma/place:abington/government',
        jurisdictionName: 'Town of Abington',
        municipalityName: 'Abington',
        unitKind: 'town',
        organizationId: 'org-lib',
        organizationName: 'Library Trustees',
        postId: 'abington-ma/library-trustee',
        postTitle: 'Library Trustee',
        seats: 6,
        membershipCount: 0,
        selectionMode: 'unknown',
        sourceUrls: ['https://ecode360.com/34424196'],
      },
      {
        state: 'MA',
        tier: 'municipal',
        jurisdictionId: 'ocd-jurisdiction/country:us/state:ma/place:abington/government',
        jurisdictionName: 'Town of Abington',
        municipalityName: 'Abington',
        unitKind: 'town',
        organizationId: 'org-fin',
        organizationName: 'Finance Committee',
        postId: 'abington-ma/finance-committee',
        postTitle: 'Finance Committee Member',
        seats: 9,
        membershipCount: 9,
        selectionMode: 'appointed',
        sourceUrls: ['https://www.abingtonma.gov/finance'],
      },
    ];

    const report = compareCivicDataPostsWithMaTemplate(posts, templateSpecs);
    expect(report.totalPosts).toBe(8);
    expect(report.electedPosts).toBe(6);
    expect(report.unknownSelectionPosts).toBe(1);
    expect(report.appointedPosts).toBe(1);
    expect(report.matchesTemplate).toBe(2); // Abington Town Clerk (1) + Boston City Council (13)
    expect(report.templateSeatCountUnset).toBe(2); // Abington Select Board + Abington Board of Assessors
    expect(report.seatCountDiffers).toBe(1); // Abington Moderator (template 1 vs 2)
    expect(report.missingFromTemplate).toBe(1); // Abington Fence Viewer

    expect(report.flaggedUnknownOrAppointed).toHaveLength(2);
    expect(report.flaggedUnknownOrAppointed.every((row) => !row.safeToAssumeElected)).toBe(true);
    expect(report.flaggedUnknownOrAppointed.map((r) => r.status)).toEqual([
      'unknown_selection_mode',
      'appointed_excluded',
    ]);
  });

  it('qualifies bare Commissioner/Trustee posts, omits bodySize on non-governing boards, and treats ma-town-boards as fallback-only in mergeRosterHolders', async () => {
    const html = `<!doctype html><html><head><title>Elected Town Boards</title></head><body>
      <h1>Elected Town Boards</h1>
      <h2>Park Commission</h2>
      <p>Sam Rivers, Commissioner (Term Expires 2028)</p>
      <h2>Select Board</h2>
      <p>Nora Hill, Select Board Member (Term Expires 2028)</p>
    </body></html>`;
    const doc = await extractTownPageDocument(
      Buffer.from(html, 'utf8'),
      'text/html',
      'https://www.abingtonma.gov/boards',
    );
    expect(doc.kind).toBe('text');
    if (doc.kind !== 'text') return;

    const parkLead = makeLead({
      organizationName: 'Park Commission',
      postId: 'abington-ma/park-commissioner',
      postTitle: 'Commissioner',
      postSeats: 3,
      personName: 'Sam Rivers',
      role: 'Commissioner',
      termEnd: '2028',
      termEndYear: 2028,
    });
    const parkVerified = verifyLeadOnTownPage(parkLead, doc, {
      verifiedUrl: 'https://www.abingtonma.gov/boards',
      readOn: DAY,
    });
    expect(parkVerified.kind).toBe('verified');
    if (parkVerified.kind === 'verified') {
      expect(parkVerified.entry.row.officeTitle).toBe('Park Commission Commissioner');
      expect(parkVerified.entry.row.bodyName).toBe('Park Commission');
      expect(parkVerified.entry.row.bodySize).toBeNull();
    }

    const selectLead = makeLead({
      organizationName: 'Select Board',
      postId: 'abington-ma/select-board',
      postTitle: 'Select Board Member',
      postSeats: 5,
      personName: 'Nora Hill',
      role: 'Select Board Member',
      termEnd: '2028',
      termEndYear: 2028,
    });
    const selectVerified = verifyLeadOnTownPage(selectLead, doc, {
      verifiedUrl: 'https://www.abingtonma.gov/boards',
      readOn: DAY,
    });
    expect(selectVerified.kind).toBe('verified');
    if (selectVerified.kind === 'verified') {
      expect(selectVerified.entry.row.bodySize).toBe(5);
    }

    // Partial ma-town-boards list (3 names, newer date) must NEVER replace a full 5-member
    // Select Board read from the town's own page a week earlier.
    const officeKey = 'ma-abington-town-select-board';
    const makeHolding = (
      name: string,
      opts: { kind: 'body_page' | 'directory'; directory?: string; checkedAt: string; url: string },
    ) => {
      const [first = '', last = ''] = name.split(' ');
      return {
        officeKey,
        kind: opts.kind,
        ...(opts.directory === undefined ? {} : { directory: opts.directory }),
        name,
        first,
        middle: null,
        last,
        suffix: null,
        seatLabel: null,
        since: null,
        sinceProof: null,
        termEnd: null,
        termEndProof: null,
        website: null,
        proof: {
          source_url: opts.url,
          quote: `${name} | Select Board`,
          confidence: 'medium' as const,
          checked_at: opts.checkedAt,
        },
      };
    };

    const fullTownPage = ['Alice One', 'Bob Two', 'Cara Three', 'Dan Four', 'Eve Five'].map(
      (name) =>
        makeHolding(name, {
          kind: 'body_page',
          checkedAt: '2026-12-20T10:00:00.000Z',
          url: 'https://www.abingtonma.gov/select-board',
        }),
    );
    const partialMaTownBoards = ['Alice One', 'Bob Two', 'Frank New'].map((name) =>
      makeHolding(name, {
        kind: 'directory',
        directory: 'ma-town-boards',
        checkedAt: '2026-12-27T10:00:00.000Z',
        url: 'https://www.abingtonma.gov/elected-officials',
      }),
    );

    const merged = mergeRosterHolders({
      officeholders: [],
      people: [],
      holdings: [...fullTownPage, ...partialMaTownBoards],
      seats: new Map([[officeKey, 5]]),
      derived: [],
    });
    const sittingNames = merged.officeholders
      .map((row) => merged.people.find((p) => p.source_key === row.person_key)?.name)
      .sort();
    expect(sittingNames).toEqual(['Alice One', 'Bob Two', 'Cara Three', 'Dan Four', 'Eve Five']);
  });

  it('drops starred resigned library trustees and strips home addresses from elected-officer sheets', async () => {
    const html = `<!doctype html><html><head><title>Elected Officers</title></head><body>
      <h1>Town Elected Officers</h1>
      <h2>Public Library Trustees</h2>
      <p>Jordan Maple — 100 Synthetic Oak Lane — Term Expires 2028</p>
      <p>Casey Birch * — 200 Synthetic Pine Road — Term Expires 2027</p>
      <p>* Resigned May 2026</p>
    </body></html>`;
    const doc = await extractTownPageDocument(
      Buffer.from(html, 'utf8'),
      'text/html',
      'https://www.miltonma.gov/elected-officers',
    );
    expect(doc.kind).toBe('text');
    if (doc.kind !== 'text') return;

    const activeLead = makeLead({
      municipalityName: 'Milton',
      organizationName: 'Public Library Trustees',
      postId: 'milton-ma/library-trustee',
      postTitle: 'Public Library Trustee',
      role: 'Public Library Trustee',
      postSeats: 9,
      personName: 'Jordan Maple',
      termEnd: '2028',
      termEndYear: 2028,
    });
    const resignedLead = makeLead({
      municipalityName: 'Milton',
      organizationName: 'Public Library Trustees',
      postId: 'milton-ma/library-trustee',
      postTitle: 'Public Library Trustee',
      role: 'Public Library Trustee',
      postSeats: 9,
      personName: 'Casey Birch',
      termEnd: '2027',
      termEndYear: 2027,
    });

    const activeVerified = verifyLeadOnTownPage(activeLead, doc, {
      verifiedUrl: 'https://www.miltonma.gov/elected-officers',
      readOn: DAY,
    });
    expect(activeVerified.kind).toBe('verified');
    if (activeVerified.kind === 'verified') {
      expect(activeVerified.entry.row.holder?.full).toBe('Jordan Maple');
      expect(activeVerified.entry.row.quote).not.toContain('Synthetic Oak Lane');
    }

    const resignedVerified = verifyLeadOnTownPage(resignedLead, doc, {
      verifiedUrl: 'https://www.miltonma.gov/elected-officers',
      readOn: DAY,
    });
    expect(resignedVerified).toEqual({ kind: 'rejected', reason: 'past_or_former' });
  });
});

describe('printed term-end parsing, town-meeting rules, and real Massachusetts town page fixtures', () => {
  it('parses full dates, month-year, annual-town-election cues, and rejects invented dates', () => {
    expect(parseTermEndCell('05/31/2028')).toEqual({
      value: '2028-05-31',
      year: 2028,
      townMeetingCycle: false,
    });
    expect(parseTermEndCell('May 2029')).toEqual({
      value: '2029-05',
      year: 2029,
      townMeetingCycle: false,
    });
    expect(parseTermEndCell('2028')).toEqual({
      value: '2028',
      year: 2028,
      townMeetingCycle: false,
    });
    expect(parseTermEndCell('Annual Town Election 2028')).toEqual({
      value: '2028',
      year: 2028,
      townMeetingCycle: true,
    });
    expect(parseTermEndCell('Town Appointee')).toBeNull();

    expect(
      extractInlinePrintedTermEnd('Edward W. Castonguay, Clerk | Term: Annual Town Election 2028', {
        singleMemberLine: true,
      }),
    ).toEqual({
      value: '2028',
      year: 2028,
      townMeetingCycle: true,
    });
    expect(
      extractInlinePrintedTermEnd('Marc Dionne, Clerk 2027', { singleMemberLine: true }),
    ).toEqual({
      value: '2027',
      year: 2027,
      townMeetingCycle: false,
    });

    // Massachusetts town annual-election terms end June 30 and city terms end Dec 31, and under the
    // 1-year reader floor neither drops at parse time until a full year has elapsed.
    expect(isMaTermExpired('2026', '2027-06-30', { unitKind: 'town' })).toBe(false);
    expect(isMaTermExpired('2026', '2027-07-01', { unitKind: 'town' })).toBe(true);
    expect(isMaTermExpired('2026', '2027-12-31', { unitKind: 'city' })).toBe(false);
    expect(isMaTermExpired('2026', '2028-01-01', { unitKind: 'city' })).toBe(true);
    expect(
      isMaTermExpired('2026', '2027-07-01', { unitKind: 'city', townMeetingCycle: true }),
    ).toBe(true);
  });

  it('excludes Representative Town Meeting members before fetching any town page', async () => {
    const rtmLead = makeLead({
      membershipId: 'reading-rtm-1',
      municipalityName: 'Reading',
      organizationName: 'Town Meeting',
      postTitle: 'Representative Town Meeting Member',
      role: 'Representative Town Meeting Member',
      personName: 'Alex Sample',
      jurisdictionWebsite: 'https://www.readingma.gov/',
      sourceUrls: ['https://www.readingma.gov/rtm-never-fetched'],
      officialsDirectoryUrl: null,
    });
    const { ctx, requests } = mockContext({});
    const result = await readMaTownBoardsDetailed(ctx, { leads: [rtmLead] });
    expect(requests).toHaveLength(0);
    expect(result.diagnostics.verifiedCount).toBe(0);
    expect(result.diagnostics.unverifiedByReason.excluded_town_meeting).toBe(1);
  });

  it('verifies members and printed term-end years on real Acushnet elected officials fixture', async () => {
    const sample = await readSavedSample(join(FIXTURE_DIR, 'acushnet-elected-officials.html'));
    const doc = await extractTownPageDocument(
      sample.bytes,
      sample.meta.contentType,
      sample.meta.url,
    );
    expect(doc.kind).toBe('text');
    if (doc.kind !== 'text') return;

    const assessor = verifyLeadOnTownPage(
      makeLead({
        municipalityName: 'Acushnet',
        organizationName: 'Assessors',
        postTitle: 'Assessor',
        personName: 'Francis L. Mello',
        role: 'Assessor',
        termEnd: null,
        termEndYear: null,
        jurisdictionWebsite: 'https://www.acushnet.ma.us/',
        sourceUrls: [sample.meta.url],
      }),
      doc,
      { verifiedUrl: sample.meta.url, readOn: DAY },
    );
    expect(assessor.kind).toBe('verified');
    if (assessor.kind === 'verified') {
      expect(assessor.entry.row.termEnd).toBe('2027');
      expect(assessor.entry.termEndProvenance).toBe('printed_on_page');
      expect(rowCarriesContact(assessor.entry.row)).toBe(false);
    }

    // Governor's Appointee on the Housing Authority must be rejected as non-elected
    const appointee = verifyLeadOnTownPage(
      makeLead({
        municipalityName: 'Acushnet',
        organizationName: 'Housing Authority',
        postTitle: 'Housing Authority Member',
        personName: 'Robert Brown',
        role: 'Member',
        termEnd: null,
        termEndYear: null,
        jurisdictionWebsite: 'https://www.acushnet.ma.us/',
        sourceUrls: [sample.meta.url],
      }),
      doc,
      { verifiedUrl: sample.meta.url, readOn: DAY },
    );
    expect(appointee).toEqual({ kind: 'rejected', reason: 'past_or_former' });
  });

  it('verifies table-column printed term-end years on real Weston elected officials fixture', async () => {
    const sample = await readSavedSample(join(FIXTURE_DIR, 'weston-elected-officials.html'));
    const doc = await extractTownPageDocument(
      sample.bytes,
      sample.meta.contentType,
      sample.meta.url,
    );
    expect(doc.kind).toBe('text');
    if (doc.kind !== 'text') return;

    const assessor = verifyLeadOnTownPage(
      makeLead({
        municipalityName: 'Weston',
        organizationName: 'Board of Assessors',
        postTitle: 'Assessor',
        personName: 'John Hennessey',
        role: 'Assessor',
        termEnd: null,
        termEndYear: null,
        jurisdictionWebsite: 'https://www.westonma.gov/',
        sourceUrls: [sample.meta.url],
      }),
      doc,
      { verifiedUrl: sample.meta.url, readOn: DAY },
    );
    expect(assessor.kind).toBe('verified');
    if (assessor.kind === 'verified') {
      expect(assessor.entry.row.termEnd).toBe('2029');
      expect(assessor.entry.termEndProvenance).toBe('printed_on_page');
    }

    const otherAssessor = verifyLeadOnTownPage(
      makeLead({
        municipalityName: 'Weston',
        organizationName: 'Board of Assessors',
        postTitle: 'Assessor',
        personName: 'M. Dana Gould',
        role: 'Assessor',
        termEnd: null,
        termEndYear: null,
        jurisdictionWebsite: 'https://www.westonma.gov/',
        sourceUrls: [sample.meta.url],
      }),
      doc,
      { verifiedUrl: sample.meta.url, readOn: DAY },
    );
    expect(otherAssessor.kind).toBe('verified');
    if (otherAssessor.kind === 'verified') {
      expect(otherAssessor.entry.row.termEnd).toBe('2027');
      expect(otherAssessor.entry.termEndProvenance).toBe('printed_on_page');
    }
  });

  it('verifies multi-board tables and rejects appointees on real Falmouth fixture', async () => {
    const sample = await readSavedSample(join(FIXTURE_DIR, 'falmouth-elected-officials.html'));
    const doc = await extractTownPageDocument(
      sample.bytes,
      sample.meta.contentType,
      sample.meta.url,
    );
    expect(doc.kind).toBe('text');
    if (doc.kind !== 'text') return;

    const trustee = verifyLeadOnTownPage(
      makeLead({
        municipalityName: 'Falmouth',
        organizationName: 'Library Trustees',
        postTitle: 'Library Trustee',
        personName: 'Camille M Romano',
        role: 'Library Trustee',
        termEnd: null,
        termEndYear: null,
        jurisdictionWebsite: 'https://www.falmouthma.gov/',
        sourceUrls: [sample.meta.url],
      }),
      doc,
      { verifiedUrl: sample.meta.url, readOn: DAY },
    );
    expect(trustee.kind).toBe('verified');
    if (trustee.kind === 'verified') {
      expect(trustee.entry.row.termEnd).toBe('2029');
      expect(trustee.entry.termEndProvenance).toBe('printed_on_page');
    }

    const townAppointee = verifyLeadOnTownPage(
      makeLead({
        municipalityName: 'Falmouth',
        organizationName: 'Housing Authority',
        postTitle: 'Housing Authority Member',
        personName: 'Kathleen Haynes',
        role: 'Member',
        termEnd: null,
        termEndYear: null,
        jurisdictionWebsite: 'https://www.falmouthma.gov/',
        sourceUrls: [sample.meta.url],
      }),
      doc,
      { verifiedUrl: sample.meta.url, readOn: DAY },
    );
    expect(townAppointee).toEqual({ kind: 'rejected', reason: 'past_or_former' });
  });

  it('verifies list-item trailing term-end years on real Somerset fixture', async () => {
    const sample = await readSavedSample(join(FIXTURE_DIR, 'somerset-elected-officials.html'));
    const doc = await extractTownPageDocument(
      sample.bytes,
      sample.meta.contentType,
      sample.meta.url,
    );
    expect(doc.kind).toBe('text');
    if (doc.kind !== 'text') return;

    const assessor = verifyLeadOnTownPage(
      makeLead({
        municipalityName: 'Somerset',
        organizationName: 'Assessors',
        postTitle: 'Board of Assessors Member',
        personName: 'Donald Setters',
        role: 'Assessor',
        termEnd: null,
        termEndYear: null,
        jurisdictionWebsite: 'https://www.townofsomerset.org/',
        sourceUrls: [sample.meta.url],
      }),
      doc,
      { verifiedUrl: sample.meta.url, readOn: DAY },
    );
    expect(assessor.kind).toBe('verified');
    if (assessor.kind === 'verified') {
      expect(assessor.entry.row.termEnd).toBe('2028');
      expect(assessor.entry.termEndProvenance).toBe('printed_on_page');
    }

    const stateAppointed = verifyLeadOnTownPage(
      makeLead({
        municipalityName: 'Somerset',
        organizationName: 'Somerset Housing Authority',
        postTitle: 'Housing Authority Member',
        personName: 'Barry Sullivan',
        role: 'Member',
        termEnd: null,
        termEndYear: null,
        jurisdictionWebsite: 'https://www.townofsomerset.org/',
        sourceUrls: [sample.meta.url],
      }),
      doc,
      { verifiedUrl: sample.meta.url, readOn: DAY },
    );
    expect(stateAppointed).toEqual({ kind: 'rejected', reason: 'past_or_former' });
  });

  it('extracts exact full ISO dates from real Sudbury officials fixture', async () => {
    const sample = await readSavedSample(join(FIXTURE_DIR, 'sudbury-officials.html'));
    const doc = await extractTownPageDocument(
      sample.bytes,
      sample.meta.contentType,
      sample.meta.url,
    );
    expect(doc.kind).toBe('text');
    if (doc.kind !== 'text') return;

    const assessor = verifyLeadOnTownPage(
      makeLead({
        municipalityName: 'Sudbury',
        organizationName: 'Board of Assessors',
        postTitle: 'Board of Assessors',
        personName: 'Trevor Haydon',
        role: 'Assessor',
        termEnd: null,
        termEndYear: null,
        jurisdictionWebsite: 'https://sudbury.ma.us/',
        sourceUrls: [sample.meta.url],
      }),
      doc,
      { verifiedUrl: sample.meta.url, readOn: DAY },
    );
    expect(assessor.kind).toBe('verified');
    if (assessor.kind === 'verified') {
      expect(assessor.entry.row.termEnd).toBe('2028-05-31');
      expect(assessor.entry.termEndYear).toBe(2028);
      expect(assessor.entry.termEndProvenance).toBe('printed_on_page');
      expect(rowCarriesContact(assessor.entry.row)).toBe(false);
    }

    const health = verifyLeadOnTownPage(
      makeLead({
        municipalityName: 'Sudbury',
        organizationName: 'Board of Health',
        postTitle: 'Board of Health',
        personName: 'Linda Huet-Clayton',
        role: 'Member',
        termEnd: null,
        termEndYear: null,
        jurisdictionWebsite: 'https://sudbury.ma.us/',
        sourceUrls: [sample.meta.url],
      }),
      doc,
      { verifiedUrl: sample.meta.url, readOn: DAY },
    );
    expect(health.kind).toBe('verified');
    if (health.kind === 'verified') {
      expect(health.entry.row.termEnd).toBe('2027-05-31');
      expect(health.entry.termEndProvenance).toBe('printed_on_page');
    }
  });

  it('applies Annual Town Election expiration rules on real Blackstone fixture', async () => {
    const sample = await readSavedSample(join(FIXTURE_DIR, 'blackstone-selectboard.html'));
    const doc = await extractTownPageDocument(
      sample.bytes,
      sample.meta.contentType,
      sample.meta.url,
    );
    expect(doc.kind).toBe('text');
    if (doc.kind !== 'text') return;

    // Term: Annual Town Election 2028 -> current on 2026-12-27
    const currentMember = verifyLeadOnTownPage(
      makeLead({
        municipalityName: 'Blackstone',
        organizationName: 'Board of Selectmen',
        postTitle: 'Board of Selectmen',
        personName: 'Edward W. Castonguay',
        role: 'Member',
        termEnd: null,
        termEndYear: null,
        jurisdictionWebsite: 'https://www.townofblackstone.org/',
        sourceUrls: [sample.meta.url],
      }),
      doc,
      { verifiedUrl: sample.meta.url, readOn: DAY },
    );
    expect(currentMember.kind).toBe('verified');
    if (currentMember.kind === 'verified') {
      expect(currentMember.entry.row.termEnd).toBe('2028');
      expect(currentMember.entry.termEndProvenance).toBe('printed_on_page');
    }

    // Term: Annual Town Election 2026 -> under the 1-year reader floor, kept on 2026-12-27 so
    // stage 9 decides past-term hold, and rejected once more than 1 year has elapsed (2027-07-01).
    const blackstone2026Lead = makeLead({
      municipalityName: 'Blackstone',
      organizationName: 'Board of Selectmen',
      postTitle: 'Board of Selectmen',
      personName: 'Daniel Keefe',
      role: 'Member',
      termEnd: null,
      termEndYear: null,
      jurisdictionWebsite: 'https://www.townofblackstone.org/',
      sourceUrls: [sample.meta.url],
    });
    const heldMember = verifyLeadOnTownPage(blackstone2026Lead, doc, {
      verifiedUrl: sample.meta.url,
      readOn: DAY,
    });
    expect(heldMember.kind).toBe('verified');
    if (heldMember.kind === 'verified') {
      expect(heldMember.entry.row.termEnd).toBe('2026');
    }
    const expiredMember = verifyLeadOnTownPage(blackstone2026Lead, doc, {
      verifiedUrl: sample.meta.url,
      readOn: '2027-07-01',
    });
    expect(expiredMember).toEqual({ kind: 'rejected', reason: 'expired_term' });
  });

  it('tracks verified MA elected-officials town pages, flags stale pre-election pages, and parses Cotuit partial-board annual results', () => {
    expect(MA_TOWN_ELECTED_OFFICERS_PAGES.map((p) => p.municipality)).toEqual([
      'Rowe',
      'Falmouth',
      'Needham',
      'Carlisle',
      'Cummington',
    ]);
    expect(MA_COTUIT_ANNUAL_ELECTION_RESULTS_URL).toContain('cotuitfiredistrict.org');

    // Needham page last modified before spring 2026 election is flagged stale; post-election update is fresh.
    expect(isMaTownPageOlderThanElection('2026-03-01', '2026-04-14')).toBe(true);
    expect(isMaTownPageOlderThanElection('2026-05-01', '2026-04-14')).toBe(false);

    // Cotuit Fire District annual election result names one winner per board (partial board only).
    const sampleResults = [
      '2026 Annual Cotuit Fire District Election Results',
      'Prudential Committee - Avery Hollow',
      'Board of Water Commissioners',
      'Winner: Jordan Brook (142 votes)',
      'Board of Fire Commissioners: Casey Vale',
    ].join('\n');
    const parsed = parseCotuitAnnualElectionResults(sampleResults, '2026-06-12');
    expect(parsed).toEqual([
      {
        board: 'Prudential Committee',
        officeType: 'fire-district-board',
        winner: 'Avery Hollow',
        electionDate: '2026-06-12',
        partialBoardResult: true,
      },
      {
        board: 'Board of Water Commissioners',
        officeType: 'water-district-board',
        winner: 'Jordan Brook',
        electionDate: '2026-06-12',
        partialBoardResult: true,
      },
      {
        board: 'Board of Fire Commissioners',
        officeType: 'fire-district-board',
        winner: 'Casey Vale',
        electionDate: '2026-06-12',
        partialBoardResult: true,
      },
    ]);
  });
});
