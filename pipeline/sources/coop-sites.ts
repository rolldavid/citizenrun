// Private discovery inputs. A return can identify a home page to check, never a current
// director or a public jurisdiction website. The calendar reader checks the home itself.
import {
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import { z } from 'zod';
import { safeHttpsUrl } from '../crawl/bodies-discover.ts';
import { forbiddenPlatformOf } from '../crawl/registry-schema.ts';
import { websiteRequestUrl } from '../crawlers/website-validate.ts';
import type { CoopSite } from './coop-elections.ts';
import { normaliseOrgName } from './irs-eobmf.ts';
import type { CoopBoard } from './irs990.ts';

export const COOP_SITES_FILE = 'coop_sites';

export const CoopSiteLeadSchema = z.strictObject({
  jurisdiction_key: z.string().regex(/^coop:\d{1,10}$/),
  state: StateCodeSchema,
  org_name: z.string().min(3).max(250),
  url: SafeUrlSchema,
  source_url: SafeUrlSchema.refine((value) =>
    /^https:\/\/apps\.irs\.gov\/pub\/epostcard\/990\/xml\/\d{4}\/[A-Za-z0-9_]{1,80}\.zip#\d{1,30}_public\.xml$/.test(
      value,
    ),
  ),
  period_end: IsoDateSchema,
  checked_at: IsoInstantSchema,
});
export type CoopSiteLead = z.infer<typeof CoopSiteLeadSchema>;

// Do not use a portal path, personal page, login, shared subdomain, port, IP or query.
// Only an apex or its www counterpart on conventional US utility domains may be tried.
function rootSite(value: string): string | null {
  if (!/^(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+\.(?:org|net|coop|com|us)\/?$/i.test(value))
    return null;
  const site = websiteRequestUrl(value);
  if (!site || forbiddenPlatformOf(new URL(site).hostname) !== null) return null;
  return safeHttpsUrl(site);
}

function currentLead(lead: CoopSiteLead, today: string): boolean {
  const checked = lead.checked_at.slice(0, 10);
  return (
    lead.period_end <= checked &&
    checked <= today &&
    Date.parse(today) - Date.parse(lead.period_end) <= 730 * 86400000 &&
    rootSite(lead.url) === lead.url
  );
}

/** Called only after the header EIN and period agree with the matched return index. */
export function coopSiteLead(
  unit: Omit<CoopSite, 'website'>,
  board: CoopBoard,
  source: string,
  checkedAt: string,
  today: string,
): CoopSiteLead | null {
  if (
    !board.period ||
    !board.is501c12 ||
    board.membersElect === false ||
    !board.website ||
    board.filer?.state !== unit.state
  )
    return null;
  const org = normaliseOrgName(unit.name);
  if (
    org !== normaliseOrgName(board.filer.name) ||
    !/\b(?:electric|cooperative|power|energy)\b/.test(org)
  )
    return null;
  const lead = CoopSiteLeadSchema.safeParse({
    jurisdiction_key: unit.jurisdictionKey,
    state: unit.state,
    org_name: org,
    url: rootSite(board.website),
    source_url: source,
    period_end: board.period.end,
    checked_at: checkedAt,
  });
  return lead.success && currentLead(lead.data, today) ? lead.data : null;
}

/** Rejoin only a one-to-one match in the same state. Never displace a listed website. */
export function withCoopSites(
  units: readonly CoopSite[],
  leads: readonly CoopSiteLead[],
  today: string,
): readonly CoopSite[] {
  const key = (url: string) => new URL(url).hostname.replace(/^www\./, '');
  const seen = new Set<string>();
  const repeated = new Set<string>();
  const count = (value: string) => {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  };
  for (const unit of units) {
    count('unit/' + unit.jurisdictionKey);
    if (unit.website) {
      const url = websiteRequestUrl(unit.website);
      if (url) count(key(url));
    }
  }
  const byUnit = new Map<string, CoopSiteLead>();
  for (const lead of leads) {
    count(lead.jurisdiction_key);
    count(lead.source_url);
    count(key(lead.url));
    byUnit.set(lead.jurisdiction_key, lead);
  }
  return units.map((unit) => {
    const lead = byUnit.get(unit.jurisdictionKey);
    if (
      unit.website !== null ||
      !lead ||
      repeated.has('unit/' + unit.jurisdictionKey) ||
      repeated.has(unit.jurisdictionKey) ||
      repeated.has(lead.source_url) ||
      repeated.has(key(lead.url)) ||
      lead.state !== unit.state ||
      lead.org_name !== normaliseOrgName(unit.name) ||
      !currentLead(lead, today)
    )
      return unit;
    return { ...unit, website: lead.url, fromReturn: true };
  });
}
