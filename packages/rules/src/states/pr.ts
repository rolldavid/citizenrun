// Puerto Rico deadline rules: quadrennial November general elections (Constitution Art. VI § 4,
// Electoral Code Law 58-2020, Municipal Code Law 107-2020) for territorial statewide offices,
// legislative chambers, Resident Commissioner, and the 78 municipalities.
import { composeStateRules } from '../compose.ts';
import type { StateHolidays, StateRulesPart } from '../compose.ts';
import {
  SUNDAY,
  addDays,
  federalHolidays,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../dates.ts';
import type { RunPlanTemplate } from '../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  StateRules,
  TrackKind,
  TrackOut,
} from '../types.ts';

const STATE = 'PR';
const FIRST_SERVED_YEAR = 2024;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2024-01-01';

export const PR_GENERAL = 'pr_general';
export const PR_NO_SENATE = 'pr_no_senate';
export const PR_PARTISAN = 'pr_partisan';
export const PR_NONE = 'pr_none';

export const PR_MUNI_GENERAL = 'pr_muni_general';
export const PR_MUNI_PARTISAN = 'pr_muni_partisan';

export const PR_PARTY_COMMITTEE = 'pr_party_committee';
export const PR_PARTY_NO_FILING = 'pr_party_no_filing';

const CONST_URL = 'https://www.lexjuris.com/lexprcont.htm';
const MUNICIPAL_CODE_URL =
  'https://docs.pr.gov/files/OGP/Biblioteca-Virtual/Leyes-Organicas/107-2020.pdf';
const REGULATION_URL =
  'https://www.ceepur.org/reglamentos/docs/2026/REGLAMENTO-RADICACION-DE-CANDIDATURAS-DE-LOS-PARTIDOS-POLITICOS-INDEPENDIENTES.pdf';
const CALENDAR_2028_URL =
  'https://ww2.ceepur.org/sites/ComisionEE/es-pr/Documents/ceecalendario2028.pdf';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return {
    citation,
    sourceUrl,
    quote,
    validFrom: SERVED_FROM,
    validTo: null,
  };
}

const GENERAL_ELECTION_CITE = cite(
  'Const. PR Art. VI § 4',
  CONST_URL,
  'Las elecciones generales se celebrarán cada cuatro años en el día del mes de noviembre que determine la Asamblea Legislativa.',
);

const PRIMARY_ELECTION_CITE = cite(
  'CEE 2028 Calendar (Law 58-2020)',
  CALENDAR_2028_URL,
  'Primarias locales: primer domingo de junio del año de elección general.',
);

const FILING_WINDOW_CITE = cite(
  'CEE Candidacy Filing Regulation (Law 58-2020)',
  REGULATION_URL,
  'El período de radicación de candidaturas transcurre del 1 al 30 de diciembre del año anterior al de las elecciones generales hasta el mediodía.',
);

const MUNICIPAL_TERM_CITE = cite(
  'Municipal Code Law 107-2020 Arts. 1.012, 1.022',
  MUNICIPAL_CODE_URL,
  'por un término de cuatro (4) años, contados a partir del segundo lunes de enero del año siguiente a la elección general',
);

const prHolidays: StateHolidays = (year) => ({
  state: STATE,
  year,
  holidays: federalHolidays(year),
});

function isQuadrennialYear(year: number): boolean {
  return year >= FIRST_SERVED_YEAR && year <= LAST_SERVED_YEAR && year % 4 === 0;
}

function junePrimaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, SUNDAY, 1);
}

function quadrennialContests(year: number, citation: Citation): ContestOut[] {
  if (!isQuadrennialYear(year)) return [];
  return [
    {
      kind: 'primary',
      party: 'other',
      date: junePrimaryDay(year),
      dateCitation: PRIMARY_ELECTION_CITE,
      electsOutright: false,
    },
    {
      kind: 'general',
      party: null,
      date: novemberElectionDay(year),
      dateCitation: citation,
      electsOutright: false,
    },
  ];
}

function prTracks(
  contest: ContestRef,
  _office: OfficeRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = Number(contest.date.slice(0, 4));
  if (!isQuadrennialYear(year)) return [];
  const opens = `${String(year - 1)}-12-01`;
  const closesRaw = `${String(year - 1)}-12-30`;
  const closes = roll(closesRaw, 'next_business_day', holidays(year - 1));
  const petitionDue = roll(`${String(year)}-02-15`, 'next_business_day', holidays(year));
  const track: TrackKind = contest.kind === 'primary' ? 'party_primary' : 'independent';
  return [
    {
      track,
      opensOn: { value: opens, citation: FILING_WINDOW_CITE },
      closesOn: { value: closes, citation: FILING_WINDOW_CITE },
      closesTime: { value: '12:00', citation: FILING_WINDOW_CITE },
      petitionOpens: { value: opens, citation: FILING_WINDOW_CITE },
      petitionDue: { value: petitionDue, citation: FILING_WINDOW_CITE },
      fee: null,
      signatures: null,
      alternatives: [],
      whereToFile: {
        value: 'Comisión Estatal de Elecciones de Puerto Rico (CEE)',
        citation: FILING_WINDOW_CITE,
      },
      withdrawalDeadline: null,
    },
  ];
}

function prCertificationDate(
  contest: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  const year = Number(contest.date.slice(0, 4));
  if (!isQuadrennialYear(year)) return null;
  // General canvass certification completes by December 31 of election year under Law 58-2020.
  const date =
    contest.kind === 'general'
      ? roll(`${String(year)}-12-31`, 'previous_business_day', holidays(year))
      : roll(addDays(contest.date, 30), 'next_business_day', holidays(year));
  return { value: date, citation: GENERAL_ELECTION_CITE };
}

export const prStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [PR_GENERAL, PR_NO_SENATE],
  trackSets: [PR_PARTISAN, PR_NONE],
  runPlanOfficeTypes: [],
  contests({ office, year }): readonly ContestOut[] {
    if (office.schedule === PR_NO_SENATE) return [];
    if (office.schedule === PR_GENERAL) {
      return quadrennialContests(year, GENERAL_ELECTION_CITE);
    }
    return [];
  },
  filingTracks({ office, contest }, holidays): readonly TrackOut[] {
    if (office.trackSet === PR_NONE) return [];
    if (office.trackSet === PR_PARTISAN) {
      return prTracks(contest, office, holidays);
    }
    return [];
  },
  certificationDate({ contest }, holidays): Computed<IsoDate> | null {
    return prCertificationDate(contest, holidays);
  },
  runPlan(): RunPlanTemplate | null {
    return null;
  },
};

export const prMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [PR_MUNI_GENERAL],
  trackSets: [PR_MUNI_PARTISAN],
  runPlanOfficeTypes: [],
  contests({ office, year }): readonly ContestOut[] {
    if (office.schedule === PR_MUNI_GENERAL) {
      return quadrennialContests(year, MUNICIPAL_TERM_CITE);
    }
    return [];
  },
  filingTracks({ office, contest }, holidays): readonly TrackOut[] {
    if (office.trackSet === PR_MUNI_PARTISAN) {
      return prTracks(contest, office, holidays);
    }
    return [];
  },
  certificationDate({ contest }, holidays): Computed<IsoDate> | null {
    return prCertificationDate(contest, holidays);
  },
  runPlan(): RunPlanTemplate | null {
    return null;
  },
};

export const prPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [PR_PARTY_COMMITTEE],
  trackSets: [PR_PARTY_NO_FILING],
  runPlanOfficeTypes: [],
  contests(): readonly ContestOut[] {
    return [];
  },
  filingTracks(): readonly TrackOut[] {
    return [];
  },
  certificationDate(): Computed<IsoDate> | null {
    return null;
  },
  runPlan(): RunPlanTemplate | null {
    return null;
  },
};

export const prRules: StateRules = composeStateRules({
  state: STATE,
  holidays: prHolidays,
  parts: [prStatewidePart, prMunicipalPart, prPartyPart],
});
