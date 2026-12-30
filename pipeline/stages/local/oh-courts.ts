import { addDays } from '@citizenrun/rules';
import { OH_COMMON_PLEAS_CYCLE_YEARS } from '@citizenrun/rules/states/oh/cycle-data';
import { nameKey, type BOffice, type BJurisdiction } from '@citizenrun/shared';
import { evaluateLocalTermHold, resolveDirectoryCheck } from './roster-retention.ts';
import {
  OH_COURTS,
  ohCodeTermEnd,
  ohCourtHoldPeriod,
  ohJudge,
  ohVacant,
} from '../../sources/state-local-rosters/oh-courts.ts';
import { termStartDate } from '../../templates/term-start.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from './state.ts';

type Input = {
  read: RosterRead<StoredDirectories>;
  now: Date;
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<string, BOffice>;
  units: readonly BJurisdiction[];
  areas: readonly { id: string; name: string; counties: readonly string[] }[];
  blocked: ReadonlySet<string>;
  /** Earlier stored Ohio court directory rows used to distinguish newly seated names from pre-turnover incumbents. */
  priorRows?: readonly DirectoryHolder[];
};

function hasNoUnexpectedFields(row: DirectoryHolder): boolean {
  return !(
    row.term_start ||
    row.term_end ||
    row.term_years ||
    row.as_of ||
    row.saved_at ||
    row.roster_party ||
    row.body_name ||
    row.body_page ||
    row.body_size ||
    row.seat ||
    row.council_term ||
    row.unit_site ||
    row.meeting_schedule
  );
}

function verifiedVacant(row: DirectoryHolder, day: string): boolean {
  if (row.vacant !== true || row.name !== null || row.first !== null || row.last !== null) {
    return false;
  }
  const rawVacant = row.quote.split(' … ')[0] ?? '';
  const fact = ohVacant(row.unit_name, row.office_title ?? '', row.role ?? '', rawVacant, day);
  return (
    fact !== null &&
    row.unit_kind === 'county' &&
    row.source_url === fact.sourceUrl &&
    row.quote === fact.quote &&
    row.read_on === day &&
    row.middle === null &&
    row.suffix === null &&
    hasNoUnexpectedFields(row)
  );
}

function verified(row: DirectoryHolder, day: string) {
  const fact = ohJudge(row.unit_name, row.office_title ?? '', row.role ?? '', row.name ?? '', day);
  const p = fact?.holder;
  if (
    !p ||
    row.vacant === true ||
    row.unit_kind !== 'county' ||
    row.source_url !== fact.sourceUrl ||
    row.quote !== fact.quote ||
    row.read_on !== day ||
    row.first !== p.first ||
    row.middle !== p.middle ||
    row.last !== p.last ||
    row.suffix !== p.suffix ||
    !hasNoUnexpectedFields(row)
  )
    return null;
  return nameKey(p.first, p.last);
}

type OhCourtTarget = {
  readonly court: string;
  readonly matchesCourt: (officeTitle: string) => boolean;
  readonly code: RegExp;
  readonly counties: readonly string[];
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

// Combined divisions (P2 Probate/Juvenile, DR2 Domestic Relations/Juvenile, P3 Family Court)
// each map to ONE combined office; never split a combined division across two offices.
function target(
  r: OfficeRefRow,
  input: Input,
  counties: Map<string, string>,
): OhCourtTarget | null {
  const o = input.records.get(r.slug);
  if (
    !o ||
    o.placeholder ||
    o.slug !== r.slug ||
    o.source_key !== r.slug ||
    o.jurisdiction_key !== r.jurisdiction_key ||
    o.district_key !== r.district_key ||
    o.office_type_id !== r.office_type_id ||
    o.partisan !== r.partisan ||
    o.term_years !== 6 ||
    r.term_years !== 6 ||
    r.seats < 1 ||
    o.seats !== r.seats ||
    o.body_size !== r.body_size ||
    r.body_size !== r.seats ||
    r.template_seats !== r.seats ||
    r.stagger_group !== null ||
    r.party !== null ||
    r.origin !== 's04-expand'
  )
    return null;

  if (r.office_type_id === 'state-appellate-judge') {
    const ordinal = /^Judge of the ([A-Z][a-z]+) District Court of Appeals$/.exec(o.title)?.[1];
    if (
      !ordinal ||
      r.jurisdiction_kind !== 'state' ||
      r.jurisdiction_key !== 'state:OH' ||
      r.partisan !== true ||
      r.schedule !== 'oh_judicial' ||
      r.track_set !== 'oh_court_appeals' ||
      r.template_key !== ordinal.toLowerCase() + '-district-court-of-appeals-judge'
    )
      return null;
    const id = ordinal.toLowerCase() + '-appellate-district',
      areas = input.areas.filter((a) => a.id === id);
    const area = areas[0];
    if (
      !area ||
      areas.length !== 1 ||
      r.district_key !== 'county_union:OH:' + id ||
      area.name !== ordinal + ' Appellate District'
    )
      return null;
    const courtName = ordinal + ' District Court of Appeals';
    return {
      court: courtName,
      matchesCourt: (officeTitle) => officeTitle === courtName,
      code: /^CA$/,
      counties: area.counties.map((f) => counties.get(f)).filter((c): c is string => !!c),
    };
  }
  if (r.office_type_id !== 'trial-judge' || r.partisan !== false || !r.county_geoid) return null;
  const county = counties.get(r.county_geoid);
  if (
    !county ||
    r.jurisdiction_kind !== 'county' ||
    r.district_key !== 'tiger:county:' + r.county_geoid
  )
    return null;
  const unit = input.units.filter((u) => u.source_key === r.jurisdiction_key);
  if (
    unit.length !== 1 ||
    unit[0]?.name !== county ||
    unit[0].kind !== 'county' ||
    unit[0].state !== 'OH' ||
    !unit[0].census_active
  )
    return null;
  const base = county.replace(/ County$/, ' Co.');
  const local = (
    name: string,
    code: RegExp,
    matcher?: (officeTitle: string) => boolean,
  ): OhCourtTarget => ({
    court: name,
    matchesCourt: matcher ?? ((officeTitle) => officeTitle === name),
    code,
    counties: [county],
  });
  const template = r.template_key ?? '';
  if (
    r.schedule === 'oh_municipal_general' &&
    r.track_set === 'oh_nonpartisan' &&
    /^(?:county-)?municipal-court-judge-/.test(template) &&
    o.title.endsWith(' Municipal Court Judge')
  ) {
    const mcBase = o.title.slice(0, -6).replace(/ County Municipal Court$/, ' Co. Municipal Court');
    const mcFull = o.title.slice(0, -6);
    const mcRe = new RegExp(
      `^(?:${escapeRegExp(mcBase)}|${escapeRegExp(mcFull)})(?:\\s*[-–—,]\\s*[A-Za-z0-9 #&/.-]+)?$`,
      'u',
    );
    return local(mcBase, /^MC$/, (officeTitle) => mcRe.test(officeTitle));
  }
  if (
    r.schedule === 'oh_court_county' &&
    r.track_set === 'oh_nonpartisan' &&
    template.startsWith('county-court-judge-') &&
    o.title === county + ' County Court Judge'
  ) {
    const ccRe = new RegExp(
      `^(?:${escapeRegExp(county)}|${escapeRegExp(base)})\\s+(?:County\\s+)?(?:Court(?:\\s*#\\d+)?|Area\\s*#?\\d+(?:\\s+Court)?)(?:\\s*[-–—,]\\s*[A-Za-z0-9 #&/.-]+)?$`,
      'u',
    );
    return local(county + ' Court', /^CC$/, (officeTitle) => ccRe.test(officeTitle));
  }
  if (r.schedule !== 'oh_judicial' || r.track_set !== 'oh_judicial') return null;
  const title = county + ' Court of Common Pleas';
  if (/^common-pleas-(?:general-)?judge-/.test(template)) {
    if (o.title === title + ' Judge') return local(base + ' Common Pleas Court', /^CP[1-5]$/);
    if (o.title === title + ', General Division Judge')
      return local(base + ' Common Pleas Court', /^CP1$/);
  }
  if (/^probate-judge(?:-|$)/.test(template) && o.title === title + ', Probate Division Judge') {
    const probateNames = new Set([
      base + ' Probate Court',
      base + ' Probate/Juvenile Court',
      base + ' Probate & Juvenile Court',
      base + ' Probate and Juvenile Court',
      base + ' Juvenile/Probate Court',
      base + ' Juvenile & Probate Court',
    ]);
    return local(base + ' Probate Court', /^P[12]$/, (officeTitle) =>
      probateNames.has(officeTitle),
    );
  }
  if (
    template.startsWith('common-pleas-domestic-relations-judge-') &&
    o.title === title + ', Domestic Relations Division Judge'
  ) {
    const drNames = new Set([
      base + ' Domestic Relations Court',
      base + ' Domestic Relations/Juvenile Court',
      base + ' Domestic Relations & Juvenile Court',
      base + ' Domestic Relations and Juvenile Court',
      base + ' Dom. Rel./Juvenile Court',
    ]);
    return local(base + ' Domestic Relations Court', /^DR[12]$/, (officeTitle) =>
      drNames.has(officeTitle),
    );
  }
  if (
    (template.startsWith('common-pleas-family-court-judge-') &&
      o.title === title + ', Family Court Division Judge') ||
    (template.startsWith('common-pleas-domestic-relations-juvenile-probate-judge-') &&
      o.title === title + ', Domestic Relations-Juvenile-Probate Division Judge')
  ) {
    const familyNames = new Set([
      base + ' Family Court',
      base + ' Common Pleas Court - Family Court',
      base + ' Domestic Relations/Juvenile/Probate Court',
      base + ' Domestic Relations-Juvenile-Probate Court',
      base + ' Probate/Juvenile/Domestic Relations Court',
    ]);
    return local(base + ' Family Court', /^P3$/, (officeTitle) => familyNames.has(officeTitle));
  }
  if (
    /^common-pleas-juvenile-(?:court-)?judge-/.test(template) &&
    [title + ', Juvenile Division Judge', title + ', Juvenile Court Division Judge'].includes(
      o.title,
    )
  )
    return local(base + ' Juvenile Court', /^J1$/);
  return null;
}

/**
 * Resolves the statutory term-end date (`YYYY-MM-DD`, the day before the successor's
 * term begins) for a matched Ohio judicial office, or `null` when the office is
 * mid-term or mixes staggered cycles so it must stay seated without a blanket 2027 hold.
 */
export function ohOfficeTermEnd(r: OfficeRefRow, code: string): string | null {
  if (code === 'CC') return '2028-12-31';
  if (code === 'MC') return '2027-12-31';

  const templateKey = r.template_key ?? '';
  const termEndFor2026 = (fallback: string): string => {
    if (r.term_start !== null && r.term_start !== undefined) {
      return addDays(termStartDate(r.term_start, 2026, { electionDate: '2026-11-03' }), -1);
    }
    return fallback;
  };

  if (code === 'P1' || code === 'P2') {
    if (r.stagger.length > 0 && !r.stagger.every((g) => (2026 - g.first) % g.every === 0)) {
      return null;
    }
    return termEndFor2026('2027-02-08');
  }

  if (code === 'CA') {
    if (r.stagger.length > 0 && r.stagger.every((g) => (2026 - g.first) % g.every === 0)) {
      return termEndFor2026('2027-02-08');
    }
    return null;
  }

  if (/^(?:CP[1-5]|DR[12]|J1|P3)$/.test(code)) {
    const baseKey = templateKey.replace(
      /-(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\d+.*$/,
      '',
    );
    const years =
      OH_COMMON_PLEAS_CYCLE_YEARS.get(`${r.jurisdiction_key}|${templateKey}`) ??
      OH_COMMON_PLEAS_CYCLE_YEARS.get(`${r.jurisdiction_key}|${baseKey}`);
    if (years === undefined || years.length === 0 || !years.every((y) => (2026 - y) % 6 === 0)) {
      return null;
    }
    const defaultEnd =
      baseKey === 'common-pleas-judge-1c' || /(?:^|-)feb9(?:-feb9)?$/u.test(templateKey)
        ? '2027-02-08'
        : '2026-12-31';
    return termEndFor2026(defaultEnd);
  }

  return null;
}

export function ohSeats(input: Input): RosterHolding[] {
  const { read, now } = input,
    { payload } = read,
    key = OH_COURTS.key;
  const check = resolveDirectoryCheck(read, key, now.getTime()),
    today = now.toISOString().slice(0, 10);
  if (
    read.state !== 'OH' ||
    read.source !== 'directories' ||
    check === null ||
    !ohCourtHoldPeriod(check.day) ||
    !ohCourtHoldPeriod(today)
  )
    return [];
  const { at, day } = check;
  const counties = new Map<string, string>();
  const units = new Map(
    input.units
      .filter((u) => u.state === 'OH' && u.kind === 'county' && u.census_active)
      .map((u) => [u.source_key, u.name]),
  );
  for (const r of input.refs) {
    const county = units.get(r.jurisdiction_key);
    if (
      r.jurisdiction_kind !== 'county' ||
      !r.county_geoid ||
      !/^39\d{3}$/.test(r.county_geoid) ||
      !county ||
      r.district_key !== 'tiger:county:' + r.county_geoid
    )
      continue;
    if (counties.has(r.county_geoid) && counties.get(r.county_geoid) !== county) return [];
    counties.set(r.county_geoid, county);
  }
  const priorSeenByCourt = new Map<string, Map<string, string>>();
  for (const row of input.priorRows ?? []) {
    if (row.directory !== key || !row.office_title) continue;
    const id = nameKey(row.first, row.last);
    if (!id) continue;
    let courtSeen = priorSeenByCourt.get(row.office_title);
    if (courtSeen === undefined) {
      courtSeen = new Map<string, string>();
      priorSeenByCourt.set(row.office_title, courtSeen);
    }
    const existing = courtSeen.get(id);
    if (existing === undefined || row.read_on < existing) {
      courtSeen.set(id, row.read_on);
    }
  }

  // First pass: detect cross-court same-name collisions so only the two colliding judges are held,
  // while same-court duplicates mark that court invalid.
  const ohRows = payload.rows.filter((row) => row.directory === key && row.office_title);
  const courtsByJudgeId = new Map<string, Set<string>>();
  const bad = new Set<string>();
  const validRows: DirectoryHolder[] = [];
  for (const row of ohRows) {
    const courtTitle = row.office_title ?? '';
    const codeTermEnd = ohCodeTermEnd(row.role ?? '');
    if (
      codeTermEnd !== null &&
      day <= codeTermEnd &&
      evaluateLocalTermHold(codeTermEnd, today).status === 'expired'
    )
      continue;
    if (row.vacant === true) {
      if (!verifiedVacant(row, day)) {
        bad.add(courtTitle);
        continue;
      }
      validRows.push(row);
      continue;
    }
    const id = verified(row, day);
    if (!id) {
      bad.add(courtTitle);
      continue;
    }
    let courts = courtsByJudgeId.get(id);
    if (courts === undefined) {
      courts = new Set<string>();
      courtsByJudgeId.set(id, courts);
    } else if (courts.has(courtTitle)) {
      bad.add(courtTitle);
      continue;
    }
    courts.add(courtTitle);
    validRows.push(row);
  }
  const collidingIds = new Set<string>();
  for (const [id, courts] of courtsByJudgeId) {
    if (courts.size > 1) collidingIds.add(id);
  }

  const targets = input.refs.flatMap((r) => {
    const t = target(r, input, counties);
    return t ? [{ r, t }] : [];
  });
  const out: RosterHolding[] = [];
  for (const { r, t } of targets) {
    const group = validRows.filter(
      (row) =>
        row.office_title !== null &&
        t.matchesCourt(row.office_title) &&
        t.counties.includes(row.unit_name),
    );
    const hasBadCourt = group.some((row) => row.office_title !== null && bad.has(row.office_title));
    if (
      group.length !== r.seats ||
      hasBadCourt ||
      bad.has(t.court) ||
      input.blocked.has(r.slug) ||
      targets.filter((x) => x.t.court === t.court || x.r.slug === r.slug).length !== 1 ||
      !group.every((row) => t.code.test(row.role ?? '') && t.counties.includes(row.unit_name))
    )
      continue;
    const termEnd = ohOfficeTermEnd(r, group[0]?.role ?? '');
    const hold = evaluateLocalTermHold(termEnd, today);
    for (const row of group) {
      // Leave explicitly vacant seats empty without dropping the seated judges on the court.
      if (row.vacant === true || !row.name) continue;
      const id = nameKey(row.first, row.last);
      // Hold ONLY the colliding judge row on cross-court same-name collisions.
      if (id && collidingIds.has(id)) continue;
      const priorCourt =
        (row.office_title ? priorSeenByCourt.get(row.office_title) : undefined) ??
        priorSeenByCourt.get(t.court);
      const priorSeenOn = id ? priorCourt?.get(id) : undefined;
      const seenBeforeHandover =
        termEnd !== null && priorSeenOn !== undefined && priorSeenOn <= termEnd;
      const firstAppearedAfterStart =
        termEnd !== null &&
        day > termEnd &&
        !seenBeforeHandover &&
        (!check.carried || priorCourt !== undefined);
      const freshAfterHoldWindow =
        termEnd !== null &&
        !check.carried &&
        evaluateLocalTermHold(termEnd, day).status === 'expired';
      let rowTermEndedOn: string | null = null;
      if (hold.status === 'expired') {
        if (!firstAppearedAfterStart && !freshAfterHoldWindow) continue;
      } else if (hold.status === 'held') {
        if (!firstAppearedAfterStart) {
          rowTermEndedOn = hold.termEndedOn;
        }
      }
      const proof = {
        source_url: row.source_url,
        quote: row.quote,
        confidence: 'medium' as const,
        checked_at: at,
      };
      out.push({
        kind: 'directory',
        ...(check.carried ? { carried: true as const } : {}),
        officeKey: r.slug,
        name: row.name,
        first: row.first,
        middle: row.middle,
        last: row.last,
        suffix: row.suffix,
        seatLabel: null,
        since: null,
        termEnd: null,
        ...(rowTermEndedOn !== null ? { termEndedOn: rowTermEndedOn, termEndedProof: proof } : {}),
        sinceProof: null,
        termEndProof: null,
        website: null,
        proof,
      });
    }
  }
  return out;
}
