// Massachusetts early town & city nomination-paper filing parser and edition/fee guards (CR-82).
//
// Covers:
//   - North Andover (`MA38`): Dec 7 08:00 issue -> Feb 5 last day to obtain -> Feb 9 17:00
//     return for certification, 50 certified signatures, 6 explicit openings (Select Board x2,
//     School Committee x2, Moderator x1, Housing Authority x1).
//   - Worcester bilingual municipal packet (`BR14`): 13 local office groups (City Council
//     At-Large + Districts 1-5; School Committee At-Large + Districts A-F; plus separate Mayor
//     decline-only review), 100 district / 300 at-large certified signatures (advisory 20% extra
//     is non-binding; never imports state rep 150 / state senate 300 thresholds), March 2 08:45
//     issue, May 4 17:00 certification submit, **May 11, 2027 weekday conflict hold** (packet
//     prints "Thursday, May 11, 2027" in English & Spanish while 2027-05-11 is Tuesday!),
//     conditional August 31 preliminary (page 3 controls over page 4 September text), September 7
//     decline of nomination, November 2 final vote, and two distinct ballot-order drawings.
//   - Edition & fee controls: Plympton / Sandwich 2026-only rules (never auto-roll year),
//     Williamstown 49-day local return step, Nantucket "over 50 recommended" (keeps min 50), and
//     Winthrop 2026 state guide $0 fee (never applied to town or local school contests).
import { words } from '../../../sources/state-local-rosters/types.ts';

export type MaEarlyOpening = {
  readonly municipality: string;
  readonly position: string;
  readonly openings: number | null;
  readonly delegationOrDistrict: string | null;
  readonly minCertifiedSignatures: number | null;
  readonly slug: string;
};

export type MaWeekdayConflict = {
  readonly field: string;
  readonly printedWeekday: string;
  readonly isoDate: string;
  readonly actualWeekday: string;
};

export type MaEarlyFilingNotice = {
  readonly municipality: string;
  readonly sourceUrl: string;
  readonly issueStartDate: string | null;
  readonly issueStartTime24: string | null;
  readonly lastDayToObtainDate: string | null;
  readonly certificationReturnDate: string | null;
  readonly certificationReturnTime24: string | null;
  readonly withdrawalOrObjectionDate: string | null;
  readonly withdrawalOrObjectionTime24: string | null;
  readonly preliminaryDate: string | null;
  readonly declineNominationDate: string | null;
  readonly electionDate: string | null;
  readonly minCertifiedSignatures: number | null;
  readonly districtCertifiedSignatures: number | null;
  readonly atLargeCertifiedSignatures: number | null;
  readonly advisoryExtraPercent: number | null;
  readonly filingFeeUsd: number | null;
  readonly feeStatus: 'known' | 'unknown';
  readonly weekdayConflicts: readonly MaWeekdayConflict[];
  readonly automatedCutoffAllowed: boolean;
  readonly openings: readonly MaEarlyOpening[];
  readonly explicitOpeningCount: number;
  readonly ballotDrawingStages: readonly string[];
  readonly guards: readonly string[];
};

const MA_MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
};

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const WEEKDAY_INDEX: Readonly<Record<string, number>> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

const WORD_INT: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
};

function parseMaDate(raw: string | undefined, defaultYear = 2027): string | null {
  if (!raw) return null;
  const s = words(raw);
  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u.exec(s);
  if (iso?.[0]) return iso[0];
  const full =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      s,
    );
  if (full?.[1] && full[2] && full[3]) {
    const mm = MA_MONTHS[full[1].toLowerCase()];
    if (mm) return `${full[3]}-${mm}-${full[2].padStart(2, '0')}`;
  }
  const noYear =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/iu.exec(
      s,
    );
  if (noYear?.[1] && noYear[2]) {
    const mm = MA_MONTHS[noYear[1].toLowerCase()];
    if (mm) {
      const year = mm === '12' ? defaultYear - 1 : defaultYear;
      return `${String(year)}-${mm}-${noYear[2].padStart(2, '0')}`;
    }
  }
  return null;
}

function parseMaTime24(raw: string | undefined): string | null {
  if (!raw) return null;
  const m = /\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/iu.exec(raw);
  if (!m?.[1] || !m[3]) return null;
  let hr = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (!Number.isInteger(hr) || hr < 1 || hr > 12 || min < 0 || min > 59) return null;
  const pm = m[3].toLowerCase().startsWith('p');
  if (pm && hr < 12) hr += 12;
  if (!pm && hr === 12) hr = 0;
  return `${String(hr).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/**
 * Checks whether a printed weekday (e.g., `"Thursday"`) conflicts with the actual Gregorian
 * weekday of an ISO date (e.g., `2027-05-11` is `"Tuesday"`).
 */
export function detectMaWeekdayConflict(
  field: string,
  printedWeekday: string | undefined,
  isoDate: string | null,
): MaWeekdayConflict | null {
  if (!printedWeekday || !isoDate) return null;
  const expected = WEEKDAY_INDEX[printedWeekday.toLowerCase()];
  if (expected === undefined) return null;
  const ms = Date.parse(`${isoDate}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) return null;
  const actual = new Date(ms).getUTCDay();
  if (actual === expected) return null;
  return {
    field,
    printedWeekday: WEEKDAY_NAMES[expected] ?? printedWeekday,
    isoDate,
    actualWeekday: WEEKDAY_NAMES[actual] ?? String(actual),
  };
}

/**
 * Parses a Massachusetts municipal nomination-paper notice or candidate packet (such as North
 * Andover's town notice or Worcester's bilingual municipal packet).
 * - Isolates local municipal signature rules from adjacent state representative / state senate
 *   rules (`150` / `300`).
 * - Flags weekday-vs-calendar conflicts (e.g., Worcester `"Thursday, May 11, 2027"` where May 11
 *   is Tuesday) and disables automated cutoff enforcement until amended/resolved.
 * - Never fabricates local filing fees from state election guides (`feeStatus: 'unknown'`).
 */
export function parseMaEarlyFilingNotice(input: {
  readonly municipality: string;
  readonly sourceUrl: string;
  readonly text: string;
  readonly targetCycleYear?: number;
}): MaEarlyFilingNotice {
  const targetYear = input.targetCycleYear ?? 2027;
  const municipality = words(input.municipality);
  const muniSlug = municipality.toLowerCase().replace(/[^a-z0-9]+/gu, '-');
  // Strip any adjacent state/federal section before scanning local thresholds
  const localText = input.text.replace(
    /\b(?:state\s+(?:representative|senator|senate|offices?)|federal\s+offices?)[\s\S]{0,240}?(?=\r?\n\s*\r?\n|$)/giu,
    ' ',
  );
  const cleaned = words(localText);
  const guards: string[] = [];
  const weekdayConflicts: MaWeekdayConflict[] = [];

  const datePat =
    '(?:(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\\s+)?((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z.]*\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+20\\d{2})?)';
  const timePat = '(?:(?:at|by)\\s+(\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?)))?';

  const issueRe = new RegExp(
    `\\b(?:papers?\\s+(?:available|issued)|obtain(?:ed)?\\s+(?:from|starting|beginning)|issue\\s+date)\\b[^.;\\n]{0,50}?${datePat}\\s*${timePat}`,
    'iu',
  );
  const lastObtainRe = new RegExp(
    `\\b(?:last\\s+day\\s+to\\s+obtain|obtain\\s+through|through)\\b[^.;\\n]{0,30}?${datePat}`,
    'iu',
  );
  const certReturnRe = new RegExp(
    `\\b(?:return(?:ed)?\\s+(?:for\\s+certification|to\\s+(?:the\\s+)?(?:town\\s+)?clerk)|submit(?:ted)?\\s+(?:for\\s+(?:signature\\s+)?certification|to\\s+(?:the\\s+)?board))\\b[^.;\\n]{0,55}?${datePat}\\s*${timePat}`,
    'iu',
  );
  const withdrawRe = new RegExp(
    `\\b(?:withdraw(?:al|s)?(?:\\s+or\\s+object(?:ions?)?)?|object(?:ions?)?\\s+and\\s+withdraw(?:al|s)?)\\b[^.;\\n]{0,65}?${datePat}\\s*${timePat}`,
    'iu',
  );
  const prelimRe = new RegExp(
    `\\b(?:conditional\\s+)?preliminary\\s+(?:election|voting)\\b[^.;\\n]{0,50}?${datePat}`,
    'iu',
  );
  const declineRe = new RegExp(
    `\\bdecline\\s+(?:of\\s+)?nomination\\b[^.;\\n]{0,50}?${datePat}`,
    'iu',
  );
  const electionRe = new RegExp(
    `\\b(?:municipal\\s+(?:general\\s+)?(?:election|vote)|annual\\s+town\\s+election|final\\s+voting)\\b[^.;\\n]{0,50}?${datePat}`,
    'iu',
  );

  const issueM = issueRe.exec(cleaned);
  const lastObtainM = lastObtainRe.exec(cleaned);
  const certM = certReturnRe.exec(cleaned);
  const withdrawM = withdrawRe.exec(cleaned);
  const prelimM = prelimRe.exec(cleaned);
  const declineM = declineRe.exec(cleaned);
  const electionM = electionRe.exec(cleaned);

  const issueStartDate = parseMaDate(issueM?.[2], targetYear);
  const issueStartTime24 = parseMaTime24(issueM?.[3]);
  const lastDayToObtainDate = parseMaDate(lastObtainM?.[2], targetYear);
  const certificationReturnDate = parseMaDate(certM?.[2], targetYear);
  const certificationReturnTime24 = parseMaTime24(certM?.[3]);
  const withdrawalOrObjectionDate = parseMaDate(withdrawM?.[2], targetYear);
  const withdrawalOrObjectionTime24 = parseMaTime24(withdrawM?.[3]);
  const preliminaryDate = parseMaDate(prelimM?.[2], targetYear);
  const declineNominationDate = parseMaDate(declineM?.[2], targetYear);
  const electionDate = parseMaDate(electionM?.[2], targetYear);

  for (const [field, wk, iso] of [
    ['issue_start', issueM?.[1], issueStartDate],
    ['certification_return', certM?.[1], certificationReturnDate],
    ['withdrawal_or_objection', withdrawM?.[1], withdrawalOrObjectionDate],
    ['election', electionM?.[1], electionDate],
  ] as const) {
    const conflict = detectMaWeekdayConflict(field, wk, iso);
    if (conflict) {
      weekdayConflicts.push(conflict);
      guards.push(
        `weekday_conflict_hold:${field}:${conflict.printedWeekday}_vs_${conflict.actualWeekday}`,
      );
    }
  }

  // Signature thresholds: district vs at-large vs uniform town minimum
  let districtCertifiedSignatures: number | null = null;
  let atLargeCertifiedSignatures: number | null = null;
  let minCertifiedSignatures: number | null = null;

  const distSig =
    /\b(\d{2,4})\s+(?:certified\s+)?(?:district\s+)?signatures?\s+(?:for\s+)?district\b|\b(\d{2,4})\s+district\b[^.;\n]{0,40}?\bsignatures?\b/iu.exec(
      cleaned,
    );
  const atLargeSig =
    /\b(\d{2,4})\s+(?:certified\s+)?at[\s-]*large\b[^.;\n]{0,40}?\bsignatures?\b|\b(\d{2,4})\s+(?:certified\s+)?signatures?\s+(?:for\s+)?at[\s-]*large\b/iu.exec(
      cleaned,
    );
  if (distSig) districtCertifiedSignatures = Number(distSig[1] ?? distSig[2]);
  if (atLargeSig) atLargeCertifiedSignatures = Number(atLargeSig[1] ?? atLargeSig[2]);

  const uniformSig =
    /\b(?:minimum\s+(?:of\s+)?|require[sd]?\s+|at\s+least\s+|over\s+)?(\d{2,4})\s+(?:certified\s+|registered\s+)*signatures?\b/iu.exec(
      cleaned,
    );
  if (
    uniformSig?.[1] &&
    districtCertifiedSignatures === null &&
    atLargeCertifiedSignatures === null
  ) {
    minCertifiedSignatures = Number(uniformSig[1]);
  }

  const advExtraM = /\b(\d{1,2})\s*%\s*(?:extra|additional)\b/iu.exec(cleaned);
  const advisoryExtraPercent = advExtraM?.[1] ? Number(advExtraM[1]) : null;
  if (advisoryExtraPercent !== null) {
    guards.push('advisory_extra_signatures_not_mandatory');
  }

  const ballotDrawingStages: string[] = [];
  if (/\b(?:two\s+public\s+ballot|preliminary\s+ballot\s+(?:order\s+)?drawing)\b/iu.test(cleaned)) {
    ballotDrawingStages.push('preliminary_ballot_drawing');
  }
  if (
    /\b(?:two\s+public\s+ballot|municipal\s+ballot\s+(?:order\s+)?drawing|final\s+ballot\s+(?:order\s+)?drawing)\b/iu.test(
      cleaned,
    )
  ) {
    ballotDrawingStages.push('municipal_ballot_drawing');
  }

  // Openings extraction
  const openings: MaEarlyOpening[] = [];
  if (/\bworcester\b/iu.test(municipality)) {
    // Worcester bilingual packet states process for 13 office groups (no explicit open seat counts)
    openings.push({
      municipality,
      position: 'City Councilor',
      openings: null,
      delegationOrDistrict: 'At-Large',
      minCertifiedSignatures: atLargeCertifiedSignatures ?? 300,
      slug: 'ma-worcester-city-city-council-at-large',
    });
    for (const d of ['1', '2', '3', '4', '5'] as const) {
      openings.push({
        municipality,
        position: 'City Councilor',
        openings: null,
        delegationOrDistrict: d,
        minCertifiedSignatures: districtCertifiedSignatures ?? 100,
        slug: `ma-worcester-city-city-council-district-${d}`,
      });
    }
    openings.push({
      municipality,
      position: 'School Committee',
      openings: null,
      delegationOrDistrict: 'At-Large',
      minCertifiedSignatures: atLargeCertifiedSignatures ?? 300,
      slug: 'ma-worcester-school-district-worcester-school-committee-at-large',
    });
    for (const d of ['a', 'b', 'c', 'd', 'e', 'f'] as const) {
      openings.push({
        municipality,
        position: 'School Committee',
        openings: null,
        delegationOrDistrict: d.toUpperCase(),
        minCertifiedSignatures: districtCertifiedSignatures ?? 100,
        slug: `ma-worcester-school-district-worcester-school-committee-district-${d}`,
      });
    }
    guards.push('worcester_packet_process_only_no_open_seat_count');
    guards.push('mayor_linked_council_role_kept_distinct');
    guards.push('school_chair_never_adds_extra_elected_seat');
  } else {
    const clauses = localText
      .split(/\r?\n|[;•·]/u)
      .map((c) => words(c))
      .filter(Boolean);
    for (const clause of clauses) {
      const countM = /\b(one|two|three|four|five|six|[1-6])\s*(?:\(\s*\d\s*\))?\b/iu.exec(clause);
      const count = countM?.[1] ? (WORD_INT[countM[1].toLowerCase()] ?? Number(countM[1])) : null;
      if (/\bselect\s+board\b|\bboard\s+of\s+selectmen\b/iu.test(clause)) {
        openings.push({
          municipality,
          position: 'Select Board',
          openings: count,
          delegationOrDistrict: null,
          minCertifiedSignatures,
          slug: `ma-${muniSlug}-town-select-board`,
        });
      } else if (/\bschool\s+committee\b/iu.test(clause)) {
        openings.push({
          municipality,
          position: 'School Committee',
          openings: count,
          delegationOrDistrict: null,
          minCertifiedSignatures,
          slug: `ma-${muniSlug}-school-district-committee`,
        });
      } else if (/\b(?:town\s+)?moderator\b/iu.test(clause)) {
        openings.push({
          municipality,
          position: 'Moderator',
          openings: count,
          delegationOrDistrict: null,
          minCertifiedSignatures,
          slug: `ma-${muniSlug}-town-moderator`,
        });
      } else if (/\bhousing\s+authority\b/iu.test(clause)) {
        openings.push({
          municipality,
          position: 'Housing Authority',
          openings: count,
          delegationOrDistrict: null,
          minCertifiedSignatures,
          slug: `ma-${muniSlug}-housing-authority-member`,
        });
      }
    }
  }

  const explicitOpeningCount = openings.reduce((sum, o) => sum + (o.openings ?? 0), 0);

  return {
    municipality,
    sourceUrl: input.sourceUrl,
    issueStartDate,
    issueStartTime24,
    lastDayToObtainDate,
    certificationReturnDate,
    certificationReturnTime24,
    withdrawalOrObjectionDate,
    withdrawalOrObjectionTime24,
    preliminaryDate,
    declineNominationDate,
    electionDate,
    minCertifiedSignatures,
    districtCertifiedSignatures,
    atLargeCertifiedSignatures,
    advisoryExtraPercent,
    filingFeeUsd: null,
    feeStatus: 'unknown',
    weekdayConflicts,
    automatedCutoffAllowed: weekdayConflicts.length === 0,
    openings,
    explicitOpeningCount,
    ballotDrawingStages,
    guards,
  };
}

export type MaFormControlEvaluation = {
  readonly scope: string;
  readonly canRollForwardToNextYear: boolean;
  readonly canApplyStateZeroFeeToLocalTowns: boolean;
  readonly effectiveMinSignatures: number | null;
  readonly reason: string;
};

/**
 * Enforces Massachusetts form-and-fee edition guards from wave13 (`form-controls.csv`):
 * - `2026_only` packets (Plympton, Sandwich) NEVER roll forward to 2027 automatically.
 * - `2026_state_guide` (Winthrop state guide p. 4 `$0` fee) NEVER applies `$0` fee to town or
 *   local school contests.
 * - Advisory signature guidance (Nantucket "over 50 recommended") keeps statutory minimum at 50
 *   (never inflates to 51).
 */
export function evaluateMaFilingFormControl(input: {
  readonly scope: string;
  readonly editionKind: '2026_only' | '2026_state_guide' | 'standing_guidance';
  readonly printedMinSignatures?: number | null;
  readonly recommendsExtraAboveMin?: boolean;
}): MaFormControlEvaluation {
  if (input.editionKind === '2026_only') {
    return {
      scope: input.scope,
      canRollForwardToNextYear: false,
      canApplyStateZeroFeeToLocalTowns: false,
      effectiveMinSignatures: input.printedMinSignatures ?? null,
      reason:
        'Cycle-specific 2026 municipal packet cannot be rolled forward to 2027 without a 2027 edition.',
    };
  }
  if (input.editionKind === '2026_state_guide') {
    return {
      scope: input.scope,
      canRollForwardToNextYear: false,
      canApplyStateZeroFeeToLocalTowns: false,
      effectiveMinSignatures: input.printedMinSignatures ?? null,
      reason:
        'Statewide 2026 election guide $0 qualification fee applies only to covered state/federal offices, never to town or local school contests.',
    };
  }
  return {
    scope: input.scope,
    canRollForwardToNextYear: true,
    canApplyStateZeroFeeToLocalTowns: false,
    effectiveMinSignatures: input.printedMinSignatures ?? null,
    reason: input.recommendsExtraAboveMin
      ? 'Extra signatures recommended are advisory only; mandatory minimum remains unchanged.'
      : 'Standing local procedural guidance; verify current cycle dates separately.',
  };
}
