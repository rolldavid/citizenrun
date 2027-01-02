import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { env } from 'node:process';
import { BRAND, EMAIL_STYLES, createI18n } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { escapeHtml } from './escape.ts';
import { renderEmail, toEmailMessage } from './render.ts';
import type { EmailContacts } from './render.ts';

const t = createI18n({ lng: 'en' }).t;

const FIXTURE_CONTACTS: EmailContacts = {
  supportEmail: 'support@example.test',
  postalAddress: 'Fixture Address, Fixture City, ZZ 00000',
};
const NO_CONTACTS: EmailContacts = { supportEmail: null, postalAddress: null };
const JOB_ID = '0195d2c4-7a10-7c3e-9a51-2f4c8b6d1e07';

const ADDRESS_LINE = `${BRAND.displayName}, Fixture Address, Fixture City, ZZ 00000`;
const NOT_YOU = "If this wasn't you, email support@example.test right away.";

function signin(
  provider: 'email' | 'apple' | 'google' | 'passkey',
  contacts: EmailContacts = NO_CONTACTS,
  locale = 'en',
  notMeUrl: string | null = null,
): ReturnType<typeof renderEmail> {
  const date = '2027-03-05';
  return renderEmail('signin_method_added', { provider, notMeUrl, date, locale, contacts }, t);
}

function deleted(contacts: EmailContacts = NO_CONTACTS): ReturnType<typeof renderEmail> {
  return renderEmail('account_deleted', { locale: 'en', contacts }, t);
}

function freshStart(contacts: EmailContacts = NO_CONTACTS): ReturnType<typeof renderEmail> {
  const at = '2027-03-05T23:30:00.000Z';
  const publicUrl = 'https://app.example.test';
  return renderEmail('chats_fresh_start', { at, locale: 'en', contacts, publicUrl }, t);
}

describe('user emails', () => {
  it('says when private chats were started fresh, and what to do if it was somebody else', () => {
    const email = freshStart(FIXTURE_CONTACTS);
    expect(email.subject).toBe('Your private chats were started fresh');
    expect(email.text).toBe(
      [
        email.subject,
        'This was on March 5, 2027 at 11:30 PM UTC.',
        "If this wasn't you, someone else can sign in to your account. Secure your email account first, then log out everywhere in Settings.",
        'Open account settings\nhttps://app.example.test/settings/account',
        ADDRESS_LINE,
      ].join('\n\n') + '\n',
    );
    // It cannot be turned off, and says so to nobody.
    expect(email.headers).toBeNull();
    expect(email.text.toLowerCase()).not.toContain('unsubscribe');
    expect(freshStart().text).not.toContain(BRAND.displayName);
  });

  it('says when the backup of private chats was changed', () => {
    const at = '2027-03-05T23:30:00.000Z';
    const publicUrl = 'https://app.example.test';
    const data = { at, locale: 'en', contacts: FIXTURE_CONTACTS, publicUrl };
    const email = renderEmail('chats_copy_aside', data, t);
    expect(email.subject).toBe("Your private chats' backup was changed");
    expect(email.text).toContain('This was on March 5, 2027 at 11:30 PM UTC.\n');
    expect(email.text).toContain('https://app.example.test/settings/account');
    expect(email.headers).toBeNull();
    expect(email.text).not.toMatch(/emailChatsCopyAside|\{\{/);
  });

  it('says when a device came back to private chats with a passkey, and names no device', () => {
    const at = '2027-03-05T23:30:00.000Z';
    const publicUrl = 'https://app.example.test';
    const data = { at, locale: 'en', contacts: FIXTURE_CONTACTS, publicUrl };
    const email = renderEmail('chats_returned', data, t);
    expect(email.text).toBe(
      [
        'Your private chats were opened with a passkey',
        'This was on March 5, 2027 at 11:30 PM UTC.',
        "If this wasn't you, someone else can use one of your passkeys. Remove it, then log out everywhere in Settings.",
        'Open account settings\nhttps://app.example.test/settings/account',
        ADDRESS_LINE,
      ].join('\n\n') + '\n',
    );
    expect(email.headers).toBeNull();
  });

  it('renders the sign-in method notice for each provider', () => {
    const sentences = {
      apple: 'Sign in with Apple was added to your account on March 5, 2027.',
      google: 'Sign in with Google was added to your account on March 5, 2027.',
      email: 'Sign-in with an email code was added to your account on March 5, 2027.',
      passkey: 'A passkey was added to your account on March 5, 2027.',
    } as const;
    for (const provider of ['apple', 'google', 'email', 'passkey'] as const) {
      const email = signin(provider, FIXTURE_CONTACTS);
      expect(email.subject).toBe(`A sign-in method was added to your ${BRAND.displayName} account`);
      expect(email.text).toContain(sentences[provider]);
      expect(email.html).toContain(escapeHtml(sentences[provider]));
      for (const other of Object.values(sentences).filter((s) => s !== sentences[provider])) {
        expect(email.text).not.toContain(other);
      }
      for (const part of [email.subject, email.text, email.html]) {
        expect(part).not.toContain('emailSigninMethod.');
        expect(part).not.toContain('email.footerAddress');
        expect(part).not.toContain('{{');
      }
    }
  });

  it('has one button for whoever did not add the method, in place of the support address', () => {
    const url = 'https://app.example.test/not-me#the-secret';
    const email = signin('passkey', FIXTURE_CONTACTS, 'en', url);
    expect(email.text).toBe(
      [
        email.subject,
        'A passkey was added to your account on March 5, 2027.',
        `This wasn't me\n${url}`,
        ADDRESS_LINE,
      ].join('\n\n') + '\n',
    );
    expect(email.html.split(url)).toHaveLength(2);
    expect(email.html).not.toContain('<img');
  });

  it('says when a sign-in method was removed, and what to do if it was somebody else', () => {
    const sentences = {
      google: 'Sign in with Google was removed from your account on March 5, 2027.',
      passkey: 'A passkey was removed from your account on March 5, 2027.',
    } as const;
    for (const provider of ['google', 'passkey'] as const) {
      const email = renderEmail(
        'signin_method_removed',
        { provider, date: '2027-03-05', locale: 'en', contacts: FIXTURE_CONTACTS },
        t,
      );
      expect(email.subject).toBe(
        `A sign-in method was removed from your ${BRAND.displayName} account`,
      );
      expect(email.text).toContain(sentences[provider]);
      expect(email.text).toContain("If this wasn't you");
      expect(email.headers).toBeNull();
    }
  });

  it('leaves out the support sentence and the reply address while the support email is not known', () => {
    const without = signin('google', NO_CONTACTS);
    expect(without.text).not.toContain("If this wasn't you");
    expect(without.html).not.toContain('If this wasn&#39;t you');
    const bare = toEmailMessage(without, {
      to: 'user@example.test',
      jobId: JOB_ID,
      contacts: NO_CONTACTS,
    });
    expect('replyTo' in bare).toBe(false);

    const withContacts = signin('google', FIXTURE_CONTACTS);
    expect(withContacts.text).toContain(NOT_YOU);
    expect(withContacts.html).toContain(escapeHtml(NOT_YOU));
    const replying = toEmailMessage(withContacts, {
      to: 'user@example.test',
      jobId: JOB_ID,
      contacts: FIXTURE_CONTACTS,
    });
    expect(replying.replyTo).toBe('support@example.test');
    expect(replying.to).toBe('user@example.test');
    expect(replying.idempotencyKey).toBe(`job:${JOB_ID}`);
  });

  it('leaves out the address line while the postal address is not known', () => {
    for (const email of [signin('apple'), deleted()]) {
      expect(email.html).not.toContain('<hr');
      expect(email.html).not.toContain(`style="${escapeHtml(EMAIL_STYLES.footer)}"`);
      expect(email.text).not.toContain('Fixture Address');
    }
    for (const email of [signin('apple', FIXTURE_CONTACTS), deleted(FIXTURE_CONTACTS)]) {
      expect(email.html).toContain('<hr');
      expect(email.html).toContain(
        `<p style="${escapeHtml(EMAIL_STYLES.footer)}">${escapeHtml(ADDRESS_LINE)}</p>`,
      );
      expect(email.text).toContain(ADDRESS_LINE);
    }
    // Only the postal address decides the footer.
    const supportOnly = signin('apple', {
      supportEmail: 'support@example.test',
      postalAddress: null,
    });
    expect(supportOnly.html).not.toContain('<hr');
  });

  it('renders the deletion confirmation', () => {
    const email = deleted(FIXTURE_CONTACTS);
    expect(email.subject).toBe(`Your ${BRAND.displayName} account has been deleted`);
    // The headline is the subject, and what is kept follows it at once.
    expect(email.text).toContain(
      `${email.subject}\n\nWe keep only what the law or our policy requires: reports you filed with your name removed, moderation records, and material preserved under a legal hold. Backups age out within 27 days.`,
    );
    expect(email.text).not.toContain('{{');
    expect(email.text).not.toContain('emailAccountDeleted.');
    expect(email.html).toContain(`<title>${escapeHtml(email.subject)}</title>`);
    // The deletion confirmation names no support address, whatever the contacts hold.
    expect(email.text).not.toContain('support@example.test');
  });

  it('carries no unsubscribe header or link', () => {
    const emails = [signin('email', FIXTURE_CONTACTS), deleted(FIXTURE_CONTACTS)];
    for (const email of emails) {
      const message = toEmailMessage(email, {
        to: 'user@example.test',
        jobId: JOB_ID,
        contacts: FIXTURE_CONTACTS,
      });
      expect('headers' in message).toBe(false);
      expect(message.text.toLowerCase()).not.toContain('unsubscribe');
      expect(message.html.toLowerCase()).not.toContain('unsubscribe');
      expect(message.html).not.toContain('<a ');
      expect(message.html).not.toContain('<img');
    }
  });

  it('escapes text written into the page once', () => {
    const contacts: EmailContacts = { supportEmail: 'a<b@example.test', postalAddress: null };
    const email = signin('apple', contacts);
    expect(email.html).toContain('a&lt;b@example.test');
    expect(email.html).not.toContain('&amp;lt;');
    expect(email.html).not.toContain('a<b@example.test');
    expect(email.text).toContain('a<b@example.test');
    expect(email.text).not.toContain('&lt;');
  });

  it('uses only the email style values', () => {
    const allowed = new Set(Object.values(EMAIL_STYLES).map((value) => escapeHtml(value)));
    for (const email of [signin('google', FIXTURE_CONTACTS), deleted(FIXTURE_CONTACTS)]) {
      const styles = [...email.html.matchAll(/style="([^"]*)"/g)].map((match) => match[1]);
      expect(styles.length).toBeGreaterThan(0);
      for (const value of styles) {
        expect(allowed.has(value ?? '')).toBe(true);
      }
    }
  });

  it("writes the recipient's language", () => {
    expect(signin('apple', NO_CONTACTS, 'en-US').html).toContain('<html lang="en-US">');
    expect(signin('apple', NO_CONTACTS, 'en').html).toContain('<html lang="en">');
    expect(
      renderEmail('account_deleted', { locale: 'en-US', contacts: NO_CONTACTS }, t).html,
    ).toContain('<html lang="en-US">');
  });

  it('ends the text with the footer only when there is one', () => {
    expect(signin('apple', FIXTURE_CONTACTS).text.endsWith(`\n\n${ADDRESS_LINE}\n`)).toBe(true);
    expect(deleted(FIXTURE_CONTACTS).text.endsWith(`\n\n${ADDRESS_LINE}\n`)).toBe(true);

    const bare = signin('apple', NO_CONTACTS);
    expect(bare.text).toBe(
      `A sign-in method was added to your ${BRAND.displayName} account\n\n` +
        'Sign in with Apple was added to your account on March 5, 2027.\n',
    );
    expect(deleted(NO_CONTACTS).text.endsWith('Backups age out within 27 days.\n')).toBe(true);
  });
});

const PUBLIC_URL = 'https://app.example.test';
const UNSUBSCRIBE_URL = `${PUBLIC_URL}/unsubscribe?token=fixture.token`;

function deadlineEmails(contacts: EmailContacts = FIXTURE_CONTACTS): {
  reminder: ReturnType<typeof renderEmail>;
  changed: ReturnType<typeof renderEmail>;
} {
  const base = { locale: 'en', contacts, publicUrl: PUBLIC_URL, unsubscribeUrl: UNSUBSCRIBE_URL };
  return {
    reminder: renderEmail(
      'deadline_reminder',
      {
        ...base,
        days: 14,
        unsettled: false,
        named: {
          office: 'Fixture Office',
          slug: 'fixture-office',
          closesOn: '2027-04-01',
          closesTime: '17:00',
          timezone: 'America/New_York',
        },
      },
      t,
    ),
    changed: renderEmail(
      'deadline_changed',
      {
        ...base,
        named: { office: 'Fixture Office', slug: 'fixture-office' },
        fields: ['closes_on'],
      },
      t,
    ),
  };
}

describe('the deadline emails', () => {
  it('the footer carries the address, why, unsubscribe and settings', () => {
    const { reminder, changed } = deadlineEmails();
    const whys = {
      reminder: 'You get this because you turned on deadline emails.',
      changed: "You get this because you're running for this office.",
    };
    for (const [name, email] of [
      ['reminder', reminder],
      ['changed', changed],
    ] as const) {
      const footer = [
        ADDRESS_LINE,
        whys[name],
        `Unsubscribe from these emails\n${UNSUBSCRIBE_URL}`,
        `Manage notifications in Settings\n${PUBLIC_URL}/settings/notifications`,
      ];
      expect(email.text.endsWith(`\n\n${footer.join('\n\n')}\n`), name).toBe(true);
      const footerStyle = `style="${escapeHtml(EMAIL_STYLES.footer)}"`;
      const linkStyle = `style="${escapeHtml(EMAIL_STYLES.link)}"`;
      expect(email.html, name).toContain(
        `<hr style="${escapeHtml(EMAIL_STYLES.rule)}">` +
          `<p ${footerStyle}>${escapeHtml(ADDRESS_LINE)}</p>` +
          `<p ${footerStyle}>${escapeHtml(whys[name])}</p>` +
          `<p ${footerStyle}><a href="${escapeHtml(UNSUBSCRIBE_URL)}" ${linkStyle}>Unsubscribe from these emails</a></p>` +
          `<p ${footerStyle}><a href="${PUBLIC_URL}/settings/notifications" ${linkStyle}>Manage notifications in Settings</a></p>` +
          '</div>',
      );
      // The footer's unsubscribe link is the header's URL.
      expect(email.headers, name).toEqual({
        'List-Unsubscribe': `<${UNSUBSCRIBE_URL}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      });
    }
  });

  it('a message carries the headers only when the email has them', () => {
    const { reminder } = deadlineEmails();
    const message = toEmailMessage(reminder, {
      to: 'user@example.test',
      jobId: JOB_ID,
      contacts: FIXTURE_CONTACTS,
    });
    expect(message.headers).toEqual({
      'List-Unsubscribe': `<${UNSUBSCRIBE_URL}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    expect(message.replyTo).toBe('support@example.test');
    expect(signin('apple').headers).toBeNull();
    expect(deleted().headers).toBeNull();
  });

  it('uses only the email style values, with no image and no remote content', () => {
    const allowed = new Set(Object.values(EMAIL_STYLES).map((value) => escapeHtml(value)));
    const { reminder, changed } = deadlineEmails();
    for (const email of [reminder, changed]) {
      const styles = [...email.html.matchAll(/style="([^"]*)"/g)].map((match) => match[1]);
      expect(styles.length).toBeGreaterThan(0);
      for (const value of styles) {
        expect(allowed.has(value ?? '')).toBe(true);
      }
      expect(email.html).not.toContain('<img');
      expect(email.html).not.toContain('src=');
      expect(email.html).not.toContain('<link');
      expect(email.html).not.toContain('<script');
      expect(email.html).not.toContain('url(');
      // Links only: the button and the two footer links.
      expect(email.html.match(/<a /g)).toHaveLength(3);
    }
  });
});

const GOLDEN_DIR = new URL('./__golden__/', import.meta.url);

/**
 * Compares `actual` with the golden file `name`. The file is written only by a run with
 * UPDATE_GOLDEN=1 on the code it guards, and read by hand before it is committed.
 */
function expectGolden(name: string, actual: string): void {
  const file = new URL(name, GOLDEN_DIR);
  if (env['UPDATE_GOLDEN'] === '1') {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(file, actual);
    return;
  }
  if (!existsSync(file)) {
    throw new Error(`Golden file ${name} is missing; run the test once with UPDATE_GOLDEN=1`);
  }
  expect(actual, name).toBe(readFileSync(file, 'utf8'));
}

describe('the account emails', () => {
  it('the account emails are unchanged', () => {
    const cases: { name: string; email: ReturnType<typeof renderEmail> }[] = [];
    for (const provider of ['email', 'apple', 'google'] as const) {
      cases.push({
        name: `signin-${provider}-contacts`,
        email: signin(provider, FIXTURE_CONTACTS),
      });
      cases.push({ name: `signin-${provider}-no-contacts`, email: signin(provider, NO_CONTACTS) });
    }
    cases.push({ name: 'chats-fresh-start-contacts', email: freshStart(FIXTURE_CONTACTS) });
    cases.push({ name: 'chats-fresh-start-no-contacts', email: freshStart(NO_CONTACTS) });
    cases.push({ name: 'deleted-contacts', email: deleted(FIXTURE_CONTACTS) });
    cases.push({ name: 'deleted-no-contacts', email: deleted(NO_CONTACTS) });
    for (const { name, email } of cases) {
      expectGolden(`${name}.html`, email.html);
      expectGolden(`${name}.txt`, email.text);
      expectGolden(`${name}.subject.txt`, email.subject);
    }
  });
});

const ADMIN_LINK = 'http://localhost:8070/admin/queue';

function accountNotice(
  notice: 'suspended' | 'restored',
  contacts: EmailContacts = FIXTURE_CONTACTS,
): ReturnType<typeof renderEmail> {
  return renderEmail(
    'account_notice',
    {
      locale: 'en',
      contacts,
      publicUrl: PUBLIC_URL,
      unsubscribeUrl: UNSUBSCRIBE_URL,
      notice,
      suspendedReason: notice === 'suspended' ? 'spam' : null,
    },
    t,
  );
}

function adminAlert(contacts: EmailContacts = FIXTURE_CONTACTS): ReturnType<typeof renderEmail> {
  return renderEmail(
    'admin_alert',
    { locale: 'en', contacts, kind: 'child_safety_report', link: ADMIN_LINK },
    t,
  );
}

function removalOutcome(
  outcome: 'upheld' | 'rejected',
  contacts: EmailContacts = FIXTURE_CONTACTS,
): ReturnType<typeof renderEmail> {
  return renderEmail('removal_outcome', { locale: 'en', contacts, number: 1042, outcome }, t);
}

describe('the moderation emails', () => {
  it('the account notice, admin alert and removal outcome emails are unchanged', () => {
    const cases: { name: string; email: ReturnType<typeof renderEmail> }[] = [
      { name: 'account-notice-suspended', email: accountNotice('suspended') },
      { name: 'account-notice-restored', email: accountNotice('restored') },
      { name: 'admin-alert', email: adminAlert() },
      { name: 'admin-alert-no-address', email: adminAlert(NO_CONTACTS) },
      { name: 'removal-outcome-upheld', email: removalOutcome('upheld') },
      { name: 'removal-outcome-rejected', email: removalOutcome('rejected', NO_CONTACTS) },
    ];
    for (const { name, email } of cases) {
      expectGolden(`${name}.html`, email.html);
      expectGolden(`${name}.txt`, email.text);
      expectGolden(`${name}.subject.txt`, email.subject);
    }
  });

  it('no key is missing', () => {
    for (const email of [
      accountNotice('suspended'),
      accountNotice('restored'),
      adminAlert(),
      removalOutcome('upheld'),
      removalOutcome('rejected'),
    ]) {
      for (const part of [email.subject, email.text, email.html]) {
        expect(part).not.toMatch(
          /(accountNotice|emailAccountNotice|adminAlert|emailAdminAlert|emailRemovalOutcome|email)\.[a-zA-Z]/,
        );
        expect(part).not.toContain('{{');
      }
    }
  });

  it('an account notice is mail a user can turn off, without a why sentence', () => {
    const suspended = accountNotice('suspended');
    expect(suspended.subject).toBe(`Your ${BRAND.displayName} account is suspended`);
    expect(suspended.text).toContain(
      'Your account is suspended for spam. To appeal, email support@example.test.',
    );
    expect(suspended.headers).toEqual({
      'List-Unsubscribe': `<${UNSUBSCRIBE_URL}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    const footer = [
      ADDRESS_LINE,
      `Unsubscribe from these emails\n${UNSUBSCRIBE_URL}`,
      `Manage notifications in Settings\n${PUBLIC_URL}/settings/notifications`,
    ];
    expect(suspended.text.endsWith(`\n\n${footer.join('\n\n')}\n`)).toBe(true);
    const restored = accountNotice('restored');
    expect(restored.subject).toBe(`Your ${BRAND.displayName} account has been restored`);
    // The headline says it, and the footer follows.
    expect(restored.text).toBe(`${restored.subject}\n\n${footer.join('\n\n')}\n`);
    // A suspension names the support address, so it is never rendered without it.
    expect(() => accountNotice('suspended', { ...FIXTURE_CONTACTS, supportEmail: null })).toThrow(
      RangeError,
    );
  });

  it('an admin alert carries one link to the admin site and no unsubscribe', () => {
    const email = adminAlert();
    expect(email.subject).toBe('A child-safety report needs review now.');
    expect(email.headers).toBeNull();
    expect(email.text).toContain(`${email.subject}\n\nOpen the admin queue\n${ADMIN_LINK}`);
    expect([...email.html.matchAll(/href="([^"]*)"/g)].map((match) => match[1])).toEqual([
      ADMIN_LINK,
    ]);
    expect(email.text).not.toContain('Unsubscribe');
    expect(adminAlert(NO_CONTACTS).text).not.toContain(BRAND.displayName + ',');
  });

  it('a removal outcome names the request and carries no unsubscribe', () => {
    const upheld = removalOutcome('upheld');
    expect(upheld.subject).toBe('Your removal request 1042');
    expect(upheld.text).toContain('We reviewed your request 1042 and removed the content.');
    expect(upheld.headers).toBeNull();
    expect(upheld.text.endsWith(`\n\n${ADDRESS_LINE}\n`)).toBe(true);
    const rejected = removalOutcome('rejected', NO_CONTACTS);
    expect(rejected.text).toContain(
      'We reviewed your request 1042 and did not remove the content. To ask again, reply to this email.',
    );
    expect(rejected.html).not.toContain('<hr');
    expect(
      toEmailMessage(rejected, {
        to: 'requester@example.test',
        jobId: JOB_ID,
        contacts: NO_CONTACTS,
      }).replyTo,
    ).toBeUndefined();
    expect(
      toEmailMessage(upheld, {
        to: 'requester@example.test',
        jobId: JOB_ID,
        contacts: FIXTURE_CONTACTS,
      }).replyTo,
    ).toBe('support@example.test');
  });

  it('every interpolated value is escaped once', () => {
    const contacts: EmailContacts = {
      supportEmail: '<script>alert(1)</script>@example.test',
      postalAddress: 'Fixture & <b>Address</b>',
    };
    const marker = '<script>alert(1)</script>';
    const suspended = accountNotice('suspended', contacts);
    // The number's place: a marker passed where the number goes stays text.
    const removal = renderEmail(
      'removal_outcome',
      { locale: 'en', contacts, number: marker as unknown as number, outcome: 'upheld' }, // a marker in the number's place
      t,
    );
    for (const email of [suspended, removal, adminAlert(contacts)]) {
      expect(email.html).not.toContain('<script>');
      expect(email.html).not.toContain('<b>');
    }
    expect(suspended.html).toContain(escapeHtml(marker));
    expect(removal.html).toContain(escapeHtml(marker));
    expect(removal.text).toContain(marker);
    expect(suspended.html).not.toContain('&amp;lt;');
  });

  it('uses only the email style values', () => {
    const allowed = new Set(Object.values(EMAIL_STYLES).map((value) => escapeHtml(value)));
    for (const email of [accountNotice('suspended'), adminAlert(), removalOutcome('upheld')]) {
      const styles = [...email.html.matchAll(/style="([^"]*)"/g)].map((match) => match[1]);
      expect(styles.length).toBeGreaterThan(0);
      for (const value of styles) {
        expect(allowed.has(value ?? '')).toBe(true);
      }
    }
  });
});
