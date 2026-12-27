// Reviewed paths discovered via CivicPatch/open-data (CC0). A lead's date and revision
// establish provenance, never a service date or a second source of incumbency.
import { SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { personalMatch, forbiddenPlatformOf } from '../crawl/registry-schema.ts';
import { isForbiddenHost, isSharedStorageHost } from './fetch/hosts.ts';
import { DataFileError } from './yaml.ts';
import { dataDir } from './paths.ts';

export const spelling = (host: string) =>
  host
    .toLowerCase()
    .replace(/^www\./u, '')
    .replace(/\.$/u, '');
export const hostOf = (url: string) => spelling(URL.parse(url)?.hostname ?? '');
const screened = SafeUrlSchema.refine((raw) => {
  const url = URL.parse(raw);
  if (
    !url ||
    url.href !== raw ||
    url.protocol !== 'https:' ||
    url.search ||
    url.hash ||
    url.port ||
    url.username ||
    url.password ||
    personalMatch(raw)
  )
    return false;
  const host = spelling(url.hostname);
  return (
    host.includes('.') &&
    !/(?:^|\.)(?:local|localhost|facebook\.com|instagram\.com|twitter\.com|x\.com|linkedin\.com|google\.com|youtube\.com|wordpress\.com|weebly\.com|wixsite\.com|blogspot\.com|squarespace\.com|reddit\.com|tiktok\.com|nextdoor\.com|substack\.com|medium\.com|wikipedia\.org|wikimedia\.org|ballotpedia\.org|lwv\.org|github\.io)$/u.test(
      host,
    ) &&
    !/^[\d.]+$/u.test(host) &&
    !forbiddenPlatformOf(host) &&
    !isSharedStorageHost(host) &&
    !isForbiddenHost(host, { forbiddenHosts: [], resultsHosts: [], keyedApis: [] })
  );
});

export function isScreenedOfficialUrl(raw: string): boolean {
  return screened.safeParse(raw).success;
}
// Limit lead paths to government-role navigation, never individual biographies or contacts.
export function rosterPath(raw: string) {
  if (!screened.safeParse(raw).success) return false;
  const path = new URL(raw).pathname;
  return (
    path !== '/' &&
    !/20[0-9][0-9]/u.test(path) &&
    path
      .split(/[./_-]+/gu)
      .filter(Boolean)
      .every((w) =>
        /^(?:about|and|body|governing|council|councilmembers|mayor|mayors|borough|boards?|boardoftrustees|boardmembers|commissions?|commissioners?|committees?|contacts?|departments?|directory|elected|government|home|html?|index|info|leadership|members?|officials?|of|office|officers?|pages?|php|staff|the|town|township|townshipboard|your|trustees?|us|aspx|administration|supervisor|treasurer|clerk|biographies|hall|twp|our|dept|meet|information|city|community|aldermen|alderpersons|asp|citycouncil|county|department|electedofficials|local|select|selectboard|selectmen|supervisors|towncouncil|village|\d{1,4})$/iu.test(
          w,
        ),
      )
  );
}

export const RouteSchema = z
  .strictObject({
    state: z.enum(['MI', 'NJ']),
    unit: z.string().regex(/^census:\d+$/u),
    name: z
      .string()
      .min(3)
      .max(100)
      .regex(/^[\p{L}.'’ -]+$/u)
      .refine((s) => !personalMatch(s)),
    district: z.string(),
    seats: z.number().int(),
    url: screened.refine(rosterPath),
    leadDate: z.iso.date(),
    holdFrom: z.iso.date().nullable(),
    revision: z.string().regex(/^[a-f0-9]{40}$/u),
  })
  .refine((r) =>
    r.state === 'MI'
      ? /^tiger:cousub:26\d{8}$/u.test(r.district) &&
        r.name.endsWith(' township') &&
        [2, 4].includes(r.seats)
      : /^tiger:place:34\d{5}$/u.test(r.district) && r.name.endsWith(' borough') && r.seats === 6,
  );
export type Route = z.infer<typeof RouteSchema>;
export function officerSite(route: Route) {
  const mi = route.state === 'MI';
  return {
    ...route,
    kind: mi ? ('township' as const) : ('city' as const),
    key: mi ? 'mi-township-' + route.district.slice(-10) : 'nj-borough-' + route.district.slice(-7),
  };
}
export type OfficerSite = ReturnType<typeof officerSite>;

export const ReviewedRouteSchema = RouteSchema.safeExtend({
  checked: z.iso.date(),
  terms: screened.nullable(),
}).refine(
  (r) =>
    r.checked >= r.leadDate &&
    (!r.holdFrom || r.checked < r.holdFrom) &&
    (!r.terms || hostOf(r.terms) === hostOf(r.url)),
);
export type ReviewedRoute = z.infer<typeof ReviewedRouteSchema>;
export type ReviewedSite = OfficerSite & Pick<ReviewedRoute, 'checked' | 'terms'>;
const file = 'official-sites.json';
const invalid = () =>
  new DataFileError([
    'data/' + file + ': invalid roster route, conflicting id, host or jurisdiction',
  ]);
export function readOfficerSites(dir: string): readonly ReviewedSite[] {
  const path = join(dir, file);
  if (!existsSync(path)) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw invalid();
  }
  const parsed = z.array(ReviewedRouteSchema).max(50_000).safeParse(raw);
  if (!parsed.success) throw invalid();
  const seen = new Set<string>();
  return parsed.data.map((r) => {
    const s = { ...officerSite(r), checked: r.checked, terms: r.terms };
    for (const token of [s.key, s.unit, s.district, hostOf(s.url)]) {
      if (seen.has(token)) throw invalid();
      seen.add(token);
    }
    return Object.freeze(s);
  });
}
export const allSites = Object.freeze(readOfficerSites(dataDir()));
