// L-record-source-hosts: the hosts a cited page must be on, per dispute target.
import type { z } from 'zod';
import { hostMatchesPattern } from '../bundle/host-pattern.ts';
import type { RecordTargetTypeSchema } from '../bundle/kinds-common.ts';
import { parseSafeUrl } from '../policy/links.ts';

/** `docquery.fec.gov` exactly, or `*.leg.wa.gov` for the subdomains of leg.wa.gov, not leg.wa.gov itself. */
export type HostPattern = string;
export const FEC_HOSTS: readonly HostPattern[] = ['fec.gov', 'www.fec.gov', 'docquery.fec.gov'];

const CITED_URL_MAX = 200; // L-record-source-hosts

/** True when the host matches a pattern by hostMatchesPattern, the one host matcher; compared in lower case. */
export function hostMatches(host: string, patterns: readonly HostPattern[]): boolean {
  const lower = host.toLowerCase();
  return patterns.some((p) => hostMatchesPattern(p.toLowerCase(), lower));
}

/** True when the URL passes parseSafeUrl and its host matches a pattern. */
export function hostAllowed(url: string, allowed: readonly HostPattern[]): boolean {
  const safe = parseSafeUrl(url, CITED_URL_MAX);
  if (safe === null) {
    return false;
  }
  // parseSafeUrl gives `https://<lower-case host><:port?><rest>`; a pattern read, never URL (L-links).
  const authority = /^https:\/\/([^/?#]*)/.exec(safe.url)?.[1] ?? '';
  const host = authority.replace(/:\d+$/, '').toLowerCase();
  return hostMatches(host, allowed);
}

/** The allowed hosts of a target: lower-cased, each once, in first-seen order. */
export function allowedHostsFor(
  targetType: z.infer<typeof RecordTargetTypeSchema>,
  facts: {
    bodyHosts: readonly HostPattern[];
    stateMoneyHosts: readonly HostPattern[]; // [] for a federal target
    personSiteHosts: readonly HostPattern[];
    entityHosts: readonly HostPattern[];
    /** A person document's own hosts: its document's and its listing's (absent: none). */
    documentHosts?: readonly HostPattern[];
    /** A committee seat's or an executive act's own source hosts (absent: none). */
    itemHosts?: readonly HostPattern[];
  },
): HostPattern[] {
  let hosts: readonly HostPattern[];
  switch (targetType) {
    case 'member_vote':
    case 'measure_label':
    case 'claim':
      hosts = facts.bodyHosts;
      break;
    case 'person_quote':
      hosts = facts.personSiteHosts;
      break;
    case 'money_row':
    case 'topic_line':
    case 'finance_link':
      hosts = [...FEC_HOSTS, ...facts.stateMoneyHosts];
      break;
    case 'funding_none':
      hosts = FEC_HOSTS; // federal only: a state scope prints no "none"
      break;
    case 'entity_topic_link':
    case 'entity_link':
    case 'entity_platform':
      hosts = [...FEC_HOSTS, ...facts.entityHosts];
      break;
    case 'person_document':
      hosts = facts.documentHosts ?? [];
      break;
    case 'committee_assignment':
    case 'executive_action':
      hosts = facts.itemHosts ?? [];
      break;
  }
  return [...new Set(hosts.map((h) => h.toLowerCase()))];
}
