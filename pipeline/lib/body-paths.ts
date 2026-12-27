// Additional same-site navigation only. A path is not a source, an approved host or
// evidence for a page role. The discovery walk still checks the current home and terms.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BJurisdiction } from '@citizenrun/shared';
import { z } from 'zod';
import { personalMatch } from '../crawl/registry-schema.ts';
import { hostOf, isScreenedOfficialUrl } from './data-files-officers.ts';
import { dataDir } from './paths.ts';
import { DataFileError } from './yaml.ts';

export type DirectoryUnit = Pick<
  BJurisdiction,
  'source_key' | 'state' | 'name' | 'kind' | 'census_active' | 'website'
>;

const DIRECTORY_EXCLUDED_TOKEN =
  /^(?:contacts?|biographies|bios|staff|clerk|treasurer|minutes|agendas?|news|events?|calendars?|former|past|prior|previous|archive|archived|history|historical|candidates?|jobs?|careers?|employment|login|signin|search|policies|policy|bylaws?|forms?|bids?|auxiliary|ladies|inquiry|personnel|employees?|teacherpage|student|youth|planning|zoning|parks?|recreation|ethics|advisory|appeals?|adjustment|housing|cemetery|health|tax|assessor|assessors|police|budget|finance|payroll|permits?|licensing|elections?|voting|voter|ballot|polls?|precinct|profiles?|copy|appointed|civicalerts|cityclerk|townclerk|meeting|meetings|manager|management|chiefs?|company)$/u;

const DIRECTORY_ROLE_TOKEN =
  /^(?:aldermen|alderman|alderpersons|alderwomen|alderwoman|borough|boards?|boardoftrustees|boardmembers|boardofed|boardofeducation|boardofcommissioners|boardofdirectors|boardofselectmen|boardofsupervisors|boardofaldermen|boardtrustees|boe|bos|citycouncil|citycommission|citycommissioners|cityalderman|commissioners?|commission|committees?|commoncouncil|council|councilmember|councilmembers|councilors|councillors|directors|elected|electedofficials|firecommissioners|firedistrict|governance|governing|governingboard|leadership|localboard|mayors?|mayorcouncil|mayorandcouncil|meetourtrustees|meettheboard|members?|officers?|officials?|ourboard|publicofficials|representatives|schoolboard|schoolboardmembers|schoolcommittee|select|selectboard|selectmen|selectman|selectmens|selectpersons|selectwomen|supervisors|townboard|towncouncil|towncommission|townofficers|townofficials|townselectmen|townshipboard|trustees|villageboard|villagecouncil)$/u;

const DIRECTORY_ALLOWED_TOKEN =
  /^(?:about|aboutus|administration|alderman|aldermen|alderpersons|alderwoman|alderwomen|and|apps|are|area|asp|aspx|authorities|board|boardmembers|boardofaldermen|boardofcommissioners|boardofdirectors|boardofed|boardofeducation|boardofselectmen|boardofsupervisors|boardoftrustees|boardtrustees|boards|bodies|body|boe|borough|bos|cfm|city|cityalderman|citycommission|citycommissioners|citycouncil|commission|commissioner|commissioners|commissions|committee|committees|common|commoncouncil|community|content|council|councilmember|councilmembers|councillors|councilors|county|current|default|department|departments|dept|directories|directory|directors|dist|district|districtpage|division|ed|edu|education|elected|electedofficials|en|etc|fire|firecommissioners|firedistrict|gov|governance|governing|governingboard|government|govt|hall|home|homepage|htm|html|index|info|information|jsp|leadership|list|local|localboard|m|mayor|mayorandcouncil|mayorcouncil|mayors|meet|meetourtrustees|meettheboard|member|members|municipal|my|nav|node|of|office|officer|officers|offices|official|officials|our|ourboard|ourdistrict|overview|p|page|pages|php|president|public|publicofficials|representatives|residents|roster|school|schoolboard|schoolboardmembers|schoolcommittee|schools|select|selectboard|selectman|selectmen|selectmens|selectpersons|selectwomen|services|supervisor|supervisors|the|town|townboard|towncommission|towncouncil|townofficers|townofficials|townselectmen|township|townshipboard|trustee|trustees|twp|us|village|villageboard|villagecouncil|visitors|we|who|your|\d{1,5}|[0-9a-f]{8})$/u;

// Exclude contacts, profiles, staff, historical pages and documents even if encountered as a majority source.
export function directoryPath(raw: string) {
  if (!isScreenedOfficialUrl(raw)) return false;
  const pathname = new URL(raw).pathname;
  if (pathname === '/' || /20[0-9][0-9]/u.test(pathname)) return false;
  const parts = pathname
    .toLowerCase()
    .split(/[./_-]+/u)
    .filter(Boolean);
  if (parts.length === 0) return false;
  if (parts.some((t) => DIRECTORY_EXCLUDED_TOKEN.test(t) || !DIRECTORY_ALLOWED_TOKEN.test(t))) {
    return false;
  }
  return (
    parts.some((t) => DIRECTORY_ROLE_TOKEN.test(t)) ||
    (parts.includes('fire') && parts.includes('district'))
  );
}

const path = z.tuple([
  z.string().regex(/^[A-Z]{2}$/u),
  z.string().regex(/^census:\d+$/u),
  z.enum(['city', 'township', 'county', 'school_district', 'special_district']),
  z
    .string()
    .min(2)
    .max(100)
    .regex(/^[\p{L}\d.'’(),/ -]+$/u)
    .refine((s) => !personalMatch(s)),
  z.string().max(320).refine(directoryPath),
]);
export type DirectoryPath = z.infer<typeof path>;
const file = 'official-body-paths.json';
const invalid = () =>
  new DataFileError(['data/' + file + ': invalid official path or repeated unit or host']);
const schema = z.strictObject({
  revision: z.string().regex(/^[a-f0-9]{40}$/u),
  paths: z.array(path).max(50_000),
});
export function directoryIndex(input: unknown) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw invalid();
  const hosts = new Set<string>();
  const result = new Map<string, DirectoryPath>();
  for (const lead of parsed.data.paths) {
    const [state, key, , , url] = lead;
    const host = hostOf(url);
    const id = state + ':' + key;
    if (hosts.has(host) || result.has(id)) throw invalid();
    hosts.add(host);
    result.set(id, lead);
  }
  return result;
}

export function uniqueDirectoryHosts(units: readonly DirectoryUnit[]) {
  const owners = new Map<string, DirectoryUnit | null>();
  for (const unit of units) {
    if (!unit.website) continue;
    const host = hostOf(unit.website);
    if (host) owners.set(host, owners.has(host) ? null : unit);
  }
  return owners;
}

let paths: ReturnType<typeof directoryIndex> | undefined;
function currentPaths() {
  if (!paths) {
    try {
      paths = directoryIndex(JSON.parse(readFileSync(join(dataDir(), file), 'utf8')));
    } catch {
      throw invalid();
    }
  }
  return paths;
}

export function activeDirectoryPaths(
  state: string,
  units: readonly DirectoryUnit[],
  index = currentPaths(),
) {
  const result = new Map<string, string>();
  const hosts = uniqueDirectoryHosts(units);
  for (const u of units) {
    if (state !== u.state || !u.website || !u.census_active) continue;
    const row = index.get(state + ':' + u.source_key);
    if (!row) continue;
    const [, , , , url] = row;
    if (row[2] === u.kind && row[3] === u.name && hosts.get(hostOf(url)) === u)
      result.set(u.source_key, url);
  }
  return result;
}
