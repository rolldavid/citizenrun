import { assertNever } from '@citizenrun/shared';
import type { OpsAlertKind, createI18n } from '@citizenrun/shared';
import type { WorkerEnv } from '../../env.ts';
import { renderLayout } from './layout.ts';

/** The translate function of an instance made by createI18n(). */
export type TFunction = ReturnType<typeof createI18n>['t'];

/** One email ready to send: its subject, its plain-text body and its HTML body. */
export type RenderedEmail = { subject: string; text: string; html: string };

/** The values an ops alert interpolates, as its payload holds them. */
export type OpsAlertValues = Readonly<Record<string, string | number | boolean | null>>;

type Interpolation = Readonly<Record<string, unknown>>;

/** What an alert's text interpolates: its values, then `env`. */
type AlertReplace = Readonly<Record<string, string | number | boolean>>;
type AlertOptions = { replace: AlertReplace; interpolation: { escapeValue: false } };

// The values go in `replace`, so a value named like an i18next option (count, lng, context,
// defaultValue, keySeparator, ...) is only ever text. The text body is plain text and the layout
// escapes the HTML once, so i18next escapes nothing.
function alertOptions(replace: AlertReplace): AlertOptions {
  return { replace, interpolation: { escapeValue: false } };
}

type OpsAlertSection = 'notifications:opsAlert';
type OpsAlertName =
  | 'jobFailed'
  | 'dumpStale'
  | 'connectionsHigh'
  | 'dbSizeHigh'
  | 'dbLoggingPaused'
  | 'partitionMissing'
  | 'bundleStale'
  | 'bundleRejected'
  | 'bundleHeld'
  | 'bundleBlocked'
  | 'laneLate'
  | 'partsBehind'
  | 'filingsWithdrawalGate'
  | 'filingsMissing'
  | 'filingsIncomplete'
  | 'resultsDarkStates'
  | 'modelRejected'
  | 'pushCredentials'
  | 'costProjection'
  | 'legalHoldExpiring'
  | 'sweepStopped'
  | 'pipelineJobAlarm'
  | 'moderationDigest'
  | 'stuckItems'
  | 'protectedChatsGrowing'
  | 'protectedAnswerLeftOut'
  | 'keyLogUnset'
  | 'keyLogStopped'
  | 'keyLogLate'
  | 'keyLogRefused'
  | 'keyLogDumpStale'
  | 'emailRefused'
  | 'databasePutBack'
  | 'restoreMarkStuck'
  | 'workerAwayAtStart'
  | 'storeKeyChanged'
  | 'keyLogDamaged';
type CostLineBody =
  | 'bodyStorage'
  | 'bodyUploadGrowth'
  | 'bodyEmailMonth'
  | 'bodyEmailDay'
  | 'bodySigninCeiling'
  | 'bodyGeocoding'
  | 'bodyGeocodingDay'
  | 'bodyTileBuilds'
  | 'bodyLabels'
  | 'bodyAiWorker'
  | 'bodyChatStorage'
  | 'bodyChatAccountStorage';
type DataDigestKey =
  | 'subject'
  | 'intro'
  | 'failures'
  | 'newBlockers'
  | 'cleared'
  | 'received'
  | 'ownerItems'
  | 'line'
  | 'more'
  | 'none'
  | 'link';
type OpsAlertKey =
  | `${OpsAlertSection}.${OpsAlertName}.${'subject' | 'body'}`
  | `${OpsAlertSection}.costProjection.${CostLineBody}`
  | `${OpsAlertSection}.visitorReadingHigh.${'subject' | 'bodyList' | 'bodyPage'}`
  | `${OpsAlertSection}.readsDegraded.${'subject' | 'bodyLastGood' | 'bodyLanding'}`
  | `${OpsAlertSection}.dataDigest.${DataDigestKey}`
  | `${OpsAlertSection}.dataEngine.${'off' | 'catchingUp'}`
  | 'common:notKnownYet';

/** The keys this file reads, with interpolation values known only at run time. */
type Translate = (key: OpsAlertKey, options: Interpolation) => string;

// One explicit pair of keys per kind, so the catalog check sees every key read.
function subjectAndBody(
  kind: OpsAlertKind,
  options: AlertOptions,
  t: Translate,
): { subject: string; body: string } {
  switch (kind) {
    case 'job_failed':
      return {
        subject: t('notifications:opsAlert.jobFailed.subject', options),
        body: t('notifications:opsAlert.jobFailed.body', options),
      };
    case 'dump_stale':
      return {
        subject: t('notifications:opsAlert.dumpStale.subject', options),
        body: t('notifications:opsAlert.dumpStale.body', options),
      };
    case 'connections_high':
      return {
        subject: t('notifications:opsAlert.connectionsHigh.subject', options),
        body: t('notifications:opsAlert.connectionsHigh.body', options),
      };
    case 'db_size_high':
      return {
        subject: t('notifications:opsAlert.dbSizeHigh.subject', options),
        body: t('notifications:opsAlert.dbSizeHigh.body', options),
      };
    case 'db_logging_paused':
      return {
        subject: t('notifications:opsAlert.dbLoggingPaused.subject', options),
        body: t('notifications:opsAlert.dbLoggingPaused.body', options),
      };
    case 'partition_missing':
      return {
        subject: t('notifications:opsAlert.partitionMissing.subject', options),
        body: t('notifications:opsAlert.partitionMissing.body', options),
      };
    case 'bundle_stale':
      return {
        subject: t('notifications:opsAlert.bundleStale.subject', options),
        body: t('notifications:opsAlert.bundleStale.body', options),
      };
    case 'bundle_rejected':
      return {
        subject: t('notifications:opsAlert.bundleRejected.subject', options),
        body: t('notifications:opsAlert.bundleRejected.body', options),
      };
    case 'bundle_held':
      return {
        subject: t('notifications:opsAlert.bundleHeld.subject', options),
        body: t('notifications:opsAlert.bundleHeld.body', options),
      };
    case 'bundle_blocked':
      return {
        subject: t('notifications:opsAlert.bundleBlocked.subject', options),
        body: t('notifications:opsAlert.bundleBlocked.body', options),
      };
    case 'lane_late':
      return {
        subject: t('notifications:opsAlert.laneLate.subject', options),
        body: t('notifications:opsAlert.laneLate.body', options),
      };
    case 'parts_behind':
      return {
        subject: t('notifications:opsAlert.partsBehind.subject', options),
        body: t('notifications:opsAlert.partsBehind.body', options),
      };
    case 'filings_withdrawal_gate':
      return {
        subject: t('notifications:opsAlert.filingsWithdrawalGate.subject', options),
        body: t('notifications:opsAlert.filingsWithdrawalGate.body', options),
      };
    case 'filings_missing':
      return {
        subject: t('notifications:opsAlert.filingsMissing.subject', options),
        body: t('notifications:opsAlert.filingsMissing.body', options),
      };
    case 'filings_incomplete':
      return {
        subject: t('notifications:opsAlert.filingsIncomplete.subject', options),
        body: t('notifications:opsAlert.filingsIncomplete.body', options),
      };
    case 'results_dark_states':
      return {
        subject: t('notifications:opsAlert.resultsDarkStates.subject', options),
        body: t('notifications:opsAlert.resultsDarkStates.body', options),
      };
    case 'model_rejected':
      return {
        subject: t('notifications:opsAlert.modelRejected.subject', options),
        body: t('notifications:opsAlert.modelRejected.body', options),
      };
    case 'push_credentials':
      return {
        subject: t('notifications:opsAlert.pushCredentials.subject', options),
        body: t('notifications:opsAlert.pushCredentials.body', options),
      };
    case 'email_refused':
      return {
        subject: t('notifications:opsAlert.emailRefused.subject', options),
        body: t('notifications:opsAlert.emailRefused.body', options),
      };
    case 'cost_projection':
      return {
        subject: t('notifications:opsAlert.costProjection.subject', options),
        body: costLineBody(options.replace, t),
      };
    case 'legal_hold_expiring':
      return {
        subject: t('notifications:opsAlert.legalHoldExpiring.subject', options),
        body: t('notifications:opsAlert.legalHoldExpiring.body', options),
      };
    case 'visitor_reading_high':
      return {
        subject: t('notifications:opsAlert.visitorReadingHigh.subject', options),
        body: visitorReadingBody(options.replace, t),
      };
    case 'reads_degraded':
      return {
        subject: t('notifications:opsAlert.readsDegraded.subject', options),
        body:
          options.replace['read'] === 'landing_failed'
            ? t('notifications:opsAlert.readsDegraded.bodyLanding', options)
            : t('notifications:opsAlert.readsDegraded.bodyLastGood', options),
      };
    case 'sweep_stopped':
      return {
        subject: t('notifications:opsAlert.sweepStopped.subject', options),
        body: t('notifications:opsAlert.sweepStopped.body', options),
      };
    case 'pipeline_job_alarm':
      return {
        subject: t('notifications:opsAlert.pipelineJobAlarm.subject', options),
        body: t('notifications:opsAlert.pipelineJobAlarm.body', options),
      };
    case 'moderation_digest':
      return {
        subject: t('notifications:opsAlert.moderationDigest.subject', options),
        body: withEngineLine(
          t('notifications:opsAlert.moderationDigest.body', options),
          options.replace,
          t,
        ),
      };
    case 'stuck_items':
      return {
        subject: t('notifications:opsAlert.stuckItems.subject', options),
        body: t('notifications:opsAlert.stuckItems.body', options),
      };
    case 'data_digest':
      return {
        subject: t('notifications:opsAlert.dataDigest.subject', options),
        body: dataDigestBody(options.replace, t),
      };
    case 'protected_chats_growing':
      return {
        subject: t('notifications:opsAlert.protectedChatsGrowing.subject', options),
        body: t('notifications:opsAlert.protectedChatsGrowing.body', options),
      };
    case 'protected_answer_left_out':
      return {
        subject: t('notifications:opsAlert.protectedAnswerLeftOut.subject', options),
        body: t('notifications:opsAlert.protectedAnswerLeftOut.body', options),
      };
    case 'key_log_unset':
      return {
        subject: t('notifications:opsAlert.keyLogUnset.subject', options),
        body: t('notifications:opsAlert.keyLogUnset.body', options),
      };
    case 'key_log_stopped':
      return {
        subject: t('notifications:opsAlert.keyLogStopped.subject', options),
        body: t('notifications:opsAlert.keyLogStopped.body', options),
      };
    case 'key_log_late':
      return {
        subject: t('notifications:opsAlert.keyLogLate.subject', options),
        body: t('notifications:opsAlert.keyLogLate.body', options),
      };
    case 'key_log_refused':
      return {
        subject: t('notifications:opsAlert.keyLogRefused.subject', options),
        body: t('notifications:opsAlert.keyLogRefused.body', options),
      };
    case 'key_log_dump_stale':
      return {
        subject: t('notifications:opsAlert.keyLogDumpStale.subject', options),
        body: t('notifications:opsAlert.keyLogDumpStale.body', options),
      };
    case 'database_put_back':
      return {
        subject: t('notifications:opsAlert.databasePutBack.subject', options),
        body: t('notifications:opsAlert.databasePutBack.body', options),
      };
    case 'restore_mark_stuck':
      return {
        subject: t('notifications:opsAlert.restoreMarkStuck.subject', options),
        body: t('notifications:opsAlert.restoreMarkStuck.body', options),
      };
    case 'worker_away_at_start':
      return {
        subject: t('notifications:opsAlert.workerAwayAtStart.subject', options),
        body: t('notifications:opsAlert.workerAwayAtStart.body', options),
      };
    case 'store_key_changed':
      return {
        subject: t('notifications:opsAlert.storeKeyChanged.subject', options),
        body: t('notifications:opsAlert.storeKeyChanged.body', options),
      };
    case 'key_log_damaged':
      return {
        subject: t('notifications:opsAlert.keyLogDamaged.subject', options),
        body: t('notifications:opsAlert.keyLogDamaged.body', options),
      };
    default:
      return assertNever(kind);
  }
}

// Bytes in one gigabyte, as the storage provider bills it; the cost lines' own constant.
const BYTES_PER_GB = 1_000_000_000; // OPS-cost-thresholds

const WHOLE = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0, useGrouping: true });
const GIGABYTES = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, useGrouping: true });

type NumberFormat = (value: number) => string;

const count: NumberFormat = (value) => WHOLE.format(value);
const gigabytes: NumberFormat = (bytes) => GIGABYTES.format(bytes / BYTES_PER_GB);
// US dollars from integer cents: whole dollars when the amount is whole, else two decimals.
const dollars: NumberFormat = (cents) => {
  const whole = Math.round(cents);
  const digits = whole % 100 === 0 ? 0 : 2;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(whole / 100);
};

// Micro-USD read as whole cents, then as dollars (D-852): 10,000 micro-USD make a cent.
const MICRO_USD_PER_CENT = 10_000; // OPS-alert-labels-spend
const microDollars: NumberFormat = (micro) => dollars(Math.round(micro / MICRO_USD_PER_CENT));
// US dollars read as whole cents, then as dollars (D-852).
const CENTS_PER_DOLLAR = 100;
const usDollars: NumberFormat = (amount) => dollars(Math.round(amount * CENTS_PER_DOLLAR));

// The line's numbers in the units its body names; a value that is not a number is kept as it is.
function inUnits(
  replace: AlertReplace,
  formats: { value: NumberFormat; projected: NumberFormat; threshold: NumberFormat },
): AlertOptions {
  const converted: Record<string, string | number | boolean> = { ...replace };
  for (const name of ['value', 'projected', 'threshold'] as const) {
    const number = replace[name];
    if (typeof number === 'number') {
      converted[name] = formats[name](number);
    }
  }
  return alertOptions(converted);
}

/**
 * A cost line's body, with each number in its unit (D-852): `storage` in gigabytes and dollars a
 * month, `upload_growth` in gigabytes, the email lines in emails, the geocoding lines in requests,
 * `tile_builds` in tiles, `labels` in dollars from micro-USD, `ai_worker` in dollars, the chat
 * lines in gigabytes. A line with
 * no body of its own reads the numbers as they were sent.
 */
function costLineBody(replace: AlertReplace, t: Translate): string {
  const line = replace['line'];
  switch (typeof line === 'string' ? line : '') {
    case 'storage':
      return t(
        'notifications:opsAlert.costProjection.bodyStorage',
        inUnits(replace, { value: gigabytes, projected: dollars, threshold: dollars }),
      );
    case 'upload_growth':
      return t(
        'notifications:opsAlert.costProjection.bodyUploadGrowth',
        inUnits(replace, { value: gigabytes, projected: gigabytes, threshold: gigabytes }),
      );
    case 'email_month':
      return t(
        'notifications:opsAlert.costProjection.bodyEmailMonth',
        inUnits(replace, { value: count, projected: count, threshold: count }),
      );
    case 'email_day':
      return t(
        'notifications:opsAlert.costProjection.bodyEmailDay',
        inUnits(replace, { value: count, projected: count, threshold: count }),
      );
    case 'signin_ceiling':
      return t(
        'notifications:opsAlert.costProjection.bodySigninCeiling',
        inUnits(replace, { value: count, projected: count, threshold: count }),
      );
    case 'geocoding':
      return t(
        'notifications:opsAlert.costProjection.bodyGeocoding',
        inUnits(replace, { value: count, projected: count, threshold: count }),
      );
    case 'geocoding_day':
      return t(
        'notifications:opsAlert.costProjection.bodyGeocodingDay',
        inUnits(replace, { value: count, projected: count, threshold: count }),
      );
    case 'tile_builds':
      return t(
        'notifications:opsAlert.costProjection.bodyTileBuilds',
        inUnits(replace, { value: count, projected: count, threshold: count }),
      );
    case 'labels':
      return t(
        'notifications:opsAlert.costProjection.bodyLabels',
        inUnits(replace, { value: microDollars, projected: microDollars, threshold: microDollars }),
      );
    case 'ai_worker':
      return t(
        'notifications:opsAlert.costProjection.bodyAiWorker',
        inUnits(replace, { value: usDollars, projected: usDollars, threshold: usDollars }),
      );
    case 'chat_storage':
      return t(
        'notifications:opsAlert.costProjection.bodyChatStorage',
        inUnits(replace, { value: gigabytes, projected: gigabytes, threshold: gigabytes }),
      );
    case 'chat_account_storage':
      return t(
        'notifications:opsAlert.costProjection.bodyChatAccountStorage',
        inUnits(replace, { value: gigabytes, projected: gigabytes, threshold: gigabytes }),
      );
    default:
      return t('notifications:opsAlert.costProjection.body', alertOptions(replace));
  }
}

// The visitor totals' body, by what was counted, with grouped digits.
function visitorReadingBody(replace: AlertReplace, t: Translate): string {
  const converted: Record<string, string | number | boolean> = { ...replace };
  for (const name of ['value', 'usual', 'threshold'] as const) {
    const number = replace[name];
    if (typeof number === 'number') {
      converted[name] = count(number);
    }
  }
  const options = alertOptions(converted);
  return replace['reading'] === 'page'
    ? t('notifications:opsAlert.visitorReadingHigh.bodyPage', options)
    : t('notifications:opsAlert.visitorReadingHigh.bodyList', options);
}

/** A digest's first part, and under it one line while the data engine is off or catches up. */
function withEngineLine(text: string, replace: AlertReplace, t: Translate): string {
  const engine = replace['engine'];
  if (engine === 'off') {
    return `${text}\n\n${t('notifications:opsAlert.dataEngine.off', alertOptions(replace))}`;
  }
  if (engine === 'catching_up') {
    return `${text}\n\n${t('notifications:opsAlert.dataEngine.catchingUp', alertOptions(replace))}`;
  }
  return text;
}

/** The most lines one section of the data digest lists (J-data-ops.digest). */
export const DATA_DIGEST_LINES = 5;

/** The value-name prefix of each listed section's lines. */
type DataDigestSection = 'failure' | 'newBlocker' | 'cleared' | 'owner';

function countValue(replace: AlertReplace, name: string): number {
  const value = replace[name];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

// `<prefix>1` to `<prefix>5`, the ones that are strings, in order.
function sectionLines(replace: AlertReplace, prefix: DataDigestSection): string[] {
  const lines: string[] = [];
  for (let n = 1; n <= DATA_DIGEST_LINES; n += 1) {
    const value = replace[`${prefix}${String(n)}`];
    if (typeof value === 'string' && value !== '') {
      lines.push(value);
    }
  }
  return lines;
}

// A section: its heading, then its lines and how many it leaves out (none for a section of a
// count only, whose `lines` is null), or "nothing new".
function digestSection(
  heading: string,
  total: number,
  lines: readonly string[] | null,
  t: Translate,
): string {
  const listed = lines !== null;
  if (total === 0) {
    return [heading, t('notifications:opsAlert.dataDigest.none', {})].join('\n');
  }
  const out = [heading];
  for (const line of lines ?? []) {
    out.push(t('notifications:opsAlert.dataDigest.line', alertOptions({ line })));
  }
  const more = total - (lines?.length ?? 0);
  if (listed && more > 0) {
    out.push(t('notifications:opsAlert.dataDigest.more', alertOptions({ more: count(more) })));
  }
  return out.join('\n');
}

/**
 * The data digest's body (J-data-ops.digest): the intro, then one section each for the failed and
 * missed runs, the new blockers, the cleared ones, the files received and the owner's items, each
 * with at most five lines and the count it leaves out, "nothing new" for an empty one, and the
 * Data page's link. Sections are separated by a blank line and lines by a line break.
 */
export function dataDigestBody(replace: AlertReplace, t: Translate): string {
  const total = (name: string): AlertOptions =>
    alertOptions({ total: count(countValue(replace, name)) });
  const owner = {
    open: countValue(replace, 'ownerOpen'),
    emailed: countValue(replace, 'ownerEmailed'),
    received: countValue(replace, 'ownerReceived'),
  };
  const sections = [
    withEngineLine(t('notifications:opsAlert.dataDigest.intro', alertOptions(replace)), replace, t),
    digestSection(
      t('notifications:opsAlert.dataDigest.failures', total('failures')),
      countValue(replace, 'failures'),
      sectionLines(replace, 'failure'),
      t,
    ),
    digestSection(
      t('notifications:opsAlert.dataDigest.newBlockers', total('newBlockers')),
      countValue(replace, 'newBlockers'),
      sectionLines(replace, 'newBlocker'),
      t,
    ),
    digestSection(
      t('notifications:opsAlert.dataDigest.cleared', total('cleared')),
      countValue(replace, 'cleared'),
      sectionLines(replace, 'cleared'),
      t,
    ),
    digestSection(
      t('notifications:opsAlert.dataDigest.received', total('received')),
      countValue(replace, 'received'),
      null,
      t,
    ),
    digestSection(
      t(
        'notifications:opsAlert.dataDigest.ownerItems',
        alertOptions({
          open: count(owner.open),
          emailed: count(owner.emailed),
          received: count(owner.received),
        }),
      ),
      owner.open + owner.emailed + owner.received,
      sectionLines(replace, 'owner'),
      t,
    ),
    t('notifications:opsAlert.dataDigest.link', alertOptions(replace)),
  ];
  return sections.join('\n\n');
}

function render(
  input: { kind: OpsAlertKind; values: OpsAlertValues; env: WorkerEnv['envLabel'] },
  t: Translate,
): RenderedEmail {
  const notKnownYet = t('common:notKnownYet', {});
  const values: Record<string, string | number | boolean> = {};
  for (const [name, value] of Object.entries(input.values)) {
    // `appName` and `env` are the alert's own, never a payload's.
    if (name !== 'appName' && name !== 'env') {
      values[name] = value ?? notKnownYet;
    }
  }
  const options = alertOptions({ ...values, env: input.env });
  const { subject, body } = subjectAndBody(input.kind, options, t);
  return {
    subject,
    text: `${body}\n`,
    // One paragraph per line: a body of one line is one paragraph.
    html: renderLayout({
      title: subject,
      heading: subject,
      paragraphs: body.split('\n').filter((line) => line !== ''),
      footer: null,
    }),
  };
}

/**
 * The operators' email for one ops alert, in English: a null value reads "not known yet", the
 * subject starts with the product name and `env`. The text
 * body is plain; the HTML escapes every value once, in the layout. No unsubscribe line.
 */
export function renderOpsAlert(
  input: { kind: OpsAlertKind; values: OpsAlertValues; env: WorkerEnv['envLabel'] },
  t: TFunction,
): RenderedEmail {
  return render(input, t as Translate); // values are named at run time; typed keys need them all
}
