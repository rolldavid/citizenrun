import { WI_SPRING_NOTICE_ROUTES } from '@citizenrun/rules/states/wi/municipal';
import { looksPersonal, parseSafeUrl } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  SOURCE_IDS,
  WI_TYPE_A_SPRING_NOTICES,
  extractHtmlNoticeText,
  loadWiSpringNoticeSites,
  parseWiSpringSiteNoticeText,
  readWiSpringNotices,
  readWiSpringNoticesWithEvents,
} from './wi-spring-notices.ts';
import type { WiSpringNoticeSite } from './wi-spring-notices.ts';

describe('wi-spring-notices registry and parser', () => {
  it('loads the verified HTTPS Wisconsin spring-notice registry with zero duplicates or PII', async () => {
    const sites = await loadWiSpringNoticeSites();
    expect(SOURCE_IDS).toEqual(['wi-type-a-spring-notices']);
    expect(WI_TYPE_A_SPRING_NOTICES.key).toBe('wi-type-a-spring-notices');
    expect(sites.length).toBeGreaterThanOrEqual(170);

    const seenKeys = new Set<string>();
    const seenUrls = new Set<string>();
    for (const site of sites) {
      expect(site.state).toBe('WI');
      expect(site.noticeUrl.startsWith('https://')).toBe(true);
      expect(seenKeys.has(site.censusKey)).toBe(false);
      expect(seenUrls.has(site.noticeUrl)).toBe(false);
      expect(looksPersonal(site.unitName)).toBe(false);
      expect(looksPersonal(site.county)).toBe(false);
      expect(parseSafeUrl(site.noticeUrl)).not.toBeNull();
      expect(site.noticeUrl.includes('@')).toBe(false);
      seenKeys.add(site.censusKey);
      seenUrls.add(site.noticeUrl);
    }

    // Known fall-only / staff-only excluded units must stay out of the registry
    expect(seenKeys.has('census:136681')).toBe(false); // Albany town (fall 2026)
    expect(seenKeys.has('census:202836')).toBe(false); // Decatur town (fall 2026)
    expect(seenKeys.has('census:202867')).toBe(false); // Lancaster CSD
    expect(seenKeys.has('census:177202')).toBe(false); // Kimberly village
  });

  it('extracts Town Type A incumbents with seat labels and excludes bottom clerk signature', () => {
    const site: WiSpringNoticeSite = {
      censusKey: 'census:136767',
      state: 'WI',
      county: 'St. Croix',
      unitKind: 'town',
      unitName: 'Star Prairie',
      format: 'html',
      noticeUrl:
        'https://townofstarprairiewi.gov/news-and-notices/type-a-notice-of-spring-election-tuesday-april-6-2027/',
      mentionsNoncandidacy: false,
    };
    const html = `
      <main>
        <h1>NOTICE OF SPRING ELECTION — TOWN OF STAR PRAIRIE</h1>
        <p>An election is to be held in the Town of Star Prairie on Tuesday, April 6, 2027.
        The following offices are to be elected to succeed the present incumbents listed.
        The term for all offices is two years, beginning Tuesday, April 20, 2027.</p>
        <table>
          <tr><th>Office</th><th>Incumbent</th></tr>
          <tr><td>Town Board Supervisor 1</td><td>Darryl Wendt</td></tr>
          <tr><td>Town Board Supervisor 2</td><td>Robert Crotty</td></tr>
          <tr><td>Town Board Chair</td><td>Thomas J. Heintz</td></tr>
        </table>
        <p>Done in the Town of Star Prairie this 18th Day of November 2026</p>
        <p>Andrea Neumann, Clerk/Treasurer</p>
      </main>
    `;
    const parsed = parseWiSpringSiteNoticeText(site, extractHtmlNoticeText(html), '2026-12-27');
    expect(parsed.extraction.noticeKind).toBe('type_a');
    expect(parsed.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full, r.termEnd])).toEqual([
      ['Town Board Supervisor', 'Seat 1', 'Darryl Wendt', '2027-04-20'],
      ['Town Board Supervisor', 'Seat 2', 'Robert Crotty', '2027-04-20'],
      ['Town Board Chairperson', null, 'Thomas J. Heintz', '2027-04-20'],
    ]);
    // Signature clerk must NEVER appear as a seated officeholder
    expect(parsed.rows.some((r) => r.holder?.full.includes('Andrea Neumann'))).toBe(false);
    expect(parsed.rows.every((r) => !looksPersonal(r.quote))).toBe(true);
  });

  it('prevents a school board notice posted on a town site from attributing seats to the town', () => {
    const townSite: WiSpringNoticeSite = {
      censusKey: 'census:136813',
      state: 'WI',
      county: 'Waushara',
      unitKind: 'town',
      unitName: 'Saxeville',
      format: 'pdf',
      noticeUrl: 'https://example.gov/waupaca-school-notice.pdf',
      mentionsNoncandidacy: false,
    };
    const schoolText = `
      NOTICE OF SCHOOL BOARD ELECTION
      School District of Waupaca
      An election is to be held on Tuesday, April 6, 2027.
      The following offices are to be elected to succeed the present incumbents listed.
      The term of office for school board member is three years beginning Monday, April 26, 2027.
      Office Incumbent
      School Board Member Dale Feldt
      School Board Member Molly MacDonald
    `;
    const parsed = parseWiSpringSiteNoticeText(townSite, schoolText, '2026-12-27');
    expect(parsed.rows).toEqual([]);
  });

  it('keeps noncandidacy notices separate from empty seats and records open April 2027 races', () => {
    const site: WiSpringNoticeSite = {
      censusKey: 'census:177554',
      state: 'WI',
      county: 'Marathon',
      unitKind: 'town',
      unitName: 'Day',
      format: 'pdf',
      noticeUrl:
        'https://townofdaywi.gov/assets/files/2026/12/notice-of-noncandidacy-posting_april-2027.pdf',
      mentionsNoncandidacy: true,
    };
    const text = `
      OFFICIAL NOTICE OF NONCANDIDACY
      Town of Day, Marathon County
      No\u019fce is hereby given to the electors of the Town of Day that the following
      incumbent officeholder has filed a No\u019ffica\u019fon of Noncandidacy for the Spring
      Elec\u019fon to be held April 6, 2027:
      Office: Supervisor #2
      Incumbent: Chad Hoffman
      Term Expiring: April 2027
      Noncandidacy filed: December 16, 2026
      Posted by Rebecca Post, Town Clerk, on December 18, 2026, pursuant to Wis. Stat. § 8.10(2)(am).
    `;
    const parsed = parseWiSpringSiteNoticeText(site, text, '2026-12-27');
    expect(parsed.extraction.noticeKind).toBe('noncandidacy');
    // Does not falsely emit a vacant DirectoryRow before April 2027
    expect(parsed.rows).toEqual([]);
    expect(parsed.noncandidacyFilings).toEqual([
      {
        incumbent: 'Chad Hoffman',
        office: 'Town Board Supervisor',
        seatLabel: 'Seat 2',
        filedDate: '2026-12-16',
        electionDate: '2027-04-06',
        incumbentSeatedUntil: '2027-04-20',
        seekingReelection: false,
        raceStatus: 'open_next_election',
      },
    ]);
  });

  it('streams Wisconsin spring notices transiently in memory without storing raw bodies', async () => {
    const site: WiSpringNoticeSite = {
      censusKey: 'census:136767',
      state: 'WI',
      county: 'St. Croix',
      unitKind: 'town',
      unitName: 'Star Prairie',
      format: 'html',
      noticeUrl: 'https://example.gov/type-a-notice',
      mentionsNoncandidacy: false,
    };
    const html = `
      <main>
        <h1>NOTICE OF SPRING ELECTION — TOWN OF STAR PRAIRIE</h1>
        <p>An election is to be held in the Town of Star Prairie on Tuesday, April 6, 2027.
        The following offices are to be elected to succeed the present incumbents listed.
        The term for all offices is two years, beginning Tuesday, April 20, 2027.</p>
        <table>
          <tr><th>Office</th><th>Incumbent</th></tr>
          <tr><td>Town Board Supervisor 1</td><td>Alex Rivera</td></tr>
        </table>
      </main>
    `;
    const streamCalls: { url: string; transientStream?: boolean | undefined }[] = [];
    const ctx = {
      today: '2026-12-27',
      fetcher: {
        stream: async (
          req: { url: string; transientStream?: boolean },
          handler: (body: AsyncIterable<Uint8Array>) => Promise<'done' | 'abort'>,
        ) => {
          streamCalls.push({ url: req.url, transientStream: req.transientStream });
          async function* chunks() {
            await Promise.resolve();
            yield Buffer.from(html, 'utf8');
          }
          await handler(chunks());
          return { kind: 'streamed', status: 200, finalUrl: req.url, aborted: false };
        },
      },
    } as unknown as RunContext;

    const read = await readWiSpringNotices(ctx, [site]);
    expect(streamCalls).toEqual([{ url: site.noticeUrl, transientStream: true }]);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
        ['Town Board Supervisor', 'Alex Rivera'],
      ]);
    }
  });

  it('marks omitted village clerk, treasurer, and constable posts as not confirmed elected without a Jan 5 filing day', () => {
    const villageSite: WiSpringNoticeSite = {
      censusKey: 'census:177203',
      state: 'WI',
      county: 'Sauk',
      unitKind: 'village',
      unitName: 'Fixture Creek',
      format: 'html',
      noticeUrl: 'https://fixturecreek.example.gov/notice-spring-2027',
      mentionsNoncandidacy: false,
    };
    const presidentAndTrusteesHtml = `
      <main>
        <h1>NOTICE OF SPRING ELECTION — VILLAGE OF FIXTURE CREEK</h1>
        <p>An election is to be held in the Village of Fixture Creek on Tuesday, April 6, 2027.
        The following offices are to be elected to succeed the present incumbents listed.
        The term for all offices is two years, beginning Tuesday, April 20, 2027.</p>
        <table>
          <tr><th>Office</th><th>Incumbent</th></tr>
          <tr><td>Village President</td><td>Jordan Vance</td></tr>
          <tr><td>Village Trustee</td><td>Avery Quill</td></tr>
          <tr><td>Village Trustee</td><td>Morgan Blake</td></tr>
        </table>
      </main>
    `;
    const omitted = parseWiSpringSiteNoticeText(
      villageSite,
      extractHtmlNoticeText(presidentAndTrusteesHtml),
      '2026-12-30',
    );
    expect(omitted.villageOptionalOffices).toEqual([
      {
        censusKey: 'census:177203',
        unitName: 'Fixture Creek',
        office: 'clerk',
        status: 'not_confirmed_elected',
        offerFilingDay: false,
        reason: 'omitted_from_village_spring_notice',
        citation: 'Wis. Stat. 61.195, 61.197',
      },
      {
        censusKey: 'census:177203',
        unitName: 'Fixture Creek',
        office: 'treasurer',
        status: 'not_confirmed_elected',
        offerFilingDay: false,
        reason: 'omitted_from_village_spring_notice',
        citation: 'Wis. Stat. 61.195, 61.197',
      },
      {
        censusKey: 'census:177203',
        unitName: 'Fixture Creek',
        office: 'constable',
        status: 'not_confirmed_elected',
        offerFilingDay: false,
        reason: 'omitted_from_village_spring_notice',
        citation: 'Wis. Stat. 61.195, 61.197',
      },
    ]);

    // When a village notice explicitly lists an elected clerk-treasurer, clerk and treasurer stay confirmed
    // while an omitted constable stays not_confirmed_elected.
    const withClerkTreasurerHtml = `
      <main>
        <h1>NOTICE OF SPRING ELECTION — VILLAGE OF FIXTURE CREEK</h1>
        <p>An election is to be held in the Village of Fixture Creek on Tuesday, April 6, 2027.
        The following offices are to be elected to succeed the present incumbents listed.</p>
        <table>
          <tr><th>Office</th><th>Incumbent</th></tr>
          <tr><td>Village President</td><td>Jordan Vance</td></tr>
          <tr><td>Village Clerk-Treasurer</td><td>Taylor Reed</td></tr>
        </table>
      </main>
    `;
    const partial = parseWiSpringSiteNoticeText(
      villageSite,
      extractHtmlNoticeText(withClerkTreasurerHtml),
      '2026-12-30',
    );
    expect(
      partial.villageOptionalOffices.map((a) => [a.office, a.status, a.offerFilingDay]),
    ).toEqual([
      ['clerk', 'confirmed_elected', true],
      ['treasurer', 'confirmed_elected', true],
      ['constable', 'not_confirmed_elected', false],
    ]);
  });

  it('uses daily cadence during active filing window and blocks multi-body county Type A notices from stamping hosting site unit onto foreign governments (CR-68)', () => {
    expect(WI_TYPE_A_SPRING_NOTICES.cadence).toBe('daily');

    const townHostingCountyPdf: WiSpringNoticeSite = {
      censusKey: 'census:177001',
      state: 'WI',
      county: 'Brown',
      unitKind: 'town',
      unitName: 'Lawrence',
      format: 'pdf',
      noticeUrl: 'https://lawrence.example.gov/april-2027-brown-county-type-a.pdf',
      mentionsNoncandidacy: false,
    };

    const multiBodyCountyText = `
      NOTICE OF SPRING ELECTION — April 6, 2027
      To the electors of the towns, villages, cities, wards, and election districts of the County of Brown:

      Town of Lawrence
      Town Board Chair | Alex Mercer
      Town Board Supervisor 1 | Jordan Vance

      Town of Green Bay
      Town Board Chair | Morgan Reed

      City of Green Bay
      Alderperson District 2 | Casey Quinn

      Peshtigo School District
      School Board Member Seat 7 | Taylor Brooks
    `;

    const parsed = parseWiSpringSiteNoticeText(
      townHostingCountyPdf,
      multiBodyCountyText,
      '2026-12-30',
    );
    expect(parsed.isMultiBodyCountyNotice).toBe(true);
    // Foreign governments (Town of Green Bay, City of Green Bay, Peshtigo School District) are BLOCKED!
    expect(parsed.foreignScopeBlockedCount).toBe(3);
    // Only Town of Lawrence's own 2 positions land in `rows`, never stamped onto foreign governments!
    expect(
      parsed.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.holder?.full]),
    ).toEqual([
      ['town', 'Lawrence', 'Town Board Chairperson', 'Alex Mercer'],
      ['town', 'Lawrence', 'Town Board Supervisor', 'Jordan Vance'],
    ]);
    // All 5 scoped positions keep their own governingUnit separate from publishingAuthority & hostingUrl
    expect(parsed.scopedPositions).toHaveLength(5);
    expect(
      parsed.scopedPositions.every((p) => p.hostingUrl === townHostingCountyPdf.noticeUrl),
    ).toBe(true);
    expect(parsed.scopedPositions.map((p) => p.governingUnit.unitKey)).toEqual([
      'wi:town:lawrence:brown',
      'wi:town:lawrence:brown',
      'wi:town:green-bay:brown',
      'wi:city:green-bay:brown',
      'wi:school:peshtigo-school-district:brown',
    ]);
  });

  it('forwards noncandidacy filings and direct school candidate filings out of readWiSpringNotices without emptying sitting incumbents (CR-68/CR-69)', async () => {
    const schoolSite: WiSpringNoticeSite = {
      censusKey: 'census:177999',
      state: 'WI',
      county: 'Chippewa',
      unitKind: 'school',
      unitName: 'Chippewa Falls',
      format: 'html',
      noticeUrl: 'https://cfsd.example.k12.wi.us/spring-election-board-candidate-inf',
      mentionsNoncandidacy: true,
    };

    const html = `
      <main>
        <h1>Chippewa Falls Area Unified School District — April 6, 2027 Spring Election</h1>
        <h2>Notification of Noncandidacy (Form EL-163)</h2>
        <table>
          <tr><th>Incumbent Name</th><th>Office</th><th>Date Filed</th></tr>
          <tr><td>Alex Mercer</td><td>School Board Member</td><td>12.14.2026</td></tr>
        </table>
        <h2>Candidates Who Have Filed Declaration of Candidacy</h2>
        <table>
          <tr><th>Date Filed</th><th>Candidate</th><th>Office</th><th>Paperwork</th></tr>
          <tr><td>12-18-2026</td><td>Jordan Vance</td><td>School Board Member</td><td><a href="/files/vance-decl.pdf">View PDF</a></td></tr>
        </table>
      </main>
    `;

    const ctx = {
      today: '2026-12-30',
      fetcher: {
        stream: async (
          req: { url: string },
          handler: (body: AsyncIterable<Uint8Array>) => Promise<'done' | 'abort'>,
        ) => {
          async function* chunks() {
            await Promise.resolve();
            yield Buffer.from(html, 'utf8');
          }
          await handler(chunks());
          return { kind: 'streamed', status: 200, finalUrl: req.url, aborted: false };
        },
      },
    } as unknown as RunContext;

    const result = await readWiSpringNoticesWithEvents(ctx, [schoolSite]);
    expect(result.read.kind).toBe('ok');
    // Empty-seat guard: noncandidacy NEVER emits a vacant DirectoryRow!
    if (result.read.kind === 'ok') {
      expect(result.read.rows).toEqual([]);
      expect(result.read.noncandidacyFilings).toHaveLength(1);
      expect(result.read.candidateFilings).toHaveLength(1);
    }
    expect(result.noncandidacyFilings[0]).toMatchObject({
      censusKey: 'census:177999',
      incumbent: 'Alex Mercer',
      office: 'School Board Member',
      filedDate: '2026-12-14',
      seekingReelection: false,
      raceStatus: 'open_next_election',
      incumbentSeatedUntil: '2027-04-26',
    });
    expect(result.candidateFilings[0]).toMatchObject({
      censusKey: 'census:177999',
      kind: 'candidate_declaration',
      candidateName: 'Jordan Vance',
      office: 'School Board Member',
      filedDate: '2026-12-18',
      matchedToIncumbent: false,
      party: null,
    });
  });

  it('keeps @citizenrun/rules WI_SPRING_NOTICE_ROUTES synchronized with data/wi-spring-notices.json', async () => {
    const sites = await loadWiSpringNoticeSites();
    const expected = sites
      .filter(
        (site) =>
          (site.unitKind === 'town' || site.unitKind === 'village') &&
          (site.nominationRoute === 'caucus' || site.nominationRoute === 'nomination_papers'),
      )
      .sort((a, b) => (a.censusKey < b.censusKey ? -1 : a.censusKey > b.censusKey ? 1 : 0))
      .map((site) => ({
        censusKey: site.censusKey,
        unitKind: site.unitKind,
        unitName: site.unitName,
        noticeUrl: site.noticeUrl,
        nominationRoute: site.nominationRoute,
        ...(site.caucusDate !== undefined ? { caucusDate: site.caucusDate } : {}),
        ...(site.caucusTime !== undefined ? { caucusTime: site.caucusTime } : {}),
      }));
    expect(WI_SPRING_NOTICE_ROUTES).toEqual(expected);
  });
});
