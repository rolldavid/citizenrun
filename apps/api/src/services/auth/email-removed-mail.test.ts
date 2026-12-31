import { BRAND } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { renderEmailRemoved } from './email-removed-mail.ts';

describe('renderEmailRemoved', () => {
  const at = { locale: 'en', now: new Date('2027-03-05T23:30:00Z'), passkeyAddedAt: null };
  const email = renderEmailRemoved({
    ...at,
    contacts: { supportEmail: null, postalAddress: null },
  });

  it('says what is being removed and on which day it was asked for', () => {
    expect(email.subject).toBe(
      `Your email is being removed from your ${BRAND.displayName} account`,
    );
    expect(email.text).toContain(
      `This email address is being removed from your ${BRAND.displayName} account. This was asked for on March 5, 2027.`,
    );
  });

  it('says the same on its page, with no link and no image', () => {
    expect(email.html).toContain(`<title>${email.subject}</title>`);
    expect(email.html).toContain('asked for on March 5, 2027.</p>');
    expect(email.html).not.toMatch(/<a |<img /);
  });

  it('names a passkey that was added shortly before', () => {
    const { text } = renderEmailRemoved({
      ...at,
      passkeyAddedAt: new Date('2027-03-04T12:00:00Z'),
      contacts: { supportEmail: null, postalAddress: null },
    });
    expect(text).toContain('\n\nA passkey was added to your account on March 4, 2027.\n');
    expect(email.text).not.toContain('passkey');
  });

  it('names the contacts once there are any', () => {
    const contacts = { supportEmail: 'help@example.test', postalAddress: '1 <Main> Street' };
    const { text, html } = renderEmailRemoved({ ...at, contacts });
    expect(text).toContain("\n\nIf this wasn't you, email help@example.test right away.\n\n");
    expect(text).toContain(`${BRAND.displayName}, 1 <Main> Street\n`);
    expect(html).toContain('1 &lt;Main&gt; Street</p>');
  });
});
