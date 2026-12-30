// L-public-forms: the two logged-out forms, `/support` (E-WEB-30, E-WEB-31) and
// `/report-intimate-image` (E-WEB-32, E-WEB-33). Server-rendered HTML that works without an account
// and without scripts. No field value is ever logged, put in an error or put in a job payload; a
// link a requester types is parsed as text and never fetched (INV-62).
import { lockItem, removalRequests } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import { addBusinessDays, createI18n, newId, parseSafeUrl } from '@citizenrun/shared';
import { signToken, verifyToken } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { enqueueOf } from '../../deps.ts';
import type { ApiEnv } from '../../env.ts';
import { hideForIntimateImageRequest } from '../../services/removals/removal-hide.ts';
import {
  resolveRemovalAvatar,
  resolveRemovalTarget,
} from '../../services/removals/removal-target.ts';
import type { RemovalTarget } from '../../services/removals/removal-target.ts';
import { resolveRecordContext } from '../../services/records/context.ts';
import { createSupportItemRequest, supportKindsOf } from '../../services/records/support-report.ts';
import type { SupportContext, SupportKind } from '../../services/records/support-report.ts';
import { escapeHtml } from '../escape.ts';
import type { TFunction } from './load.ts';
import { fieldErrorId, renderSupportItemFields, renderSupportItemKinds } from './support-items.ts';
import type { SupportItemFieldError } from './support-items.ts';

export const PUBLIC_FORM_TOKEN_TTL_S = 7200; // L-public-forms
export const PUBLIC_FORM_MIN_AGE_S = 3; // L-public-forms
export const PUBLIC_FORM_MAX_BYTES = 16384; // L-public-forms
export const PUBLIC_FORM_DAILY_CEILING = 500; // L-public-forms
export const PUBLIC_FORM_DUPLICATE_WINDOW_S = 600; // L-public-forms
export const SUPPORT_KINDS = ['photo', 'address', 'wrong_match', 'correction'] as const; // L-public-forms

export type PublicFormName = 'support' | 'intimate_image';
type SupportFormKind = (typeof SUPPORT_KINDS)[number];
type FieldName =
  'kind' | 'fullName' | 'contact' | 'url' | 'description' | 'affirm' | 'itemUrl' | 'sourceUrl';
/** The values sent back into a form, as submitted. */
export type FormValues = Partial<Record<FieldName, string>>;
/** The catalog key of each field's error. */
export type FormErrors = Partial<Record<FieldName, string>>;
/** Which of the money and record kinds the `/support` form offers. */
export type SupportItemKindsShown = { money: boolean; record: boolean };
type FormInput = {
  token: string;
  values: FormValues;
  errors: FormErrors;
  notice: string | null;
};

export type FormOutcome =
  | { kind: 'received'; number: number | null } // null for the honeypot
  | { kind: 'invalid'; values: FormValues; errors: FormErrors }
  | { kind: 'expired'; values: FormValues }
  | { kind: 'ceiling' }
  | { kind: 'limited'; retryAfterSeconds: number }; // the money and record kinds' per-sender limit

/** The id of the block under a form page's document: the form or the answer to it. */
const REQUEST_BLOCK_ID = 'request';
const MS_PER_SECOND = 1000;
const HOURS_48_MS = 48 * 60 * 60 * MS_PER_SECOND;
const SUPPORT_DUE_BUSINESS_DAYS = 5; // D-354
// T-usage_counters. Each form has a ceiling of its own, so requests to one never close the other.
const DAILY_COUNTERS = {
  support: 'removal.public.day',
  intimate_image: 'removal.intimate.day',
} as const satisfies Record<PublicFormName, string>;
const NAME_MAX = 200;
const CONTACT_MAX = 200;
const URL_MAX = 2000;
const DESCRIPTION_MAX = 4000;
const NONE_SHOWN: SupportItemKindsShown = { money: false, record: false };
const ITEM_KINDS: ReadonlySet<string> = new Set<SupportKind>(['money', 'record']);
const FORM_FIELDS: readonly FieldName[] = [
  'kind',
  'fullName',
  'contact',
  'url',
  'description',
  'affirm',
  'itemUrl',
  'sourceUrl',
];
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9]{7,15}$/;
const PHONE_SEPARATORS = /[\s().-]/g;

const ERROR_KIND = 'common:legalPages.fieldErrorKind';
const ERROR_FULL_NAME = 'common:legalPages.fieldErrorFullName';
const ERROR_CONTACT = 'common:legalPages.fieldErrorContact';
const ERROR_URL = 'common:legalPages.fieldErrorUrl';
const ERROR_DESCRIPTION = 'common:legalPages.fieldErrorDescription';
const ERROR_LOCATE = 'common:legalPages.fieldErrorLocate';
const ERROR_AFFIRM = 'common:legalPages.fieldErrorAffirm';
const ERROR_ITEM_URL = 'common:legalPages.fieldErrorItemUrl';
const ERROR_SOURCE_URL = 'common:legalPages.fieldErrorSourceUrl';

// The statement is stored in English, the request's locale (E-WEB-33).
const en: TFunction = createI18n({ lng: 'en' }).getFixedT('en');

// ---------------------------------------------------------------------------------------------
// Tokens

/** The `public_form` token of a form page: `{ f: form, i: issued-at seconds }`, 2 hours (D-436). */
export function issueFormToken(ring: KeyRing, form: PublicFormName, now: Date): string {
  const issuedAt = Math.floor(now.getTime() / MS_PER_SECOND);
  return signToken(ring, 'public_form', { f: form, i: issuedAt }, PUBLIC_FORM_TOKEN_TTL_S, now);
}

/** A token of this form, at least 3 seconds old; the 2-hour bound is the token's own expiry. */
export function formTokenValid(
  ring: KeyRing,
  form: PublicFormName,
  token: string,
  now: Date,
): boolean {
  const data = verifyToken(ring, 'public_form', token, now);
  if (data === null || data['f'] !== form) {
    return false;
  }
  const issuedAt = data['i'];
  return (
    typeof issuedAt === 'number' &&
    Math.floor(now.getTime() / MS_PER_SECOND) - issuedAt >= PUBLIC_FORM_MIN_AGE_S
  );
}

// ---------------------------------------------------------------------------------------------
// Fields

const fullNameSchema = z.string().trim().min(1).max(NAME_MAX);
const contactSchema = z
  .string()
  .trim()
  .min(1)
  .max(CONTACT_MAX)
  .refine(
    (value) => EMAIL_PATTERN.test(value) || PHONE_PATTERN.test(value.replace(PHONE_SEPARATORS, '')),
  );
const urlSchema = z
  .string()
  .trim()
  .max(URL_MAX)
  .refine((value) => value === '' || parseSafeUrl(value, URL_MAX) !== null);
const requiredDescriptionSchema = z.string().trim().min(1).max(DESCRIPTION_MAX);
const optionalDescriptionSchema = z.string().trim().max(DESCRIPTION_MAX);
const affirmSchema = z.literal('yes');
const itemLinkSchema = z.string().trim().min(1).max(URL_MAX);

function isSupportFormKind(value: string): value is SupportFormKind {
  return (SUPPORT_KINDS as readonly string[]).includes(value);
}

function isItemKind(value: string | undefined): value is SupportKind {
  return value !== undefined && ITEM_KINDS.has(value);
}

function kindOffered(value: string | undefined, shown: SupportItemKindsShown): boolean {
  if (value === undefined) {
    return false;
  }
  if (isSupportFormKind(value)) {
    return true;
  }
  return (value === 'money' && shown.money) || (value === 'record' && shown.record);
}

/**
 * The error of each field that fails L-public-forms, as catalog keys; empty when every field
 * passes. The money and record kinds of `/support` take `itemUrl` and `sourceUrl` and ignore `url`.
 */
export function validateFormFields(
  form: PublicFormName,
  values: FormValues,
  shown: SupportItemKindsShown = NONE_SHOWN,
): FormErrors {
  const errors: FormErrors = {};
  const text = (name: FieldName): string => values[name] ?? '';
  const itemKind = form === 'support' && isItemKind(values.kind) && kindOffered(values.kind, shown);
  if (form === 'support' && !kindOffered(values.kind, shown)) {
    errors.kind = ERROR_KIND;
  }
  if (!fullNameSchema.safeParse(text('fullName')).success) {
    errors.fullName = ERROR_FULL_NAME;
  }
  if (!contactSchema.safeParse(text('contact')).success) {
    errors.contact = ERROR_CONTACT;
  }
  if (itemKind) {
    if (!itemLinkSchema.safeParse(text('itemUrl')).success) {
      errors.itemUrl = ERROR_ITEM_URL;
    }
    if (!itemLinkSchema.safeParse(text('sourceUrl')).success) {
      errors.sourceUrl = ERROR_SOURCE_URL;
    }
  } else if (!urlSchema.safeParse(text('url')).success) {
    errors.url = ERROR_URL;
  }
  if (form === 'support') {
    if (!requiredDescriptionSchema.safeParse(text('description')).success) {
      errors.description = ERROR_DESCRIPTION;
    }
    return errors;
  }
  if (!optionalDescriptionSchema.safeParse(text('description')).success) {
    errors.description = ERROR_DESCRIPTION;
  } else if (text('url').trim() === '' && text('description').trim() === '') {
    errors.description = ERROR_LOCATE;
  }
  if (!affirmSchema.safeParse(values.affirm).success) {
    errors.affirm = ERROR_AFFIRM;
  }
  return errors;
}

/** The error of every required field: the answer to a body that is not a form post. */
function requiredErrors(form: PublicFormName): FormErrors {
  return form === 'support'
    ? {
        kind: ERROR_KIND,
        fullName: ERROR_FULL_NAME,
        contact: ERROR_CONTACT,
        description: ERROR_DESCRIPTION,
      }
    : {
        fullName: ERROR_FULL_NAME,
        contact: ERROR_CONTACT,
        description: ERROR_LOCATE,
        affirm: ERROR_AFFIRM,
      };
}

/** The submitted values, each the first of its name; the token and the honeypot are not kept. */
function readValues(body: URLSearchParams): FormValues {
  const values: FormValues = {};
  for (const name of FORM_FIELDS) {
    const value = body.get(name);
    if (value !== null) {
      values[name] = value;
    }
  }
  return values;
}

// ---------------------------------------------------------------------------------------------
// Markup (06a DOCUMENT_PAGE_CSS): every value through escapeHtml (INV-55).

/** The text of an error key, each a literal catalog call. */
function errorText(key: string, t: TFunction): string {
  switch (key) {
    case ERROR_KIND:
      return t('common:legalPages.fieldErrorKind');
    case ERROR_FULL_NAME:
      return t('common:legalPages.fieldErrorFullName');
    case ERROR_CONTACT:
      return t('common:legalPages.fieldErrorContact');
    case ERROR_URL:
      return t('common:legalPages.fieldErrorUrl');
    case ERROR_DESCRIPTION:
      return t('common:legalPages.fieldErrorDescription');
    case ERROR_LOCATE:
      return t('common:legalPages.fieldErrorLocate');
    case ERROR_AFFIRM:
      return t('common:legalPages.fieldErrorAffirm');
    default:
      throw new Error('An unknown form error key.');
  }
}

function alertAfter(name: FieldName, errors: FormErrors, t: TFunction): string {
  const key = errors[name];
  return key === undefined
    ? ''
    : `\n<p role="alert" id="${fieldErrorId(name)}">${escapeHtml(errorText(key, t))}</p>`;
}

/** The marks of a control that failed: its state, and the error that says why. */
function invalid(name: FieldName, errors: FormErrors): string {
  return errors[name] === undefined
    ? ''
    : ` aria-invalid="true" aria-describedby="${fieldErrorId(name)}"`;
}

/** A labelled control; its error, when it has one, directly after the `</label>`. */
function field(
  name: FieldName,
  label: string,
  control: string,
  input: FormInput,
  t: TFunction,
): string {
  return `<label>${escapeHtml(label)}${control}</label>${alertAfter(name, input.errors, t)}`;
}

function textControl(name: FieldName, attributes: string, { values, errors }: FormInput): string {
  return `<input name="${name}" ${attributes} value="${escapeHtml(values[name] ?? '')}"${invalid(name, errors)}>`;
}

function textareaControl(
  name: FieldName,
  attributes: string,
  { values, errors }: FormInput,
): string {
  return `<textarea name="${name}" ${attributes}${invalid(name, errors)}>${escapeHtml(values[name] ?? '')}</textarea>`;
}

function opening(action: string, input: FormInput): string[] {
  const notice = input.notice === null ? [] : [`<p role="status">${escapeHtml(input.notice)}</p>`];
  return [
    ...notice,
    `<form method="post" action="${action}">`,
    `<input type="hidden" name="formToken" value="${escapeHtml(input.token)}">`,
  ];
}

/**
 * What stands under the document of a form page: the form, or the answer to it. The submit button
 * sends to this block, so the answer opens at it: at the page's top a person on a phone would see
 * the document again and nothing of what happened.
 */
export function requestBlock(html: string): string {
  return `<div id="${REQUEST_BLOCK_ID}">${html}</div>`;
}

function closing(action: string, submit: string, t: TFunction): string[] {
  return [
    `<label>${escapeHtml(t('common:legalPages.honeypot'))}<input name="website" tabindex="-1" autocomplete="off" value=""></label>`,
    `<button type="submit" formaction="${action}#${REQUEST_BLOCK_ID}">${escapeHtml(submit)}</button>`,
    '</form>',
  ];
}

function contactField(input: FormInput, t: TFunction): string {
  return field(
    'contact',
    t('common:legalPages.fieldContact'),
    textControl('contact', 'maxlength="200" required', input),
    input,
    t,
  );
}

function kindRadio(kind: SupportFormKind, label: string, checked: boolean): string {
  const state = checked ? ' checked' : '';
  return `<label><input type="radio" name="kind" value="${kind}"${state}> ${escapeHtml(label)}</label>`;
}

function kindLabel(kind: SupportFormKind, t: TFunction): string {
  switch (kind) {
    case 'photo':
      return t('common:legalPages.supportKindPhoto');
    case 'address':
      return t('common:legalPages.supportKindAddress');
    case 'wrong_match':
      return t('common:legalPages.supportKindWrongMatch');
    case 'correction':
      return t('common:legalPages.supportKindCorrection');
  }
}

/** The item fields' one error, as the money and record renderer takes it. */
function itemError(errors: FormErrors): SupportItemFieldError | null {
  if (errors.itemUrl !== undefined) {
    return { ok: false, field: 'itemUrl', errorKey: errors.itemUrl };
  }
  if (errors.sourceUrl !== undefined) {
    return { ok: false, field: 'sourceUrl', errorKey: errors.sourceUrl };
  }
  return null;
}

/**
 * The `/support` form (E-WEB-30): the kinds, the name, the contact, the optional link, the money
 * and record items' two links while either kind shows, the description, the honeypot and the
 * button.
 */
export function renderSupportForm(
  input: FormInput & { itemKinds?: SupportItemKindsShown },
  t: TFunction,
): string {
  const { values, errors } = input;
  const shown = input.itemKinds ?? NONE_SHOWN;
  const checkedItem = isItemKind(values.kind) ? values.kind : null;
  const radios = SUPPORT_KINDS.map((kind) =>
    kindRadio(kind, kindLabel(kind, t), values.kind === kind),
  );
  const itemRadios = renderSupportItemKinds(t, shown, checkedItem);
  const itemFields = renderSupportItemFields(
    t,
    shown,
    { itemUrl: values.itemUrl ?? '', sourceUrl: values.sourceUrl ?? '' },
    itemError(errors),
  );
  return [
    ...opening('/support', input),
    `<div role="radiogroup" aria-labelledby="kind-label"${invalid('kind', errors)}>`,
    `<p id="kind-label">${escapeHtml(t('common:legalPages.supportKindLegend'))}</p>`,
    ...radios,
    ...(itemRadios === '' ? [] : [itemRadios]),
    `</div>${alertAfter('kind', errors, t)}`,
    field(
      'fullName',
      t('common:legalPages.fieldFullName'),
      textControl('fullName', 'autocomplete="name" maxlength="200" required', input),
      input,
      t,
    ),
    contactField(input, t),
    field(
      'url',
      t('common:legalPages.fieldUrl'),
      textControl('url', 'type="url" maxlength="2000"', input),
      input,
      t,
    ),
    ...(itemFields === '' ? [] : [itemFields]),
    field(
      'description',
      t('common:legalPages.fieldDescription'),
      textareaControl('description', 'maxlength="4000" required', input),
      input,
      t,
    ),
    ...closing('/support', t('common:legalPages.submitSupport'), t),
  ].join('\n');
}

/**
 * The `/report-intimate-image` form (E-WEB-32): the typed-name signature, the contact, the
 * optional link and description, the good-faith statement beside its checkbox, the honeypot and
 * the button.
 */
export function renderIntimateImageForm(input: FormInput, t: TFunction): string {
  const { values, errors } = input;
  const ticked = values.affirm === 'yes' ? ' checked' : '';
  return [
    ...opening('/report-intimate-image', input),
    field(
      'fullName',
      t('common:legalPages.iiSignature'),
      textControl('fullName', 'autocomplete="name" maxlength="200" required', input),
      input,
      t,
    ),
    contactField(input, t),
    field(
      'url',
      t('common:legalPages.iiUrl'),
      textControl('url', 'type="url" maxlength="2000"', input),
      input,
      t,
    ),
    field(
      'description',
      t('common:legalPages.iiDescription'),
      textareaControl('description', 'maxlength="4000"', input),
      input,
      t,
    ),
    `<label><input type="checkbox" name="affirm" value="yes" required${ticked}${invalid('affirm', errors)}> ${escapeHtml(t('common:legalPages.iiStatement'))}</label>${alertAfter('affirm', errors, t)}`,
    ...closing('/report-intimate-image', t('common:legalPages.iiSubmit'), t),
  ].join('\n');
}

/** The status block of a received request: the received sentence, then the number when there is one. */
export function renderReceived(form: PublicFormName, number: number | null, t: TFunction): string {
  const received =
    form === 'support' ? t('common:legalPages.requestReceived') : t('common:legalPages.iiReceived');
  const numbered =
    number === null ? '' : ` ${t('common:legalPages.requestNumber', { number: String(number) })}`;
  return `<p role="status">${escapeHtml(received + numbered)}</p>`;
}

/**
 * The daily ceiling's notice: requests are taken by email at the support address. While no address
 * is published it says only that the form is closed for the day.
 */
export function renderCeilingNotice(supportEmail: string | null, t: TFunction): string {
  const email =
    supportEmail === null
      ? ''
      : ` ${t('common:legalPages.formCeilingEmail', { email: supportEmail })}`;
  return `<p role="status">${escapeHtml(t('common:legalPages.formCeiling') + email)}</p>`;
}

// ---------------------------------------------------------------------------------------------
// Submissions (E-WEB-31, E-WEB-33)

type Trimmed = Record<FieldName, string>;

function trimmedValues(values: FormValues): Trimmed {
  const out = {} as Trimmed; // every name is set by the loop below
  for (const name of FORM_FIELDS) {
    out[name] = (values[name] ?? '').trim();
  }
  return out;
}

/** The form's daily count, its row locked for the transaction, so two requests at 499 cannot both pass. */
async function ceilingReached(tx: Tx, form: PublicFormName, today: string): Promise<boolean> {
  const [day] = await tx.execute<{ count: number | string }>(
    sql`select count from usage_counters
        where name = ${DAILY_COUNTERS[form]} and period = ${today}
        for update`,
    'objects',
  );
  return day !== undefined && Number(day.count) >= PUBLIC_FORM_DAILY_CEILING;
}

async function countToday(tx: Tx, form: PublicFormName, today: string): Promise<void> {
  await tx.execute(
    sql`insert into usage_counters (name, period, count)
        values (${DAILY_COUNTERS[form]}, ${today}, 1)
        on conflict (name, period) do update set count = usage_counters.count + 1`,
  );
}

/** The number of the same request received in the last 10 minutes, if there is one. */
async function earlierNumber(
  tx: Tx,
  input: { kind: string; contact: string; targetUrl: string | null; now: Date },
): Promise<number | null> {
  const since = new Date(input.now.getTime() - PUBLIC_FORM_DUPLICATE_WINDOW_S * MS_PER_SECOND);
  // no index: at most 1,000 public requests a day reach this table
  const [row] = await tx.execute<{ number: number | string }>(
    sql`select number from removal_requests
        where kind = ${input.kind} and lower(requester_contact) = lower(${input.contact})
          and target_url is not distinct from ${input.targetUrl}::text
          and received_at > ${since.toISOString()}::timestamptz
        order by received_at desc
        limit 1`,
    'objects',
  );
  return row === undefined ? null : Number(row.number);
}

/** A money or record request through the record service. */
async function submitSupportItem(
  tx: Tx,
  deps: Deps,
  record: SupportContext,
  kind: SupportKind,
  fields: Trimmed,
  values: FormValues,
  now: Date,
): Promise<FormOutcome> {
  const result = await createSupportItemRequest(
    tx,
    deps,
    record,
    {
      kind,
      fullName: fields.fullName,
      contact: fields.contact,
      description: fields.description,
      itemUrl: fields.itemUrl,
      sourceUrl: fields.sourceUrl,
    },
    now,
  );
  if (result.ok) {
    return { kind: 'received', number: result.number };
  }
  if ('field' in result) {
    return { kind: 'invalid', values, errors: { [result.field]: result.errorKey } };
  }
  if ('limited' in result) {
    return { kind: 'limited', retryAfterSeconds: result.retryAfterSeconds };
  }
  return { kind: 'received', number: result.duplicateOf };
}

async function stillThere(tx: Tx, target: RemovalTarget): Promise<boolean> {
  const { targetType: type, targetId: id } = target;
  return type === 'post' || type === 'post_media' ? lockItem(tx, { type, id }) : true;
}

/** A request of one of the four support kinds or an intimate-image request, in the caller's transaction. */
async function submitRequest(
  tx: Tx,
  deps: Deps,
  env: ApiEnv,
  form: PublicFormName,
  fields: Trimmed,
  now: Date,
): Promise<FormOutcome> {
  const kind = form === 'support' ? fields.kind : 'intimate_image';
  const targetUrl = fields.url === '' ? null : fields.url;
  const earlier = await earlierNumber(tx, { kind, contact: fields.contact, targetUrl, now });
  if (earlier !== null) {
    return { kind: 'received', number: earlier };
  }
  // Parsed as text against PUBLIC_URL, never fetched (INV-62).
  const named =
    targetUrl === null ? null : await resolveRemovalTarget(tx, targetUrl, env.PUBLIC_URL);
  // A post is locked first, so that no deletion takes it away from under the request; one that went
  // meanwhile is named by its link alone.
  const target = named !== null && (await stillThere(tx, named)) ? named : null;
  const id = newId();
  const [row] = await tx
    .insert(removalRequests)
    .values({
      id,
      kind,
      requesterName: fields.fullName,
      requesterContact: fields.contact,
      targetUrl,
      description: fields.description === '' ? null : fields.description,
      statement: form === 'support' ? null : en('common:legalPages.iiStatement'),
      targetType: target?.targetType ?? null,
      targetId: target?.targetId ?? null,
      status: 'open',
      receivedAt: now,
      // D-353, D-354; L-business-days
      dueAt:
        form === 'support'
          ? addBusinessDays(now, SUPPORT_DUE_BUSINESS_DAYS)
          : new Date(now.getTime() + HOURS_48_MS),
    })
    .returning({ number: removalRequests.number });
  if (row === undefined) {
    throw new Error('The request insert returned no number.');
  }
  if (form === 'intimate_image') {
    // L-removal-hide: a post or its media at once; else the avatar a /u/ link names (D-353, D-491).
    const avatarUserId =
      target === null && targetUrl !== null
        ? await resolveRemovalAvatar(tx, targetUrl, env.PUBLIC_URL)
        : null;
    await hideForIntimateImageRequest(tx, { requestId: id, target, avatarUserId, now });
  }
  await countToday(tx, form, now.toISOString().slice(0, 10));
  if (form === 'intimate_image') {
    // The intimate-image alert: every admin, by email at once; ids only (D-353).
    await enqueueOf(deps)(
      'notify.event',
      {
        event: 'admin_alert',
        kind: 'intimate_image_request',
        subjectType: 'removal_request',
        subjectId: id,
      },
      { tx },
    );
  }
  return { kind: 'received', number: row.number };
}

/**
 * One submission after the route's Origin, size and rate-limit checks, in the order of
 * L-public-forms: the body type, the honeypot, the token, the fields, then in one transaction the
 * daily ceiling, the duplicate check, the target, the insert, the hide, the count and the alert.
 * `body` is null when the request was not `application/x-www-form-urlencoded`.
 */
export async function submitPublicForm(
  deps: Deps,
  env: ApiEnv,
  form: PublicFormName,
  body: URLSearchParams | null,
  now: Date,
): Promise<FormOutcome> {
  if (body === null) {
    return { kind: 'invalid', values: {}, errors: requiredErrors(form) };
  }
  if ((body.get('website') ?? '') !== '') {
    return { kind: 'received', number: null };
  }
  const values = readValues(body);
  if (!formTokenValid(deps.keyRing, form, body.get('formToken') ?? '', now)) {
    return { kind: 'expired', values };
  }
  const itemKind = form === 'support' && isItemKind(values.kind) ? values.kind : null;
  // Resolved once, before the transaction: inside it, a read through the pool would hold one
  // connection while it waits for another.
  const item =
    itemKind === null ? null : { kind: itemKind, record: await resolveRecordContext(deps, now) };
  const errors = validateFormFields(
    form,
    values,
    item === null ? NONE_SHOWN : supportKindsOf(item.record),
  );
  if (Object.keys(errors).length > 0) {
    return { kind: 'invalid', values, errors };
  }
  const fields = trimmedValues(values);
  return deps.db.transaction(async (tx) => {
    if (await ceilingReached(tx, form, now.toISOString().slice(0, 10))) {
      return { kind: 'ceiling' };
    }
    return item === null
      ? submitRequest(tx, deps, env, form, fields, now)
      : submitSupportItem(tx, deps, item.record, item.kind, fields, values, now);
  });
}
