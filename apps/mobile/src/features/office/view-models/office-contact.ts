import { contactTargetOf } from '@/lib/contact-target';
import {
  CONTACT_CONFIRMED_DAYS,
  CONTACT_KINDS,
  contactDeskName,
  daysUntil,
  formatUsPhone,
  isMainContactDesk,
  officeHoursLines,
  parseSafeUrl,
  SOURCE_URL_MAX,
} from '@citizenrun/shared';
import type { ContactKind, ContactPointView, OfficeDetail } from '@citizenrun/shared';

import type { OfficeContact, OfficeContactEntry } from './office.types';

// The office page's contact block (D-1125), as raw values: the components write its words.

/** What the entry says, a line each, and where it leads. */
function drawn(
  point: ContactPointView,
): Pick<OfficeContactEntry, 'lines' | 'target' | 'href' | 'host'> {
  const text = { lines: [point.value], target: contactTargetOf(point), href: null, host: null };
  switch (point.kind) {
    case 'phone':
      return { ...text, lines: [formatUsPhone(point.value) ?? point.value] };
    case 'office_mailbox':
    case 'postal_address':
      return text;
    case 'hours':
      return { ...text, lines: officeHoursLines(point.value) };
    case 'social_account':
    case 'meeting_link':
    case 'contact_page': {
      const link = parseSafeUrl(point.value, SOURCE_URL_MAX);
      return { ...text, lines: [], href: link?.url ?? null, host: link?.domain ?? null };
    }
  }
}

function entryOf(point: ContactPointView, now: Date): OfficeContactEntry | null {
  const parts = drawn(point);
  const source = parseSafeUrl(point.sourceUrl, SOURCE_URL_MAX);
  // Nothing is shown that has no source or nothing to read or open.
  if (source === null || (parts.lines.length === 0 && parts.href === null)) {
    return null;
  }
  return {
    key: `${point.ownerKind}:${point.kind}:${point.value}`,
    owner: point.ownerKind,
    desk: contactDeskName(point.desk),
    // An older API sends no such key.
    alsoElections: (point as Partial<ContactPointView>).alsoElections ?? false,
    mainLine: isMainContactDesk(point.desk),
    ...parts,
    sourceUrl: source.url,
    sourceHost: source.domain,
    checkedOn: point.checkedOn,
    confirmed: daysUntil(point.checkedOn, null, now) >= -CONTACT_CONFIRMED_DAYS,
  };
}

/**
 * The contact points of the office page by kind, each kind's nearest owner first. Null draws no block:
 * the answer has none to give (a judge, a prosecutor) or came from an older server or its cache. No
 * groups means none is known, which the block says once. `now` tells the ones checked long ago.
 */
export function officeContactOf(
  office: Partial<Pick<OfficeDetail, 'contactPoints'>>,
  now: Date,
): OfficeContact | null {
  const points = office.contactPoints ?? null;
  if (points === null) {
    return null;
  }
  const groupOf = (kind: ContactKind): OfficeContact['groups'][number] => ({
    kind,
    entries: points
      .filter((point) => point.kind === kind)
      .map((point) => entryOf(point, now))
      .filter((entry) => entry !== null),
  });
  return { groups: CONTACT_KINDS.map(groupOf).filter((group) => group.entries.length > 0) };
}
