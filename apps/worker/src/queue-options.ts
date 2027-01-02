import { JOB_POLICIES } from '@citizenrun/shared';
import type { JobName } from '@citizenrun/shared';
import type { QueueOptions, WorkOptions } from './jobs/types.ts';

// Every queue: three attempts in all with backoff, finished jobs kept 24 hours, and a dead letter
// to ops.dead except on ops.dead itself (D-238). The policy is JOB_POLICIES's (D-827). The other
// values are tunable constants of the queue's job; a job file reads its row here, never from queues.ts.

/** Each queue's pg-boss queue options and work options. */
export const QUEUE_OPTIONS: {
  readonly [N in JobName]: { readonly queue: QueueOptions; readonly work: WorkOptions };
} = {
  'ops.dead': {
    queue: {
      policy: JOB_POLICIES['ops.dead'], // J-ops.dead
      retryLimit: 2, // D-238
      retryDelay: 60, // J-ops.dead
      retryBackoff: true, // D-238
      retryDelayMax: 600, // J-ops.dead
      expireInSeconds: 300, // J-ops.dead
      heartbeatSeconds: null, // J-ops.dead
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: null, // D-238: the dead-letter queue has none of its own
    },
    work: {
      localConcurrency: 1, // J-ops.dead
      pollingIntervalSeconds: 5, // J-ops.dead
    },
  },
  'ops.alert': {
    queue: {
      policy: JOB_POLICIES['ops.alert'], // J-ops.alert
      retryLimit: 2, // D-238
      retryDelay: 60, // J-ops.alert
      retryBackoff: true, // D-238
      retryDelayMax: 900, // J-ops.alert
      expireInSeconds: 120, // J-ops.alert
      heartbeatSeconds: null, // J-ops.alert
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-ops.alert
      pollingIntervalSeconds: 5, // J-ops.alert
    },
  },
  'ops.heartbeat': {
    queue: {
      policy: JOB_POLICIES['ops.heartbeat'], // J-ops.heartbeat
      retryLimit: 2, // D-238
      retryDelay: 5, // J-ops.heartbeat
      retryBackoff: true, // D-238
      retryDelayMax: 30, // J-ops.heartbeat
      expireInSeconds: 30, // J-ops.heartbeat
      heartbeatSeconds: null, // J-ops.heartbeat
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-ops.heartbeat
      pollingIntervalSeconds: 5, // J-ops.heartbeat
    },
  },
  'backup.check': {
    queue: {
      policy: JOB_POLICIES['backup.check'], // J-backup.check
      retryLimit: 2, // D-238
      retryDelay: 300, // J-backup.check
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-backup.check
      expireInSeconds: 300, // J-backup.check
      heartbeatSeconds: null, // J-backup.check
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-backup.check
      pollingIntervalSeconds: 10, // J-backup.check
    },
  },
  'db.connections-check': {
    queue: {
      policy: JOB_POLICIES['db.connections-check'], // J-db.connections-check
      retryLimit: 2, // D-238
      retryDelay: 300, // J-db.connections-check
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-db.connections-check
      expireInSeconds: 120, // J-db.connections-check
      heartbeatSeconds: null, // J-db.connections-check
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-db.connections-check
      pollingIntervalSeconds: 10, // J-db.connections-check
    },
  },
  'cost.check': {
    queue: {
      policy: JOB_POLICIES['cost.check'], // J-cost.check
      retryLimit: 2, // D-238
      retryDelay: 300, // J-cost.check
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-cost.check
      expireInSeconds: 1800, // J-cost.check
      heartbeatSeconds: 60, // J-cost.check
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-cost.check
      pollingIntervalSeconds: 10, // J-cost.check
    },
  },
  'account.delete': {
    queue: {
      policy: JOB_POLICIES['account.delete'], // J-account.delete
      retryLimit: 2, // D-238
      retryDelay: 60, // J-account.delete
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-account.delete
      expireInSeconds: 3600, // J-account.delete
      heartbeatSeconds: 60, // J-account.delete
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 2, // J-account.delete
      pollingIntervalSeconds: 5, // J-account.delete
    },
  },
  'account.export': {
    queue: {
      policy: JOB_POLICIES['account.export'], // J-account.export
      retryLimit: 2, // D-238
      retryDelay: 60, // J-account.export
      retryBackoff: true, // D-238
      retryDelayMax: 1800, // J-account.export
      expireInSeconds: 1800, // J-account.export
      heartbeatSeconds: 60, // J-account.export
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 2, // J-account.export
      pollingIntervalSeconds: 5, // J-account.export
    },
  },
  'cleanup.retention': {
    queue: {
      policy: JOB_POLICIES['cleanup.retention'], // J-cleanup.retention
      retryLimit: 2, // D-238
      retryDelay: 300, // J-cleanup.retention
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-cleanup.retention
      expireInSeconds: 7200, // J-cleanup.retention
      heartbeatSeconds: 60, // J-cleanup.retention
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-cleanup.retention
      pollingIntervalSeconds: 10, // J-cleanup.retention
    },
  },
  'uploads.cleanup': {
    queue: {
      policy: JOB_POLICIES['uploads.cleanup'], // J-uploads.cleanup
      retryLimit: 2, // D-238
      retryDelay: 30, // J-uploads.cleanup
      retryBackoff: true, // D-238
      retryDelayMax: 900, // J-uploads.cleanup
      expireInSeconds: 300, // J-uploads.cleanup
      heartbeatSeconds: null, // J-uploads.cleanup
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 4, // J-uploads.cleanup
      pollingIntervalSeconds: 5, // J-uploads.cleanup
    },
  },
  'media.process.image': {
    queue: {
      policy: JOB_POLICIES['media.process.image'], // J-media.process
      retryLimit: 2, // D-238
      retryDelay: 2, // J-media.process
      retryBackoff: true, // D-238
      retryDelayMax: 60, // J-media.process
      expireInSeconds: 120, // J-media.process
      heartbeatSeconds: null, // J-media.process
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 2, // J-media.process
      pollingIntervalSeconds: 1, // J-media.process
    },
  },
  'notify.email': {
    queue: {
      policy: JOB_POLICIES['notify.email'], // J-notify.email
      retryLimit: 2, // D-238
      retryDelay: 60, // J-notify.email
      retryBackoff: true, // D-238
      retryDelayMax: 1800, // J-notify.email
      expireInSeconds: 120, // J-notify.email
      heartbeatSeconds: null, // J-notify.email
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 4, // J-notify.email
      pollingIntervalSeconds: 2, // J-notify.email
    },
  },
  'bundle.poll': {
    queue: {
      policy: JOB_POLICIES['bundle.poll'], // J-bundle.poll
      retryLimit: 2, // D-238
      retryDelay: 60, // J-bundle.poll
      retryBackoff: true, // D-238
      retryDelayMax: 900, // J-bundle.poll
      expireInSeconds: 300, // J-bundle.poll
      heartbeatSeconds: null, // J-bundle.poll
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-bundle.poll
      pollingIntervalSeconds: 10, // J-bundle.poll
    },
  },
  'bundle.load': {
    queue: {
      policy: JOB_POLICIES['bundle.load'], // J-bundle.load
      retryLimit: 2, // D-238
      retryDelay: 300, // J-bundle.load
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-bundle.load
      expireInSeconds: 14400, // J-bundle.load
      heartbeatSeconds: 60, // J-bundle.load
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-bundle.load
      pollingIntervalSeconds: 5, // J-bundle.load
    },
  },
  'bundle.revert': {
    queue: {
      policy: JOB_POLICIES['bundle.revert'], // J-bundle.revert
      retryLimit: 2, // D-238
      retryDelay: 300, // J-bundle.revert
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-bundle.revert
      expireInSeconds: 7200, // J-bundle.revert
      heartbeatSeconds: 60, // J-bundle.revert
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-bundle.revert
      pollingIntervalSeconds: 5, // J-bundle.revert
    },
  },
  'score.issues': {
    queue: {
      policy: JOB_POLICIES['score.issues'], // J-score.issues
      retryLimit: 2, // D-238
      retryDelay: 60, // J-score.issues
      retryBackoff: true, // D-238
      retryDelayMax: 900, // J-score.issues
      expireInSeconds: 3600, // J-score.issues
      heartbeatSeconds: 60, // J-score.issues
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-score.issues
      pollingIntervalSeconds: 5, // J-score.issues
    },
  },
  'db.size-check': {
    queue: {
      policy: JOB_POLICIES['db.size-check'], // J-db.size-check
      retryLimit: 2, // D-238
      retryDelay: 300, // J-db.size-check
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-db.size-check
      expireInSeconds: 120, // J-db.size-check
      heartbeatSeconds: null, // J-db.size-check
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-db.size-check
      pollingIntervalSeconds: 10, // J-db.size-check
    },
  },
  'field-reports.export': {
    queue: {
      policy: JOB_POLICIES['field-reports.export'], // J-field-reports.export
      retryLimit: 2, // D-238
      retryDelay: 300, // J-field-reports.export
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-field-reports.export
      expireInSeconds: 600, // J-field-reports.export
      heartbeatSeconds: null, // J-field-reports.export
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-field-reports.export
      pollingIntervalSeconds: 10, // J-field-reports.export
    },
  },
  'score.offices': {
    queue: {
      policy: JOB_POLICIES['score.offices'], // D-238
      retryLimit: 2, // D-238
      retryDelay: 300, // J-score.offices
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-score.offices
      expireInSeconds: 14400, // J-score.offices
      heartbeatSeconds: 60, // J-score.offices
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-score.offices
      pollingIntervalSeconds: 5, // J-score.offices
    },
  },
  'tiles.prewarm': {
    queue: {
      policy: JOB_POLICIES['tiles.prewarm'], // J-tiles.prewarm
      retryLimit: 2, // D-238
      retryDelay: 300, // J-tiles.prewarm
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-tiles.prewarm
      expireInSeconds: 7200, // J-tiles.prewarm
      heartbeatSeconds: 60, // J-tiles.prewarm
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-tiles.prewarm
      pollingIntervalSeconds: 10, // J-tiles.prewarm
    },
  },
  'places.overlaps': {
    queue: {
      policy: JOB_POLICIES['places.overlaps'], // D-1087
      retryLimit: 2, // D-238
      retryDelay: 300,
      retryBackoff: true, // D-238
      retryDelayMax: 3600,
      expireInSeconds: 7200,
      heartbeatSeconds: 60,
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1,
      pollingIntervalSeconds: 30,
    },
  },
  'zip-shares.load': {
    queue: {
      policy: JOB_POLICIES['zip-shares.load'], // D-1233
      retryLimit: 2, // D-238
      retryDelay: 300,
      retryBackoff: true, // D-238
      retryDelayMax: 3600,
      expireInSeconds: 1800,
      heartbeatSeconds: 60,
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1,
      pollingIntervalSeconds: 30,
    },
  },
  'bundle.keep': {
    queue: {
      policy: JOB_POLICIES['bundle.keep'],
      retryLimit: 2, // D-238
      retryDelay: 300,
      retryBackoff: true, // D-238
      retryDelayMax: 3600,
      expireInSeconds: 7200,
      heartbeatSeconds: 60,
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1,
      pollingIntervalSeconds: 30,
    },
  },
  'notify.event': {
    queue: {
      policy: JOB_POLICIES['notify.event'], // J-notify.event
      retryLimit: 2, // D-238
      retryDelay: 10, // J-notify.event
      retryBackoff: true, // D-238
      retryDelayMax: 600, // J-notify.event
      expireInSeconds: 600, // J-notify.event
      heartbeatSeconds: 60, // J-notify.event
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 4, // J-notify.event
      pollingIntervalSeconds: 1, // J-notify.event
    },
  },
  'notify.push': {
    queue: {
      policy: JOB_POLICIES['notify.push'], // J-notify.push
      retryLimit: 2, // D-238
      retryDelay: 30, // J-notify.push
      retryBackoff: true, // D-238
      retryDelayMax: 900, // J-notify.push
      expireInSeconds: 300, // J-notify.push
      heartbeatSeconds: null, // J-notify.push
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 4, // J-notify.push
      pollingIntervalSeconds: 1, // J-notify.push
      batchSize: 25, // J-notify.push
    },
  },
  'notify.push-receipts': {
    queue: {
      policy: JOB_POLICIES['notify.push-receipts'], // J-notify.push-receipts
      retryLimit: 2, // D-238
      retryDelay: 300, // J-notify.push-receipts
      retryBackoff: true, // D-238
      retryDelayMax: 1800, // J-notify.push-receipts
      expireInSeconds: 300, // J-notify.push-receipts
      heartbeatSeconds: null, // J-notify.push-receipts
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 2, // J-notify.push-receipts
      pollingIntervalSeconds: 10, // J-notify.push-receipts
    },
  },
  'notify.deadlines': {
    queue: {
      policy: JOB_POLICIES['notify.deadlines'], // J-notify.deadlines
      retryLimit: 2, // D-238
      retryDelay: 300, // J-notify.deadlines
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-notify.deadlines
      expireInSeconds: 3600, // J-notify.deadlines
      heartbeatSeconds: 60, // J-notify.deadlines
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-notify.deadlines
      pollingIntervalSeconds: 10, // J-notify.deadlines
    },
  },
  'media.process.video': {
    queue: {
      policy: JOB_POLICIES['media.process.video'], // J-media.process
      retryLimit: 2, // D-238
      retryDelay: 30, // J-media.process
      retryBackoff: true, // D-238
      retryDelayMax: 300, // J-media.process
      expireInSeconds: 600, // D-238: the video queue's expiry
      heartbeatSeconds: 60, // D-238: the video queue's heartbeat
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // D-238: one video at a time
      pollingIntervalSeconds: 1, // J-media.process
    },
  },
  'moderate.text': {
    queue: {
      policy: JOB_POLICIES['moderate.text'], // J-moderate.text
      retryLimit: 2, // D-238
      retryDelay: 2, // J-moderate.text
      retryBackoff: true, // D-238
      retryDelayMax: 30, // J-moderate.text
      expireInSeconds: 120, // J-moderate.text
      heartbeatSeconds: null, // J-moderate.text
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 4, // J-moderate.text
      pollingIntervalSeconds: 1, // J-moderate.text
    },
  },
  'moderate.release': {
    queue: {
      policy: JOB_POLICIES['moderate.release'], // J-moderate.release
      retryLimit: 2, // D-238
      retryDelay: 2, // J-moderate.release
      retryBackoff: true, // D-238
      retryDelayMax: 30, // J-moderate.release
      expireInSeconds: 60, // J-moderate.release
      heartbeatSeconds: null, // J-moderate.release
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 2, // J-moderate.release
      pollingIntervalSeconds: 1, // J-moderate.release
    },
  },
  'moderate.photo': {
    queue: {
      policy: JOB_POLICIES['moderate.photo'], // J-moderate.photo
      retryLimit: 2, // D-238
      retryDelay: 10, // J-moderate.photo
      retryBackoff: true, // D-238
      retryDelayMax: 300, // J-moderate.photo
      expireInSeconds: 120, // J-moderate.photo
      heartbeatSeconds: null, // J-moderate.photo
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 2, // J-moderate.photo
      pollingIntervalSeconds: 1, // J-moderate.photo
    },
  },
  'moderate.sweep': {
    queue: {
      policy: JOB_POLICIES['moderate.sweep'], // J-moderate.sweep
      retryLimit: 2, // D-238
      retryDelay: 60, // J-moderate.sweep
      retryBackoff: true, // D-238
      retryDelayMax: 600, // J-moderate.sweep
      expireInSeconds: 300, // J-moderate.sweep
      heartbeatSeconds: null, // J-moderate.sweep
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-moderate.sweep
      pollingIntervalSeconds: 10, // J-moderate.sweep
    },
  },
  'legal.hold': {
    queue: {
      policy: JOB_POLICIES['legal.hold'], // J-legal.hold
      retryLimit: 2, // D-238
      retryDelay: 60, // J-legal.hold
      retryBackoff: true, // D-238
      retryDelayMax: 1800, // J-legal.hold
      expireInSeconds: 1800, // J-legal.hold
      heartbeatSeconds: 60, // J-legal.hold
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-legal.hold
      pollingIntervalSeconds: 5, // J-legal.hold
    },
  },
  'legal.destroy': {
    queue: {
      policy: JOB_POLICIES['legal.destroy'], // J-legal.destroy
      retryLimit: 2, // D-238
      retryDelay: 60, // J-legal.destroy
      retryBackoff: true, // D-238
      retryDelayMax: 1800, // J-legal.destroy
      expireInSeconds: 1800, // J-legal.destroy
      heartbeatSeconds: 60, // J-legal.destroy
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-legal.destroy
      pollingIntervalSeconds: 5, // J-legal.destroy
    },
  },
  'reports.sla': {
    queue: {
      policy: JOB_POLICIES['reports.sla'], // J-reports.sla
      retryLimit: 2, // D-238
      retryDelay: 120, // J-reports.sla
      retryBackoff: true, // D-238
      retryDelayMax: 1800, // J-reports.sla
      expireInSeconds: 300, // J-reports.sla
      heartbeatSeconds: null, // J-reports.sla
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-reports.sla
      pollingIntervalSeconds: 10, // J-reports.sla
    },
  },
  'ai.ledger-sync': {
    queue: {
      policy: JOB_POLICIES['ai.ledger-sync'], // J-ai.ledger-sync
      retryLimit: 2, // D-238
      retryDelay: 120, // J-ai.ledger-sync
      retryBackoff: true, // D-238
      retryDelayMax: 1800, // J-ai.ledger-sync
      expireInSeconds: 300, // J-ai.ledger-sync
      heartbeatSeconds: null, // J-ai.ledger-sync
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-ai.ledger-sync
      pollingIntervalSeconds: 10, // J-ai.ledger-sync
    },
  },
  'replay.log': {
    queue: {
      policy: JOB_POLICIES['replay.log'], // J-replay.log
      retryLimit: 2, // D-238
      retryDelay: 60, // J-replay.log
      retryBackoff: true, // D-238
      retryDelayMax: 1800, // J-replay.log
      expireInSeconds: 120, // J-replay.log
      heartbeatSeconds: null, // J-replay.log
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 2, // J-replay.log
      pollingIntervalSeconds: 5, // J-replay.log
    },
  },
  'suggestions.build': {
    queue: {
      policy: JOB_POLICIES['suggestions.build'], // J-suggestions.build
      retryLimit: 2, // D-238
      retryDelay: 600, // J-suggestions.build
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-suggestions.build
      expireInSeconds: 7200, // J-suggestions.build
      heartbeatSeconds: 60, // J-suggestions.build
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-suggestions.build
      pollingIntervalSeconds: 10, // J-suggestions.build
    },
  },
  'affinity.decay': {
    queue: {
      policy: JOB_POLICIES['affinity.decay'], // J-affinity.decay
      retryLimit: 2, // D-238
      retryDelay: 600, // J-affinity.decay
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-affinity.decay
      expireInSeconds: 3600, // J-affinity.decay
      heartbeatSeconds: 60, // J-affinity.decay
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-affinity.decay
      pollingIntervalSeconds: 10, // J-affinity.decay
    },
  },
  'ml.export': {
    queue: {
      policy: JOB_POLICIES['ml.export'], // J-ml.export
      retryLimit: 2, // D-238
      retryDelay: 900, // J-ml.export
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-ml.export
      expireInSeconds: 10800, // J-ml.export
      heartbeatSeconds: 60, // J-ml.export
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-ml.export
      pollingIntervalSeconds: 10, // J-ml.export
    },
  },
  'models.poll': {
    queue: {
      policy: JOB_POLICIES['models.poll'], // J-models.poll
      retryLimit: 2, // D-238
      retryDelay: 120, // J-models.poll
      retryBackoff: true, // D-238
      retryDelayMax: 1800, // J-models.poll
      expireInSeconds: 900, // J-models.poll
      heartbeatSeconds: null, // J-models.poll
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-models.poll
      pollingIntervalSeconds: 10, // J-models.poll
    },
  },
  'partitions.ensure': {
    queue: {
      policy: JOB_POLICIES['partitions.ensure'], // J-partitions.ensure
      retryLimit: 2, // D-238
      retryDelay: 300, // J-partitions.ensure
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-partitions.ensure
      expireInSeconds: 300, // J-partitions.ensure
      heartbeatSeconds: null, // J-partitions.ensure
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-partitions.ensure
      pollingIntervalSeconds: 10, // J-partitions.ensure
    },
  },
  'filings.poll': {
    queue: {
      policy: JOB_POLICIES['filings.poll'], // J-filings.poll
      retryLimit: 2, // D-238
      retryDelay: 60, // J-filings.poll
      retryBackoff: true, // D-238
      retryDelayMax: 900, // J-filings.poll
      expireInSeconds: 300, // J-filings.poll
      heartbeatSeconds: null, // J-filings.poll
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-filings.poll
      pollingIntervalSeconds: 10, // J-filings.poll
    },
  },
  'filings.match': {
    queue: {
      policy: JOB_POLICIES['filings.match'], // J-filings.match
      retryLimit: 2, // D-238
      retryDelay: 300, // J-filings.match
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-filings.match
      expireInSeconds: 7200, // J-filings.match
      heartbeatSeconds: 60, // J-filings.match
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-filings.match
      pollingIntervalSeconds: 5, // J-filings.match
    },
  },
  'sitemap.build': {
    queue: {
      policy: JOB_POLICIES['sitemap.build'], // J-sitemap.build
      retryLimit: 2, // D-238
      retryDelay: 600, // J-sitemap.build
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-sitemap.build
      expireInSeconds: 3600, // J-sitemap.build
      heartbeatSeconds: 60, // J-sitemap.build
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-sitemap.build
      pollingIntervalSeconds: 10, // J-sitemap.build
    },
  },
  'money.poll': {
    queue: {
      policy: JOB_POLICIES['money.poll'], // J-money.poll
      retryLimit: 2, // D-238
      retryDelay: 60, // J-money.poll
      retryBackoff: true, // D-238
      retryDelayMax: 900, // J-money.poll
      expireInSeconds: 300, // J-money.poll
      heartbeatSeconds: null, // J-money.poll
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-money.poll
      pollingIntervalSeconds: 10, // J-money.poll
    },
  },
  'money.load': {
    queue: {
      policy: JOB_POLICIES['money.load'], // J-money.load
      retryLimit: 2, // D-238
      retryDelay: 300, // J-money.load
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-money.load
      expireInSeconds: 14400, // J-money.load
      heartbeatSeconds: 60, // J-money.load
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-money.load
      pollingIntervalSeconds: 5, // J-money.load
    },
  },
  'record-reports.export': {
    queue: {
      policy: JOB_POLICIES['record-reports.export'], // J-record-reports.export
      retryLimit: 2, // D-238
      retryDelay: 300, // J-record-reports.export
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-record-reports.export
      expireInSeconds: 600, // J-record-reports.export
      heartbeatSeconds: null, // J-record-reports.export
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-record-reports.export
      pollingIntervalSeconds: 10, // J-record-reports.export
    },
  },
  'record-overrides.export': {
    queue: {
      policy: JOB_POLICIES['record-overrides.export'], // J-record-overrides.export
      retryLimit: 2, // D-238
      retryDelay: 60, // J-record-overrides.export
      retryBackoff: true, // D-238
      retryDelayMax: 900, // J-record-overrides.export
      expireInSeconds: 300, // J-record-overrides.export
      heartbeatSeconds: null, // J-record-overrides.export
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-record-overrides.export
      pollingIntervalSeconds: 5, // J-record-overrides.export
    },
  },
  'record-reports.sla': {
    queue: {
      policy: JOB_POLICIES['record-reports.sla'], // J-record-reports.sla
      retryLimit: 2, // D-238
      retryDelay: 120, // J-record-reports.sla
      retryBackoff: true, // D-238
      retryDelayMax: 1800, // J-record-reports.sla
      expireInSeconds: 300, // J-record-reports.sla
      heartbeatSeconds: null, // J-record-reports.sla
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-record-reports.sla
      pollingIntervalSeconds: 10, // J-record-reports.sla
    },
  },
  'data-ops.ingest': {
    queue: {
      policy: JOB_POLICIES['data-ops.ingest'], // J-data-ops.ingest
      retryLimit: 2, // D-238
      retryDelay: 60, // J-data-ops.ingest
      retryBackoff: true, // D-238
      retryDelayMax: 900, // J-data-ops.ingest
      expireInSeconds: 900, // J-data-ops.ingest
      heartbeatSeconds: 60, // J-data-ops.ingest
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-data-ops.ingest
      pollingIntervalSeconds: 10, // J-data-ops.ingest
    },
  },
  'data-engine.sync': {
    queue: {
      policy: JOB_POLICIES['data-engine.sync'], // J-data-engine.sync
      retryLimit: 2, // D-238
      retryDelay: 15, // J-data-engine.sync
      retryBackoff: true, // D-238
      retryDelayMax: 120, // J-data-engine.sync
      expireInSeconds: 120, // J-data-engine.sync
      heartbeatSeconds: null, // J-data-engine.sync
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-data-engine.sync
      pollingIntervalSeconds: 2, // J-data-engine.sync
    },
  },
  'data-ops.save-copy': {
    queue: {
      policy: JOB_POLICIES['data-ops.save-copy'], // J-data-ops.save-copy
      retryLimit: 2, // D-238
      retryDelay: 60, // J-data-ops.save-copy
      retryBackoff: true, // D-238
      retryDelayMax: 900, // J-data-ops.save-copy
      expireInSeconds: 3600, // J-data-ops.save-copy
      heartbeatSeconds: 60, // J-data-ops.save-copy
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-data-ops.save-copy
      pollingIntervalSeconds: 5, // J-data-ops.save-copy
    },
  },
  'data-ops.digest': {
    queue: {
      policy: JOB_POLICIES['data-ops.digest'], // J-data-ops.digest
      retryLimit: 2, // D-238
      retryDelay: 300, // J-data-ops.digest
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-data-ops.digest
      expireInSeconds: 300, // J-data-ops.digest
      heartbeatSeconds: null, // J-data-ops.digest
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-data-ops.digest
      pollingIntervalSeconds: 10, // J-data-ops.digest
    },
  },
  'records.poll': {
    queue: {
      policy: JOB_POLICIES['records.poll'], // J-records.poll
      retryLimit: 2, // D-238
      retryDelay: 60, // J-records.poll
      retryBackoff: true, // D-238
      retryDelayMax: 900, // J-records.poll
      expireInSeconds: 300, // J-records.poll
      heartbeatSeconds: null, // J-records.poll
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-records.poll
      pollingIntervalSeconds: 10, // J-records.poll
    },
  },
  'records.load': {
    queue: {
      policy: JOB_POLICIES['records.load'], // J-records.load
      retryLimit: 2, // D-238
      retryDelay: 300, // J-records.load
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-records.load
      expireInSeconds: 14400, // J-records.load
      heartbeatSeconds: 60, // J-records.load
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-records.load
      pollingIntervalSeconds: 5, // J-records.load
    },
  },
  'record-notices.send': {
    queue: {
      policy: JOB_POLICIES['record-notices.send'], // J-record-notices.send
      retryLimit: 2, // D-238
      retryDelay: 300, // J-record-notices.send
      retryBackoff: true, // D-238
      retryDelayMax: 3600, // J-record-notices.send
      expireInSeconds: 3600, // J-record-notices.send
      heartbeatSeconds: 60, // J-record-notices.send
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1, // J-record-notices.send
      pollingIntervalSeconds: 10, // J-record-notices.send
    },
  },
  'rooms.sweep-joins': {
    queue: {
      policy: JOB_POLICIES['rooms.sweep-joins'],
      retryLimit: 2, // D-238
      retryDelay: 60,
      retryBackoff: true, // D-238
      retryDelayMax: 600,
      expireInSeconds: 120, // a run ends itself after 50 seconds
      heartbeatSeconds: null,
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1,
      pollingIntervalSeconds: 10,
    },
  },
  'rooms.reconcile': {
    queue: {
      policy: JOB_POLICIES['rooms.reconcile'],
      retryLimit: 2, // D-238
      retryDelay: 300,
      retryBackoff: true, // D-238
      retryDelayMax: 3600,
      expireInSeconds: 900, // one read of every membership
      heartbeatSeconds: null,
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1,
      pollingIntervalSeconds: 10,
    },
  },
  'activity.read': {
    queue: {
      policy: JOB_POLICIES['activity.read'],
      retryLimit: 2, // D-238
      retryDelay: 60,
      retryBackoff: true, // D-238
      retryDelayMax: 600,
      expireInSeconds: 600,
      heartbeatSeconds: 60,
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1,
      pollingIntervalSeconds: 10,
    },
  },
  'notify.walk': {
    queue: {
      policy: JOB_POLICIES['notify.walk'],
      retryLimit: 2, // D-238
      retryDelay: 10,
      retryBackoff: true, // D-238
      retryDelayMax: 600,
      expireInSeconds: 600,
      heartbeatSeconds: 60,
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 2, // two walks at once, however many followers wait
      pollingIntervalSeconds: 1,
    },
  },
  'rooms.refresh-author': {
    queue: {
      policy: JOB_POLICIES['rooms.refresh-author'],
      retryLimit: 2, // D-238
      retryDelay: 30,
      retryBackoff: true, // D-238
      retryDelayMax: 600,
      expireInSeconds: 900, // every room of one account, each in its own transaction
      heartbeatSeconds: null,
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1,
      pollingIntervalSeconds: 2, // somebody is looking at what should be gone
    },
  },
  'rooms.fill': {
    queue: {
      policy: JOB_POLICIES['rooms.fill'],
      retryLimit: 2, // D-238
      retryDelay: 30,
      retryBackoff: true, // D-238
      retryDelayMax: 600,
      expireInSeconds: 300, // one batch of follows
      heartbeatSeconds: null,
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1,
      pollingIntervalSeconds: 2,
    },
  },
  'media.process.file': {
    queue: {
      policy: JOB_POLICIES['media.process.file'],
      retryLimit: 2, // D-238
      retryDelay: 2,
      retryBackoff: true, // D-238
      retryDelayMax: 60,
      expireInSeconds: 120, // one check takes 15 at most
      heartbeatSeconds: null,
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1,
      pollingIntervalSeconds: 1, // the sender waits for it
    },
  },
  'keylog.run': {
    queue: {
      policy: JOB_POLICIES['keylog.run'],
      retryLimit: 2, // D-238
      retryDelay: 30,
      retryBackoff: true, // D-238
      retryDelayMax: 300,
      expireInSeconds: 300, // 25,000 names take 25 beside a million
      heartbeatSeconds: null,
      deleteAfterSeconds: 86400, // finished jobs kept 24 hours
      deadLetter: 'ops.dead', // D-238
    },
    work: {
      localConcurrency: 1,
      pollingIntervalSeconds: 5,
    },
  },
};
