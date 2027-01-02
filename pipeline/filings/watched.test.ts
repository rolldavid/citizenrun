import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { writeChangeEvents } from '../crawl/change-events.ts';
import type { ChangeEvent } from '../crawl/change-events.ts';
import { NO_FETCHER } from '../lib/runner.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  SPRING_2027_LOCAL_WATCH_RULES,
  buildWatchedSnapshotPointer,
  collectWatchedSnapshotPointers,
  compareCandidateListSections,
  diffFederalDotGovDomains,
  diffParentPageLinks,
  discoveredFilingOffices,
  extractCandidateListSection,
  inspectFilingOfficePages,
  isParkedLanderResponse,
  isSequentialIdWalk,
  mergeDiscoveredFilingOffices,
  parseSpringfieldCouncilNewsHtml,
  parseWildwoodMunicipalFilingsHtml,
  readWatchedSnapshotPointers,
  reconcileCandidateListAgainstResult,
  resolvePublicPageChanges,
  resolvePublicPageChangesFromBucket,
  routeChangedCandidateListPage,
  runFilingOfficeWatchStep,
  toPublicRegistrationPageChange,
  watchedDiscoveredFilingUrls,
  watchedRegistrationChanges,
  watchedRegistrationSnapshots,
  writeWatchedSnapshotPointers,
} from './watched.ts';
import { runOrderedWatchedChangesFanOut } from './season-watch.ts';
import type { FilingOfficeEntry } from './windows.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import type { ParseContext } from './types.ts';

function event(overrides: Partial<ChangeEvent> = {}): ChangeEvent {
  return {
    url: 'https://www.zz-fixture.example.test/zz-candidates/list',
    host: 'www.zz-fixture.example.test',
    state: 'NC',
    site_key: 'election_authority:zz-nc-board',
    category: 'election_authority',
    page_kind: 'candidate_list_page',
    kind: 'changed',
    previous_change_sha256: 'a'.repeat(64),
    change_sha256: 'b'.repeat(64),
    previous_text_sha256: 'd'.repeat(64),
    text_sha256: 'c'.repeat(64),
    observed_at: '2026-12-02T04:30:00.000Z',
    previous_checked_at: '2026-12-01T04:30:00.000Z',
    ...overrides,
  };
}

function context() {
  const bucket = createMemoryBucket({ dryRun: false });
  const ctx = fixtureContext({
    bucket,
    fetcher: NO_FETCHER,
    now: new Date('2026-12-03T09:29:00.000Z'),
    runId: 'zz-run-1',
  });
  return ctx;
}

describe('watchedRegistrationChanges', () => {
  it('ignores events of other page kinds and the first check of a page', async () => {
    const ctx = context();
    await writeChangeEvents(ctx, 'NC', '2026-12-02', 'NC-0', [
      event({ page_kind: 'notice', url: 'https://www.zz-fixture.example.test/zz-notice' }),
      event({ page_kind: 'roster', url: 'https://www.zz-fixture.example.test/zz-roster' }),
      event({ page_kind: 'site', url: 'https://www.zz-fixture.example.test/' }),
      event({
        kind: 'new',
        previous_change_sha256: null,
        url: 'https://www.zz-fixture.example.test/zz-candidates/new',
      }),
    ]);
    expect(await watchedRegistrationChanges(ctx, '2026-12-01')).toEqual([]);
  });

  it('counts two events of one page on one day once, keeping the earlier', async () => {
    const ctx = context();
    await writeChangeEvents(ctx, 'NC', '2026-12-02', 'NC-0', [
      event({ observed_at: '2026-12-02T09:00:00.000Z' }),
    ]);
    await writeChangeEvents(ctx, 'NC', '2026-12-02', 'NC-1', [
      event({ observed_at: '2026-12-02T04:30:00.000Z' }),
    ]);
    const changes = await watchedRegistrationChanges(ctx, '2026-12-01');
    expect(changes).toEqual([
      {
        state: 'NC',
        site_key: 'election_authority:zz-nc-board',
        category: 'election_authority',
        page_kind: 'candidate_list_page',
        host: 'www.zz-fixture.example.test',
        kind: 'changed',
        day: '2026-12-02',
        observed_at: '2026-12-02T04:30:00.000Z',
      },
    ]);
    // The report line carries the host and the day, never the page's path.
    expect(JSON.stringify(changes)).not.toContain('zz-candidates');
  });

  it('reports one page on two days, finance pages, gone pages and every state with US', async () => {
    const ctx = context();
    await writeChangeEvents(ctx, 'NC', '2026-12-02', 'NC-0', [event()]);
    await writeChangeEvents(ctx, 'NC', '2026-12-03', 'NC-0', [
      event({ observed_at: '2026-12-03T04:30:00.000Z' }),
    ]);
    await writeChangeEvents(ctx, 'AR', '2026-12-03', 'AR-0', [
      event({
        state: 'AR',
        url: 'https://www.zz-finance.example.test/zz-ethics',
        host: 'www.zz-finance.example.test',
        site_key: 'finance_agency:finance-zz',
        category: 'finance_agency',
        page_kind: 'finance',
        kind: 'gone',
        change_sha256: null,
        text_sha256: null,
        observed_at: '2026-12-03T05:00:00.000Z',
      }),
    ]);
    await writeChangeEvents(ctx, 'US', '2026-12-03', 'US-0', [
      event({
        state: 'US',
        url: 'https://www.zz-national.example.test/zz-registration',
        host: 'www.zz-national.example.test',
        site_key: 'finance_agency:finance-zz-us',
        category: 'finance_agency',
        page_kind: 'finance',
        observed_at: '2026-12-03T06:00:00.000Z',
      }),
    ]);
    // Before `since`: not read.
    await writeChangeEvents(ctx, 'NC', '2026-11-30', 'NC-0', [
      event({ observed_at: '2026-11-30T04:30:00.000Z' }),
    ]);
    const changes = await watchedRegistrationChanges(ctx, '2026-12-01');
    expect(changes.map((c) => [c.state, c.day, c.page_kind, c.kind, c.host])).toEqual([
      ['AR', '2026-12-03', 'finance', 'gone', 'www.zz-finance.example.test'],
      ['NC', '2026-12-02', 'candidate_list_page', 'changed', 'www.zz-fixture.example.test'],
      ['NC', '2026-12-03', 'candidate_list_page', 'changed', 'www.zz-fixture.example.test'],
      ['US', '2026-12-03', 'finance', 'changed', 'www.zz-national.example.test'],
    ]);
  });

  it('returns nothing when no change file exists', async () => {
    expect(await watchedRegistrationChanges(context(), '2026-12-01')).toEqual([]);
  });
});

describe('watchedRegistrationSnapshots and internal snapshot pointer resolution', () => {
  it('captures candidate lists, finance pages, election notices, and new baselines while preserving two distinct same-day host events and staying idempotent on replay', async () => {
    const ctx = context();
    const firstPage = event({
      url: 'https://www.zz-fixture.example.test/zz-candidates/primary-2027',
      page_kind: 'candidate_list_page',
      kind: 'changed',
      change_sha256: 'b'.repeat(64),
      text_sha256: 'c'.repeat(64),
      observed_at: '2026-12-02T04:30:00.000Z',
    });
    const secondPageSameHostSameDay = event({
      url: 'https://www.zz-fixture.example.test/zz-candidates/municipal-2027',
      page_kind: 'candidate_list_page',
      kind: 'changed',
      change_sha256: 'd'.repeat(64),
      text_sha256: 'e'.repeat(64),
      observed_at: '2026-12-02T08:15:00.000Z',
    });
    const secondRevisionSamePageSameDay = event({
      url: 'https://www.zz-fixture.example.test/zz-candidates/primary-2027',
      page_kind: 'candidate_list_page',
      kind: 'changed',
      previous_change_sha256: 'b'.repeat(64),
      change_sha256: 'f'.repeat(64),
      text_sha256: '1'.repeat(64),
      observed_at: '2026-12-02T14:00:00.000Z',
    });
    const noticeBaseline = event({
      url: 'https://www.zz-fixture.example.test/zz-notices/filing-period',
      page_kind: 'notice',
      kind: 'new',
      previous_change_sha256: null,
      change_sha256: '2'.repeat(64),
      text_sha256: '3'.repeat(64),
      observed_at: '2026-12-02T05:00:00.000Z',
    });
    const ignoredRoster = event({
      url: 'https://www.zz-fixture.example.test/zz-roster',
      page_kind: 'roster',
      kind: 'changed',
    });

    const collected = collectWatchedSnapshotPointers([
      firstPage,
      secondPageSameHostSameDay,
      secondRevisionSamePageSameDay,
      noticeBaseline,
      ignoredRoster,
    ]);
    expect(collected.added).toBe(4);
    expect(collected.duplicates).toBe(0);
    expect(collected.pointers).toHaveLength(4);
    expect(collected.pointers.find((p) => p.page_kind === 'notice')?.is_baseline).toBe(true);
    expect(
      collected.pointers.find(
        (p) => p.url.endsWith('primary-2027') && p.change_sha256 === 'b'.repeat(64),
      )?.text_cache_key,
    ).toBe(`cache/text/${'c'.repeat(64)}.txt.gz`);

    // Identical replay (even with later observed_at) is a strict no-op and keeps earliest observed_at.
    const replay = collectWatchedSnapshotPointers(
      [
        { ...firstPage, observed_at: '2026-12-02T19:00:00.000Z' },
        secondPageSameHostSameDay,
        secondRevisionSamePageSameDay,
        noticeBaseline,
      ],
      { existing: collected.pointers },
    );
    expect(replay.added).toBe(0);
    expect(replay.duplicates).toBe(4);
    expect(replay.pointers).toEqual(collected.pointers);

    // Public projection strips path and excludes new baselines and notices.
    const firstPointer = collected.pointers[0];
    if (firstPointer === undefined) {
      throw new Error('expected first snapshot pointer');
    }
    const publicFromFirst = toPublicRegistrationPageChange(firstPointer);
    expect(publicFromFirst).not.toBeNull();
    expect(JSON.stringify(publicFromFirst)).not.toContain('zz-candidates');
    const noticePtr = collected.pointers.find((p) => p.page_kind === 'notice');
    expect(noticePtr ? toPublicRegistrationPageChange(noticePtr) : 'missing').toBeNull();

    // Bucket read & write round-trip + idempotent merge.
    await writeChangeEvents(ctx, 'NC', '2026-12-02', 'NC-0', [
      firstPage,
      secondPageSameHostSameDay,
      noticeBaseline,
    ]);
    const fromBucket = await watchedRegistrationSnapshots(ctx, '2026-12-01', { states: ['NC'] });
    expect(fromBucket).toHaveLength(3);

    const firstWrite = await writeWatchedSnapshotPointers(ctx.bucket, 'NC', '2026-12-02', [
      firstPointer,
    ]);
    expect(firstWrite.added).toBe(1);
    const secondWrite = await writeWatchedSnapshotPointers(
      ctx.bucket,
      'NC',
      '2026-12-02',
      collected.pointers,
    );
    expect(secondWrite.added).toBe(3);
    expect(secondWrite.total).toBe(4);
    const repeatWrite = await writeWatchedSnapshotPointers(
      ctx.bucket,
      'NC',
      '2026-12-02',
      collected.pointers,
    );
    expect(repeatWrite.added).toBe(0);
    expect(repeatWrite.total).toBe(4);

    const stored = await readWatchedSnapshotPointers(ctx.bucket, 'NC', '2026-12-02');
    expect(stored.pointers).toHaveLength(4);
  });

  it('resolves host-only public reports internally via stored snapshot pointers and retains missing-pointer reports as unresolved', async () => {
    const ctx = context();
    const pageA = event({
      url: 'https://www.zz-fixture.example.test/zz-candidates/county-east',
      change_sha256: 'b'.repeat(64),
      observed_at: '2026-12-02T04:30:00.000Z',
    });
    const pageB = event({
      url: 'https://www.zz-fixture.example.test/zz-candidates/county-west',
      change_sha256: 'd'.repeat(64),
      observed_at: '2026-12-02T06:00:00.000Z',
    });
    await writeChangeEvents(ctx, 'NC', '2026-12-02', 'NC-0', [pageA, pageB]);

    // Public report carries host only (never URL path).
    const publicReport = await watchedRegistrationChanges(ctx, '2026-12-01');
    expect(publicReport).toHaveLength(2);
    expect(JSON.stringify(publicReport)).not.toContain('county-east');
    expect(JSON.stringify(publicReport)).not.toContain('county-west');

    // Pure resolution against collected pointers resolves both exact document URLs.
    const firstPublic = publicReport[0];
    if (firstPublic === undefined) {
      throw new Error('expected public report entry');
    }
    const { pointers } = collectWatchedSnapshotPointers([pageA, pageB]);
    const pureResolved = resolvePublicPageChanges(
      [
        firstPublic,
        {
          state: 'NC',
          site_key: 'election_authority:zz-missing-board',
          category: 'election_authority',
          page_kind: 'candidate_list_page',
          host: 'www.zz-unindexed.example.test',
          kind: 'changed',
          day: '2026-12-02',
          observed_at: '2026-12-02T07:00:00.000Z',
        },
      ],
      pointers,
    );
    expect(pureResolved.resolved.map((p) => p.url)).toEqual([
      'https://www.zz-fixture.example.test/zz-candidates/county-east',
      'https://www.zz-fixture.example.test/zz-candidates/county-west',
    ]);
    expect(pureResolved.unresolved).toHaveLength(1);
    expect(pureResolved.unresolved[0]?.reason).toBe('snapshot_pointer_missing');

    // Bucket resolution falls back to raw crawl change events when pointer index is absent.
    const bucketResolved = await resolvePublicPageChangesFromBucket(ctx, publicReport);
    expect(bucketResolved.unresolved).toEqual([]);
    expect(bucketResolved.resolved.map((p) => p.url)).toEqual([
      'https://www.zz-fixture.example.test/zz-candidates/county-east',
      'https://www.zz-fixture.example.test/zz-candidates/county-west',
    ]);
  });
});

function sampleParseContext(): ParseContext {
  return {
    state: 'MO',
    today: '2027-01-15',
    checkedAt: '2027-01-15T12:00:00.000Z',
    jurisdictions: [
      { key: 'census:990001', kind: 'county', name: 'Sample County', parentKey: null },
      { key: 'census:990010', kind: 'city', name: 'Sampleville', parentKey: 'census:990001' },
      { key: 'census:990099', kind: 'county', name: 'Other County', parentKey: null },
    ],
    districts: [],
    offices: [
      {
        slug: 'mo-sampleville-mayor',
        title: 'Sampleville Mayor',
        jurisdictionKey: 'census:990010',
        districtKey: 'tiger:place:9900010',
        officeTypeId: 'mayor',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'mo-sample-county-commission',
        title: 'Sample County Commissioner District 1',
        jurisdictionKey: 'census:990001',
        districtKey: 'ward:99001:district-1',
        officeTypeId: 'county-commission',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'mo-other-county-sheriff',
        title: 'Other County Sheriff',
        jurisdictionKey: 'census:990099',
        districtKey: 'tiger:county:99099',
        officeTypeId: 'sheriff',
        seats: 1,
        placeholder: false,
      },
    ],
    elections: [
      {
        key: 'el-1',
        officeSlug: 'mo-sampleville-mayor',
        date: '2027-04-06',
        kind: 'general',
        party: null,
      },
      {
        key: 'el-2',
        officeSlug: 'mo-sample-county-commission',
        date: '2027-04-06',
        kind: 'general',
        party: null,
      },
      {
        key: 'el-3',
        officeSlug: 'mo-other-county-sheriff',
        date: '2027-04-06',
        kind: 'general',
        party: null,
      },
    ],
    tracks: [],
    officeholders: [],
  };
}

describe('candidate-list section diff and universal routing', () => {
  it('ignores daily menu and footer changes and detects only list-section changes', () => {
    const day1 = `
      <html><body>
        <header><nav>Menu Item A | Weather Alert 12/29</nav></header>
        <main>
          <h1>Candidate Filings</h1>
          <h2>Sampleville Mayor</h2>
          <p>Vote for 1</p>
          <ul><li>Jordan Sample</li><li>Taylor Example</li></ul>
        </main>
        <footer>Last Updated 2026-12-29</footer>
      </body></html>
    `;
    const day2ChromeOnly = `
      <html><body>
        <header><nav>Menu Item A | Holiday Closure 12/30 | New Banner</nav></header>
        <main>
          <h1>Candidate Filings</h1>
          <h2>Sampleville Mayor</h2>
          <p>Vote for 1</p>
          <ul><li>Jordan Sample</li><li>Taylor Example</li></ul>
        </main>
        <footer>Last Updated 2026-12-30 | Copyright 2027</footer>
      </body></html>
    `;
    const day3NewCandidate = day2ChromeOnly.replace(
      '<li>Taylor Example</li>',
      '<li>Taylor Example</li><li>Morgan Fixture</li>',
    );

    expect(extractCandidateListSection(day1).sectionText).not.toContain('Weather Alert');
    expect(compareCandidateListSections(day1, day2ChromeOnly).changed).toBe(false);
    expect(compareCandidateListSections(day2ChromeOnly, day3NewCandidate).changed).toBe(true);
  });

  it('routes changed candidate_list_page directly, enforcing jurisdiction/day match and plausible candidate counts', async () => {
    const pointer = buildWatchedSnapshotPointer(
      event({ state: 'MO', page_kind: 'candidate_list_page', kind: 'changed' }),
    );
    if (pointer === null) throw new Error('expected pointer');

    const html = `
      <html><body>
        <main>
          <h2>Sampleville Mayor</h2>
          <p>Vote for 1</p>
          <p>Jordan Sample</p>
          <p>Taylor Example</p>
          <h2>Other County Sheriff</h2>
          <p>Casey Outside</p>
          <h2>Sample County Commissioner District 1</h2>
          ${Array.from({ length: 18 }, (_, i) => `<p>Person${String.fromCharCode(65 + i)} Dumpname</p>`).join('\n')}
        </main>
      </body></html>
    `;

    const routed = await routeChangedCandidateListPage({
      pointer,
      currentBody: html,
      previousBody: null,
      parse: sampleParseContext(),
      electionDate: '2027-04-06',
      jurisdictionKey: 'census:990001',
    });

    expect(routed.routed).toBe(true);
    expect(routed.sectionChanged).toBe(true);
    expect(routed.accepted.map((c) => [c.officeSlug, c.candidateName])).toEqual([
      ['mo-sampleville-mayor', 'Jordan Sample'],
      ['mo-sampleville-mayor', 'Taylor Example'],
    ]);
    // Other County is rejected (wrong county), and the 18-name dump for 1 seat is rejected (implausible count).
    expect(routed.rejectedContests).toEqual([
      { officeText: 'Other County Sheriff', candidateCount: 1, reason: 'no_matching_contest' },
      {
        officeText: 'Sample County Commissioner District 1',
        candidateCount: 18,
        reason: 'implausible_candidate_count',
      },
    ]);
    expect(routed.needsReaderAlarm).toBe(false);

    // A changed candidate_list_page with no matched contests rings needsReaderAlarm.
    const unmatched = await routeChangedCandidateListPage({
      pointer,
      currentBody: '<main><h2>Unknown Office Title</h2><p>Jordan Sample</p></main>',
      previousBody: null,
      parse: sampleParseContext(),
      electionDate: '2027-04-06',
      jurisdictionKey: 'census:990001',
    });
    expect(unmatched.accepted).toEqual([]);
    expect(unmatched.needsReaderAlarm).toBe(true);

    // An image-only or unreadable candidate PDF raises needsReaderAlarm instead of throwing.
    const unreadablePdf = await routeChangedCandidateListPage({
      pointer,
      currentBody: new TextEncoder().encode('%PDF-1.4\n%%EOF\n'),
      previousBody: null,
      parse: sampleParseContext(),
      electionDate: '2027-04-06',
      jurisdictionKey: 'census:990001',
    });
    expect(unreadablePdf).toEqual({
      routed: true,
      sectionChanged: true,
      sectionSha256: null,
      accepted: [],
      rejectedContests: [],
      explicitNoCandidateContests: [],
      needsReaderAlarm: true,
    });
  });
});

describe('filing-page finder helper', () => {
  it('saves an address only when >= 3 name rows appear near an office keyword and rejects job portals', () => {
    const jobPortalHtml = `
      <html><head><title>County Careers and Job Openings</title></head>
      <body><main>
        <h1>Current Job Postings</h1>
        <p>Apply online for a job. Equal Opportunity Employer.</p>
        <h2>County Clerk</h2>
        <p>Alex Sample</p><p>Jordan Example</p><p>Casey Fixture</p>
      </main></body></html>
    `;
    const thinHomeHtml = `
      <html><body><main>
        <h1>Elections Home</h1>
        <h2>Mayor</h2>
        <p>Jordan Sample</p>
        <p>Taylor Example</p>
      </main></body></html>
    `;
    const candidatePageHtml = `
      <html><body><main>
        <h1>2027 Candidate Filings</h1>
        <h2>City Council</h2>
        <ul>
          <li>Jordan Sample</li>
          <li>Taylor Example</li>
          <li>Morgan Fixture</li>
        </ul>
      </main></body></html>
    `;

    const result = inspectFilingOfficePages([
      { kind: 'home', url: 'https://www.zz-county.example.test/', html: thinHomeHtml },
      {
        kind: 'election',
        url: 'https://www.governmentjobs.com/careers/zzcounty',
        html: jobPortalHtml,
      },
      {
        kind: 'candidate',
        url: 'https://www.zz-county.example.test/elections/candidates',
        html: candidatePageHtml,
      },
    ]);

    expect(result.savedUrl).toBe('https://www.zz-county.example.test/elections/candidates');
    expect(result.savedKind).toBe('candidate');
    expect(result.evaluations.find((e) => e.kind === 'election')?.rejectedReason).toBe(
      'job_portal',
    );
    expect(result.evaluations.find((e) => e.kind === 'home')?.rejectedReason).toBe(
      'insufficient_candidate_rows',
    );

    // Rejects a job portal even on a county domain when no valid candidate page exists.
    const onlyJob = inspectFilingOfficePages([
      {
        kind: 'candidate',
        url: 'https://www.zz-county.example.test/human-resources/openings',
        html: jobPortalHtml,
      },
    ]);
    expect(onlyJob.savedUrl).toBeNull();
    expect(onlyJob.evaluations[0]?.rejectedReason).toBe('job_portal');
  });
});

describe('parent-page link watching and 4-outcome list-vs-result reconciliation', () => {
  it('watches parent-page links for dated and opaque filenames and refuses sequential ID walks', () => {
    const prevHtml = `
      <a href="/DocumentCenter/View/9014">Candidate Listing 2026</a>
      <a href="/wp-content/uploads/2026/08/2026-Candidate-List.pdf">2026 List</a>
    `;
    const currHtml = `
      <a href="/DocumentCenter/View/9014">Candidate Listing 2026</a>
      <a href="/DocumentCenter/View/10542">2027 Official Candidate Listing</a>
      <a href="/wp-content/uploads/2027/02/2027-02-15-Candidate-List.pdf">2027 Candidate List</a>
    `;

    const diff = diffParentPageLinks(
      prevHtml,
      currHtml,
      'https://www.zz-county.example.test/elections',
    );
    expect(diff.added).toEqual([
      {
        url: 'https://www.zz-county.example.test/DocumentCenter/View/10542',
        label: '2027 Official Candidate Listing',
        linkKind: 'opaque_id',
      },
      {
        url: 'https://www.zz-county.example.test/wp-content/uploads/2027/02/2027-02-15-Candidate-List.pdf',
        label: '2027 Candidate List',
        linkKind: 'dated_filename',
      },
    ]);

    expect(
      isSequentialIdWalk([
        'https://www.zz-county.example.test/DocumentCenter/View/9014',
        'https://www.zz-county.example.test/DocumentCenter/View/9015',
        'https://www.zz-county.example.test/DocumentCenter/View/9016',
      ]),
    ).toBe(true);
    expect(
      isSequentialIdWalk([
        'https://www.zz-county.example.test/DocumentCenter/View/9014',
        'https://www.zz-county.example.test/DocumentCenter/View/10542',
      ]),
    ).toBe(false);
  });

  it('classifies all 4 reconciliation outcomes and allows 1-letter surname edit distance for the same office', () => {
    const recon = reconcileCandidateListAgainstResult({
      listedCandidates: [
        { candidateName: 'Jordan Sample', office: 'Mayor', body: 'Sampleville' },
        { candidateName: 'Taylor Smoth', office: 'City Council', body: 'Sampleville' },
        { candidateName: 'Morgan Unopposed', office: 'Mayor', body: 'Quiet Town' },
        { candidateName: 'Casey Drainage', office: 'Board Director', body: 'West Drainage Board' },
        { candidateName: 'Riley Missing', office: 'City Council', body: 'Sampleville' },
        { candidateName: 'Alex Faroff', office: 'City Council', body: 'Sampleville' },
      ],
      resultCandidates: [
        { candidateName: 'Jordan Sample', office: 'Mayor', body: 'Sampleville' },
        { candidateName: 'Taylor Smith', office: 'City Council', body: 'Sampleville' },
        { candidateName: 'Alex Different', office: 'City Council', body: 'Sampleville' },
      ],
      noVoteHeldBodies: new Set(['Quiet Town']),
    });

    expect(
      recon.items.map((item) => [item.candidateName, item.outcome, item.surnameEditDistance]),
    ).toEqual([
      ['Jordan Sample', 'found', 0],
      ['Taylor Smoth', 'found', 1],
      ['Morgan Unopposed', 'no_vote_held', null],
      ['Casey Drainage', 'body_not_in_result', null],
      ['Riley Missing', 'not_found', null],
      ['Alex Faroff', 'not_found', null],
    ]);
    expect(recon.counts).toEqual({
      found: 2,
      no_vote_held: 1,
      body_not_in_result: 1,
      not_found: 2,
    });
  });

  it('flags HTTP 200 responses under 500 bytes redirecting to /lander as dead parked pages (DN-214)', () => {
    expect(
      isParkedLanderResponse(
        200,
        '<html><head><meta http-equiv="refresh" content="0;url=/lander"></head></html>',
      ),
    ).toBe(true);
    expect(
      isParkedLanderResponse(
        200,
        '<html><body><script>window.location.href="/lander";</script></body></html>',
      ),
    ).toBe(true);
    // >= 500 bytes is NOT treated as a short parked redirect stub.
    expect(
      isParkedLanderResponse(
        200,
        `<html><body>${'x'.repeat(500)}<a href="/lander">lander</a></body></html>`,
      ),
    ).toBe(false);
    // Non-200 status or normal municipal homepage is not flagged.
    expect(isParkedLanderResponse(404, '<meta http-equiv="refresh" content="0;url=/lander">')).toBe(
      false,
    );
    expect(isParkedLanderResponse(200, '<html><body><h1>City of Sample</h1></body></html>')).toBe(
      false,
    );
  });

  it('compares weekly federal .gov municipal domains against official site tables (DN-214)', () => {
    const diff = diffFederalDotGovDomains(
      [
        { domain: 'samplecityga.gov', state: 'GA', city: 'Sample City', domainType: 'City' },
        { domain: 'www.existingtown.gov', state: 'AL', city: 'Existing Town', domainType: 'City' },
        { domain: 'countyagency.gov', state: 'GA', city: 'Sample County', domainType: 'County' },
        { domain: 'notgov.org', state: 'GA', city: 'Other City', domainType: 'City' },
      ],
      [['AL', 'census:100001', 'https://existingtown.gov/', 1]],
    );
    expect(diff.missingFromSiteTables).toEqual([
      { domain: 'samplecityga.gov', state: 'GA', city: 'Sample City', domainType: 'City' },
    ]);
    expect(diff.alreadyPresentCount).toBe(1);
    expect(diff.skippedNonCityCount).toBe(2);
  });

  it('registers early-2027 watch rules for GA Springfield (unannounced day), MD portal, and NH/VT March towns (DN-233, DN-50, DN-49)', () => {
    const byKey = new Map(SPRING_2027_LOCAL_WATCH_RULES.map((r) => [r.key, r]));
    const springfield = byKey.get('dn-233-ga-springfield-weekly-watch');
    expect(springfield?.cadence).toBe('weekly');
    expect(springfield?.electionDate).toBeNull();
    expect(springfield?.registryKeys).toEqual(['ga-springfield-city-clerk']);

    expect(byKey.get('dn-50-md-municipal-portal-daily')?.cadence).toBe('daily');
    expect(byKey.get('dn-49-nh-march-towns-daily')?.windowStart).toBe('2027-01-20');
    expect(byKey.get('dn-49-vt-march-towns-daily')?.windowStart).toBe('2027-01-25');
    expect(byKey.get('mo-wildwood-april-2027-watch')?.electionDate).toBe('2027-04-06');
    expect(byKey.get('mo-springfield-april-2027-watch')?.electionDate).toBe('2027-04-06');
  });

  it('parses Wildwood eight-ward candidate list and Springfield charter news item while stripping contact data', () => {
    const wildwoodHtml = `
      <main>
        <h1>Municipal Elections and Voting</h1>
        <p>Candidate Filings (as of December 23, 2026)</p>
        <p>* Denotes Incumbent</p>
        <h2>WARD ONE</h2>
        <p>Alex Meadow*</p>
        <p>Jordan Brook</p>
        <h2>WARD TWO</h2>
        <p>Casey Ridge</p>
        <h2>WARD EIGHT</h2>
        <p>Morgan Crest*</p>
      </main>
    `;
    const wildwood = parseWildwoodMunicipalFilingsHtml(wildwoodHtml);
    expect(wildwood.asOfDate).toBe('2026-12-23');
    expect(wildwood.candidates.map((c) => [c.ward, c.candidateName, c.isIncumbent])).toEqual([
      [1, 'Alex Meadow', true],
      [1, 'Jordan Brook', false],
      [2, 'Casey Ridge', false],
      [8, 'Morgan Crest', true],
    ]);

    const springfieldHtml = `
      <article>
        <h1>Four candidates file petitions for April 6, 2027 City Council election</h1>
        <p>Posted December 28, 2026</p>
        <p>Filing for Springfield charter offices closes January 19, 2027.</p>
        <p>General Seat A: Taylor Oak, Riley Cedar</p>
        <p>Zone 2: Devon Elm</p>
        <p>Zone 4: Avery Birch</p>
      </article>
    `;
    const springfield = parseSpringfieldCouncilNewsHtml(springfieldHtml);
    expect(springfield.announcedCount).toBe(4);
    expect(springfield.publishedDate).toBe('2026-12-28');
    expect(springfield.candidates.map((c) => [c.officeText, c.candidateName, c.closesOn])).toEqual([
      ['General Seat A', 'Taylor Oak', '2027-01-19'],
      ['General Seat A', 'Riley Cedar', '2027-01-19'],
      ['Zone 2', 'Devon Elm', '2027-01-19'],
      ['Zone 4', 'Avery Birch', '2027-01-19'],
    ]);
  });

  it('runs the filing-office watch step across open windows, writes pointers, routes changed pages, evaluates alarms, and feeds watched_fan_out', async () => {
    const bucket = createMemoryBucket();
    const candidateHtml = `
      <html><body>
        <main>
          <h1>April 6, 2027 Candidate Filings</h1>
          <h2>City Council Ward 1</h2>
          <ul>
            <li>Alex Meadow</li>
            <li>Jordan Brook</li>
            <li>Casey Ridge</li>
          </ul>
        </main>
      </body></html>
    `;
    const jobPortalHtml = `
      <html><head><title>Human Resources Job Openings</title></head>
      <body><h1>Career Opportunities</h1><p>Apply online for a job. Full-time positions.</p></body></html>
    `;

    const offices: FilingOfficeEntry[] = [
      {
        id: 'mo-sample-proven-clerk',
        state: 'MO',
        name: 'Sample MO Clerk',
        jurisdiction_key: 'county:29999',
        level: 'county',
        contests_covered: ['city'],
        watch_url: 'https://clerk-mo.example.test/candidates',
        first_signal_route: null,
        proof_route: 'https://clerk-mo.example.test/candidates',
        backup_route: null,
        link_watch_mode: 'fixed_url',
        last_checked_on: '2026-12-20',
        last_new_candidate_on: null,
        seats_estimated: 12,
        proven: true,
      },
      {
        id: 'wi-sample-unproven-jobs',
        state: 'WI',
        name: 'Sample WI Jobs Redirect',
        jurisdiction_key: null,
        level: 'city',
        contests_covered: ['city'],
        watch_url: 'https://jobs-wi.example.test/careers',
        first_signal_route: null,
        proof_route: null,
        backup_route: null,
        link_watch_mode: 'parent_page_links',
        last_checked_on: null,
        last_new_candidate_on: null,
        seats_estimated: 5,
        proven: false,
      },
      {
        id: 'mo-sample-unaddressed',
        state: 'MO',
        name: 'Unaddressed MO Office',
        jurisdiction_key: null,
        level: 'city',
        contests_covered: ['city'],
        watch_url: null,
        first_signal_route: null,
        proof_route: null,
        backup_route: null,
        link_watch_mode: 'unknown',
        last_checked_on: null,
        last_new_candidate_on: null,
        seats_estimated: 4,
        proven: false,
      },
    ];

    const moParse: ParseContext = {
      state: 'MO',
      today: '2027-01-04',
      checkedAt: '2027-01-04T15:29:00.000Z',
      jurisdictions: [
        { key: 'county:29999', kind: 'county', name: 'Sample County', parentKey: 'state:MO' },
      ],
      districts: [],
      offices: [
        {
          slug: 'mo-sample-city-council-ward-1',
          jurisdictionKey: 'county:29999',
          officeTypeId: 'city-council',
          title: 'City Council Ward 1',
          districtKey: 'county:29999',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [
        {
          key: 'mo-sample-ward-1-2027-04-06',
          officeSlug: 'mo-sample-city-council-ward-1',
          date: '2027-04-06',
          kind: 'general',
          party: null,
        },
      ],
      tracks: [],
      officeholders: [],
    };

    const fetcher = {
      fetch: () => Promise.reject(new Error('unused')),
      download: () => Promise.reject(new Error('unused')),
      async stream(
        req: { url: string },
        consume: (
          body: Readable,
          meta: { status: number; finalUrl: string; contentType: string | null },
        ) => Promise<'done' | 'abort'>,
      ) {
        const body = req.url.includes('clerk-mo.example.test') ? candidateHtml : jobPortalHtml;
        const bytes = Buffer.from(body, 'utf8');
        const verdict = await consume(Readable.from([bytes]), {
          status: 200,
          finalUrl: req.url,
          contentType: 'text/html',
        });
        return {
          kind: 'streamed' as const,
          status: 200,
          finalUrl: req.url,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          aborted: verdict === 'abort',
        };
      },
    } as unknown as Fetcher;

    const ctx = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2027-01-04T15:29:00.000Z'),
      runId: 'office-watch-test',
    });
    const result = await runFilingOfficeWatchStep(ctx, {
      offices,
      maxRequests: 10,
      zoneOf: () => 'America/Chicago',
      parseByState: new Map([['MO', moParse]]),
    });

    expect(result.officesLoaded).toBe(3);
    expect(result.openWindowOffices).toBe(3);
    expect(result.fetched).toBe(2);
    expect(result.changed).toBe(1);
    expect(result.pointersWritten).toBe(1);
    expect(result.rejectedJobPortals).toEqual(['wi-sample-unproven-jobs']);
    expect(result.acceptedCandidates.map((c) => c.candidateName)).toEqual([
      'Alex Meadow',
      'Jordan Brook',
      'Casey Ridge',
    ]);
    // Open-window office with no address fires open_window_no_address alarm and 48h stale alarm.
    expect(
      result.alarms.some(
        (a) => a.officeId === 'mo-sample-unaddressed' && a.kind === 'open_window_no_address',
      ),
    ).toBe(true);
    expect(result.stale48hOfficeIds).toContain('mo-sample-unaddressed');

    // Stored pointers flow directly into runOrderedWatchedChangesFanOut so pointers > 0!
    const fanOut = await runOrderedWatchedChangesFanOut(ctx, {
      coverageRecords: [],
      states: ['MO'],
    });
    expect(fanOut.orderedPointers.length).toBeGreaterThan(0);
    expect(fanOut.orderedPointers[0]?.site_key).toBe('filing-office:mo-sample-proven-clerk');
  });

  it('wires official discovered filing URLs from other-lane-urls.json into the filing office watch list without duplicating curated URLs', async () => {
    const discoveredEntries = watchedDiscoveredFilingUrls();
    expect(discoveredEntries.length).toBeGreaterThan(30);

    const converted = discoveredFilingOffices(discoveredEntries);
    expect(converted.length).toBeGreaterThan(30);
    expect(converted.every((entry) => entry.watch_url !== null && !entry.proven)).toBe(true);

    // Curated office URL takes precedence over duplicate discovered URL.
    const first = discoveredEntries[0];
    expect(first).toBeDefined();
    if (first === undefined) return;
    const curated: FilingOfficeEntry = {
      id: 'curated-existing-office',
      state: first.state,
      name: 'Curated Existing Clerk',
      jurisdiction_key: null,
      level: 'city',
      contests_covered: ['local'],
      watch_url: first.url,
      first_signal_route: null,
      proof_route: null,
      backup_route: null,
      link_watch_mode: 'fixed_url',
      last_checked_on: null,
      last_new_candidate_on: null,
      seats_estimated: 5,
      proven: true,
    };
    const merged = mergeDiscoveredFilingOffices([curated], discoveredEntries);
    expect(merged).toHaveLength(1 + converted.length - 1);
    expect(merged[0]?.id).toBe('curated-existing-office');

    // runFilingOfficeWatchStep loads discovered URLs when includeDiscoveredFilingUrls is true.
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: NO_FETCHER,
      now: new Date('2027-01-04T15:29:00.000Z'),
      runId: 'discovered-filing-watch-test',
    });
    const res = await runFilingOfficeWatchStep(ctx, {
      offices: [],
      includeDiscoveredFilingUrls: true,
      maxRequests: 0,
      zoneOf: () => 'America/Chicago',
    });
    expect(res.officesLoaded).toBe(converted.length);
  });
});
