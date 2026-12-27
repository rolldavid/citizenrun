import { usPhoneHref } from '@citizenrun/shared';
import type { ContactPointView } from '@citizenrun/shared';
import { z } from 'zod';

// PM-links (D-1125): what links.openContact dials or writes to. Only contactTargetOf makes one, from a
// contact point of an office's page, and its address stays in here: a target built any other way has
// none and opens nothing.

const EmailSchema = z.email();

declare const made: unique symbol;

/** A phone or an office mailbox of a contact point. */
export type ContactTarget = {
  readonly kind: 'phone' | 'office_mailbox';
  readonly [made]: true;
};

const addresses = new WeakMap<ContactTarget, string>();

/** What a target is made from: a contact point, or the phone of an election office. */
type ContactValue = Pick<ContactPointView, 'kind' | 'value'> & Partial<ContactPointView>;

function addressOf(point: ContactValue): string | null {
  switch (point.kind) {
    case 'phone':
      return usPhoneHref(point.value);
    case 'office_mailbox':
      return EmailSchema.safeParse(point.value).success ? `mailto:${point.value}` : null;
    case 'postal_address':
    case 'hours':
    case 'social_account':
    case 'meeting_link':
    case 'contact_page':
      return null;
  }
}

/** The target of a contact point; null for one that is neither a phone nor a mailbox, or not a valid one. */
export function contactTargetOf(point: ContactValue): ContactTarget | null {
  const address = addressOf(point);
  if (address === null) {
    return null;
  }
  // The brand is a type only.
  const target = Object.freeze({ kind: point.kind }) as ContactTarget;
  addresses.set(target, address);
  return target;
}

/** The `tel:` or `mailto:` address of a target; null for one contactTargetOf did not make. Never logged. */
export function contactTargetUrl(target: ContactTarget): string | null {
  return addresses.get(target) ?? null;
}
