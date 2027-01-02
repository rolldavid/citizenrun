import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from './error-messages.ts';
import { ApiError, FIELD_CODES, assertNever } from './errors.ts';
import type { ErrorCode } from './errors.ts';
import { errors } from './i18n/en/errors.ts';

const STATUSES = [400, 401, 403, 404, 409, 413, 422, 426, 429, 500, 503];

const STARTING_CODES = [
  'client_header_required',
  'internal',
  'invalid_cursor',
  'invalid_request',
  'not_found',
  'payload_too_large',
  'rate_limited',
  'unavailable',
  'upgrade_required',
];

// The account codes and their statuses, written out by hand (L-error-registry).
const ACCOUNT_CODE_STATUSES: Record<string, number> = {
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
  passkey_unknown: 422,
  passkey_removed: 422,
  passkey_limit_reached: 409,
  passkey_touch_required: 403,
  last_sign_in_method: 409,
  way_in_too_new: 403,
  provider_not_linked: 409,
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
};

// The codes the admin bundle routes answer with, and their statuses.
const BUNDLE_CODE_STATUSES: Record<string, number> = {
  bundle_busy: 409,
  bundle_not_reloadable: 409,
  bundle_not_held: 409,
  bundle_not_revertable: 409,
};

// The civic codes and their statuses (L-error-registry).
const CIVIC_CODE_STATUSES: Record<string, number> = {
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
};

// The candidate, claim and help codes and their statuses (L-error-registry).
const CANDIDATE_CODE_STATUSES: Record<string, number> = {
  person_retired: 422,
  claim_pending: 409,
  claim_limit: 429,
  already_claimed: 409,
  already_owner: 409,
  not_a_candidate: 422,
  help_not_available: 422,
  claim_email_domain_mismatch: 422,
};

// The codes the run and notification routes answer with, and their statuses.
const RUN_CODE_STATUSES: Record<string, number> = {
  email_required: 422,
  push_not_supported: 422,
  office_not_runnable: 422,
  run_limit_reached: 422,
  public_limit: 422,
  declaration_hidden: 403,
  declaration_ended: 422,
  ballot_line_invalid: 422,
};

// The records and funding codes, written out by hand (L-error-registry).
const RECORD_CODE_STATUSES: Record<string, number> = {
  source_not_official: 422,
  measure_recently_reviewed: 409,
};

// The admin codes the records routes answer with, registered early (D-980), and their statuses.
const RECORD_ADMIN_CODE_STATUSES: Record<string, number> = {
  already_decided: 409,
  already_held: 409,
  already_active: 409,
  already_withdrawn: 409,
  value_invalid: 422,
  action_not_allowed: 422,
  use_report_decision: 409,
};

// The codes the candidate admin routes answer with, and their statuses, written out by hand
// (L-error-registry). `action_not_allowed` is registered with the records admin codes above.
const CANDIDATE_ADMIN_CODE_STATUSES: Record<string, number> = {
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
  action_not_allowed: 422,
  election_not_found: 422,
  election_ambiguous: 422,
  candidacy_closed: 409,
  alias_invalid: 422,
};

// The model admin codes with their developer messages and English, written out by hand (L-error-registry).
const MODEL_ADMIN_CODES = {
  already_active: {
    status: 409,
    message: 'The version is already active.',
    text: 'This version is already active.',
  },
  model_missing: {
    status: 422,
    message: 'The version has no model.',
    text: "This version's model file was cleared, so it can't be activated.",
  },
  no_active_version: {
    status: 409,
    message: 'No version of this model is active.',
    text: 'No version of this model is active.',
  },
  no_previous_version: {
    status: 409,
    message: 'No earlier version with a model exists.',
    text: "There's no earlier version with a model to roll back to.",
  },
} as const;

// The kill-switch, account and social codes and their statuses, written out by hand (L-error-registry).
const SOCIAL_CODE_STATUSES: Record<string, number> = {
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
};

// The rooms' codes.
const ROOM_CODE_STATUSES: Record<string, number> = {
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
};

// The repost and message codes: status, developer message and `errors:` text, written out by hand.
const MESSAGE_CODES: Record<string, { status: number; message: string; text: string }> = {
  cannot_message_self: {
    status: 422,
    message: 'Cannot message oneself.',
    text: "You can't send a message to yourself.",
  },
  messages_not_allowed: {
    status: 403,
    message: "The recipient's message setting refuses this sender.",
    text: "This person isn't accepting messages from you.",
  },
  awaiting_reply: {
    status: 422,
    message: 'No more messages before a reply.',
    text: 'Wait for a reply before sending more messages.',
  },
  request_not_accepted: {
    status: 409,
    message: 'The request must be accepted first.',
    text: 'Accept this request to reply.',
  },
  not_a_request: {
    status: 409,
    message: 'The conversation is not a request.',
    text: "This conversation isn't a request anymore.",
  },
  request_text_only: {
    status: 422,
    message: 'Requests carry text only.',
    text: 'Message requests can only contain text.',
  },
  shared_item_unavailable: {
    status: 422,
    message: 'The shared item is not available.',
    text: "That can't be shared right now.",
  },
  repost_not_allowed: {
    status: 422,
    message: 'This post cannot be reposted.',
    text: "This can't be reposted.",
  },
  report_target_empty: {
    status: 422,
    message: 'The conversation has no message to report.',
    text: "There's no message here to report.",
  },
};

// The feed's code (FEED area).
const FEED_CODE_STATUSES: Record<string, number> = {
  snapshot_expired: 409,
};

// The codes the moderation admin routes answer with: status, developer message and `errors:` text,
// written out by hand. Five of them were registered earlier for the records routes (D-980).
const ADMIN_MODERATION_CODES: Record<string, { status: number; message: string; text: string }> = {
  already_decided: {
    status: 409,
    message: 'The item was already decided.',
    text: 'This was already decided. Refresh to see the decision.',
  },
  outcome_not_allowed: {
    status: 422,
    message: 'The outcome is not allowed for this target.',
    text: "That action isn't available for this report.",
  },
  target_gone: {
    status: 422,
    message: 'The reported item no longer exists.',
    text: 'The reported item no longer exists. Dismiss the report instead.',
  },
  use_legal_hold: {
    status: 422,
    message: 'Preserve with a legal hold first.',
    text: 'Make a legal hold for this report before anything is removed.',
  },
  use_report_decision: {
    status: 409,
    message: 'Decide this item with its report or request.',
    text: 'Decide this item from its report or removal request.',
  },
  tag_not_found: {
    status: 404,
    message: 'The tag does not exist.',
    text: "That tag isn't on the post anymore.",
  },
  cannot_target_self: {
    status: 422,
    message: 'Admins cannot act on their own account.',
    text: "You can't do this to your own account.",
  },
  cannot_target_admin: {
    status: 422,
    message: 'Admin accounts cannot be changed here.',
    text: "You can't do this to an admin account.",
  },
  already_removed: {
    status: 409,
    message: 'Already removed.',
    text: 'This was already removed.',
  },
  post_failed: {
    status: 409,
    message: 'The post failed processing.',
    text: 'This post failed to process, so there is nothing to remove.',
  },
  not_removed: {
    status: 409,
    message: 'Not removed.',
    text: "This isn't removed, so it can't be restored.",
  },
  not_restorable: {
    status: 422,
    message: 'The restore window has passed.',
    text: "This was removed more than 30 days ago and can't be restored.",
  },
  author_not_active: {
    status: 422,
    message: "The author's account is not active.",
    text: "The author's account isn't active, so this can't go live.",
  },
  under_legal_hold: {
    status: 422,
    message: 'The item is under a legal hold.',
    text: "This is under a legal hold and can't be changed.",
  },
  blocklisted: {
    status: 422,
    message: 'The media is on the block-list.',
    text: "This media is on the block-list and can't be restored.",
  },
  original_not_live: {
    status: 422,
    message: 'The original post is not live.',
    text: "The original post isn't live, so this repost can't be restored.",
  },
  post_not_live: {
    status: 422,
    message: 'The post is not live.',
    text: "The post isn't live, so this comment can't be restored.",
  },
  already_suspended: {
    status: 409,
    message: 'Already suspended.',
    text: 'This account is already suspended.',
  },
  user_deleting: {
    status: 409,
    message: 'The account is being deleted.',
    text: 'This account is being deleted.',
  },
  not_suspended: {
    status: 409,
    message: 'Not suspended.',
    text: "This account isn't suspended.",
  },
  already_hidden: {
    status: 409,
    message: 'Already hidden.',
    text: 'This run is already hidden.',
  },
  not_hidden: {
    status: 409,
    message: 'Not hidden.',
    text: "This run isn't hidden.",
  },
  source_required: {
    status: 422,
    message: 'A value needs its source link, quote and confidence.',
    text: 'Add the source link, the quote and the confidence.',
  },
  confidence_not_allowed: {
    status: 422,
    message: 'High confidence needs two sources.',
    text: 'High confidence needs two sources. Choose medium or low.',
  },
  value_invalid: {
    status: 422,
    message: 'The value does not fit this office.',
    text: "That value doesn't fit this office. Check it and try again.",
  },
  removal_target_invalid: {
    status: 422,
    message: 'The removal target does not exist.',
    text: "That item wasn't found. Check the link or the id.",
  },
  settle_claim_first: {
    status: 409,
    message: 'The page is claimed; settle the claim first.',
    text: "This person's page is claimed. Settle the claim first, then decide this request.",
  },
  suppress_invalid: {
    status: 422,
    message: 'That suppression is not allowed.',
    text: "That field can't be suppressed for this request.",
  },
  already_held: {
    status: 409,
    message: 'A legal hold exists for this item.',
    text: 'This item already has a legal hold.',
  },
  hold_destroyed: {
    status: 409,
    message: "The hold's material was destroyed.",
    text: "This hold's material was already destroyed.",
  },
  not_expired: {
    status: 422,
    message: 'The hold has not expired.',
    text: "This hold hasn't expired yet.",
  },
  flag_not_editable: {
    status: 422,
    message: 'This switch can only be turned on here.',
    text: 'This switch can only be turned on here.',
  },
  already_withdrawn: {
    status: 409,
    message: 'The strike was already withdrawn.',
    text: 'This strike was already withdrawn.',
  },
};

describe('error registry', () => {
  it('admin moderation error codes', () => {
    expect(Object.keys(ADMIN_MODERATION_CODES)).toHaveLength(33);
    const registered = Object.fromEntries(
      Object.keys(ADMIN_MODERATION_CODES).map((code) => [
        code,
        Object.hasOwn(ERROR_CODES, code)
          ? ERROR_CODES[code as ErrorCode] // narrowed by the hasOwn check above
          : null,
      ]),
    );
    expect(registered).toEqual(
      Object.fromEntries(
        Object.entries(ADMIN_MODERATION_CODES).map(([code, { status, message }]) => [
          code,
          { status, message },
        ]),
      ),
    );
    // One code, one status: the admin's answer for an account being deleted is not sign-in's (D-472).
    expect(ERROR_CODES.user_deleting.status).toBe(409);
    expect(ERROR_CODES.account_deleting.status).toBe(403);
  });

  it('the admin moderation codes have their catalog text', () => {
    const catalog: Record<string, string> = errors;
    for (const [code, { text }] of Object.entries(ADMIN_MODERATION_CODES)) {
      expect(catalog[code], code).toBe(text);
      expect(text, code).not.toContain('{{');
    }
  });

  it('social error codes', () => {
    expect(Object.keys(SOCIAL_CODE_STATUSES)).toHaveLength(18);
    const registered = Object.fromEntries(
      Object.keys(SOCIAL_CODE_STATUSES).map((code) => [
        code,
        Object.hasOwn(ERROR_CODES, code)
          ? ERROR_CODES[code as ErrorCode].status // narrowed by the hasOwn check above
          : null,
      ]),
    );
    expect(registered).toEqual(SOCIAL_CODE_STATUSES);
    // The common codes the social routes answer with were registered before them, once.
    expect(ERROR_CODES.daily_limit_reached.status).toBe(429);
    expect(ERROR_CODES.upload_invalid.status).toBe(422);
    expect(Object.hasOwn(ERROR_CODES, 'ai_consent_required')).toBe(false);
  });

  it('the social codes have their catalog text', () => {
    expect(errors.signups_closed).toBe('New sign-ups are paused for now. Try again later.');
    expect(errors.posting_paused).toBe('Posting is paused for now. Try again later.');
    expect(errors.uploads_paused).toBe('Uploads are paused for now. Try again later.');
    expect(errors.web_video_paused).toBe(
      'Video uploads on the web are paused for now. Use the phone app or try again later.',
    );
    expect(errors.dms_paused).toBe('Messages are paused for now. Try again later.');
    expect(errors.id_conflict).toBe("That couldn't be saved. Try again.");
    expect(errors.account_banned).toBe("This sign-in can't be used to make an account.");
    expect(errors.text_not_allowed).toBe("That text can't be used. Change it and try again.");
    expect(errors.link_not_allowed_yet).toBe("New accounts can't add links to a bio yet.");
    expect(errors.id_out_of_window).toBe(
      "That couldn't be sent. Check your device's date and time, then try again.",
    );
    expect(errors.media_invalid).toBe('A post holds 1 to 10 photos or one video.');
    expect(errors.links_not_allowed).toBe("New accounts can't include links yet.");
    expect(errors.tag_not_allowed).toBe("You can't tag that account.");
    expect(errors.tag_target_not_found).toBe(
      "Something you tagged isn't available anymore. Remove it and try again.",
    );
    expect(errors.cannot_follow_self).toBe("You can't follow yourself.");
    expect(errors.cannot_block_self).toBe("You can't block yourself.");
    expect(errors.invalid_parent).toBe("You can't reply to that comment.");
    expect(errors.cannot_report_self).toBe("You can't report your own content.");
    for (const code of Object.keys(SOCIAL_CODE_STATUSES)) {
      const text: unknown = Object.entries(errors).find(([key]) => key === code)?.[1];
      expect(typeof text, code).toBe('string');
      expect(String(text), code).not.toContain('{{');
    }
  });

  it('the repost and message codes have their statuses, messages and catalog text', () => {
    expect(Object.keys(MESSAGE_CODES)).toHaveLength(9);
    const catalog: Record<string, string> = errors;
    for (const [code, { status, message, text }] of Object.entries(MESSAGE_CODES)) {
      expect(
        Object.hasOwn(ERROR_CODES, code)
          ? ERROR_CODES[code as ErrorCode] // narrowed by the hasOwn check above
          : null,
        code,
      ).toEqual({ status, message });
      expect(catalog[code], code).toBe(text);
    }
    // The codes the message routes share with other areas were registered before them, once.
    expect(ERROR_CODES.links_not_allowed.status).toBe(422);
    expect(ERROR_CODES.id_out_of_window.status).toBe(422);
    expect(ERROR_CODES.dms_paused.status).toBe(403);
  });

  it('withdrawn message codes do not exist', () => {
    for (const code of ['conversation_limit_reached', 'upload_not_usable']) {
      expect(Object.hasOwn(ERROR_CODES, code), code).toBe(false);
    }
  });

  it('every error code maps to one status', () => {
    const entries = Object.entries(ERROR_CODES);
    expect(new Set(entries.map(([code]) => code)).size).toBe(entries.length);
    for (const [code, { status, message }] of entries) {
      expect(code).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(STATUSES).toContain(status);
      expect(message.length).toBeGreaterThan(0);
      expect(message).not.toContain('{{');
    }
    expect(ERROR_CODES.internal).toEqual({ status: 500, message: 'Internal error.' });
  });

  it('snapshot_expired is 409', () => {
    expect(ERROR_CODES.snapshot_expired).toEqual({
      status: FEED_CODE_STATUSES['snapshot_expired'],
      message: "The feed snapshot is gone, expired or not the caller's.",
    });
    expect(new ApiError('snapshot_expired').status).toBe(409);
    expect(errors.snapshot_expired).toBe('This list has changed. Refresh to see the latest.');
  });

  it('holds exactly the starting, account, bundle, civic, run, record, social, message, feed and admin moderation codes', () => {
    expect(Object.keys(ERROR_CODES).sort()).toEqual(
      [
        ...new Set([
          ...STARTING_CODES,
          ...Object.keys(ACCOUNT_CODE_STATUSES),
          ...Object.keys(BUNDLE_CODE_STATUSES),
          ...Object.keys(CIVIC_CODE_STATUSES),
          ...Object.keys(CANDIDATE_CODE_STATUSES),
          ...Object.keys(RUN_CODE_STATUSES),
          ...Object.keys(RECORD_CODE_STATUSES),
          ...Object.keys(RECORD_ADMIN_CODE_STATUSES),
          ...Object.keys(MODEL_ADMIN_CODES),
          ...Object.keys(SOCIAL_CODE_STATUSES),
          ...Object.keys(MESSAGE_CODES),
          ...Object.keys(ROOM_CODE_STATUSES),
          ...Object.keys(FEED_CODE_STATUSES),
          ...Object.keys(ADMIN_MODERATION_CODES),
          ...Object.keys(CANDIDATE_ADMIN_CODE_STATUSES),
        ]),
      ].sort(),
    );
  });

  it('the codes of the rooms have their statuses', () => {
    for (const [code, status] of Object.entries(ROOM_CODE_STATUSES)) {
      expect(ERROR_CODES[code as ErrorCode].status, code).toBe(status);
    }
  });

  it('the run and notification codes have their statuses', () => {
    const registered = Object.fromEntries(
      Object.keys(RUN_CODE_STATUSES).map((code) => [
        code,
        Object.hasOwn(ERROR_CODES, code)
          ? ERROR_CODES[code as ErrorCode].status // narrowed by the hasOwn check above
          : null,
      ]),
    );
    expect(registered).toEqual(RUN_CODE_STATUSES);
    expect(Object.keys(RUN_CODE_STATUSES)).toHaveLength(8);
  });

  it('the run and notification codes have their catalog text', () => {
    expect(errors.email_required).toBe('Add an email address to your account first.');
    expect(errors.push_not_supported).toBe('Push alerts work in the phone app.');
    expect(errors.office_not_runnable).toBe("You can't start a run for this office.");
    expect(errors.public_limit).toBe('You can have 3 public runs at once.');
    expect(errors.declaration_hidden).toBe(
      "This run was taken off the office page, so it can't be made public.",
    );
    expect(errors.declaration_ended).toBe('This run has ended.');
    expect(errors.ballot_line_invalid).toBe("That ballot line isn't open for this office.");
  });

  it('the record code has its status, message and catalog text', () => {
    expect(ERROR_CODES.source_not_official).toEqual({
      status: RECORD_CODE_STATUSES['source_not_official'],
      message: 'The cited link is not on an allowed host.',
    });
    expect(errors.source_not_official).toBe('That link is not on an official site for this item.');
  });

  it('the measure guard code has its status, message and catalog text', () => {
    expect(ERROR_CODES.measure_recently_reviewed).toEqual({
      status: RECORD_CODE_STATUSES['measure_recently_reviewed'],
      message:
        'A report on this measure was rejected in the last 30 days with the same official page.',
    });
    expect(errors.measure_recently_reviewed).toBe(
      'This measure was reviewed in the last 30 days. A new report needs a different official page.',
    );
  });

  it('the records admin codes have their statuses and catalog text', () => {
    const registered = Object.fromEntries(
      Object.keys(RECORD_ADMIN_CODE_STATUSES).map((code) => [
        code,
        Object.hasOwn(ERROR_CODES, code)
          ? ERROR_CODES[code as ErrorCode].status // narrowed by the hasOwn check above
          : null,
      ]),
    );
    expect(registered).toEqual(RECORD_ADMIN_CODE_STATUSES);
    expect(errors.already_decided).toBe('This was already decided. Refresh to see the decision.');
    expect(errors.already_held).toBe('This item already has a legal hold.');
    expect(errors.already_active).toBe('This version is already active.');
    expect(errors.already_withdrawn).toBe('This strike was already withdrawn.');
    expect(errors.value_invalid).toBe(
      "That value doesn't fit this office. Check it and try again.",
    );
    expect(errors.action_not_allowed).toBe('That decision does not fit this row.');
    expect(errors.use_report_decision).toBe('Decide this item from its report or removal request.');
  });

  it('the model admin codes have their statuses, messages and catalog text', () => {
    const catalog: Record<string, string> = errors;
    for (const [code, { status, message, text }] of Object.entries(MODEL_ADMIN_CODES)) {
      expect(
        Object.hasOwn(ERROR_CODES, code)
          ? ERROR_CODES[code as ErrorCode] // narrowed by the hasOwn check above
          : null,
        code,
      ).toEqual({ status, message });
      expect(catalog[code], code).toBe(text);
    }
  });

  it('the civic codes have their statuses', () => {
    const registered = Object.fromEntries(
      Object.keys(CIVIC_CODE_STATUSES).map((code) => [
        code,
        Object.hasOwn(ERROR_CODES, code)
          ? ERROR_CODES[code as ErrorCode].status // narrowed by the hasOwn check above
          : null,
      ]),
    );
    expect(registered).toEqual(CIVIC_CODE_STATUSES);
    expect(Object.values(CIVIC_CODE_STATUSES)).toEqual([
      422, 422, 422, 503, 422, 422, 422, 422, 422, 403,
    ]);
  });

  it('withdrawn codes do not exist', () => {
    for (const code of ['follow_limit', 'run_limit', 'field_report_limit']) {
      expect(Object.hasOwn(ERROR_CODES, code), code).toBe(false);
    }
  });

  it('the civic codes have their catalog text', () => {
    expect(errors.candidate_tools_off).toBe(
      "Candidate tools aren't available in this state right now.",
    );
    expect(errors.address_not_found).toBe(
      'We could not find that address. Check it, or use your location.',
    );
    expect(errors.need_street_address).toBe('Add a street address.');
    expect(errors.outside_us).toBe('United States only.');
    expect(errors.geocoder_unavailable).toBe(
      "We can't look up addresses right now. Try again, or use your location.",
    );
    expect(errors.office_retired).toBe('This office is no longer listed.');
    expect(errors.area_too_large).toBe(
      'That area has too many offices. Zoom in or choose a smaller area.',
    );
    expect(errors.not_in_results).toBe("That office wasn't in these results.");
    expect(errors.account_too_new).toBe('New accounts can do this after their first 24 hours.');
    expect(errors.link_invalid).toBe(
      'Use a full link that starts with https:// and names a website.',
    );
  });

  it('every bundle code has its status', () => {
    for (const [code, status] of Object.entries(BUNDLE_CODE_STATUSES)) {
      expect(Object.hasOwn(ERROR_CODES, code), code).toBe(true);
      expect(Object.entries(ERROR_CODES).find(([key]) => key === code)?.[1].status, code).toBe(
        status,
      );
    }
  });

  it('every account code has its status', () => {
    const registered = Object.fromEntries(
      Object.keys(ACCOUNT_CODE_STATUSES).map((code) => [
        code,
        Object.hasOwn(ERROR_CODES, code)
          ? ERROR_CODES[code as ErrorCode].status // narrowed by the hasOwn check above
          : null,
      ]),
    );
    expect(registered).toEqual(ACCOUNT_CODE_STATUSES);
    expect(Object.keys(ACCOUNT_CODE_STATUSES)).toHaveLength(45);
  });

  it('the candidate, claim and help codes have their statuses and messages', () => {
    const registered = Object.fromEntries(
      Object.keys(CANDIDATE_CODE_STATUSES).map((code) => [
        code,
        Object.hasOwn(ERROR_CODES, code)
          ? ERROR_CODES[code as ErrorCode].status // narrowed by the hasOwn check above
          : null,
      ]),
    );
    expect(registered).toEqual(CANDIDATE_CODE_STATUSES);
    expect(ERROR_CODES.person_retired.message).toBe('The person is retired.');
    expect(ERROR_CODES.claim_pending.message).toBe('A claim is already pending.');
    expect(ERROR_CODES.claim_limit.message).toBe('Claim limit reached.');
    expect(ERROR_CODES.already_claimed.message).toBe('The person has an approved claim.');
    expect(ERROR_CODES.already_owner.message).toBe('The user already owns a person.');
    expect(ERROR_CODES.not_a_candidate.message).toBe('The person has no candidacy.');
    expect(ERROR_CODES.help_not_available.message).toBe('The user cannot receive offers.');
    expect(ERROR_CODES.claim_email_domain_mismatch.message).toBe(
      "The sender address is not at the website's domain.",
    );
  });

  it('the candidate, claim and help codes have their catalog text', () => {
    expect(errors.person_retired).toBe('This profile is no longer listed.');
    expect(errors.claim_pending).toBe('You already have a claim waiting for review.');
    expect(errors.claim_limit).toBe("You've made 3 claims in the last 30 days. Try again later.");
    expect(errors.already_claimed).toBe('This profile has already been claimed.');
    expect(errors.already_owner).toBe('Your account already owns a candidate profile.');
    expect(errors.not_a_candidate).toBe('Only the profile of someone who filed can be claimed.');
    expect(errors.help_not_available).toBe("This person isn't taking offers of help right now.");
    expect(errors.claim_email_domain_mismatch).toBe(
      "Use an email address at your campaign website's domain.",
    );
  });

  it('every code has catalog text', () => {
    const keys = Object.keys(errors).filter((key) => key !== 'generic');
    expect(keys.sort()).toEqual(Object.keys(ERROR_CODES).sort());
    for (const text of Object.values(errors)) {
      expect(text.length).toBeGreaterThan(0);
    }
  });

  it('the texts the screens quote are the registry texts', () => {
    expect(errors.reauth_mismatch).toBe(
      'That is a different account. Sign in with the one you are using.',
    );
    expect(errors.email_in_use).toBe('That email belongs to another account.');
    expect(errors.email_undeliverable).toBe(
      "We can't send email to that address. Use another one.",
    );
    expect(errors.email_signin_paused).toBe(
      'Sign-in by email is paused. Try Apple or Google, or try again later.',
    );
    expect(errors.handle_change_too_soon).toBe(
      'You changed your handle recently. You can change it again on {{date}}.',
    );
  });

  it('names the product only through appName', () => {
    expect(errors.unavailable_in_state).toBe("{{appName}} isn't available in your state yet.");
  });

  it('lists each field code once', () => {
    expect(new Set(FIELD_CODES).size).toBe(FIELD_CODES.length);
  });

  it('the candidate admin codes are registered once at their statuses', () => {
    const registered = Object.fromEntries(
      Object.keys(CANDIDATE_ADMIN_CODE_STATUSES).map((code) => [
        code,
        Object.hasOwn(ERROR_CODES, code)
          ? ERROR_CODES[code as ErrorCode].status // narrowed by the hasOwn check above
          : null,
      ]),
    );
    expect(registered).toEqual(CANDIDATE_ADMIN_CODE_STATUSES);
    // A key written twice in the registry's object literal does not compile; these two codes
    // keep the statuses they were first registered at.
    expect(ERROR_CODES.already_decided.status).toBe(409);
    expect(ERROR_CODES.upload_invalid.status).toBe(422);
    const keys = Object.keys(ERROR_CODES);
    expect(keys.filter((code) => code === 'already_decided')).toHaveLength(1);
    expect(keys.filter((code) => code === 'upload_invalid')).toHaveLength(1);
  });

  it('the candidate admin codes have their catalog text', () => {
    expect(errors.person_unavailable).toBe(
      'This person was merged or retired, so this cannot be done.',
    );
    expect(errors.claimant_not_active).toBe(
      "The claimant's account is suspended or being deleted.",
    );
    expect(errors.person_already_claimed).toBe('Someone already owns this profile.');
    expect(errors.user_already_claims).toBe(
      'The claimant already owns a profile or has an approved claim.',
    );
    expect(errors.candidacy_required).toBe(
      'This person has more than one candidacy. Choose the one this claim is for.',
    );
    expect(errors.candidacy_invalid).toBe("That candidacy is not this person's.");
    expect(errors.not_approved).toBe('Only an approved claim can be revoked.');
    expect(errors.nothing_pending).toBe('No changed links are waiting.');
    expect(errors.not_claimed).toBe(
      'Nobody owns this profile now, so the changed links were cleared.',
    );
    expect(errors.merge_conflict).toBe('These two people cannot be merged yet.');
    expect(errors.split_pair).toBe(
      'These two people were split apart before and cannot be merged.',
    );
    expect(errors.split_invalid).toBe(
      'Choose candidacies, seats or names that belong to this person.',
    );
    expect(errors.split_moves_everything).toBe(
      'Leave at least one candidacy or seat with this person. To rename them, edit the name.',
    );
    expect(errors.action_not_allowed).toBe('That decision does not fit this row.');
    expect(errors.election_not_found).toBe(
      "No election of this office matches the filing's date and party. Choose the election.",
    );
    expect(errors.election_ambiguous).toBe('More than one election matches. Choose the election.');
    expect(errors.candidacy_closed).toBe('That candidacy is already closed as won or lost.');
    expect(errors.alias_invalid).toBe('The two names are the same, or one is empty.');
  });

  it('the merge conflict reasons are field codes', () => {
    expect(FIELD_CODES).toContain('both_claimed');
    expect(FIELD_CODES).toContain('candidacy_collision');
    expect(FIELD_CODES).toHaveLength(12);
  });
});

describe('ApiError', () => {
  it('ApiError carries its code, status and fields', () => {
    const err = new ApiError('invalid_request', { fields: { handle: 'too_short' } });
    expect(err.status).toBe(400);
    expect(err.fields.handle).toBe('too_short');
    expect(err.retryAfterSeconds).toBeNull();
    expect(err.name).toBe('ApiError');
    expect(err.message).toBe('invalid_request');
    expect(err).toBeInstanceOf(Error);
  });

  it('defaults fields to empty and keeps a retry delay', () => {
    const err = new ApiError('rate_limited', { retryAfterSeconds: 30 });
    expect(err.fields).toEqual({});
    expect(err.retryAfterSeconds).toBe(30);
    expect(err.status).toBe(429);
  });
});

describe('assertNever', () => {
  it('assertNever throws without the value', () => {
    const unexpected = 'secret' as never; // a value the types say cannot occur, as from input
    let caught: unknown = null;
    try {
      assertNever(unexpected);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught instanceof Error ? caught.message : 'secret').not.toContain('secret');
  });
});
