/**
 * The error-code registry (L-error-registry): each code has one HTTP status here and one fixed developer
 * message in error-messages.ts, which the app does not load. Clients show `errors:<code>`.
 */
export const ERROR_STATUSES = {
  invalid_request: 400,
  invalid_cursor: 400,
  client_header_required: 400,
  not_found: 404,
  payload_too_large: 413,
  upgrade_required: 426,
  rate_limited: 429,
  internal: 500,
  unavailable: 503,
  signature_invalid: 400,
  unauthenticated: 401,
  session_closed: 401,
  session_closed_way_removed: 401,
  forbidden: 403,
  origin_rejected: 403,
  account_suspended: 403,
  recent_sign_in_required: 403,
  onboarding_incomplete: 403,
  daily_limit_reached: 429,
  email_undeliverable: 422,
  email_signin_paused: 503,
  code_invalid: 422,
  code_expired: 422,
  code_attempts_exhausted: 422,
  identity_token_invalid: 422,
  nonce_invalid: 422,
  handoff_invalid: 422,
  provider_not_configured: 503,
  signup_details_required: 422,
  consent_version_outdated: 422,
  signup_limit_reached: 429,
  account_deleting: 403,
  reauth_mismatch: 409,
  email_already_set: 409,
  email_in_use: 409,
  provider_not_linked: 409,
  passkey_unknown: 422,
  passkey_removed: 422,
  passkey_limit_reached: 409,
  passkey_touch_required: 403,
  last_sign_in_method: 409,
  way_in_too_new: 403,
  older_way_in_required: 403,
  way_in_waiting: 409,
  handle_taken: 409,
  handle_reserved: 409,
  handle_change_too_soon: 422,
  unknown_issue: 422,
  upload_invalid: 422,
  onboarding_step_mismatch: 409,
  export_not_ready: 409,
  unavailable_in_state: 403,
  age_signal_required: 422,
  upload_too_large: 422,
  bundle_busy: 409,
  bundle_not_reloadable: 409,
  bundle_not_held: 409,
  bundle_not_revertable: 409,
  address_not_found: 422,
  need_street_address: 422,
  outside_us: 422,
  geocoder_unavailable: 503,
  office_retired: 422,
  area_too_large: 422,
  not_in_results: 422,
  account_too_new: 422,
  link_invalid: 422,
  candidate_tools_off: 403,
  person_retired: 422,
  claim_pending: 409,
  claim_limit: 429,
  already_claimed: 409,
  already_owner: 409,
  not_a_candidate: 422,
  help_not_available: 422,
  claim_email_domain_mismatch: 422,
  email_required: 422,
  push_not_supported: 422,
  office_not_runnable: 422,
  run_limit_reached: 422,
  public_limit: 422,
  declaration_hidden: 403,
  declaration_ended: 422,
  ballot_line_invalid: 422,
  source_not_official: 422,
  measure_recently_reviewed: 409,
  already_decided: 409,
  already_held: 409,
  already_active: 409,
  model_missing: 422,
  no_active_version: 409,
  no_previous_version: 409,
  already_withdrawn: 409,
  value_invalid: 422,
  action_not_allowed: 422,
  use_report_decision: 409,
  signups_closed: 403,
  posting_paused: 403,
  uploads_paused: 403,
  web_video_paused: 403,
  dms_paused: 403,
  id_conflict: 409,
  account_banned: 403,
  text_not_allowed: 422,
  link_not_allowed_yet: 422,
  id_out_of_window: 422,
  media_invalid: 422,
  links_not_allowed: 422,
  tag_not_allowed: 422,
  tag_target_not_found: 422,
  cannot_follow_self: 422,
  cannot_block_self: 422,
  invalid_parent: 422,
  cannot_report_self: 422,
  repost_not_allowed: 422,
  report_target_empty: 422,
  cannot_message_self: 422,
  messages_not_allowed: 403,
  awaiting_reply: 422,
  request_not_accepted: 409,
  not_a_request: 409,
  request_text_only: 422,
  shared_item_unavailable: 422,
  membership_changed: 409,
  owner_must_transfer: 409,
  group_full: 409,
  chat_limit: 409,
  invitation_closed: 409,
  invite_not_allowed: 422,
  attachment_not_allowed: 422,
  room_read_only: 403,
  room_restricted: 403,
  slow_mode: 429,
  room_paused: 503,
  chat_protected: 409,
  protected_paused: 503,
  epoch_over: 409,
  period_over: 409,
  members_changed: 409,
  list_changed: 409,
  list_ahead: 409,
  clock_wrong: 409,
  list_full: 409,
  state_old: 409,
  tree_missing: 409,
  proof_invalid: 403,
  device_not_active: 403,
  device_not_in_chat: 403,
  too_many_changes: 429,
  wait_after_return: 429,
  later: 429,
  copy_missing: 409,
  copy_moved: 409,
  copy_invalid: 400,
  copy_full: 409,
  snapshot_expired: 409,
  outcome_not_allowed: 422,
  target_gone: 422,
  use_legal_hold: 422,
  tag_not_found: 404,
  cannot_target_self: 422,
  cannot_target_admin: 422,
  already_removed: 409,
  post_failed: 409,
  not_removed: 409,
  not_restorable: 422,
  author_not_active: 422,
  under_legal_hold: 422,
  blocklisted: 422,
  original_not_live: 422,
  post_not_live: 422,
  already_suspended: 409,
  user_deleting: 409,
  not_suspended: 409,
  already_hidden: 409,
  not_hidden: 409,
  source_required: 422,
  confidence_not_allowed: 422,
  removal_target_invalid: 422,
  suppress_invalid: 422,
  settle_claim_first: 409,
  hold_destroyed: 409,
  not_expired: 422,
  flag_not_editable: 422,
  person_unavailable: 422,
  claimant_not_active: 422,
  person_already_claimed: 409,
  user_already_claims: 409,
  candidacy_required: 422,
  candidacy_invalid: 422,
  not_approved: 409,
  nothing_pending: 409,
  not_claimed: 409,
  merge_conflict: 409,
  split_pair: 422,
  split_invalid: 422,
  split_moves_everything: 422,
  election_not_found: 422,
  election_ambiguous: 422,
  candidacy_closed: 409,
  alias_invalid: 422,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUSES;

/** Whether an answer says that there is no session any more, ended on purpose or not. */
export function isSignedOutCode(code: string): boolean {
  return code === 'unauthenticated' || isClosedCode(code);
}

/** Whether an answer says that somebody ended the session on purpose, from elsewhere. */
export function isClosedCode(code: string): boolean {
  return code === 'session_closed' || code === 'session_closed_way_removed';
}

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
  'both_claimed', // fields.reason of merge_conflict; never from validation
  'candidacy_collision', // fields.reason of merge_conflict; never from validation
] as const;

export type FieldCode = (typeof FIELD_CODES)[number];

/** An error a handler or service throws; one middleware turns it into the error envelope. */
/** What a device has to know of the sealed copy before it writes again (`ProtectedCopyState`). */
export type CopyStanding = {
  readonly version: number;
  readonly highest: number;
  readonly isDue: boolean;
  readonly revisions: { readonly front: number | null; readonly highest: number | null };
};

export class ApiError extends Error {
  override readonly name = 'ApiError';
  readonly code: ErrorCode;
  readonly status: number;
  readonly fields: Readonly<Record<string, FieldCode>>;
  readonly retryAfterSeconds: number | null;
  /** Beside `copy_moved` and `copy_missing`: how the sealed copy of private chats stands. */
  readonly copy: CopyStanding | null;

  constructor(
    code: ErrorCode,
    options?: {
      fields?: Readonly<Record<string, FieldCode>>;
      retryAfterSeconds?: number;
      copy?: CopyStanding | null;
    },
  ) {
    super(code);
    this.code = code;
    this.status = ERROR_STATUSES[code];
    this.fields = options?.fields ?? {};
    this.retryAfterSeconds = options?.retryAfterSeconds ?? null;
    this.copy = options?.copy ?? null;
  }
}

/** Ends an exhaustive switch; throws without the value, which may come from input. */
export function assertNever(value: never): never;
export function assertNever(): never {
  throw new Error('Unexpected value');
}
