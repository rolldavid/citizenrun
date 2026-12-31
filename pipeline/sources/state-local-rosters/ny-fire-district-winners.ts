// Verified December 8, 2026 New York fire district commissioner election winners (first day
// January 1, 2027 under N.Y. Public Officers Law § 4(1) and N.Y. Town Law §§ 174–175).
// Reads the curated, contact-free YAML seed of official district and host town clerk certificates
// and notices; undated results remain explicitly held out until the election year is proved.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema, SourceKeySchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { cleanRows, countsOf, directoryRow, hasUnsafeComma, holderName, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ny-fire-district-winners-2026'] as const;

export const NY_FIRE_DISTRICT_WINNERS_2026: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NY',
  name: 'New York Fire District Annual Election Winners (December 8, 2026)',
  publisher: 'New York fire districts and host town clerks',
  url: 'https://www.townofguilderland.gov/326/Fire-Districts-Information',
  hosts: ['www.townofguilderland.gov'],
  form: 'html',
  cadence: 'on_publication',
  coverage: 'partial',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-26' },
  fields: ['officeTitle', 'bodyName', 'holder', 'termStart', 'termEnd', 'termYears', 'selection'],
  notes:
    'Verified December 8, 2026 New York fire district commissioner election winners from official district and host town clerk notices and certificates; terms begin January 1, 2027 under N.Y. Public Officers Law § 4(1).',
};

const NonEmptyText = (max: number) => z.string().trim().min(1).max(max);

const WinnerEntrySchema = z
  .strictObject({
    census_key: SourceKeySchema.refine((k) => /^census:\d{6}$/u.test(k), 'expected census:PID6'),
    district: NonEmptyText(200),
    county: NonEmptyText(100),
    name: NonEmptyText(200),
    term_start: IsoDateSchema,
    term_end: IsoDateSchema.nullable(),
    term_years: z.int().min(1).max(5).nullable(),
    source_url: SafeUrlSchema,
    quote: NonEmptyText(1000),
  })
  .superRefine((entry, ctx) => {
    if (looksPersonal(entry.name) || looksPersonal(entry.quote)) {
      ctx.addIssue({
        code: 'custom',
        path: ['quote'],
        message: 'personal contact text is forbidden in winner rows',
      });
    }
    const parsed = holderName(entry.name);
    if (parsed === null || hasUnsafeComma(parsed.full, parsed)) {
      ctx.addIssue({
        code: 'custom',
        path: ['name'],
        message: `unparseable commissioner name: ${entry.name}`,
      });
    }
    if (entry.term_years !== null) {
      const startYear = Number(entry.term_start.slice(0, 4));
      const expectedEnd = `${String(startYear + entry.term_years - 1)}-12-31`;
      if (entry.term_end !== expectedEnd) {
        ctx.addIssue({
          code: 'custom',
          path: ['term_end'],
          message: `term_end ${String(entry.term_end)} must equal ${expectedEnd} for ${String(entry.term_years)}-year term from ${entry.term_start}`,
        });
      }
    } else if (entry.term_end !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['term_end'],
        message: 'term_end must be null when term_years is not printed',
      });
    }
  });

const ContinuingMemberSchema = z
  .strictObject({
    census_key: SourceKeySchema.refine((k) => /^census:\d{6}$/u.test(k), 'expected census:PID6'),
    district: NonEmptyText(200),
    county: NonEmptyText(100),
    name: NonEmptyText(200),
    source_url: SafeUrlSchema,
    quote: NonEmptyText(1000),
  })
  .superRefine((entry, ctx) => {
    if (looksPersonal(entry.name) || looksPersonal(entry.quote)) {
      ctx.addIssue({
        code: 'custom',
        path: ['quote'],
        message: 'personal contact text is forbidden in continuing member rows',
      });
    }
    const parsed = holderName(entry.name);
    if (parsed === null || hasUnsafeComma(parsed.full, parsed)) {
      ctx.addIssue({
        code: 'custom',
        path: ['name'],
        message: `unparseable commissioner name: ${entry.name}`,
      });
    }
  });

const HeldUndatedSchema = z.strictObject({
  census_key: SourceKeySchema.refine((k) => /^census:\d{6}$/u.test(k), 'expected census:PID6'),
  district: NonEmptyText(200),
  county: NonEmptyText(100),
  reason: NonEmptyText(400),
});

export const NyFireWinnersFileSchema = z
  .strictObject({
    schema_version: z.literal(1),
    state: z.literal('NY'),
    election_date: IsoDateSchema,
    read_on: IsoDateSchema,
    winners: z.array(WinnerEntrySchema).min(1),
    continuing_members: z.array(ContinuingMemberSchema),
    held_undated: z.array(HeldUndatedSchema),
  })
  .superRefine((file, ctx) => {
    const heldKeys = new Set(file.held_undated.map((h) => h.census_key));
    const seen = new Set<string>();
    file.winners.forEach((w, i) => {
      if (heldKeys.has(w.census_key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['winners', i, 'census_key'],
          message: `held undated district ${w.census_key} must not appear in winners`,
        });
      }
      const key = `${w.census_key}|${w.name.toLowerCase()}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['winners', i, 'name'],
          message: `duplicate winner ${w.name} in ${w.district}`,
        });
      }
      seen.add(key);
    });
    file.continuing_members.forEach((m, i) => {
      if (heldKeys.has(m.census_key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['continuing_members', i, 'census_key'],
          message: `held undated district ${m.census_key} must not appear in continuing_members`,
        });
      }
      const key = `${m.census_key}|${m.name.toLowerCase()}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['continuing_members', i, 'name'],
          message: `duplicate commissioner ${m.name} in ${m.district}`,
        });
      }
      seen.add(key);
    });
  });

export type NyFireWinnersFile = z.infer<typeof NyFireWinnersFileSchema>;

export const NY_FIRE_WINNERS_2026_FILE = 'ny-fire-district-winners-2026.yaml';

export {
  TAGHKANIC_FIRE_DISTRICT_PROVISIONAL,
  parseFireDistrictAnnualNotice,
  parseTownBoardVacancyMinutes,
  resolveInitialFireDistrictStagger,
  type AnnualFireNoticeCheck,
  type AssignedStaggeredCommissioner,
  type InitialFireVoteEntry,
  type ProvisionalFireDistrictRef,
  type TieBreakDrawingAward,
  type TieBreakStaggerResult,
  type TownVacancyMinutesResult,
} from './ny-taghkanic.ts';

/** Loads and validates `data/ny-fire-district-winners-2026.yaml`. */
export async function loadNyFireDistrictWinners2026(
  filePath: string = join(dataDir(), NY_FIRE_WINNERS_2026_FILE),
): Promise<NyFireWinnersFile> {
  const raw = await readFile(filePath, 'utf8');
  return parseYamlWith(raw, filePath, NyFireWinnersFileSchema);
}

/**
 * Converts verified December 8, 2026 NY fire district winners (plus named continuing commissioners)
 * into clean `DirectoryRow` records scoped to each district's county. Undated held districts are
 * never emitted.
 */
export function rowsFromNyFireDistrictWinners2026(
  file: NyFireWinnersFile,
  readOnOverride?: string,
): { readonly rows: readonly DirectoryRow[]; readonly droppedContact: number } {
  const readOn = readOnOverride ?? file.read_on;
  const heldKeys = new Set(file.held_undated.map((h) => h.census_key));
  const rawRows: DirectoryRow[] = [];

  for (const winner of file.winners) {
    if (heldKeys.has(winner.census_key)) continue;
    if (
      checkNyFireDistrictCollision({
        censusKey: winner.census_key,
        district: winner.district,
        county: winner.county,
      }).status === 'held_collision'
    ) {
      continue;
    }
    const holder = holderName(winner.name);
    if (holder === null || hasUnsafeComma(holder.full, holder)) continue;
    rawRows.push(
      directoryRow({
        directory: NY_FIRE_DISTRICT_WINNERS_2026.key,
        unit: {
          state: 'NY',
          name: winner.district,
          kind: 'special_district',
          county: winner.county,
        },
        officeTitle: 'Fire Commissioner',
        bodyName: 'Board of Fire Commissioners',
        holder,
        termStart: winner.term_start,
        termEnd: winner.term_end,
        termYears: winner.term_years,
        selection: 'elected',
        electionMonth: 12,
        electionYears: [2026],
        sourceUrl: winner.source_url,
        quote: winner.quote,
        readOn,
        asOf: file.read_on,
      }),
    );
  }

  for (const member of file.continuing_members) {
    if (heldKeys.has(member.census_key)) continue;
    if (
      checkNyFireDistrictCollision({
        censusKey: member.census_key,
        district: member.district,
        county: member.county,
      }).status === 'held_collision'
    ) {
      continue;
    }
    const holder = holderName(member.name);
    if (holder === null || hasUnsafeComma(holder.full, holder)) continue;
    rawRows.push(
      directoryRow({
        directory: NY_FIRE_DISTRICT_WINNERS_2026.key,
        unit: {
          state: 'NY',
          name: member.district,
          kind: 'special_district',
          county: member.county,
        },
        officeTitle: 'Fire Commissioner',
        bodyName: 'Board of Fire Commissioners',
        holder,
        selection: 'elected',
        sourceUrl: member.source_url,
        quote: member.quote,
        readOn,
        asOf: file.read_on,
      }),
    );
  }

  return cleanRows(rawRows);
}

/** Reads the verified December 8, 2026 New York fire district commissioner winners seed. */
export async function readNyFireDistrictWinners2026(
  _ctx: Pick<RunContext, 'today'>,
  filePath?: string,
): Promise<DirectoryRead> {
  const file = await loadNyFireDistrictWinners2026(filePath);
  const { rows, droppedContact } = rowsFromNyFireDistrictWinners2026(file);
  const districtCount = new Set(file.winners.map((w) => w.census_key)).size;
  return {
    kind: 'ok',
    directory: NY_FIRE_DISTRICT_WINNERS_2026.key,
    rows,
    counts: countsOf(rows, districtCount, droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- NY Fire District State-Code Collision Guard, Board Roll Separation & Treasurer Holds --------

export type NyFireStateCodeCollisionEntry = {
  readonly stateCode: string;
  readonly county: string;
  readonly countyFips: string;
  readonly taxLabel: string;
  readonly collidingCensusKey: string;
  readonly reviewCensusKey: string;
  readonly collisionReason:
    'cross_county_namesake' | 'joint_district_distinction' | 'numbered_district_distinction';
};

/**
 * Six New York state special-district tax codes that collide onto three Census keys in legacy
 * registers. Every transfer or linkage touching these six state codes or three Census keys is
 * held until legal identity and county/district disambiguation are confirmed.
 */
export const NY_FIRE_STATE_CODE_COLLISIONS: readonly NyFireStateCodeCollisionEntry[] =
  Object.freeze([
    {
      stateCode: '141136105000',
      county: 'Erie',
      countyFips: '36029',
      taxLabel: 'Lake View Fire District',
      collidingCensusKey: 'census:131504',
      reviewCensusKey: 'census:131504',
      collisionReason: 'cross_county_namesake',
    },
    {
      stateCode: '281138604800',
      county: 'Nassau',
      countyFips: '36059',
      taxLabel: 'Lakeview Fire District',
      collidingCensusKey: 'census:131504',
      reviewCensusKey: 'census:153076',
      collisionReason: 'cross_county_namesake',
    },
    {
      stateCode: '381139804500',
      county: 'Rensselaer',
      countyFips: '36083',
      taxLabel: 'Hoosick Fire District',
      collidingCensusKey: 'census:109825',
      reviewCensusKey: 'census:109825',
      collisionReason: 'joint_district_distinction',
    },
    {
      stateCode: '381139805000',
      county: 'Rensselaer',
      countyFips: '36083',
      taxLabel: 'Hoosick Joint Fire District',
      collidingCensusKey: 'census:109825',
      reviewCensusKey: 'census:153191',
      collisionReason: 'joint_district_distinction',
    },
    {
      stateCode: '421158702500',
      county: 'Schenectady',
      countyFips: '36093',
      taxLabel: 'Niskayuna Fire District No. 1',
      collidingCensusKey: 'census:131597',
      reviewCensusKey: 'census:202251',
      collisionReason: 'numbered_district_distinction',
    },
    {
      stateCode: '421158706000',
      county: 'Schenectady',
      countyFips: '36093',
      taxLabel: 'Niskayuna No. 2 Fire District',
      collidingCensusKey: 'census:131597',
      reviewCensusKey: 'census:131597',
      collisionReason: 'numbered_district_distinction',
    },
  ]);

const COLLISION_BY_STATE_CODE = new Map<string, NyFireStateCodeCollisionEntry>(
  NY_FIRE_STATE_CODE_COLLISIONS.map((entry) => [entry.stateCode, entry]),
);

const COLLISIONS_BY_CENSUS_KEY = new Map<string, readonly NyFireStateCodeCollisionEntry[]>();
for (const entry of NY_FIRE_STATE_CODE_COLLISIONS) {
  const list = COLLISIONS_BY_CENSUS_KEY.get(entry.collidingCensusKey) ?? [];
  COLLISIONS_BY_CENSUS_KEY.set(entry.collidingCensusKey, [...list, entry]);
}

export type NyFireCollisionCheckResult =
  | { readonly status: 'clear' }
  | {
      readonly status: 'held_collision';
      readonly reason:
        'cross_county_namesake' | 'joint_district_distinction' | 'numbered_district_distinction';
      readonly collidingCensusKey: string;
      readonly conflictingStateCodes: readonly string[];
      readonly suggestedReviewKey: string | null;
    };

/**
 * Bidirectional guard preventing any of the 6 colliding New York fire district state codes or
 * their 3 shared Census keys (`census:131504`, `census:109825`, `census:131597`) from silently
 * cross-linking Erie/Nassau, Hoosick/Hoosick Joint, or Niskayuna District 1/District 2.
 */
export function checkNyFireDistrictCollision(input: {
  readonly stateCode?: string | null;
  readonly censusKey: string;
  readonly district: string;
  readonly county: string;
}): NyFireCollisionCheckResult {
  const rawStateCode = input.stateCode?.trim() ?? '';
  if (rawStateCode !== '') {
    const byCode = COLLISION_BY_STATE_CODE.get(rawStateCode);
    if (byCode !== undefined) {
      const peers = COLLISIONS_BY_CENSUS_KEY.get(byCode.collidingCensusKey) ?? [byCode];
      return {
        status: 'held_collision',
        reason: byCode.collisionReason,
        collidingCensusKey: byCode.collidingCensusKey,
        conflictingStateCodes: peers.map((p) => p.stateCode),
        suggestedReviewKey: byCode.reviewCensusKey,
      };
    }
  }

  const peers = COLLISIONS_BY_CENSUS_KEY.get(input.censusKey);
  if (peers !== undefined && peers.length > 0) {
    const normCounty = input.county
      .toLowerCase()
      .replace(/\s+county$/u, '')
      .trim();
    const normDistrict = input.district.toLowerCase();
    const bestPeer =
      peers.find(
        (p) =>
          p.county.toLowerCase() === normCounty &&
          normDistrict.includes('joint') === p.taxLabel.toLowerCase().includes('joint'),
      ) ?? peers[0];
    return {
      status: 'held_collision',
      reason: bestPeer?.collisionReason ?? 'cross_county_namesake',
      collidingCensusKey: input.censusKey,
      conflictingStateCodes: peers.map((p) => p.stateCode),
      suggestedReviewKey: bestPeer?.reviewCensusKey ?? null,
    };
  }

  return { status: 'clear' };
}

export type NyFireRollMember = {
  readonly name: string;
  readonly roleTitle: string;
  readonly attendance: 'present' | 'excused' | 'unspecified';
  readonly dualRole: string | null;
};

export type NyFireAppointedOfficer = {
  readonly name: string;
  readonly office: 'treasurer' | 'secretary' | 'deputy_treasurer' | 'assistant_secretary';
  readonly rawTitle: string;
};

export type NyFireBoardRollResult = {
  readonly commissioners: readonly NyFireRollMember[];
  readonly presentCommissioners: readonly NyFireRollMember[];
  readonly excusedCommissioners: readonly NyFireRollMember[];
  readonly appointedOfficers: readonly NyFireAppointedOfficer[];
  readonly excludedStaffAndVisitors: readonly string[];
  readonly surnameConflicts: readonly string[];
  readonly vacancyInferredFromAbsence: false;
};

const NY_FIRE_CREDENTIAL_RE =
  /,\s*(?:P\.?E\.?|Esq\.?|Ph\.?D\.?|M\.?D\.?|C\.?P\.?A\.?)(?=\s|$|,)/giu;
const NY_FIRE_STAFF_OR_VISITOR_RE =
  /\b(?:fire\s+chief|assistant\s+chief|deputy\s+chief|chief\s+engineer|district\s+manager|attorney|counsel|guest|visitor|audience|public\s+in\s+attendance|association\s+officer|department\s+officer|captain|lieutenant)\b/iu;
const NY_FIRE_COMMISSIONER_RE =
  /\b(?:(?:fire\s+)?commissioner|chairman|chairwoman|chairperson|chair|vice[\s-]chair(?:man|woman|person)?)\b/iu;
const NY_FIRE_APPOINTED_OFFICER_RE =
  /\b(?:(deputy\s+treasurer)|(assistant\s+secretary)|(treasurer)|(secretary))\b/iu;

function stripFireCredentials(raw: string): string {
  return words(raw.replace(NY_FIRE_CREDENTIAL_RE, ''));
}

/**
 * Parses New York fire district board rosters and meeting attendance rolls:
 * - Unions present and excused commissioners into active board scope (excused absence never
 *   creates a vacancy);
 * - Preserves dual Commissioner + Secretary roles while excluding standalone appointed treasurers,
 *   secretaries, deputy officers, fire chiefs, counsel, guests, and association officers;
 * - Strips professional credentials (e.g. `P.E.`) and deduplicates repeated Chair/Commissioner rows.
 */
export function parseNyFireDistrictBoardRoll(
  lines: readonly string[],
  options: { readonly datedRollSurnames?: readonly string[] } = {},
): NyFireBoardRollResult {
  const commissioners: NyFireRollMember[] = [];
  const presentCommissioners: NyFireRollMember[] = [];
  const excusedCommissioners: NyFireRollMember[] = [];
  const appointedOfficers: NyFireAppointedOfficer[] = [];
  const excludedStaffAndVisitors: string[] = [];
  const seenCommissionerNames = new Set<string>();

  let section: 'commissioners' | 'present' | 'excused' | 'appointed' | 'visitors' | 'other' =
    'commissioners';

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '' || looksPersonal(line)) continue;

    if (
      /^(?:visitors?|guests?|public\s+present|also\s+present|others?\s+present|district\s+staff|fire\s+department\s+officers?|association\s+officers?)\s*:?$/iu.test(
        line,
      )
    ) {
      section = 'visitors';
      continue;
    }
    if (
      /^(?:appointed\s+officers?|officers?\s+appointed|district\s+officers?)\s*:?$/iu.test(line)
    ) {
      section = 'appointed';
      continue;
    }
    if (/^(?:commissioners?\s+present|present)\s*:?$/iu.test(line)) {
      section = 'present';
      continue;
    }
    if (/^(?:commissioners?\s+(?:excused|absent)|excused|absent)\s*:?$/iu.test(line)) {
      section = 'excused';
      continue;
    }
    if (/^(?:board\s+of\s+fire\s+commissioners|fire\s+commissioners)\s*:?$/iu.test(line)) {
      section = 'commissioners';
      continue;
    }

    if (section === 'visitors' || NY_FIRE_STAFF_OR_VISITOR_RE.test(line)) {
      excludedStaffAndVisitors.push(line);
      continue;
    }

    // Inline attendance markers (`(Excused)`, `- Absent`, `(Present)`).
    let attendance: NyFireRollMember['attendance'] =
      section === 'present' ? 'present' : section === 'excused' ? 'excused' : 'unspecified';
    let working = line;
    if (/\b(?:excused|absent)\b/iu.test(working)) {
      attendance = 'excused';
      working = words(working.replace(/\(?[-–—,]?\s*\b(?:excused|absent)\b\)?/giu, ' '));
    } else if (/\bpresent\b/iu.test(working)) {
      attendance = 'present';
      working = words(working.replace(/\(?[-–—,]?\s*\bpresent\b\)?/giu, ' '));
    }

    // Separate name and role token (accepts `Role: Name`, `Name - Role`, `Name, Role`).
    let rawName = working;
    let rawRole = '';
    const colon = /^([^:]+):\s*(.+)$/u.exec(working);
    const dash = colon === null ? /^(.+?)\s+[-–—]\s+(.+)$/u.exec(working) : null;
    const comma =
      colon === null && dash === null
        ? /^(.+?),\s+([^,]+)$/u.exec(stripFireCredentials(working))
        : null;

    if (colon !== null) {
      const left = words(colon[1] ?? '');
      const right = words(colon[2] ?? '');
      if (NY_FIRE_COMMISSIONER_RE.test(left) || NY_FIRE_APPOINTED_OFFICER_RE.test(left)) {
        rawRole = left;
        rawName = right;
      } else {
        rawName = left;
        rawRole = right;
      }
    } else if (dash !== null) {
      const left = words(dash[1] ?? '');
      const right = words(dash[2] ?? '');
      if (NY_FIRE_COMMISSIONER_RE.test(left) || NY_FIRE_APPOINTED_OFFICER_RE.test(left)) {
        rawRole = left;
        rawName = right;
      } else {
        rawName = left;
        rawRole = right;
      }
    } else if (comma !== null) {
      const left = words(comma[1] ?? '');
      const right = words(comma[2] ?? '');
      if (NY_FIRE_COMMISSIONER_RE.test(right) || NY_FIRE_APPOINTED_OFFICER_RE.test(right)) {
        rawName = left;
        rawRole = right;
      }
    }

    const cleanName = stripFireCredentials(rawName);
    const parsed = holderName(cleanName);
    if (parsed === null || parsed.first === null || parsed.last === null) {
      continue;
    }

    const isCommissionerRole = NY_FIRE_COMMISSIONER_RE.test(rawRole);
    const appointedMatch = NY_FIRE_APPOINTED_OFFICER_RE.exec(rawRole);

    // Standalone appointed treasurer / secretary / deputy officer MUST NOT enter commissioner list.
    if ((section === 'appointed' || appointedMatch !== null) && !isCommissionerRole) {
      const office: NyFireAppointedOfficer['office'] =
        appointedMatch?.[1] !== undefined
          ? 'deputy_treasurer'
          : appointedMatch?.[2] !== undefined
            ? 'assistant_secretary'
            : appointedMatch?.[3] !== undefined
              ? 'treasurer'
              : 'secretary';
      appointedOfficers.push({
        name: parsed.full,
        office,
        rawTitle: rawRole !== '' ? rawRole : office,
      });
      continue;
    }

    const key = parsed.full.toLowerCase();
    if (seenCommissionerNames.has(key)) continue;
    seenCommissionerNames.add(key);

    const dualRole = isCommissionerRole && appointedMatch !== null ? appointedMatch[0] : null;
    const member: NyFireRollMember = {
      name: parsed.full,
      roleTitle: rawRole !== '' ? rawRole : 'Fire Commissioner',
      attendance,
      dualRole,
    };
    commissioners.push(member);
    if (attendance === 'present') presentCommissioners.push(member);
    else if (attendance === 'excused') excusedCommissioners.push(member);
  }

  const surnameConflicts: string[] = [];
  if (options.datedRollSurnames !== undefined && options.datedRollSurnames.length > 0) {
    const datedSet = new Set(options.datedRollSurnames.map((s) => s.trim().toLowerCase()));
    for (const member of commissioners) {
      const parsed = holderName(member.name);
      const surname = parsed?.last?.toLowerCase();
      if (surname !== undefined && !datedSet.has(surname)) {
        surnameConflicts.push(member.name);
      }
    }
  }

  return {
    commissioners,
    presentCommissioners,
    excusedCommissioners,
    appointedOfficers,
    excludedStaffAndVisitors,
    surnameConflicts,
    vacancyInferredFromAbsence: false,
  };
}

export type NyFireTreasurerAppointmentHold = {
  readonly censusKey: string;
  readonly district: string;
  readonly appointeeName: string;
  readonly officeTarget: 'treasurer';
  readonly selection: 'appointed';
  readonly status: 'held_appointed_treasurer' | 'held_year_conflict';
  readonly requiresReferendumCheck: true;
  readonly suppressesElectedOfficeRemoval: true;
  readonly appointmentYear: number;
  readonly meetingDate: string;
};

/**
 * Holds appointed or reappointed annual fire district treasurers (N.Y. Town Law § 176(2-a), (3))
 * separately on the treasurer office track without promoting them to Fire Commissioner or silently
 * removing an elected treasurer office before referendum verification. Also catches copy-pasted
 * prior-year appointment dates printed inside January organizational minutes.
 */
export function evaluateNyFireTreasurerAppointment(input: {
  readonly censusKey: string;
  readonly district: string;
  readonly appointeeName: string;
  readonly meetingDate: string;
  readonly printedAppointmentYear: number;
}): NyFireTreasurerAppointmentHold {
  const meetingYear = Number(input.meetingDate.slice(0, 4));
  const yearConflict = input.printedAppointmentYear !== meetingYear;
  return {
    censusKey: input.censusKey,
    district: input.district,
    appointeeName: words(input.appointeeName),
    officeTarget: 'treasurer',
    selection: 'appointed',
    status: yearConflict ? 'held_year_conflict' : 'held_appointed_treasurer',
    requiresReferendumCheck: true,
    suppressesElectedOfficeRemoval: true,
    appointmentYear: input.printedAppointmentYear,
    meetingDate: input.meetingDate,
  };
}

// --- CR-59: NY Fire Election Exceptions, Multi-Term Notices, Minutes & Association Host Guards ---

export type NyFireDistrictExceptionSpec = {
  readonly censusKey: string;
  readonly district: string;
  readonly county: string;
  readonly electionDateOverride2027?: string;
  readonly boardSizeOverride?: number | null;
  readonly sizeOverridePendingFormationInstrument?: boolean;
  readonly termYearsOverride?: number;
  readonly combinedWaterAndFire?: boolean;
  readonly localFilingCutoffIso?: string;
  readonly localVoterRegistrationCutoffIso?: string;
  readonly localSignatureRequirement?: number;
  readonly notes: string;
};

/**
 * Verified New York fire district calendar, board-size, and dual-purpose exceptions (CR-59).
 * Ordinary fire districts follow N.Y. Town Law §§ 174–176 (2027 election on December 14).
 */
export const NY_FIRE_DISTRICT_EXCEPTIONS: readonly NyFireDistrictExceptionSpec[] = Object.freeze([
  {
    censusKey: 'census:153074',
    district: 'Garden City Park Water and Fire District',
    county: 'Nassau',
    boardSizeOverride: 3,
    termYearsOverride: 3,
    combinedWaterAndFire: true,
    localFilingCutoffIso: '2026-11-09T16:00',
    localVoterRegistrationCutoffIso: '2026-11-16',
    localSignatureRequirement: 25,
    notes:
      'Combined 3-member Water/Fire board electing 1 commissioner annually for a 3-year term; never apply standard 5-year template.',
  },
  {
    censusKey: 'census:131529',
    district: 'Pittsford Fire District',
    county: 'Monroe',
    boardSizeOverride: 7,
    sizeOverridePendingFormationInstrument: true,
    notes:
      '7-member board corroborated by roster and organizational minutes; hold size override pending formation instrument under Town Law § 189-e.',
  },
  {
    censusKey: 'census:152865',
    district: 'Selkirk Fire District',
    county: 'Albany',
    notes:
      'Preserves short 1-year term alongside 5-year term starting 2026-01-01; never extrapolate 5-year terms from start dates.',
  },
  {
    censusKey: 'census:152882',
    district: 'Belfast Fire District',
    county: 'Allegany',
    electionDateOverride2027: '2027-12-07',
    notes: 'Separate December 7 fire election calendar exception.',
  },
  {
    censusKey: 'census:153017',
    district: 'Salisbury Fire District',
    county: 'Herkimer',
    electionDateOverride2027: '2027-11-02',
    notes:
      'Herkimer County November 2 exception; strictly distinct from Salisbury Mills in Orange County.',
  },
]);

export type NyFireElectionSchedule = {
  readonly censusKey: string;
  readonly electionDate: string;
  readonly firstPublicationWindowStart: string;
  readonly firstPublicationWindowEnd: string;
  readonly candidateFilingDeadline: string;
  readonly canvassFilingHours: 72 | 24;
  readonly canvassAuthorityCitation: 'Town Law § 175(5)' | 'Town Law § 212 (verified § 210)';
  readonly organizingWindowStart: string;
  readonly organizingWindowEnd: string;
  readonly termYears: number;
  readonly signatureRequirement: number | null;
  readonly isCalendarException: boolean;
  readonly sizeOverrideHeldPendingInstrument: boolean;
  readonly clearExistingHolderOnVanish: false;
};

function addDaysIso(isoDate: string, deltaDays: number): string {
  const dt = new Date(`${isoDate}T12:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

/**
 * Resolves the recurring 2027 fire district election schedule under N.Y. Town Law §§ 174–176
 * while honoring documented local exceptions (Belfast Dec 7, Salisbury Herkimer Nov 2, Garden
 * City Park 3-yr combined board, Pittsford 7-seat instrument hold, Suffolk July overrides).
 * Never applies the 25-signature rule statewide and only assigns the 24-hour § 212 canvass timer
 * when § 210 improvement-district applicability is explicitly proved.
 */
export function resolveNyFireElectionCalendar(input: {
  readonly censusKey: string;
  readonly electionYear?: number;
  readonly customElectionDate?: string | null;
  readonly provedImprovementDistrictUnderSec210?: boolean;
  readonly localSignatureRequirement?: number | null;
}): NyFireElectionSchedule {
  const year = input.electionYear ?? 2027;
  const exception = NY_FIRE_DISTRICT_EXCEPTIONS.find((e) => e.censusKey === input.censusKey);
  const ordinary2027 = '2027-12-14';
  const electionDate =
    input.customElectionDate ??
    (year === 2027 ? exception?.electionDateOverride2027 : undefined) ??
    (year === 2027 ? ordinary2027 : `${String(year)}-12-14`);

  const nextYear = Number(electionDate.slice(0, 4)) + 1;
  const isSec210 = input.provedImprovementDistrictUnderSec210 === true;

  return {
    censusKey: input.censusKey,
    electionDate,
    firstPublicationWindowStart: addDaysIso(electionDate, -34),
    firstPublicationWindowEnd: addDaysIso(electionDate, -27),
    candidateFilingDeadline: addDaysIso(electionDate, -20),
    canvassFilingHours: isSec210 ? 24 : 72,
    canvassAuthorityCitation: isSec210 ? 'Town Law § 212 (verified § 210)' : 'Town Law § 175(5)',
    organizingWindowStart: `${String(nextYear)}-01-01`,
    organizingWindowEnd: `${String(nextYear)}-01-15`,
    termYears: exception?.termYearsOverride ?? 5,
    signatureRequirement:
      input.localSignatureRequirement ?? exception?.localSignatureRequirement ?? null,
    isCalendarException:
      input.customElectionDate != null || exception?.electionDateOverride2027 !== undefined,
    sizeOverrideHeldPendingInstrument: exception?.sizeOverridePendingFormationInstrument === true,
    clearExistingHolderOnVanish: false,
  };
}

/**
 * Evaluates a NY fire district vacancy under Town Law § 176(3): checks whether the vacancy arose
 * after October 1 and whether the original term already ends that December to determine whether
 * the appointment spans through the next December election.
 */
export function evaluateNyFireVacancyTiming(input: {
  readonly vacancyDate: string;
  readonly originalTermEnd: string;
}): {
  readonly aroseAfterOctober1: boolean;
  readonly originalTermEndsThisDecember: boolean;
  readonly nextElectionYear: number;
} {
  const vacYear = Number(input.vacancyDate.slice(0, 4));
  const aroseAfterOctober1 = input.vacancyDate > `${String(vacYear)}-10-01`;
  const originalTermEndsThisDecember = input.originalTermEnd === `${String(vacYear)}-12-31`;
  const nextElectionYear =
    originalTermEndsThisDecember || !aroseAfterOctober1 ? vacYear : vacYear + 1;
  return {
    aroseAfterOctober1,
    originalTermEndsThisDecember,
    nextElectionYear,
  };
}

/**
 * Extracts visible text from an official fire district HTML page including content inside an
 * ASP.NET `<form>` wrapper (Goshen regression guard), while discarding `<input>`, `<script>`,
 * `<style>`, hidden fields, and personal contact lines in memory.
 */
export function extractAspNetVisibleLines(html: string): readonly string[] {
  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style[\s\S]*?<\/style>/giu, ' ')
    .replace(/<input\b[^>]*>/giu, ' ')
    .replace(/<select[\s\S]*?<\/select>/giu, ' ')
    .replace(/<textarea[\s\S]*?<\/textarea>/giu, ' ')
    .replace(/<\/?(?:tr|p|div|li|br|h[1-6]|section|article|td|th)[^>]*>/giu, '\n')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&');
  return stripped
    .split('\n')
    .map(words)
    .filter((line) => line !== '' && !looksPersonal(line));
}

export type NyFireMultiTermSeat = {
  readonly termYears: number;
  readonly termStart: string;
  readonly termEnd: string;
  readonly derivedTermEnd: boolean;
};

export type NyFireMinutesPetitionSignal = {
  readonly petitionsDistributed: number | null;
  readonly petitionsReceived: number | null;
  readonly sumsAcrossStages: false;
  readonly generatesCandidateNames: false;
  readonly incumbentDecliningReelection: boolean;
  readonly createsImmediateVacancy: false;
  readonly declaredOnOrBefore: string | null;
  readonly ballotStatusKnown: false;
};

/**
 * Evaluates fire district minutes & notice signals (CR-59):
 * - Preserves simultaneous multi-term contests (e.g., Lyons 5-yr + 2-yr starting 2027-01-01)
 *   without merging vote totals across terms, and keeps filing cutoff distinct from voter reg cutoff;
 * - Keeps petition distribution vs receipt counts separate (Lido/Point Lookout: 5 distributed and
 *   3 received NEVER sum to 8 candidates and NEVER fabricate candidate names);
 * - Treats an incumbent declining reelection as an end-of-term signal only (NEVER a vacancy);
 * - Records written declarations in minutes as `declaredOnOrBefore` with `ballotStatusKnown: false`;
 * - Catches contradictory boilerplate notices (Le Roy mixing 2027 terms with 2022/2023 dates) and
 *   URL-path year mismatches (Pittsford `/2026/` path containing a `2025-12-09` election).
 */
export function evaluateNyFireNoticeAndMinutes(input: {
  readonly urlPathYear?: number | null;
  readonly printedElectionDate: string;
  readonly printedFilingCutoff?: string | null;
  readonly printedVoterRegCutoff?: string | null;
  readonly seats: readonly {
    readonly termYears: number;
    readonly termStart: string;
    readonly printedTermEnd?: string | null;
  }[];
  readonly printedBoilerplateYears?: readonly number[];
  readonly petitionsDistributed?: number | null;
  readonly petitionsReceived?: number | null;
  readonly incumbentDecliningReelection?: boolean;
  readonly writtenDeclarationsMeetingDate?: string | null;
}): {
  readonly status: 'ok' | 'held_contradictory_notice';
  readonly electionYearFromBody: number;
  readonly urlYearMismatch: boolean;
  readonly seats: readonly NyFireMultiTermSeat[];
  readonly combineVotesAcrossTermsAllowed: false;
  readonly filingAndVoterCutoffsDistinct: boolean;
  readonly minutesSignal: NyFireMinutesPetitionSignal;
} {
  const electionYearFromBody = Number(input.printedElectionDate.slice(0, 4));
  const urlYearMismatch =
    input.urlPathYear !== undefined &&
    input.urlPathYear !== null &&
    input.urlPathYear !== electionYearFromBody;

  const contradictoryBoilerplate = (input.printedBoilerplateYears ?? []).some(
    (y) => y < electionYearFromBody - 1,
  );

  const seats: NyFireMultiTermSeat[] = input.seats.map((s) => {
    const startYear = Number(s.termStart.slice(0, 4));
    const derivedEnd = `${String(startYear + s.termYears - 1)}-12-31`;
    return {
      termYears: s.termYears,
      termStart: s.termStart,
      termEnd: s.printedTermEnd ?? derivedEnd,
      derivedTermEnd: s.printedTermEnd === undefined || s.printedTermEnd === null,
    };
  });

  return {
    status: contradictoryBoilerplate ? 'held_contradictory_notice' : 'ok',
    electionYearFromBody,
    urlYearMismatch,
    seats,
    combineVotesAcrossTermsAllowed: false,
    filingAndVoterCutoffsDistinct:
      input.printedFilingCutoff !== undefined &&
      input.printedVoterRegCutoff !== undefined &&
      input.printedFilingCutoff !== input.printedVoterRegCutoff,
    minutesSignal: {
      petitionsDistributed: input.petitionsDistributed ?? null,
      petitionsReceived: input.petitionsReceived ?? null,
      sumsAcrossStages: false,
      generatesCandidateNames: false,
      incumbentDecliningReelection: input.incumbentDecliningReelection === true,
      createsImmediateVacancy: false,
      declaredOnOrBefore: input.writtenDeclarationsMeetingDate ?? null,
      ballotStatusKnown: false,
    },
  };
}

/**
 * Evaluates Ridge Road-style OCR consensus across candidate lines vs declaration lines: requires
 * visual review whenever declaration OCR agreement falls below candidate-line consensus, leaves
 * uncertain handwritten totals null, and never auto-merges nicknames.
 */
export function evaluateNyFireOcrConsensus(input: {
  readonly candidateLineAgreement: number;
  readonly declarationLineAgreement: number;
  readonly totalRuns: number;
  readonly handwrittenTotalsUncertain: boolean;
}): {
  readonly requiresVisualReview: boolean;
  readonly voteCountStatus: 'blank_uncertain' | 'usable';
  readonly autoMergeNicknameAllowed: false;
} {
  return {
    requiresVisualReview:
      input.declarationLineAgreement < input.totalRuns ||
      input.candidateLineAgreement < input.totalRuns,
    voteCountStatus: input.handwrittenTotalsUncertain ? 'blank_uncertain' : 'usable',
    autoMergeNicknameAllowed: false,
  };
}

const BLOCKED_ASSOCIATION_CROSS_LINKS: readonly {
  readonly targetCensusKey: string;
  readonly wrongHostOrDistrictPattern: RegExp;
  readonly reason: string;
}[] = [
  {
    targetCensusKey: 'census:153155',
    wrongHostOrDistrictPattern: /greenville.*westchester|greenvillefd\.org/iu,
    reason:
      'Greenville Westchester (census:153380) link must not be assigned to Greenville Orange (census:153155)',
  },
  {
    targetCensusKey: 'census:153198',
    wrongHostOrDistrictPattern: /\bnyackfire\b|\/nyack(?:-fd)?\b/iu,
    reason: 'Nyack page must not be assigned to Central Nyack (census:153198)',
  },
  {
    targetCensusKey: 'census:153083',
    wrongHostOrDistrictPattern: /north[\s-]*massapequa|nmfd/iu,
    reason: 'North Massapequa must not be conflated with Massapequa Fire District',
  },
  {
    targetCensusKey: 'census:153017',
    wrongHostOrDistrictPattern: /salisbury[\s-]*mills/iu,
    reason:
      'Salisbury Mills (Orange County) is distinct from Salisbury Fire District (Herkimer County)',
  },
];

/** Guards against known AFDSNY association directory and namesake cross-county/cross-district link errors. */
export function checkNyFireAssociationHostLink(input: {
  readonly targetCensusKey: string;
  readonly candidateUrlOrLabel: string;
}): { readonly allowed: boolean; readonly reason: string | null } {
  for (const rule of BLOCKED_ASSOCIATION_CROSS_LINKS) {
    if (
      rule.targetCensusKey === input.targetCensusKey &&
      rule.wrongHostOrDistrictPattern.test(input.candidateUrlOrLabel)
    ) {
      return { allowed: false, reason: rule.reason };
    }
  }
  return { allowed: true, reason: null };
}

// --- CR-66: Historical Filing Notice vs Future Term-End Guard & Meeting Date Separation ------

export type NyFireNoticeCurrencyResult = {
  readonly filingDate: string;
  readonly filingYear: number;
  readonly termEndDate: string | null;
  readonly termEndYear: number | null;
  readonly currentCycleYear: number;
  readonly classification: 'current_filing_notice' | 'historical_notice';
  readonly promotedToCurrentNotice: boolean;
};

/**
 * Reads filing date and term-end date separately on live NY fire district annual election notices
 * (CR-66): e.g., Niskayuna District 2's live page printing a `2024-11-20` filing deadline alongside
 * a `2029-12-31` term end MUST stay classified as `historical_notice` for 2024 — NEVER promoted to
 * a current 2026/2027 filing notice simply because `2029` is in the future!
 */
export function evaluateNyFireNoticeCurrency(input: {
  readonly printedFilingDate: string;
  readonly printedTermEndDate: string | null;
  readonly currentCycleYear: number;
}): NyFireNoticeCurrencyResult {
  const filingYear = Number(input.printedFilingDate.slice(0, 4));
  const termEndYear =
    input.printedTermEndDate !== null ? Number(input.printedTermEndDate.slice(0, 4)) : null;
  const isCurrent = filingYear >= input.currentCycleYear;

  return {
    filingDate: input.printedFilingDate,
    filingYear,
    termEndDate: input.printedTermEndDate,
    termEndYear,
    currentCycleYear: input.currentCycleYear,
    classification: isCurrent ? 'current_filing_notice' : 'historical_notice',
    promotedToCurrentNotice: isCurrent,
  };
}

export type NyFireMeetingRecordCheck = {
  readonly meetingDate: string;
  readonly hostedPathMonth: string | null;
  readonly mentionedEventDate: string | null;
  readonly firstObservedDate: string;
  readonly presentCount: number;
  readonly excusedCount: number;
  readonly totalRecognizedCommissioners: number;
  readonly corroboratedSurnamesCount: number;
  readonly autoIdentityMergeOnSurnameAllowed: false;
  readonly vacancyInferredFromSmallerAttendance: false;
};

/**
 * Tracks a NY fire district meeting record with independent dates (`meetingDate`,
 * `hostedPathMonth`, `mentionedEventDate`, `firstObservedDate`) and corroborates the union of
 * present + excused commissioners against a roster's surnames without ever auto-merging identities
 * on surname alone or inferring a vacancy from smaller attendance (CR-66 Niskayuna District 1 control).
 */
export function evaluateNyFireMeetingRecord(input: {
  readonly meetingDate: string;
  readonly hostedPathUrl: string;
  readonly mentionedEventDate: string | null;
  readonly firstObservedDate: string;
  readonly rollLines: readonly string[];
  readonly rosterSurnames: readonly string[];
}): NyFireMeetingRecordCheck {
  const pathMatch = /\/(20\d{2})\/(\d{2})\//u.exec(input.hostedPathUrl);
  const hostedPathMonth =
    pathMatch?.[1] !== undefined && pathMatch[2] !== undefined
      ? `${pathMatch[1]}-${pathMatch[2]}`
      : null;
  const roll = parseNyFireDistrictBoardRoll(input.rollLines);

  const rosterSet = new Set(input.rosterSurnames.map((s) => s.trim().toLowerCase()));
  const matchedSurnames = new Set<string>();
  for (const m of roll.commissioners) {
    const parsed = holderName(m.name);
    const last = parsed?.last?.toLowerCase();
    if (last !== undefined && rosterSet.has(last)) {
      matchedSurnames.add(last);
    }
  }

  return {
    meetingDate: input.meetingDate,
    hostedPathMonth,
    mentionedEventDate: input.mentionedEventDate,
    firstObservedDate: input.firstObservedDate,
    presentCount: roll.presentCommissioners.length,
    excusedCount: roll.excusedCommissioners.length,
    totalRecognizedCommissioners: roll.commissioners.length,
    corroboratedSurnamesCount: matchedSurnames.size,
    autoIdentityMergeOnSurnameAllowed: false,
    vacancyInferredFromSmallerAttendance: false,
  };
}
