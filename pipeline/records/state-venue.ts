// Open States attaches some committee reports to the parent chamber with a
// procedure of "passage". Keep the ingest intact and identify the venue before
// computing chamber service or selecting factual votes. A small roll by itself
// is never proof of a committee, a vacancy or an individual absence.
import type { RecordsRollCallRow } from './rows.ts';

type Motion = Pick<
  RecordsRollCallRow,
  | 'body_key'
  | 'motion_text'
  | 'procedure'
  | 'kind'
  | 'yes_count'
  | 'no_count'
  | 'source_url'
  | 'cross_check'
>;
type Decision = 'committee' | 'scope-review' | 'no-hold';

// Apply these capacity screens only to the mixed feeds examined below. They
// govern review, never membership. Revisit on a change of apportionment.
const capacity = new Map([
  // https://njleg.state.nj.us/our-legislature
  ['nj-house', 80],
  ['nj-senate', 40],
  // https://www.rilegislature.gov/pressrelease/PDF_Docs/HowABillEnglish.pdf
  ['ri-house', 75],
  ['ri-senate', 38],
  // https://sdlegislature.gov/Statutes/2-2-44
  ['sd-house', 70],
  ['sd-senate', 35],
  // https://www.capitol.tn.gov/about/
  ['tn-house', 99],
  ['tn-senate', 33],
  // https://www.nysenate.gov/senators-committees
  ['ny-senate', 63],
  // https://house.mo.gov/billtracking/info/howbill.htm
  ['mo-house', 163],
  // https://www.oksenate.gov/senate-overview
  ['ok-senate', 48],
]);

export function stateVenue(r: Motion): Decision {
  if (r.cross_check !== 'openstates') return 'no-hold';
  if (r.kind === 'committee' || r.procedure.some((p) => /^committee(?:-|$)/i.test(p)))
    return 'committee';
  const b = r.body_key;
  const motion = r.motion_text.trim();
  const at = (host: string) => r.source_url.startsWith('https://' + host + '/');
  if (
    ((b === 'pa-house' || b === 'pa-senate') &&
      at('www.palegis.us') &&
      /^Committee vote \(/u.test(motion)) ||
    ((b === 'nj-house' || b === 'nj-senate') &&
      at('www.njleg.state.nj.us') &&
      /^Reported (?:favorably )?out of (?:Senate |Assembly )?committee\b/u.test(motion)) ||
    ((b === 'tn-house' || b === 'tn-senate') &&
      at('wapp.capitol.tn.gov') &&
      /^(?:HOUSE|SENATE) [^:]{1,160}\b(?:SUB)?COMMITTEE:/u.test(motion)) ||
    ((b === 'ok-house' || b === 'ok-senate') &&
      at('www.oklegislature.gov') &&
      /^[^:]{1,180}\b(?:Sub)?Committee: Do Pass\b/iu.test(motion)) ||
    ((b === 'va-house' || b === 'va-senate') &&
      at('lis.virginia.gov') &&
      /^Subcommittee recommends\b/u.test(motion))
  )
    return 'committee';

  if (r.kind !== 'unknown') return 'no-hold';
  const members = capacity.get(b);
  const tally = r.yes_count + r.no_count;
  // Keep questionable rolls in the upstream denominator. They may be real
  // chamber votes, but cannot be attributed to the full chamber yet.
  if (members && (tally > members || tally * 2 < members)) return 'scope-review';
  if (b === 'ny-senate' && !/^Floor Vote(?: - Version: [A-Z]+)?$/u.test(motion))
    return 'scope-review';
  if (b === 'mo-house' && /\bReported Do Pass\b/iu.test(motion)) return 'scope-review';
  if ((b === 'tn-house' || b === 'tn-senate') && !/^FLOOR VOTE:/u.test(motion))
    return 'scope-review';
  return 'no-hold';
}
