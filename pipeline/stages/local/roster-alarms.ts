// Pre-merge roster integrity alarms for single-seat and multi-office collisions:
// 1. Two or more distinct people landing on one single-seat office (especially joined row offices,
//    which require a county page check before any rule selects one officer).
// 2. One person landing on two or more offices of the same jurisdiction.
//
// Compares normalized name parts (`parseName` + `nameKeyReadings` / `namesShareKey`) rather than
// raw strings so `Last, First`, middle initials, and hyphenated surnames do not false-alarm.
// Output is strictly zero-PII: only state codes, office slugs, jurisdiction keys, counts, and
// source directory keys are emitted.
import { nameKeyReadings, parseName } from '@citizenrun/shared';

export type RosterAlarmHolding = {
  readonly kind: string;
  readonly directory?: string;
  readonly officeKey: string;
  readonly name: string;
  readonly first: string | null;
  readonly middle: string | null;
  readonly last: string | null;
  readonly suffix: string | null;
};

export type RosterAlarmPriorHolder = {
  readonly officeKey: string;
  readonly name: string;
  readonly first: string | null;
  readonly middle: string | null;
  readonly last: string | null;
};

export type RosterAlarmOffice = {
  readonly slug: string;
  readonly title: string;
  readonly jurisdictionKey: string;
  readonly jurisdictionKind: string;
  readonly seats: number;
  readonly placeholder: boolean;
};

export type TwoNamesOnOneOfficeFinding = {
  readonly state: string;
  readonly officeKey: string;
  readonly officeTitle: string;
  readonly jurisdictionKey: string;
  readonly jurisdictionKind: string;
  readonly distinctPeople: number;
  readonly sources: readonly string[];
  readonly joinedTitle: boolean;
  readonly needsPageReview: boolean;
};

export type OneNameOnTwoOfficesFinding = {
  readonly state: string;
  readonly jurisdictionKey: string;
  readonly jurisdictionKind: string;
  readonly officeKeys: readonly string[];
  readonly officeCount: number;
  readonly sources: readonly string[];
};

export type RosterAlarmsReport = {
  readonly state: string;
  readonly twoNamesOnOneOffice: readonly TwoNamesOnOneOfficeFinding[];
  readonly oneNameOnTwoOffices: readonly OneNameOnTwoOfficesFinding[];
  readonly counts: {
    readonly alarm_two_names_one_office: number;
    readonly alarm_two_names_one_office_joined: number;
    readonly alarm_one_name_two_offices: number;
  };
};

const JOINED_ROLE_PATTERNS: readonly RegExp[] = [
  /\bprothonotary\b/iu,
  /\bclerk\s+of\s+(?:the\s+)?(?:district\s+|circuit\s+|superior\s+)?courts?\b/iu,
  /\bclerk\s+of\s+orphans['’]?\s+court\b/iu,
  /\bregister\s+of\s+(?:wills|deeds)\b/iu,
  /\brecorder\s+of\s+deeds\b/iu,
  /\brecorder\b/iu,
  /\bcounty\s+clerk\b|\bclerk\b/iu,
  /\bsheriff\b/iu,
  /\bcoroner\b/iu,
  /\bpublic\s+administrator\b/iu,
  /\btreasurer\b/iu,
  /\btax\s+collector\b|\bcollector\b/iu,
  /\bassessor\b/iu,
  /\bauditor\b|\bcontroller\b/iu,
  /\bsurveyor\b/iu,
];

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * True when an office title combines two or more distinct row-office roles (e.g.,
 * `Prothonotary and Clerk of Courts`, `Register of Wills, Recorder of Deeds and Clerk of Orphans'
 * Court`, `Clerk and Register of Deeds`, `Sheriff-Coroner`).
 */
export function isJoinedOfficeTitle(title: string): boolean {
  // Remove phrases that contain "clerk" as part of a specific court-clerk title before counting
  // generic "clerk", so "Clerk of Courts" alone does not double-count.
  let scrubbed = title;
  let hits = 0;

  const specificFirst: readonly RegExp[] = [
    /\bprothonotary\b/iu,
    /\bclerk\s+of\s+orphans['’]?\s+court\b/iu,
    /\bclerk\s+of\s+(?:the\s+)?(?:district\s+|circuit\s+|superior\s+)?courts?\b/iu,
    /\bregister\s+of\s+(?:wills|deeds)\b/iu,
    /\brecorder\s+of\s+deeds\b/iu,
    /\bpublic\s+administrator\b/iu,
    /\btax\s+collector\b/iu,
    /\bsheriff\b/iu,
    /\bcoroner\b/iu,
    /\btreasurer\b/iu,
    /\bassessor\b/iu,
    /\bauditor\b/iu,
    /\bcontroller\b/iu,
    /\bsurveyor\b/iu,
  ];
  for (const pattern of specificFirst) {
    if (pattern.test(scrubbed)) {
      hits += 1;
      scrubbed = scrubbed.replace(new RegExp(pattern.source, 'giu'), ' ');
    }
  }
  if (/\brecorder\b/iu.test(scrubbed)) {
    hits += 1;
    scrubbed = scrubbed.replace(/\brecorder\b/giu, ' ');
  }
  if (/\bcollector\b/iu.test(scrubbed)) {
    hits += 1;
    scrubbed = scrubbed.replace(/\bcollector\b/giu, ' ');
  }
  if (/\bclerk\b/iu.test(scrubbed)) {
    hits += 1;
  }
  if (hits >= 2) return true;

  // Fallback for other joined role strings separated by `&`, `and`, or `/` when at least one role
  // token is present.
  return (
    JOINED_ROLE_PATTERNS.some((pattern) => pattern.test(title)) &&
    /\b(?:and|&)\b|\/|\bregister\s*[-&]\s*recorder\b/iu.test(title) &&
    hits >= 2
  );
}

/**
 * Extracts normalized `nameKeyReadings` from a holder row, falling back to `parseName(name, 'auto')`
 * whenever structured first/last parts are absent or still carry an unparsed `Last, First` comma.
 */
export function holderNameReadings(row: {
  readonly name: string;
  readonly first: string | null;
  readonly middle: string | null;
  readonly last: string | null;
}): readonly string[] {
  const hasCommaPart =
    (row.first !== null && row.first.includes(',')) ||
    (row.last !== null && row.last.includes(','));
  if (row.first !== null && row.last !== null && !hasCommaPart) {
    const readings = nameKeyReadings({
      first: row.first,
      middle: row.middle,
      last: row.last,
    });
    if (readings.length > 0) return readings;
  }
  const parsed = parseName(row.name, 'auto');
  return nameKeyReadings({
    first: parsed.first,
    middle: parsed.middle,
    last: parsed.last,
  });
}

function sourceLabelOf(holding: Pick<RosterAlarmHolding, 'kind' | 'directory'>): string {
  if (holding.kind === 'directory' && holding.directory) {
    return holding.directory;
  }
  return holding.kind;
}

type PersonCluster = {
  readonly readings: Set<string>;
  readonly sources: Set<string>;
  readonly offices: Set<string>;
};

function mergeIntoClusters(
  clusters: PersonCluster[],
  readings: readonly string[],
  source: string,
  officeKey: string,
): void {
  const matched: PersonCluster[] = [];
  for (const cluster of clusters) {
    if (readings.some((r) => cluster.readings.has(r))) {
      matched.push(cluster);
    }
  }
  if (matched.length === 0) {
    clusters.push({
      readings: new Set(readings),
      sources: new Set([source]),
      offices: new Set([officeKey]),
    });
    return;
  }
  const target = matched[0];
  if (target === undefined) return;
  for (const r of readings) target.readings.add(r);
  target.sources.add(source);
  target.offices.add(officeKey);
  for (let i = 1; i < matched.length; i += 1) {
    const other = matched[i];
    if (other === undefined) continue;
    for (const r of other.readings) target.readings.add(r);
    for (const s of other.sources) target.sources.add(s);
    for (const o of other.offices) target.offices.add(o);
    const idx = clusters.indexOf(other);
    if (idx >= 0) clusters.splice(idx, 1);
  }
}

/**
 * Inspects pre-merge roster holdings (and optional existing single-seat holders) to flag:
 * - Single-seat non-placeholder offices receiving two or more distinct people (`twoNamesOnOneOffice`).
 * - Single normalized people appearing on two or more offices of the same jurisdiction
 *   (`oneNameOnTwoOffices`).
 */
export function analyzeRosterAlarms(input: {
  readonly state: string;
  readonly holdings: readonly RosterAlarmHolding[];
  readonly offices: ReadonlyMap<string, RosterAlarmOffice>;
  readonly existingHolders?: readonly RosterAlarmPriorHolder[];
}): RosterAlarmsReport {
  const byOffice = new Map<string, PersonCluster[]>();
  const byJurisdiction = new Map<string, PersonCluster[]>();

  const record = (
    officeKey: string,
    readings: readonly string[],
    source: string,
    jurisdictionKey: string | null,
  ): void => {
    if (readings.length === 0) return;

    const officeClusters = byOffice.get(officeKey) ?? [];
    mergeIntoClusters(officeClusters, readings, source, officeKey);
    byOffice.set(officeKey, officeClusters);

    if (jurisdictionKey !== null) {
      const jurClusters = byJurisdiction.get(jurisdictionKey) ?? [];
      mergeIntoClusters(jurClusters, readings, source, officeKey);
      byJurisdiction.set(jurisdictionKey, jurClusters);
    }
  };

  for (const prior of input.existingHolders ?? []) {
    const office = input.offices.get(prior.officeKey);
    if (!office) continue;
    record(prior.officeKey, holderNameReadings(prior), 'prior', office.jurisdictionKey);
  }

  for (const holding of input.holdings) {
    const office = input.offices.get(holding.officeKey);
    if (!office) continue;
    record(
      holding.officeKey,
      holderNameReadings(holding),
      sourceLabelOf(holding),
      office.jurisdictionKey,
    );
  }

  const twoNamesOnOneOffice: TwoNamesOnOneOfficeFinding[] = [];
  for (const [officeKey, clusters] of byOffice) {
    if (clusters.length < 2) continue;
    const office = input.offices.get(officeKey);
    if (!office || office.placeholder || office.seats !== 1) continue;
    const sources = new Set<string>();
    for (const cluster of clusters) {
      for (const s of cluster.sources) sources.add(s);
    }
    const joinedTitle = isJoinedOfficeTitle(office.title);
    twoNamesOnOneOffice.push({
      state: input.state,
      officeKey,
      officeTitle: office.title,
      jurisdictionKey: office.jurisdictionKey,
      jurisdictionKind: office.jurisdictionKind,
      distinctPeople: clusters.length,
      sources: [...sources].sort(byteOrder),
      joinedTitle,
      needsPageReview: true,
    });
  }
  twoNamesOnOneOffice.sort((a, b) => byteOrder(a.officeKey, b.officeKey));

  const oneNameOnTwoOffices: OneNameOnTwoOfficesFinding[] = [];
  const jurisdictionKinds = new Map<string, string>();
  for (const office of input.offices.values()) {
    if (!jurisdictionKinds.has(office.jurisdictionKey)) {
      jurisdictionKinds.set(office.jurisdictionKey, office.jurisdictionKind);
    }
  }
  for (const [jurisdictionKey, clusters] of byJurisdiction) {
    for (const cluster of clusters) {
      if (cluster.offices.size < 2) continue;
      const officeKeys = [...cluster.offices].sort(byteOrder);
      oneNameOnTwoOffices.push({
        state: input.state,
        jurisdictionKey,
        jurisdictionKind: jurisdictionKinds.get(jurisdictionKey) ?? '',
        officeKeys,
        officeCount: officeKeys.length,
        sources: [...cluster.sources].sort(byteOrder),
      });
    }
  }
  oneNameOnTwoOffices.sort(
    (a, b) =>
      byteOrder(a.jurisdictionKey, b.jurisdictionKey) ||
      byteOrder(a.officeKeys[0] ?? '', b.officeKeys[0] ?? ''),
  );

  const joinedCount = twoNamesOnOneOffice.filter((f) => f.joinedTitle).length;
  return {
    state: input.state,
    twoNamesOnOneOffice,
    oneNameOnTwoOffices,
    counts: {
      alarm_two_names_one_office: twoNamesOnOneOffice.length,
      alarm_two_names_one_office_joined: joinedCount,
      alarm_one_name_two_offices: oneNameOnTwoOffices.length,
    },
  };
}

/**
 * Formats a concise, deterministic, zero-PII summary string for the stage run report (`checks`),
 * capped at 2,000 characters.
 */
export function formatRosterAlarmsDetail(report: RosterAlarmsReport): string {
  const parts: string[] = [
    `state=${report.state}`,
    `two_names_one_office=${String(report.counts.alarm_two_names_one_office)}`,
    `joined_two_names=${String(report.counts.alarm_two_names_one_office_joined)}`,
    `one_name_two_offices=${String(report.counts.alarm_one_name_two_offices)}`,
  ];
  if (report.twoNamesOnOneOffice.length > 0) {
    const items = report.twoNamesOnOneOffice.map((f) => {
      const tag = f.joinedTitle ? 'joined:' : '';
      return `${f.officeKey}[${tag}${f.sources.join('+')}]`;
    });
    parts.push(`two_names_offices=${items.join(',')}`);
  }
  if (report.oneNameOnTwoOffices.length > 0) {
    const items = report.oneNameOnTwoOffices.map((f) => f.officeKeys.join('+'));
    parts.push(`one_name_offices=${items.join(',')}`);
  }
  return parts.join(' ').slice(0, 2000);
}
