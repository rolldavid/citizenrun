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
  session_closed: { status: 401, message: 'The session was closed.' },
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
  candidate_tools_off: { status: 403, message: 'Candidate tools are off in this state.' },
  person_retired: { status: 422, message: 'The person is retired.' },
  claim_pending: { status: 409, message: 'A claim is already pending.' },
  claim_limit: { status: 429, message: 'Claim limit reached.' },
  already_claimed: { status: 409, message: 'The person has an approved claim.' },
  already_owner: { status: 409, message: 'The user already owns a person.' },
  not_a_candidate: { status: 422, message: 'The person has no candidacy.' },
  help_not_available: { status: 422, message: 'The user cannot receive offers.' },
  claim_email_domain_mismatch: {
    status: 422,
    message: "The sender address is not at the website's domain.",
  },
  email_required: { status: 422, message: 'An email address is required for this setting.' },
  push_not_supported: {
    status: 422,
    message: 'Push notifications are not available on this platform.',
  },
  office_not_runnable: { status: 422, message: 'This office cannot be run for.' },
  run_limit_reached: { status: 422, message: 'Too many open runs.' },
  public_limit: { status: 422, message: 'Too many public declarations.' },
  declaration_hidden: { status: 403, message: 'The declaration was hidden by an admin.' },
  declaration_ended: { status: 422, message: 'The declaration has ended.' },
  ballot_line_invalid: {
    status: 422,
    message: 'The ballot line is not available for this office.',
  },
  source_not_official: { status: 422, message: 'The cited link is not on an allowed host.' },
  measure_recently_reviewed: {
    status: 409,
    message:
      'A report on this measure was rejected in the last 30 days with the same official page.',
  },
  already_decided: { status: 409, message: 'The item was already decided.' },
  already_held: { status: 409, message: 'A legal hold exists for this item.' },
  already_active: { status: 409, message: 'The version is already active.' },
  model_missing: { status: 422, message: 'The version has no model.' },
  no_active_version: { status: 409, message: 'No version of this model is active.' },
  no_previous_version: { status: 409, message: 'No earlier version with a model exists.' },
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
  repost_not_allowed: { status: 422, message: 'This post cannot be reposted.' },
  report_target_empty: { status: 422, message: 'The conversation has no message to report.' },
  cannot_message_self: { status: 422, message: 'Cannot message oneself.' },
  messages_not_allowed: {
    status: 403,
    message: "The recipient's message setting refuses this sender.",
  },
  awaiting_reply: { status: 422, message: 'No more messages before a reply.' },
  request_not_accepted: { status: 409, message: 'The request must be accepted first.' },
  not_a_request: { status: 409, message: 'The conversation is not a request.' },
  request_text_only: { status: 422, message: 'Requests carry text only.' },
  shared_item_unavailable: { status: 422, message: 'The shared item is not available.' },
  membership_changed: { status: 409, message: 'The membership is not the one named.' },
  owner_must_transfer: { status: 409, message: 'The owner hands the group on before leaving.' },
  group_full: { status: 409, message: 'The group has no free place.' },
  chat_limit: { status: 409, message: 'The person is in as many chats as allowed.' },
  invitation_closed: { status: 409, message: 'The invitation is not open.' },
  invite_not_allowed: { status: 422, message: 'A person cannot be invited.' },
  attachment_not_allowed: { status: 422, message: 'The attachment cannot be sent here.' },
  room_read_only: { status: 403, message: 'Nothing can be written in this room.' },
  room_restricted: { status: 403, message: 'The member may not write in this room.' },
  slow_mode: { status: 429, message: 'The room has a pause between messages.' },
  room_paused: { status: 503, message: 'Chats are paused.' },
  chat_protected: { status: 409, message: 'Private messages are taken encrypted only.' },
  protected_paused: { status: 503, message: 'Encrypted chats are paused.' },
  epoch_over: { status: 409, message: 'The group moved on since this was made.' },
  period_over: { status: 409, message: 'The chat has another period.' },
  members_changed: { status: 409, message: 'A change of the group has to go first.' },
  list_changed: { status: 409, message: 'A device list changed since this was made.' },
  list_ahead: { status: 409, message: 'The entry is dated ahead of the server.' },
  clock_wrong: { status: 409, message: 'The keys are not good now by the clock of the server.' },
  list_full: { status: 409, message: 'The list of devices has all the entries it can have.' },
  state_old: { status: 409, message: 'The device sent something newer before.' },
  tree_missing: { status: 409, message: 'Pieces of the tree have to be sent as well.' },
  proof_invalid: { status: 403, message: 'The signature does not verify.' },
  device_not_active: { status: 403, message: 'The session belongs to no active device.' },
  device_not_in_chat: {
    status: 403,
    message: 'Another device has to take this one into the chat.',
  },
  too_many_changes: { status: 429, message: 'Too many changes of the group.' },
  later: { status: 429, message: 'The keys were renewed often enough today.' },
  snapshot_expired: {
    status: 409,
    message: "The feed snapshot is gone, expired or not the caller's.",
  },
  outcome_not_allowed: { status: 422, message: 'The outcome is not allowed for this target.' },
  target_gone: { status: 422, message: 'The reported item no longer exists.' },
  use_legal_hold: { status: 422, message: 'Preserve with a legal hold first.' },
  tag_not_found: { status: 404, message: 'The tag does not exist.' },
  cannot_target_self: { status: 422, message: 'Admins cannot act on their own account.' },
  cannot_target_admin: { status: 422, message: 'Admin accounts cannot be changed here.' },
  already_removed: { status: 409, message: 'Already removed.' },
  post_failed: { status: 409, message: 'The post failed processing.' },
  not_removed: { status: 409, message: 'Not removed.' },
  not_restorable: { status: 422, message: 'The restore window has passed.' },
  author_not_active: { status: 422, message: "The author's account is not active." },
  under_legal_hold: { status: 422, message: 'The item is under a legal hold.' },
  blocklisted: { status: 422, message: 'The media is on the block-list.' },
  original_not_live: { status: 422, message: 'The original post is not live.' },
  post_not_live: { status: 422, message: 'The post is not live.' },
  already_suspended: { status: 409, message: 'Already suspended.' },
  user_deleting: { status: 409, message: 'The account is being deleted.' },
  not_suspended: { status: 409, message: 'Not suspended.' },
  already_hidden: { status: 409, message: 'Already hidden.' },
  not_hidden: { status: 409, message: 'Not hidden.' },
  source_required: {
    status: 422,
    message: 'A value needs its source link, quote and confidence.',
  },
  confidence_not_allowed: { status: 422, message: 'High confidence needs two sources.' },
  removal_target_invalid: { status: 422, message: 'The removal target does not exist.' },
  suppress_invalid: { status: 422, message: 'That suppression is not allowed.' },
  settle_claim_first: { status: 409, message: 'The page is claimed; settle the claim first.' },
  hold_destroyed: { status: 409, message: "The hold's material was destroyed." },
  not_expired: { status: 422, message: 'The hold has not expired.' },
  flag_not_editable: { status: 422, message: 'This switch can only be turned on here.' },
  person_unavailable: { status: 422, message: 'The person is retired or merged.' },
  claimant_not_active: { status: 422, message: "The claimant's account is not active." },
  person_already_claimed: { status: 409, message: 'The person already has an owner.' },
  user_already_claims: {
    status: 409,
    message: 'The claimant already owns a person or has an approved claim.',
  },
  candidacy_required: {
    status: 422,
    message: 'The person has more than one candidacy and none was named.',
  },
  candidacy_invalid: { status: 422, message: "The candidacy is not the person's." },
  not_approved: { status: 409, message: 'The claim is not approved.' },
  nothing_pending: { status: 409, message: 'No link changes are pending.' },
  not_claimed: { status: 409, message: 'The person has no owner; pending links were cleared.' },
  merge_conflict: { status: 409, message: 'The two people cannot be merged.' },
  split_pair: { status: 422, message: 'The two people were split apart before.' },
  split_invalid: { status: 422, message: "The split names nothing, or rows not the person's." },
  split_moves_everything: {
    status: 422,
    message: 'The split would move every candidacy and seat of the person.',
  },
  election_not_found: { status: 422, message: "No election matches the filing's date and party." },
  election_ambiguous: { status: 422, message: 'More than one election matches the filing.' },
  candidacy_closed: { status: 409, message: 'The candidacy is closed as won or lost.' },
  alias_invalid: { status: 422, message: 'The two names are the same, or one is empty.' },
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

/** Whether an answer says that there is no session any more, ended on purpose or not. */
export function isSignedOutCode(code: string): boolean {
  return code === 'unauthenticated' || code === 'session_closed';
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
