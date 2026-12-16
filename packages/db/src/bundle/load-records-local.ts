import { ISSUE_IDS } from '@citizenrun/shared';
import type { RecordsLoadFileName } from '@citizenrun/shared/kinds';
import { measureSlug, parseFamilyKey } from '@citizenrun/shared/record';

// L-record-keys' local forms (12a section 1.3): a local body `legistar:<client>`, whatever source
// reads it, its matters `legistar:<client>:<matter id>` and event items
// `legistar:<client>:<event item id>` with the id as decimal digits ("Local ids"), and a matter's
// version `<measure key>@<version code>` with a text hash or `title`, a local source having no
// version code. The L-record-keys parsers read the Congress and state forms only, so the records
// loader reads a key with a local body, matter or event item in it here, by the same composition
// the builders use. The rest of such a key (a person key, an issue, a family) is checked as the
// builders check it; the row schema has already bounded the key and the person key.

const CLIENT = '[a-z0-9]+(?:-[a-z0-9]+)*';
const LOCAL_BODY_KEY = new RegExp(`^legistar:${CLIENT}$`);
/** A local matter or event item: the pipeline's ids are 1 to 15 decimal digits. */
const LOCAL_ITEM_KEY = new RegExp(`^legistar:${CLIENT}:[0-9]{1,15}$`);
const LOCAL_VERSION_CODE = /^(?:t[0-9a-f]{12}|title)$/;
const ISSUES: ReadonlySet<string> = new Set(ISSUE_IDS);

type Row = Record<string, unknown>;

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

/** `<matter key>@<version code>` of a local matter. */
function isLocalVersionKey(key: string): boolean {
  const at = key.indexOf('@');
  return (
    at > 0 && LOCAL_ITEM_KEY.test(key.slice(0, at)) && LOCAL_VERSION_CODE.test(key.slice(at + 1))
  );
}

/** `<head>|<person key>`, the form of a member vote, a body member and a sponsor. */
function isPersonKeyOf(key: string, head: string, personKey: string): boolean {
  return personKey !== '' && key === `${head}|${personKey}`;
}

/** The slug L-record-keys gives the measure; false when it cannot be built. */
function slugMatches(row: Row, key: string): boolean {
  try {
    return row.slug === measureSlug(str(row.scope), str(row.session), str(row.identifier), key);
  } catch {
    return false;
  }
}

/**
 * True when the row's source_key is the key L-record-keys builds from its fields and a local body,
 * matter or event item is in it. False for every other row, so a Congress or state row is read by
 * the L-record-keys parsers alone. A claim on a local body is never true here: records_gate_07
 * refuses it, and its evidence is read with the chamber parsers.
 */
export function localRecordsKeyMatches(file: RecordsLoadFileName, row: Row): boolean {
  const key = str(row.source_key);
  switch (file) {
    case 'record_bodies':
      return LOCAL_BODY_KEY.test(key);
    case 'measures':
      return LOCAL_ITEM_KEY.test(key) && slugMatches(row, key);
    case 'measure_versions': {
      const measureKey = str(row.measure_key);
      const code = str(row.version_code);
      return (
        LOCAL_ITEM_KEY.test(measureKey) &&
        LOCAL_VERSION_CODE.test(code) &&
        key === `${measureKey}@${code}`
      );
    }
    case 'measure_labels': {
      const versionKey = str(row.version_key);
      const issueId = str(row.issue_id);
      const familyId = typeof row.family_id === 'string' ? row.family_id : null;
      return (
        isLocalVersionKey(versionKey) &&
        ISSUES.has(issueId) &&
        (familyId === null || parseFamilyKey(familyId)?.issueId === issueId) &&
        key === `${versionKey}|${issueId}|${familyId ?? ''}`
      );
    }
    case 'measure_sponsors':
      return (
        LOCAL_ITEM_KEY.test(str(row.measure_key)) &&
        isPersonKeyOf(key, str(row.measure_key), str(row.person_key))
      );
    case 'roll_calls':
      return LOCAL_ITEM_KEY.test(key);
    case 'member_votes':
      return (
        LOCAL_ITEM_KEY.test(str(row.roll_call_key)) &&
        isPersonKeyOf(key, str(row.roll_call_key), str(row.person_key))
      );
    case 'record_body_members':
      return (
        LOCAL_BODY_KEY.test(str(row.body_key)) &&
        isPersonKeyOf(key, str(row.body_key), str(row.person_key))
      );
    case 'member_attendance':
      // The period key's form is the row schema's member_attendance_key_check.
      return (
        LOCAL_BODY_KEY.test(str(row.body_key)) &&
        str(row.person_key) !== '' &&
        str(row.period_key) !== '' &&
        key === `${str(row.body_key)}|${str(row.person_key)}|${str(row.period_key)}`
      );
    case 'issue_families':
    case 'position_claims':
    case 'person_quotes':
    case 'label_changes':
    case 'override_resolutions':
    case 'record_report_resolutions':
    case 'person_documents':
    case 'executive_actions':
    case 'record_committees':
    case 'committee_seats':
    case 'executive_action_labels':
      // Their keys name no local body, matter or event item, or their checks already read one as
      // given (a label change's subject, an executive action's matter).
      return false;
  }
}
