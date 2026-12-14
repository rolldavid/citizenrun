// Texas's campaign-finance reports for candidates (PIPE-finance-reports), Election Code chapter
// 254, subchapter C, filed with the authority that takes the candidate's campaign treasurer
// appointment (§ 254.066; § 252.005 as Acts 2025, 89th Leg., R.S., Ch. 442 left it, eff. June 20,
// 2025). Quotes are copied from the Election Code as the Legislature publishes it. A deadline on a
// Saturday, Sunday or legal holiday moves to the next regular business day (§ 1.006), as the
// Ethics Commission's schedules show.
//
// The 30th-day and 8th-day reports are owed only by a candidate with an opponent on the ballot
// (§ 254.064(a)). District judges and district attorneys file with the Ethics Commission or the
// county clerk depending on the district's extent (§ 252.005(1)(B), (C) and (2)(D)), which the
// office type does not tell apart: their reports are left to a later pass.
import type { Citation } from '../../types.ts';
import type { FinanceAppliesTo, FinanceReportRule, FiledWith } from '../types.ts';

const EL_254 = 'https://tcss.legis.texas.gov/resources/EL/htm/EL.254.htm';

function cite(citation: string, sourceUrl: string, quote: string, validFrom: string): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo: null };
}

// "Amended by Acts 1987, 70th Leg., ch. 899, Sec. 1, eff. Sept. 1, 1987."
const JULY_SEMIANNUAL = cite(
  'Tex. Elec. Code § 254.063(b)',
  EL_254,
  "(b) The first report shall be filed not later than July 15. The report covers the period beginning January 1, the day the candidate's campaign treasurer appointment is filed, or the first day after the period covered by the last report required to be filed under this subchapter, as applicable, and continuing through June 30.",
  '1987-09-01',
);
const JANUARY_SEMIANNUAL = cite(
  'Tex. Elec. Code § 254.063(c)',
  EL_254,
  "(c) The second report shall be filed not later than January 15. The report covers the period beginning July 1, the day the candidate's campaign treasurer appointment is filed, or the first day after the period covered by the last report required to be filed under this subchapter, as applicable, and continuing through December 31.",
  '1987-09-01',
);
// "Acts 2007, 80th Leg., R.S., Ch. 673 (H.B. 1381), Sec. 1, eff. September 1, 2007."
const THIRTIETH_DAY = cite(
  'Tex. Elec. Code § 254.064(b)',
  EL_254,
  "(b) The first report must be received by the authority with whom the report is required to be filed not later than the 30th day before election day. The report covers the period beginning the day the candidate's campaign treasurer appointment is filed or the first day after the period covered by the last report required to be filed under this chapter, as applicable, and continuing through the 40th day before election day.",
  '2007-09-01',
);
const EIGHTH_DAY = cite(
  'Tex. Elec. Code § 254.064(c)',
  EL_254,
  '(c) The second report must be received by the authority with whom the report is required to be filed not later than the eighth day before election day. The report covers the period beginning the 39th day before election day and continuing through the 10th day before election day.',
  '2007-09-01',
);
const RUNOFF = cite(
  'Tex. Elec. Code § 254.064(e)',
  EL_254,
  '(e) In addition to other required reports, an opposed candidate in a runoff election shall file one report for that election. The runoff election report must be received by the authority with whom the report is required to be filed not later than the eighth day before runoff election day. The report covers the period beginning the ninth day before the date of the main election and continuing through the 10th day before runoff election day.',
  '2007-09-01',
);

type Filer = {
  readonly suffix: string;
  readonly appliesTo: FinanceAppliesTo;
  readonly filedWith: FiledWith;
  readonly agencyName: string;
};

const FILERS: readonly Filer[] = [
  // § 252.005(1): statewide offices, state senator and representative, the State Board of
  // Education.
  {
    suffix: 'tec',
    appliesTo: { levels: ['state'], officeTypeIds: null },
    filedWith: 'state_agency',
    agencyName: 'Texas Ethics Commission',
  },
  // § 252.005(2)(A); the county types of data/office-types.yaml but `trial-judge` and
  // `district-attorney`.
  {
    suffix: 'county',
    appliesTo: {
      levels: ['county'],
      officeTypeIds: [
        'county-commission',
        'county-executive',
        'sheriff',
        'county-clerk',
        'county-treasurer',
        'county-assessor',
        'board-of-review',
        'justice-of-the-peace',
        'county-row-other',
        'school-superintendent',
      ],
    },
    filedWith: 'local_filing_officer',
    agencyName: 'County clerk or county elections administrator',
  },
  // § 252.005(3): the clerk or secretary of the political subdivision's governing body.
  {
    suffix: 'local',
    appliesTo: { levels: ['local'], officeTypeIds: null },
    filedWith: 'local_filing_officer',
    agencyName: "Clerk or secretary of the political subdivision's governing body",
  },
];

function rulesFor(filer: Filer): FinanceReportRule[] {
  const base = {
    appliesTo: filer.appliesTo,
    weekend: 'next_business_day',
    filedWith: filer.filedWith,
    agencyName: filer.agencyName,
  } as const;
  const calendar = { ...base, anchor: 'calendar', electionKinds: [], dueOffsetDays: null } as const;
  const election = { ...base, anchor: 'election', calendar: null } as const;
  return [
    {
      ...calendar,
      id: `tx_july_semiannual_${filer.suffix}`,
      name: 'July semiannual report',
      periodEndOffsetDays: null,
      calendar: { month: 7, day: 15, years: 'every' },
      citation: JULY_SEMIANNUAL,
    },
    {
      ...calendar,
      id: `tx_january_semiannual_${filer.suffix}`,
      name: 'January semiannual report',
      periodEndOffsetDays: null,
      calendar: { month: 1, day: 15, years: 'every' },
      citation: JANUARY_SEMIANNUAL,
    },
    {
      ...election,
      id: `tx_30th_day_before_election_${filer.suffix}`,
      name: '30th day before election report',
      electionKinds: ['primary', 'general', 'special'],
      dueOffsetDays: -30,
      periodEndOffsetDays: -40,
      citation: THIRTIETH_DAY,
    },
    {
      ...election,
      id: `tx_8th_day_before_election_${filer.suffix}`,
      name: '8th day before election report',
      electionKinds: ['primary', 'general', 'special'],
      dueOffsetDays: -8,
      periodEndOffsetDays: -10,
      citation: EIGHTH_DAY,
    },
    {
      ...election,
      id: `tx_runoff_report_${filer.suffix}`,
      name: 'Runoff report',
      electionKinds: ['primary_runoff', 'general_runoff'],
      dueOffsetDays: -8,
      periodEndOffsetDays: -10,
      citation: RUNOFF,
    },
  ];
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = FILERS.flatMap(rulesFor);
