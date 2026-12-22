// The motion stays unknown. Match the supplied measure and the chamber's exact
// receipt shape. Count reconciliation and service dates are checked by the caller.
import type { RecordsMeasureRow, RecordsRollCallRow } from './rows.ts';

type Measure = Pick<
  RecordsMeasureRow,
  'source_key' | 'scope' | 'session' | 'measure_type' | 'identifier' | 'source_url'
>;

function virginia(r: RecordsRollCallRow, m: Measure): string | null {
  if (
    r.body_key === 'va-senate' &&
    r.session === '2026' &&
    r.vote_date.startsWith('2026-') &&
    r.passed &&
    r.yes_count + r.no_count === 40 &&
    !r.present_count &&
    !r.not_voting_count &&
    /^Passage {1,2}R$/.test(r.motion_text) &&
    /^(?:HB|SB) [1-9]\d{0,4}$/.test(m.identifier)
  ) {
    const id = m.identifier.replace(' ', '');
    const ref = /\/(SV[1-9]\d*)$/.exec(r.source_url)?.[1];
    return ref &&
      r.source_url === 'https://lis.virginia.gov/vote-details/' + id + '/20261/' + ref &&
      m.source_url === 'https://lis.virginia.gov/bill-details/20261/' + id
      ? r.source_url
      : null;
  }
  const motion =
    /^(?:Read third time and passed|Passed) (House|Senate) {1,2}\((\d+)-Y (\d+)-N\)$/.exec(
      r.motion_text,
    );
  if (
    !motion ||
    motion[1]?.toLowerCase() !== r.body_key.slice(3) ||
    Number(motion[2]) !== r.yes_count ||
    Number(motion[3]) !== r.no_count ||
    !r.passed ||
    !/^(?:HB|SB) [1-9]\d{0,4}$/.test(m.identifier) ||
    !/^202[56]$/.test(r.session) ||
    !r.vote_date.startsWith(r.session + '-')
  )
    return null;

  // The upstream vote URL has a literal "None" identifier. LIS supplies
  // individual vote links in the bill history under the matching session.
  const bill = m.identifier.replace(' ', '');
  const session = r.session + '1';
  const root = 'https://lis.virginia.gov/';
  return r.source_url === root + 'vote-details/' + bill + '/' + session + '/None' &&
    m.source_url === root + 'bill-details/' + session + '/' + bill
    ? m.source_url
    : null;
}

export function floorReceipt(r: RecordsRollCallRow, m: Measure | undefined): string | null {
  if (
    !m ||
    r.kind !== 'unknown' ||
    r.cross_check !== 'openstates' ||
    r.tally_only ||
    r.measure_type !== 'bill' ||
    m.measure_type !== 'bill' ||
    !m.source_url ||
    m.source_key !== r.measure_key ||
    r.session !== m.session ||
    r.question !== r.motion_text
  )
    return null;
  if (r.body_key === 'dc-legislature' && m.scope === 'DC') {
    // The Council bulk download is a whole period. LIMS exposes the vote
    // history, including the consent calendar, on the individual bill page.
    if (
      r.procedure.length !== 1 ||
      r.procedure[0] !== 'reading-3' ||
      !/^Final Reading(?:, CC)?$/.test(r.motion_text) ||
      r.session !== '26' ||
      !/^202[56]-/.test(r.vote_date) ||
      !/^B 26-\d{4}$/.test(m.identifier) ||
      r.source_url !== 'https://lims.dccouncil.gov/api/v2/PublicData/BulkData/1/26' ||
      m.source_url !== r.source_url
    )
      return null;
    return 'https://lims.dccouncil.gov/Legislation/' + m.identifier.replace(' ', '');
  }
  if (r.procedure.length !== 0) return null;
  if ((r.body_key === 'va-house' || r.body_key === 'va-senate') && m.scope === 'VA')
    return virginia(r, m);
  if (
    r.body_key === 'mt-house' &&
    m.scope === 'MT' &&
    r.session === '2025' &&
    r.motion_text === 'Do Pass' &&
    /^https:\/\/bills\.legmt\.gov\/#\/laws\/bill\/2\/LC\d{4}\?open_tab=sum$/.test(r.source_url) &&
    m.source_url === r.source_url
  )
    return r.source_url;

  if (
    r.body_key !== 'wa-senate' ||
    m.scope !== 'WA' ||
    r.session !== '2025-2026' ||
    !/^(?:3rd Reading & )?Final Passage(?: as Amended by the (?:House|Senate))? \(#[1-9]\d*\)$/.test(
      r.motion_text,
    )
  )
    return null;
  const number = /^(?:HB|SB) (\d{4})$/.exec(m.identifier)?.[1];
  return number &&
    r.source_url ===
      'https://wslwebservices.leg.wa.gov/legislationservice.asmx/GetRollCalls?billNumber=' +
        number +
        '&biennium=2025-26'
    ? r.source_url
    : null;
}
