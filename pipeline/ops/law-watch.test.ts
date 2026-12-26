import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LOOKAHEAD_DAYS,
  diffStatuteSectionHashes,
  extractAmendingActMetadata,
  extractQuotesFromRuleCitations,
  extractQuotesFromYamlDocument,
  formatLawWatchGroups,
  groupQuoteDateAlerts,
  hashStatuteSection,
  normalizeStatuteText,
  scanQuoteDates,
  scanTemplateYamlString,
  scanTemplatesDirectory,
} from './law-watch.ts';
import type { StatuteSectionBaseline, StatuteSectionSnapshot } from './law-watch.ts';

let tempDir: string | null = null;

afterEach(async () => {
  if (tempDir !== null) {
    await rm(tempDir, { recursive: true, force: true });
    tempDir = null;
  }
});

describe('scanQuoteDates', () => {
  it('flags upcoming dates across all temporal cliff cues sorted by soonest date without auto-blanking', () => {
    const entries = [
      {
        state: 'CA',
        path: 'government_types.0.offices.0.term_years',
        citation: 'Cal. Elec. Code § 1300',
        sourceUrl:
          'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=ELEC&sectionNum=1300',
        quote: 'This pilot schedule remains in effect until June 30, 2027, unless extended.',
      },
      {
        state: 'NY',
        path: 'government_types.0.offices.0.schedule',
        citation: 'N.Y. Town Law § 80',
        sourceUrl: 'https://www.nysenate.gov/legislation/laws/TWN/80',
        quote: 'Even-year local elections apply on and after January 1, 2027, for covered towns.',
      },
      {
        state: 'TX',
        path: 'government_types.1.offices.0.fee',
        citation: 'Tex. Elec. Code § 172.024',
        sourceUrl: 'https://statutes.capitol.texas.gov/Docs/EL/htm/EL.172.htm',
        quote: 'The temporary fee schedule applies through February 15, 2027.',
      },
      {
        state: 'WA',
        path: 'government_types.0.offices.0.eligibility',
        citation: 'RCW 29A.24.050',
        sourceUrl: 'https://app.leg.wa.gov/RCW/default.aspx?cite=29A.24.050',
        quote: 'Filings submitted prior to March 1, 2027 are governed by the prior window.',
      },
      {
        state: 'OR',
        path: 'government_types.0.offices.0.pay',
        citation: 'ORS 249.056',
        sourceUrl: 'https://www.oregonlegislature.gov/bills_laws/ors/ors249.html',
        quote: 'Adjusted stipend caps take effect beginning January 15, 2027.',
      },
      {
        state: 'IL',
        path: 'government_types.0.offices.0.signatures',
        citation: '10 ILCS 5/10-3',
        sourceUrl: 'https://www.ilga.gov/legislation/ilcs/ilcs3.asp',
        quote: 'This section is effective February 1, 2027, for consolidated elections.',
      },
      {
        state: 'CO',
        path: 'government_types.0.offices.0.stagger',
        citation: 'C.R.S. 1-4-801',
        sourceUrl: 'https://leg.colorado.gov/sites/default/files/images/olls/crs2024-title-01.pdf',
        quote: 'The transitional districting authorization expires January 20, 2027.',
      },
      {
        state: 'MN',
        path: 'government_types.0.offices.0.track_set',
        citation: 'Minn. Stat. § 205.13',
        sourceUrl: 'https://www.revisor.mn.gov/statutes/cite/205.13',
        quote: 'The provisional filing rule is subject to a sunset of March 10, 2027.',
      },
      {
        state: 'KS',
        path: 'government_types.0.offices.0.filing',
        citation: 'K.S.A. 25-2109',
        sourceUrl: 'https://www.ksrevisor.org/statutes/chapters/ch25/025_021_0009.html',
        quote: 'New candidate declaration forms are required starting February 28, 2027.',
      },
    ];

    const alerts = scanQuoteDates(entries, {
      today: '2026-12-24',
      horizonDays: DEFAULT_LOOKAHEAD_DAYS,
    });

    // June 30, 2027 is 188 days away, outside the 90-day horizon
    expect(alerts.map((a) => a.state)).toEqual(['NY', 'OR', 'CO', 'IL', 'TX', 'KS', 'WA', 'MN']);
    expect(alerts.map((a) => a.triggerPhrase)).toEqual([
      'on and after',
      'beginning',
      'expires',
      'effective',
      'through',
      'starting',
      'prior to',
      'sunset',
    ]);
    expect(alerts.map((a) => a.matchedDate)).toEqual([
      '2027-01-01',
      '2027-01-15',
      '2027-01-20',
      '2027-02-01',
      '2027-02-15',
      '2027-02-28',
      '2027-03-01',
      '2027-03-10',
    ]);
    for (const alert of alerts) {
      expect(alert.kind).toBe('quote_date_cliff');
      expect(alert.status).toBe('under_review');
      expect(alert.autoBlanked).toBe(false);
      expect(alert.daysUntil).toBeGreaterThanOrEqual(0);
      expect(alert.daysUntil).toBeLessThanOrEqual(90);
    }

    // Extending horizon to 200 days brings in the June 30, 2027 'until' cliff
    const wider = scanQuoteDates(entries, { today: '2026-12-24', horizonDays: 200 });
    expect(wider).toHaveLength(9);
    const caAlert = wider.find((a) => a.state === 'CA');
    expect(caAlert?.triggerPhrase).toBe('until');
    expect(caAlert?.matchedDate).toBe('2027-06-30');
    expect(caAlert?.daysUntil).toBe(188);
  });

  it('ignores timeless phrases and distant historical dates while supporting month-only and rule metadata bounds', () => {
    const yamlText = `
schema_version: 1
state: CA
government_types:
  - key: school-district
    elected:
      value: true
      source_url: https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=EDC&sectionNum=35012
      quote: Members hold office until a successor qualifies. Commencing November 8, 1989, rules applied.
      citation: Cal. Education Code § 35012
    offices:
      - key: trustee
        pay:
          kind: stipend
          source_url: https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=EDC&sectionNum=35120
          quote: Temporary stipend cap remains effective through February 2027.
          citation: Cal. Education Code § 35120
`;

    const yamlAlerts = scanTemplateYamlString(
      yamlText,
      { sourceFile: 'ca/schools.yaml' },
      { today: '2026-12-24', horizonDays: 90 },
    );
    expect(yamlAlerts).toHaveLength(1);
    expect(yamlAlerts[0]).toMatchObject({
      state: 'CA',
      sourceFile: 'ca/schools.yaml',
      triggerPhrase: 'through',
      matchedDate: '2027-02-28',
      datePrecision: 'month',
      status: 'under_review',
      autoBlanked: false,
    });

    const ruleEntries = extractQuotesFromRuleCitations('WA', [
      {
        id: 'wa.filing.primary',
        citation: 'RCW 29A.24.050',
        sourceUrl: 'https://app.leg.wa.gov/RCW/default.aspx?cite=29A.24.050',
        quote: 'Declarations of candidacy shall be filed during the filing period.',
        validFrom: '2024-01-01',
        validTo: '2027-01-31',
      },
    ]);
    const ruleAlerts = scanQuoteDates(ruleEntries, { today: '2026-12-24', horizonDays: 60 });
    expect(ruleAlerts).toHaveLength(1);
    expect(ruleAlerts[0]).toMatchObject({
      state: 'WA',
      path: 'wa.filing.primary',
      triggerPhrase: 'valid_to',
      matchedDate: '2027-01-31',
      daysUntil: 38,
      status: 'under_review',
      autoBlanked: false,
    });
  });

  it('scans a local templates directory supporting both single-file and folder-fragment layouts', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'law-watch-templates-'));
    await mkdir(join(tempDir, 'ca'));
    await writeFile(
      join(tempDir, 'ca', 'municipal.yaml'),
      `schema_version: 1
state: CA
government_types:
  - key: city
    elected:
      value: true
      source_url: https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=GOV&sectionNum=36503
      quote: This transitional schedule expires March 15, 2027.
      citation: Cal. Gov. Code § 36503
`,
      'utf8',
    );
    await writeFile(
      join(tempDir, 'va.yaml'),
      `schema_version: 1
state: VA
government_types:
  - key: county
    elected:
      value: true
      source_url: https://law.lis.virginia.gov/vacode/title24.2/chapter5/section24.2-506/
      quote: New petition thresholds apply on and after January 10, 2027.
      citation: Va. Code § 24.2-506
`,
      'utf8',
    );

    const alerts = await scanTemplatesDirectory(tempDir, {
      today: '2026-12-24',
      horizonDays: 90,
    });

    expect(alerts).toHaveLength(2);
    expect(alerts[0]).toMatchObject({
      state: 'VA',
      sourceFile: 'va.yaml',
      matchedDate: '2027-01-10',
      daysUntil: 17,
    });
    expect(alerts[1]).toMatchObject({
      state: 'CA',
      sourceFile: 'ca/municipal.yaml',
      matchedDate: '2027-03-15',
      daysUntil: 81,
    });
  });

  it('extracts quotes from nested YAML arrays and objects without mutating inputs', () => {
    const doc = {
      state: 'ny',
      government_types: [
        {
          offices: [
            {
              powers: [
                {
                  citation: 'N.Y. Educ. Law § 1709',
                  source_url: 'https://www.nysenate.gov/legislation/laws/EDN/1709',
                  quote: 'Authority continues until December 31, 2026.',
                },
              ],
            },
          ],
        },
      ],
    };
    const extracted = extractQuotesFromYamlDocument(doc);
    expect(extracted).toHaveLength(1);
    expect(extracted[0]?.state).toBe('NY');
    expect(extracted[0]?.path).toBe('government_types.0.offices.0.powers.0');
  });
});

describe('diffStatuteSectionHashes', () => {
  it('emits no alerts when section text is unchanged modulo HTML and whitespace formatting', () => {
    const originalHtml = `
      <div class="statute">
        <p>(a) The governing board shall consist of five regular members elected at large.</p>
        <p><em>(Amended by Stats. 2022, Ch. 105, Sec. 1. (AB 1400) Effective January 1, 2023.)</em></p>
      </div>
    `;
    const reformattedHtml = `
      <section>
        <p>(a)   The governing board shall consist of five regular members elected at large.</p>
        <span>(Amended by Stats. 2022, Ch. 105, Sec. 1. (AB 1400) Effective January 1, 2023.)</span>
      </section>
    `;

    expect(normalizeStatuteText(originalHtml)).toBe(normalizeStatuteText(reformattedHtml));

    const initialHash = hashStatuteSection(originalHtml);
    const baselines: StatuteSectionBaseline[] = [
      {
        state: 'CA',
        citation: 'Cal. Education Code § 35012',
        sourceUrl:
          'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=EDC&sectionNum=35012',
        sha256: initialHash.sha256,
        amendingActs: initialHash.amendingActs,
        citedQuotes: [
          'The governing board shall consist of five regular members elected at large.',
        ],
      },
    ];
    const snapshots: StatuteSectionSnapshot[] = [
      {
        state: 'CA',
        citation: 'Cal. Education Code § 35012',
        sourceUrl:
          'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=EDC&sectionNum=35012',
        rawText: reformattedHtml,
        fetchedAt: '2026-12-24T12:00:00Z',
      },
    ];

    const diff = diffStatuteSectionHashes(baselines, snapshots);
    expect(diff.alerts).toEqual([]);
    expect(diff.counts).toEqual({
      checked: 1,
      changed: 0,
      unchanged: 1,
      untracked: 0,
      quoteUnchangedButSectionChanged: 0,
    });
  });

  it('emits section_changed even when the quoted substring stays verbatim (CA SB 715 pattern)', () => {
    const quotedText =
      '(a) A candidate for an office shall file a declaration of candidacy not less than 88 days prior to the election.';
    const beforeSection = `
      <p>${quotedText}</p>
      <p>(Amended by Stats. 2021, Ch. 311, Sec. 2. (AB 902) Effective January 1, 2022.)</p>
    `;
    const afterSection = `
      <p>${quotedText}</p>
      <p>(b) Notwithstanding subdivision (a), if an incumbent fails to file by the close of the filing period, the filing period is extended by five calendar days for any person other than the incumbent.</p>
      <p>(Amended by Stats. 2025, Ch. 412, Sec. 3. (SB 715) Effective January 1, 2026.)</p>
    `;

    const beforeHashed = hashStatuteSection(beforeSection);
    const baselines: StatuteSectionBaseline[] = [
      {
        state: 'CA',
        citation: 'Cal. Elections Code § 8020',
        sourceUrl:
          'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=ELEC&sectionNum=8020',
        sha256: beforeHashed.sha256,
        amendingActs: beforeHashed.amendingActs,
        citedQuotes: [quotedText],
      },
    ];
    const snapshots: StatuteSectionSnapshot[] = [
      {
        state: 'CA',
        citation: 'Cal. Elections Code § 8020',
        sourceUrl:
          'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=ELEC&sectionNum=8020',
        rawText: afterSection,
        fetchedAt: '2026-12-24T12:00:00Z',
      },
    ];

    const diff = diffStatuteSectionHashes(baselines, snapshots);
    expect(diff.counts).toEqual({
      checked: 1,
      changed: 1,
      unchanged: 0,
      untracked: 0,
      quoteUnchangedButSectionChanged: 1,
    });
    expect(diff.alerts).toHaveLength(1);
    expect(diff.alerts[0]).toMatchObject({
      kind: 'section_changed',
      status: 'under_review',
      autoBlanked: false,
      state: 'CA',
      citation: 'Cal. Elections Code § 8020',
      quotesStillPresent: true,
      quoteUnchangedButSectionChanged: true,
      missingQuotes: [],
      newBills: ['SB 715'],
      newChapters: ['Stats. 2025, Ch. 412, Sec. 3'],
      detectedEffectiveDates: ['2026-01-01'],
    });
    expect(diff.alerts[0]?.previousSha256).not.toBe(diff.alerts[0]?.currentSha256);
  });

  it('tracks missing quotes and amending act metadata when quoted statutory wording itself changes', () => {
    const beforeHashed = hashStatuteSection(
      'The filing fee is $100. (Laws 2020, c. 12, HB 101. Effective July 1, 2020.)',
    );
    const diff = diffStatuteSectionHashes(
      [
        {
          state: 'WA',
          citation: 'RCW 29A.24.091',
          sourceUrl: 'https://app.leg.wa.gov/RCW/default.aspx?cite=29A.24.091',
          sha256: beforeHashed.sha256,
          amendingActs: beforeHashed.amendingActs,
          citedQuotes: ['The filing fee is $100.'],
        },
      ],
      [
        {
          state: 'WA',
          citation: 'RCW 29A.24.091',
          sourceUrl: 'https://app.leg.wa.gov/RCW/default.aspx?cite=29A.24.091',
          rawText: 'The filing fee is $150. (Laws 2025, c. 88, SB 5402. Effective July 27, 2025.)',
          fetchedAt: '2026-12-24T12:00:00Z',
        },
      ],
    );

    expect(diff.alerts).toHaveLength(1);
    expect(diff.alerts[0]).toMatchObject({
      kind: 'section_changed',
      quotesStillPresent: false,
      quoteUnchangedButSectionChanged: false,
      missingQuotes: ['The filing fee is $100.'],
      newBills: ['SB 5402'],
      detectedEffectiveDates: ['2025-07-27'],
    });

    const meta = extractAmendingActMetadata(
      'Amended by Laws 2025, c. 88, SB 5402. Effective July 27, 2025.',
    );
    expect(meta.latestYear).toBe(2025);
    expect(meta.bills).toEqual(['SB 5402']);
    expect(meta.effectiveDates).toEqual(['2025-07-27']);
  });
});

describe('groupQuoteDateAlerts', () => {
  it('collapses repeated alerts sharing a law line and date into concise grouped summaries', () => {
    const alerts = scanQuoteDates(
      [
        {
          state: 'MS',
          path: 'courts.0.pay',
          citation: 'Miss. Code § 25-3-35',
          sourceUrl: 'https://law.justia.com/codes/mississippi/25-3-35',
          quote: 'Effective through December 31, 2026, circuit judge salary is $158,000.',
        },
        {
          state: 'MS',
          path: 'courts.1.pay',
          citation: 'Miss. Code § 25-3-35',
          sourceUrl: 'https://law.justia.com/codes/mississippi/25-3-35',
          quote: 'Effective through December 31, 2026, circuit judge salary is $158,000.',
        },
        {
          state: 'NV',
          path: 'courts.0.pay',
          citation: 'NRS 3.030',
          sourceUrl: 'https://www.leg.state.nv.us/NRS/NRS-003.html',
          quote: 'Base salary expires January 4, 2027.',
        },
      ],
      { today: '2026-12-25', horizonDays: 90 },
    );
    const groups = groupQuoteDateAlerts(alerts);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({
      state: 'MS',
      citation: 'Miss. Code § 25-3-35',
      matchedDate: '2026-12-31',
      count: 2,
      paths: ['courts.0.pay', 'courts.1.pay'],
    });
    expect(formatLawWatchGroups(groups)).toEqual([
      'MS 2026-12-31 (in 6d, through, x2) Miss. Code § 25-3-35',
      'NV 2027-01-04 (in 10d, expires, x1) NRS 3.030',
    ]);
  });
});
