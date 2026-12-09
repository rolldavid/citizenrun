// Wisconsin's campaign-finance reports (PIPE-finance-reports): Wis. Stat. § 11.0204 (when a
// candidate committee files) and § 11.0103(3) (what each report covers, and the next business day
// for a report due on a nonbusiness day). Quotes are copied from docs.legis.wisconsin.gov. The
// pages give session laws but no effective date, so `validFrom` is the opening of the earliest
// filing period the Ethics Commission's filing calendar publishes (July 1, 2025).
//
// The spring-election subsections (2)(a) and (3)(a) set the same 8-day and 15-day dates as the
// partisan ones cited here. Until December 1, 2027 a local candidate files with the filing officer
// of the office; from that date 2023 Wis. Act 126 has every committee file with the commission.
import type { Citation, IsoDate } from '../../types.ts';
import type { FiledWith, FinanceAppliesTo, FinanceReportRule, FinanceWaiver } from '../types.ts';

const S_0204 = 'https://docs.legis.wisconsin.gov/statutes/statutes/11/ii/0204';
const COMMISSION = 'Wisconsin Ethics Commission';
const VALID_FROM = '2025-07-01';

function cite(
  subsection: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null,
): Citation {
  return {
    citation: `Wis. Stat. § 11.0204${subsection}`,
    sourceUrl: S_0204,
    quote,
    validFrom,
    validTo,
  };
}

const QUOTES = {
  preprimary:
    '(a) File a preprimary report no earlier than 14 days and no later than 8 days preceding the primary.',
  preelection:
    '(a) File a preelection report no earlier than 14 days and no later than 8 days preceding the election.',
  continuingOdd: '(b) In an odd-numbered year, file a report on January 15 and July 15.',
  continuingEven: '(c) In an even-numbered year, file a report on January 15 and July 15.',
  september:
    '(cm) In an even-numbered year, file a report on September 30 indicating contributions, disbursements, and obligations received, made, or incurred after July 1 that are not included in the preprimary report.',
  postSpecial:
    '(d) Unless a continuing report is required to be filed under this subsection on or before the 45th day after the special election, file a postelection report no earlier than 23 days and no later than 45 days after each special election.',
} as const;

type Group = {
  readonly suffix: string;
  readonly appliesTo: FinanceAppliesTo;
  readonly filedWith: FiledWith;
  readonly agencyName: string | null;
  readonly validFrom: IsoDate;
  readonly validTo: IsoDate | null;
};

const GROUPS: readonly Group[] = [
  {
    suffix: 'state',
    appliesTo: { levels: ['state'], officeTypeIds: null },
    filedWith: 'state_agency',
    agencyName: COMMISSION,
    validFrom: VALID_FROM,
    validTo: null,
  },
  {
    suffix: 'local',
    appliesTo: { levels: ['county', 'local'], officeTypeIds: null },
    filedWith: 'local_filing_officer',
    agencyName: null,
    validFrom: VALID_FROM,
    validTo: '2027-11-30',
  },
  {
    suffix: 'local_2027',
    appliesTo: { levels: ['county', 'local'], officeTypeIds: null },
    filedWith: 'state_agency',
    agencyName: COMMISSION,
    validFrom: '2027-12-01',
    validTo: null,
  },
];

function rulesFor(group: Group): FinanceReportRule[] {
  const at = (subsection: string, quote: string) =>
    cite(subsection, quote, group.validFrom, group.validTo);
  const common = {
    appliesTo: group.appliesTo,
    filedWith: group.filedWith,
    agencyName: group.agencyName,
    // § 11.0103(3)(b): a report due on a nonbusiness day may be filed on the next business day.
    weekend: 'next_business_day',
  } as const;
  const id = (name: string) => `wi_${name}_${group.suffix}`;
  const continuing = (
    name: string,
    label: string,
    month: number,
    years: 'even' | 'odd',
    citation: Citation,
  ): FinanceReportRule => ({
    ...common,
    id: id(name),
    name: label,
    anchor: 'calendar',
    electionKinds: [],
    dueOffsetDays: null,
    // § 11.0103(3)(a)2: through the last day of the preceding month, which ends a quarter.
    periodEndOffsetDays: null,
    calendar: { month, day: 15, years },
    citation,
  });
  const continuingIds = [
    id('january_continuing_odd'),
    id('january_continuing_even'),
    id('july_continuing_odd'),
    id('july_continuing_even'),
  ];
  const postSpecialWaiver: FinanceWaiver = {
    ruleIds: continuingIds,
    // A continuing report due from the day after the election to its 45th day, counted from the
    // period end on its 22nd day.
    fromDayAfterPeriodEnd: -21,
    toDayAfterPeriodEnd: 23,
    citation: at('(5)(d)', QUOTES.postSpecial),
  };
  return [
    {
      ...common,
      id: id('pre_primary'),
      name: 'Pre-Primary',
      anchor: 'election',
      electionKinds: ['primary'],
      dueOffsetDays: -8,
      // § 11.0103(3)(a)1: complete through the 15th day preceding the primary or election.
      periodEndOffsetDays: -15,
      calendar: null,
      citation: at('(4)(a)', QUOTES.preprimary),
    },
    {
      ...common,
      id: id('pre_election'),
      name: 'Pre-Election',
      anchor: 'election',
      electionKinds: ['general', 'special'],
      dueOffsetDays: -8,
      periodEndOffsetDays: -15,
      calendar: null,
      citation: at('(5)(a)', QUOTES.preelection),
    },
    {
      ...common,
      id: id('post_special'),
      name: 'Post-Election Special Report',
      anchor: 'election',
      electionKinds: ['special'],
      dueOffsetDays: 45,
      // § 11.0103(3)(a)3: through the 22nd day following the special election.
      periodEndOffsetDays: 22,
      calendar: null,
      citation: at('(5)(d)', QUOTES.postSpecial),
      waivedBy: postSpecialWaiver,
    },
    continuing(
      'january_continuing_odd',
      'January Continuing',
      1,
      'odd',
      at('(5)(b)', QUOTES.continuingOdd),
    ),
    continuing(
      'january_continuing_even',
      'January Continuing',
      1,
      'even',
      at('(5)(c)', QUOTES.continuingEven),
    ),
    continuing(
      'july_continuing_odd',
      'July Continuing',
      7,
      'odd',
      at('(5)(b)', QUOTES.continuingOdd),
    ),
    continuing(
      'july_continuing_even',
      'July Continuing',
      7,
      'even',
      at('(5)(c)', QUOTES.continuingEven),
    ),
    {
      ...common,
      id: id('september'),
      name: 'September Report',
      anchor: 'calendar',
      electionKinds: [],
      dueOffsetDays: null,
      // § 11.0103(3)(a)4: through September 23.
      periodEndOffsetDays: -7,
      calendar: { month: 9, day: 30, years: 'even' },
      citation: at('(5)(cm)', QUOTES.september),
    },
  ];
}

export const FINANCE_RULES: readonly FinanceReportRule[] | null = GROUPS.flatMap(rulesFor);
