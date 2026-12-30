import { describe, expect, it } from 'vitest';
import {
  collectHeldCountySites,
  diffCountyDocCenterSnapshots,
  extractCountyDocCenterFiles,
  isCountyDocCenterWalkDue,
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
});
