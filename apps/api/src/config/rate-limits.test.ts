import { describe, expect, it } from 'vitest';
import {
  DAILY_READ_LIMITS,
  HIGH_DAY_READ_LIMITS,
  RATE_LIMIT_POLICIES,
  dailyReadsOf,
} from './rate-limits.ts';
import type { RateLimitRule } from './rate-limits.ts';

const VISITOR_HOUR = {
  subject: 'ip',
  action: 'visitor_hour',
  limit: 6000,
  window: '1h',
  store: 'memory',
  when: 'logged_out',
};

const VISITOR_NETWORK_HOUR = { ...VISITOR_HOUR, subject: 'network', limit: 60_000 };

// The records and funding rows, written out by hand.
const RECORD_ROWS = {
  'funding.read': [
    { subject: 'user', action: 'funding_read', limit: 600, window: '1m', store: 'db' },
    {
      subject: 'ip',
      action: 'funding_read',
      limit: 240,
      window: '1m',
      store: 'memory',
      when: 'logged_out',
    },
    VISITOR_HOUR,
    VISITOR_NETWORK_HOUR,
  ],
  'record.read': [
    { subject: 'user', action: 'record_read', limit: 600, window: '1m', store: 'db' },
    {
      subject: 'ip',
      action: 'record_read',
      limit: 240,
      window: '1m',
      store: 'memory',
      when: 'logged_out',
    },
    VISITOR_HOUR,
    VISITOR_NETWORK_HOUR,
  ],
  'record.report': [
    { subject: 'user', action: 'record_report', limit: 5, window: '1m', store: 'db' },
  ],
  'record.reply': [
    { subject: 'user', action: 'record_reply', limit: 20, window: '1h', store: 'db' },
  ],
};

describe('rate-limit policies', () => {
  it("the policies hold the registry's numbers", () => {
    expect(RATE_LIMIT_POLICIES).toEqual({
      'auth.emailStart': [
        { subject: 'ip', action: 'auth_code', limit: 30, window: '1h', store: 'db' },
        { subject: 'ip', action: 'auth_code', limit: 100, window: '1d', store: 'db' },
        { subject: 'network', action: 'auth_code', limit: 200, window: '1h', store: 'db' },
        { subject: 'network', action: 'auth_code', limit: 300, window: '1d', store: 'db' },
      ],
      'auth.emailVerify': [
        { subject: 'ip', action: 'auth_verify', limit: 60, window: '1h', store: 'db' },
      ],
      'auth.nonce': [{ subject: 'ip', action: 'auth_nonce', limit: 60, window: '1h', store: 'db' }],
      'auth.passkeyChallenge': [
        { subject: 'ip', action: 'auth_passkey_challenge', limit: 120, window: '1h', store: 'db' },
      ],
      'auth.token': [{ subject: 'ip', action: 'auth_token', limit: 60, window: '1h', store: 'db' }],
      'auth.restoreKey': [
        { subject: 'user', action: 'restore_key', limit: 20, window: '1h', store: 'db' },
      ],
      'auth.passkeyProve': [
        { subject: 'user', action: 'passkey_prove', limit: 60, window: '1h', store: 'db' },
      ],
      'me.addWayIn': [
        { subject: 'user', action: 'me_add_way', limit: 60, window: '1h', store: 'db' },
      ],
      'me.removeWayIn': [
        { subject: 'session', action: 'me_remove_way', limit: 60, window: '1h', store: 'db' },
      ],
      'auth.appleCallback': [
        { subject: 'ip', action: 'apple_callback', limit: 30, window: '1h', store: 'db' },
      ],
      'auth.appleNotify': [
        { subject: 'ip', action: 'apple_notify', limit: 600, window: '1h', store: 'db' },
      ],
      'dev.mailbox': [
        { subject: 'ip', action: 'dev_mailbox', limit: 120, window: '1m', store: 'memory' },
      ],
      'auth.logout': [
        { subject: 'session', action: 'logout', limit: 30, window: '1m', store: 'db' },
        { subject: 'ip', action: 'logout', limit: 60, window: '1m', store: 'db' },
      ],
      'me.read': [{ subject: 'session', action: 'me_read', limit: 120, window: '1m', store: 'db' }],
      'me.write': [{ subject: 'user', action: 'me_write', limit: 30, window: '1m', store: 'db' }],
      campaigns_read: [
        { subject: 'user', action: 'campaigns', limit: 120, window: '1m', store: 'db' },
      ],
      'me.issues': [{ subject: 'user', action: 'me_issues', limit: 90, window: '1m', store: 'db' }],
      'me.delete': [{ subject: 'user', action: 'me_delete', limit: 5, window: '1h', store: 'db' }],
      'me.export': [{ subject: 'user', action: 'me_export', limit: 10, window: '1h', store: 'db' }],
      'me.handleCheck': [
        { subject: 'user', action: 'handle_check', limit: 60, window: '1m', store: 'db' },
      ],
      'me.handleSet': [
        { subject: 'user', action: 'handle_set', limit: 10, window: '1h', store: 'db' },
      ],
      'me.location': [
        { subject: 'user', action: 'location', limit: 10, window: '1m', store: 'db' },
        { subject: 'user', action: 'location_day', limit: 20, window: '1d', store: 'db' },
      ],
      'ref.read': [
        { subject: 'ip', action: 'ref_read', limit: 120, window: '1m', store: 'memory' },
      ],
      'ref.openapi': [
        { subject: 'ip', action: 'openapi', limit: 30, window: '1m', store: 'memory' },
      ],
      'geo.suggest': [
        { subject: 'user', action: 'geo_suggest', limit: 30, window: '1m', store: 'db' },
        { subject: 'user', action: 'geo_suggest_day', limit: 150, window: '1d', store: 'db' },
      ],
      'geo.zip': [
        { subject: 'user', action: 'geo_zip', limit: 30, window: '1m', store: 'db' },
        {
          subject: 'ip',
          action: 'geo_zip',
          limit: 60,
          window: '1m',
          store: 'memory',
          when: 'logged_out',
        },
        VISITOR_HOUR,
        VISITOR_NETWORK_HOUR,
      ],
      'uploads.create': [
        { subject: 'user', action: 'uploads', limit: 30, window: '1m', store: 'db' },
      ],
      'uploads.ready': [
        { subject: 'user', action: 'uploads_ready', limit: 30, window: '1m', store: 'db' },
      ],
      'uploads.discard': [
        { subject: 'user', action: 'uploads_discard', limit: 30, window: '1m', store: 'db' },
      ],
      'me.pushToken': [
        { subject: 'user', action: 'push_token', limit: 30, window: '1h', store: 'db' },
      ],
      'me.events': [
        { subject: 'user', action: 'app_events', limit: 10, window: '1m', store: 'db' },
      ],
      clientErrors: [
        { subject: 'user', action: 'client_err', limit: 20, window: '1m', store: 'db' },
        { subject: 'ip', action: 'client_err', limit: 20, window: '1m', store: 'memory' },
      ],
      web_health: [
        { subject: 'ip', action: 'web_health', limit: 600, window: '1m', store: 'memory' },
      ],
      web_static: [
        { subject: 'ip', action: 'web_static', limit: 1200, window: '1m', store: 'memory' },
      ],
      web_page: [{ subject: 'ip', action: 'web_page', limit: 240, window: '1m', store: 'memory' }],
      web_seo: [{ subject: 'ip', action: 'web_seo', limit: 120, window: '1m', store: 'memory' }],
      web_og: [{ subject: 'ip', action: 'web_og', limit: 120, window: '1m', store: 'memory' }],
      web_media: [
        { subject: 'ip', action: 'web_media', limit: 600, window: '1m', store: 'memory' },
      ],
      web_og_render: [
        { subject: 'ip', action: 'web_og_render', limit: 20, window: '1m', store: 'memory' },
      ],
      civic_read: [
        { subject: 'user', action: 'civic', limit: 600, window: '1m', store: 'db' },
        {
          subject: 'ip',
          action: 'civic',
          limit: 240,
          window: '1m',
          store: 'memory',
          when: 'logged_out',
        },
        VISITOR_HOUR,
        VISITOR_NETWORK_HOUR,
      ],
      explore_list: [
        { subject: 'user', action: 'explore', limit: 120, window: '1m', store: 'db' },
        {
          subject: 'ip',
          action: 'explore',
          limit: 240,
          window: '1m',
          store: 'memory',
          when: 'logged_out',
        },
        VISITOR_HOUR,
        VISITOR_NETWORK_HOUR,
      ],
      search: [
        { subject: 'user', action: 'search', limit: 60, window: '1m', store: 'db' },
        {
          subject: 'ip',
          action: 'search',
          limit: 120,
          window: '1m',
          store: 'memory',
          when: 'logged_out',
        },
        VISITOR_HOUR,
        VISITOR_NETWORK_HOUR,
      ],
      search_click: [{ subject: 'user', action: 'sclick', limit: 60, window: '1m', store: 'db' }],
      office_toggle: [{ subject: 'user', action: 'toggle', limit: 120, window: '1m', store: 'db' }],
      field_report: [{ subject: 'user', action: 'freport', limit: 5, window: '1m', store: 'db' }],
      tiles: [{ subject: 'ip', action: 'tiles', limit: 2400, window: '1m', store: 'memory' }],
      map_static: [{ subject: 'ip', action: 'map', limit: 300, window: '1m', store: 'memory' }],
      run_write: [{ subject: 'user', action: 'run', limit: 30, window: '1m', store: 'db' }],
      people_write: [{ subject: 'user', action: 'pwrite', limit: 30, window: '1m', store: 'db' }],
      claim: [
        {
          subject: 'user',
          action: 'claim',
          limit: 5,
          window: '1h',
          store: 'db',
          freeWhenUnavailable: true,
        },
      ],
      links: [{ subject: 'user', action: 'links', limit: 20, window: '1h', store: 'db' }],
      survey: [{ subject: 'user', action: 'survey', limit: 3, window: '1d', store: 'db' }],
      run_read: [{ subject: 'user', action: 'runread', limit: 300, window: '1m', store: 'db' }],
      calendar_feed: [
        { subject: 'ip', action: 'calfeed', limit: 120, window: '1h', store: 'memory' },
        { subject: 'network', action: 'calfeed', limit: 12_000, window: '1h', store: 'memory' },
      ],
      calendar_token: [{ subject: 'user', action: 'caltok', limit: 10, window: '1h', store: 'db' }],
      notifications: [{ subject: 'user', action: 'notif', limit: 120, window: '1m', store: 'db' }],
      'notifications.webhook': [
        { subject: 'ip', action: 'resend_hook', limit: 600, window: '1h', store: 'db' },
      ],
      web_unsub: [{ subject: 'ip', action: 'web_unsub', limit: 30, window: '1m', store: 'memory' }],
      web_unsub_post: [
        { subject: 'ip', action: 'web_unsub_post', limit: 600, window: '1m', store: 'memory' },
      ],
      web_not_me: [
        { subject: 'ip', action: 'web_not_me', limit: 60, window: '1m', store: 'memory' },
      ],
      web_wellknown: [
        { subject: 'ip', action: 'web_wellknown', limit: 120, window: '1m', store: 'memory' },
      ],
      web_form: [
        { subject: 'ip', action: 'rmv', limit: 5, window: '1h', store: 'db' },
        { subject: 'network', action: 'rmv', limit: 20, window: '1h', store: 'db' },
        { subject: 'network', action: 'rmv', limit: 60, window: '1d', store: 'db' },
      ],
      web_beacon: [
        { subject: 'ip', action: 'web_beacon', limit: 30, window: '1m', store: 'memory' },
      ],
      'funding.read': RECORD_ROWS['funding.read'],
      'record.read': RECORD_ROWS['record.read'],
      'record.report': RECORD_ROWS['record.report'],
      'record.reply': RECORD_ROWS['record.reply'],
      'social.publicRead': [
        { subject: 'user', action: 'pub_read', limit: 300, window: '1m', store: 'db' },
        { subject: 'ip', action: 'pub_read', limit: 120, window: '1m', store: 'memory' },
        VISITOR_HOUR,
        VISITOR_NETWORK_HOUR,
      ],
      'social.list': [{ subject: 'user', action: 'list', limit: 60, window: '1m', store: 'db' }],
      'follow.write': [{ subject: 'user', action: 'follow', limit: 60, window: '1m', store: 'db' }],
      'block.write': [{ subject: 'user', action: 'block', limit: 30, window: '1m', store: 'db' }],
      'help.write': [{ subject: 'user', action: 'help', limit: 20, window: '1m', store: 'db' }],
      'post.create': [{ subject: 'user', action: 'post', limit: 10, window: '1m', store: 'db' }],
      'post.delete': [
        { subject: 'user', action: 'post_del', limit: 30, window: '1m', store: 'db' },
      ],
      'like.write': [{ subject: 'user', action: 'like', limit: 120, window: '1m', store: 'db' }],
      'comment.create': [
        { subject: 'user', action: 'comment', limit: 20, window: '1m', store: 'db' },
      ],
      'comment.delete': [
        { subject: 'user', action: 'comment_del', limit: 30, window: '1m', store: 'db' },
      ],
      'report.create': [
        { subject: 'user', action: 'report', limit: 10, window: '1m', store: 'db' },
      ],
      'feed.read': [{ subject: 'user', action: 'feed', limit: 120, window: '1m', store: 'db' }],
      'feed.events': [{ subject: 'user', action: 'feed_ev', limit: 6, window: '1m', store: 'db' }],
      'feed.hide': [{ subject: 'user', action: 'feed_hide', limit: 60, window: '1m', store: 'db' }],
      'messages.read': [{ subject: 'user', action: 'msgr', limit: 120, window: '1m', store: 'db' }],
      'messages.unread': [
        { subject: 'user', action: 'msgc', limit: 60, window: '1m', store: 'db' },
      ],
      'messages.send': [{ subject: 'user', action: 'msg', limit: 60, window: '1m', store: 'db' }],
      'messages.write': [
        { subject: 'user', action: 'msgw', limit: 120, window: '1m', store: 'db' },
      ],
      'rooms.read': [
        { subject: 'user', action: 'roomr', limit: 480, window: '1m', store: 'memory' },
        {
          subject: 'ip',
          action: 'room_door',
          limit: 60,
          window: '1m',
          store: 'memory',
          when: 'logged_out',
        },
      ],
      'rooms.join': [{ subject: 'user', action: 'roomj', limit: 30, window: '1m', store: 'db' }],
      'rooms.send': [{ subject: 'user', action: 'rooms', limit: 30, window: '1m', store: 'db' }],
      'rooms.write': [{ subject: 'user', action: 'roomw', limit: 120, window: '1m', store: 'db' }],
      'keyLog.state': [
        { subject: 'ip', action: 'keylog_state', limit: 600, window: '1h', store: 'memory' },
        { subject: 'network', action: 'keylog_state', limit: 6000, window: '1h', store: 'memory' },
      ],
      'keyLog.follow': [
        { subject: 'ip', action: 'keylog_follow', limit: 60, window: '1h', store: 'memory' },
        { subject: 'network', action: 'keylog_follow', limit: 600, window: '1h', store: 'memory' },
      ],
      'keyLog.own': [
        { subject: 'session', action: 'keylog_own', limit: 20, window: '1h', store: 'db' },
        { subject: 'user', action: 'keylog_own', limit: 60, window: '1h', store: 'db' },
      ],
      'protected.read': [
        { subject: 'session', action: 'pcr', limit: 240, window: '1m', store: 'db' },
      ],
      'protected.requests': [
        { subject: 'session', action: 'pcq', limit: 60, window: '1m', store: 'db' },
      ],
      'protected.chatRead': [
        { subject: 'session', action: 'pcc', limit: 1_200, window: '1m', store: 'db' },
      ],
      'protected.send': [{ subject: 'user', action: 'pcs', limit: 60, window: '1m', store: 'db' }],
      'protected.write': [
        { subject: 'user', action: 'pcw', limit: 240, window: '1m', store: 'db' },
      ],
      'protected.devices': [
        { subject: 'user', action: 'pcd', limit: 30, window: '1m', store: 'db' },
      ],
      'protected.entries': [
        { subject: 'session', action: 'pce', limit: 10, window: '1m', store: 'db' },
      ],
      'protected.packages': [
        { subject: 'user', action: 'pcp', limit: 40, window: '1m', store: 'db' },
        { subject: 'user', action: 'pcp_day', limit: 500, window: '1d', store: 'db' },
      ],
      'protected.files': [{ subject: 'user', action: 'pcf', limit: 60, window: '1m', store: 'db' }],
      'protected.copy': [
        { subject: 'session', action: 'pcy', limit: 120, window: '1m', store: 'db' },
      ],
      'protected.stores': [
        { subject: 'session', action: 'pcb', limit: 60, window: '1m', store: 'db' },
      ],
      'chats.read': [{ subject: 'user', action: 'chatr', limit: 120, window: '1m', store: 'db' }],
      'chats.links': [{ subject: 'user', action: 'chatl', limit: 120, window: '1m', store: 'db' }],
      'chats.unread': [{ subject: 'user', action: 'chatu', limit: 120, window: '1m', store: 'db' }],
      'ws.upgrade': [{ subject: 'user', action: 'ws', limit: 30, window: '1m', store: 'db' }],
      'v1.unmatched': [
        { subject: 'ip', action: 'v1_unmatched', limit: 120, window: '1m', store: 'memory' },
      ],
    });
  });

  it('records and funding policies', () => {
    const policies: Readonly<Record<string, unknown>> = RATE_LIMIT_POLICIES;
    expect({
      'funding.read': policies['funding.read'],
      'record.read': policies['record.read'],
      'record.report': policies['record.report'],
      'record.reply': policies['record.reply'],
    }).toEqual(RECORD_ROWS);
    expect(
      Object.keys(RATE_LIMIT_POLICIES).filter((name) => name.startsWith('recordAdmin.')),
    ).toEqual([]);
  });

  it("a member's reading of a chat takes nothing from the day's allowance of public pages", () => {
    expect(dailyReadsOf('rooms.read')).toBeNull();
  });

  it('the reply policy is 20 an hour per user', () => {
    expect(RATE_LIMIT_POLICIES['record.reply']).toEqual([
      { subject: 'user', action: 'record_reply', limit: 20, window: '1h', store: 'db' },
    ]);
  });

  it('the run, calendar, notification and unsubscribe policies hold their rows', () => {
    const policies: Readonly<Record<string, unknown>> = RATE_LIMIT_POLICIES;
    expect({
      'me.pushToken': policies['me.pushToken'],
      run_write: policies['run_write'],
      run_read: policies['run_read'],
      calendar_feed: policies['calendar_feed'],
      calendar_token: policies['calendar_token'],
      notifications: policies['notifications'],
      'notifications.webhook': policies['notifications.webhook'],
      web_unsub: policies['web_unsub'],
      web_unsub_post: policies['web_unsub_post'],
      web_not_me: policies['web_not_me'],
    }).toEqual({
      'me.pushToken': [
        { subject: 'user', action: 'push_token', limit: 30, window: '1h', store: 'db' },
      ],
      run_write: [{ subject: 'user', action: 'run', limit: 30, window: '1m', store: 'db' }],
      run_read: [{ subject: 'user', action: 'runread', limit: 300, window: '1m', store: 'db' }],
      calendar_feed: [
        { subject: 'ip', action: 'calfeed', limit: 120, window: '1h', store: 'memory' },
        { subject: 'network', action: 'calfeed', limit: 12_000, window: '1h', store: 'memory' },
      ],
      calendar_token: [{ subject: 'user', action: 'caltok', limit: 10, window: '1h', store: 'db' }],
      notifications: [{ subject: 'user', action: 'notif', limit: 120, window: '1m', store: 'db' }],
      'notifications.webhook': [
        { subject: 'ip', action: 'resend_hook', limit: 600, window: '1h', store: 'db' },
      ],
      web_unsub: [{ subject: 'ip', action: 'web_unsub', limit: 30, window: '1m', store: 'memory' }],
      web_unsub_post: [
        { subject: 'ip', action: 'web_unsub_post', limit: 600, window: '1m', store: 'memory' },
      ],
      web_not_me: [
        { subject: 'ip', action: 'web_not_me', limit: 60, window: '1m', store: 'memory' },
      ],
    });
  });

  it('the event policy counts per user in the database', () => {
    expect(RATE_LIMIT_POLICIES['me.events']).toEqual([
      { subject: 'user', action: 'app_events', limit: 10, window: '1m', store: 'db' },
    ]);
  });

  it('every hour counted in memory for an address is counted for its network too', () => {
    // Keys of an hour stay longest, so one network must not make them without end.
    for (const [name, policy] of Object.entries(RATE_LIMIT_POLICIES)) {
      const rules: readonly RateLimitRule[] = policy;
      for (const rule of rules) {
        if (rule.subject === 'ip' && rule.store === 'memory' && rule.window !== '1m') {
          const network = rules.find(
            (other) => other.subject === 'network' && other.action === rule.action,
          );
          expect(network, name).toMatchObject({ window: rule.window, store: 'memory' });
          expect(network?.limit, name).toBeGreaterThanOrEqual(10 * rule.limit);
        }
      }
    }
  });

  it('no policy is unlimited', () => {
    for (const [name, rules] of Object.entries(RATE_LIMIT_POLICIES)) {
      expect(rules.length, name).toBeGreaterThan(0);
      for (const rule of rules) {
        expect(Number.isInteger(rule.limit) && rule.limit > 0, name).toBe(true);
      }
    }
  });

  it('actions are lower snake_case and windows valid', () => {
    for (const rules of Object.values(RATE_LIMIT_POLICIES)) {
      for (const rule of rules) {
        expect(rule.action).toMatch(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/);
        expect(['1m', '1h', '1d']).toContain(rule.window);
        expect(['user', 'session', 'ip', 'network']).toContain(rule.subject);
      }
    }
  });

  it('a user rule counts in rate_limits, but for reading rooms alone (D-1181)', () => {
    for (const [name, rules] of Object.entries(RATE_LIMIT_POLICIES)) {
      for (const rule of rules) {
        expect(['db', 'memory'], name).toContain(rule.store);
        if (rule.subject === 'user') {
          expect(rule.store, name).toBe(name === 'rooms.read' ? 'memory' : 'db');
        }
      }
    }
  });
});

describe('the daily limits on reading', () => {
  it('hold their numbers, an account above a visitor', () => {
    expect(DAILY_READ_LIMITS).toEqual({
      list: { action: 'list_day', visitor: 20_000, network: 200_000, user: 40_000 },
      page: { action: 'page_day', visitor: 15_000, network: 150_000, user: 30_000 },
      zip: { action: 'zip_day', visitor: 1_000, network: 10_000, user: 2_000 },
    });
  });

  it('fall for an address and in proportion for its network on a day of unusual reading', () => {
    expect(HIGH_DAY_READ_LIMITS).toEqual({
      list: { visitor: 1_000, network: 10_000 },
      page: { visitor: 1_000, network: 10_000 },
    });
  });

  it('cover every policy a visitor reads the civic data under, and no other', () => {
    const visitorPolicies = Object.entries(RATE_LIMIT_POLICIES)
      .filter(([, rules]) => rules.some((rule) => rule.action === 'visitor_hour'))
      .map(([name]) => name);
    expect(visitorPolicies.length).toBeGreaterThan(0);
    for (const name of Object.keys(RATE_LIMIT_POLICIES)) {
      expect(dailyReadsOf(name) !== null, name).toBe(visitorPolicies.includes(name));
    }
    expect(dailyReadsOf(null)).toBeNull();
  });
});
