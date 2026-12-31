import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { txParseContext } from '../../../filings/adapters/tx-sos/__fixtures__/zz-parse-context.fixtures.ts';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { TX_RESULTS_CONTEST_RULES, resolveOffice, txResultsRuleOf } from './tx.ts';

function office(
  slug: string,
  officeTypeId: string,
  title: string,
  districtKey = 'tiger:state:48',
  jurisdictionKey = 'state:TX',
  placeholder = false,
): ContestOffice {
  return {
    slug,
    title,
    officeTypeId,
    districtKey,
    jurisdictionKey,
    seats: 1,
    placeholder,
  };
}

/** Fixture TX parse context extending txParseContext with verified template offices. */
const PARSE: ParseContext = {
  ...txParseContext,
  offices: [
    ...txParseContext.offices,
    office('tx-us-senator-class-1', 'us-senate', 'U.S. Senator, Class 1'),
    office('tx-us-senator-class-2', 'us-senate', 'U.S. Senator, Class 2'),
    office(
      'tx-commissioner-of-agriculture',
      'statewide-executive-other',
      'Commissioner of Agriculture',
    ),
    office('tx-railroad-commissioner', 'oil-gas-land-commission', 'Railroad Commissioner'),
    office('tx-supreme-court-chief', 'state-appellate-judge', 'Chief Justice, Supreme Court'),
    office('tx-supreme-court-place-2', 'state-appellate-judge', 'Justice, Supreme Court, Place 2'),
    office('tx-supreme-court-place-4', 'state-appellate-judge', 'Justice, Supreme Court, Place 4'),
    office(
      'tx-cca-presiding-judge',
      'state-appellate-judge',
      'Presiding Judge, Court of Criminal Appeals',
    ),
    office('tx-cca-place-7', 'state-appellate-judge', 'Judge, Court of Criminal Appeals, Place 7'),
    office(
      'tx-coa-1-chief',
      'state-appellate-judge',
      'Chief Justice, First Court of Appeals',
      'county_union:TX:court-of-appeals-1',
    ),
    office(
      'tx-coa-3-place-5',
      'state-appellate-judge',
      'Justice, Third Court of Appeals, Place 5',
      'county_union:TX:court-of-appeals-3',
    ),
    office(
      'tx-sboe-district-5',
      'state-education-board',
      'State Board of Education, District 5',
      'parent_fallback:state:TX:district-5',
    ),
    office(
      'tx-district-judge-11',
      'trial-judge',
      'District Judge, 11th Judicial District',
      'county_union:TX:district-court-11',
    ),
    office(
      'tx-district-attorney-27',
      'district-attorney',
      'District Attorney, 27th Judicial District',
      'county_union:TX:da-bell',
    ),
    office(
      'tx-us-house-7',
      'us-house',
      'U.S. Representative, Congressional District 7',
      'tiger:cd:4807',
    ),
    office(
      'tx-state-house-48',
      'state-house',
      'State Representative, District 48',
      'tiger:sldl:48048',
    ),
    office(
      'tx-placeholder-sboe-1',
      'state-education-board',
      'State Board of Education, District 1',
      'parent_fallback:state:TX:district-1',
      'state:TX',
      true,
    ),
  ].filter(
    // Deduplicate against txParseContext offices by slug.
    (item, idx, list) => list.findIndex((other) => other.slug === item.slug) === idx,
  ),
  elections: [],
};

// Keep only the two test US Senate seats so senateSeatOfYear has a clean two-class pair.
const PARSE_SENATE: ParseContext = {
  ...PARSE,
  offices: [
    ...PARSE.offices.filter((o) => o.officeTypeId !== 'us-senate'),
    office('tx-us-senator-class-1', 'us-senate', 'U.S. Senator, Class 1'),
    office('tx-us-senator-class-2', 'us-senate', 'U.S. Senator, Class 2'),
  ],
};

function row(
  officeText: string,
  options: { district?: string | null; jurisdiction?: string | null; date?: string } = {},
): AllowedFilingRow {
  return {
    name: 'Fixture Candidate',
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    office_text: officeText,
    district_text: options.district ?? null,
    jurisdiction_text: options.jurisdiction ?? null,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: options.date ?? '2024-11-05',
    source_url: 'https://data.capitol.texas.gov/dataset/vtds',
  };
}

const CASES: readonly {
  rule: string;
  office: string;
  district?: string | null;
  jurisdiction?: string | null;
  date?: string;
  slug: string;
  parse?: ParseContext;
}[] = [
  {
    rule: 'us-senate',
    office: 'U.S. Sen',
    date: '2024-11-05',
    slug: 'tx-us-senator-class-1',
    parse: PARSE_SENATE,
  },
  {
    rule: 'us-house',
    office: 'U.S. Rep 7',
    slug: 'tx-texas-u-s-representative-congressional-district-7',
    parse: txParseContext,
  },
  { rule: 'governor', office: 'Governor', slug: 'tx-texas-governor', parse: txParseContext },
  {
    rule: 'lieutenant-governor',
    office: 'Lt. Governor',
    slug: 'tx-texas-lieutenant-governor',
    parse: txParseContext,
  },
  {
    rule: 'attorney-general',
    office: 'Attorney General',
    slug: 'tx-texas-attorney-general',
    parse: txParseContext,
  },
  {
    rule: 'comptroller',
    office: 'Comptroller',
    slug: 'tx-texas-comptroller-of-public-accounts',
    parse: txParseContext,
  },
  {
    rule: 'land-commissioner',
    office: 'Land Comm',
    slug: 'tx-texas-commissioner-of-the-general-land-office',
    parse: txParseContext,
  },
  {
    rule: 'agriculture-commissioner',
    office: 'Ag Comm',
    slug: 'tx-commissioner-of-agriculture',
  },
  {
    rule: 'railroad-commissioner',
    office: 'RR Comm',
    slug: 'tx-railroad-commissioner',
  },
  {
    rule: 'supreme-court-chief',
    office: 'Sup Ct Chief',
    slug: 'tx-supreme-court-chief',
  },
  {
    rule: 'supreme-court-justice',
    office: 'Sup Ct 4',
    slug: 'tx-supreme-court-place-4',
  },
  {
    rule: 'cca-presiding',
    office: 'CCA Pres Judge',
    slug: 'tx-cca-presiding-judge',
  },
  {
    rule: 'cca-judge',
    office: 'CCA 7',
    slug: 'tx-cca-place-7',
  },
  {
    rule: 'court-of-appeals',
    office: 'COA 3 Place 5',
    slug: 'tx-coa-3-place-5',
  },
  {
    rule: 'state-senate',
    office: 'State Sen 15',
    slug: 'tx-texas-state-senate-district-15',
    parse: txParseContext,
  },
  {
    rule: 'state-house',
    office: 'State Rep 48',
    slug: 'tx-state-house-48',
  },
  {
    rule: 'sboe',
    office: 'SBOE 5',
    slug: 'tx-sboe-district-5',
  },
  {
    rule: 'district-judge',
    office: 'District Judge, 11th Judicial District',
    slug: 'tx-district-judge-11',
  },
  {
    rule: 'district-attorney',
    office: 'Dist Atty 27',
    slug: 'tx-district-attorney-27',
  },
  {
    rule: 'appraisal-district-director',
    office: 'HCAD, Director, At-Large, Place 1',
    slug: 'tx-harris-county-appraisal-district-board-of-directors',
    parse: {
      ...txParseContext,
      offices: [
        ...txParseContext.offices,
        {
          ...office(
            'tx-harris-county-appraisal-district-board-of-directors',
            'board-of-review',
            'Harris County Appraisal District Board of Directors',
            'tiger:county:48201',
            txParseContext.jurisdictions.find((j) => j.name === 'Harris County')?.key ??
              'census:175891',
          ),
          seats: 3,
        },
      ],
    },
  },
  {
    rule: 'county-office',
    office: 'Harris County Sheriff',
    slug: 'tx-harris-county-sheriff',
    parse: txParseContext,
  },
];

describe('tx results contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(TX_RESULTS_CONTEST_RULES.map((r) => r.id));
  });

  it('places every TLC and SOS contest family', () => {
    for (const c of CASES) {
      expect(txResultsRuleOf(c.office)?.rule.id, c.office).toBe(c.rule);
      expect(
        resolveOffice(
          row(c.office, {
            district: c.district ?? null,
            jurisdiction: c.jurisdiction ?? null,
            date: c.date ?? '2024-11-05',
          }),
          c.parse ?? PARSE,
        ),
        c.office,
      ).toBe(c.slug);
    }
  });

  it('resolves TLC abbreviations, full names, primary suffixes, and district_text cells', () => {
    // Archived Senate classes: 2018 & 2024 are Class 1; 2014 & 2020 are Class 2; 2022 has no regular TX seat.
    expect(resolveOffice(row('U.S. Senator', { date: '2020-11-03' }), PARSE_SENATE)).toBe(
      'tx-us-senator-class-2',
    );
    expect(resolveOffice(row('United States Senator', { date: '2018-11-06' }), PARSE_SENATE)).toBe(
      'tx-us-senator-class-1',
    );
    expect(resolveOffice(row('U.S. Sen', { date: '2022-11-08' }), PARSE_SENATE)).toBeNull();

    // Full court names & TLC short forms.
    expect(resolveOffice(row('Justice, Supreme Court, Place 2'), PARSE)).toBe(
      'tx-supreme-court-place-2',
    );
    expect(resolveOffice(row('Chief Justice, First Court of Appeals'), PARSE)).toBe(
      'tx-coa-1-chief',
    );
    expect(resolveOffice(row('Chief Justice, 1st Court of Appeals'), PARSE)).toBe('tx-coa-1-chief');
    expect(resolveOffice(row('COA 1 Chief'), PARSE)).toBe('tx-coa-1-chief');
    expect(resolveOffice(row('Judge, Court of Criminal Appeals, Place 7 - REP'), PARSE)).toBe(
      'tx-cca-place-7',
    );

    // Legislative & SBOE district number in district_text.
    expect(resolveOffice(row('State Rep', { district: '48' }), PARSE)).toBe('tx-state-house-48');
    expect(resolveOffice(row('State Senator', { district: 'District 015' }), txParseContext)).toBe(
      'tx-texas-state-senate-district-15',
    );
    expect(
      resolveOffice(row('Member, State Board of Education', { district: 'District 5' }), PARSE),
    ).toBe('tx-sboe-district-5');

    // County offices with jurisdiction_text or TLC abbreviations.
    expect(
      resolveOffice(row('County Judge', { jurisdiction: 'Harris County' }), txParseContext),
    ).toBe('tx-harris-county-judge');
    expect(
      resolveOffice(row('County Comm Pct 2', { jurisdiction: 'Harris' }), txParseContext),
    ).toBe('tx-harris-county-commissioner-precinct-2');
    expect(
      resolveOffice(
        row('Tax Assessor-Collector', { jurisdiction: 'Harris County' }),
        txParseContext,
      ),
    ).toBe('tx-harris-county-tax-assessor-collector');

    // Ordinal-first judicial, multi-district DA, COA, bare county-prefixed, and county-level officer variants.
    expect(resolveOffice(row('11th District Judge'), PARSE)).toBe('tx-district-judge-11');
    expect(resolveOffice(row('11th Judicial District Judge - REP'), PARSE)).toBe(
      'tx-district-judge-11',
    );
    expect(resolveOffice(row('Judge, 11th Judicial District Court'), PARSE)).toBe(
      'tx-district-judge-11',
    );
    expect(resolveOffice(row('27th District Attorney'), PARSE)).toBe('tx-district-attorney-27');
    expect(resolveOffice(row('27th Judicial District Attorney'), PARSE)).toBe(
      'tx-district-attorney-27',
    );
    expect(resolveOffice(row('1st COA Chief'), PARSE)).toBe('tx-coa-1-chief');
    expect(resolveOffice(row('Court of Appeals 3rd District Place 5'), PARSE)).toBe(
      'tx-coa-3-place-5',
    );
    expect(resolveOffice(row('Harris Sheriff'), txParseContext)).toBe('tx-harris-county-sheriff');
    expect(resolveOffice(row('Harris Sheriff', { jurisdiction: 'Harris' }), txParseContext)).toBe(
      'tx-harris-county-sheriff',
    );
    expect(resolveOffice(row('Harris Co Comm 2'), txParseContext)).toBe(
      'tx-harris-county-commissioner-precinct-2',
    );
    expect(resolveOffice(row('Harris Co Comm 2', { jurisdiction: 'Harris' }), txParseContext)).toBe(
      'tx-harris-county-commissioner-precinct-2',
    );
    expect(
      resolveOffice(
        row('County Commissioner, Precinct No. 2', { jurisdiction: 'Harris County' }),
        txParseContext,
      ),
    ).toBe('tx-harris-county-commissioner-precinct-2');
    expect(
      resolveOffice(row('Commissioner, Pct. 1', { jurisdiction: 'Harris' }), txParseContext),
    ).toBe('tx-harris-county-commissioner-precinct-1');
    expect(
      resolveOffice(
        row('County Commissioner, Precinct 2 (Unexpired Term)', { jurisdiction: 'Harris County' }),
        txParseContext,
      ),
    ).toBe('tx-harris-county-commissioner-precinct-2');
    expect(
      resolveOffice(
        row('County Commissioner, Precinct 5', { jurisdiction: 'Harris County' }),
        txParseContext,
      ),
    ).toBeNull();
    // 2024 county canvass variants: precinct-first, district_text precinct, term/vote-for tails, constable & JP.
    expect(
      resolveOffice(
        row('Precinct 1 County Commissioner (4-Year Term)', { jurisdiction: 'Harris County' }),
        txParseContext,
      ),
    ).toBe('tx-harris-county-commissioner-precinct-1');
    expect(
      resolveOffice(
        row('County Commissioner', { jurisdiction: 'Harris County', district: 'Pct. 2' }),
        txParseContext,
      ),
    ).toBe('tx-harris-county-commissioner-precinct-2');
    expect(
      resolveOffice(
        row('Commissioner, Prec. 1 - Vote for 1', { jurisdiction: 'Harris County' }),
        txParseContext,
      ),
    ).toBe('tx-harris-county-commissioner-precinct-1');

    const harrisKey =
      txParseContext.jurisdictions.find((j) => j.name === 'Harris County')?.key ?? 'census:175891';
    const extended: ParseContext = {
      ...PARSE,
      offices: [
        ...PARSE.offices,
        office(
          'tx-da-33-424',
          'district-attorney',
          'District Attorney, 33rd and 424th Judicial Districts',
          'county_union:TX:da-33',
        ),
        office(
          'tx-harris-county-treasurer',
          'county-treasurer',
          'Harris County Treasurer',
          'tiger:county:48201',
          harrisKey,
        ),
        office(
          'tx-harris-county-attorney',
          'district-attorney',
          'Harris County Attorney',
          'tiger:county:48201',
          harrisKey,
        ),
        office(
          'tx-harris-ccl-judge',
          'trial-judge',
          'Harris County Court at Law Judge',
          'tiger:county:48201',
          harrisKey,
        ),
        {
          ...office(
            'tx-harris-probate-multi',
            'trial-judge',
            'Harris County Probate Court Judge',
            'tiger:county:48201',
            harrisKey,
          ),
          seats: 4,
        },
      ],
    };
    expect(resolveOffice(row('33rd and 424th Judicial District Attorney'), extended)).toBe(
      'tx-da-33-424',
    );
    expect(resolveOffice(row('Harris County Treasurer'), extended)).toBe(
      'tx-harris-county-treasurer',
    );
    expect(resolveOffice(row('Harris Co Treasurer'), extended)).toBe('tx-harris-county-treasurer');
    expect(resolveOffice(row('Co Treasurer', { jurisdiction: 'Harris' }), extended)).toBe(
      'tx-harris-county-treasurer',
    );
    expect(resolveOffice(row('County Attorney', { jurisdiction: 'Harris County' }), extended)).toBe(
      'tx-harris-county-attorney',
    );
    expect(
      resolveOffice(row('County Court at Law Judge', { jurisdiction: 'Harris County' }), extended),
    ).toBe('tx-harris-ccl-judge');
    // Multi-seat County Probate Court must not collapse.
    expect(
      resolveOffice(row('County Probate Court Judge', { jurisdiction: 'Harris County' }), extended),
    ).toBeNull();
  });

  it('rejects presidential, ballot measures, placeholders, wrong state, and out-of-range seats', () => {
    expect(resolveOffice(row('President'), PARSE)).toBeNull();
    expect(resolveOffice(row('President/Vice President'), PARSE)).toBeNull();
    expect(resolveOffice(row('Proposition 1'), PARSE)).toBeNull();
    expect(resolveOffice(row('SBOE 1'), PARSE)).toBeNull(); // placeholder office
    expect(resolveOffice(row('U.S. Rep 39'), PARSE)).toBeNull();
    expect(resolveOffice(row('State Sen 32'), PARSE)).toBeNull();
    expect(resolveOffice(row('State Rep 151'), PARSE)).toBeNull();
    expect(resolveOffice(row('County Sheriff'), txParseContext)).toBeNull(); // no county
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'IA' })).toBeNull();
  });

  it('resolves Texas appraisal district director contests across explicit CAD and county-scoped generic titles', () => {
    const counties = [
      ['Bell', 'census:175852', '48027'],
      ['Bexar', 'census:175853', '48029'],
      ['Brazoria', 'census:175856', '48039'],
      ['Collin', 'census:135035', '48085'],
      ['Fort Bend', 'census:175882', '48157'],
      ['Gregg', 'census:175888', '48183'],
      ['Harris', 'census:175891', '48201'],
      ['Midland', 'census:175921', '48329'],
      ['Montgomery', 'census:175925', '48339'],
      ['Tom Green', 'census:175948', '48451'],
      ['Travis', 'census:175949', '48453'],
    ] as const;

    const existingKeys = new Set(PARSE.jurisdictions.map((j) => j.key));
    const existingNames = new Set(PARSE.jurisdictions.map((j) => j.name));
    const harrisKey =
      PARSE.jurisdictions.find((j) => j.name === 'Harris County')?.key ?? 'census:175891';
    const countyKeyOf = (name: string, fallback: string) =>
      name === 'Harris' ? harrisKey : fallback;

    const appraisalParse: ParseContext = {
      ...PARSE,
      jurisdictions: [
        ...PARSE.jurisdictions,
        ...counties
          .filter(([name, key]) => !existingKeys.has(key) && !existingNames.has(`${name} County`))
          .map(([name, key]) => ({
            key,
            kind: 'county' as const,
            name: `${name} County`,
            parentKey: null,
          })),
      ],
      offices: [
        ...PARSE.offices,
        ...counties.map(([name, key, fips]) => ({
          ...office(
            `tx-${name.toLowerCase().replace(/\s+/g, '-')}-county-appraisal-district-board-of-directors`,
            'board-of-review',
            `${name} County Appraisal District Board of Directors`,
            `tiger:county:${fips}`,
            countyKeyOf(name, key),
          ),
          seats: 3,
        })),
      ],
    };

    expect(resolveOffice(row('BELL CAD, PLACE 1', { jurisdiction: 'Bell' }), appraisalParse)).toBe(
      'tx-bell-county-appraisal-district-board-of-directors',
    );
    expect(
      resolveOffice(
        row('Board of Directors, Place 2 – Collin CAD', { jurisdiction: 'Collin County' }),
        appraisalParse,
      ),
    ).toBe('tx-collin-county-appraisal-district-board-of-directors');
    expect(
      resolveOffice(
        row('FORT BEND CENTRAL APPRAISAL DISTRICT BOARD OF DIRECTORS', {
          jurisdiction: 'Fort Bend',
        }),
        appraisalParse,
      ),
    ).toBe('tx-fort-bend-county-appraisal-district-board-of-directors');
    expect(
      resolveOffice(
        row('HCAD, Director, At-Large, Place 1', { jurisdiction: 'Harris County' }),
        appraisalParse,
      ),
    ).toBe('tx-harris-county-appraisal-district-board-of-directors');
    // Cross-county safety: an HCAD contest inside Fort Bend County's file resolves to Harris, never Fort Bend.
    expect(
      resolveOffice(
        row('HCAD, Director, At-Large, Place 1', { jurisdiction: 'Fort Bend County' }),
        appraisalParse,
      ),
    ).toBe('tx-harris-county-appraisal-district-board-of-directors');
    expect(
      resolveOffice(
        row('MCAD District Board of Directors, Place 3', { jurisdiction: 'Montgomery' }),
        appraisalParse,
      ),
    ).toBe('tx-montgomery-county-appraisal-district-board-of-directors');
    expect(
      resolveOffice(
        row('Travis Central Appraisal District, Travis County, Board of Directors, Place 1', {
          jurisdiction: 'Travis',
        }),
        appraisalParse,
      ),
    ).toBe('tx-travis-county-appraisal-district-board-of-directors');

    // County-scoped generic titles in Bexar, Brazoria, Gregg, Midland, and Tom Green.
    expect(
      resolveOffice(row('For Director, Place 1', { jurisdiction: 'Bexar County' }), appraisalParse),
    ).toBe('tx-bexar-county-appraisal-district-board-of-directors');
    expect(
      resolveOffice(
        row('Director, Position 2', { jurisdiction: 'Brazoria County' }),
        appraisalParse,
      ),
    ).toBe('tx-brazoria-county-appraisal-district-board-of-directors');
    expect(
      resolveOffice(
        row('BOARD OF DIRECTORS, PLACE 3', { jurisdiction: 'Gregg County' }),
        appraisalParse,
      ),
    ).toBe('tx-gregg-county-appraisal-district-board-of-directors');
    expect(
      resolveOffice(
        row('BOARD OF DIRECTORS, PLACE 1', { jurisdiction: 'Midland County' }),
        appraisalParse,
      ),
    ).toBe('tx-midland-county-appraisal-district-board-of-directors');
    expect(
      resolveOffice(
        row('Board of Directors, Place 2', { jurisdiction: 'Tom Green County' }),
        appraisalParse,
      ),
    ).toBe('tx-tom-green-county-appraisal-district-board-of-directors');

    // Unrelated water/MUD directors and generic titles in non-mapped counties must stay null.
    expect(
      resolveOffice(
        row('For Director Edwards Aquifer Authority District 1', { jurisdiction: 'Bexar County' }),
        appraisalParse,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row('For Permanent Director Bexar Municipal Utility District No. 1', {
          jurisdiction: 'Bexar County',
        }),
        appraisalParse,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row('For Director, Place 1', { jurisdiction: 'Harris County' }),
        appraisalParse,
      ),
    ).toBeNull();
  });
});
