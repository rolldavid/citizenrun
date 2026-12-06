import { describe, expect, it } from 'vitest';
import { ApiError, ERROR_CODES, FIELD_CODES, assertNever } from './errors.ts';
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
};

// The codes the run and notification routes answer with, and their statuses.
const RUN_CODE_STATUSES: Record<string, number> = {
  email_required: 422,
  push_not_supported: 422,
  office_not_runnable: 422,
  public_limit: 422,
  declaration_hidden: 403,
  declaration_ended: 422,
  ballot_line_invalid: 422,
};

// The records and funding codes, written out by hand (L-error-registry).
const RECORD_CODE_STATUSES: Record<string, number> = {
  source_not_official: 422,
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

describe('error registry', () => {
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

  it('holds exactly the starting, account, bundle, civic, run, record and social codes', () => {
    expect(Object.keys(ERROR_CODES).sort()).toEqual(
      [
        ...STARTING_CODES,
        ...Object.keys(ACCOUNT_CODE_STATUSES),
        ...Object.keys(BUNDLE_CODE_STATUSES),
        ...Object.keys(CIVIC_CODE_STATUSES),
        ...Object.keys(RUN_CODE_STATUSES),
        ...Object.keys(RECORD_CODE_STATUSES),
        ...Object.keys(RECORD_ADMIN_CODE_STATUSES),
        ...Object.keys(SOCIAL_CODE_STATUSES),
      ].sort(),
    );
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
    expect(Object.keys(RUN_CODE_STATUSES)).toHaveLength(7);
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
      422, 422, 422, 503, 422, 422, 422, 422, 422,
    ]);
  });

  it('withdrawn codes do not exist', () => {
    for (const code of ['follow_limit', 'run_limit', 'field_report_limit']) {
      expect(Object.hasOwn(ERROR_CODES, code), code).toBe(false);
    }
  });

  it('the civic codes have their catalog text', () => {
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
    expect(Object.keys(ACCOUNT_CODE_STATUSES)).toHaveLength(34);
  });

  it('no later code is registered', () => {
    for (const code of [
      'snapshot_expired',
      'repost_not_allowed',
      'report_target_empty',
      'help_not_available',
      'person_retired',
      'claim_email_domain_mismatch',
      'measure_recently_reviewed',
    ]) {
      expect(Object.hasOwn(ERROR_CODES, code)).toBe(false);
    }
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
});

describe('ApiError', () => {
  it('ApiError carries its code, status and fields', () => {
    const err = new ApiError('invalid_request', { fields: { handle: 'too_short' } });
    expect(err.status).toBe(400);
    expect(err.fields.handle).toBe('too_short');
    expect(err.retryAfterSeconds).toBeNull();
    expect(err.name).toBe('ApiError');
    expect(err.message).toBe('The request is not valid.');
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
