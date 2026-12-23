import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSources } from './data-files.ts';
import { loadFundingFiles } from './data-files-funding.ts';
import type { LinkEntry } from './data-files-funding.ts';
import { repoRoot } from './paths.ts';
import {
  SHARED_CRAWL_ADAPTER_URLS,
  findCadenceScheduleViolations,
  findDuplicateAdapterUrls,
  findMoneyLinkIntegrityViolations,
} from './sources-audit.ts';

describe('duplicate crawl-host adapter URL guard', () => {
  it('passes with zero unallowlisted duplicate adapter URLs in committed data/sources.yaml', async () => {
    const sources = await loadSources();
    expect(findDuplicateAdapterUrls(sources)).toEqual([]);
  });

  it('catches accidental duplicate primary URLs and unexpected third entries on allowlisted URLs', () => {
    const allowlistedUrl = Object.keys(SHARED_CRAWL_ADAPTER_URLS)[0] ?? 'https://example.gov/page';
    const allowedIds = SHARED_CRAWL_ADAPTER_URLS[allowlistedUrl] ?? ['a', 'b'];

    // Legitimate allowlisted pair passes cleanly.
    expect(
      findDuplicateAdapterUrls(
        allowedIds.map((id) => ({
          id,
          kind: 'crawl_host' as const,
          fetch_class: 'adapter' as const,
          url: allowlistedUrl,
        })),
      ),
    ).toEqual([]);

    // Adding an accidental duplicate URL fails.
    const dupes = findDuplicateAdapterUrls([
      {
        id: 'zz-roster-a',
        kind: 'crawl_host',
        fetch_class: 'adapter',
        url: 'https://sos.zz.gov/officials',
      },
      {
        id: 'zz-roster-b',
        kind: 'crawl_host',
        fetch_class: 'adapter',
        url: 'https://sos.zz.gov/officials',
      },
      // Non-adapter crawl_host entries do not trigger the adapter URL guard.
      {
        id: 'zz-crawl-a',
        kind: 'crawl_host',
        fetch_class: 'crawl',
        url: 'https://sos.zz.gov/crawl-only',
      },
      {
        id: 'zz-crawl-b',
        kind: 'crawl_host',
        fetch_class: 'crawl',
        url: 'https://sos.zz.gov/crawl-only',
      },
    ]);
    expect(dupes).toEqual([
      {
        url: 'https://sos.zz.gov/officials',
        sourceIds: ['zz-roster-a', 'zz-roster-b'],
        unexpectedIds: ['zz-roster-a', 'zz-roster-b'],
      },
    ]);

    // A third unexpected adapter on an allowlisted shared URL is still caught.
    const third = findDuplicateAdapterUrls([
      ...allowedIds.map((id) => ({
        id,
        kind: 'crawl_host' as const,
        fetch_class: 'adapter' as const,
        url: allowlistedUrl,
      })),
      {
        id: 'zz-extra-accidental',
        kind: 'crawl_host',
        fetch_class: 'adapter',
        url: allowlistedUrl,
      },
    ]);
    expect(third).toHaveLength(1);
    expect(third[0]?.unexpectedIds).toEqual(['zz-extra-accidental']);
  });
});

describe('schedule and cadence parity guard', () => {
  it('passes across all active read sources in committed data/sources.yaml', async () => {
    const sources = await loadSources();
    expect(findCadenceScheduleViolations(sources)).toEqual([]);
  });

  it('rejects hourly_in_filing_window paired with a daily-only cron and daily paired with weekly', () => {
    const violations = findCadenceScheduleViolations([
      {
        id: 'zz-filings-bad',
        forbidden: false,
        cadence: 'hourly_in_filing_window',
        schedule: {
          workflow: 'pipeline-snapshots.yml',
          job: 'snapshots',
          cron: '53 5 * * *',
        },
      },
      {
        id: 'zz-filings-good',
        forbidden: false,
        cadence: 'hourly_in_filing_window',
        schedule: {
          workflow: 'pipeline-filings.yml',
          job: 'filings',
          cron: '29 * * * *',
        },
      },
      {
        id: 'zz-daily-bad',
        forbidden: false,
        cadence: 'daily',
        schedule: {
          workflow: 'pipeline-crawl.yml',
          job: 'collect',
          cron: '37 2 * * 0',
        },
      },
      {
        id: 'zz-weekly-bad',
        forbidden: false,
        cadence: 'weekly',
        schedule: {
          workflow: 'pipeline-base.yml',
          job: 'coops',
          cron: '13 4 1 * *',
        },
      },
      {
        id: 'zz-weekly-good',
        forbidden: false,
        cadence: 'weekly',
        schedule: {
          workflow: 'pipeline-local.yml',
          job: 'local-bodies',
          cron: '17 3 * * *',
        },
      },
    ]);

    expect(violations).toEqual([
      {
        sourceId: 'zz-daily-bad',
        cadence: 'daily',
        workflow: 'pipeline-crawl.yml',
        job: 'collect',
        cron: '37 2 * * 0',
        reason: 'daily_cadence_below_daily',
      },
      {
        sourceId: 'zz-filings-bad',
        cadence: 'hourly_in_filing_window',
        workflow: 'pipeline-snapshots.yml',
        job: 'snapshots',
        cron: '53 5 * * *',
        reason: 'hourly_filing_window_not_hourly',
      },
      {
        sourceId: 'zz-weekly-bad',
        cadence: 'weekly',
        workflow: 'pipeline-base.yml',
        job: 'coops',
        cron: '13 4 1 * *',
        reason: 'weekly_cadence_below_weekly',
      },
    ]);
  });
});

describe('money link tier and ambiguity guard', () => {
  it('passes with zero violations on committed data/funding/links.yaml', () => {
    const { links } = loadFundingFiles(repoRoot());
    const raw = readFileSync(join(repoRoot(), 'data', 'funding', 'links.yaml'), 'utf8');
    expect(findMoneyLinkIntegrityViolations(links, raw)).toEqual([]);
  });

  it('flags disallowed tier markers and ambiguous multi-person filer collisions', () => {
    const collidingLinks: LinkEntry[] = [
      {
        person: 'openstates:ocd-person/00000000-0000-0000-0000-000000000001',
        scope: 'ZZ',
        decision: 'link',
        cycle: 2026,
        fec_candidate_id: null,
        fec_committee_id: null,
        state_filer_id: 'ZZ-100',
        link_kind: 'campaign',
        decided_on: '2026-12-20',
      },
      {
        person: 'openstates:ocd-person/00000000-0000-0000-0000-000000000002',
        scope: 'ZZ',
        decision: 'link',
        cycle: 2026,
        fec_candidate_id: null,
        fec_committee_id: null,
        state_filer_id: 'ZZ-100',
        link_kind: 'campaign',
        decided_on: '2026-12-20',
      },
    ];

    const yamlWithTierMarkers = [
      '- person: openstates:ocd-person/00000000-0000-0000-0000-000000000001',
      '  # match_tier: full_name',
      '  # outcome: ambiguous',
      '  # reason: given_name_disagrees',
    ].join('\n');

    const violations = findMoneyLinkIntegrityViolations(collidingLinks, yamlWithTierMarkers);
    expect(violations).toEqual([
      { kind: 'disallowed_link_marker', line: 2, marker: 'match_tier' },
      { kind: 'disallowed_link_marker', line: 3, marker: 'ambiguous' },
      { kind: 'disallowed_link_marker', line: 4, marker: 'given_name_disagrees' },
      {
        kind: 'ambiguous_shared_filer',
        scope: 'ZZ',
        cycle: 2026,
        filerId: 'ZZ-100',
        persons: [
          'openstates:ocd-person/00000000-0000-0000-0000-000000000001',
          'openstates:ocd-person/00000000-0000-0000-0000-000000000002',
        ],
      },
    ]);
  });
});
