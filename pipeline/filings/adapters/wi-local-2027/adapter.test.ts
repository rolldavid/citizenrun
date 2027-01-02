import { describe, expect, it } from 'vitest';
import { looksPersonal } from '@citizenrun/shared';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import type { FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import type { AdapterContext, ParseContext } from '../../types.ts';
import {
  WI_LOCAL_2027_CLERKS,
  WI_LOCAL_2027_SCHEMA,
  WI_LOCAL_2027_SOURCE_ID,
  discoverNeenahAttachmentUrl,
  encodeWiLocal2027Snapshot,
  fetchWiLocal2027,
  parseWiLocal2027,
  wiLocal2027,
} from './adapter.ts';
import type { WiLocalClerkLedger } from './adapter.ts';
import {
  WI_LOCAL_2027_ELECTION_DATE,
  parseNeenahCandidateLogItems,
  parseWiLocalClerkHtml,
} from './parse.ts';
import type { PdfTextItem } from './parse.ts';

const NEENAH_URL =
  'https://www.ci.neenah.wi.us/wp-content/uploads/2026/12/2027-Candidate-Listing-Spring-Election-updated-12-27-2026-1.pdf';
const EAU_CLAIRE_URL =
  'https://www.eauclairewi.gov/government/our-divisions/city-clerk/elections/candidates';

/**
 * Builds a synthetic coordinate-positioned Neenah candidate listing PDF fixture matching the
 * December 27, 2026 layout geometry:
 * - Candidate column near x=20.5, private contact columns in middle (Address/Phone/Email),
 *   date columns near x=531 (Registration), x=615 (Nomination Papers), x=703 (Declaration).
 * - 10 declarations across Districts 1, 2, 3 (3, 4, 3).
 * - 5 nomination-papers dates, including 2 matching their declaration date.
 * - 1 Notification of Noncandidacy row at y=132.4 with District 1 at x=158.2 and date Dec 11.
 */
function buildSyntheticNeenahItems(opts: {
  readonly includeDeclarations: boolean;
  readonly includeNoncandidacy: boolean;
}): PdfTextItem[] {
  const items: PdfTextItem[] = [
    { str: 'City of Neenah - 2027 Spring Election Candidate Listing', x: 20.5, y: 740, page: 1 },
    { str: 'Candidate', x: 20.5, y: 715, page: 1 },
    { str: 'Address', x: 185, y: 715, page: 1 },
    { str: 'Phone', x: 340, y: 715, page: 1 },
    { str: 'Email', x: 425, y: 715, page: 1 },
    { str: 'Registration', x: 531, y: 715, page: 1 },
    { str: 'Nomination Papers', x: 615, y: 715, page: 1 },
    { str: 'Declaration', x: 703, y: 715, page: 1 },
  ];

  const addDeclRow = (
    y: number,
    name: string,
    address: string,
    phone: string,
    email: string,
    reg: string | null,
    papers: string | null,
    decl: string,
  ): void => {
    items.push({ str: name, x: 20.5, y, page: 1 });
    items.push({ str: address, x: 185, y, page: 1 });
    items.push({ str: phone, x: 340, y, page: 1 });
    items.push({ str: email, x: 425, y, page: 1 });
    if (reg !== null) items.push({ str: reg, x: 532.1, y: y + 0.4, page: 1 });
    if (papers !== null) items.push({ str: papers, x: 614.2, y: y - 0.5, page: 1 });
    items.push({ str: decl, x: 703.8, y: y + 0.8, page: 1 });
  };

  if (opts.includeDeclarations) {
    // District 1: 3 declarations (2 with nomination papers, 1 matching declaration date)
    items.push({ str: 'Alderperson - Aldermanic District 1', x: 20.5, y: 685, page: 1 });
    addDeclRow(
      660,
      'Alex J. Mercer, Jr.',
      '100 Example Ln, Neenah, WI 54956',
      '920-555-0101',
      'alex.mercer@example.test',
      '12/01/2026',
      '12/15/2026',
      '12/15/2026', // matches nomination papers date
    );
    addDeclRow(
      638,
      "Jordan O'Connor-Reed",
      '200 Example Ave, Neenah, WI 54956',
      '920-555-0102',
      'jordan.reed@example.test',
      '12/02/2026',
      '12/18/2026',
      '12/10/2026', // distinct nomination papers date
    );
    addDeclRow(
      616,
      'Morgan Vance',
      '300 Example Rd, Neenah, WI 54956',
      '920-555-0103',
      'morgan.vance@example.test',
      '12/03/2026',
      null,
      '12/12/2026',
    );

    // District 2: 4 declarations (2 with nomination papers, 1 matching declaration date)
    items.push({ str: 'Alderperson - Aldermanic District 2', x: 20.5, y: 580, page: 1 });
    addDeclRow(
      555,
      'Casey St. Clair',
      '400 Example St, Neenah, WI 54956',
      '920-555-0104',
      'casey.stclair@example.test',
      '12/04/2026',
      '12/20/2026',
      '12/20/2026', // matches nomination papers date
    );
    addDeclRow(
      533,
      'Taylor Quinn III',
      '500 Example Dr, Neenah, WI 54956',
      '920-555-0105',
      'taylor.quinn@example.test',
      '12/05/2026',
      '12/22/2026',
      '12/14/2026',
    );
    addDeclRow(
      511,
      'Riley A. Brooks',
      '600 Example Ct, Neenah, WI 54956',
      '920-555-0106',
      'riley.brooks@example.test',
      null,
      null,
      '12/16/2026',
    );
    addDeclRow(
      489,
      'Devon Park',
      '700 Example Way, Neenah, WI 54956',
      '920-555-0107',
      'devon.park@example.test',
      '12/06/2026',
      null,
      '12/17/2026',
    );

    // District 3: 3 declarations (1 with nomination papers)
    items.push({ str: 'Alderperson - Aldermanic District 3', x: 20.5, y: 450, page: 1 });
    addDeclRow(
      425,
      'Avery Lane',
      '800 Example Blvd, Neenah, WI 54956',
      '920-555-0108',
      'avery.lane@example.test',
      '12/08/2026',
      '12/23/2026',
      '12/19/2026',
    );
    addDeclRow(
      403,
      'Skyler Grant',
      '900 Example Cir, Neenah, WI 54956',
      '920-555-0109',
      'skyler.grant@example.test',
      null,
      null,
      '12/21/2026',
    );
    addDeclRow(
      381,
      'Jamie Hollis, Sr.',
      '1234 Example Trl, Neenah, WI 54956',
      '920-555-0110',
      'jamie.hollis@example.test',
      '12/09/2026',
      null,
      '12/24/2026',
    );
  }

  if (opts.includeNoncandidacy) {
    // Separate Notification of Noncandidacy section: row at y=132.4, District 1 at x=158.2, Dec 11.
    // Even though the last declaration was District 3, this row MUST read District 1 from x=158.2!
    items.push({ str: 'Notification of Noncandidacy', x: 20.5, y: 170, page: 1 });
    items.push({ str: 'Incumbent', x: 20.5, y: 152, page: 1 });
    items.push({ str: 'District', x: 158.2, y: 152, page: 1 });
    items.push({ str: 'Date Filed', x: 531, y: 152, page: 1 });
    items.push({ str: 'Rowan Mercer', x: 20.5, y: 132.4, page: 1 });
    items.push({ str: '1', x: 158.2, y: 132.4, page: 1 });
    items.push({ str: 'December 11, 2026', x: 531, y: 132.4, page: 1 });
  }

  return items;
}

function makeLedgerFromItems(
  clerk: string,
  jurisdictionName: string,
  sourceUrl: string,
  items: readonly PdfTextItem[],
): WiLocalClerkLedger {
  const parsed = parseNeenahCandidateLogItems(items, { clerk, jurisdictionName, sourceUrl });
  const total = parsed.declarations.length + parsed.noncandidacyNotices.length;
  return {
    clerk,
    jurisdictionName,
    indexUrl: sourceUrl,
    attachmentUrl: sourceUrl,
    outcome: total === 0 ? 'listed_empty' : 'ok',
    fetchedAt: '2026-12-30T15:00:00.000Z',
    digest: `digest-${clerk}-${String(total)}`,
    lastSuccessfulDigest: `digest-${clerk}-${String(total)}`,
    lastSuccessfulFetchedAt: '2026-12-30T15:00:00.000Z',
    nextDueAt: '2026-12-31T15:00:00.000Z',
    declarationCount: parsed.declarations.length,
    nominationPapersCount: parsed.declarations.filter((d) => d.nominationPapersDate !== null)
      .length,
    noncandidacyCount: parsed.noncandidacyNotices.length,
    error: null,
    preservedPrior: false,
    declarations: parsed.declarations,
    noncandidacyNotices: parsed.noncandidacyNotices,
  };
}

describe('wi-local-2027 coordinate PDF parser and adapter (CR-67)', () => {
  it('parses the coordinate-positioned Neenah fixture: 10 declarations (3/4/3), 5 papers (2 matching), 1 District 1 noncandidacy, zero PII', () => {
    const items = buildSyntheticNeenahItems({
      includeDeclarations: true,
      includeNoncandidacy: true,
    });
    const parsed = parseNeenahCandidateLogItems(items, { sourceUrl: NEENAH_URL });

    expect(parsed.recognizedLayout).toBe(true);
    expect(parsed.errors).toBe(0);
    expect(parsed.strippedPiiColumns).toBeGreaterThanOrEqual(30); // 10 rows x 3 contact columns
    expect(parsed.declarations).toHaveLength(10);

    // District counts: 3, 4, 3 across Districts 1, 2, 3
    const byDistrict = new Map<string | null, number>();
    for (const d of parsed.declarations) {
      byDistrict.set(d.districtText, (byDistrict.get(d.districtText) ?? 0) + 1);
    }
    expect(byDistrict.get('District 1')).toBe(3);
    expect(byDistrict.get('District 2')).toBe(4);
    expect(byDistrict.get('District 3')).toBe(3);

    // Preserves punctuation and suffixes in names
    expect(parsed.declarations.map((d) => d.candidateName)).toEqual(
      expect.arrayContaining([
        'Alex J. Mercer, Jr.',
        "Jordan O'Connor-Reed",
        'Casey St. Clair',
        'Taylor Quinn III',
        'Jamie Hollis, Sr.',
      ]),
    );

    // 5 nomination-papers dates, including 2 matching their declaration date, both preserved as distinct actions
    const withPapers = parsed.declarations.filter((d) => d.nominationPapersDate !== null);
    expect(withPapers).toHaveLength(5);
    const matchingDates = withPapers.filter((d) => d.nominationPapersDate === d.declarationDate);
    expect(matchingDates).toHaveLength(2);
    for (const match of matchingDates) {
      expect(match.actions.map((a) => a.actionKind)).toEqual(
        expect.arrayContaining(['nomination_papers', 'declaration_of_candidacy']),
      );
      expect(match.filedOn).toBe(match.declarationDate);
    }
    const papersActions = parsed.actions.filter((a) => a.actionKind === 'nomination_papers');
    const declActions = parsed.actions.filter((a) => a.actionKind === 'declaration_of_candidacy');
    expect(papersActions).toHaveLength(5);
    expect(declActions).toHaveLength(10);

    // Noncandidacy section: reads District 1 directly at x=158.2 (NEVER borrows District 3 from last declaration!)
    expect(parsed.noncandidacyNotices).toEqual([
      {
        kind: 'notification_of_noncandidacy',
        clerk: 'neenah',
        jurisdictionName: 'City of Neenah',
        officeText: 'Alderperson',
        districtText: 'District 1',
        incumbentName: 'Rowan Mercer',
        filedOn: '2026-12-11',
        electionDate: WI_LOCAL_2027_ELECTION_DATE,
        amendmentUrl: NEENAH_URL,
        removesIncumbent: false,
        infersOpenSeat: false,
        infersWithdrawal: false,
      },
    ]);

    // Outer adapter parse preserves all rows, separate actions, typed notices, and zero PII
    const snapshot = encodeWiLocal2027Snapshot({
      schema: WI_LOCAL_2027_SCHEMA,
      electionDate: WI_LOCAL_2027_ELECTION_DATE,
      fetchedAt: '2026-12-30T15:00:00.000Z',
      clerks: [makeLedgerFromItems('neenah', 'City of Neenah', NEENAH_URL, items)],
    });
    const out = parseWiLocal2027(snapshot);
    expect(out.rows).toHaveLength(10);
    expect(out.noncandidacyNotices).toHaveLength(1);
    expect(out.noncandidacyNotices[0]?.districtText).toBe('District 1');
    expect(out.actions.filter((a) => a.actionKind === 'nomination_papers')).toHaveLength(5);
    expect(out.rows.every((r) => r.row.status === 'filed')).toBe(true);
    expect(out.rows.every((r) => r.row.party === null)).toBe(true);
    expectNoPersonalData(out.rows.map((r) => r.row));
    for (const nc of out.noncandidacyNotices) {
      expect(looksPersonal(nc.incumbentName)).toBe(false);
    }
  });

  it('passes all 8 subset controls (all / declarations-only / notice-only / empty x single-clerk / combined multi-clerk)', () => {
    const subsets = [
      {
        name: 'all',
        includeDeclarations: true,
        includeNoncandidacy: true,
        expectRows: 10,
        expectNotices: 1,
      },
      {
        name: 'declarations-only',
        includeDeclarations: true,
        includeNoncandidacy: false,
        expectRows: 10,
        expectNotices: 0,
      },
      {
        name: 'notice-only',
        includeDeclarations: false,
        includeNoncandidacy: true,
        expectRows: 0,
        expectNotices: 1,
      },
      {
        name: 'empty',
        includeDeclarations: false,
        includeNoncandidacy: false,
        expectRows: 0,
        expectNotices: 0,
      },
    ] as const;

    const failedEauClaire: WiLocalClerkLedger = {
      clerk: 'eau_claire',
      jurisdictionName: 'City of Eau Claire',
      indexUrl: EAU_CLAIRE_URL,
      attachmentUrl: null,
      outcome: 'disallowed',
      fetchedAt: '2026-12-30T15:00:00.000Z',
      digest: null,
      lastSuccessfulDigest: null,
      lastSuccessfulFetchedAt: null,
      nextDueAt: '2026-12-31T15:00:00.000Z',
      declarationCount: 0,
      nominationPapersCount: 0,
      noncandidacyCount: 0,
      error: 'request disallowed (blocked_host)',
      preservedPrior: false,
      declarations: [],
      noncandidacyNotices: [],
    };

    for (const subset of subsets) {
      const items = buildSyntheticNeenahItems({
        includeDeclarations: subset.includeDeclarations,
        includeNoncandidacy: subset.includeNoncandidacy,
      });
      const neenahLedger = makeLedgerFromItems('neenah', 'City of Neenah', NEENAH_URL, items);

      // 1-4: Single-clerk controls
      const singleRaw = encodeWiLocal2027Snapshot({
        schema: WI_LOCAL_2027_SCHEMA,
        electionDate: WI_LOCAL_2027_ELECTION_DATE,
        fetchedAt: '2026-12-30T15:00:00.000Z',
        clerks: [neenahLedger],
      });
      const single = parseWiLocal2027(singleRaw);
      expect(single.rows, `single:${subset.name}`).toHaveLength(subset.expectRows);
      expect(single.noncandidacyNotices, `single:${subset.name}`).toHaveLength(
        subset.expectNotices,
      );
      expect(single.failedClerks, `single:${subset.name}`).toEqual([]);
      expect(single.partialFailure, `single:${subset.name}`).toBe(false);
      if (subset.name === 'notice-only') {
        // Notice-only snapshot MUST emit typed notice + withheld count, never silently drop as empty!
        expect(single.withheld).toBe(1);
        expect(single.listedEmpty).toBeUndefined();
        expect(single.noncandidacyNotices[0]?.districtText).toBe('District 1');
      }
      if (subset.name === 'empty') {
        expect(single.listedEmpty).toBe(true);
      }

      // 5-8: Combined multi-clerk controls (Neenah healthy + Eau Claire disallowed)
      const combinedRaw = encodeWiLocal2027Snapshot({
        schema: WI_LOCAL_2027_SCHEMA,
        electionDate: WI_LOCAL_2027_ELECTION_DATE,
        fetchedAt: '2026-12-30T15:00:00.000Z',
        clerks: [neenahLedger, failedEauClaire],
      });
      const combined = parseWiLocal2027(combinedRaw);
      expect(combined.rows, `combined:${subset.name}`).toHaveLength(subset.expectRows);
      expect(combined.noncandidacyNotices, `combined:${subset.name}`).toHaveLength(
        subset.expectNotices,
      );
      // Healthy Neenah NEVER masks failed Eau Claire!
      expect(combined.failedClerks, `combined:${subset.name}`).toEqual(['eau_claire']);
      expect(combined.partialFailure, `combined:${subset.name}`).toBe(true);
      expect(combined.listedEmpty, `combined:${subset.name}`).toBeUndefined();
      expect(combined.clerkOutcomes.find((c) => c.clerk === 'eau_claire')).toMatchObject({
        outcome: 'disallowed',
        error: 'request disallowed (blocked_host)',
      });
    }
  });

  it('preserves prior supported facts for a failed clerk without advancing its proof clock', async () => {
    const bucket = createMemoryBucket();
    const eauClaireHtml = `
      <main>
        <h1>2027 Spring Election Candidates</h1>
        <table>
          <tr><th>Candidate</th><th>Office</th><th>District</th><th>Email</th><th>Declaration</th></tr>
          <tr><td>Morgan Reed</td><td>City Council Member</td><td>District 4</td><td>morgan@example.test</td><td>12/14/2026</td></tr>
        </table>
      </main>
    `;

    // Verify HTML parser drops Email column in memory
    const ecParsed = parseWiLocalClerkHtml(eauClaireHtml, {
      clerk: 'eau_claire',
      jurisdictionName: 'City of Eau Claire',
      sourceUrl: EAU_CLAIRE_URL,
    });
    expect(ecParsed.declarations).toHaveLength(1);
    expect(ecParsed.strippedPiiColumns).toBe(1);

    // Seed a prior snapshot where Eau Claire succeeded at 2026-12-29T10:00:00Z
    const priorPayload = encodeWiLocal2027Snapshot({
      schema: WI_LOCAL_2027_SCHEMA,
      electionDate: WI_LOCAL_2027_ELECTION_DATE,
      fetchedAt: '2026-12-29T10:00:00.000Z',
      clerks: [
        {
          clerk: 'eau_claire',
          jurisdictionName: 'City of Eau Claire',
          indexUrl: EAU_CLAIRE_URL,
          attachmentUrl: EAU_CLAIRE_URL,
          outcome: 'ok',
          fetchedAt: '2026-12-29T10:00:00.000Z',
          digest: 'prior-ec-digest',
          lastSuccessfulDigest: 'prior-ec-digest',
          lastSuccessfulFetchedAt: '2026-12-29T10:00:00.000Z',
          nextDueAt: '2026-12-30T10:00:00.000Z',
          declarationCount: 1,
          nominationPapersCount: 0,
          noncandidacyCount: 0,
          error: null,
          preservedPrior: false,
          declarations: ecParsed.declarations,
          noncandidacyNotices: [],
        },
      ],
    });
    const priorKey = 'raw/filings/WI/2026-12-29/wi-local-2027/100000Z.txt';
    await bucket.putBytes(priorKey, priorPayload, 'text/plain');

    // Now simulate a poll where Eau Claire is disallowed (refused), while only Eau Claire is polled:
    // prior facts must be preserved AND lastSuccessfulFetchedAt must stay at 2026-12-29!
    const fetcher = {
      userAgent: 'test-agent',
      fetch(): Promise<FetchResult> {
        return Promise.resolve({ kind: 'disallowed', reason: 'blocked_host' });
      },
      download(): Promise<FetchResult> {
        return Promise.resolve({ kind: 'disallowed', reason: 'blocked_host' });
      },
      stream() {
        return Promise.resolve({ kind: 'disallowed', reason: 'blocked_host' } as const);
      },
    } as unknown as Fetcher;

    const emptyParse: ParseContext = {
      state: 'WI',
      today: '2026-12-30',
      checkedAt: '2026-12-30T16:00:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const ctx: AdapterContext = {
      run: {
        bucket,
        fetcher,
        now: new Date('2026-12-30T16:00:00.000Z'),
        today: '2026-12-30',
        runId: 'test-wi-local',
        dryRun: false,
        log: { info: () => undefined, warn: () => undefined, error: () => undefined },
      } as unknown as AdapterContext['run'],
      parse: emptyParse,
      previous: {
        url: EAU_CLAIRE_URL,
        rawKey: priorKey,
        sha256: 'prior-sha',
        etag: null,
        lastModified: null,
        fetchedAt: '2026-12-29T10:00:00.000Z',
      },
    };

    const eauClaireTarget = WI_LOCAL_2027_CLERKS[1];
    if (eauClaireTarget === undefined) throw new Error('missing Eau Claire clerk target');
    const snap = await fetchWiLocal2027(ctx, [eauClaireTarget]);
    const savedBytes = await bucket.getBytes(snap.bodyKey);
    expect(savedBytes).not.toBeNull();
    if (savedBytes === null) throw new Error('missing saved snapshot bytes');

    const parsed = wiLocal2027.parse(savedBytes, emptyParse) as ReturnType<typeof parseWiLocal2027>;
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.row.name).toBe('Morgan Reed');
    expect(parsed.failedClerks).toEqual(['eau_claire']);
    expect(parsed.clerkOutcomes[0]).toMatchObject({
      clerk: 'eau_claire',
      outcome: 'disallowed',
      preservedPrior: true,
      lastSuccessfulDigest: 'prior-ec-digest',
      lastSuccessfulFetchedAt: '2026-12-29T10:00:00.000Z', // proof clock did NOT advance!
    });
    expect(wiLocal2027.id).toBe(WI_LOCAL_2027_SOURCE_ID);
  });

  it('discovers amended Neenah PDF attachments from the clerk index page', () => {
    const html = `
      <main>
        <a href="/wp-content/uploads/2026/12/2027-Candidate-Listing-Spring-Election-updated-12-27-2026-1.pdf">Old List</a>
        <a href="/wp-content/uploads/2026/12/2027-Candidate-Listing-Spring-Election-updated-12-30-2026.pdf">Updated 2027 Spring Election Candidate Listing</a>
        <a href="https://evil.example.test/2027-Candidate-Listing.pdf">External</a>
      </main>
    `;
    const neenahTarget = WI_LOCAL_2027_CLERKS[0];
    if (neenahTarget === undefined) throw new Error('missing Neenah clerk target');
    const discovered = discoverNeenahAttachmentUrl(html, neenahTarget);
    expect(discovered).toBe(
      'https://www.ci.neenah.wi.us/wp-content/uploads/2026/12/2027-Candidate-Listing-Spring-Election-updated-12-30-2026.pdf',
    );
  });

  it('registers all 8 Wisconsin local 2027 clerks, parses Superior/Green Bay stop headings, and strips PDF PII', () => {
    expect(WI_LOCAL_2027_CLERKS.map((c) => c.key)).toEqual([
      'neenah',
      'eau_claire',
      'madison',
      'superior',
      'green_bay',
      'stevens_point',
      'manitowoc',
      'brown_county',
    ]);

    // Superior HTML: inherits office & district from preceding headings and stops at 2026 heading.
    const superiorHtml = `
      <main>
        <h1>2027 Spring Election Candidate Information</h1>
        <h2>Mayor</h2>
        <table>
          <tr><th>Candidate</th><th>Phone</th><th>Declaration</th></tr>
          <tr><td>Alex Harbor</td><td>715-555-0101</td><td>12/15/2026</td></tr>
        </table>
        <h3>City Council - District 1</h3>
        <table>
          <tr><th>Candidate</th><th>Address</th><th>Declaration</th></tr>
          <tr><td>Jordan Lake</td><td>100 Sample Oak Ave</td><td>12/18/2026</td></tr>
        </table>
        <h3>City Council - District 3</h3>
        <table>
          <tr><th>Candidate</th><th>Declaration</th></tr>
          <tr><td>Casey Pine</td><td>12/19/2026</td></tr>
        </table>
        <h2>2026 Spring Election Candidates</h2>
        <table>
          <tr><th>Candidate</th><th>Declaration</th></tr>
          <tr><td>Prior Year Person</td><td>12/10/2025</td></tr>
        </table>
      </main>
    `;
    const superior = parseWiLocalClerkHtml(superiorHtml, {
      clerk: 'superior',
      jurisdictionName: 'City of Superior',
      sourceUrl: 'https://www.superiorwi.gov/1215/Candidate-Committee-Information',
    });
    expect(
      superior.declarations.map((d) => [d.officeText, d.districtText, d.candidateName]),
    ).toEqual([
      ['Mayor', null, 'Alex Harbor'],
      ['City Council Member', 'District 1', 'Jordan Lake'],
      ['City Council Member', 'District 3', 'Casey Pine'],
    ]);
    expect(superior.strippedPiiColumns).toBeGreaterThanOrEqual(2);

    // Green Bay HTML: parses office-grouped candidates and stops cleanly at Former Candidates.
    const greenBayHtml = `
      <main>
        <h1>2027 Spring Election City Candidates</h1>
        <h2>Alderperson District 2</h2>
        <ul>
          <li>Morgan Bay - 12/14/2026</li>
          <li>Taylor Fox - 12/16/2026</li>
        </ul>
        <h2>Municipal Judge</h2>
        <ul>
          <li>Riley Bench - 12/17/2026</li>
        </ul>
        <h2>Former Candidates</h2>
        <ul>
          <li>Old Candidate One - 01/02/2025</li>
        </ul>
      </main>
    `;
    const greenBay = parseWiLocalClerkHtml(greenBayHtml, {
      clerk: 'green_bay',
      jurisdictionName: 'City of Green Bay',
      sourceUrl: 'https://www.greenbaywi.gov/1248/City-Candidates',
    });
    expect(
      greenBay.declarations.map((d) => [d.officeText, d.districtText, d.candidateName]),
    ).toEqual([
      ['Alderperson', 'District 2', 'Morgan Bay'],
      ['Alderperson', 'District 2', 'Taylor Fox'],
      ['Municipal Judge', null, 'Riley Bench'],
    ]);

    // Brown County PDF index link discovery & PDF PII stripping with County Executive + Circuit Court Judge Branch 4.
    const brownSpec = WI_LOCAL_2027_CLERKS.find((c) => c.key === 'brown_county');
    if (brownSpec === undefined) throw new Error('missing brown_county spec');
    const brownPdfUrl = discoverNeenahAttachmentUrl(
      '<a href="/i/f/files/2027-Spring-Candidate-Tracking.pdf">2027 Spring Election Candidate Tracking</a>',
      brownSpec,
    );
    expect(brownPdfUrl).toBe(
      'https://www.browncountywi.gov/i/f/files/2027-Spring-Candidate-Tracking.pdf',
    );

    const brownItems: PdfTextItem[] = [
      { str: 'Spring 2027 Candidate Tracking', x: 20, y: 740, page: 1 },
      { str: 'Office', x: 20, y: 710, page: 1 },
      { str: 'Candidate', x: 170, y: 710, page: 1 },
      { str: 'Address', x: 310, y: 710, page: 1 },
      { str: 'Phone', x: 430, y: 710, page: 1 },
      { str: 'Email', x: 510, y: 710, page: 1 },
      { str: 'Declaration', x: 640, y: 710, page: 1 },
      { str: 'County Executive', x: 20, y: 680, page: 1 },
      { str: 'Avery North', x: 170, y: 680, page: 1 },
      { str: '101 Sample St, Green Bay, WI 54301', x: 310, y: 680, page: 1 },
      { str: '920-555-0191', x: 430, y: 680, page: 1 },
      { str: 'avery.north@example.invalid', x: 510, y: 680, page: 1 },
      { str: '12/20/2026', x: 640, y: 680, page: 1 },
      { str: 'Circuit Court Judge Branch 4', x: 20, y: 655, page: 1 },
      { str: 'Devon South', x: 170, y: 655, page: 1 },
      { str: '202 Sample Rd, Green Bay, WI 54301', x: 310, y: 655, page: 1 },
      { str: '920-555-0192', x: 430, y: 655, page: 1 },
      { str: 'devon.south@example.invalid', x: 510, y: 655, page: 1 },
      { str: '12/21/2026', x: 640, y: 655, page: 1 },
    ];
    const brownParsed = parseNeenahCandidateLogItems(brownItems, {
      clerk: 'brown_county',
      jurisdictionName: 'Brown County',
      sourceUrl: brownPdfUrl ?? brownSpec.indexUrl,
    });
    expect(
      brownParsed.declarations.map((d) => [
        d.officeText,
        d.districtText,
        d.candidateName,
        d.filedOn,
      ]),
    ).toEqual([
      ['County Executive', null, 'Avery North', '2026-12-20'],
      ['Circuit Court Judge', 'Branch 4', 'Devon South', '2026-12-21'],
    ]);
    expect(brownParsed.strippedPiiColumns).toBeGreaterThanOrEqual(6);
    expect(JSON.stringify(brownParsed)).not.toContain('Sample St');
    expect(JSON.stringify(brownParsed)).not.toContain('555-0191');
    expect(JSON.stringify(brownParsed)).not.toContain('example.invalid');
  });
});
