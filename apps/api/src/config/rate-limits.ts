import {
  EMAIL_CODES_PER_ADDRESS_PER_DAY,
  EMAIL_CODES_PER_ADDRESS_PER_HOUR,
  EMAIL_CODES_PER_NETWORK_PER_DAY,
  EMAIL_CODES_PER_NETWORK_PER_HOUR,
  VISITOR_PAGE_MAX,
} from '@citizenrun/shared';

/** One rule of a rate-limit policy (L-rate-limit-memory, L-rate-limit-db). */
export type RateLimitRule = {
  // 'user' rules apply only when a viewer exists; 'network' is the /48 of an IPv6 address
  // and 'session' counts each session of that viewer for itself
  subject: 'user' | 'session' | 'ip' | 'network';
  action: string; // the action segment of the key, lower snake_case
  limit: number; // requests allowed per window
  window: '1m' | '1h' | '1d';
  // 'memory' only for anonymous read paths (D-240) and for `rooms.read` (D-1181)
  store: 'db' | 'memory';
  when?: 'logged_out'; // the rule applies only when the request has no viewer
  // A request answered 503 is taken off the count again; only 'user' rules in the 'db' store.
  freeWhenUnavailable?: true;
};

/**
 * One budget an hour for each address over every logged-out read of `/v1` (D-1088): room for people
 * behind one office network, too little to copy the site. The web pages, their preview images, the
 * sitemaps and the tiles are not in it, so search engines and link previews are not held back.
 */
const VISITOR_HOUR = {
  subject: 'ip',
  action: 'visitor_hour',
  limit: 6000,
  window: '1h',
  store: 'memory',
  when: 'logged_out',
} as const satisfies RateLimitRule;

/**
 * The same budget for all the visitors of one IPv6 /48 together: ten times an address, as in
 * `DAILY_READ_LIMITS`, since one network holds 65,536 addresses with a budget each.
 */
const VISITOR_NETWORK_HOUR = {
  subject: 'network',
  action: 'visitor_hour',
  limit: 60_000,
  window: '1h',
  store: 'memory',
  when: 'logged_out',
} as const satisfies RateLimitRule;

/** Every rate-limit policy, by name; each route names exactly one. */
export const RATE_LIMIT_POLICIES = {
  // E-AUTH-01
  'auth.emailStart': [
    {
      subject: 'ip',
      action: 'auth_code',
      limit: EMAIL_CODES_PER_ADDRESS_PER_HOUR,
      window: '1h',
      store: 'db',
    },
    {
      subject: 'ip',
      action: 'auth_code',
      limit: EMAIL_CODES_PER_ADDRESS_PER_DAY,
      window: '1d',
      store: 'db',
    },
    {
      subject: 'network',
      action: 'auth_code',
      limit: EMAIL_CODES_PER_NETWORK_PER_HOUR,
      window: '1h',
      store: 'db',
    },
    {
      subject: 'network',
      action: 'auth_code',
      limit: EMAIL_CODES_PER_NETWORK_PER_DAY,
      window: '1d',
      store: 'db',
    },
  ],
  'auth.emailVerify': [
    { subject: 'ip', action: 'auth_verify', limit: 60, window: '1h', store: 'db' },
  ], // E-AUTH-02, D-462
  'auth.nonce': [{ subject: 'ip', action: 'auth_nonce', limit: 60, window: '1h', store: 'db' }], // E-AUTH-03
  // Its own count, so that people behind one address who press a passkey take no nonce from the others.
  'auth.passkeyChallenge': [
    { subject: 'ip', action: 'auth_passkey_challenge', limit: 120, window: '1h', store: 'db' },
  ], // D-1231
  'auth.token': [{ subject: 'ip', action: 'auth_token', limit: 60, window: '1h', store: 'db' }], // E-AUTH-04, E-AUTH-06, E-AUTH-08, E-AUTH-13
  'auth.restoreKey': [
    { subject: 'user', action: 'restore_key', limit: 20, window: '1h', store: 'db' },
  ], // E-AUTH-12
  'auth.passkeyProve': [
    { subject: 'user', action: 'passkey_prove', limit: 60, window: '1h', store: 'db' },
  ],
  'me.addWayIn': [{ subject: 'user', action: 'me_add_way', limit: 60, window: '1h', store: 'db' }],
  // Of each session: who took one over cannot use up what the others take a way in off with (D-1235).
  'me.removeWayIn': [
    { subject: 'session', action: 'me_remove_way', limit: 60, window: '1h', store: 'db' },
  ],
  'auth.appleCallback': [
    { subject: 'ip', action: 'apple_callback', limit: 30, window: '1h', store: 'db' },
  ], // E-AUTH-05
  'auth.appleNotify': [
    { subject: 'ip', action: 'apple_notify', limit: 600, window: '1h', store: 'db' },
  ], // E-AUTH-07
  'dev.mailbox': [
    { subject: 'ip', action: 'dev_mailbox', limit: 120, window: '1m', store: 'memory' },
  ], // E-AUTH-11
  // E-AUTH-09, E-AUTH-10. Of each session, as is what is read of one's own account below (D-1235).
  'auth.logout': [
    { subject: 'session', action: 'logout', limit: 30, window: '1m', store: 'db' },
    { subject: 'ip', action: 'logout', limit: 60, window: '1m', store: 'db' },
  ],
  'me.read': [{ subject: 'session', action: 'me_read', limit: 120, window: '1m', store: 'db' }], // E-ME-01, E-ME-05, E-ME-18
  'me.write': [{ subject: 'user', action: 'me_write', limit: 30, window: '1m', store: 'db' }], // E-ME-02, E-ME-09, E-ME-10, E-ME-11, E-ME-12, E-ME-16
  campaigns_read: [{ subject: 'user', action: 'campaigns', limit: 120, window: '1m', store: 'db' }], // queryCampaigns: a search asks once per pause in typing
  // A person who goes through every issue and changes their mind writes one heart after another.
  'me.issues': [{ subject: 'user', action: 'me_issues', limit: 90, window: '1m', store: 'db' }],
  'me.delete': [{ subject: 'user', action: 'me_delete', limit: 5, window: '1h', store: 'db' }], // E-ME-03
  'me.export': [{ subject: 'user', action: 'me_export', limit: 10, window: '1h', store: 'db' }], // E-ME-04, E-ME-06
  'me.handleCheck': [
    { subject: 'user', action: 'handle_check', limit: 60, window: '1m', store: 'db' },
  ], // E-ME-07
  'me.handleSet': [{ subject: 'user', action: 'handle_set', limit: 10, window: '1h', store: 'db' }], // E-ME-08
  // E-ME-13, E-ME-14
  'me.location': [
    { subject: 'user', action: 'location', limit: 10, window: '1m', store: 'db' },
    { subject: 'user', action: 'location_day', limit: 20, window: '1d', store: 'db' },
  ],
  'ref.read': [{ subject: 'ip', action: 'ref_read', limit: 120, window: '1m', store: 'memory' }], // E-REF-01, E-REF-02
  'ref.openapi': [{ subject: 'ip', action: 'openapi', limit: 30, window: '1m', store: 'memory' }], // E-REF-03
  // E-GEO-01
  'geo.suggest': [
    { subject: 'user', action: 'geo_suggest', limit: 30, window: '1m', store: 'db' },
    { subject: 'user', action: 'geo_suggest_day', limit: 150, window: '1d', store: 'db' },
  ],
  // E-GEO-02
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
  'uploads.create': [{ subject: 'user', action: 'uploads', limit: 30, window: '1m', store: 'db' }], // E-UPL-01
  // E-UPL-02, E-UPL-03
  'uploads.ready': [
    { subject: 'user', action: 'uploads_ready', limit: 30, window: '1m', store: 'db' },
  ],
  'uploads.discard': [
    { subject: 'user', action: 'uploads_discard', limit: 30, window: '1m', store: 'db' },
  ],
  'me.pushToken': [{ subject: 'user', action: 'push_token', limit: 30, window: '1h', store: 'db' }], // E-ME-15
  'me.events': [{ subject: 'user', action: 'app_events', limit: 10, window: '1m', store: 'db' }], // E-ME-17
  // E-SAFE-02, D-408
  clientErrors: [
    { subject: 'user', action: 'client_err', limit: 20, window: '1m', store: 'db' },
    { subject: 'ip', action: 'client_err', limit: 20, window: '1m', store: 'memory' },
  ],
  web_health: [{ subject: 'ip', action: 'web_health', limit: 600, window: '1m', store: 'memory' }], // E-WEB-01, E-WEB-02
  web_static: [{ subject: 'ip', action: 'web_static', limit: 1200, window: '1m', store: 'memory' }], // E-WEB-04
  web_page: [{ subject: 'ip', action: 'web_page', limit: 240, window: '1m', store: 'memory' }], // E-WEB-05
  web_seo: [{ subject: 'ip', action: 'web_seo', limit: 120, window: '1m', store: 'memory' }], // E-WEB-03
  web_og: [{ subject: 'ip', action: 'web_og', limit: 120, window: '1m', store: 'memory' }], // E-WEB-14
  web_media: [{ subject: 'ip', action: 'web_media', limit: 600, window: '1m', store: 'memory' }], // E-WEB-19
  // E-WEB-14: renders, checked inside the handler on a miss of both caches; no route names it
  web_og_render: [
    { subject: 'ip', action: 'web_og_render', limit: 20, window: '1m', store: 'memory' },
  ],
  // E-OFF-01, E-OFF-02, E-PPL-01: one per-address budget for the logged-out civic reads (CTL-43, CTL-39)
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
  // E-EXP-01, E-EXP-02, E-EXP-03, E-EXP-06, E-EXP-07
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
  // E-EXP-04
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
  search_click: [{ subject: 'user', action: 'sclick', limit: 60, window: '1m', store: 'db' }], // E-EXP-05
  office_toggle: [{ subject: 'user', action: 'toggle', limit: 120, window: '1m', store: 'db' }], // E-OFF-04 to E-OFF-07
  field_report: [{ subject: 'user', action: 'freport', limit: 5, window: '1m', store: 'db' }], // E-OFF-09; the daily limit is counted from field_reports
  tiles: [{ subject: 'ip', action: 'tiles', limit: 2400, window: '1m', store: 'memory' }], // E-TILE-01, E-TILE-02, E-TILE-07
  map_static: [{ subject: 'ip', action: 'map', limit: 300, window: '1m', store: 'memory' }], // E-TILE-06
  // E-RUN-01, E-RUN-04, E-RUN-05; the Run-tap limit is counted from declarations
  run_write: [{ subject: 'user', action: 'run', limit: 30, window: '1m', store: 'db' }],
  // E-PPL-03, E-PPL-04, E-PPL-07
  people_write: [{ subject: 'user', action: 'pwrite', limit: 30, window: '1m', store: 'db' }],
  // E-PPL-05; the claim limits are counted from claims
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
  links: [{ subject: 'user', action: 'links', limit: 20, window: '1h', store: 'db' }], // E-PPL-06
  survey: [{ subject: 'user', action: 'survey', limit: 3, window: '1d', store: 'db' }], // E-RUN-06
  // E-RUN-02, E-RUN-03, E-FORM-01, E-CAL-01
  run_read: [{ subject: 'user', action: 'runread', limit: 300, window: '1m', store: 'db' }],
  // E-CAL-02; the per-token count is checked in the service (D-481). A calendar service reads the
  // feeds of many people from one network, so a network has a hundred times an address.
  calendar_feed: [
    { subject: 'ip', action: 'calfeed', limit: 120, window: '1h', store: 'memory' },
    { subject: 'network', action: 'calfeed', limit: 12_000, window: '1h', store: 'memory' },
  ],
  calendar_token: [{ subject: 'user', action: 'caltok', limit: 10, window: '1h', store: 'db' }], // E-CAL-03 to E-CAL-05
  notifications: [{ subject: 'user', action: 'notif', limit: 120, window: '1m', store: 'db' }], // E-NOTIF-01, E-NOTIF-02
  'notifications.webhook': [
    { subject: 'ip', action: 'resend_hook', limit: 600, window: '1h', store: 'db' },
  ], // E-NOTIF-03
  web_unsub: [{ subject: 'ip', action: 'web_unsub', limit: 30, window: '1m', store: 'memory' }], // E-WEB-12
  web_unsub_post: [
    { subject: 'ip', action: 'web_unsub_post', limit: 600, window: '1m', store: 'memory' },
  ], // E-WEB-13
  // The link "This wasn't me": only requests without a valid one count (D-1251).
  web_not_me: [{ subject: 'ip', action: 'web_not_me', limit: 60, window: '1m', store: 'memory' }],
  web_wellknown: [
    { subject: 'ip', action: 'web_wellknown', limit: 120, window: '1m', store: 'memory' },
  ], // E-WEB-20 to E-WEB-23
  // E-WEB-31, E-WEB-33. One network's day is a small part of the ceiling of one form.
  web_form: [
    { subject: 'ip', action: 'rmv', limit: 5, window: '1h', store: 'db' },
    { subject: 'network', action: 'rmv', limit: 20, window: '1h', store: 'db' },
    { subject: 'network', action: 'rmv', limit: 60, window: '1d', store: 'db' },
  ],
  web_beacon: [{ subject: 'ip', action: 'web_beacon', limit: 30, window: '1m', store: 'memory' }], // E-WEB-34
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
  // E-SHR-02 reads here too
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
  // E-USR-01, E-USR-02, E-POST-02, E-CMT-01, E-CMT-04
  'social.publicRead': [
    { subject: 'user', action: 'pub_read', limit: 300, window: '1m', store: 'db' },
    { subject: 'ip', action: 'pub_read', limit: 120, window: '1m', store: 'memory' },
    VISITOR_HOUR,
    VISITOR_NETWORK_HOUR,
  ],
  'social.list': [{ subject: 'user', action: 'list', limit: 60, window: '1m', store: 'db' }], // E-USR-03, E-USR-04, E-USR-09
  'follow.write': [{ subject: 'user', action: 'follow', limit: 60, window: '1m', store: 'db' }], // E-USR-05, E-USR-06
  'block.write': [{ subject: 'user', action: 'block', limit: 30, window: '1m', store: 'db' }], // E-USR-07, E-USR-08
  // E-HELP-01, E-HELP-02; the daily offer limit is counted from help_offers
  'help.write': [{ subject: 'user', action: 'help', limit: 20, window: '1m', store: 'db' }],
  'post.create': [{ subject: 'user', action: 'post', limit: 10, window: '1m', store: 'db' }], // E-POST-01, E-POST-07, E-POST-09, E-SHR-01
  'post.delete': [{ subject: 'user', action: 'post_del', limit: 30, window: '1m', store: 'db' }], // E-POST-03, E-POST-06, E-POST-08
  'like.write': [{ subject: 'user', action: 'like', limit: 120, window: '1m', store: 'db' }], // E-POST-04, E-POST-05
  'comment.create': [{ subject: 'user', action: 'comment', limit: 20, window: '1m', store: 'db' }], // E-CMT-02
  'comment.delete': [
    { subject: 'user', action: 'comment_del', limit: 30, window: '1m', store: 'db' },
  ], // E-CMT-03
  'report.create': [{ subject: 'user', action: 'report', limit: 10, window: '1m', store: 'db' }], // E-SAFE-01
  // The one build per 30 seconds is checked in the feed service, not here.
  'feed.read': [{ subject: 'user', action: 'feed', limit: 120, window: '1m', store: 'db' }], // E-FEED-01
  'feed.events': [{ subject: 'user', action: 'feed_ev', limit: 6, window: '1m', store: 'db' }], // E-FEED-02
  'feed.hide': [{ subject: 'user', action: 'feed_hide', limit: 60, window: '1m', store: 'db' }], // E-FEED-03
  'messages.read': [{ subject: 'user', action: 'msgr', limit: 120, window: '1m', store: 'db' }], // E-MSG-01, E-MSG-03, E-MSG-04, E-MSG-13
  'messages.unread': [{ subject: 'user', action: 'msgc', limit: 60, window: '1m', store: 'db' }], // E-MSG-12
  'messages.send': [{ subject: 'user', action: 'msg', limit: 60, window: '1m', store: 'db' }], // E-MSG-02, E-MSG-05
  'messages.write': [{ subject: 'user', action: 'msgw', limit: 120, window: '1m', store: 'db' }], // E-MSG-06, E-MSG-07, E-MSG-08, E-MSG-09, E-MSG-10, E-MSG-11
  // A room id cannot be guessed and shows a visitor a name only, so it is in no budget of the civic data.
  'rooms.read': [
    // Every open app reads at each new message, so this one is counted in memory (D-1181): a server
    // allows half of it, 240 a minute.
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
  // Protected chats. A person with two devices online reads twice for each text. For each session, so
  // that one without a device takes nothing from the others.
  'protected.read': [{ subject: 'session', action: 'pcr', limit: 240, window: '1m', store: 'db' }],
  // Reads of requests that wait for this person, which strangers send.
  'protected.requests': [
    { subject: 'session', action: 'pcq', limit: 60, window: '1m', store: 'db' },
  ],
  // The routes that read one chat or some. The service counts them under one of the two above once it
  // knows which; this one only ends a flood before that.
  'protected.chatRead': [
    { subject: 'session', action: 'pcc', limit: 1_200, window: '1m', store: 'db' },
  ],
  'protected.send': [{ subject: 'user', action: 'pcs', limit: 60, window: '1m', store: 'db' }],
  'protected.write': [{ subject: 'user', action: 'pcw', limit: 240, window: '1m', store: 'db' }],
  'protected.devices': [{ subject: 'user', action: 'pcd', limit: 30, window: '1m', store: 'db' }],
  // What changes the signed list of the own devices. For each session, so that whoever has another one
  // cannot keep the owner from taking a device off. By the day the service counts what was signed.
  'protected.entries': [
    { subject: 'session', action: 'pce', limit: 10, window: '1m', store: 'db' },
  ],
  // Each answer uses up packages of the devices it names: forty bring in the largest group.
  'protected.packages': [
    { subject: 'user', action: 'pcp', limit: 40, window: '1m', store: 'db' },
    { subject: 'user', action: 'pcp_day', limit: 500, window: '1d', store: 'db' },
  ],
  // Encrypted files of protected chats: a text has ten, each with a small picture of its own.
  'protected.files': [{ subject: 'user', action: 'pcf', limit: 60, window: '1m', store: 'db' }],
  // Pieces of the sealed copy. For each session, so that whoever has another one keeps no device from
  // taking a text out of it.
  'protected.copy': [{ subject: 'session', action: 'pcy', limit: 120, window: '1m', store: 'db' }],
  // The server's part of the key of a browser's private chats: once for each start of a page, and twice where
  // the chats are sealed with it for the first time.
  'protected.stores': [{ subject: 'session', action: 'pcb', limit: 60, window: '1m', store: 'db' }],
  // The state of the key log and what lies between two, for whoever watches it. Without a sign-in, so for
  // each address, and for the visitors of one IPv6 /48 together.
  'keyLog.state': [
    { subject: 'ip', action: 'keylog_state', limit: 600, window: '1h', store: 'memory' },
    { subject: 'network', action: 'keylog_state', limit: 6000, window: '1h', store: 'memory' },
  ],
  // One answer holds up to 500 epochs and a megabyte.
  'keyLog.follow': [
    { subject: 'ip', action: 'keylog_follow', limit: 60, window: '1h', store: 'memory' },
    { subject: 'network', action: 'keylog_follow', limit: 600, window: '1h', store: 'memory' },
  ],
  // A device asks once a day, and when its own list or handle changed.
  'keyLog.own': [
    { subject: 'session', action: 'keylog_own', limit: 20, window: '1h', store: 'db' },
    { subject: 'user', action: 'keylog_own', limit: 60, window: '1h', store: 'db' },
  ],
  'chats.read': [{ subject: 'user', action: 'chatr', limit: 120, window: '1m', store: 'db' }],
  'chats.links': [{ subject: 'user', action: 'chatl', limit: 120, window: '1m', store: 'db' }],
  // As many as the list: the app reads the two together at each message.
  'chats.unread': [{ subject: 'user', action: 'chatu', limit: 120, window: '1m', store: 'db' }],
  'ws.upgrade': [{ subject: 'user', action: 'ws', limit: 30, window: '1m', store: 'db' }], // E-WS-01, after authentication
  // D-854: a /v1 request that no route's metadata matches
  'v1.unmatched': [
    { subject: 'ip', action: 'v1_unmatched', limit: 120, window: '1m', store: 'memory' },
  ],
} as const satisfies Readonly<Record<string, readonly RateLimitRule[]>>;

export type RateLimitPolicyName = keyof typeof RATE_LIMIT_POLICIES;

/** What a daily limit counts: rows of lists and search, opened pages, or ZIP codes looked up. */
export type DailyReadKind = 'list' | 'page' | 'zip';

/**
 * How much of the civic data one address without an account, and one account, reads in a UTC day
 * (D-1088). A visitor's numbers leave room for a hundred people behind one school or office
 * address: about ten screens of a list, or six offices and three candidates, for each of them.
 * `network` is for all the visitors of one IPv6 /48 together: ten times an address, a thousand
 * people, since a campus or a phone carrier gives each device a /64 of its own inside it.
 */
export const DAILY_READ_LIMITS = {
  // one unit a row, at least one a request
  list: { action: 'list_day', visitor: 20_000, network: 200_000, user: 40_000 },
  // PAGE_READ_UNITS a page, one a part of it
  page: { action: 'page_day', visitor: 15_000, network: 150_000, user: 30_000 },
  // one unit a request
  zip: { action: 'zip_day', visitor: 1_000, network: 10_000, user: 2_000 },
} as const satisfies Readonly<
  Record<DailyReadKind, { action: string; visitor: number; network: number; user: number }>
>;

/**
 * The allowance of an address and of a /48 for the rest of a day on which visitors as a whole read
 * far more than usual (D-1096): about fifty screens for each address. An account and a ZIP code
 * looked up keep theirs.
 */
export const HIGH_DAY_READ_LIMITS = {
  list: { visitor: 1_000, network: 10_000 },
  page: { visitor: 1_000, network: 10_000 },
} as const satisfies Readonly<
  Record<Exclude<DailyReadKind, 'zip'>, { visitor: number; network: number }>
>;

/** What opening an office, a candidate, a record or a funding summary counts for. */
export const PAGE_READ_UNITS = 5;

/** The most one visitor's read can count for: what it holds of the allowance until it is answered. */
export const READ_HOLD_UNITS: Readonly<Record<DailyReadKind, number>> = {
  list: VISITOR_PAGE_MAX,
  page: PAGE_READ_UNITS,
  zip: 1,
};

const DAILY_READS = {
  explore_list: 'list',
  search: 'list',
  civic_read: 'page',
  'funding.read': 'page',
  'record.read': 'page',
  'social.publicRead': 'page',
  'geo.zip': 'zip',
} as const satisfies Readonly<Partial<Record<RateLimitPolicyName, DailyReadKind>>>;

const DAILY_READS_BY_POLICY: ReadonlyMap<string, DailyReadKind> = new Map(
  Object.entries(DAILY_READS),
);

/** The daily limit the routes of a policy count in; null for a policy that has none. */
export function dailyReadsOf(policy: string | null): DailyReadKind | null {
  return policy === null ? null : (DAILY_READS_BY_POLICY.get(policy) ?? null);
}
