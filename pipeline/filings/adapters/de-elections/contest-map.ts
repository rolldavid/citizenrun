import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';

const STATE_TYPES = new Map([
  ['u.s. senator', 'us-senate'],
  ['representative in congress', 'us-house'],
  ['attorney general', 'attorney-general'],
  ['auditor of accounts', 'statewide-executive-other'],
  ['state treasurer', 'state-treasurer'],
  ['governor', 'governor'],
  ['lieutenant governor', 'statewide-executive-other'],
  ['insurance commissioner', 'insurance-commissioner'],
]);

function unique(offices: readonly ContestOffice[]): string | null {
  return offices.length === 1 ? (offices[0]?.slug ?? null) : null;
}

function localOffices(ctx: ParseContext, kind: string, name: string): ContestOffice[] {
  const units = ctx.jurisdictions.filter(
    (j) => j.kind === kind && normaliseOfficeText(j.name) === name,
  );
  if (units.length !== 1) return [];
  return ctx.offices.filter((o) => !o.placeholder && o.jurisdictionKey === units[0]?.key);
}

function schoolBoard(row: AllowedFilingRow, ctx: ParseContext): string | null {
  const name = normaliseOfficeText(row.jurisdiction_text ?? '');
  const district =
    name === 'red clay school district' ? 'red clay consolidated school district' : name;
  const boards = localOffices(ctx, 'school_district', district).filter(
    (o) => o.officeTypeId === 'school-board',
  );
  // Most boards are elected district-wide even when nominees must live in a subdistrict.
  if (district !== 'indian river school district') return unique(boards);
  const label = /^(?:nominating )?district (\d+)\*?$/iu.exec(row.district_text ?? '')?.[1];
  return label
    ? unique(boards.filter((o) => normaliseOfficeText(o.title).endsWith(', district ' + label)))
    : null;
}

export function resolveOffice(row: AllowedFilingRow, ctx: ParseContext): string | null {
  if (ctx.state !== 'DE') return null;
  const office = normaliseOfficeText(row.office_text);
  const type = STATE_TYPES.get(office);
  if (type) {
    const district = type === 'us-house' ? 'tiger:cd:1000' : 'tiger:state:10';
    const matches = ctx.offices.filter(
      (o) =>
        !o.placeholder &&
        o.jurisdictionKey === 'state:DE' &&
        o.officeTypeId === type &&
        o.districtKey === district &&
        (type !== 'statewide-executive-other' ||
          normaliseOfficeText(o.title) === office + ' of delaware'),
    );
    // Both Senate classes share a district. Only the class on this ballot can match.
    if (type === 'us-senate') {
      return unique(
        matches.filter((o) =>
          ctx.elections.some(
            (e) =>
              e.officeSlug === o.slug &&
              e.date === row.election_date &&
              (e.kind === 'general' || (e.kind === 'primary' && e.party === row.party)),
          ),
        ),
      );
    }
    return unique(matches);
  }
  const chamber = /^state (senator|representative) district (\d{1,3})$/u.exec(office);
  if (chamber?.[2]) {
    const upper = chamber[1] === 'senator';
    const district = (upper ? 'tiger:sldu:10' : 'tiger:sldl:10') + chamber[2].padStart(3, '0');
    return unique(
      ctx.offices.filter(
        (o) =>
          !o.placeholder &&
          o.jurisdictionKey === 'state:DE' &&
          o.officeTypeId === (upper ? 'state-senate' : 'state-house') &&
          o.districtKey === district,
      ),
    );
  }
  const county = /^(new castle|kent|sussex) county (.+)$/u.exec(office);
  if (county?.[1] && county[2]) {
    const name = county[1] + ' county';
    if (normaliseOfficeText(row.jurisdiction_text ?? '') !== name) return null;
    const title =
      name +
      ' ' +
      county[2]
        .replace(/^council district /u, 'council member, district ')
        .replace(/^levy court (district \d+|at-large)$/u, 'levy court commissioner, $1');
    return unique(
      localOffices(ctx, 'county', name).filter((o) => normaliseOfficeText(o.title) === title),
    );
  }
  if (office.startsWith('city of wilmington ')) {
    const role = office.slice('city of wilmington '.length);
    const label = /^city council district ([1-8])$/u.exec(role)?.[1];
    const title = label
      ? 'city council member, wilmington city district ' + label
      : role.replace('at-large', 'at large') + ', wilmington city';
    return unique(
      localOffices(ctx, 'city', 'wilmington city').filter(
        (o) => normaliseOfficeText(o.title) === title,
      ),
    );
  }
  if (office.startsWith(normaliseOfficeText(row.jurisdiction_text ?? '') + ' board of education')) {
    return schoolBoard(row, ctx);
  }
  return null;
}
