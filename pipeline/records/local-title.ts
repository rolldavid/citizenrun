// Readability guard for local council and board measure titles.
// Holds votes whose title tells a reader nothing about what was decided: empty strings, bare item
// or ordinance numbers, raw file names, consent-agenda headers, and generic procedural stubs. Pure.

export type UnreadableLocalTitleReason =
  'empty' | 'bare_number' | 'file_name' | 'consent_agenda' | 'procedural_stub';

const EMPTY_PLACEHOLDER = /^(?:n\/a|na|none|null|tbd|unknown|untitled|no title|-+|_+|\.+)$/iu;

const FILE_EXTENSION =
  /\.(?:pdf|docx?|xlsx?|pptx?|csv|txt|rtf|html?|xml|json|zip|png|jpe?g|tiff?|gif|mp[34]|wav)$/iu;

const FILE_PATH = /^(?:[a-z]:\\|\/(?:[\w.-]+\/)+)[\w .()-]+$/iu;

const CONSENT_AGENDA =
  /^(?:(?:motion\s+to\s+)?(?:approv(?:e|al\s+of)|adopt(?:ion\s+of)?|accept(?:ance\s+of)?|consider(?:ation\s+of)?|ratify|pass)\s+)?(?:the\s+)?(?:general\s+|regular\s+)?consent(?:\s+(?:agenda|calendar|docket|items?|list|package|motions?))?(?:\s*(?:[-:#,.]\s*|\s+items?\s*)?(?:[a-z0-9]+(?:\s*(?:-|to|through|&|,)\s*[a-z0-9]+)*)?)?\.?$/iu;

// Bare numbers, item identifiers, bill/ordinance/resolution numbers with no subject words.
const BARE_NUMBER =
  /^(?:(?:agenda\s+|consent\s+|action\s+|council\s+|board\s+)?(?:item|file|matter|case|docket|ordinance|ord|resolution|res|bill|motion|measure|article|section|sec|proposal|id|no|num|number|tmp|cb|ab|sb|hb|ob|rb|r|o|c|m|b|a)\b\.?\s*#?\s*)*(?:#\s*)?(?:[ivxlcdm]+(?:\.[a-z0-9]+)*|\d+[a-z]?(?:[./-][a-z0-9]+)*|[a-z]{1,4}[-./]\d+[a-z]?(?:[./-][a-z0-9]+)*)\.?$/iu;

const PROCEDURAL_STUB =
  /^(?:(?:motion\s+to\s+)?(?:(?:reading\s+and\s+)?(?:approv(?:e|al\s+of)|adopt(?:ion\s+of)?|accept(?:ance\s+of)?|amend(?:ment\s+of)?)\s+(?:the\s+)?)?(?:(?:regular|special|workshop|work\s+session|organizational|annual|board|council|meeting)\s+)*(?:minutes|agenda)(?:\s+(?:of|for|from)\s+(?:the\s+)?(?:[a-z0-9,./ -]{1,60}))?|(?:motion\s+to\s+)?(?:adjourn(?:ment)?|recess|call\s+to\s+order|roll\s+call|quorum|invocation|pledge(?:\s+of\s+allegiance)?|closed\s+session|executive\s+session|enter\s+(?:into\s+)?(?:closed|executive)\s+session|return\s+from\s+(?:closed|executive)\s+session|public\s+comments?|public\s+input|citizens?\s+to\s+be\s+heard|audience\s+participation|new\s+business|old\s+business|unfinished\s+business|other\s+business|miscellaneous|announcements?|reports?|excused\s+absences?|excuse\s+absen(?:t|ce)s?))\.?$/iu;

/**
 * Returns why a local measure title is unreadable and must be held back, or `null` when it carries
 * a readable description for voters.
 */
export function unreadableLocalTitleReason(
  title: string | null | undefined,
): UnreadableLocalTitleReason | null {
  if (title === null || title === undefined) return 'empty';
  const cleaned = title.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (cleaned === '' || !/[\p{L}\p{N}]/u.test(cleaned) || EMPTY_PLACEHOLDER.test(cleaned)) {
    return 'empty';
  }
  if (FILE_EXTENSION.test(cleaned) || FILE_PATH.test(cleaned)) {
    return 'file_name';
  }
  if (CONSENT_AGENDA.test(cleaned)) {
    return 'consent_agenda';
  }
  if (BARE_NUMBER.test(cleaned)) {
    return 'bare_number';
  }
  if (PROCEDURAL_STUB.test(cleaned)) {
    return 'procedural_stub';
  }
  return null;
}

/** True when a local measure title is readable and eligible to appear on a member's page. */
export function isReadableLocalTitle(title: string | null | undefined): boolean {
  return unreadableLocalTitleReason(title) === null;
}
