import { addDays } from '@citizenrun/rules';
import { OH_COMMON_PLEAS_CYCLE_YEARS } from '@citizenrun/rules/states/oh/cycle-data';
import { nameKey, type BOffice, type BJurisdiction } from '@citizenrun/shared';
import { evaluateLocalTermHold, resolveDirectoryCheck } from './roster-retention.ts';
import {
  OH_COURTS,
  ohCodeTermEnd,
  ohCourtHoldPeriod,
  ohJudge,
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

function verified(row: DirectoryHolder, day: string) {
  const fact = ohJudge(row.unit_name, row.office_title ?? '', row.role ?? '', row.name ?? '', day);
  const p = fact?.holder;
  if (
    !p ||
    row.unit_kind !== 'county' ||
    row.source_url !== fact.sourceUrl ||
    row.quote !== fact.quote ||
    row.read_on !== day ||
    row.first !== p.first ||
    row.middle !== p.middle ||
    row.last !== p.last ||
    row.suffix !== p.suffix ||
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
  )
    return null;
  return nameKey(p.first, p.last);
}

// The directory separates Common Pleas, Juvenile, Domestic Relations and Probate.
// Never split Probate/Juvenile, Family Court or a combined division across offices.
function target(r: OfficeRefRow, input: Input, counties: Map<string, string>) {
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
    return {
      court: ordinal + ' District Court of Appeals',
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
  const local = (name: string, code: RegExp) => ({ court: name, code, counties: [county] });
  const template = r.template_key ?? '';
  if (
    r.schedule === 'oh_municipal_general' &&
    r.track_set === 'oh_nonpartisan' &&
    /^(?:county-)?municipal-court-judge-/.test(template) &&
    o.title.endsWith(' Municipal Court Judge')
  ) {
    return local(
      o.title.slice(0, -6).replace(/ County Municipal Court$/, ' Co. Municipal Court'),
      /^MC$/,
    );
  }
  if (
    r.schedule === 'oh_court_county' &&
    r.track_set === 'oh_nonpartisan' &&
    template.startsWith('county-court-judge-') &&
    o.title === county + ' County Court Judge'
  )
    return local(county + ' Court', /^CC$/);
  if (r.schedule !== 'oh_judicial' || r.track_set !== 'oh_judicial') return null;
  const title = county + ' Court of Common Pleas';
  if (/^common-pleas-(?:general-)?judge-/.test(template)) {
    if (o.title === title + ' Judge') return local(base + ' Common Pleas Court', /^CP[1-5]$/);
    if (o.title === title + ', General Division Judge')
      return local(base + ' Common Pleas Court', /^CP1$/);
  }
  if (/^probate-judge(?:-|$)/.test(template) && o.title === title + ', Probate Division Judge')
    return local(base + ' Probate Court', /^P1$/);
  if (
    template.startsWith('common-pleas-domestic-relations-judge-') &&
    o.title === title + ', Domestic Relations Division Judge'
  )
    return local(base + ' Domestic Relations Court', /^DR1$/);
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

  if (code === 'P1') {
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

  if (/^(?:CP[1-5]|DR1|J1)$/.test(code)) {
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
  const byCourt = new Map<string, DirectoryHolder[]>(),
    seen = new Set<string>(),
    bad = new Set<string>();
  for (const row of payload.rows) {
    if (row.directory !== key || !row.office_title) continue;
    const codeTermEnd = ohCodeTermEnd(row.role ?? '');
    if (
      codeTermEnd !== null &&
      day <= codeTermEnd &&
      evaluateLocalTermHold(codeTermEnd, today).status === 'expired'
    )
      continue;
    const id = verified(row, day);
    if (!id) bad.add(row.office_title);
    else if (seen.has(id)) return [];
    else seen.add(id);
    const group = byCourt.get(row.office_title) ?? [];
    group.push(row);
    byCourt.set(row.office_title, group);
  }
  const targets = input.refs.flatMap((r) => {
    const t = target(r, input, counties);
    return t ? [{ r, t }] : [];
  });
  const out: RosterHolding[] = [];
  for (const { r, t } of targets) {
    const group = byCourt.get(t.court);
    if (
      !group ||
      group.length !== r.seats ||
      bad.has(t.court) ||
      input.blocked.has(r.slug) ||
      targets.filter((x) => x.t.court === t.court || x.r.slug === r.slug).length !== 1 ||
      !group.every((row) => t.code.test(row.role ?? '') && t.counties.includes(row.unit_name))
    )
      continue;
    const termEnd = ohOfficeTermEnd(r, group[0]?.role ?? '');
    const hold = evaluateLocalTermHold(termEnd, today);
    const priorCourt = priorSeenByCourt.get(t.court);
    for (const row of group) {
      if (!row.name) continue;
      const id = nameKey(row.first, row.last);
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
