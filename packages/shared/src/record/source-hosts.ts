// L-record-source-hosts: the hosts a cited page must be on, per dispute target.
import type { z } from 'zod';
import { hostMatchesPattern, type RecordTargetTypeSchema } from '../bundle/kinds-common.ts';
import { parseSafeUrl } from '../policy/links.ts';

/** `docquery.fec.gov` exactly, or `*.leg.wa.gov` for the subdomains of leg.wa.gov, not leg.wa.gov itself. */
export type HostPattern = string;
export const FEC_HOSTS: readonly HostPattern[] = ['fec.gov', 'www.fec.gov', 'docquery.fec.gov'];

const CITED_URL_MAX = 200; // L-record-source-hosts

/** True when the URL passes parseSafeUrl and its host matches a pattern. */
export function hostAllowed(url: string, allowed: readonly HostPattern[]): boolean {
  const safe = parseSafeUrl(url, CITED_URL_MAX);
  if (safe === null) {
    return false;
  }
  // parseSafeUrl gives `https://<lower-case host><:port?><rest>`; a pattern read, never URL (L-links).
  const authority = /^https:\/\/([^/?#]*)/.exec(safe.url)?.[1] ?? '';
  const host = authority.replace(/:\d+$/, '').toLowerCase();
  return allowed.some((pattern) => hostMatchesPattern(pattern.toLowerCase(), host));
}

export function allowedHostsFor(
  targetType: z.infer<typeof RecordTargetTypeSchema>,
  facts: {
    bodyHosts: readonly HostPattern[];
    stateMoneyHosts: readonly HostPattern[]; // [] for a federal target
    personSiteHosts: readonly HostPattern[];
    entityHosts: readonly HostPattern[];
  },
): HostPattern[] {
  let hosts: readonly HostPattern[];
  switch (targetType) {
    case 'money_row':
    case 'finance_link':
      hosts = [...FEC_HOSTS, ...facts.stateMoneyHosts];
      break;
    case 'funding_none':
      hosts = FEC_HOSTS; // a state scope prints no "none"
      break;
    case 'entity_link':
    case 'entity_platform':
      hosts = [...FEC_HOSTS, ...facts.entityHosts];
      break;
    case 'member_vote':
    case 'measure_label':
    case 'claim':
    case 'person_quote':
    case 'topic_line':
    case 'entity_topic_link':
      hosts = []; // the record targets, topic lines and topic links have no allowed host yet
      break;
  }
  return [...new Set(hosts.map((h) => h.toLowerCase()))];
}
