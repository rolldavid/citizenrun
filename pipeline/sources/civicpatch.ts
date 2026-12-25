// CivicPatch open-data (CC0) verified council pages and government website candidates.
// Keeps only place jurisdiction metadata, official council page URLs, and official website hosts;
// never retains personal contact fields, emails, phone numbers, or addresses.
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { directoryPath } from '../lib/body-paths.ts';
import { hostOf } from '../lib/data-files-officers.ts';

export const CIVICPATCH_SOURCE_URL = 'https://github.com/CivicPatch/open-data';

const DISALLOWED_HOSTS: ReadonlySet<string> = new Set([
  'amlegal.com',
  'ballotpedia.org',
  'blogspot.com',
  'civicpatch.org',
  'ecode360.com',
  'facebook.com',
  'fb.com',
  'generalcode.com',
  'github.com',
  'githubusercontent.com',
  'google.com',
  'instagram.com',
  'linkedin.com',
  'linktr.ee',
  'municode.com',
  'squarespace.com',
  'tiktok.com',
  'twitter.com',
  'weebly.com',
  'wikipedia.org',
  'wixsite.com',
  'wordpress.com',
  'x.com',
  'youtube.com',
]);

const STATE_NAMES: Readonly<Record<string, string>> = {
  AL: 'alabama',
  AK: 'alaska',
  AZ: 'arizona',
  AR: 'arkansas',
  CA: 'california',
  CO: 'colorado',
  CT: 'connecticut',
  DE: 'delaware',
  DC: 'dc',
  FL: 'florida',
  GA: 'georgia',
  HI: 'hawaii',
  ID: 'idaho',
  IL: 'illinois',
  IN: 'indiana',
  IA: 'iowa',
  KS: 'kansas',
  KY: 'kentucky',
  LA: 'louisiana',
  ME: 'maine',
  MD: 'maryland',
  MA: 'massachusetts',
  MI: 'michigan',
  MN: 'minnesota',
  MS: 'mississippi',
  MO: 'missouri',
  MT: 'montana',
  NE: 'nebraska',
  NV: 'nevada',
  NH: 'newhampshire',
  NJ: 'newjersey',
  NM: 'newmexico',
  NY: 'newyork',
  NC: 'northcarolina',
  ND: 'northdakota',
  OH: 'ohio',
  OK: 'oklahoma',
  OR: 'oregon',
  PA: 'pennsylvania',
  RI: 'rhodeisland',
  SC: 'southcarolina',
  SD: 'southdakota',
  TN: 'tennessee',
  TX: 'texas',
  UT: 'utah',
  VT: 'vermont',
  VA: 'virginia',
  WA: 'washington',
  WV: 'westvirginia',
  WI: 'wisconsin',
  WY: 'wyoming',
};

const DESIGNATOR_LEADING =
  /^(?:the\s+)?(?:incorporated\s+village|charter\s+township|city\s+and\s+county|city|town|village|borough|township|municipality|county|parish)\s+of\s+/iu;
const DESIGNATOR_TRAILING =
  /\s+(?:incorporated\s+village|charter\s+township|city|town|village|borough|township|municipality|county|parish)$/iu;

function normalizeLetters(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function unitStemWords(unitName: string): string[] {
  const cleaned = normalizeLetters(unitName)
    .replace(DESIGNATOR_LEADING, '')
    .replace(DESIGNATOR_TRAILING, '')
    .replace(DESIGNATOR_LEADING, '')
    .trim();
  return cleaned === '' ? [] : cleaned.split(' ');
}

function isHostOrSubdomain(host: string, base: string): boolean {
  return host === base || host.endsWith(`.${base}`);
}

function isBareStatePortal(host: string, state: string): boolean {
  const st = state.toLowerCase();
  const full = STATE_NAMES[state.toUpperCase()];
  if (host === `${st}.gov` || host === `state.${st}.us`) return true;
  if (full !== undefined && host === `${full}.gov`) return true;
  return false;
}

/**
 * Verifies that `rawUrl` (a full URL or bare hostname) belongs to the official place `unitName`
 * in `state`, rejecting social media, aggregators, bare state portals, COGs, and unrelated county
 * hosts.
 */
export function isOfficialPlaceHost(rawUrl: string, unitName: string, state: string): boolean {
  const trimmed = rawUrl.trim();
  if (trimmed === '' || looksPersonal(trimmed)) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  const host = parsed.hostname
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/\.$/, '');
  if (
    host === '' ||
    host === 'localhost' ||
    /^\d+(?:\.\d+){3}$/u.test(host) ||
    !host.includes('.')
  ) {
    return false;
  }
  for (const blocked of DISALLOWED_HOSTS) {
    if (isHostOrSubdomain(host, blocked)) return false;
  }
  if (isBareStatePortal(host, state)) return false;

  const normalizedUnit = normalizeLetters(unitName);
  const unitIsCounty = /\b(?:county|parish)\b/u.test(normalizedUnit);
  const labels = host.split('.');
  const primaryLabels = labels.slice(0, -1);
  const joinedHost = primaryLabels.join('').replace(/[^a-z0-9]/gu, '');
  if (!unitIsCounty) {
    // Reject county websites and councils of government (e.g. kerncog.org, bacacountyco.gov)
    // when matching a municipality or town.
    if (primaryLabels.some((label) => /(?:county|cog)$/u.test(label) || /county/u.test(label))) {
      return false;
    }
  }

  const words = unitStemWords(unitName);
  if (words.length === 0) return false;
  const slug = words.join('');
  if (slug.length < 3) return false;

  if (joinedHost.includes(slug)) {
    return true;
  }

  // Handle Saint/St. variations (e.g. saintpaul -> stpaul).
  const saintCompact = slug.replace(/^saint/, 'st');
  if (saintCompact !== slug && saintCompact.length >= 4 && joinedHost.includes(saintCompact)) {
    return true;
  }

  // Handle established municipal initials for multi-word places (e.g. La Canada Flintridge ->
  // cityoflcf.org, Green Mountain Falls -> gmfco.us) when paired with a municipal/state token.
  if (words.length >= 2) {
    const initials = words.map((w) => w[0] ?? '').join('');
    const st = state.toLowerCase();
    const firstLabel = (primaryLabels[0] ?? '').replace(/[^a-z0-9]/gu, '');
    if (
      initials.length >= 2 &&
      (firstLabel === `cityof${initials}` ||
        firstLabel === `townof${initials}` ||
        firstLabel === `villageof${initials}` ||
        firstLabel === `${initials}${st}` ||
        firstLabel === `ci${initials}` ||
        firstLabel === `${initials}gov`)
    ) {
      return true;
    }
  }

  return false;
}

export type CivicPatchWebsiteCandidate = {
  readonly state: string;
  readonly unit: string;
  readonly site: string;
};

export type CivicPatchCouncilPageCandidate = {
  readonly state: string;
  readonly censusId: string;
  readonly unit: string;
  readonly councilPage: string;
};

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i] ?? '';
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

const StateCodeSchema = z.string().regex(/^[A-Z]{2}$/u);
const CensusIdSchema = z.string().regex(/^\d{6}$/u);

/**
 * Parses a CivicPatch website candidate CSV (`state,unit,census_site,site_in_civicpatch_list`)
 * and keeps only candidates whose host passes `isOfficialPlaceHost`.
 */
export function parseCivicPatchWebsitesCsv(csv: string): readonly CivicPatchWebsiteCandidate[] {
  const lines = csv
    .split(/\r?\n/u)
    .map((l) => l.trim())
    .filter((l) => l !== '');
  if (lines.length < 2) return [];
  const header = parseCsvLine(lines[0] ?? '').map((h) => h.toLowerCase());
  const stateIdx = header.indexOf('state');
  const unitIdx = header.indexOf('unit');
  const siteIdx = header.indexOf('site_in_civicpatch_list');
  if (stateIdx < 0 || unitIdx < 0 || siteIdx < 0) return [];

  const out: CivicPatchWebsiteCandidate[] = [];
  const seen = new Set<string>();
  for (const line of lines.slice(1)) {
    const cols = parseCsvLine(line);
    const state = (cols[stateIdx] ?? '').toUpperCase();
    const unit = cols[unitIdx] ?? '';
    const rawSite = cols[siteIdx] ?? '';
    if (!StateCodeSchema.safeParse(state).success || unit === '' || rawSite === '') continue;
    if (!isOfficialPlaceHost(rawSite, unit, state)) continue;
    const url = rawSite.includes('://') ? rawSite : `https://${rawSite}`;
    let origin: string;
    try {
      const parsed = new URL(url);
      parsed.protocol = 'https:';
      origin = `${parsed.protocol}//${parsed.hostname.toLowerCase()}/`;
    } catch {
      continue;
    }
    const key = `${state}|${unit.toLowerCase()}|${origin}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ state, unit, site: origin });
  }
  return out;
}

/**
 * Parses a CivicPatch council page CSV (`state,census_id,unit,census_site,council_page`)
 * and keeps only https council pages that pass both `directoryPath` and `isOfficialPlaceHost`.
 */
export function parseCivicPatchCouncilPagesCsv(
  csv: string,
): readonly CivicPatchCouncilPageCandidate[] {
  const lines = csv
    .split(/\r?\n/u)
    .map((l) => l.trim())
    .filter((l) => l !== '');
  if (lines.length < 2) return [];
  const header = parseCsvLine(lines[0] ?? '').map((h) => h.toLowerCase());
  const stateIdx = header.indexOf('state');
  const idIdx = header.indexOf('census_id');
  const unitIdx = header.indexOf('unit');
  const pageIdx = header.indexOf('council_page');
  if (stateIdx < 0 || idIdx < 0 || unitIdx < 0 || pageIdx < 0) return [];

  const out: CivicPatchCouncilPageCandidate[] = [];
  const seen = new Set<string>();
  for (const line of lines.slice(1)) {
    const cols = parseCsvLine(line);
    const state = (cols[stateIdx] ?? '').toUpperCase();
    const censusId = cols[idIdx] ?? '';
    const unit = cols[unitIdx] ?? '';
    const councilPage = cols[pageIdx] ?? '';
    if (
      !StateCodeSchema.safeParse(state).success ||
      !CensusIdSchema.safeParse(censusId).success ||
      unit === '' ||
      !directoryPath(councilPage) ||
      !isOfficialPlaceHost(councilPage, unit, state)
    ) {
      continue;
    }
    const key = `${state}|${censusId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ state, censusId, unit, councilPage });
  }
  return out;
}

/** Extracts the normalized lowercase host of a verified CivicPatch URL, or empty string. */
export function civicPatchHostOf(url: string): string {
  return hostOf(url);
}
