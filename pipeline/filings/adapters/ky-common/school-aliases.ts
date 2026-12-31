// Unit-keyed, county-scoped Kentucky independent school district alias table and resolver.
// Shared across the county-clerk filings adapter (`ky-sos` / `ky-common/office-text.ts`) and
// Kentucky school contest resolution so abbreviated or truncated independent district labels
// (the 15 OS-SE-03 review keys plus Fort Thomas, Dawson Springs, Berea, Russell, etc.) never
// fall through to a county school district, especially when a division/district number is present.
import type { ContestJurisdiction } from '../../types.ts';

export type KyIndependentSchoolAlias = {
  /** Census jurisdiction key (e.g. `census:105569`). */
  readonly unitKey: string;
  /** Canonical Part 7 / template office slug prefix or review key. */
  readonly reviewSlug: string;
  /** Canonical display name of the independent school district. */
  readonly canonicalName: string;
  /** Lower-cased county name(s) in which the district operates (multi-county districts list all). */
  readonly counties: readonly string[];
  /** Normalized alias phrases that identify this independent district in clerk filings. */
  readonly aliases: readonly string[];
  /**
   * True when the district label requires a confirmed county crosswalk before automatic assignment
   * (e.g. Raceland / Raceland-Worthington in Greenup County under OS-SE-03).
   */
  readonly holdForCountyCrosswalk?: boolean;
};

/**
 * Unit-keyed, county-scoped alias registry for Kentucky independent school districts, covering
 * all 15 OS-SE-03 truncated/abbreviated review keys plus high-collision independent districts
 * (Fort Thomas, Dawson Springs, Berea, Russell Independent, Anchorage, Danville).
 */
export const KY_INDEPENDENT_SCHOOL_ALIASES: readonly KyIndependentSchoolAlias[] = Object.freeze([
  // 15 OS-SE-03 truncated / abbreviated review keys
  {
    unitKey: 'census:105569',
    reviewSlug: 'ky-bellevue-indep-school-district',
    canonicalName: 'Bellevue Independent School District',
    counties: ['campbell'],
    aliases: ['bellevue', 'bellevue ind', 'bellevue indep', 'bellevue independent'],
  },
  {
    unitKey: 'census:210387',
    reviewSlug: 'ky-campbellsville-independent-school',
    canonicalName: 'Campbellsville Independent School District',
    counties: ['taylor'],
    aliases: [
      'campbellsville',
      'campbellsville ind',
      'campbellsville indep',
      'campbellsville independent',
    ],
  },
  {
    unitKey: 'census:105563',
    reviewSlug: 'ky-caverna-indep-school-district',
    canonicalName: 'Caverna Independent School District',
    counties: ['barren', 'hart'],
    aliases: ['caverna', 'caverna ind', 'caverna indep', 'caverna independent'],
  },
  {
    unitKey: 'census:188267',
    reviewSlug: 'ky-dayton-indep-school-district',
    canonicalName: 'Dayton Independent School District',
    counties: ['campbell'],
    aliases: ['dayton', 'dayton ind', 'dayton indep', 'dayton independent'],
  },
  {
    unitKey: 'census:203220',
    reviewSlug: 'ky-fulton-indep-school-district',
    canonicalName: 'Fulton Independent School District',
    counties: ['fulton'],
    aliases: [
      'fulton ind',
      'fulton indep',
      'fulton independent',
      'fulton city schools',
      'fulton city',
    ],
  },
  {
    unitKey: 'census:179662',
    reviewSlug: 'ky-harlan-indep-school-district',
    canonicalName: 'Harlan Independent School District',
    counties: ['harlan'],
    aliases: ['harlan ind', 'harlan indep', 'harlan independent', 'harlan city schools'],
  },
  {
    unitKey: 'census:210368',
    reviewSlug: 'ky-jackson-indep-school-district',
    canonicalName: 'Jackson Independent School District',
    counties: ['breathitt'],
    aliases: ['jackson', 'jackson ind', 'jackson indep', 'jackson independent'],
  },
  {
    unitKey: 'census:179658',
    reviewSlug: 'ky-mayfield-indep-school-district',
    canonicalName: 'Mayfield Independent School District',
    counties: ['graves'],
    aliases: ['mayfield', 'mayfield ind', 'mayfield indep', 'mayfield independent'],
  },
  {
    unitKey: 'census:179650',
    reviewSlug: 'ky-murray-indep-school-district',
    canonicalName: 'Murray Independent School District',
    counties: ['calloway'],
    aliases: ['murray', 'murray ind', 'murray indep', 'murray independent'],
  },
  {
    unitKey: 'census:179651',
    reviewSlug: 'ky-newport-indep-school-district',
    canonicalName: 'Newport Independent School District',
    counties: ['campbell'],
    aliases: ['newport', 'newport ind', 'newport indep', 'newport independent'],
  },
  {
    unitKey: 'census:179660',
    reviewSlug: 'ky-raceland-indep-school-district',
    canonicalName: 'Raceland-Worthington Independent School District',
    counties: ['greenup'],
    aliases: [
      'raceland',
      'raceland ind',
      'raceland indep',
      'raceland independent',
      'raceland worthington',
      'raceland-worthington',
      'raceland worthington ind',
      'raceland worthington indep',
      'raceland worthington independent',
    ],
    holdForCountyCrosswalk: true,
  },
  {
    unitKey: 'census:105576',
    reviewSlug: 'ky-russellville-independent-school-d',
    canonicalName: 'Russellville Independent School District',
    counties: ['logan'],
    aliases: ['russellville', 'russellville ind', 'russellville indep', 'russellville independent'],
  },
  {
    unitKey: 'census:210385',
    reviewSlug: 'ky-science-hill-independent-school-d',
    canonicalName: 'Science Hill Independent School District',
    counties: ['pulaski'],
    aliases: ['science hill', 'science hill ind', 'science hill indep', 'science hill independent'],
  },
  {
    unitKey: 'census:105567',
    reviewSlug: 'ky-walton-verona-independent-school-d',
    canonicalName: 'Walton-Verona Independent School District',
    counties: ['boone', 'kenton'],
    aliases: [
      'walton verona',
      'walton-verona',
      'walton verona ind',
      'walton verona indep',
      'walton verona independent',
    ],
  },
  {
    unitKey: 'census:203221',
    reviewSlug: 'ky-williamstown-independent-school-d',
    canonicalName: 'Williamstown Independent School District',
    counties: ['grant'],
    aliases: ['williamstown', 'williamstown ind', 'williamstown indep', 'williamstown independent'],
  },
  // Additional high-priority independent districts explicitly tested in CR-35 / CR-39
  {
    unitKey: 'census:179647',
    reviewSlug: 'ky-fort-thomas-independent-school-district',
    canonicalName: 'Fort Thomas Independent School District',
    counties: ['campbell'],
    aliases: [
      'fort thomas',
      'ft thomas',
      'ft. thomas',
      'fort thomas ind',
      'fort thomas indep',
      'fort thomas independent',
      'ft thomas ind',
      'ft thomas independent',
    ],
  },
  {
    unitKey: 'census:105566',
    reviewSlug: 'ky-dawson-springs-independent-school-district',
    canonicalName: 'Dawson Springs Independent School District',
    counties: ['hopkins'],
    aliases: [
      'dawson springs',
      'dawson springs ind',
      'dawson springs indep',
      'dawson springs independent',
    ],
  },
  {
    unitKey: 'census:201857',
    reviewSlug: 'ky-berea-independent-school-district',
    canonicalName: 'Berea Independent School District',
    counties: ['madison'],
    aliases: ['berea', 'berea ind', 'berea indep', 'berea independent'],
  },
  {
    unitKey: 'census:179659-russell-ind',
    reviewSlug: 'ky-russell-independent-school-district',
    canonicalName: 'Russell Independent School District',
    counties: ['greenup'],
    aliases: ['russell ind', 'russell indep', 'russell independent'],
  },
  {
    unitKey: 'census:203224',
    reviewSlug: 'ky-anchorage-independent-school-district',
    canonicalName: 'Anchorage Independent School District',
    counties: ['jefferson'],
    aliases: ['anchorage', 'anchorage ind', 'anchorage indep', 'anchorage independent'],
  },
  {
    unitKey: 'census:116667',
    reviewSlug: 'ky-danville-independent-school-district',
    canonicalName: 'Danville Independent School District',
    counties: ['boyle'],
    aliases: ['danville', 'danville ind', 'danville indep', 'danville independent'],
  },
]);

/** Matches any explicit independent school qualifier, including abbreviated and truncated forms. */
export const KY_EXPLICIT_INDEPENDENT_RE =
  /\b(?:independent|indep\.?|ind\.?)(?:\s+school(?:\s+d(?:ist(?:rict)?)?)?|\s+schools|\s+boe|\s+board)?\b/iu;

const KY_INDEPENDENT_SUFFIX_RE =
  /\s+(?:independent|indep\.?|ind\.?)(?:\s+school(?:\s+d(?:ist(?:rict)?)?)?|\s+schools?)?$/iu;

const KY_SCHOOL_TAIL_RE =
  /\s+(?:board\s+of\s+education|school\s+district|school\s+dist\.?|school\s+d|schools?|boe)$/iu;

function normalizeKyPhrase(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\bft\.?\s+/gu, 'fort ')
    .replace(/\bst\.?\s+/gu, 'st ')
    .replace(/\bsaint\s+/gu, 'st ')
    .replace(/[-–—/]+/gu, ' ')
    .replace(/\./gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function hasWholePhrase(haystack: string, needle: string): boolean {
  if (needle === '') return false;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'u').test(haystack);
}

/** Strips full, abbreviated, or truncated independent suffixes from a jurisdiction name. */
export function kyIndependentBaseName(jurisdictionName: string): string | null {
  const norm = normalizeKyPhrase(jurisdictionName);
  if (!KY_EXPLICIT_INDEPENDENT_RE.test(norm)) return null;
  const stripped = norm.replace(KY_INDEPENDENT_SUFFIX_RE, '').replace(KY_SCHOOL_TAIL_RE, '').trim();
  return stripped === '' || stripped === norm ? null : stripped;
}

export type KySchoolAliasResolution =
  | { readonly kind: 'matched'; readonly district: ContestJurisdiction }
  | {
      readonly kind: 'reject_independent';
      readonly reason:
        | 'ambiguous_crosswalk_hold'
        | 'unknown_independent_qualifier'
        | 'multiple_independent_matches';
    }
  | { readonly kind: 'county_fallback_allowed' };

/**
 * Resolves a Kentucky school-board filing description to an independent school district first,
 * using unit keys, county-scoped aliases, and truncated/abbreviated independent suffix handling.
 *
 * Critical guard: when a filing carries an explicit independent qualifier (`ind`, `indep`,
 * `independent`) or matches a held/ambiguous independent alias (such as Raceland-Worthington),
 * returns `reject_independent` so callers NEVER silently fall back to the county school district.
 */
export function resolveKySchoolDistrictAlias(
  description: string,
  county: string,
  schoolDistricts: readonly ContestJurisdiction[],
): KySchoolAliasResolution {
  const normDesc = normalizeKyPhrase(description);
  const normCounty = normalizeKyPhrase(county)
    .replace(/\s+county$/u, '')
    .trim();
  const explicitIndependent = KY_EXPLICIT_INDEPENDENT_RE.test(normDesc);

  if (normDesc !== '') {
    // 1. Check county-scoped / unit-keyed alias entries first.
    const matchedAliases = KY_INDEPENDENT_SCHOOL_ALIASES.filter((entry) => {
      if (normCounty !== '' && !entry.counties.includes(normCounty)) return false;
      return entry.aliases.some((alias) => hasWholePhrase(normDesc, normalizeKyPhrase(alias)));
    });

    // If a county was NOT provided, still check exact alias hits when unambiguous.
    const effectiveAliases =
      matchedAliases.length > 0 || normCounty !== ''
        ? matchedAliases
        : KY_INDEPENDENT_SCHOOL_ALIASES.filter((entry) =>
            entry.aliases.some((alias) => hasWholePhrase(normDesc, normalizeKyPhrase(alias))),
          );

    if (effectiveAliases.length === 1 && effectiveAliases[0] !== undefined) {
      const entry = effectiveAliases[0];
      // Hold Raceland / Raceland-Worthington when the filing uses bare ambiguous "raceland"
      // without the full "raceland worthington" confirmation, or when crosswalk is unconfirmed.
      if (entry.holdForCountyCrosswalk && !hasWholePhrase(normDesc, 'raceland worthington')) {
        return { kind: 'reject_independent', reason: 'ambiguous_crosswalk_hold' };
      }

      const byKey = schoolDistricts.filter((d) => d.key === entry.unitKey);
      if (byKey.length === 1 && byKey[0] !== undefined) {
        return { kind: 'matched', district: byKey[0] };
      }

      const targetBase = kyIndependentBaseName(entry.canonicalName);
      const byName = schoolDistricts.filter((d) => {
        const base = kyIndependentBaseName(d.name);
        if (base === null) return false;
        return (
          (targetBase !== null && base === targetBase) ||
          entry.aliases.some(
            (alias) =>
              normalizeKyPhrase(alias).replace(/\s+(?:ind|indep|independent)$/u, '') === base,
          )
        );
      });
      if (byName.length === 1 && byName[0] !== undefined) {
        return { kind: 'matched', district: byName[0] };
      }
      if (byName.length > 1) {
        return { kind: 'reject_independent', reason: 'multiple_independent_matches' };
      }
      // Matched an explicit independent alias (or explicit independent qualifier) that isn't
      // present in this context: NEVER fall back to the county school district!
      if (explicitIndependent || entry.counties.includes(normCounty)) {
        return { kind: 'reject_independent', reason: 'unknown_independent_qualifier' };
      }
    } else if (effectiveAliases.length > 1) {
      return { kind: 'reject_independent', reason: 'multiple_independent_matches' };
    }

    // 2. Match against any independent school district in `schoolDistricts` (supporting full,
    //    abbreviated `Indep`, and truncated `Independent School D` names).
    const independentMatches = schoolDistricts.filter((d) => {
      const base = kyIndependentBaseName(d.name);
      if (base === null) return false;
      // Avoid matching a county-homonymous independent district (e.g. "Harlan" or "Fulton" or
      // "Russell") on a county description that lacks an explicit independent qualifier.
      if (!explicitIndependent && normCounty !== '' && base === normCounty) {
        return false;
      }
      return hasWholePhrase(normDesc, base);
    });
    if (independentMatches.length === 1 && independentMatches[0] !== undefined) {
      return { kind: 'matched', district: independentMatches[0] };
    }
    if (independentMatches.length > 1) {
      return { kind: 'reject_independent', reason: 'multiple_independent_matches' };
    }
  }

  // 3. Reject any remaining explicit independent qualifier instead of falling back to county!
  if (explicitIndependent) {
    return { kind: 'reject_independent', reason: 'unknown_independent_qualifier' };
  }

  return { kind: 'county_fallback_allowed' };
}
