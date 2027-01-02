import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BRAND,
  CONVERSATION_REPORT_CONTEXT,
  DOCUMENT_PAGE_CSS,
  LEGAL_DATE,
  LEGAL_VERSIONS,
  REMOVED_CONTENT_KEEP_DAYS,
  REMOVED_PASSKEY_KEEP_DAYS,
  REPORTED_OBJECT_KEEP_DAYS,
  REPORT_CONTEXT_AFTER,
  REPORT_CONTEXT_BEFORE,
  ROOM_ENDED_KEEP_DAYS,
  SOURCE_CREDITS,
  brandVariant,
  createI18n,
  createLogger,
  formatDate,
} from '@citizenrun/shared';
import type { BrandContacts } from '@citizenrun/shared';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { defaultPreviewDataHash } from '../og-hash.ts';
import { pendingContactKeys, placeholderValues } from './contacts.ts';
import {
  renderCeilingNotice,
  renderIntimateImageForm,
  renderSupportForm,
  requestBlock,
  validateFormFields,
} from './forms.ts';
import { LEGAL_PAGES, loadLegalDocuments, prepareLegalDocuments } from './load.ts';
import type { AppEnv } from './load.ts';
import { buildDocumentPage } from './page.ts';
import { DocumentError, PLACEHOLDER_NAMES, renderDocument } from './render.ts';
import type { PlaceholderValues } from './render.ts';

const DELETE_ACCOUNT_SIGN_IN = '/sign-in?next=%2Fsettings%2Fdelete-account';
const DOCUMENTS_DIR = fileURLToPath(new URL('../../../assets/documents/', import.meta.url));
const APP_NAME = brandVariant('development').displayName;
const PUBLIC_URL = 'https://app.example.test';
const PENDING = 'Not published yet.';
const t = createI18n({ lng: 'en' }).getFixedT('en');

const NULL_CONTACTS: BrandContacts = {
  supportEmail: null,
  postalAddress: null,
  dmcaAgent: { name: null, address: null, phone: null, email: null },
  childSafetyContact: { name: null, email: null },
};
// Visibly fake contacts, never real ones.
const FIXTURE_CONTACTS: BrandContacts = {
  supportEmail: 'support@example.test',
  postalAddress: '1 Fixture Way, Testville, ZZ 00000',
  dmcaAgent: {
    name: 'Fixture Agent',
    address: '2 Fixture Lane, Testville, ZZ 00000',
    phone: '+1 555 0100',
    email: 'agent@example.test',
  },
  childSafetyContact: { name: 'Fixture Safety Lead', email: 'safety@example.test' },
};
// The placeholders that render the pending sentence while their contact is null.
// The sentences that hold the support address inside them, and go while there is none (L-legal-docs).
const INLINE_CONTACT_SENTENCES: readonly string[] = [
  'You can also email {{supportEmail}}.',
  'If you cannot sign in, email {{supportEmail}} from the address on the account.',
  'To have a post, a repost or a comment of yours deleted, write to {{supportEmail}} from the email address on your account.',
  'A post, a repost or a comment that you ask us at {{supportEmail}} to delete: until we have deleted it.',
  'To have one deleted sooner, email {{supportEmail}} from the address on your account.',
  'You can appeal a decision by email to {{supportEmail}}.',
  'We cannot see the messages, so write to {{supportEmail}} with what happened.',
];
const CONTACT_PLACEHOLDERS = [
  'supportEmail',
  'postalAddress',
  'dmcaAgentAddress',
  'dmcaAgentPhone',
  'dmcaAgentEmail',
  'childSafetyContactEmail',
] as const;

// The periods the recheck and the retention rules give, word for word.
const BACKUPS = 'Database backups last up to 27 days';
const REPLAY_LOG = "A keyed hash of a deleted account's id stays in our restore log for 35 days";
const REPLAY_SESSIONS = 'When a session ends, a hash of it stays in our restore log for 28 days';
const REPLAY_DEVICES =
  'Each change to the list of devices for your private chats stays in our restore log, encrypted, for 28 days';
const REPLAY_CHATS =
  'The hashes of your ended sessions and the encrypted changes to the list of devices for your private chats stay in our restore log for 28 days';
const MEDIA_TRASH =
  'Photos and videos removed by a moderator or by our cleanup are kept for 7 days in a holding area that nobody can view, then deleted. Photos and videos we remove after an intimate-image request or for a legal reason, and an upload we refuse because it matches an image removed after an intimate-image request, are deleted at once, with no copy in the holding area. A photo, video or file our checks block in a message is deleted after 24 hours, and one in a discussion or group goes when its message is cleared, both with no copy in the holding area.';
const MEDIA_TRASH_ON_DELETION =
  'When you delete your account, your photos and videos are deleted at once, with no copy in the holding area. A copy already there, because a moderator or our cleanup removed the item earlier, is deleted within 7 days.';
const REQUEST_LOGS = 'Railway keeps its platform request logs for 30 days.';
const RESPONSE_PERIOD = 'We answer within 45 days.';
/** Every item of "How long we keep data": how it starts, and its period. */
const RETENTION: readonly (readonly [start: string, period: string])[] = [
  ['Email address:', 'until deletion'],
  ['Handle, name, bio, link and profile photo:', '90 days'],
  ['Sign-in methods:', 'until deletion'],
  ["Apple's refresh token:", 'until deletion'],
  ['Session tokens:', '90 days'],
  ['The public half of an Android sign-in key:', 'until the session that made it ends'],
  ['Sign-in codes and other one-time sign-in tokens:', '1 day'],
  ['Age record:', 'until deletion'],
  ['Agreements:', 'until deletion'],
  ['Settings:', 'until deletion'],
  ['Private calendar feed address:', 'until you change it'],
  ['Push tokens and time zone:', '180 days'],
  ['Suspension status and reason:', 'until deletion'],
  ['Keyed hashes of a suspended identity:', '1 year'],
  ["Keyed hash of a deleted account's handle:", '90 days'],
  ['Issue picks:', 'until deletion'],
  ['Feed weights, which ranked your feed:', '2% a day'],
  ['Districts and how precisely you set your location:', 'until deletion'],
  ['Exact location and typed addresses:', 'not stored'],
  ['The map area you view:', 'not stored'],
  ['Bookmarks:', 'until deletion'],
  ['Private runs, their progress and ballot line:', 'until deletion'],
  ['Public runs:', '14 days after the filing deadline'],
  ['Follows of accounts and candidates:', 'until deletion'],
  ['Follows of offices:', 'until deletion'],
  ['Discussions you are in:', 'Leave chat'],
  ['A discussion you are still to be added to after a follow:', '7 days'],
  ['Groups you are in:', '1 year'],
  ['Group invitations:', '30 days'],
  ['Limits placed on you in a chat:', '1 year'],
  ['Accounts you block:', 'until either account is deleted'],
  ['Likes:', 'until deletion'],
  ['Posts and reposts:', '30 days'],
  ['Link-preview images:', '30 days'],
  ['Original uploads:', '24 hours'],
  ['Image checks (scores and content hashes):', 'as long as the photo or video'],
  ['Comments:', '30 days'],
  ['A post, a repost or a comment that you ask us at', 'until we have deleted it'],
  ['Private chats, encrypted:', '60 days at most'],
  ['Devices for private chats:', 'until deletion'],
  ['The encrypted copy of your private chats:', '30 days at most'],
  ['The key log of private chats:', '35 days, or longer if our backup of the log is late'],
  ['Messages you write in discussions and groups:', '14 days'],
  [
    'Copies of messages from discussions and groups taken for a report:',
    '90 days after the decision',
  ],
  ['A copy of your profile, taken when somebody reports it:', '90 days after the decision'],
  ['Reports you file:', '1 year after the decision'],
  ['Moderation flags and automatic verdicts:', '1 year'],
  ['Offers to help a candidate:', 'until either account is deleted'],
  ['Claims of a candidate page, with the evidence, website and address:', 'until deletion'],
  ['Photos for a candidate page:', 'until deletion'],
  ['The log of merged and split candidate records:', 'permanently'],
  [
    'Reports about wrong office facts, which older versions of the app could send:',
    '1 year after the decision',
  ],
  ['Notifications:', '180 days'],
  ['Prepared feeds:', '24 hours'],
  ['What you saw and did in the feed:', '180 days after the end of the month'],
  ['The list of items already shown to you:', '30 days'],
  ['Items you hid while the app had a feed:', 'until deletion'],
  ['The numbers used to rank items:', '180 days after the end of the month'],
  ['Suggestions of accounts and offices to follow:', 'until deletion'],
  ['Search queries:', '90 days'],
  ['The product event log:', '180 days after the end of the month'],
  ['Error reports:', '14 days'],
  ['Hashed network addresses:', '2 days'],
  ['Platform request logs:', '30 days'],
  ['Service logs:', '30 days'],
  ['Material under a legal hold:', '365 days'],
  ['Removal, correction and intimate-image requests:', '1 year after the decision'],
  ['Copyright notices upheld against your account:', 'until deletion'],
  ['The log of what admins do:', 'permanently'],
  ['The record of what AI screening costs:', '24 months'],
  ['Export files:', '24 hours'],
  ['Photos and videos removed', '7 days'],
  ['Database backups', '27 days'],
  ['A keyed hash of a deleted', '35 days'],
  ['When a session ends,', '28 days'],
  ['Each change to the list of devices', '28 days'],
  ['Training files:', 'every week'],
  ['Trained models:', 'permanently'],
  ['The register of models:', '90 days'],
  ['Candidate lists as officials published them:', '400 days'],
  ['Reports about a wrong vote, amount or label:', '1 year after the decision'],
  ['Items hidden during a dispute, and corrections we apply:', '1 year'],
  ['Replies on a claimed candidate page:', 'the claim ends'],
  ['The list of places where voting records are switched on:', 'permanently'],
  ['If we email officials or committees about their record, the log of those notices:', '90 days'],
  ['Original federal campaign finance filings, which name donors:', '7 days'],
  ['Files that public agencies publish in bulk, some of which name donors', 'permanently'],
  ['The transactions behind a federal campaign finance figure we show:', '400 days'],
  ['Samples we keep to check how donations were sorted by industry:', '400 days'],
  ['Public pay registers, which say what offices pay:', 'permanently'],
  ['On your device:', '30 days'],
  ['Calendar events you add from the app on Android:', 'until you withdraw from that run'],
  [
    'The random identifiers that our update and notification services use',
    'until you remove the app',
  ],
];

function values(overrides: Partial<PlaceholderValues> = {}): PlaceholderValues {
  return {
    ...placeholderValues({ appName: APP_NAME, publicUrl: PUBLIC_URL, contacts: FIXTURE_CONTACTS }),
    ...overrides,
  };
}

function render(body: string, overrides: Partial<PlaceholderValues> = {}): string {
  const src = `---\nversion: 2026-01-02\ntitle: T\ndescription: D\n---\n${body}`;
  return renderDocument(src, { values: values(overrides), pendingText: PENDING }).bodyHtml;
}

/** The body rendered while no contact is given. */
function renderWithout(body: string): string {
  return render(
    body,
    placeholderValues({ appName: APP_NAME, publicUrl: PUBLIC_URL, contacts: NULL_CONTACTS }),
  );
}

function reasonOf(run: () => unknown): string | null {
  try {
    run();
  } catch (error) {
    return error instanceof DocumentError ? error.reason : 'not a DocumentError';
  }
  return null;
}

function draft(file: string): string {
  return readFileSync(join(DOCUMENTS_DIR, 'en', file), 'utf8');
}

/** One `##` section: from its heading to the next `##` heading, or to the end. */
function section(src: string, heading: string): string {
  const start = src.indexOf(`\n## ${heading}\n`);
  expect(start, heading).toBeGreaterThan(-1);
  const end = src.indexOf('\n## ', start + 1);
  return src.slice(start, end === -1 ? undefined : end);
}

/** The list items of a section, without their marker. */
function items(text: string): string[] {
  return text
    .split('\n')
    .filter((line) => line.startsWith('- '))
    .map((line) => line.slice(2));
}

/** The one list item of a section that starts with `start`. */
function itemOf(text: string, start: string): string {
  const found = items(text).filter((item) => item.startsWith(start));
  expect(found, start).toHaveLength(1);
  return found[0] ?? '';
}

function count(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

function loadWith(contacts: BrandContacts): ReturnType<typeof loadLegalDocuments> {
  return loadLegalDocuments({
    dir: DOCUMENTS_DIR,
    appName: APP_NAME,
    publicUrl: PUBLIC_URL,
    contacts,
    t,
  });
}

let temporaryDirs: string[] = [];

afterEach(() => {
  for (const dir of temporaryDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
  temporaryDirs = [];
});

describe('front matter', () => {
  it('a missing, a duplicate and an unknown front matter key each throw front_matter', () => {
    const missing = '---\nversion: 2026-01-02\ntitle: T\n---\nx';
    const duplicate = '---\nversion: 2026-01-02\ntitle: T\ntitle: U\ndescription: D\n---\nx';
    const unknown = '---\nversion: 2026-01-02\ntitle: T\ndescription: D\nauthor: A\n---\nx';
    for (const src of [missing, duplicate, unknown]) {
      expect(reasonOf(() => renderDocument(src, { values: values(), pendingText: PENDING }))).toBe(
        'front_matter',
      );
    }
    const noOpening = 'version: 2026-01-02\ntitle: T\ndescription: D\n---\nx';
    const noClosing = '---\nversion: 2026-01-02\ntitle: T\ndescription: D\nx';
    const empty = '---\nversion: 2026-01-02\ntitle: \ndescription: D\n---\nx';
    const notKeyValue = '---\nversion: 2026-01-02\ntitle T\ndescription: D\n---\nx';
    for (const src of [noOpening, noClosing, empty, notKeyValue]) {
      expect(reasonOf(() => renderDocument(src, { values: values(), pendingText: PENDING }))).toBe(
        'front_matter',
      );
    }
  });

  it('a version that is not a date throws front_matter', () => {
    for (const version of ['2026-1-02', 'soon', '2026-01-02x', '20260102']) {
      const src = `---\nversion: ${version}\ntitle: T\ndescription: D\n---\nx`;
      expect(reasonOf(() => renderDocument(src, { values: values(), pendingText: PENDING }))).toBe(
        'front_matter',
      );
    }
  });

  it('the values are trimmed and filled, and come back unescaped', () => {
    const src =
      '---\nversion:  2026-01-02 \ntitle:   <Rules> of {{appName}}  \ndescription: A: b & c\n---\n';
    const doc = renderDocument(src, { values: values(), pendingText: PENDING });
    expect(doc).toEqual({
      version: '2026-01-02',
      title: `<Rules> of ${APP_NAME}`,
      description: 'A: b & c',
      bodyHtml: '',
    });
  });

  it("each draft's version equals its LEGAL_VERSIONS value", () => {
    const versioned = LEGAL_PAGES.filter(
      (page): page is Extract<(typeof LEGAL_PAGES)[number], { versionKey: string }> =>
        'versionKey' in page,
    );
    expect(versioned.map((page) => page.id)).toEqual(['privacy', 'terms', 'content-policy']);
    for (const page of versioned) {
      const doc = renderDocument(draft(page.file), { values: values(), pendingText: PENDING });
      expect(doc.version, page.file).toBe(LEGAL_VERSIONS[page.versionKey]);
    }
  });
});

describe('the Markdown subset and escaping', () => {
  it('headings, paragraphs, lists, bold and links render to their tags', () => {
    const body = [
      '# One',
      '## Two',
      '### Three',
      'A paragraph',
      'on two lines with **bold** text.',
      '',
      '- first',
      '- second',
      '  continued',
      '1. one',
      '2. [two](/terms)',
      '',
      'Read [the policy](https://example.test/policy).',
    ].join('\n');
    expect(render(body)).toBe(
      [
        '<h1>One</h1>',
        '<h2>Two</h2>',
        '<h3>Three</h3>',
        '<p>A paragraph on two lines with <strong>bold</strong> text.</p>',
        '<ul><li>first</li><li>second continued</li></ul>',
        '<ol><li>one</li><li><a href="/terms">two</a></li></ol>',
        '<p>Read <a href="https://example.test/policy" rel="noopener noreferrer">the policy</a>.</p>',
      ].join('\n'),
    );
  });

  it('an external link carries rel noopener noreferrer and a path link carries none', () => {
    expect(render('[a](https://example.test/x?y=1&z=2)')).toBe(
      '<p><a href="https://example.test/x?y=1&amp;z=2" rel="noopener noreferrer">a</a></p>',
    );
    expect(render('[b](/privacy)')).toBe('<p><a href="/privacy">b</a></p>');
  });

  it('raw HTML in a file is shown as text', () => {
    const html = render('<script>alert(1)</script> <b onclick="x">&</b>');
    expect(html).toBe(
      '<p>&lt;script&gt;alert(1)&lt;/script&gt; &lt;b onclick=&quot;x&quot;&gt;&amp;&lt;/b&gt;</p>',
    );
    expect(html).not.toContain('<script');
  });

  it('a javascript link throws unsafe_link', () => {
    expect(reasonOf(() => render('[x](javascript:alert(1))'))).toBe('unsafe_link');
    expect(reasonOf(() => render('[x](//example.test/x)'))).toBe('unsafe_link');
    expect(reasonOf(() => render('[x](http://example.test/x)'))).toBe('unsafe_link');
  });

  it('a placeholder in a link throws placeholder_in_link', () => {
    expect(reasonOf(() => render('[x]({{publicUrl}}/terms)'))).toBe('placeholder_in_link');
  });

  it('a nested list throws nested_list', () => {
    expect(reasonOf(() => render('- a\n  - b'))).toBe('nested_list');
    expect(reasonOf(() => render('1. a\n\t2. b'))).toBe('nested_list');
  });

  it('an unmatched double asterisk stays literal', () => {
    expect(render('a ** b')).toBe('<p>a ** b</p>');
    expect(render('**a** and **b')).toBe('<p><strong>a</strong> and **b</p>');
  });

  it('underscores are not emphasis', () => {
    expect(render('fixture_handle and _x_')).toBe('<p>fixture_handle and _x_</p>');
  });

  it('CRLF line endings render like LF', () => {
    const lf = '---\nversion: 2026-01-02\ntitle: T\ndescription: D\n---\n## H\n\n- a\n- b\n\np\nq';
    const crlf = lf.replace(/\n/g, '\r\n');
    const input = { values: values(), pendingText: PENDING };
    expect(renderDocument(crlf, input)).toEqual(renderDocument(lf, input));
  });
});

describe('placeholders', () => {
  it('an unknown placeholder throws unknown_placeholder', () => {
    expect(reasonOf(() => render('Hello {{nobody}}'))).toBe('unknown_placeholder');
    const src = '---\nversion: 2026-01-02\ntitle: {{nobody}}\ndescription: D\n---\n';
    expect(reasonOf(() => renderDocument(src, { values: values(), pendingText: PENDING }))).toBe(
      'unknown_placeholder',
    );
  });

  it('every placeholder of the three drafts is known', () => {
    const all = Object.fromEntries(
      PLACEHOLDER_NAMES.map((name) => [name, `value of ${name}`]),
    ) as Record<(typeof PLACEHOLDER_NAMES)[number], string>; // every name is set just above
    for (const page of LEGAL_PAGES) {
      const doc = renderDocument(draft(page.file), { values: all, pendingText: PENDING });
      expect(doc.bodyHtml, page.file).not.toContain('{{');
      expect(doc.bodyHtml, page.file).not.toContain(PENDING);
    }
  });
});

describe('contacts', () => {
  it('a sentence that needs a missing contact is left out, and the ones beside it stay', () => {
    expect(renderWithout('One. Write to {{supportEmail}} today. Two.')).toBe('<p>One. Two.</p>');
    expect(renderWithout('See [Support](/support). Write to {{supportEmail}}!')).toBe(
      '<p>See <a href="/support">Support</a>.</p>',
    );
    expect(renderWithout('Before.\n\nWrite to {{supportEmail}}.\n\nAfter.')).toBe(
      '<p>Before.</p>\n<p>After.</p>',
    );
    // In a list the item goes; a list with no item left goes with it.
    expect(renderWithout('- One\n- Write to {{supportEmail}} or {{postalAddress}}\n- Two')).toBe(
      '<ul><li>One</li><li>Two</li></ul>',
    );
    expect(renderWithout('- Write to {{supportEmail}} first')).toBe('');
    // With the contact given every sentence is there.
    expect(render('One. Write to {{supportEmail}}. Two.', { supportEmail: 'a@example.test' })).toBe(
      '<p>One. Write to a@example.test. Two.</p>',
    );
  });

  it('a section left with nothing goes with its heading, and only then', () => {
    expect(
      renderWithout('## A\n\nText.\n\n## B\n\nWrite to {{supportEmail}}.\n\n## C\n\nText.'),
    ).toBe('<h2>A</h2>\n<p>Text.</p>\n<h2>C</h2>\n<p>Text.</p>');
    expect(renderWithout('## A\n\nWrite to {{supportEmail}}.\n\n### B\n\nText.')).toBe(
      '<h2>A</h2>\n<h3>B</h3>\n<p>Text.</p>',
    );
    // A heading the document itself leaves empty stays.
    expect(renderWithout('## A\n\n## B')).toBe('<h2>A</h2>\n<h2>B</h2>');
  });

  it('a missing contact on a line of its own says so', () => {
    expect(renderWithout('- Email: {{supportEmail}}\n- {{dmcaAgentAddress}}')).toBe(
      `<ul><li>Email: ${PENDING}</li><li>${PENDING}</li></ul>`,
    );
  });

  it('a heading, a title and a description hold no contact, given or not', () => {
    for (const supportEmail of [null, 'a@example.test']) {
      expect(reasonOf(() => render('## Write to {{supportEmail}}', { supportEmail }))).toBe(
        'contact_in_heading',
      );
      for (const [title, description] of [
        ['{{supportEmail}}', 'D'],
        ['T', 'At {{postalAddress}}.'],
      ] as const) {
        const src = `---\nversion: 2026-01-02\ntitle: ${title}\ndescription: ${description}\n---\nx`;
        expect(
          reasonOf(() =>
            renderDocument(src, { values: values({ supportEmail }), pendingText: PENDING }),
          ),
        ).toBe('contact_in_heading');
      }
    }
  });

  it('no page prints the pending sentence inside a sentence, whichever contacts are missing', () => {
    const { dmcaAgent, childSafetyContact } = FIXTURE_CONTACTS;
    const missing: BrandContacts[] = [
      NULL_CONTACTS,
      { ...FIXTURE_CONTACTS, supportEmail: null },
      { ...FIXTURE_CONTACTS, postalAddress: null },
      { ...FIXTURE_CONTACTS, dmcaAgent: NULL_CONTACTS.dmcaAgent },
      { ...FIXTURE_CONTACTS, childSafetyContact: NULL_CONTACTS.childSafetyContact },
      { ...NULL_CONTACTS, dmcaAgent, childSafetyContact },
    ];
    for (const contacts of missing) {
      const pages = loadWith(contacts);
      const written = LEGAL_PAGES.map((page) => [page.file, pages.html[page.id]] as const);
      const ceiling = pages.withForm('support', renderCeilingNotice(contacts.supportEmail, t));
      for (const [file, html] of [...written, ['ceiling', ceiling] as const]) {
        // Only as a list line of its own: alone, or after a label and its colon.
        const lines = [...html.matchAll(/<li>(?:[A-Z][A-Za-z ]*: )?Not published yet\.<\/li>/g)];
        expect(count(html, PENDING.replace('.', '')), file).toBe(lines.length);
      }
    }
  });

  it('every contact null renders the pending sentence at each contact line', () => {
    const pages = loadWith(NULL_CONTACTS);
    for (const page of LEGAL_PAGES) {
      const src = draft(page.file);
      const spots = src
        .split('\n')
        .filter((line) => /^- (?:[^.{]*: )?\{\{[A-Za-z]+\}\}$/.test(line))
        .filter((line) => CONTACT_PLACEHOLDERS.some((name) => line.includes(`{{${name}}}`)));
      expect(count(pages.html[page.id], PENDING), page.file).toBe(spots.length);
    }
    expect(count(draft('privacy.md'), '{{supportEmail}}')).toBeGreaterThan(0);
    // The agent's and the child-safety contact's names fall back to the app name.
    const nulls = placeholderValues({
      appName: APP_NAME,
      publicUrl: PUBLIC_URL,
      contacts: NULL_CONTACTS,
    });
    expect(nulls.dmcaAgentName).toBe(APP_NAME);
    expect(nulls.childSafetyContactName).toBe(APP_NAME);
    expect(count(draft('terms.md'), '- {{dmcaAgentName}}')).toBe(1);
    expect(pages.html.terms).toContain(`<li>${APP_NAME}</li>`);
  });

  it('every contact set renders each value and no pending sentence', () => {
    const pages = loadWith(FIXTURE_CONTACTS);
    for (const page of LEGAL_PAGES) {
      expect(pages.html[page.id], page.file).not.toContain(PENDING);
    }
    expect(pages.html.privacy).toContain('<li>Email: support@example.test</li>');
    expect(pages.html.privacy).toContain(
      '<li>Postal address: 1 Fixture Way, Testville, ZZ 00000</li>',
    );
    expect(pages.html.terms).toContain('<li>Fixture Agent</li>');
    expect(pages.html.terms).toContain('<li>Email: agent@example.test</li>');
    expect(pages.html.terms).toContain(
      '<li>Postal address: 2 Fixture Lane, Testville, ZZ 00000</li>',
    );
    expect(pages.html['content-policy']).toContain('agent@example.test');
    expect(pages.html['content-policy']).toContain('<li>Email: support@example.test</li>');
  });

  it('a null dmcaAgent beside a set support email and postal address uses them for the agent', () => {
    const contacts: BrandContacts = {
      ...NULL_CONTACTS,
      supportEmail: 'support@example.test',
      postalAddress: '1 Fixture Way, Testville, ZZ 00000',
    };
    const filled = placeholderValues({ appName: APP_NAME, publicUrl: PUBLIC_URL, contacts });
    expect(filled.dmcaAgentEmail).toBe('support@example.test');
    expect(filled.dmcaAgentAddress).toBe('1 Fixture Way, Testville, ZZ 00000');
    expect(filled.dmcaAgentName).toBe(APP_NAME);
    expect(filled.dmcaAgentPhone).toBeNull();
    expect(filled.childSafetyContactEmail).toBe('support@example.test');
    const terms = loadWith(contacts).html.terms;
    expect(terms).toContain(`<li>${APP_NAME}</li>`);
    expect(terms).toContain('<li>Email: support@example.test</li>');
    expect(terms).toContain('<li>Postal address: 1 Fixture Way, Testville, ZZ 00000</li>');
    expect(terms).not.toContain(PENDING);
  });

  it('a contact value with markup is escaped', () => {
    const contacts: BrandContacts = { ...NULL_CONTACTS, supportEmail: '<b>x</b>' };
    const privacy = loadWith(contacts).html.privacy;
    expect(privacy).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(privacy).not.toContain('<b>x</b>');
  });

  it('each contact placeholder stands alone on a list line, after its label, or in a named sentence', () => {
    const contactNames = PLACEHOLDER_NAMES.filter(
      (name) => name !== 'appName' && name !== 'publicUrl',
    );
    for (const page of LEGAL_PAGES) {
      for (const written of draft(page.file).split('\n')) {
        const line = INLINE_CONTACT_SENTENCES.reduce(
          (rest, said) => rest.replace(said, ''),
          written,
        );
        if (contactNames.some((name) => line.includes(`{{${name}}}`))) {
          expect(line, page.file).toMatch(/^- (?:[A-Z][a-z]+(?: [a-z]+)*: )?\{\{[A-Za-z]+\}\}$/);
        }
      }
    }
  });

  it('pendingContactKeys names the null leaves only', () => {
    expect(pendingContactKeys(NULL_CONTACTS)).toEqual([
      'supportEmail',
      'postalAddress',
      'dmcaAgent.name',
      'dmcaAgent.address',
      'dmcaAgent.phone',
      'dmcaAgent.email',
      'childSafetyContact.name',
      'childSafetyContact.email',
    ]);
    expect(pendingContactKeys(FIXTURE_CONTACTS)).toEqual([]);
  });
});

describe('required content', () => {
  it('the privacy policy names every launch recipient', () => {
    const privacy = draft('privacy.md');
    const recipients = section(privacy, 'Who receives data');
    for (const name of [
      'Railway',
      'Tigris',
      'Resend',
      'Geoapify',
      'US Census Geocoder',
      'Anthropic',
      'Expo push service',
      "Expo's update service",
      'Apple',
      'Google',
      'OpenFreeMap',
      'Cloudflare',
      'GitHub',
      'NCMEC',
      'law enforcement',
    ]) {
      expect(recipients, name).toContain(name);
    }
    // One item per recipient, in one order.
    expect(items(recipients).map((item) => /^\*\*(.+?)\*\*/.exec(item)?.[1])).toEqual([
      'Railway',
      'Tigris',
      'Resend',
      'Geoapify',
      'The US Census Geocoder',
      'Anthropic',
      'The Expo push service',
      'Apple and Google sign-in',
      "Google's device backup",
      'OpenFreeMap',
      "Expo's update service",
      'GitHub',
      'The app stores',
      'NCMEC',
    ]);
    for (const text of [
      '**not** end-to-end encrypted',
      'never sold',
      'Do-not-track',
      '{{supportEmail}}',
    ]) {
      expect(privacy, text).toContain(text);
    }
  });

  it('the privacy policy states the backup, restore-log and media-trash periods', () => {
    const privacy = draft('privacy.md');
    const kept = section(privacy, 'How long we keep data');
    const deleting = section(privacy, 'Deleting your account');
    for (const text of [BACKUPS, REPLAY_LOG, REPLAY_SESSIONS, REPLAY_DEVICES, MEDIA_TRASH]) {
      expect(kept, text).toContain(text);
    }
    expect(items(kept)).toContain(MEDIA_TRASH);
    for (const text of [BACKUPS, REPLAY_LOG, REPLAY_CHATS, MEDIA_TRASH_ON_DELETION]) {
      expect(deleting, text).toContain(text);
    }
    for (const text of ['27 days', '35 days', '7 days']) {
      expect(privacy, text).toContain(text);
    }
    // Neither sentence would be true: only a request deletes an intimate image at once, and a
    // refused upload never enters the holding area.
    expect(privacy).not.toContain('when we remove an intimate image');
    expect(privacy).not.toContain('including an upload we refuse');
  });

  it('the privacy policy states every launch retention period', () => {
    const kept = section(draft('privacy.md'), 'How long we keep data');
    for (const [start, period] of RETENTION) {
      expect(itemOf(kept, start), start).toContain(period);
    }
    expect(items(kept)).toHaveLength(RETENTION.length);
    // Not every copy goes: the files saved by hand stay.
    expect(itemOf(kept, 'Candidate lists as officials published them:')).toContain('permanently');
    expect(itemOf(kept, 'Files that public agencies publish in bulk')).toContain(
      'the two newest copies of each file',
    );
    for (const words of [
      'for 180 days, a mark that you have signed in there with your email address',
      'Logging out clears all of these but the theme, the dismissed notices and that mark.',
    ]) {
      expect(itemOf(kept, 'On your device:')).toContain(words);
    }
    expect(kept).toContain('cleaned up once a week');
  });

  it('the privacy policy says who reads a message in a chat, and what stays of it', () => {
    const privacy = draft('privacy.md');
    const reading = section(privacy, 'Messages in discussions and groups');
    for (const text of [
      `up to ${String(REPORT_CONTEXT_BEFORE)} messages before it and ${String(REPORT_CONTEXT_AFTER)} after it`,
      `its latest ${String(CONVERSATION_REPORT_CONTEXT)} messages`,
      `kept for ${String(REMOVED_CONTENT_KEEP_DAYS)} days`,
      `until ${String(REPORTED_OBJECT_KEEP_DAYS)} days after the report is decided`,
      'never sent to the AI service',
      'each time is logged',
    ]) {
      expect(reading, text).toContain(text);
    }
    const kept = section(privacy, 'How long we keep data');
    expect(itemOf(kept, 'Messages you write in discussions and groups:')).toContain(
      `deleted after ${String(ROOM_ENDED_KEEP_DAYS)} days`,
    );
    expect(itemOf(kept, 'Messages you write in discussions and groups:')).toContain(
      'deleted after 24 hours',
    );
    expect(itemOf(kept, 'Messages you write in discussions and groups:')).toContain(
      'with no copy in the holding area',
    );
    expect(
      itemOf(section(privacy, 'Deleting your account'), 'An empty place where each message was'),
    ).toContain('without your name');
  });

  it('the privacy policy says who holds what when a report is open at deletion', () => {
    const deleting = section(draft('privacy.md'), 'Deleting your account');
    expect(itemOf(deleting, 'Content of yours that is under an open report')).toContain(
      'at most 30 days',
    );
    const childSafety = itemOf(deleting, 'If an open report is about child safety');
    for (const text of ['email address', 'sign-in identifiers', 'for the same time']) {
      expect(childSafety, text).toContain(text);
    }
    // The deletion page states the same list, word for word.
    const page = section(draft('delete-account.md'), 'What is kept');
    expect(items(page)).toEqual(items(deleting));
  });

  it('the privacy policy states what the map, the address services and the update service receive', () => {
    const recipients = section(draft('privacy.md'), 'Who receives data');
    const map = itemOf(recipients, '**OpenFreeMap**');
    expect(map).toContain('network address');
    expect(map).toContain('map area');
    expect(itemOf(recipients, '**Geoapify**')).toContain('no identifier');
    expect(itemOf(recipients, '**The US Census Geocoder**')).toContain('no identifier');
    const updates = itemOf(recipients, "**Expo's update service**");
    for (const text of [
      'network address',
      'platform',
      'app version',
      'a random identifier made for each install of the app',
      'any that recently failed to start',
      'last error',
    ]) {
      expect(updates, text).toContain(text);
    }
    const push = itemOf(recipients, '**The Expo push service**');
    for (const text of [
      'push token',
      'notification text',
      "the app's id",
      'a random identifier kept on your phone',
      'network address',
    ]) {
      expect(push, text).toContain(text);
    }
    const deviceBackup = itemOf(recipients, "**Google's device backup**");
    for (const text of ['public half', 'first 24 hours', 'until the session that made it ends']) {
      expect(deviceBackup, text).toContain(text);
    }
  });

  it('the privacy policy says what the AI provider receives and asks no permission it does not ask', () => {
    const privacy = draft('privacy.md');
    const provider = itemOf(section(privacy, 'Who receives data'), '**Anthropic**');
    for (const text of [
      'it screens bios that our keyword filter holds',
      'When someone reports a comment on an earlier post',
      'messages in chats are never sent',
      'employer, occupation and organization',
      'officials, candidates and their campaigns publish',
      'votes, bills, official acts and statements',
      'within 30 days',
      'up to 2 years',
      'up to 7 years',
    ]) {
      expect(provider, text).toContain(text);
    }
    for (const page of LEGAL_PAGES) {
      expect(draft(page.file), page.file).not.toMatch(/with your permission|only if you agree/i);
    }
  });

  it('the privacy policy says what sign-up asks and what a device keeps of its own', () => {
    const privacy = draft('privacy.md');
    const state = itemOf(section(privacy, 'What we collect'), '**State or territory.**');
    expect(state).toContain('do not store it');
    expect(itemOf(section(privacy, 'How long we keep data'), 'On your device:')).toContain(
      'the emojis you used last',
    );
  });

  it('the privacy policy says how public records and donors are handled', () => {
    const records = section(draft('privacy.md'), 'Public records we show');
    for (const text of [
      "never show or list an individual donor's name",
      'fewer than five individuals',
      'marked as written by AI',
      '[Support](/support)',
    ]) {
      expect(records, text).toContain(text);
    }
  });

  it('the privacy policy states the request-log retention as rechecked', () => {
    expect(count(draft('privacy.md'), REQUEST_LOGS)).toBe(1);
  });

  it('the privacy policy states the response period for requests', () => {
    expect(section(draft('privacy.md'), 'Your state privacy rights')).toContain(RESPONSE_PERIOD);
  });

  it('the terms state the repeat-infringer policy and the counter-notice address', () => {
    const copyright = section(draft('terms.md'), 'Copyright and repeat infringers');
    for (const text of [
      'We put material back no sooner than 10 and no later than 14 business days after we forward a valid counter-notice, unless the person who sent the notice tells us they have filed a court action.',
      'An account with three upheld copyright notices within 180 days is suspended.',
      '{{dmcaAgentAddress}}',
      '{{dmcaAgentEmail}}',
      'counter-notice',
      '](/dmca)',
    ]) {
      expect(copyright, text).toContain(text);
    }
  });

  it('the terms keep the zero-tolerance sentence and the parental-controls notice', () => {
    const terms = draft('terms.md');
    for (const text of [
      'We have zero tolerance for objectionable content and abusive users.',
      'As 47 U.S.C. 230(d) requires, we tell you that parental control protections, such as computer hardware, software or filtering services, are commercially available and may help limit access to material that is harmful to minors.',
      'This app is not affiliated with and does not represent any government or political entity.',
    ]) {
      expect(terms, text).toContain(text);
    }
  });

  it('the terms link every information page', () => {
    const html = loadWith(NULL_CONTACTS).html.terms;
    const start = html.indexOf('<h2>Related pages</h2>');
    expect(start).toBeGreaterThan(-1);
    const related = html.slice(start, html.indexOf('<h2>', start + 1));
    expect([...related.matchAll(/href="([^"]*)"/g)].map((match) => match[1])).toEqual([
      '/privacy',
      '/content-policy',
      '/child-safety',
      '/delete-account',
      '/dmca',
      '/support',
      '/report-intimate-image',
      '/credits',
    ]);
  });

  it('the content policy holds the policy line, every category and the 24-hour sentence', () => {
    const policy = draft('content-policy.md');
    for (const text of [
      'Hard criticism, satire and strong language about candidates, officials and their records stay up.',
      'Plain profanity is never a reason to hold or remove',
      'We decide on every report within 24 hours, and we tell the person who reported and the author the outcome.',
      '](/child-safety)',
      '](/report-intimate-image)',
      '](/dmca)',
    ]) {
      expect(policy, text).toContain(text);
    }
    const removed = section(policy, 'What we remove');
    expect([...removed.matchAll(/^### (.+)$/gm)].map((match) => match[1])).toEqual([
      'Harassment',
      'Threats',
      'Doxxing',
      'Impersonation',
      'Sexual content',
      'Violent content',
      'False claims about how, when or where to vote',
      'Manipulated media of a real candidate or official',
      'Intimate images shared without consent',
      'Child sexual abuse and exploitation',
      'Spam',
      'Copyright infringement',
    ]);
  });

  it('no document promises to read or screen a private chat, or that a sign-in brings one back', () => {
    const privacy = draft('privacy.md');
    const chats = section(privacy, 'Private chats');
    for (const text of [
      'It is end-to-end encrypted',
      'We cannot read it',
      'What we can see:',
      'for 60 days at most',
      'we cannot bring your private chats back',
      'you report the person, not a single message',
      'never what was written',
      'for at most 30 days after it began',
    ]) {
      expect(chats, text).toContain(text);
    }
    expect(
      itemOf(section(privacy, 'How long we keep data'), 'Private chats, encrypted:'),
    ).toContain('A request that nobody answers: 30 days.');
    expect(section(draft('terms.md'), 'Chats')).toContain(
      'Groups, discussions and the files in them are not end-to-end encrypted.',
    );
    for (const page of LEGAL_PAGES) {
      const text = draft(page.file);
      // The old name, a kind of group there is not, and three claims nobody has shown.
      expect(
        /direct message|private group|audited|quantum|independently reviewed/i.exec(text)?.[0],
        page.file,
      ).toBeUndefined();
      // What a passkey does for private chats stands in the privacy policy alone, in these two places.
      const others = text
        .split('\n')
        .filter(
          (line) =>
            !/^- \*\*(Passkeys|Email address)\.\*\*/.test(line) &&
            !(
              page.file === 'privacy.md' &&
              /^(Your chats are kept on your devices\. |- The encrypted copy of your private chats: )/.test(
                line,
              )
            ),
        );
      expect(others.join('\n'), page.file).not.toContain('passkey');
    }
  });

  it('the privacy policy says what the encrypted copy of private chats is, who opens it and what ends it', () => {
    const privacy = draft('privacy.md');
    const chats = section(privacy, 'Private chats');
    for (const text of [
      'we also keep an encrypted copy of them on our servers',
      'Only those passkeys and your own devices can open it, and we cannot.',
      'which of your devices changed it',
      'If you lose those passkeys and all of your devices, we cannot bring your private chats back',
      'signing in another way brings back your account, not the chats',
      'There, the protection also depends on us sending you the right one.',
    ]) {
      expect(chats, text).toContain(text);
    }
    const kept = itemOf(
      section(privacy, 'How long we keep data'),
      'The encrypted copy of your private chats:',
    );
    expect(kept).toContain('the old copy stays for 30 days at most');
    expect(kept).toContain(
      'A passkey you remove can open the copy as it was until then for 30 days',
    );
    expect(kept).toContain('a device you remove gets nothing more from it');
    for (const file of ['privacy.md', 'delete-account.md']) {
      expect(draft(file), file).toContain('and their encrypted copy already hold stays there.');
    }
  });

  it('the privacy policy says what is kept about a passkey, and promises nothing of lost chats there', () => {
    const lines = draft('privacy.md').split('\n');
    const passkeys = lines.find((line) => line.startsWith('- **Passkeys.**')) ?? '';
    expect(passkeys).toContain('its public half');
    expect(passkeys).toContain('The secret half never reaches us.');
    expect(passkeys).toContain(`is kept for ${String(REMOVED_PASSKEY_KEEP_DAYS)} days`);
    const address = lines.find((line) => line.startsWith('- **Email address.**')) ?? '';
    expect(address).toContain('An account with a passkey alone has no address unless you add one.');
    expect(`${passkeys} ${address}`).not.toMatch(/bring|back up|restore|recover/i);
  });

  it('the privacy policy says what the key log keeps for good and whom that leads to', () => {
    const privacy = draft('privacy.md');
    expect(section(privacy, 'Private chats')).toContain('is written into a log that only grows');
    expect(
      itemOf(section(privacy, 'How long we keep data'), 'The key log of private chats:'),
    ).toContain('The codes made from them stay for good');
    const stays = itemOf(section(privacy, 'Deleting your account'), 'The codes in the key log');
    expect(stays).toContain('one from each handle you have had');
    expect(stays).toContain('Without a key that we hold');
  });

  it('the content policy says that every first private message waits, also from somebody followed', () => {
    const messages = section(draft('content-policy.md'), 'Messages');
    expect(messages).toContain('always waits until you accept it on your device');
    expect(messages).not.toContain('from someone you do not follow waits');
  });

  it('sends nobody to a list of requests, or to a report the app does not have', () => {
    expect(section(draft('content-policy.md'), 'Messages')).toContain(
      'Until then it stands in your list of chats.',
    );
    expect(section(draft('child-safety.md'), 'How to report')).toContain(
      'from the menu of the chat. That blocks them',
    );
    for (const page of LEGAL_PAGES) {
      expect(draft(page.file), page.file).not.toMatch(
        /under a request|among your requests|report the image in the app|use Report in the app/i,
      );
    }
  });

  it('each document that names the ways to report names the menu of a profile', () => {
    expect(section(draft('child-safety.md'), 'How to report')).toContain(
      'use Report in the menu of that profile',
    );
    expect(draft('terms.md')).toContain("and another person's profile.");
    for (const file of ['content-policy.md', 'terms.md']) {
      expect(draft(file), file).toContain('report it in the chat or on the profile it is in');
      expect(draft(file), file).not.toContain('in the chat it is in');
    }
  });

  it('each document that explains a report says that a private chat has none on a message', () => {
    for (const file of ['privacy.md', 'terms.md', 'content-policy.md', 'child-safety.md']) {
      expect(draft(file), file).toContain('In a private chat you report the person');
    }
    for (const page of LEGAL_PAGES) {
      expect(draft(page.file), page.file).not.toMatch(/report on any message/i);
    }
  });

  it('the documents that changed with private chats take their date from one place', () => {
    const current = LEGAL_PAGES.filter((page) =>
      draft(page.file).startsWith('---\nversion: current\n'),
    );
    expect(current.map((page) => page.id)).toEqual([
      'privacy',
      'terms',
      'content-policy',
      'child-safety',
      'delete-account',
    ]);
    const { html } = loadWith(NULL_CONTACTS);
    for (const page of current) {
      expect(html[page.id], page.id).toContain(
        `<p>Effective date: ${formatDate(LEGAL_DATE, 'en', 'long')}</p>`,
      );
    }
  });

  it('the legal documents share one effective date', () => {
    const { terms, content_policy, privacy_policy } = LEGAL_VERSIONS;
    expect(terms).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(content_policy).toBe(terms);
    expect(privacy_policy).toBe(terms);
  });

  it('the final documents carry no draft wording', () => {
    // The bracketed letters keep the pattern from matching itself.
    const pattern = /\b(draft|drafts|t[b]d|to[d]o|placeholder|lorem)\b/i;
    for (const page of LEGAL_PAGES) {
      expect(pattern.exec(draft(page.file))?.[0], page.file).toBeUndefined();
    }
  });

  it('the drafts use no top-level heading', () => {
    for (const page of LEGAL_PAGES) {
      const lines = draft(page.file).split('\n');
      expect(
        lines.filter((line) => line.startsWith('# ')),
        page.file,
      ).toEqual([]);
    }
    // So the page's one h1 is the front matter's title.
    const pages = loadWith(NULL_CONTACTS);
    for (const page of LEGAL_PAGES) {
      expect(count(pages.html[page.id], '<h1>'), page.file).toBe(1);
    }
  });

  it('the documents link only to pages that exist', () => {
    // The nine document pages, and the app's sign-in screen on its way to the deletion screen.
    const existing: string[] = [...LEGAL_PAGES.map((page) => page.path), DELETE_ACCOUNT_SIGN_IN];
    expect(existing).toHaveLength(10);
    for (const page of LEGAL_PAGES) {
      const { bodyHtml } = renderDocument(draft(page.file), {
        values: values(),
        pendingText: PENDING,
      });
      const hrefs = [...bodyHtml.matchAll(/href="([^"]*)"/g)].map((match) => match[1] ?? '');
      for (const href of hrefs.filter((link) => link.startsWith('/'))) {
        expect(existing, `${page.file} ${href}`).toContain(href);
      }
    }
  });

  it('the drafts name the app only through its placeholder', () => {
    for (const page of LEGAL_PAGES) {
      const src = draft(page.file);
      for (const variant of ['development', 'staging', 'production'] as const) {
        expect(src, page.file).not.toContain(brandVariant(variant).displayName);
      }
      expect(src, page.file).not.toContain(BRAND.displayName);
    }
  });
});

describe('what the documents say without the feed', () => {
  const EXCEPTION =
    'except that the author of a post can still see its comments in an older version of the app';

  it('each says who still sees earlier posts, with the one exception', () => {
    for (const file of ['privacy.md', 'content-policy.md', 'terms.md']) {
      const said = draft(file)
        .split('\n')
        .filter((line) => /shown to no one/.test(line));
      expect(said, file).toHaveLength(1);
      expect(said[0], file).toContain(EXCEPTION);
    }
  });

  it('the issue picks order offices and campaigns, and no feed', () => {
    const picks = draft('privacy.md')
      .split('\n')
      .filter((line) => line.startsWith('- **Issue picks.**'));
    expect(picks).toHaveLength(1);
    expect(picks[0]).toContain('which offices and campaigns come first in Explore');
    expect(picks[0]).toContain('which votes you are told about');
    expect(picks[0]).not.toContain('feed');
  });

  it('promises a deletion on request only where the address to ask at is given', () => {
    const asked = {
      privacy: [
        'To have a post, a repost or a comment of yours deleted, write to support@example.test',
        'A post, a repost or a comment that you ask us at support@example.test to delete',
        'its id or its link, or its date and its words',
      ],
      terms: ['To have one deleted sooner, email support@example.test'],
      'content-policy': ['You can appeal a decision by email to support@example.test.'],
    } as const;
    const given = loadWith(FIXTURE_CONTACTS).html;
    const without = loadWith(NULL_CONTACTS).html;
    for (const id of ['privacy', 'terms', 'content-policy'] as const) {
      for (const text of asked[id]) {
        expect(given[id], id).toContain(text);
      }
      // No address, no promise, and nobody is sent to one that is not there.
      expect(without[id], id).not.toMatch(
        /deleted sooner|at your request|ask us at|appeal a decision|its id or its link/,
      );
      expect(given[id], id).not.toMatch(/support address (?:below|at the top)/);
      expect(without[id], id).not.toMatch(/support address (?:below|at the top)/);
      // What stays true without it.
      expect(without[id].replaceAll(/<[^>]*>/g, ''), id).toMatch(/shown to no one/);
    }
    expect(without.privacy).toContain('deleted with your account');
    expect(draft('privacy.md')).not.toContain('deleted at your request');
    // deleteForAuthor keeps what is reported, asked to be removed or held by law, and the text says so.
    expect(draft('privacy.md')).toContain(
      'We keep one that was reported, or that we were asked to remove, until that is decided, and one the law requires us to preserve for as long as it does.',
    );
  });
});

describe('start-up', () => {
  function capture(): { logger: ReturnType<typeof createLogger>; lines: string[] } {
    const lines: string[] = [];
    const logger = createLogger({
      service: 'api',
      level: 'debug',
      sink: (line) => {
        lines.push(line);
      },
    });
    return { logger, lines };
  }

  it('the API starts with every contact null in each APP_ENV', () => {
    for (const appEnv of ['local', 'ci', 'staging', 'production'] as const) {
      const { logger } = capture();
      const pages = prepareLegalDocuments({
        dir: DOCUMENTS_DIR,
        appName: APP_NAME,
        publicUrl: PUBLIC_URL,
        contacts: NULL_CONTACTS,
        t,
        appEnv,
        logger,
      });
      expect(Object.keys(pages.html).sort(), appEnv).toEqual(
        LEGAL_PAGES.map((page) => page.id).sort(),
      );
      expect(Object.keys(pages.html), appEnv).toHaveLength(9);
      for (const html of Object.values(pages.html)) {
        expect(html.startsWith('<!doctype html>'), appEnv).toBe(true);
      }
    }
  });

  it('contacts_pending is logged only on staging and production, with key names and no value', () => {
    const run = (appEnv: AppEnv, contacts: BrandContacts): Record<string, unknown>[] => {
      const { logger, lines } = capture();
      prepareLegalDocuments({
        dir: DOCUMENTS_DIR,
        appName: APP_NAME,
        publicUrl: PUBLIC_URL,
        contacts,
        t,
        appEnv,
        logger,
      });
      return lines.map((line) => JSON.parse(line) as Record<string, unknown>); // logger lines are JSON objects
    };
    for (const appEnv of ['staging', 'production'] as const) {
      const lines = run(appEnv, NULL_CONTACTS);
      expect(lines, appEnv).toHaveLength(1);
      expect(lines[0]).toMatchObject({ level: 'warn', event: 'contacts_pending' });
      expect(lines[0]?.['keys']).toContain('supportEmail');
    }
    for (const appEnv of ['local', 'ci'] as const) {
      expect(run(appEnv, NULL_CONTACTS), appEnv).toEqual([]);
    }
    const withSupport: BrandContacts = { ...NULL_CONTACTS, supportEmail: 'support@example.test' };
    const { logger, lines } = capture();
    prepareLegalDocuments({
      dir: DOCUMENTS_DIR,
      appName: APP_NAME,
      publicUrl: PUBLIC_URL,
      contacts: withSupport,
      t,
      appEnv: 'production',
      logger,
    });
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>; // one JSON log line
    expect(parsed['keys']).not.toContain('supportEmail');
    expect(parsed['keys']).toContain('postalAddress');
    expect(lines.join('\n')).not.toContain('support@example.test');
  });

  it('a version that differs from LEGAL_VERSIONS stops the load', () => {
    const dir = mkdtempSync(join(tmpdir(), 'legal-documents-'));
    temporaryDirs.push(dir);
    mkdirSync(join(dir, 'en'));
    for (const page of LEGAL_PAGES) {
      copyFileSync(join(DOCUMENTS_DIR, 'en', page.file), join(dir, 'en', page.file));
    }
    const privacy = draft('privacy.md').replace('version: current', 'version: 2000-01-01');
    expect(privacy).toContain('version: 2000-01-01');
    writeFileSync(join(dir, 'en', 'privacy.md'), privacy);
    const error: unknown = (() => {
      try {
        loadLegalDocuments({
          dir,
          appName: APP_NAME,
          publicUrl: PUBLIC_URL,
          contacts: NULL_CONTACTS,
          t,
        });
      } catch (caught) {
        return caught;
      }
      return null;
    })();
    expect(error).toBeInstanceOf(DocumentError);
    expect(error).toMatchObject({ reason: 'front_matter', file: 'privacy.md' });
  });

  it('a missing file stops the load and names the file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'legal-documents-'));
    temporaryDirs.push(dir);
    mkdirSync(join(dir, 'en'));
    copyFileSync(join(DOCUMENTS_DIR, 'en', 'privacy.md'), join(dir, 'en', 'privacy.md'));
    expect(() =>
      loadLegalDocuments({
        dir,
        appName: APP_NAME,
        publicUrl: PUBLIC_URL,
        contacts: NULL_CONTACTS,
        t,
      }),
    ).toThrow(expect.objectContaining({ reason: 'front_matter', file: 'terms.md' }));
  });
});

describe('the page', () => {
  const chrome = {
    appName: APP_NAME,
    publicUrl: PUBLIC_URL,
    path: '/terms',
    documentTitle: `Terms of use | ${APP_NAME}`,
    effectiveDate: 'Effective date: January 2, 2026',
    footer: [
      { href: '/privacy', label: 'Privacy policy' },
      { href: '/terms', label: 'Terms of use' },
      { href: '/content-policy', label: 'Content policy' },
    ],
    previewImage: {
      url: 'https://app.example.test/og/default/site.png?v=0123456789abcdef',
      alt: 'See who represents you.',
    },
  };

  it('the page carries the title, description, canonical link and the stylesheet unchanged', () => {
    const html = buildDocumentPage(
      {
        version: '2026-01-02',
        title: 'Terms of use',
        description: 'The "rules".',
        bodyHtml: '<p>x</p>',
      },
      chrome,
    );
    expect(
      html.startsWith('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">'),
    ).toBe(true);
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
    expect(html).toContain(`<title>Terms of use | ${APP_NAME}</title>`);
    expect(html).toContain('<meta name="description" content="The &quot;rules&quot;.">');
    expect(html).toContain('<link rel="canonical" href="https://app.example.test/terms">');
    const start = html.indexOf('<style>') + '<style>'.length;
    const end = html.indexOf('</style>');
    expect(html.slice(start, end)).toBe(DOCUMENT_PAGE_CSS);
    expect(count(html, '<style')).toBe(1);
    // The header is the lockup: the mark's tile, then the name, as one link home.
    expect(html).toContain('<header><a href="/"><svg ');
    expect(html).toContain(
      `</svg>${APP_NAME}</a></header>\n<main><article>\n<h1>Terms of use</h1>\n<p>Effective date: January 2, 2026</p>\n<p>x</p>\n</article></main>`,
    );
    expect(count(html, '<svg')).toBe(1);
    expect(html).not.toContain('<script');
    expect(html).not.toContain(' class=');
    expect(html).not.toContain(' style=');
  });

  it('the footer lists the three pages in order and marks the current one', () => {
    const html = buildDocumentPage(
      { version: '2026-01-02', title: 'T', description: 'D', bodyHtml: '' },
      chrome,
    );
    expect(html).toContain(
      '<footer><a href="/privacy">Privacy policy</a><a href="/terms" aria-current="page">Terms of use</a><a href="/content-policy">Content policy</a></footer>',
    );
  });

  it('a hostile title and app name are escaped', () => {
    const html = buildDocumentPage(
      {
        version: '2026-01-02',
        title: '</title><script>x</script>',
        description: 'D',
        bodyHtml: '',
      },
      { ...chrome, appName: '<b>App</b>', documentTitle: '<t>' },
    );
    expect(html).not.toContain('<script');
    expect(html).toContain('<title>&lt;t&gt;</title>');
    expect(html).toContain('</svg>&lt;b&gt;App&lt;/b&gt;</a></header>');
  });
});

describe('the default preview image', () => {
  const IMAGE_TAGS = [
    'property="og:image"',
    'property="og:image:width"',
    'property="og:image:height"',
    'property="og:image:type"',
    'property="og:image:alt"',
    'name="twitter:image"',
    'name="twitter:image:alt"',
  ] as const;

  /** The content attribute of the one meta tag that carries the attribute. */
  function metaContent(html: string, attribute: string): string | null {
    const tags = html.match(new RegExp(`<meta ${attribute} content="([^"]*)">`, 'g')) ?? [];
    expect(tags, attribute).toHaveLength(1);
    return /content="([^"]*)"/.exec(tags[0] ?? '')?.[1] ?? null;
  }

  it('document pages carry the default preview image tags', () => {
    const pages = loadWith(NULL_CONTACTS);
    const url = `${PUBLIC_URL}/og/default/site.png?v=${defaultPreviewDataHash(PUBLIC_URL, 'en')}`;
    for (const page of LEGAL_PAGES) {
      const html = pages.html[page.id];
      const positions = IMAGE_TAGS.map((tag) => html.indexOf(`<meta ${tag} `));
      expect(
        positions.every((position) => position > 0),
        page.id,
      ).toBe(true);
      expect(
        [...positions].sort((a, b) => a - b),
        page.id,
      ).toEqual(positions);
      expect(metaContent(html, 'property="og:image"')).toBe(url);
      expect(metaContent(html, 'name="twitter:image"')).toBe(url);
      expect(metaContent(html, 'property="og:image:alt"')).toBe('See who represents you.');
      expect(metaContent(html, 'name="twitter:image:alt"')).toBe('See who represents you.');
      expect(metaContent(html, 'property="og:image:width"')).toBe('1200');
      expect(metaContent(html, 'property="og:image:height"')).toBe('630');
      expect(metaContent(html, 'property="og:image:type"')).toBe('image/png');
    }
  });

  it('the image tags sit between the canonical link and the stylesheet', () => {
    const pages = loadWith(NULL_CONTACTS);
    for (const page of LEGAL_PAGES) {
      const html = pages.html[page.id];
      const image = html.indexOf('<meta property="og:image"');
      expect(image, page.id).toBeGreaterThan(html.indexOf('rel="canonical"'));
      expect(image, page.id).toBeLessThan(html.indexOf('<style>'));
      expect(html.indexOf('rel="canonical"'), page.id).toBeGreaterThan(0);
    }
  });

  it('the image tags are escaped', () => {
    const hostile = 'A "quoted" <b>title</b>';
    // The real catalog for every key but the preview's title.
    const i18n = createI18n({ lng: 'en' });
    const hostileT = i18n.getFixedT('en');
    // Every instance reads the one catalog, so the title is put back.
    const title = i18n.getFixedT('en', 'cards')('preview.defaultTitle');
    onTestFinished(() => {
      i18n.addResource('en', 'cards', 'preview.defaultTitle', title);
    });
    i18n.addResource('en', 'cards', 'preview.defaultTitle', hostile);
    const pages = loadLegalDocuments({
      dir: DOCUMENTS_DIR,
      appName: APP_NAME,
      publicUrl: PUBLIC_URL,
      contacts: NULL_CONTACTS,
      t: hostileT,
    });
    for (const page of LEGAL_PAGES) {
      const html = pages.html[page.id];
      const escaped = 'A &quot;quoted&quot; &lt;b&gt;title&lt;/b&gt;';
      expect(metaContent(html, 'property="og:image:alt"')).toBe(escaped);
      expect(metaContent(html, 'name="twitter:image:alt"')).toBe(escaped);
      expect(html).not.toContain('<b>');
    }
  });
});

// The credits of the lobbying and state finance sources (CTL-115). The /credits page that shows
// them with ATTRIBUTION.md is E-WEB-29's; until it is served, the two lists it is built from are
// checked here.
const ATTRIBUTION_FILE = fileURLToPath(new URL('../../../../../ATTRIBUTION.md', import.meta.url));
const LDA_STATEMENT =
  'Senate Office of Public Records cannot vouch for the data or analyses derived from these data ' +
  'after the data have been retrieved from LDA.gov';
/** Each state finance dataset's publisher and the origin of its URL. */
const STATE_FINANCE_CREDITS = [
  { publisher: 'Washington State Public Disclosure Commission', url: 'https://data.wa.gov/' },
  { publisher: 'Texas Ethics Commission', url: 'https://prd.tecprd.ethicsefile.com/' },
  { publisher: 'Virginia Department of Elections', url: 'https://apps.elections.virginia.gov/' },
  { publisher: 'North Carolina State Board of Elections', url: 'https://cf.ncsbe.gov/' },
  { publisher: 'Louisiana Board of Ethics', url: 'https://www.ethics.la.gov/' },
] as const;

function isGov(url: string | null): boolean {
  return url !== null && new URL(url).hostname.endsWith('.gov');
}

describe('source credits', () => {
  it('credits carry the lobbying and state finance sources', () => {
    const attribution = readFileSync(ATTRIBUTION_FILE, 'utf8');
    expect(count(attribution, LDA_STATEMENT)).toBe(1);
    const ldaLine = attribution.split('\n').find((line) => line.includes(LDA_STATEMENT));
    expect(ldaLine).toBe(
      `- Lobbying disclosure filings, Office of the Clerk, U.S. House of Representatives. ${LDA_STATEMENT}: https://disclosurespreview.house.gov/`,
    );
    const names = SOURCE_CREDITS.map((credit) => credit.name);
    for (const publisher of [
      'Office of the Clerk, U.S. House of Representatives',
      ...STATE_FINANCE_CREDITS.map((credit) => credit.publisher),
    ]) {
      expect(names, publisher).toContain(publisher);
    }
    expect(names.filter((name) => name.includes(LDA_STATEMENT))).toHaveLength(1);
    // Every credit is a line of ATTRIBUTION.md, so a page built from either names every source.
    for (const credit of SOURCE_CREDITS) {
      const line = credit.url === null ? `- ${credit.name}` : `- ${credit.name}: ${credit.url}`;
      expect(attribution, credit.name).toContain(`${line}\n`);
    }
    // The .gov sources list is the credits whose URL host ends .gov, the new ones among them.
    const government = SOURCE_CREDITS.filter((credit) => isGov(credit.url)).map(
      (credit) => credit.url,
    );
    for (const url of [
      'https://disclosurespreview.house.gov/',
      'https://data.wa.gov/',
      'https://apps.elections.virginia.gov/',
      'https://cf.ncsbe.gov/',
      'https://www.ethics.la.gov/',
    ]) {
      expect(government, url).toContain(url);
    }
    expect(government).not.toContain('https://prd.tecprd.ethicsefile.com/');
  });

  it("each state dataset's credit name equals its publisher", () => {
    for (const { publisher, url } of STATE_FINANCE_CREDITS) {
      const credits = SOURCE_CREDITS.filter((credit) => credit.url === url);
      expect(credits.length, url).toBeGreaterThan(0);
      for (const credit of credits) {
        expect(credit.name, url).toBe(publisher);
      }
    }
  });
});

// The six information pages and the two forms (TEST-documents). Visibly fake contacts, never real ones.
const PAGE_CONTACTS: BrandContacts = {
  supportEmail: 'support@example.test',
  postalAddress: 'Fixture Address, 1 Example Street, Example City, ZZ 00000',
  dmcaAgent: {
    name: 'Fixture Agent',
    address: 'Fixture Agent Address',
    phone: '+1 555 0100',
    email: 'dmca@example.test',
  },
  childSafetyContact: { name: 'Fixture Safety Lead', email: 'safety@example.test' },
};
const NEW_PAGES = [
  'child-safety.md',
  'delete-account.md',
  'dmca.md',
  'credits.md',
  'support.md',
  'report-intimate-image.md',
] as const;
const FOOTER_HREFS = [
  '/privacy',
  '/terms',
  '/content-policy',
  '/child-safety',
  '/delete-account',
  '/dmca',
  '/support',
  '/report-intimate-image',
  '/credits',
];
const NOT_AFFILIATED =
  'This app is not affiliated with and does not represent any government or political entity.';
const FIXTURE_TOKEN = 'fixture.token';

function isGovernment(url: string | null): boolean {
  return url !== null && new URL(url).hostname.endsWith('.gov');
}

/** The lines of ATTRIBUTION.md that carry a credit: not empty, not a heading, not a comment. */
function attributionLines(): string[] {
  return readFileSync(ATTRIBUTION_FILE, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '' && !line.startsWith('#') && !line.startsWith('<!--'));
}

describe('the information pages', () => {
  it('every new document has valid front matter', () => {
    const files: string[] = LEGAL_PAGES.map((page) => page.file);
    for (const file of NEW_PAGES) {
      expect(files, file).toContain(file);
      const doc = renderDocument(draft(file), { values: values(), pendingText: PENDING });
      expect(doc.version, file).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(doc.title.trim(), file).not.toBe('');
      expect(doc.description.trim(), file).not.toBe('');
      expect(draft(file).split('---')[1], file).not.toContain('{{');
    }
  });

  it('child safety names the app, the route and the contact', () => {
    const page = loadWith(PAGE_CONTACTS).html['child-safety'];
    expect(page).toContain(APP_NAME);
    expect(page).toContain(
      'To report a message in a group or discussion, use Report on it and choose the child safety reason.',
    );
    expect(page).toContain(
      'We cannot see the messages, so write to support@example.test with what happened.',
    );
    expect(page).toContain('You can also email support@example.test.');
    expect(page).toContain('<li>Fixture Safety Lead</li>');
    expect(page).toContain('<li>Email: safety@example.test</li>');
    expect(page).toContain('zero tolerance');
    expect(page).toContain('CyberTipline');

    const pending = loadWith(NULL_CONTACTS).html['child-safety'];
    expect(pending).toContain(`<li>${APP_NAME}</li>`);
    expect(pending).toContain(`<li>Email: ${PENDING}</li>`);
    expect(pending).not.toContain('You can also email');
    expect(pending).toContain('A child safety report goes to our reviewers at once');
  });

  it('delete account links to sign-in then deletion', () => {
    const page = loadWith(PAGE_CONTACTS).html['delete-account'];
    expect(page).toContain(`<a href="${DELETE_ACCOUNT_SIGN_IN}">Sign in</a>`);
    expect(page).toContain('Deletion finishes within 24 hours and cannot be undone.');
    expect(page).toContain(
      'If you cannot sign in, email support@example.test from the address on the account.',
    );
    expect(page).toContain('27 days');
    expect(page).toContain('35 days');
    expect(page).toContain(REPLAY_CHATS);
    const pending = loadWith(NULL_CONTACTS).html['delete-account'];
    expect(pending).not.toContain('If you cannot sign in');
    expect(pending).toContain('is deleted within 7 days.');
  });

  it('dmca shows the agent once given', () => {
    const page = loadWith(PAGE_CONTACTS).html.dmca;
    expect(page).toContain('Send copyright notices to:');
    expect(page).toContain('<li>Fixture Agent</li>');
    expect(page).toContain('<li>Fixture Agent Address</li>');
    expect(page).toContain('<li>Phone: +1 555 0100</li>');
    expect(page).toContain('<li>Email: dmca@example.test</li>');
    expect(page).not.toContain(PENDING);
  });

  it('dmca falls back to the support contact', () => {
    const page = loadWith({
      ...NULL_CONTACTS,
      supportEmail: PAGE_CONTACTS.supportEmail,
      postalAddress: PAGE_CONTACTS.postalAddress,
    }).html.dmca;
    expect(page).toContain(`<li>${APP_NAME}</li>`);
    expect(page).toContain('<li>Fixture Address, 1 Example Street, Example City, ZZ 00000</li>');
    expect(page).toContain(`<li>Phone: ${PENDING}</li>`);
    expect(page).toContain('<li>Email: support@example.test</li>');
    const pending = loadWith(NULL_CONTACTS).html.dmca;
    expect(pending.startsWith('<!doctype html>')).toBe(true);
    expect(pending).toContain(`<li>${APP_NAME}</li>`);
  });

  it('dmca states the notice, counter-notice and repeat-infringer rules', () => {
    const page = loadWith(PAGE_CONTACTS).html.dmca;
    const lists = [...page.matchAll(/<ol>([\s\S]*?)<\/ol>/g)].map((match) => match[1] ?? '');
    expect(count(lists[0] ?? '', '<li>')).toBe(6);
    expect(count(lists[1] ?? '', '<li>')).toBe(4);
    expect(page).toContain('512(c)(3)');
    expect(page).toContain('512(g)(3)');
    expect(page).toContain(
      'We put the material back no sooner than 10 and no later than 14 business days after we forward a valid counter-notice, unless the person who sent the notice tells us they have filed a court action.',
    );
    expect(page).toContain(
      'Repeat infringers: an account with three upheld notices within 180 days is suspended.',
    );
  });

  it('credits hold every source and the map credits', () => {
    const lines = draft('credits.md').split('\n');
    const credited = attributionLines();
    expect(credited.length).toBeGreaterThan(0);
    for (const line of credited) {
      expect(lines, line).toContain(line);
    }
    const page = loadWith(NULL_CONTACTS).html.credits;
    for (const credit of SOURCE_CREDITS) {
      const name = credit.name
        .replaceAll('&', '&amp;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
      expect(page, credit.name).toContain(name);
      if (isGovernment(credit.url)) {
        expect(page, credit.name).toContain(`href="${String(credit.url)}"`);
      }
    }
    const government = /<h2>Government websites<\/h2>\n<ul>([\s\S]*?)<\/ul>/.exec(page)?.[1] ?? '';
    expect(government).not.toBe('');
    for (const href of government.matchAll(/href="([^"]*)"/g)) {
      expect(isGovernment(href[1] ?? null), href[1]).toBe(true);
    }
    for (const href of [
      'https://openfreemap.org',
      'https://openmaptiles.org',
      'https://www.openstreetmap.org/copyright',
    ]) {
      expect(page).toContain(`href="${href}"`);
    }
    for (const name of ['OpenFreeMap', 'OpenMapTiles', 'OpenStreetMap']) {
      expect(page).toContain(name);
    }
    expect(page).toContain(`<p>${NOT_AFFILIATED}</p>`);
  });

  it('support gives both contacts and the request heading', () => {
    const page = loadWith(PAGE_CONTACTS).html.support;
    expect(page).toContain('<li>Email: support@example.test</li>');
    expect(page).toContain(
      '<li>Postal address: Fixture Address, 1 Example Street, Example City, ZZ 00000</li>',
    );
    expect(page).toContain('<h2>Request a correction or removal</h2>');
    expect(page).toContain('Photo and address requests are honoured within 5 business days.');
    const pending = loadWith(NULL_CONTACTS).html.support;
    expect(pending).toContain(`<li>Email: ${PENDING}</li>`);
    expect(pending).toContain(`<li>Postal address: ${PENDING}</li>`);
  });

  it('report intimate image states the clock', () => {
    const page = loadWith(NULL_CONTACTS).html['report-intimate-image'];
    expect(page).toContain('We review every request within 48 hours.');
  });

  it('every page links the nine pages in order', () => {
    const pages = loadWith(NULL_CONTACTS);
    for (const page of LEGAL_PAGES) {
      const footer = /<footer>([\s\S]*)<\/footer>/.exec(pages.html[page.id])?.[1] ?? '';
      const hrefs = [...footer.matchAll(/<a href="([^"]+)"/g)].map((match) => match[1]);
      expect(hrefs, page.id).toEqual(FOOTER_HREFS);
      expect(footer, page.id).toContain(`<a href="${page.path}" aria-current="page">`);
    }
    expect(LEGAL_PAGES.map((page) => page.path)).toEqual(FOOTER_HREFS);
  });

  it('a form page carries its form after the document', () => {
    const pages = loadWith(NULL_CONTACTS);
    const html = pages.withForm('support', '<form>x</form>');
    expect(html).toContain('</article><form>x</form></main>');
    expect(pages.html.support).toContain('</article></main>');
    expect(pages.supportEmail).toBeNull();
    expect(loadWith(PAGE_CONTACTS).supportEmail).toBe('support@example.test');
  });
});

describe('the public forms', () => {
  const hostile = '"><script>x</script>';
  const escaped = '&quot;&gt;&lt;script&gt;x&lt;/script&gt;';

  it('the forms escape every value', () => {
    const html = renderSupportForm(
      {
        token: FIXTURE_TOKEN,
        values: { kind: 'photo', fullName: hostile, contact: hostile, url: hostile },
        errors: { fullName: 'common:legalPages.fieldErrorFullName' },
        notice: null,
      },
      t,
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain(`value="${escaped}"`);
    expect(html).toContain(
      `<input name="fullName" autocomplete="name" maxlength="200" required value="${escaped}" aria-invalid="true" aria-describedby="fullName-error"></label>\n<p role="alert" id="fullName-error">Enter your full name.</p>`,
    );
    expect(html).toContain('<input name="website" tabindex="-1" autocomplete="off" value="">');
    expect(html).not.toContain('type="hidden" name="website"');
    expect(html).toContain('<input type="hidden" name="formToken" value="fixture.token">');
    expect(html).toContain('<form method="post" action="/support">');
    expect(html).toContain('<input type="radio" name="kind" value="photo" checked>');
    expect(html).toContain(
      '<button type="submit" formaction="/support#request">Send request</button>',
    );
    // No error sits inside a label.
    for (const label of html.matchAll(/<label>([\s\S]*?)<\/label>/g)) {
      expect(label[1]).not.toContain('role="alert"');
    }
    const image = renderIntimateImageForm(
      { token: FIXTURE_TOKEN, values: { description: hostile }, errors: {}, notice: null },
      t,
    );
    expect(image).not.toContain('<script>');
    expect(image).toContain(`>${escaped}</textarea>`);
  });

  it('every field with an error names it, and a field without one names none', () => {
    const errors = {
      kind: 'common:legalPages.fieldErrorKind',
      fullName: 'common:legalPages.fieldErrorFullName',
      contact: 'common:legalPages.fieldErrorContact',
      url: 'common:legalPages.fieldErrorUrl',
      description: 'common:legalPages.fieldErrorDescription',
      affirm: 'common:legalPages.fieldErrorAffirm',
    };
    const input = { token: FIXTURE_TOKEN, values: {}, errors, notice: null };
    for (const [html, fields] of [
      [renderSupportForm(input, t), ['kind', 'fullName', 'contact', 'url', 'description']],
      [renderIntimateImageForm(input, t), ['fullName', 'contact', 'url', 'description', 'affirm']],
    ] as const) {
      const named = [...html.matchAll(/aria-describedby="([^"]*)"/g)].map((match) => match[1]);
      expect(named).toEqual(fields.map((field) => `${field}-error`));
      for (const id of named) {
        expect(html.split(`<p role="alert" id="${id ?? ''}">`)).toHaveLength(2);
      }
    }
    const plain = renderSupportForm({ ...input, errors: {} }, t);
    expect(plain).not.toContain('aria-describedby');
  });

  it('the answer to a form opens at the form, under the document', () => {
    const block = requestBlock('<p role="status">x</p>');
    expect(block).toBe('<div id="request"><p role="status">x</p></div>');
    for (const [html, path] of [
      [
        renderSupportForm({ token: FIXTURE_TOKEN, values: {}, errors: {}, notice: null }, t),
        '/support',
      ],
      [
        renderIntimateImageForm({ token: FIXTURE_TOKEN, values: {}, errors: {}, notice: null }, t),
        '/report-intimate-image',
      ],
    ] as const) {
      expect(html).toContain(`formaction="${path}#request"`);
    }
  });

  it('a radio group error sits after the group', () => {
    const html = renderSupportForm(
      {
        token: FIXTURE_TOKEN,
        values: {},
        errors: { kind: 'common:legalPages.fieldErrorKind' },
        notice: 'This form has expired. Please check your details and send it again.',
      },
      t,
    );
    expect(html).toContain(
      '<div role="radiogroup" aria-labelledby="kind-label" aria-invalid="true" aria-describedby="kind-error">',
    );
    expect(html).toContain('<p id="kind-label">What would you like us to do?</p>');
    expect(html).toContain(
      '</div>\n<p role="alert" id="kind-error">Choose what you would like us to do.</p>',
    );
    expect(html.indexOf('<p role="status">')).toBeLessThan(html.indexOf('<form'));
    for (const label of [
      'Remove a photo',
      'Remove an address',
      'Fix a wrong match',
      'Correct something else',
    ]) {
      expect(html).toContain(label);
    }
    expect(html).not.toContain('name="itemUrl"');
  });

  it('the money and record kinds join the support form while they show', () => {
    const html = renderSupportForm(
      {
        token: FIXTURE_TOKEN,
        values: { kind: 'money' },
        errors: { itemUrl: 'common:legalPages.fieldErrorItemUrl' },
        notice: null,
        itemKinds: { money: true, record: true },
      },
      t,
    );
    expect(html).toContain('<input type="radio" name="kind" value="money" checked>');
    expect(html).toContain('<input type="radio" name="kind" value="record">');
    expect(html).toContain('name="itemUrl"');
    expect(html).toContain('name="sourceUrl"');
    expect(html.indexOf('value="record"')).toBeLessThan(html.indexOf('</div>'));
  });

  it('the statement sentence sits beside its checkbox', () => {
    const statement =
      'I have a good-faith belief that this image of me was published without my consent, and the information in this request is accurate.';
    const html = renderIntimateImageForm(
      { token: FIXTURE_TOKEN, values: { affirm: 'yes' }, errors: {}, notice: null },
      t,
    );
    expect(html).toContain(
      `<label><input type="checkbox" name="affirm" value="yes" required checked> ${statement}</label>`,
    );
    expect(html).toContain('<form method="post" action="/report-intimate-image">');
    expect(html).toContain('<label>Type your full name as your signature<input name="fullName"');
    expect(html).toContain('<textarea name="description" maxlength="4000"></textarea>');
    expect(html).toContain(
      '<button type="submit" formaction="/report-intimate-image#request">Send removal request</button>',
    );
    const failed = renderIntimateImageForm(
      {
        token: FIXTURE_TOKEN,
        values: {},
        errors: { affirm: 'common:legalPages.fieldErrorAffirm' },
        notice: null,
      },
      t,
    );
    expect(failed).toContain(
      `aria-invalid="true" aria-describedby="affirm-error"> ${statement}</label>\n<p role="alert" id="affirm-error">Tick the statement to send the request.</p>`,
    );
  });

  it('the ceiling notice names the support email when given', () => {
    const given = renderCeilingNotice('support@example.test', t);
    expect(given).toContain('We cannot take more requests through this form today.');
    expect(given).toContain('Please send your request by email to support@example.test.');
    expect(given.startsWith('<p role="status">')).toBe(true);
    const pending = renderCeilingNotice(null, t);
    expect(pending).toBe(
      '<p role="status">We cannot take more requests through this form today.</p>',
    );
  });

  it('the fields follow L-public-forms', () => {
    const valid = {
      kind: 'photo',
      fullName: 'Fixture Name',
      contact: 'person@example.test',
      url: '',
      description: 'Please remove the photo.',
    };
    expect(validateFormFields('support', valid)).toEqual({});
    expect(validateFormFields('support', { ...valid, contact: '+1 (555) 010-0100' })).toEqual({});
    expect(validateFormFields('support', { ...valid, contact: '555.0100.12' })).toEqual({});
    expect(validateFormFields('support', { ...valid, contact: 'not a contact' })).toEqual({
      contact: 'common:legalPages.fieldErrorContact',
    });
    expect(validateFormFields('support', { ...valid, url: 'http://x.example.test' })).toEqual({
      url: 'common:legalPages.fieldErrorUrl',
    });
    expect(validateFormFields('support', { ...valid, fullName: 'x'.repeat(201) })).toEqual({
      fullName: 'common:legalPages.fieldErrorFullName',
    });
    expect(validateFormFields('support', { ...valid, kind: 'money' })).toEqual({
      kind: 'common:legalPages.fieldErrorKind',
    });
    expect(
      validateFormFields('support', { ...valid, kind: 'money' }, { money: true, record: false }),
    ).toEqual({
      itemUrl: 'common:legalPages.fieldErrorItemUrl',
      sourceUrl: 'common:legalPages.fieldErrorSourceUrl',
    });
    const image = { fullName: 'Fixture Name', contact: 'person@example.test', affirm: 'yes' };
    expect(validateFormFields('intimate_image', { ...image, description: 'On a post.' })).toEqual(
      {},
    );
    expect(validateFormFields('intimate_image', image)).toEqual({
      description: 'common:legalPages.fieldErrorLocate',
    });
    expect(
      validateFormFields('intimate_image', {
        ...image,
        url: 'https://app.example.test/p/x',
        affirm: '',
      }),
    ).toEqual({ affirm: 'common:legalPages.fieldErrorAffirm' });
  });
});
