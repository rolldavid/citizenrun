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
