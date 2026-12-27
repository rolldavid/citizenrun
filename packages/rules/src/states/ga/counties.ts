// Georgia's counties family part (D-950, D-951): the contests, filing tracks and run plans of the
// county offices the fragment writes. County officers are elected at the November election of an
// even year after party primaries held on the general primary date, with a runoff 28 days after
// each when no candidate wins a majority (D-322). Which even years an office is elected in follows
// from its template's stagger groups (PIPE-expand step 8). A county governing authority whose local
// Act dates its seats otherwise is a local exception left to notices (D-330). The qualifying fee is
// a share of a minimum salary that the county may supplement, so the template's `county_pay` is
// local and this part gives no `countyPay` (D-317).
import type { StateRulesPart } from '../../compose.ts';
import { gaLocalCertification } from '../statutory-certification.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
} from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

export const GA_COUNTY_PARTISAN = 'ga_county_partisan';
/**
 * A county office of a county whose elected coroner was abolished, other than the sheriff and a
 * governing authority set up by local constitutional amendment: partisan through 2027, and from
 * 2028 elected in a nonpartisan election held with the general primary (21-2-140).
 */
export const GA_COUNTY_CLEC = 'ga_county_clec';

const STATE = 'GA';

// The Official Code of Georgia Annotated, Title 21, as the General Assembly publishes it: the 2023
// edition of the volume and its 2025 supplement.
const CODE_2023 =
  'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/t21-(v18)-2023-pdf.pdf';
const SUPPLEMENT_2025 =
  'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/t21-(v18)-pdf.pdf';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const NOVEMBER_DAY = cite(
  'O.C.G.A. § 21-2-2(15)',
  SUPPLEMENT_2025,
  '“November election” means the general election held on the Tuesday next following the first Monday in November in each even-numbered year.',
);
const COUNTY_OFFICERS_IN_NOVEMBER = cite(
  'O.C.G.A. § 21-2-9(a)',
  CODE_2023,
  'county officers not elected pursuant to Code Section 21-2-139 shall be elected in the November election next preceding the expiration of the term of office.',
);
const PRIMARY_DAY = cite(
  'O.C.G.A. § 21-2-150',
  CODE_2023,
  'Whenever any political party holds a primary to nominate candidates for public offices to be filled in the ensuing November election, such primary shall be held on the Tuesday of the twenty-fourth week prior to the November general election in each even-numbered year',
);
const RUNOFF_DAY = cite(
  'O.C.G.A. § 21-2-501(a)(1)',
  CODE_2023,
  'In instances where no candidate receives a majority of the votes cast, a run-off primary, special primary runoff, run-off election, or special election runoff between the candidates receiving the two highest numbers of votes shall be held. Unless such date is postponed by a court order, such runoff shall be held on the twenty-eighth day after the day of holding the preceding general or special primary or general or special election.',
);
/** 24 weeks: the general primary is on the Tuesday of the twenty-fourth week before the November election. */
const PRIMARY_DAYS_BEFORE_NOVEMBER = 168;
const RUNOFF_DAYS_AFTER = 28;

const QUALIFYING = cite(
  'O.C.G.A. § 21-2-153(c)(1)(A)',
  SUPPLEMENT_2025,
  'In the case of a general state or county primary, the candidates or their agents shall commence qualifying at 9:00 A.M. on the Monday of the eleventh week immediately prior to the state or county primary and shall cease qualifying at 12:00 Noon on the Friday immediately following such Monday, notwithstanding the fact that any such days may be legal holidays.',
);
/** The Monday of the eleventh week before the primary's Tuesday is 78 days before it; the Friday, 74. */
const QUALIFYING_OPENS_DAYS_BEFORE = 78;
const QUALIFYING_CLOSES_DAYS_BEFORE = 74;

const PARTY_QUALIFYING_OFFICIAL = cite(
  'O.C.G.A. § 21-2-153(c)(2)',
  CODE_2023,
  'If a political party has not designated at least 14 days immediately prior to the beginning of qualifying a party official in a county with whom the candidates of such party for county elective offices shall qualify, the election superintendent of the county shall qualify candidates on behalf of such party.',
);
const COUNTY_FEE = cite(
  'O.C.G.A. § 21-2-131(a)(1)(A)',
  CODE_2023,
  'Except as otherwise provided in subparagraph (B) of this paragraph, such fee shall be 3 percent of the total gross salary of the office paid in the preceding calendar',
);
const PAUPER_PETITION = cite(
  'O.C.G.A. § 21-2-153(a.1)(1)',
  SUPPLEMENT_2025,
  'A qualifying petition of a candidate for any other office shall be signed by a number of voters equal to 1 percent of the total number of registered voters eligible to vote in the last election for the filling of the office the candidate is seeking',
);

const INDEPENDENT_NOTICE = cite(
  'O.C.G.A. § 21-2-132(d)(3)',
  SUPPLEMENT_2025,
  'Each candidate for a county office, or his or her agent, desiring to have his or her name placed on the election ballot shall file notice of his or her candidacy in the office of the superintendent of his or her county during the period beginning at 9:00 A.M. on the Monday of the thirty-fifth week immediately prior to the election and ending at 12:00 Noon on the Friday immediately following such Monday, notwithstanding the fact that any such days may be legal holidays, in the case of a general election',
);
/** The Monday of the thirty-fifth week before the November Tuesday is 246 days before it; the Friday, 242. */
const NOTICE_OPENS_DAYS_BEFORE = 246;
const NOTICE_CLOSES_DAYS_BEFORE = 242;
const NOMINATION_PETITION = cite(
  'O.C.G.A. § 21-2-132(e)',
  SUPPLEMENT_2025,
  'Each candidate required to file a notice of candidacy by this Code section shall, no earlier than 9:00 A.M. on the fourth Monday in June immediately prior to the election and no later than 12:00 Noon on the second Tuesday in July immediately prior to the election, file with the same official with whom he or she filed his or her notice of candidacy a nomination petition in the form prescribed in Code Section 21-2-170',
);
const PETITION_SIGNATURES = cite(
  'O.C.G.A. § 21-2-170(b)',
  CODE_2023,
  'A nomination petition of a candidate for any other office shall be signed by a number of voters equal to 5 percent of the total number of registered voters eligible to vote in the last election for the filling of the office the candidate is seeking',
);
const INDEPENDENT_PAUPER_PETITION = cite(
  'O.C.G.A. § 21-2-132(h)(1)',
  SUPPLEMENT_2025,
  'A qualifying petition of a candidate for any other office shall be signed by a number of voters equal to 1 percent of the total number of registered voters eligible to vote in the last election for the filling of the office the candidate is seeking',
);
const FEE_TO_SUPERINTENDENT = cite(
  'O.C.G.A. § 21-2-131(b)(2)',
  CODE_2023,
  'superintendent or Secretary of State at the time the notice of candidacy is filed by the candidate.',
);

const WRITE_IN = cite(
  'O.C.G.A. § 21-2-133(a)',
  CODE_2023,
  'No person elected on a write-in vote shall be eligible to hold office unless notice of his or her intention of candidacy was filed and published no earlier than January 1 and no later than the Tuesday after the first Monday in September prior to the election for county, state, and federal elections',
);
const WRITE_IN_WHERE = cite(
  'O.C.G.A. § 21-2-133(a)(2)',
  CODE_2023,
  'In a general or special election of county officers, notice shall be filed with the superintendent of elections in the county in which he or she is to be a candidate and published in the official organ of the same county',
);

// The Act that makes a consolidated law enforcement county's offices nonpartisan (2026 Ga. Laws,
// HB 369), as the Governor's office publishes it signed; in force on January 1, 2028.
const HB_369 = 'https://gov.georgia.gov/document/2026-signed-legislation/hb-369/download';
const NONPARTISAN_FROM: IsoDate = '2028-01-01';
const NONPARTISAN_FROM_YEAR = 2028;
const CLEC_DAY = cite(
  'O.C.G.A. § 21-2-140(d), as enacted by 2026 Ga. Laws HB 369, § 2',
  HB_369,
  'County officers provided for in subsection (b) of this Code section shall be elected in nonpartisan elections held and conducted in conjunction with the general primary in even-numbered years in accordance with this chapter without a prior nonpartisan primary.',
  NONPARTISAN_FROM,
);
const CLEC_QUALIFYING = cite(
  'O.C.G.A. § 21-2-132(c)(2), as amended by 2026 Ga. Laws HB 369, § 1, applied by § 21-2-140(d)',
  HB_369,
  'shall file notice of candidacy in the office of the superintendent no earlier than 9:00 A.M. on the Monday of the eleventh week immediately prior to the election and no later than 12:00 Noon on the Friday immediately following such Monday, notwithstanding the fact that any such days may be legal holidays',
  NONPARTISAN_FROM,
);
const NONPARTISAN_WRITE_IN = cite(
  'O.C.G.A. § 21-2-133(a)',
  CODE_2023,
  'no later than seven days after the close of the qualifying period for nonpartisan elections in the case of nonpartisan elections for state or county offices',
  NONPARTISAN_FROM,
);
/** The write-in notice for a nonpartisan county election: seven days after qualifying closes. */
const NONPARTISAN_WRITE_IN_DAYS_AFTER = 7;

/** The political parties whose county primaries the published calendars and notices show. */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ga counties: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, kind: 'schedule' | 'track set'): void {
  if (id !== GA_COUNTY_PARTISAN && id !== GA_COUNTY_CLEC) {
    throw new RangeError(`ga counties: unknown ${kind} ${id}`);
  }
}

/** A consolidated law enforcement county's office in a year its election is nonpartisan. */
function nonpartisanYear(id: string, year: number): boolean {
  return id === GA_COUNTY_CLEC && year >= NONPARTISAN_FROM_YEAR;
}

/** The general primary of an even year: the Tuesday 24 weeks before the November election. */
function generalPrimary(year: number): IsoDate {
  return daysBefore(novemberElectionDay(year), PRIMARY_DAYS_BEFORE_NOVEMBER);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  assertKnown(office.schedule, 'schedule');
  if (year % 2 !== 0) {
    return [];
  }
  // Ga. L. 2026, HB 1587 abolishes the elected Cobb County surveyor effective January 1, 2029.
  if (office.templateKey === 'cobb-surveyor' && year >= 2028) {
    return [];
  }
  const primary = generalPrimary(year);
  if (nonpartisanYear(office.schedule, year)) {
    // 21-2-140(d): with the general primary, no prior primary; a runoff 28 days later (21-2-501).
    return [
      {
        date: primary,
        kind: 'general',
        party: null,
        dateCitation: CLEC_DAY,
        electsOutright: false,
      },
      {
        date: addDays(primary, RUNOFF_DAYS_AFTER),
        kind: 'general_runoff',
        party: null,
        dateCitation: RUNOFF_DAY,
        electsOutright: false,
      },
    ];
  }
  const november = novemberElectionDay(year);
  const byParty = (date: IsoDate, kind: 'primary' | 'primary_runoff', citation: Citation) =>
    PRIMARY_PARTIES.map((party): ContestOut => ({
      date,
      kind,
      party,
      dateCitation: citation,
      electsOutright: false,
    }));
  return [
    ...byParty(primary, 'primary', PRIMARY_DAY),
    ...byParty(addDays(primary, RUNOFF_DAYS_AFTER), 'primary_runoff', RUNOFF_DAY),
    {
      date: november,
      kind: 'general',
      party: null,
      dateCitation:
        office.officeTypeId === 'county-commission' ? COUNTY_OFFICERS_IN_NOVEMBER : NOVEMBER_DAY,
      electsOutright: false,
    },
    {
      date: addDays(november, RUNOFF_DAYS_AFTER),
      kind: 'general_runoff',
      party: null,
      dateCitation: RUNOFF_DAY,
      electsOutright: false,
    },
  ];
}

const NO_TRACK_FIELDS = {
  petitionOpens: null,
  petitionDue: null,
  alternatives: [],
  withdrawalDeadline: null,
} as const;

/** The qualifying week before the general primary, with the county party (21-2-153). */
function partyPrimaryTrack(primary: IsoDate): TrackOut {
  return {
    ...NO_TRACK_FIELDS,
    track: 'party_primary',
    opensOn: computed(daysBefore(primary, QUALIFYING_OPENS_DAYS_BEFORE), QUALIFYING),
    closesOn: computed(daysBefore(primary, QUALIFYING_CLOSES_DAYS_BEFORE), QUALIFYING),
    closesTime: computed('12:00', QUALIFYING),
    fee: computed({ kind: 'percent_of_annual_pay', percent: 3 } as const, COUNTY_FEE),
    signatures: computed({ kind: 'none' } as const, QUALIFYING),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed(
          { kind: 'percent_of_registered', percent: 1 } as const,
          PAUPER_PETITION,
        ),
      },
    ],
    whereToFile: computed(
      "The county party official the candidate's political party designates, or the county election superintendent when the party designates none",
      PARTY_QUALIFYING_OFFICIAL,
    ),
  };
}

/**
 * The independent or political body candidate's notice of candidacy in the thirty-fifth week before
 * the November election (21-2-132(d)(3)) and the nomination petition from the fourth Monday in June
 * to the second Tuesday in July (21-2-132(e)). Neither moves: the notice week stands
 * notwithstanding holidays, and no legal holiday falls on those Mondays or Tuesdays.
 */
function independentTrack(november: IsoDate): TrackOut {
  const year = Number(november.slice(0, 4));
  return {
    track: 'independent',
    opensOn: computed(daysBefore(november, NOTICE_OPENS_DAYS_BEFORE), INDEPENDENT_NOTICE),
    closesOn: computed(daysBefore(november, NOTICE_CLOSES_DAYS_BEFORE), INDEPENDENT_NOTICE),
    closesTime: computed('12:00', INDEPENDENT_NOTICE),
    petitionOpens: computed(nthWeekdayOfMonth(year, 6, MONDAY, 4), NOMINATION_PETITION),
    petitionDue: computed(nthWeekdayOfMonth(year, 7, TUESDAY, 2), NOMINATION_PETITION),
    fee: computed({ kind: 'percent_of_annual_pay', percent: 3 } as const, COUNTY_FEE),
    signatures: computed(
      { kind: 'percent_of_registered', percent: 5 } as const,
      PETITION_SIGNATURES,
    ),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed(
          { kind: 'percent_of_registered', percent: 1 } as const,
          INDEPENDENT_PAUPER_PETITION,
        ),
      },
    ],
    whereToFile: computed('The election superintendent of the county', INDEPENDENT_NOTICE),
    withdrawalDeadline: null,
  };
}

/** The write-in notice, filed and published by the Tuesday after the first Monday in September. */
function writeInTrack(november: IsoDate): TrackOut {
  const year = Number(november.slice(0, 4));
  return {
    ...NO_TRACK_FIELDS,
    track: 'write_in',
    opensOn: computed(`${String(year)}-01-01`, WRITE_IN),
    closesOn: computed(addDays(nthWeekdayOfMonth(year, 9, MONDAY, 1), 1), WRITE_IN),
    closesTime: null,
    fee: computed({ kind: 'none' } as const, WRITE_IN),
    signatures: computed({ kind: 'none' } as const, WRITE_IN),
    whereToFile: computed('The superintendent of elections in the county', WRITE_IN_WHERE),
  };
}

/**
 * A consolidated law enforcement county's nonpartisan election from 2028: notice of candidacy with
 * the superintendent in the eleventh week before it (21-2-132(c)(2) by 21-2-140(d)), and the write-in
 * notice seven days after qualifying closes (21-2-133(a)).
 */
function nonpartisanTracks(election: IsoDate): readonly TrackOut[] {
  const closesOn = daysBefore(election, QUALIFYING_CLOSES_DAYS_BEFORE);
  return [
    {
      ...NO_TRACK_FIELDS,
      track: 'nonpartisan',
      opensOn: computed(daysBefore(election, QUALIFYING_OPENS_DAYS_BEFORE), CLEC_QUALIFYING),
      closesOn: computed(closesOn, CLEC_QUALIFYING),
      closesTime: computed('12:00', CLEC_QUALIFYING),
      fee: computed({ kind: 'percent_of_annual_pay', percent: 3 } as const, COUNTY_FEE),
      signatures: computed({ kind: 'none' } as const, CLEC_QUALIFYING),
      alternatives: [
        {
          kind: 'petition_in_lieu_of_fee',
          signatures: computed(
            { kind: 'percent_of_registered', percent: 1 } as const,
            INDEPENDENT_PAUPER_PETITION,
          ),
        },
      ],
      whereToFile: computed('The election superintendent of the county', CLEC_QUALIFYING),
    },
    {
      ...NO_TRACK_FIELDS,
      track: 'write_in',
      opensOn: computed(`${election.slice(0, 4)}-01-01`, WRITE_IN),
      closesOn: computed(addDays(closesOn, NONPARTISAN_WRITE_IN_DAYS_AFTER), NONPARTISAN_WRITE_IN),
      closesTime: null,
      fee: computed({ kind: 'none' } as const, NONPARTISAN_WRITE_IN),
      signatures: computed({ kind: 'none' } as const, NONPARTISAN_WRITE_IN),
      whereToFile: computed('The superintendent of elections in the county', WRITE_IN_WHERE),
    },
  ];
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  assertKnown(office.trackSet, 'track set');
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  if (nonpartisanYear(office.trackSet, year)) {
    return contest.kind === 'general' ? nonpartisanTracks(generalPrimary(year)) : [];
  }
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(generalPrimary(year))];
  }
  if (contest.kind === 'general') {
    const november = novemberElectionDay(year);
    return [independentTrack(november), writeInTrack(november)];
  }
  // A runoff takes no filing (21-2-133(c) bars write-ins in it).
  return [];
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchors and
// form kinds. A party candidate's pauper's affidavit and qualifying petition are filed at qualifying;
// an independent candidate's nomination petition is due on the petition date. No section read gives
// the campaign-finance registration a deadline, so the plan has no register_committee step.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

type StepId = RunPlanTemplateStep['id'];

function step(
  id: StepId,
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function runPlanFor(filer: TrackKind): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: filer === 'nonpartisan' ? NONPARTISAN_FROM : SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        filer === 'party_primary' ? note(PARTY_QUALIFYING_OFFICIAL) : null,
      ),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step(
        'pay_filing_fee',
        'fee',
        'closes_on',
        [],
        note(filer === 'party_primary' ? COUNTY_FEE : FEE_TO_SUPERINTENDENT),
      ),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/**
 * The office types whose run plan this part answers. The solicitor-general (`district-attorney`) is
 * left to the generic template, so the courts family can answer for the judicial circuits' district
 * attorneys without a second owner of the type.
 */
export const GA_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-executive',
  'sheriff',
  'county-treasurer',
  'county-row-other',
] as const;

const FILER_TRACKS: ReadonlySet<TrackKind> = new Set([
  'party_primary',
  'independent',
  'nonpartisan',
]);

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    filer === null ||
    !FILER_TRACKS.has(filer) ||
    !(GA_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < (filer === 'nonpartisan' ? NONPARTISAN_FROM : SERVED_FROM)
  ) {
    return null;
  }
  return runPlanFor(filer);
}

export const gaCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [GA_COUNTY_PARTISAN, GA_COUNTY_CLEC],
  trackSets: [GA_COUNTY_PARTISAN, GA_COUNTY_CLEC],
  runPlanOfficeTypes: GA_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ contest }, holidays) => gaLocalCertification(contest, holidays),
  runPlan,
};
