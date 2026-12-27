// Remapping stored roster-page holder rows whose office key was retired (e.g. a council split into
// wards or padded district slugs folded into canonical labels), using read-only lookups against the
// frozen office slug registry and certified election winners for the same governing body.
import { kebab, nameKey, parseName } from '@citizenrun/shared';
import type { BResult } from '@citizenrun/shared';
import type { HolderRow } from '../../extract/stage6-files.ts';
import type { SlugRegistry } from '../../lib/slug.ts';
import { foldSeatLabel, seatKindPrefix, seatToken } from '../contests/resolve.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';

const PLACEHOLDER_TYPE_BY_KIND: Readonly<Record<string, string>> = {
  county: 'county-commission',
  city: 'city-council',
  township: 'township-board',
  school_district: 'school-board',
  special_district: 'special-district-other',
};

const SPECIAL_DISTRICT_BOARD_TYPES: ReadonlySet<string> = new Set([
  'water-district-board',
  'soil-water-conservation-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'fire-district-board',
  'special-district-other',
]);

const KNOWN_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'us-senate',
  'us-house',
  'us-president',
  'us-vice-president',
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'state-senate',
  'state-house',
  'utility-commission',
  'oil-gas-land-commission',
  'insurance-commissioner',
  'labor-commissioner',
  'state-education-board',
  'university-regent',
  'state-appellate-judge',
  'county-commission',
  'county-executive',
  'sheriff',
  'district-attorney',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'board-of-review',
  'trial-judge',
  'justice-of-the-peace',
  'county-row-other',
  'school-superintendent',
  'mayor',
  'city-council',
  'township-board',
  'township-officer',
  'city-officer',
  'school-board',
  'community-college-board',
  'water-district-board',
  'soil-water-conservation-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'fire-district-board',
  'special-district-other',
  'coop-board',
  'pension-board',
  'party-precinct-committee',
  'party-committee',
]);

const TEMPLATE_KEY_TYPE_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/(?:^|-)mayor(?:$|-)/u, 'mayor'],
  [/(?:^|-)(?:city|town|village)-council(?:$|-)|(?:^|-)board-of-aldermen(?:$|-)/u, 'city-council'],
  [
    /(?:^|-)county-(?:board-of-)?commissioners?(?:$|-)|(?:^|-)county-commission(?:$|-)/u,
    'county-commission',
  ],
  [/(?:^|-)(?:school-board|board-of-education)(?:$|-)/u, 'school-board'],
  [
    /(?:^|-)township-(?:board|trustees?|supervisors?)(?:$|-)|(?:^|-)selectmen(?:$|-)/u,
    'township-board',
  ],
  [/(?:^|-)sheriff(?:$|-)/u, 'sheriff'],
  [/(?:^|-)county-clerk(?:$|-)/u, 'county-clerk'],
  [/(?:^|-)county-treasurer(?:$|-)/u, 'county-treasurer'],
  [/(?:^|-)county-assessor(?:$|-)/u, 'county-assessor'],
  [/(?:^|-)district-attorney(?:$|-)/u, 'district-attorney'],
  [
    /(?:^|-)school-superintendent(?:$|-)|(?:^|-)superintendent-of-schools(?:$|-)/u,
    'school-superintendent',
  ],
  [/(?:^|-)community-college-board(?:$|-)/u, 'community-college-board'],
  [/(?:^|-)water-district-board(?:$|-)/u, 'water-district-board'],
  [/(?:^|-)fire-district-board(?:$|-)/u, 'fire-district-board'],
  [/(?:^|-)soil-(?:and-)?water-conservation(?:$|-)/u, 'soil-water-conservation-board'],
  [/(?:^|-)hospital-district-board(?:$|-)/u, 'hospital-district-board'],
];

const WARD_DISTRICT_KEY = /^ward:[^:]+:(.+)$/u;
const WHOLE_UNIT_LABEL =
  /^(?:all|at[- ]large|city[- ]?wide|county[- ]?wide|town[- ]?wide|borough[- ]?wide|village[- ]?wide|district[- ]?wide|parish[- ]?wide)$/iu;
const TITLE_SEAT_SUFFIX =
  /,\s*((?:at[- ]large\s+)?(?:ward|district|dist\.?|position|pos\.?|seat|zone|area|post|place|division|div\.?|region|subdistrict|group|precinct|trustee area)\s+[0-9a-z]{1,4}|(?:at[- ]large\s+)?(?:north[- ]?east|north[- ]?west|south[- ]?east|south[- ]?west|north|south|east|west|central)\s+(?:ward|district|dist\.?|precinct|pct\.?|zone|area|division|div\.?|region|subdistrict|end)|at[- ]large|\d{1,3})$/iu;

const SEAT_WINNING_ELECTION_KINDS: ReadonlySet<BResult['kind']> = new Set([
  'general',
  'general_runoff',
  'special',
]);

/** Parsed historical metadata of one office slug from the frozen slug registry. */
export type ParsedRegistryIdentity = {
  readonly unitKey: string;
  readonly officeTypeId: string | null;
  readonly templateKey: string | null;
  readonly isPlaceholder: boolean;
  readonly seatLabel: string | null;
};

/** Reverse index from office slug to its historical registry identity (or `'ambiguous'`). */
export type SlugIdentityIndex = ReadonlyMap<string, ParsedRegistryIdentity | 'ambiguous'>;

type WinnerEntry = {
  readonly nameKey: string;
  readonly suffix: string | null;
  readonly electionDate: string;
};

/** Certified seat-winning candidates indexed by current office slug. */
export type WinnerSeatIndex = ReadonlyMap<string, readonly WinnerEntry[]>;

type SeatMatchKey = {
  readonly kind: string | null;
  readonly token: string;
  readonly isAtLarge: boolean;
};

function inferOfficeTypeFromTemplateKey(keyPart: string): string | null {
  if (KNOWN_OFFICE_TYPES.has(keyPart)) return keyPart;
  for (const [pattern, officeTypeId] of TEMPLATE_KEY_TYPE_PATTERNS) {
    if (pattern.test(keyPart)) return officeTypeId;
  }
  return null;
}

function extractDistrictSeatSlug(unitKey: string, districtKey: string): string | null {
  const fallbackPrefix = `parent_fallback:${unitKey}:`;
  if (districtKey.startsWith(fallbackPrefix)) {
    const label = districtKey.slice(fallbackPrefix.length);
    return label === '' || label === 'all' ? null : label;
  }
  const ward = WARD_DISTRICT_KEY.exec(districtKey);
  if (ward?.[1] !== undefined && ward[1] !== '' && ward[1] !== 'all') {
    return ward[1];
  }
  return null;
}

/** Parses one office slug-registry identity into its jurisdiction, office type, and optional seat label. */
export function parseSlugRegistryIdentity(identity: string): ParsedRegistryIdentity | null {
  if (identity.startsWith('contest:')) {
    const parts = identity.split('|');
    if (parts.length !== 4) return null;
    const unitKey = parts[1] ?? '';
    const officeTypeId = parts[2] ?? '';
    const rawLabel = parts[3] ?? '';
    if (unitKey === '' || officeTypeId === '') return null;
    return {
      unitKey,
      officeTypeId,
      templateKey: null,
      isPlaceholder: false,
      seatLabel: rawLabel === '' || rawLabel === 'all' ? null : rawLabel,
    };
  }
  const parts = identity.split('|');
  if (parts.length !== 3) return null;
  const unitKey = parts[0] ?? '';
  const keyPart = parts[1] ?? '';
  const districtKey = parts[2] ?? '';
  if (unitKey === '' || keyPart === '') return null;
  const isPlaceholder = keyPart === 'placeholder';
  const templateKey = isPlaceholder ? null : keyPart;
  const officeTypeId = isPlaceholder ? null : inferOfficeTypeFromTemplateKey(keyPart);
  return {
    unitKey,
    officeTypeId,
    templateKey,
    isPlaceholder,
    seatLabel: districtKey === '' ? null : extractDistrictSeatSlug(unitKey, districtKey),
  };
}

function sameParsedIdentity(a: ParsedRegistryIdentity, b: ParsedRegistryIdentity): boolean {
  if (
    a.unitKey !== b.unitKey ||
    a.officeTypeId !== b.officeTypeId ||
    a.isPlaceholder !== b.isPlaceholder ||
    a.templateKey !== b.templateKey
  ) {
    return false;
  }
  const seatA = a.seatLabel === null ? null : canonicalSeatMatchKey(a.seatLabel);
  const seatB = b.seatLabel === null ? null : canonicalSeatMatchKey(b.seatLabel);
  if (seatA === null && seatB === null) return true;
  if (seatA === null || seatB === null) return false;
  return (
    seatA.isAtLarge === seatB.isAtLarge && seatA.kind === seatB.kind && seatA.token === seatB.token
  );
}

/** Builds a read-only reverse index from office slug to historical registry identity. */
export function buildSlugIdentityIndex(registry: SlugRegistry): SlugIdentityIndex {
  const index = new Map<string, ParsedRegistryIdentity | 'ambiguous'>();
  for (const [identity, slug] of registry) {
    const parsed = parseSlugRegistryIdentity(identity);
    if (parsed === null) continue;
    const existing = index.get(slug);
    if (existing === undefined) {
      index.set(slug, parsed);
    } else if (existing !== 'ambiguous' && !sameParsedIdentity(existing, parsed)) {
      index.set(slug, 'ambiguous');
    }
  }
  return index;
}

function normalizedGenerationalSuffix(suffix: string | null | undefined): string | null {
  if (suffix === null || suffix === undefined) return null;
  const cleaned = suffix.trim().toLowerCase().replace(/\./gu, '');
  return cleaned === '' ? null : cleaned;
}

function canonicalSeatMatchKey(raw: string): SeatMatchKey | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (WHOLE_UNIT_LABEL.test(trimmed)) {
    return { kind: null, token: 'all', isAtLarge: true };
  }
  const normalizedInput = trimmed
    .replace(/^at-large-/iu, 'AT-LARGE ')
    .replace(/-/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (WHOLE_UNIT_LABEL.test(normalizedInput)) {
    return { kind: null, token: 'all', isAtLarge: true };
  }
  const folded = foldSeatLabel(normalizedInput);
  if (folded === '') return null;
  const slug = kebab(folded);
  if (slug === '' || slug === 'all' || slug === 'at-large') {
    return { kind: null, token: 'all', isAtLarge: true };
  }
  if (slug.startsWith('at-large-')) {
    const inner = slug.slice('at-large-'.length);
    const innerKind = seatKindPrefix(inner);
    const innerToken = seatToken(inner);
    return {
      kind: innerKind === null ? 'at-large' : `at-large-${innerKind}`,
      token: innerToken,
      isAtLarge: false,
    };
  }
  const kind = seatKindPrefix(slug);
  const token = seatToken(slug);
  if (kind !== null) {
    return { kind, token, isAtLarge: false };
  }
  if (/^\d+[a-z]?$/u.test(token) || /^[a-z]$/u.test(token)) {
    return { kind: null, token, isAtLarge: false };
  }
  return { kind: 'named', token: slug, isAtLarge: false };
}

function seatMatchKeysCompatible(a: SeatMatchKey, b: SeatMatchKey): boolean {
  if (a.isAtLarge || b.isAtLarge) {
    return a.isAtLarge && b.isAtLarge;
  }
  if (a.token !== b.token) return false;
  if (a.kind !== null && b.kind !== null) {
    return a.kind === b.kind;
  }
  // Never let an `at-large-*` or named directional seat alias a bare number.
  const explicit = a.kind ?? b.kind;
  if (explicit === null) return true;
  return !explicit.startsWith('at-large') && explicit !== 'named';
}

function titleCaseSeatWords(folded: string): string {
  return folded
    .split(' ')
    .map((word) => {
      if (word === 'AT-LARGE') return 'At-Large';
      if (/^\d+[A-Z]?$/u.test(word)) return word;
      return `${word.slice(0, 1).toUpperCase()}${word.slice(1).toLowerCase()}`;
    })
    .join(' ');
}

/** Extracts a clean display seat label from an office's district key or title, or null for whole-unit seats. */
export function officeSeatDisplayLabel(office: {
  readonly jurisdictionKey?: string | undefined;
  readonly districtKey?: string | null | undefined;
  readonly title?: string | null | undefined;
}): string | null {
  const districtKey = office.districtKey ?? '';
  if (districtKey !== '') {
    let rawSlug: string | null = null;
    if (office.jurisdictionKey !== undefined) {
      rawSlug = extractDistrictSeatSlug(office.jurisdictionKey, districtKey);
    } else {
      const pf = /^parent_fallback:[^:]+:(.+)$/u.exec(districtKey);
      if (pf?.[1] !== undefined && pf[1] !== 'all') {
        rawSlug = pf[1];
      } else {
        const ward = WARD_DISTRICT_KEY.exec(districtKey);
        if (ward?.[1] !== undefined && ward[1] !== 'all') {
          rawSlug = ward[1];
        }
      }
    }
    if (rawSlug !== null) {
      const normalized = rawSlug.replace(/^at-large-/iu, 'AT-LARGE ').replace(/-/gu, ' ');
      return titleCaseSeatWords(foldSeatLabel(normalized));
    }
  }
  const title = office.title ?? '';
  if (title !== '') {
    const match = TITLE_SEAT_SUFFIX.exec(title);
    if (match?.[1] !== undefined) {
      const raw = match[1].trim();
      if (WHOLE_UNIT_LABEL.test(raw)) return null;
      return titleCaseSeatWords(foldSeatLabel(raw));
    }
  }
  return null;
}

function officeSeatMatchKey(ref: OfficeRefRow, title?: string | null): SeatMatchKey {
  const fromDistrict = extractDistrictSeatSlug(ref.jurisdiction_key, ref.district_key);
  if (fromDistrict !== null) {
    return canonicalSeatMatchKey(fromDistrict) ?? { kind: null, token: 'all', isAtLarge: true };
  }
  if (title !== undefined && title !== null) {
    const match = TITLE_SEAT_SUFFIX.exec(title);
    if (match?.[1] !== undefined) {
      return canonicalSeatMatchKey(match[1]) ?? { kind: null, token: 'all', isAtLarge: true };
    }
  }
  return { kind: null, token: 'all', isAtLarge: true };
}

function compatibleOfficeType(parsed: ParsedRegistryIdentity, ref: OfficeRefRow): boolean {
  if (parsed.officeTypeId !== null) {
    if (ref.office_type_id === parsed.officeTypeId) return true;
    if (
      parsed.officeTypeId === 'special-district-other' &&
      SPECIAL_DISTRICT_BOARD_TYPES.has(ref.office_type_id)
    ) {
      return true;
    }
    if (
      parsed.officeTypeId === 'school-board' &&
      ref.jurisdiction_kind === 'school_district' &&
      ref.office_type_id === 'community-college-board'
    ) {
      return true;
    }
    return false;
  }
  if (parsed.isPlaceholder) {
    const expected = PLACEHOLDER_TYPE_BY_KIND[ref.jurisdiction_kind];
    if (expected === undefined) return false;
    if (ref.office_type_id === expected) return true;
    if (
      expected === 'special-district-other' &&
      SPECIAL_DISTRICT_BOARD_TYPES.has(ref.office_type_id)
    ) {
      return true;
    }
    if (
      expected === 'school-board' &&
      ref.jurisdiction_kind === 'school_district' &&
      ref.office_type_id === 'community-college-board'
    ) {
      return true;
    }
    return false;
  }
  if (parsed.templateKey !== null && ref.template_key === parsed.templateKey) {
    return true;
  }
  return false;
}

function resolveResultOfficeSlug(
  officeKey: string,
  refs: ReadonlyMap<string, OfficeRefRow>,
  refsByUnit: ReadonlyMap<string, readonly OfficeRefRow[]>,
  slugIndex?: SlugIdentityIndex,
): string | null {
  if (refs.has(officeKey)) return officeKey;
  if (slugIndex === undefined) return null;
  const parsed = slugIndex.get(officeKey);
  if (parsed === undefined || parsed === 'ambiguous') return null;
  const unitRefs = refsByUnit.get(parsed.unitKey);
  if (unitRefs === undefined || unitRefs.length === 0) return null;
  const compatible = unitRefs.filter((ref) => compatibleOfficeType(parsed, ref));
  if (compatible.length === 0) return null;
  if (compatible.length === 1 && compatible[0] !== undefined) {
    if (parsed.seatLabel !== null) {
      const wanted = canonicalSeatMatchKey(parsed.seatLabel);
      const target = officeSeatMatchKey(compatible[0]);
      if (
        wanted !== null &&
        !wanted.isAtLarge &&
        !target.isAtLarge &&
        !seatMatchKeysCompatible(wanted, target)
      ) {
        return null;
      }
    }
    return compatible[0].slug;
  }
  if (parsed.seatLabel === null) return null;
  const wanted = canonicalSeatMatchKey(parsed.seatLabel);
  if (wanted === null) return null;
  const matched = compatible.filter((ref) =>
    seatMatchKeysCompatible(wanted, officeSeatMatchKey(ref)),
  );
  return matched.length === 1 && matched[0] !== undefined ? matched[0].slug : null;
}

/**
 * Indexes certified seat-winning candidates from `s07-results` by current office slug so unlabelled
 * directory rows and remapped roster-page rows can recover their ward/district from the seat the
 * person actually won.
 */
export function buildWinnerSeatIndex(
  results: readonly BResult[],
  refs: ReadonlyMap<string, OfficeRefRow>,
  slugIndex?: SlugIdentityIndex,
): WinnerSeatIndex {
  const refsByUnit = new Map<string, OfficeRefRow[]>();
  if (slugIndex !== undefined && slugIndex.size > 0) {
    for (const ref of refs.values()) {
      if (ref.origin !== 's04-expand' || ref.jurisdiction_kind === 'state') continue;
      const list = refsByUnit.get(ref.jurisdiction_key) ?? [];
      list.push(ref);
      refsByUnit.set(ref.jurisdiction_key, list);
    }
  }
  const byOffice = new Map<string, WinnerEntry[]>();
  for (const result of results) {
    if (
      !result.certified ||
      !SEAT_WINNING_ELECTION_KINDS.has(result.kind) ||
      result.candidates === null
    ) {
      continue;
    }
    const officeSlug = resolveResultOfficeSlug(result.office_key, refs, refsByUnit, slugIndex);
    if (officeSlug === null) continue;
    for (const candidate of result.candidates) {
      if (!candidate.winner || candidate.name.trim() === '') continue;
      const parsed = parseName(candidate.name, 'auto');
      const key = nameKey(parsed.first, parsed.last);
      if (key === null) continue;
      const list = byOffice.get(officeSlug) ?? [];
      list.push({
        nameKey: key,
        suffix: normalizedGenerationalSuffix(parsed.suffix),
        electionDate: result.election_date,
      });
      byOffice.set(officeSlug, list);
    }
  }
  return byOffice;
}

export type WinnerWardCandidateOffice = {
  readonly slug: string;
  readonly jurisdictionKey?: string | undefined;
  readonly districtKey?: string | null | undefined;
  readonly title?: string | null | undefined;
};

/**
 * Finds the unique office within a single governing body that `name` won in certified election
 * results. Returns null when the person has no certified win in `offices` (such as an appointed
 * successor), when the name fits multiple distinct offices of the body, or when generational
 * suffixes (`Jr.` vs `Sr.`) disagree.
 */
export function wardFromWinner(input: {
  readonly name: string;
  readonly offices: readonly WinnerWardCandidateOffice[];
  readonly winnerSeats: WinnerSeatIndex;
}): { readonly slug: string; readonly seatLabel: string | null } | null {
  const parsed = parseName(input.name.trim().replace(/\s+/gu, ' '), 'auto');
  const targetKey = nameKey(parsed.first, parsed.last);
  if (targetKey === null) return null;
  const targetSuffix = normalizedGenerationalSuffix(parsed.suffix);

  const matched: WinnerWardCandidateOffice[] = [];
  const seenSlugs = new Set<string>();
  for (const office of input.offices) {
    if (seenSlugs.has(office.slug)) continue;
    const winners = input.winnerSeats.get(office.slug);
    if (winners === undefined || winners.length === 0) continue;
    const hit = winners.some(
      (winner) =>
        winner.nameKey === targetKey &&
        (targetSuffix === null || winner.suffix === null || targetSuffix === winner.suffix),
    );
    if (hit) {
      seenSlugs.add(office.slug);
      matched.push(office);
    }
  }
  const [only] = matched;
  if (only === undefined || matched.length !== 1) return null;
  return {
    slug: only.slug,
    seatLabel: officeSeatDisplayLabel(only),
  };
}

export type RemappedOfficeResult = {
  readonly ref: OfficeRefRow;
  readonly seatLabel: string | null;
  readonly viaWinnerWard: boolean;
};

/**
 * Remaps a stage 6 roster-page holder row whose `office_key` is no longer in `refs` to the current
 * office its exact jurisdiction and office type hold today:
 * 1. Looks up the lost slug in the frozen slug registry (`slugIndex`) — never crosses bodies or
 *    matches namesakes.
 * 2. When the body now has multiple seats (e.g. split into wards/districts), places the row by its
 *    printed `seat_label` or historical registry seat label (with leading-zero folding), or when no
 *    seat label is printed, by the unique certified seat the person won (`wardFromWinner`).
 */
export function remapLostOfficeRow(input: {
  readonly row: Pick<HolderRow, 'office_key' | 'name' | 'seat_label'>;
  readonly slugIndex: SlugIdentityIndex;
  readonly refs: ReadonlyMap<string, OfficeRefRow>;
  readonly refsByUnit: ReadonlyMap<string, readonly OfficeRefRow[]>;
  readonly officeTitles?: ReadonlyMap<string, string> | undefined;
  readonly winnerSeats?: WinnerSeatIndex | undefined;
}): RemappedOfficeResult | null {
  const parsed = input.slugIndex.get(input.row.office_key);
  if (parsed === undefined || parsed === 'ambiguous') return null;

  const unitRefs = input.refsByUnit.get(parsed.unitKey);
  if (unitRefs === undefined || unitRefs.length === 0) return null;

  const compatible = unitRefs.filter((ref) => compatibleOfficeType(parsed, ref));
  if (compatible.length === 0) return null;

  const rowSeat =
    input.row.seat_label !== undefined && input.row.seat_label.trim() !== ''
      ? input.row.seat_label.trim()
      : null;
  const effectiveSeat = rowSeat ?? parsed.seatLabel;

  if (compatible.length === 1 && compatible[0] !== undefined) {
    const only = compatible[0];
    const title = input.officeTitles?.get(only.slug);
    if (effectiveSeat !== null) {
      const wanted = canonicalSeatMatchKey(effectiveSeat);
      const target = officeSeatMatchKey(only, title);
      if (
        wanted !== null &&
        !wanted.isAtLarge &&
        !target.isAtLarge &&
        !seatMatchKeysCompatible(wanted, target)
      ) {
        return null;
      }
    }
    return {
      ref: only,
      seatLabel:
        rowSeat ??
        officeSeatDisplayLabel({
          jurisdictionKey: only.jurisdiction_key,
          districtKey: only.district_key,
          title,
        }),
      viaWinnerWard: false,
    };
  }

  if (effectiveSeat !== null) {
    const wanted = canonicalSeatMatchKey(effectiveSeat);
    if (wanted === null) return null;
    const matched = compatible.filter((ref) =>
      seatMatchKeysCompatible(wanted, officeSeatMatchKey(ref, input.officeTitles?.get(ref.slug))),
    );
    const [only] = matched;
    if (only === undefined || matched.length !== 1) return null;
    return {
      ref: only,
      seatLabel:
        rowSeat ??
        officeSeatDisplayLabel({
          jurisdictionKey: only.jurisdiction_key,
          districtKey: only.district_key,
          title: input.officeTitles?.get(only.slug),
        }),
      viaWinnerWard: false,
    };
  }

  if (input.winnerSeats !== undefined && input.winnerSeats.size > 0) {
    const won = wardFromWinner({
      name: input.row.name,
      offices: compatible.map((ref) => ({
        slug: ref.slug,
        jurisdictionKey: ref.jurisdiction_key,
        districtKey: ref.district_key,
        title: input.officeTitles?.get(ref.slug),
      })),
      winnerSeats: input.winnerSeats,
    });
    if (won !== null) {
      const targetRef = input.refs.get(won.slug);
      if (targetRef !== undefined) {
        return {
          ref: targetRef,
          seatLabel: won.seatLabel,
          viaWinnerWard: true,
        };
      }
    }
  }
  return null;
}
