import { describe, expect, it } from 'vitest';
import { looksPersonal } from '@citizenrun/shared';
import { DISCOVERED_FORBIDDEN_HOSTS } from '../lib/exa-discovered.ts';
import type { DiscoveredMeetingPortal } from '../lib/exa-discovered.ts';
import { containsAnyPii } from './audit-rosters/officer-page-extract.ts';
import {
  DEFAULT_MAX_REVIZE_DIR_LEADS_PER_STATE,
  collectCuratedCountyDirectoryUrlsSync,
  collectHeldCountySites,
  collectMirrorRevizeDirectoryLeads,
  diffCountyDocCenterSnapshots,
  extractCountyDocCenterFiles,
  isCountyDocCenterWalkDue,
  selectRotatingRevizeDirectoryLeads,
  walkCountyDocCenters,
  type CountyDocCenterSnapshot,
} from './county-doc-center-walker.ts';

const SAMPLE_COUNTY_DOC_CENTER_HTML = `
<html>
  <head><title>Sample County Document Center</title></head>
  <body>
    <a href="/DocumentCenter/View/4102/2026-Township-Officials-Directory">2026 Township Officials Directory</a>
    <a href="/DocumentCenter/View/4103/2026-Official-Canvass-Summary-Report.pdf">2026 Official Canvass Summary Report</a>
    <a href="/wp-content/uploads/2026/02/Oaths-of-Office-2026.pdf">Oaths of Office 2026</a>
    <a href="/DocumentCenter/View/4104/Appointed-Boards-and-Commissions-Roster.pdf">Appointed Boards and Commissions Roster</a>
    <a href="/DocumentCenter/View/4105/Who-Is-Running-On-The-Ballot-2026.pdf">Who is Running on the Ballot 2026</a>
    <a href="/DocumentCenter/View/4106/Park-Pavilion-Rental-Form.pdf">Park Pavilion Rental Form</a>
    <a href="/AgendaCenter/ViewFile/Minutes/_01052026-100">County Board Minutes January 5 2026</a>
    <a href="https://offsite.example.org/DocumentCenter/View/999/Directory.pdf">Offsite Directory</a>
  </body>
</html>
`;

describe('free county document-center walker', () => {
  it('schedules exactly one walk per county per turnover/election window (Feb 15, Apr 20, Dec 1)', () => {
    // Feb 15 officer lists window
    expect(isCountyDocCenterWalkDue('2027-02-15', '2027-01-20')).toEqual({
      due: true,
      window: 'feb_officer_lists',
    });
    expect(isCountyDocCenterWalkDue('2027-02-20', '2027-02-16')).toEqual({
      due: false,
      window: 'feb_officer_lists',
    });

    // Apr 20 spring results window
    expect(isCountyDocCenterWalkDue('2027-04-22', '2027-02-16')).toEqual({
      due: true,
      window: 'apr_spring_results',
    });
    expect(isCountyDocCenterWalkDue('2027-04-25', '2027-04-22')).toEqual({
      due: false,
      window: 'apr_spring_results',
    });

    // Dec 1 November results window
    expect(isCountyDocCenterWalkDue('2027-12-03', '2027-04-22')).toEqual({
      due: true,
      window: 'dec_november_results',
    });
    expect(isCountyDocCenterWalkDue('2027-12-10', '2027-12-03')).toEqual({
      due: false,
      window: 'dec_november_results',
    });
  });

  it('extracts DocumentCenter/AgendaCenter/wp-content/uploads rosters, oaths, and canvass PDFs while excluding appointed boards and ballot articles', () => {
    const parsed = extractCountyDocCenterFiles(
      SAMPLE_COUNTY_DOC_CENTER_HTML,
      'https://samplecounty.example.gov/DocumentCenter',
    );
    expect(parsed.excludedAppointed).toBe(1);
    expect(parsed.excludedBallotArticle).toBe(1);
    expect(parsed.files.map((f) => f.category)).toEqual([
      'minutes_agenda',
      'roster_directory',
      'canvass_results',
      'oath_of_office',
    ]);
    expect(parsed.files.map((f) => f.platform)).toEqual([
      'civicplus_agenda_center',
      'civicplus_document_center',
      'civicplus_document_center',
      'wordpress_uploads',
    ]);
    // Offsite links and unrelated park forms are strictly dropped
    expect(parsed.files.some((f) => f.url.includes('offsite.example.org'))).toBe(false);
    expect(parsed.files.some((f) => f.url.includes('Park-Pavilion'))).toBe(false);
  });

  it('detects newly published directories via snapshot diffing and isolates bot-challenge / network failures', async () => {
    const prevSnap: CountyDocCenterSnapshot = {
      state: 'IL',
      county: 'Sample County',
      host: 'samplecounty.example.gov',
      walkedOn: '2026-12-01',
      pageHash: '0'.repeat(64),
      files: [
        {
          url: 'https://samplecounty.example.gov/DocumentCenter/View/4102/2026-Township-Officials-Directory',
          label: '2026 Township Officials Directory',
          normalizedName: '2026 township officials directory',
          platform: 'civicplus_document_center',
          category: 'roster_directory',
          isUnofficial: false,
          yearHint: 2026,
        },
      ],
    };

    const sites = [
      {
        state: 'IL',
        county: 'Sample County',
        geoid: '17999',
        host: 'samplecounty.example.gov',
        seedUrls: ['https://samplecounty.example.gov/DocumentCenter'],
      },
      {
        state: 'IL',
        county: 'Challenged County',
        geoid: '17998',
        host: 'challenged.example.gov',
        seedUrls: ['https://challenged.example.gov/DocumentCenter'],
      },
      {
        state: 'IL',
        county: 'Offline County',
        geoid: '17997',
        host: 'offline.example.gov',
        seedUrls: ['https://offline.example.gov/DocumentCenter'],
      },
    ];

    const outcomes = await walkCountyDocCenters(
      sites,
      (url) => {
        if (url.includes('challenged.example.gov')) {
          return Promise.resolve({
            status: 200,
            body: '<html><title>Just a moment...</title>Client Challenge</html>',
          });
        }
        if (url.includes('offline.example.gov')) {
          return Promise.reject(new Error('ETIMEDOUT'));
        }
        return Promise.resolve({ status: 200, body: SAMPLE_COUNTY_DOC_CENTER_HTML });
      },
      {
        today: '2027-02-15',
        previousSnapshots: new Map([['samplecounty.example.gov', prevSnap]]),
      },
    );

    const [firstOutcome, secondOutcome, thirdOutcome] = outcomes;
    expect(firstOutcome?.status).toBe('ok');
    expect(firstOutcome?.diff?.changed).toBe(true);
    expect(firstOutcome?.diff?.newFiles).toHaveLength(3);
    expect(secondOutcome?.status).toBe('refused');
    expect(thirdOutcome?.status).toBe('network_error');

    // Diffing identical snapshot reports changed = false
    expect(firstOutcome?.snapshot).not.toBeNull();
    if (firstOutcome?.snapshot !== undefined && firstOutcome.snapshot !== null) {
      const sameDiff = diffCountyDocCenterSnapshots(firstOutcome.snapshot, firstOutcome.snapshot);
      expect(sameDiff.changed).toBe(false);
      expect(sameDiff.newFiles).toEqual([]);
    }
  });

  it('collects hundreds of deduplicated held county sites from committed county registries', () => {
    const sites = collectHeldCountySites();
    expect(sites.length).toBeGreaterThan(500);
    expect(sites.every((s) => s.seedUrls.length > 0)).toBe(true);
  });

  it('wires mirror_revize_dir official directory PDFs as rotating zero-PII leads deduplicated against data/county-local-directories.yaml', () => {
    const curated = collectCuratedCountyDirectoryUrlsSync();
    expect(curated.size).toBeGreaterThan(100);

    const allRevizeLeads = collectMirrorRevizeDirectoryLeads();
    expect(allRevizeLeads.length).toBeGreaterThanOrEqual(290);
    expect(allRevizeLeads.length).toBeLessThan(321);

    const seen = new Set<string>();
    const states = new Set<string>();
    for (const lead of allRevizeLeads) {
      expect(lead.bucket).toBe('mirror_revize_dir');
      expect(lead.platform).toBe('revize');
      expect(lead.isPdf).toBe(true);
      expect(lead.verified).toBe(false);
      expect(curated.has(lead.url)).toBe(false);
      expect(seen.has(lead.url)).toBe(false);
      seen.add(lead.url);
      states.add(lead.state);
      expect(looksPersonal(lead.url)).toBe(false);
      expect(containsAnyPii(lead.url)).toBe(false);
      for (const bad of DISCOVERED_FORBIDDEN_HOSTS) {
        expect(lead.host === bad || lead.host.endsWith(`.${bad}`)).toBe(false);
      }
    }
    expect(states.size).toBeGreaterThanOrEqual(45);

    // Excludes curated YAML URLs, appointed-board traps, ballot-article traps, unofficial hosts, and non-PDF rows.
    const syntheticPortals: readonly DiscoveredMeetingPortal[] = [
      {
        state: 'WI',
        platform: 'revize',
        bucket: 'mirror_revize_dir',
        url: 'https://cms2.revize.com/revize/samplecountywi/2026-Elected-Officials-Directory.pdf',
        host: 'cms2.revize.com',
        isPdf: true,
        crawlable: true,
        official: true,
      },
      {
        state: 'WI',
        platform: 'revize',
        bucket: 'mirror_revize_dir',
        url: 'https://cms2.revize.com/revize/samplecountywi/Appointed-Boards-and-Commissions.pdf',
        host: 'cms2.revize.com',
        isPdf: true,
        crawlable: true,
        official: true,
      },
      {
        state: 'WI',
        platform: 'revize',
        bucket: 'mirror_revize_dir',
        url: 'https://cms2.revize.com/revize/samplecountywi/Sample-Ballot-2026.pdf',
        host: 'cms2.revize.com',
        isPdf: true,
        crawlable: true,
        official: true,
      },
      {
        state: 'WI',
        platform: 'revize',
        bucket: 'mirror_revize_dir',
        url: 'https://cms2.revize.com/revize/samplecountywi/Already-Curated-Directory.pdf',
        host: 'cms2.revize.com',
        isPdf: true,
        crawlable: true,
        official: true,
      },
      {
        state: 'WI',
        platform: 'revize',
        bucket: 'mirror_revize_dir',
        url: 'https://cms2.revize.com/revize/samplecountywi/Unofficial-Mirror.pdf',
        host: 'cms2.revize.com',
        isPdf: true,
        crawlable: true,
        official: false,
      },
      {
        state: 'WI',
        platform: 'revize',
        bucket: 'mirror_revize_canvass',
        url: 'https://cms2.revize.com/revize/samplecountywi/Canvass.pdf',
        host: 'cms2.revize.com',
        isPdf: true,
        crawlable: true,
        official: true,
      },
    ];
    const filtered = collectMirrorRevizeDirectoryLeads({
      state: 'WI',
      meetingPortals: syntheticPortals,
      countyDirectoryEntries: [],
      curatedUrls: new Set([
        'https://cms2.revize.com/revize/samplecountywi/Already-Curated-Directory.pdf',
      ]),
    });
    expect(filtered).toEqual([
      {
        state: 'WI',
        url: 'https://cms2.revize.com/revize/samplecountywi/2026-Elected-Officials-Directory.pdf',
        host: 'cms2.revize.com',
        bucket: 'mirror_revize_dir',
        platform: 'revize',
        isPdf: true,
        slug: 'samplecountywi',
        yearHint: 2026,
        verified: false,
      },
    ]);

    // Deterministic rotation visits every lead across consecutive slices while respecting maxPerState.
    expect(DEFAULT_MAX_REVIZE_DIR_LEADS_PER_STATE).toBe(15);
    const largePool = Array.from({ length: 20 }, (_, i) => ({
      state: 'MI',
      url: `https://cms2.revize.com/revize/county${String(i).padStart(2, '0')}/2026-Directory.pdf`,
      host: 'cms2.revize.com',
      bucket: 'mirror_revize_dir' as const,
      platform: 'revize' as const,
      isPdf: true as const,
      slug: `county${String(i).padStart(2, '0')}`,
      yearHint: 2026,
      verified: false as const,
    }));
    const d1 = selectRotatingRevizeDirectoryLeads({
      today: '2026-12-01',
      state: 'MI',
      leads: largePool,
      maxPerState: 10,
    });
    const d2 = selectRotatingRevizeDirectoryLeads({
      today: '2026-12-02',
      state: 'MI',
      leads: largePool,
      maxPerState: 10,
    });
    expect(d1.totalSlices).toBe(2);
    expect(d1.leads).toHaveLength(10);
    expect(d2.leads).toHaveLength(10);
    expect(d1.sliceIndex).not.toBe(d2.sliceIndex);
    expect(new Set([...d1.leads, ...d2.leads].map((l) => l.url)).size).toBe(20);
  });
});
