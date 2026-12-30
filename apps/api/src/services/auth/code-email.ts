import { EMAIL_CODE_TTL_MS, EMAIL_STYLES, createI18n, emailLockup } from '@citizenrun/shared';
import type { Logger, Mailer } from '@citizenrun/shared';
import { escapeHtml } from '../../web/escape.ts';

const MINUTE_MS = 60_000;

// One instance per process, made on the first render: importing this file creates nothing.
let i18n: ReturnType<typeof createI18n> | null = null;

function translatorFor(locale: string): ReturnType<typeof createI18n>['t'] {
  i18n ??= createI18n({ lng: 'en' });
  return i18n.getFixedT(locale);
}

// The value is escaped too: a font stack quotes family names, which would otherwise end the
// attribute. The decoded value is the EMAIL_STYLES member itself.
function style(name: keyof typeof EMAIL_STYLES): string {
  return `style="${escapeHtml(EMAIL_STYLES[name])}"`;
}

/**
 * The sign-in code email (L-email-code): the subject and body of the `auth` catalog in `locale`,
 * and the one email layout, under the lockup, with inline EMAIL_STYLES values only. No link, image,
 * footer or unsubscribe line.
 */
export function renderCodeEmail(input: { code: string; locale: string; appName: string }): {
  subject: string;
  text: string;
  html: string;
} {
  const t = translatorFor(input.locale);
  const subject = t('auth:email.code.subject', { appName: input.appName });
  const body = t('auth:email.code.body', { minutes: EMAIL_CODE_TTL_MS / MINUTE_MS });
  const html =
    `<!doctype html><html lang="${escapeHtml(input.locale)}"><head><meta charset="utf-8">` +
    `<title>${escapeHtml(subject)}</title></head>` +
    `<body ${style('body')}><div ${style('container')}>` +
    emailLockup(escapeHtml(input.appName)) +
    `<h1 ${style('heading')}>${escapeHtml(subject)}</h1>` +
    `<p ${style('code')}>${escapeHtml(input.code)}</p>` +
    `<p ${style('paragraph')}>${escapeHtml(body)}</p>` +
    '</div></body></html>';
  return { subject, text: `${t('auth:email.code.said', { code: input.code })} ${body}`, html };
}

/**
 * Sends the code email through `mailer` with the idempotency key `signin-<challenge id>-<send
 * count>`, no headers and no reply-to (L-email-code). The mailer counts the email itself.
 */
export async function sendCodeEmail(
  mailer: Mailer,
  input: {
    to: string;
    code: string;
    locale: string;
    appName: string;
    challengeId: string;
    sendCount: number;
  },
): Promise<void> {
  const { subject, text, html } = renderCodeEmail(input);
  await mailer.sendEmail({
    to: input.to,
    subject,
    text,
    html,
    idempotencyKey: `signin-${input.challengeId}-${String(input.sendCount)}`,
  });
}

/** What holds the emails sent after their answer: a server's dependencies, one object for its life. */
type EmailOwner = { logger: Pick<Logger, 'warn'> };

// The code emails sent after their answer, until each has settled.
const laterEmails = new WeakMap<EmailOwner, Set<Promise<void>>>();

/** Resolves when every code email that is sent after its answer has settled. */
export async function codeEmailsSettled(owner: EmailOwner): Promise<void> {
  await Promise.all([...(laterEmails.get(owner) ?? [])]);
}

/**
 * Runs `send` once the answer is on its way, so the time of the answer says nothing about it. A send
 * that fails is logged and no more: the challenge stays, and a resend can still bring a code.
 */
export function sendCodeAfterAnswer(owner: EmailOwner, send: () => Promise<void>): void {
  const sending = laterEmails.get(owner) ?? new Set<Promise<void>>();
  laterEmails.set(owner, sending);
  const sent = new Promise((resolve) => {
    setImmediate(resolve); // the answer goes first
  })
    .then(send)
    .catch(() => {
      owner.logger.warn('auth.code_send_failed');
    })
    .finally(() => sending.delete(sent));
  sending.add(sent);
}
