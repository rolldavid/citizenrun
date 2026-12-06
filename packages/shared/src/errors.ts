/**
 * The error-code registry (L-error-registry): each code has one HTTP status and one fixed developer
 * message. Messages are never shown to users and never hold input; clients show `errors:<code>`.
 */
export const ERROR_CODES = {
  invalid_request: { status: 400, message: 'The request is not valid.' },
  invalid_cursor: { status: 400, message: 'The cursor is not valid.' },
  client_header_required: {
    status: 400,
    message: 'The X-OS-Client header is missing or malformed.',
  },
  not_found: { status: 404, message: 'Not found.' },
  payload_too_large: { status: 413, message: 'The request body is too large.' },
  upgrade_required: { status: 426, message: 'This client version is no longer supported.' },
  rate_limited: { status: 429, message: 'Too many requests.' },
  internal: { status: 500, message: 'Internal error.' },
  unavailable: { status: 503, message: 'A dependency is unavailable.' },
  signature_invalid: { status: 400, message: 'Signature or token does not verify.' },
  unauthenticated: { status: 401, message: 'Sign-in required.' },
  forbidden: { status: 403, message: 'Not allowed.' },
  origin_rejected: { status: 403, message: 'Origin check failed.' },
  account_suspended: { status: 403, message: 'Account is suspended.' },
  recent_sign_in_required: { status: 403, message: 'A recent sign-in is required.' },
  onboarding_incomplete: { status: 403, message: 'Onboarding is not finished.' },
  daily_limit_reached: { status: 429, message: 'Daily limit reached.' },
  email_undeliverable: { status: 422, message: 'Email to this address is not deliverable.' },
  email_signin_paused: { status: 503, message: 'Email sign-in is paused for today.' },
  code_invalid: { status: 422, message: 'Code is not valid.' },
  code_expired: { status: 422, message: 'Code has expired.' },
  code_attempts_exhausted: { status: 422, message: 'Too many code attempts.' },
  identity_token_invalid: { status: 422, message: 'Identity token is not valid.' },
  nonce_invalid: { status: 422, message: 'Nonce is not valid.' },
  handoff_invalid: { status: 422, message: 'Hand-off code is not valid.' },
  provider_not_configured: { status: 503, message: 'Sign-in provider is not configured.' },
  signup_details_required: { status: 422, message: 'Sign-up details are required.' },
  consent_version_outdated: { status: 422, message: 'Agreement version is not current.' },
  signup_limit_reached: { status: 429, message: 'Sign-up limit for this address reached.' },
  account_deleting: { status: 403, message: 'Account is being deleted.' },
  reauth_mismatch: { status: 409, message: 'Re-authentication resolved to another account.' },
  email_already_set: { status: 409, message: 'Account already has an email.' },
  email_in_use: { status: 409, message: 'Email belongs to another account.' },
  handle_taken: { status: 409, message: 'Handle is already in use.' },
  handle_reserved: { status: 409, message: 'Handle is reserved.' },
  handle_change_too_soon: { status: 422, message: 'Handle changed too recently.' },
  unknown_issue: { status: 422, message: 'Unknown issue id.' },
  upload_invalid: { status: 422, message: 'Upload cannot be used.' },
  onboarding_step_mismatch: { status: 409, message: 'Onboarding step not reached.' },
  export_not_ready: { status: 409, message: 'Export is not ready.' },
  unavailable_in_state: { status: 403, message: 'Not available in this state.' },
  age_signal_required: { status: 422, message: 'Store age signal is required.' },
  upload_too_large: { status: 422, message: 'Upload is larger than allowed.' },
  bundle_busy: { status: 409, message: 'Another bundle action is in progress.' },
  bundle_not_reloadable: { status: 409, message: 'The bundle cannot be reloaded.' },
  bundle_not_held: { status: 409, message: 'The bundle is not held.' },
  bundle_not_revertable: { status: 409, message: 'The bundle cannot be reverted.' },
  address_not_found: { status: 422, message: 'No address match.' },
  need_street_address: { status: 422, message: 'A street address is required.' },
  outside_us: { status: 422, message: 'The point is outside the United States.' },
  geocoder_unavailable: { status: 503, message: 'The address lookup service is unavailable.' },
  office_retired: { status: 422, message: 'The office is retired.' },
  area_too_large: { status: 422, message: 'The area holds too many offices.' },
  not_in_results: { status: 422, message: 'The office was not shown by this search.' },
  account_too_new: { status: 422, message: 'The account is too new for this action.' },
  link_invalid: { status: 422, message: 'The link is not a safe https link.' },
  email_required: { status: 422, message: 'An email address is required for this setting.' },
  push_not_supported: {
    status: 422,
    message: 'Push notifications are not available on this platform.',
  },
  office_not_runnable: { status: 422, message: 'This office cannot be run for.' },
  public_limit: { status: 422, message: 'Too many public declarations.' },
  declaration_hidden: { status: 403, message: 'The declaration was hidden by an admin.' },
  declaration_ended: { status: 422, message: 'The declaration has ended.' },
  ballot_line_invalid: {
    status: 422,
    message: 'The ballot line is not available for this office.',
  },
  source_not_official: { status: 422, message: 'The cited link is not on an allowed host.' },
  already_decided: { status: 409, message: 'The item was already decided.' },
  already_held: { status: 409, message: 'A legal hold exists for this item.' },
  already_active: { status: 409, message: 'The version is already active.' },
  already_withdrawn: { status: 409, message: 'The strike was already withdrawn.' },
  value_invalid: { status: 422, message: 'The value does not fit this office.' },
  action_not_allowed: { status: 422, message: 'The decision does not fit this row.' },
  use_report_decision: {
    status: 409,
    message: 'Decide this item with its report or request.',
  },
  signups_closed: { status: 403, message: 'Sign-ups are paused.' },
  posting_paused: { status: 403, message: 'Posting is paused.' },
  uploads_paused: { status: 403, message: 'Uploads are paused.' },
  web_video_paused: { status: 403, message: 'Video uploads from the web are paused.' },
  dms_paused: { status: 403, message: 'Direct messages are paused.' },
  id_conflict: { status: 409, message: 'The id belongs to another resource.' },
  account_banned: { status: 403, message: 'This identity may not sign up again.' },
  text_not_allowed: { status: 422, message: 'The text contains a term that is not allowed.' },
  link_not_allowed_yet: { status: 422, message: 'New accounts cannot add links yet.' },
  id_out_of_window: {
    status: 422,
    message: "The client id's time is outside the accepted window.",
  },
  media_invalid: { status: 422, message: 'A post needs 1 to 10 photos or one video.' },
  links_not_allowed: { status: 422, message: 'New accounts cannot post links yet.' },
  tag_not_allowed: { status: 422, message: 'That account cannot be tagged.' },
  tag_target_not_found: { status: 422, message: 'A tag names something that does not exist.' },
  cannot_follow_self: { status: 422, message: 'Users cannot follow themselves.' },
  cannot_block_self: { status: 422, message: 'Users cannot block themselves.' },
  invalid_parent: { status: 422, message: 'The parent comment cannot take a reply.' },
  cannot_report_self: { status: 422, message: 'Users cannot report their own content.' },
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

/** Field-level codes in the `fields` map of an error envelope (ErrorEnvelope). */
export const FIELD_CODES = [
  'required',
  'invalid_type',
  'too_short',
  'too_long',
  'too_few',
  'too_many',
  'out_of_range',
  'invalid_format',
  'invalid_value',
  'not_allowed',
] as const;

export type FieldCode = (typeof FIELD_CODES)[number];

/** An error a handler or service throws; one middleware turns it into the error envelope. */
export class ApiError extends Error {
  override readonly name = 'ApiError';
  readonly code: ErrorCode;
  readonly status: number;
  readonly fields: Readonly<Record<string, FieldCode>>;
  readonly retryAfterSeconds: number | null;

  constructor(
    code: ErrorCode,
    options?: { fields?: Readonly<Record<string, FieldCode>>; retryAfterSeconds?: number },
  ) {
    super(ERROR_CODES[code].message);
    this.code = code;
    this.status = ERROR_CODES[code].status;
    this.fields = options?.fields ?? {};
    this.retryAfterSeconds = options?.retryAfterSeconds ?? null;
  }
}

/** Ends an exhaustive switch; throws without the value, which may come from input. */
export function assertNever(value: never): never;
export function assertNever(): never {
  throw new Error('Unexpected value');
}
