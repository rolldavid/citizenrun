import { describe, expect, it } from 'vitest';
import { BResultSchema, looksPersonal } from '@citizenrun/shared';
import type { ParseContext } from '../../filings/types.ts';
import { DISCOVERED_FORBIDDEN_HOSTS } from '../../lib/exa-discovered.ts';
import type {
  DiscoveredElectionNotice,
  DiscoveredMeetingPortal,
} from '../../lib/exa-discovered.ts';
import { createRunContext } from '../../lib/runner.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import { containsAnyPii } from '../audit-rosters/officer-page-extract.ts';
import {
  DEFAULT_MAX_DISCOVERED_CANVASS_PDFS_PER_STATE,
  UnverifiedElectionReviewLeadsReportSchema,
  canonicalizeDiscoveredUrl,
  collectCuratedCountyResultsUrlsSync,
  collectUnverifiedElectionReviewLeads,
  emitUnverifiedElectionReviewLeads,
  inferCanvassElectionDateHint,
  ingestDiscoveredCountyCanvassesForState,
  loadDiscoveredCanvassPdfs,
  loadDiscoveredCanvassPdfsSync,
  parseDiscoveredCanvassPdf,
  resolveDiscoveredCanvassTalliesToResults,
  selectRotatingDiscoveredCanvassSlice,
  stripCanvassTallyPii,
  unverifiedElectionLeadsKey,
  type DiscoveredCanvassPdfTarget,
} from './discovered-county-canvasses.ts';
import type { InventoryResolveContext } from './contest.ts';

const SAMPLE_OFFICIAL_CANVASS_LINES = [
  'Official Results',
  'Sample County, Illinois',
  'Consolidated Election - April 1, 2025',
  'Statistics',
  'Ballots Cast - Total 2,500',
  'Mayor - City of Sample',
  'Vote For 1',
  'Alex Rivera 1,240',
  'Jordan Ellis 980',
  'Write-In 12',
  'Total Votes 2,232',
];

const SAMPLE_CANVASS_WITH_PII_LINES = [
  'OFFICIAL CANVASS SUMMARY REPORT',
  'Sample County, Illinois',
  'Consolidated Election - April 1, 2025',
  'CERTIFIED OFFICIAL RESULTS',
  'County Clerk - Contact clerk@samplecounty.example.test 555-0142',
  'Vote For 1',
  'Morgan Brooks 123 Main St, Springfield, IL 62701 845',
  'Taylor Grant PO Box 412 612',
  'Total Votes 1,457',
];

const SAMPLE_UNOFFICIAL_CANVASS_LINES = [
  'UNOFFICIAL ELECTION NIGHT RESULTS',
  'Sample County, Illinois',
  'Consolidated Election - April 1, 2025',
  'Mayor - City of Sample',
  'Vote For 1',
  'Alex Rivera 400',
  'Jordan Ellis 350',
  'Total Votes 750',
];

describe('discovered county canvass PDFs and unverified election review leads', () => {
  it('loads verified official canvass_filing, mirror_revize_canvass, and mirror_s3_canvass PDFs across states deduplicated against curated sources', async () => {
    const syncTargets = loadDiscoveredCanvassPdfsSync();
    const asyncTargets = await loadDiscoveredCanvassPdfs();
    expect(syncTargets).toEqual(asyncTargets);

    const byOrigin = new Map<string, number>();
    const states = new Set<string>();
    const seenUrls = new Set<string>();
    const curated = collectCuratedCountyResultsUrlsSync();

    for (const target of syncTargets) {
      byOrigin.set(target.origin, (byOrigin.get(target.origin) ?? 0) + 1);
      states.add(target.state);
      const canonical = canonicalizeDiscoveredUrl(target.url);
      expect(canonical).not.toBeNull();
      expect(curated.has(canonical ?? '')).toBe(false);
      expect(seenUrls.has(canonical ?? '')).toBe(false);
      seenUrls.add(canonical ?? '');
      expect(looksPersonal(target.url)).toBe(false);
      expect(containsAnyPii(target.url)).toBe(false);
      for (const bad of DISCOVERED_FORBIDDEN_HOSTS) {
        expect(target.host === bad || target.host.endsWith(`.${bad}`)).toBe(false);
      }
      expect(target.url).not.toMatch(/\b(?:unofficial|election[-_\s]?night|preliminary|enight)\b/i);
    }

    expect(byOrigin.get('canvass_filing') ?? 0).toBeGreaterThan(600);
    expect(byOrigin.get('mirror_revize_canvass') ?? 0).toBeGreaterThan(250);
    expect(byOrigin.get('mirror_s3_canvass') ?? 0).toBeGreaterThan(150);
    expect(states.size).toBeGreaterThanOrEqual(48);
  });

  it('excludes forbidden hosts, official: false rows, unofficial URLs, and curated duplicates', () => {
    const notices: readonly DiscoveredElectionNotice[] = [
      {
        state: 'TX',
        geoid: '48201',
        name: 'Sample County',
        bucket: 'canvass_filing',
        url: 'https://elections.samplecounty.gov/2025/official-canvass.pdf',
        host: 'elections.samplecounty.gov',
        isPdf: true,
        official: true,
      },
      {
        state: 'TX',
        geoid: '48201',
        name: 'Sample County',
        bucket: 'canvass_filing',
        url: 'https://ballotpedia.org/2025/canvass.pdf',
        host: 'ballotpedia.org',
        isPdf: true,
        official: true,
      },
      {
        state: 'TX',
        geoid: '48201',
        name: 'Sample County',
        bucket: 'canvass_filing',
        url: 'https://aggregator.example.test/2025/canvass.pdf',
        host: 'aggregator.example.test',
        isPdf: true,
        official: false,
      },
      {
        state: 'TX',
        geoid: '48201',
        name: 'Sample County',
        bucket: 'canvass_filing',
        url: 'https://elections.samplecounty.gov/2025/unofficial-election-night.pdf',
        host: 'elections.samplecounty.gov',
        isPdf: true,
        official: true,
      },
      {
        state: 'TX',
        geoid: '48201',
        name: 'Sample County',
        bucket: 'canvass_filing',
        url: 'https://elections.samplecounty.gov/2025/already-curated.pdf',
        host: 'elections.samplecounty.gov',
        isPdf: true,
        official: true,
      },
      {
        state: 'TX',
        geoid: '48201',
        name: 'Sample County',
        bucket: 'off_ballot_cancel',
        url: 'https://elections.samplecounty.gov/2025/cancel-notice.pdf',
        host: 'elections.samplecounty.gov',
        isPdf: true,
        official: true,
      },
    ];
    const portals: readonly DiscoveredMeetingPortal[] = [
      {
        state: 'TX',
        platform: 'revize',
        bucket: 'mirror_revize_canvass',
        url: 'https://cms2.revize.com/revize/sampletx/2025-canvass.pdf',
        host: 'cms2.revize.com',
        isPdf: true,
        crawlable: true,
        official: true,
      },
      {
        state: 'TX',
        platform: 's3_canvass',
        bucket: 'mirror_s3_canvass',
        url: 'https://sample-county-results.s3.us-east-2.amazonaws.com/2025-summary.pdf',
        host: 'sample-county-results.s3.us-east-2.amazonaws.com',
        isPdf: true,
        crawlable: true,
        official: true,
      },
      {
        state: 'TX',
        platform: 's3_canvass',
        bucket: 'mirror_s3_canvass',
        url: 'https://sample-county-results.s3.us-east-2.amazonaws.com/not-crawlable.pdf',
        host: 'sample-county-results.s3.us-east-2.amazonaws.com',
        isPdf: true,
        crawlable: false,
        official: true,
      },
    ];

    const targets = loadDiscoveredCanvassPdfsSync({
      state: 'TX',
      electionNotices: notices,
      meetingPortals: portals,
      curatedUrls: new Set(['https://elections.samplecounty.gov/2025/already-curated.pdf']),
    });

    expect(targets.map((t) => [t.origin, t.url])).toEqual([
      ['canvass_filing', 'https://elections.samplecounty.gov/2025/official-canvass.pdf'],
      ['mirror_revize_canvass', 'https://cms2.revize.com/revize/sampletx/2025-canvass.pdf'],
      [
        'mirror_s3_canvass',
        'https://sample-county-results.s3.us-east-2.amazonaws.com/2025-summary.pdf',
      ],
    ]);
  });

  it('rotates deterministically across bounded nightly and weekly slices and visits every target over a cycle', () => {
    expect(DEFAULT_MAX_DISCOVERED_CANVASS_PDFS_PER_STATE).toBe(20);
    const targets: DiscoveredCanvassPdfTarget[] = Array.from({ length: 45 }, (_, idx) => ({
      state: 'TX',
      origin: 'canvass_filing',
      bucket: 'canvass_filing',
      url: `https://county-${String(idx).padStart(2, '0')}.example.gov/canvass.pdf`,
      host: `county-${String(idx).padStart(2, '0')}.example.gov`,
      geoid: `48${String(idx).padStart(3, '0')}`,
      countyName: `Sample ${String(idx)} County`,
      unitKey: null,
      electionYearHint: 2025,
    }));

    const visitedNightly = new Set<string>();
    const seenSliceIndices = new Set<number>();
    for (const day of ['2026-12-01', '2026-12-02', '2026-12-03']) {
      const selected = selectRotatingDiscoveredCanvassSlice(targets, {
        today: day,
        cadence: 'nightly',
      });
      expect(selected.totalEligible).toBe(45);
      expect(selected.totalSlices).toBe(3);
      expect(selected.slice.length).toBeLessThanOrEqual(20);
      seenSliceIndices.add(selected.sliceIndex);
      for (const item of selected.slice) visitedNightly.add(item.url);
    }
    expect(seenSliceIndices.size).toBe(3);
    expect(visitedNightly.size).toBe(45);

    // Weekly cadence holds the same slice within one week and advances the next week.
    const w1a = selectRotatingDiscoveredCanvassSlice(targets, {
      today: '2026-12-03',
      cadence: 'weekly',
    });
    const w1b = selectRotatingDiscoveredCanvassSlice(targets, {
      today: '2026-12-04',
      cadence: 'weekly',
    });
    const w2 = selectRotatingDiscoveredCanvassSlice(targets, {
      today: '2026-12-10',
      cadence: 'weekly',
    });
    expect(w1a.sliceIndex).toBe(w1b.sliceIndex);
    expect(w2.sliceIndex).not.toBe(w1a.sliceIndex);
  });

  it('parses official county canvass lines, strips inline PII, rejects unofficial headers, and resolves non-colliding BResult rows', async () => {
    const target: DiscoveredCanvassPdfTarget = {
      state: 'IL',
      origin: 'canvass_filing',
      bucket: 'canvass_filing',
      url: 'https://samplecounty.example.gov/elections/2025-04-01-official-canvass.pdf',
      host: 'samplecounty.example.gov',
      geoid: '17999',
      countyName: 'Sample County',
      unitKey: null,
      electionYearHint: 2025,
    };

    const parsed = await parseDiscoveredCanvassPdf({
      target,
      lines: SAMPLE_OFFICIAL_CANVASS_LINES,
      today: '2026-12-20',
    });
    expect(parsed.certification.accepted).toBe(true);
    expect(parsed.certifiedStated).toBe(true);
    expect(parsed.electionDate).toBe('2025-04-01');
    expect(parsed.tallies).toHaveLength(1);
    expect(parsed.tallies[0]?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Alex Rivera', 1240],
      ['Jordan Ellis', 980],
    ]);

    // Unofficial election-night canvass MUST be rejected.
    await expect(
      parseDiscoveredCanvassPdf({
        target,
        lines: SAMPLE_UNOFFICIAL_CANVASS_LINES,
        today: '2026-12-20',
      }),
    ).rejects.toThrow(/unofficial|election/i);

    // Inline PII (emails, phones, street addresses, PO boxes) MUST be stripped cleanly.
    const parsedPii = await parseDiscoveredCanvassPdf({
      target,
      lines: SAMPLE_CANVASS_WITH_PII_LINES,
      today: '2026-12-20',
    });
    expect(parsedPii.piiStrippedCount).toBeGreaterThanOrEqual(2);
    for (const tally of parsedPii.tallies) {
      expect(looksPersonal(tally.contestName)).toBe(false);
      expect(containsAnyPii(tally.contestName)).toBe(false);
      for (const cand of tally.candidates) {
        expect(looksPersonal(cand.name)).toBe(false);
        expect(containsAnyPii(cand.name)).toBe(false);
      }
    }

    // Direct tally PII scrubber unit check
    const scrubbed = stripCanvassTallyPii({
      contestName: 'Mayor contact mayor@sample.example.test 555-0199',
      jurisdictionText: 'Sample County',
      districtText: null,
      partyText: null,
      electionLabel: '2025 Official Canvass',
      magnitude: 1,
      candidates: [
        { name: 'Casey Reed 456 Oak Ave', partyText: null, votes: 300, writeIn: false },
        { name: 'clerk@sample.example.test', partyText: null, votes: 10, writeIn: false },
      ],
      writeInTotal: 0,
    });
    expect(scrubbed).not.toBeNull();
    expect(scrubbed?.stripped).toBeGreaterThanOrEqual(3);
    expect(scrubbed?.tally.contestName).not.toContain('@');
    expect(scrubbed?.tally.candidates.map((c) => c.name)).toEqual(['Casey Reed']);

    // Election date inference refuses future dates relative to today.
    expect(
      inferCanvassElectionDateHint(
        'https://sample.example.gov/2026-11-03-canvass.pdf',
        null,
        '2026-10-01',
      ),
    ).toBeNull();
    expect(
      inferCanvassElectionDateHint(
        'https://sample.example.gov/2025-04-01-canvass.pdf',
        null,
        '2026-10-01',
      ),
    ).toBe('2025-04-01');

    // Feed parsed county canvass tallies into contest resolution -> BResult rows.
    const parseContext: ParseContext = {
      state: 'IL',
      today: '2026-12-20',
      checkedAt: '2026-12-20T12:00:00.000Z',
      jurisdictions: [
        { key: 'census:142999', kind: 'city', name: 'Sample', parentKey: 'census:141999' },
        { key: 'census:141999', kind: 'county', name: 'Sample County', parentKey: 'state:IL' },
      ],
      districts: [{ key: 'census:142999', jurisdictionKey: 'census:142999', name: 'Sample' }],
      offices: [
        {
          slug: 'il-sample-city-mayor',
          title: 'Mayor',
          officeTypeId: 'mayor',
          jurisdictionKey: 'census:142999',
          districtKey: 'census:142999',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const inventory: InventoryResolveContext = {
      state: 'IL',
      rules: [
        {
          state: 'IL',
          source: 'county-local-vote-papers',
          office_pattern: '^Mayor\\s*-\\s*City of (?<unit>.+)$',
          office_type_id: 'mayor',
          unit_kind: 'city',
          unit_from: 'unit',
          strip_words: [],
          district_from: 'none',
          title: 'Mayor',
        },
      ],
      units: [
        {
          key: 'census:142999',
          kind: 'city',
          name: 'Sample',
          folded: 'sample',
          countyGeoids: ['17999'],
          active: true,
        },
        {
          key: 'census:141999',
          kind: 'county',
          name: 'Sample County',
          folded: 'sample county',
          countyGeoids: ['17999'],
          active: true,
        },
      ],
      offices: [
        {
          slug: 'il-sample-city-mayor',
          identity: 'contest:census:142999|mayor|all',
          jurisdiction_key: 'census:142999',
          office_type_id: 'mayor',
          district_key: 'census:142999',
          title: 'Mayor',
          seats: 1,
          placeholder: false,
          seat_count_known: true,
          chosen_by: 'elected',
        },
      ],
    };

    const resolved = resolveDiscoveredCanvassTalliesToResults({
      state: 'IL',
      entries: [parsed],
      parseContext,
      inventory,
      today: '2026-12-20',
      checkedAt: '2026-12-20T12:00:00.000Z',
    });
    expect(resolved.rows).toHaveLength(1);
    expect(BResultSchema.safeParse(resolved.rows[0]).success).toBe(true);
    expect(resolved.rows[0]).toMatchObject({
      office_key: 'il-sample-city-mayor',
      election_date: '2025-04-01',
      total_votes: 2232,
      winner_votes: 1240,
      certified: true,
      source_url: target.url,
    });

    // Existing curated source_keys are NEVER overwritten.
    const deduped = resolveDiscoveredCanvassTalliesToResults({
      state: 'IL',
      entries: [parsed],
      parseContext,
      inventory,
      existingSourceKeys: new Set([resolved.rows[0]?.source_key ?? '']),
      today: '2026-12-20',
      checkedAt: '2026-12-20T12:00:00.000Z',
    });
    expect(deduped.rows).toEqual([]);
  });

  it('enforces per-state timeout budget and per-PDF error isolation cleanly', async () => {
    const run = scriptedRun(() => undefined, new Date('2026-12-20T12:00:00.000Z'));
    const targets: DiscoveredCanvassPdfTarget[] = [
      {
        state: 'TX',
        origin: 'canvass_filing',
        bucket: 'canvass_filing',
        url: 'https://a.example.gov/1.pdf',
        host: 'a.example.gov',
        geoid: '48001',
        countyName: 'Alpha County',
        unitKey: null,
        electionYearHint: 2025,
      },
      {
        state: 'TX',
        origin: 'canvass_filing',
        bucket: 'canvass_filing',
        url: 'https://b.example.gov/2.pdf',
        host: 'b.example.gov',
        geoid: '48003',
        countyName: 'Beta County',
        unitKey: null,
        electionYearHint: 2025,
      },
    ];

    const outcome = await ingestDiscoveredCountyCanvassesForState(run.ctx, 'TX', {
      targets,
      timeoutMs: 40,
      perPdfTimeoutMs: 25,
      fetchPdf: async (url) => {
        if (url.includes('a.example.gov')) {
          return { ok: false, reason: 'http_status' };
        }
        await new Promise((resolve) => setTimeout(resolve, 120));
        return { ok: true, bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]) };
      },
    });

    expect(outcome.attempted).toBe(2);
    expect(outcome.failed).toBe(1);
    expect(outcome.timedOut).toBe(true);
    expect(outcome.parsed).toBe(0);
  });

  it('emits zero-PII unverified review leads for all 457 off_ballot_cancel and 20 special_election_vacancy URLs with verified: false and auto_proof: false', async () => {
    const allLeads = collectUnverifiedElectionReviewLeads({ today: '2026-12-20' });
    const cancels = allLeads.filter((l) => l.bucket === 'off_ballot_cancel');
    const vacancies = allLeads.filter((l) => l.bucket === 'special_election_vacancy');

    expect(cancels.length).toBe(457);
    expect(vacancies.length).toBe(20);
    for (const lead of allLeads) {
      expect(lead.verified).toBe(false);
      expect(lead.auto_proof).toBe(false);
      expect(lead.review_required).toBe(true);
      expect(looksPersonal(lead.url)).toBe(false);
      expect(containsAnyPii(lead.url)).toBe(false);
      if (lead.county_name !== null) {
        expect(looksPersonal(lead.county_name)).toBe(false);
        expect(containsAnyPii(lead.county_name)).toBe(false);
      }
    }

    // End-to-end emission persists validated JSON to bucket and logs structured summary without mutating results/officeholders.
    const bucket = createMemoryBucket();
    const logger = captureLogger();
    const run = scriptedRun(() => undefined, new Date('2026-12-20T12:00:00.000Z'));
    const ctx = createRunContext({
      env: run.ctx.env,
      now: new Date('2026-12-20T12:00:00.000Z'),
      bucket,
      fetcher: run.ctx.fetcher,
      log: logger.log,
    });

    const report = await emitUnverifiedElectionReviewLeads(ctx, 'AZ');
    expect(report.verified).toBe(false);
    expect(report.auto_proof).toBe(false);
    expect(report.counts.off_ballot_cancel).toBeGreaterThan(0);
    expect(report.counts.special_election_vacancy).toBeGreaterThan(0);
    expect(report.counts.total).toBe(
      report.counts.off_ballot_cancel + report.counts.special_election_vacancy,
    );

    const persisted = await bucket.getJson(
      unverifiedElectionLeadsKey('AZ'),
      UnverifiedElectionReviewLeadsReportSchema,
    );
    expect(persisted).toEqual(report);
    expect(
      logger.lines.some(
        (line) =>
          (line.parsed['msg'] ?? line.parsed['event']) === 'discovered_election_leads.emitted' &&
          line.parsed['state'] === 'AZ' &&
          line.parsed['verified'] === false &&
          line.parsed['auto_proof'] === false,
      ),
    ).toBe(true);
  });
});
