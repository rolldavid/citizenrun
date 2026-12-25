import type { ContactPointView } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { contactTargetOf, contactTargetUrl } from './contact-target';
import type { ContactTarget } from './contact-target';

const PHONE: ContactPointView = {
  ownerKind: 'unit',
  officialRole: null,
  kind: 'phone',
  value: '(336) 555-2368',
  label: 'main office',
  sourceUrl: 'https://www.wrentown.example/contact',
  checkedOn: '2026-12-20',
  confirmation: 'confirmed',
};
const MAILBOX: ContactPointView = {
  ...PHONE,
  kind: 'office_mailbox',
  value: 'clerk@wrentown.example',
};

describe('the target of a contact point', () => {
  it('dials a phone and writes to an office mailbox', () => {
    const phone = contactTargetOf(PHONE);
    const mailbox = contactTargetOf(MAILBOX);
    expect(phone?.kind).toBe('phone');
    expect(mailbox?.kind).toBe('office_mailbox');
    expect(phone && contactTargetUrl(phone)).toBe('tel:+13365552368');
    expect(mailbox && contactTargetUrl(mailbox)).toBe('mailto:clerk@wrentown.example');
  });

  it('is none for any other kind, and for a value that is no number or mailbox', () => {
    const none: ContactPointView[] = [
      { ...PHONE, kind: 'postal_address', value: 'PO Box 12, Wren, NC 27000' },
      { ...PHONE, kind: 'contact_page', value: 'https://www.wrentown.example/contact' },
      { ...PHONE, value: '911' },
      { ...PHONE, value: '*67 3365552368' },
      { ...MAILBOX, value: 'clerk@wrentown.example?bcc=other@wrentown.example' },
      { ...MAILBOX, value: 'clerk@wrentown.example,other@wrentown.example' },
      { ...MAILBOX, value: 'clerk@wrentown.example\r\nBcc: other@wrentown.example' },
    ];
    for (const point of none) {
      expect(contactTargetOf(point), point.value).toBeNull();
    }
  });

  it('has no address when it was not made from a contact point', () => {
    const target = contactTargetOf(PHONE);
    // Hand-made ones, as a cast, a copy and a saved and read back one would be.
    for (const made of [{ kind: 'phone' }, { ...target }, JSON.parse(JSON.stringify(target))]) {
      expect(contactTargetUrl(made as ContactTarget)).toBeNull();
    }
    expect(JSON.stringify(target)).not.toContain('555');
  });
});
