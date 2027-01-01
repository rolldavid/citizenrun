export const notifications = {
  message: {
    photo: 'Sent a photo.',
    shared: 'Shared a card.',
    generic: 'Sent you a message.',
  },
  // A chat is named only while the person lets notices of messages show what they say.
  groupInvited: {
    generic: '{{actor}} invited you to a group chat.',
  },
  roomReply: {
    generic: '{{actor}} replied to you in a chat.',
    genericGrouped_one: '{{actor}} and {{count, number}} other person replied to you in a chat.',
    genericGrouped_other: '{{actor}} and {{count, number}} other people replied to you in a chat.',
    pushMany_one: 'New replies to you in {{count, number}} chat.',
    pushMany_other: 'New replies to you in {{count, number}} chats.',
  },
  // Of a protected chat: neither from whom nor what.
  waiting: 'New message',
  // To a device that another one logged out.
  signedOut: 'Another device logged you out.',
  signedOutWayRemoved: 'You were logged out because a way to sign in was removed.',
  groupActive: {
    single: 'New messages in {{group}}.',
    generic: 'New messages in a group chat.',
  },
  email: {
    footerAddress: '{{appName}}, {{postalAddress}}',
    footerUnsubscribe: 'Unsubscribe from these emails',
    footerSettings: 'Manage notifications in Settings',
    recordGoLive: {
      subject: 'Votes of the {{body}} now appear on {{appName}}',
      body: 'Recorded floor votes of members of the {{body}} now appear on {{appName}}, each with a link to the official record. How votes are selected and counted is published at {{methodUrl}}. Any vote, tag or count can be disputed, with a link to the official record, at {{disputeUrl}}, or by writing to {{supportEmail}}. Every member of the {{body}} and its clerk receive this same notice.',
    },
    committeeListed: {
      subject: '{{committee}} is on a topic list on {{appName}}',
      body: '{{committee}} is on the list for the topic "{{topicName}}" on {{appName}}. {{basisSentence}} A committee reaches a list only by its own name, its own published words, or the published words of the organization its FEC registration names. The basis can be disputed at {{disputeUrl}}, or by writing to {{supportEmail}}. Every listed committee receives this same notice.',
    },
  },
  like: {
    single: '{{actor}} liked your post.',
    grouped_one: '{{actor}} and {{count, number}} other person liked your post.',
    grouped_other: '{{actor}} and {{count, number}} other people liked your post.',
    pushMany_one: '{{actor}} and {{count, number}} other person liked your posts.',
    pushMany_other: '{{actor}} and {{count, number}} other people liked your posts.',
  },
  comment: {
    single: '{{actor}} commented on your post.',
    grouped_one: '{{actor}} and {{count, number}} other person commented on your post.',
    grouped_other: '{{actor}} and {{count, number}} other people commented on your post.',
    pushMany_one: '{{actor}} and {{count, number}} other person commented on your posts.',
    pushMany_other: '{{actor}} and {{count, number}} other people commented on your posts.',
  },
  reply: {
    single: '{{actor}} replied to your comment.',
    grouped_one: '{{actor}} and {{count, number}} other person replied to your comment.',
    grouped_other: '{{actor}} and {{count, number}} other people replied to your comment.',
    pushMany_one: '{{actor}} and {{count, number}} other person replied to your comments.',
    pushMany_other: '{{actor}} and {{count, number}} other people replied to your comments.',
  },
  repost: {
    single: '{{actor}} reposted your post.',
    grouped_one: '{{actor}} and {{count, number}} other person reposted your post.',
    grouped_other: '{{actor}} and {{count, number}} other people reposted your post.',
    pushMany_one: '{{actor}} and {{count, number}} other person reposted your posts.',
    pushMany_other: '{{actor}} and {{count, number}} other people reposted your posts.',
  },
  tag: {
    single: '{{actor}} tagged you in a post.',
    grouped_one: '{{actor}} and {{count, number}} other person tagged you in posts.',
    grouped_other: '{{actor}} and {{count, number}} other people tagged you in posts.',
  },
  publicDeclaration: {
    grouped_one:
      "{{actor}} and {{count, number}} other person say they're running for {{office}}. Not verified.",
    grouped_other:
      "{{actor}} and {{count, number}} other people say they're running for {{office}}. Not verified.",
    pushMany_one:
      "{{actor}} and {{count, number}} other person say they're running for offices you follow. Not verified.",
    pushMany_other:
      "{{actor}} and {{count, number}} other people say they're running for offices you follow. Not verified.",
    generic: "Someone says they're running for an office you're running for. Not verified.",
    genericAfterRun: "Someone says they're running for one of your offices. Not verified.",
  },
  newFiling: {
    grouped_one: '{{count}} person filed for {{office}}.',
    grouped_other: '{{count}} people filed for {{office}}.',
    pushMany_one: '{{count}} new filing in races you follow.',
    pushMany_other: '{{count}} new filings in races you follow.',
    pushPeople_one: '{{count}} new filing by candidates you follow.',
    pushPeople_other: '{{count}} new filings by candidates you follow.',
    generic: "Someone filed for an office you're running for.",
    genericAfterRun: 'Someone filed for one of your offices.',
  },
  candidacyChanged: {
    pushRaces_one: '{{count}} update in races you follow.',
    pushRaces_other: '{{count}} updates in races you follow.',
    pushPeople_one: '{{count}} update about candidates you follow.',
    pushPeople_other: '{{count}} updates about candidates you follow.',
    generic: "A candidate's status changed for an office you're running for.",
    genericAfterRun: "A candidate's status changed for one of your offices.",
  },
  newRegistration: {
    grouped_one: '{{count}} candidate registered to run for {{office}}.',
    grouped_other: '{{count}} candidates registered to run for {{office}}.',
    generic: "Someone registered to run for an office you're running for.",
    genericAfterRun: 'Someone registered to run for one of your offices.',
  },
  newVote: {
    grouped_one: 'New votes by {{count}} official you follow.',
    grouped_other: 'New votes by {{count}} officials you follow.',
  },
  newMoney: {
    grouped_one: 'New campaign money reports for {{count}} person.',
    grouped_other: 'New campaign money reports for {{count}} people.',
  },
  resultCertified: {
    single: 'The results of the {{date}} election are certified.',
  },
  claimPrompt: {
    generic: "Someone filed for an office you're running for. Is this you?",
  },
  // Under the name of the office, which is the title of the push; a generic form names none.
  deadlineReminder: {
    body_one: 'Filing closes in {{count}} day.',
    body_other: 'Filing closes in {{count}} days.',
    bodyToday: 'Filing closes today.',
    generic_one: "A filing deadline for an office you're running for is in {{count}} day.",
    generic_other: "A filing deadline for an office you're running for is in {{count}} days.",
    genericToday: "A filing deadline for an office you're running for is today.",
    genericAfterRun_one: 'A filing deadline for one of your offices is in {{count}} day.',
    genericAfterRun_other: 'A filing deadline for one of your offices is in {{count}} days.',
    genericAfterRunToday: 'A filing deadline for one of your offices is today.',
    unsettled: 'The filing day is not settled. Ask the election office before you plan.',
    genericUnsettled:
      "The filing day for an office you're running for is not settled. Ask the election office before you plan.",
  },
  deadlineChanged: {
    single: 'The filing details changed. Check your run plan.',
    generic: "Filing details changed for an office you're running for. Check your run plan.",
  },
  governmentEnds: {
    ends: 'This government ends on {{date}}. No later election will be held.',
    ended: 'This government ended on {{date}}. No one can run for this office.',
    generic: "The government of an office you're running for has an end date. Check your run plan.",
  },
  accountNotice: {
    postFailed: "Your post couldn't be processed. Try posting it again.",
    suspendedContentPolicy:
      'Your account is suspended for breaking the content policy. To appeal, email {{supportEmail}}.',
    suspendedSpam: 'Your account is suspended for spam. To appeal, email {{supportEmail}}.',
    suspendedImpersonation:
      'Your account is suspended for impersonation. To appeal, email {{supportEmail}}.',
    suspendedCopyright:
      'Your account is suspended after repeated copyright notices. To appeal, email {{supportEmail}}.',
    suspendedUnder18:
      'Your account is suspended because {{appName}} is for adults only. To appeal, email {{supportEmail}}.',
    suspendedLegal: 'Your account is suspended. To appeal, email {{supportEmail}}.',
    linksApproved: 'The new links for {{person}} are now on the profile.',
    linksRejected:
      'The links you sent for {{person}} were not approved. The earlier links stay on the profile.',
  },
  adminAlert: {
    childSafetyReport: 'A child-safety report needs review now.',
    intimateImageReport: 'An intimate-image report needs review now.',
    intimateImageRequest:
      'A removal request for an intimate image arrived and must be decided within 48 hours.',
    threatReport: 'A report of a threat needs review.',
    autoHidden: 'Content was hidden after three reports and needs review.',
    reportSla: 'A report is close to the 24-hour decision target.',
    removalDue: 'A removal request is close to its deadline.',
    removalOverdue: 'A removal request is past its deadline.',
    cybertipTask: 'A CyberTipline report still needs to be filed for a legal hold.',
    recordReportDue: 'A record report is close to its decision deadline.',
    recordReportOverdue: 'A record report is past its decision deadline.',
  },
  emailSigninMethod: {
    subject: 'A sign-in method was added to your {{appName}} account',
    bodyApple: 'Sign in with Apple was added to your account on {{date}}.',
    bodyGoogle: 'Sign in with Google was added to your account on {{date}}.',
    bodyEmail: 'Sign-in with an email code was added to your account on {{date}}.',
    bodyPasskey: 'A passkey was added to your account on {{date}}.',
    removedSubject: 'A sign-in method was removed from your {{appName}} account',
    removedGoogle: 'Sign in with Google was removed from your account on {{date}}.',
    removedPasskey: 'A passkey was removed from your account on {{date}}.',
    removingSubject: 'Your email is being removed from your {{appName}} account',
    removingEmail:
      'This email address is being removed from your {{appName}} account. This was asked for on {{date}}.',
    notYou: "If this wasn't you, email {{supportEmail}} right away.",
    notMe: "This wasn't me",
  },
  emailChatsFreshStart: {
    subject: 'Your private chats were started fresh',
    when: 'This was on {{date}} at {{time}} UTC.',
    notYou:
      "If this wasn't you, someone else can sign in to your account. Secure your email account first, then log out everywhere in Settings.",
    cta: 'Open account settings',
  },
  emailChatsCopyAside: {
    subject: "Your private chats' backup was changed",
    when: 'This was on {{date}} at {{time}} UTC.',
    notYou:
      "If this wasn't you, someone else can use one of your devices. Log out everywhere in Settings.",
    cta: 'Open account settings',
  },
  emailChatsReturned: {
    subject: 'Your private chats were opened with a passkey',
    when: 'This was on {{date}} at {{time}} UTC.',
    notYou:
      "If this wasn't you, someone else can use one of your passkeys. Remove it, then log out everywhere in Settings.",
    cta: 'Open account settings',
  },
  emailAccountDeleted: {
    subject: 'Your {{appName}} account has been deleted',
    retained:
      'We keep only what the law or our policy requires: reports you filed with your name removed, moderation records, and material preserved under a legal hold. Backups age out within 27 days.',
  },
  emailDeadlineReminder: {
    subject_one: 'Filing for {{office}} closes in {{count}} day',
    subject_other: 'Filing for {{office}} closes in {{count}} days',
    subjectToday: 'Filing for {{office}} closes today',
    subjectGeneric_one: "A filing deadline for an office you're running for is in {{count}} day",
    subjectGeneric_other: "A filing deadline for an office you're running for is in {{count}} days",
    subjectUnsettled: 'The filing day for {{office}} is not settled',
    subjectUnsettledGeneric: "The filing day for an office you're running for is not settled",
    unsettledBody: 'Ask the election office before you plan.',
    date: 'The filing deadline is {{date}}.',
    time: 'Filing closes at {{time}}.',
    timeUnknown: 'The closing time is not known yet.',
    cta: 'Open your run plan',
    why: 'You get this because you turned on deadline emails.',
  },
  emailDeadlineChanged: {
    subject: 'The filing details for {{office}} changed',
    subjectGeneric: "Filing details changed for an office you're running for",
    changedElectionDate: 'The election date changed.',
    changedOpensOn: 'The date filing opens changed.',
    changedClosesOn: 'The filing deadline changed.',
    changedClosesTime: 'The filing closing time changed.',
    changedPetitionOpens: 'The date petitions can start changed.',
    changedPetitionDue: 'The petition due date changed.',
    changedFeeCents: 'The filing fee changed.',
    changedSignatures: 'The number of signatures required changed.',
    changedWhereToFile: 'Where to file changed.',
    changedEligibility: 'The eligibility rules changed.',
    changedFormStatus: 'A filing form changed.',
    cta: 'See what changed',
    why: "You get this because you're running for this office.",
  },
  emailGovernmentEnds: {
    subjectEnds: 'The government of {{office}} ends on {{date}}',
    subjectEnded: 'The government of {{office}} ended on {{date}}',
    subjectGeneric: "The government of an office you're running for has an end date",
    ends: 'No later election will be held.',
    ended: 'No one can run for this office.',
    cta: 'Open your run plan',
    why: "You get this because you're running for this office.",
  },
  emailAccountNotice: {
    subjectSuspended: 'Your {{appName}} account is suspended',
    subjectRestored: 'Your {{appName}} account has been restored',
  },
  emailAdminAlert: {
    cta: 'Open the admin queue',
  },
  emailRemovalOutcome: {
    subject: 'Your removal request {{number}}',
    upheld: 'We reviewed your request {{number}} and removed the content.',
    rejected:
      'We reviewed your request {{number}} and did not remove the content. To ask again, reply to this email.',
  },
  opsAlert: {
    jobFailed: {
      subject: '[{{appName}} {{env}}] A job failed three times: {{queue}}',
      body: 'Job {{jobId}} on {{queue}} failed three times with {{errorClass}}. Further failures of this queue within the hour are not emailed.',
    },
    dumpStale: {
      subject: '[{{appName}} {{env}}] No recent database backup',
      body: 'The newest database dump is older than 36 hours or missing. Age in hours: {{hoursSinceNewest}}.',
    },
    connectionsHigh: {
      subject: '[{{appName}} {{env}}] Database connections at {{count}}',
      body: '{{count}} of {{max}} database connections are in use. The budget is in the infrastructure runbook.',
    },
    dbSizeHigh: {
      subject: '[{{appName}} {{env}}] The database passed 15 GB',
      body: 'The database is {{gb}} GB, {{pct}} of the volume.',
    },
    dbLoggingPaused: {
      subject: '[{{appName}} {{env}}] Logging paused: {{flag}}',
      body: 'The database reached {{pct}} of the volume, so {{flag}} was turned off. Turn it back on in the admin app-flags screen once space is freed.',
    },
    partitionMissing: {
      subject: "[{{appName}} {{env}}] Next month's partition is missing: {{table}}",
      body: "partitions.ensure could not create next month's partition of {{table}}. Inserts fail at the turn of the month without it.",
    },
    bundleStale: {
      subject: '[{{appName}} {{env}}] No new data bundle for {{hoursSince}} hours',
      body: 'No full data bundle has loaded for {{hoursSince}} hours. Check the pipeline workflows.',
    },
    bundleRejected: {
      subject: '[{{appName}} {{env}}] Bundle {{version}} rejected',
      body: 'Bundle {{version}} failed the gate {{gate}}. The last good data stays loaded.',
    },
    bundleHeld: {
      subject: '[{{appName}} {{env}}] Bundle {{version}} waits for approval',
      body: 'Bundle {{version}} crossed a hold threshold. Approve or reject it in the Bundles screen.',
    },
    bundleBlocked: {
      subject: '[{{appName}} {{env}}] Bundle loads are waiting',
      body: "A bundle has waited more than 6 hours for an earlier bundle's filing match.",
    },
    laneLate: {
      subject: '[{{appName}} {{env}}] New {{lane}} data not live for {{hoursSince}} hours',
      body: 'A change to the {{lane}} data was published {{hoursSince}} hours ago and is not in the app. The newest edition with it is {{version}}: {{reason}}. The last good data stays loaded.',
    },
    partsBehind: {
      subject: '[{{appName}} {{env}}] Part of the data is not renewed: {{parts}}',
      body: 'Bundle {{bundleId}} has loaded, and part of its data is not renewed: {{parts}}. The days say how long a state or a precinct map has come from an older bundle; the reason is in the checks of the manifest. A state with no results has none at all in this bundle. The older data stays in the app until a new bundle has the part again.',
    },
    filingsWithdrawalGate: {
      subject: '[{{appName}} {{env}}] Filings of {{state}} skipped',
      body: "Too many filings of {{state}} are missing from bundle {{bundleId}}, and none was taken as withdrawn. Either more than 2% of the active candidacies would have been, and that state's filings were skipped, or a list has other rows than its manifest counts.",
    },
    filingsMissing: {
      subject: '[{{appName}} {{env}}] {{missing}} filings missing from {{source}}',
      body: 'The {{source}} list of {{state}} in bundle {{bundleId}} lacks {{missing}} of the {{known}} filings it had. Nothing is held: those still missing at a complete read on a later day are shown as withdrawn. A list that lacks more than a quarter waits for an approval instead.',
    },
    filingsIncomplete: {
      subject: '[{{appName}} {{env}}] {{source}} not read completely for {{days}} days',
      body: 'No read of the {{source}} list of {{state}} was complete in the last {{days}} days. Rows of the last one that could not be read or used: {{badRows}} (0 means that a part of the list was missing). Until a read is complete nobody who leaves the list is shown as withdrawn.',
    },
    resultsDarkStates: {
      subject:
        '[{{appName}} {{env}}] Results missing or low: {{darkCount}} dark, {{halfDarkCount}} half-dark',
      body: 'Results health check on {{date}} found {{darkCount}} dark states ({{darkStates}}) and {{halfDarkCount}} half-dark states ({{halfDarkStates}}); {{newCount}} new since the last alert.',
    },
    modelRejected: {
      subject: '[{{appName}} {{env}}] Model {{name}} {{version}} rejected',
      body: 'The model failed registration: {{reason}}.',
    },
    costProjection: {
      subject: '[{{appName}} {{env}}] Cost projection over threshold: {{line}}',
      body: '{{line}} is at {{value}} and projected at {{projected}}, over its threshold of {{threshold}}.',
      bodyStorage:
        'The buckets hold {{value}} GB, projected to cost {{projected}} a month, over the threshold of {{threshold}} a month.',
      bodyUploadGrowth:
        'Uploads in the last 24 hours came to {{value}} GB, projected at {{projected}} GB a month, over the threshold of {{threshold}} GB a month.',
      bodyEmailMonth:
        '{{value}} emails were sent so far this month (UTC), projected at {{projected}} for the month, at or over the threshold of {{threshold}} emails a month.',
      bodyEmailDay:
        '{{value}} emails were sent yesterday (UTC), at or over the threshold of {{threshold}} emails a day.',
      bodySigninCeiling:
        '{{value}} sign-in code emails were sent in one UTC day, at or over the threshold of {{threshold}} a day.',
      bodyGeocoding:
        '{{value}} geocoding requests were made so far this month (UTC), projected at {{projected}} for the month, at or over the threshold of {{threshold}} requests a month.',
      bodyGeocodingDay:
        '{{value}} geocoding requests were made yesterday (UTC), at or over the threshold of {{threshold}} requests a day.',
      bodyTileBuilds:
        '{{value}} map tiles were built yesterday (UTC), over the threshold of {{threshold}} tiles a day.',
      bodyLabels:
        'The labels spend settled this month (UTC) is {{value}}, at or over 80% of the monthly cap of {{threshold}}.',
      bodyAiWorker:
        "The worker's AI spend this month (UTC) is {{value}}, projected at {{projected}} for the month, over the threshold of {{threshold}}.",
      bodyChatStorage:
        'The photos, videos and files of chats take {{value}} GB, over the threshold of {{threshold}} GB.',
      bodyChatAccountStorage:
        'The photos, videos and files that account {{userId}} sent in chats take {{value}} GB, over the threshold of {{threshold}} GB for one account. Accounts over it: {{accounts}}.',
    },
    pushCredentials: {
      subject: '[{{appName}} {{env}}] Push credentials rejected',
      body: "The push service rejected the app's credentials. Check the APNs key and the FCM key in EAS.",
    },
    emailRefused: {
      subject: '[{{appName}} {{env}}] Emails about signing in are refused',
      body: 'The email provider refused an email about a way to sign in, or a sign-in code. Look at the lines mailer.failed in the log of the worker: most often it is the key or the domain. The emails about new ways to sign in are sent again every hour.',
    },
    visitorReadingHigh: {
      subject: '[{{appName}} {{env}}] Visitors are reading far more than usual',
      bodyList:
        'Visitors without an account have been sent {{value}} rows of lists and search results today (UTC). A usual day is {{usual}}, and this alert is sent past {{threshold}}. Someone may be copying the data from many addresses, or something may have become popular. Until midnight UTC, each address without an account may read less than usual.',
      bodyPage:
        'Visitors without an account have opened {{value}} units of office, candidate and record pages today (UTC); one page is 5 units. A usual day is {{usual}}, and this alert is sent past {{threshold}}. Someone may be copying the data from many addresses, or something may have become popular. Until midnight UTC, each address without an account may read less than usual.',
    },
    readsDegraded: {
      subject: '[{{appName}} {{env}}] Public pages are showing old or empty lists',
      bodyLastGood:
        'In {{minutes}} minutes of today (UTC) the database was too busy to answer a public list of offices, so visitors got its last answer, up to an hour old. This alert is sent at {{threshold}} minutes. Check whether a data load is running or a query has become slow. The log line is read.last_good.',
      bodyLanding:
        'In {{minutes}} minutes of today (UTC) a part of the landing page could not be read, so its offices may be old. This alert is sent at {{threshold}} minutes. Check whether a data load is running or a query has become slow. The log line is explore.landing_failed.',
    },
    // `place` is the folder of the store the sweep read: chats or incoming.
    sweepStopped: {
      subject: '[{{appName}} {{env}}] The weekly clean-up of files stopped itself',
      body: 'In {{place}}/ the weekly clean-up found {{found}} of {{objects}} files that nothing seems to need. More than {{threshold}} at once is unusual, so it deleted none. Check whether an older backup of the database was restored, or a job stopped deleting its files. If the files may go, an admin can let one run delete up to {{found}}; until then it deletes none here.',
    },
    pipelineJobAlarm: {
      subject: '[{{appName}} {{env}}] Pipeline job alarm: {{workflow}} ({{job}})',
      body: 'Scheduled job {{job}} in {{workflow}} raised {{reason}} (last conclusion: {{conclusion}}; hours since last success: {{hoursSince}}). Check the workflow runs in GitHub Actions.',
    },
    legalHoldExpiring: {
      subject: '[{{appName}} {{env}}] A legal hold reached its end date',
      body: 'Legal hold {{holdId}} reached its 365-day end date. Decide in the admin legal screen whether to destroy it.',
    },
    moderationDigest: {
      subject: '[{{appName}} {{env}}] Moderation queue',
      body: 'Open reports: {{reports}}. Held media: {{heldMedia}}. Held text: {{heldText}}. Pending claims: {{claims}}. Unmatched filings: {{filings}}. Field reports: {{fieldReports}}. Removal requests: {{removals}}. Pending links: {{links}}. Record reports: {{recordReports}}. Overdue record reports: {{recordReportsOverdue}}. Active record holds: {{recordHolds}}.',
    },
    // One line in the digests; `engineSince` is a day.
    dataEngine: {
      off: 'The data engine is off since {{engineSince}}. New data stops coming in until it is turned on again.',
      catchingUp:
        'The data engine is on again since {{engineSince}} and runs what was missed: {{engineDone}} of {{engineTotal}} done.',
    },
    stuckItems: {
      subject: '[{{appName}} {{env}}] Items need attention: {{what}}',
      body: '{{count}} items of {{what}} were stuck or overdue.',
    },
    dataDigest: {
      subject: '[{{appName}} {{env}}] Data collection: the week since {{since}}',
      intro: 'What the data pipeline ran since {{since}}, what broke, and what still waits on you.',
      failures: 'Runs that failed or did not start: {{total}}',
      newBlockers: 'New things the pipeline cannot collect on its own: {{total}}',
      cleared: 'Things that cleared, such as sources that came back: {{total}}',
      received: 'Files you saved that arrived: {{total}}',
      ownerItems:
        'Waiting on you: {{open}} open, {{emailed}} emailed and waiting for an answer, {{received}} received and not loaded yet',
      line: '- {{line}}',
      more: '- and {{more}} more',
      none: 'Nothing new.',
      link: 'Everything is on the Data page: {{link}}',
    },
    protectedChatsGrowing: {
      subject: '[{{appName}} {{env}}] The tables of protected chats grow fast',
      body: 'The tables of protected chats gained {{gained}} MB since the last hourly check and now take {{total}} MB. Somebody may be using them as a store. What is in them cannot be read, so look at which accounts write the most: the counters named protected_kb in rate_limits.',
    },
    protectedAnswerLeftOut: {
      subject: '[{{appName}} {{env}}] An answer of protected chats left something out',
      body: 'An answer about protected chats could not say {{count}} stored rows and left them out ({{what}}). Nobody else is hurt, but a value got into the database that should have been refused. Look for protected.left_out in the logs of the API: it names the chat.',
    },
    keyLogUnset: {
      subject: '[{{appName}} {{env}}] The key log is switched on without its secrets',
      body: 'The switch protected_key_log is on, but the worker or the API does not have its secrets: the worker needs KEY_LOG_NAME_SECRET, KEY_LOG_SIGNING_KEY and KEY_LOG_DB_PASSWORD, the API the same KEY_LOG_NAME_SECRET. Until they are set all chats go on, and no phone can compare a list of devices with the log. Take them from the password manager and never make new ones. Turning the switch off does not help.',
    },
    keyLogStopped: {
      subject: '[{{appName}} {{env}}] The key log stands still ({{why}})',
      body: 'The key log stopped and gives out nothing ({{why}}). A person has to look at it; except for a split it goes on by itself once what is wrong is put right. Until it runs again all chats go on, and no phone can compare a list of devices with the log. Nothing is lost, the changes wait. Do not make new secrets and do not empty its database: read the runbook of the key log first.',
    },
    keyLogLate: {
      subject: '[{{appName}} {{env}}] The key log is behind',
      body: '{{waiting}} names wait for the key log, the oldest for {{minutes}} minutes, and its newest state was signed {{signedMinutes}} minutes ago. After six hours phones no longer take that state as new. All chats go on, and no phone can compare a list of devices with the log. Look at the job keylog.run in the logs of the worker.',
    },
    keyLogRefused: {
      subject: '[{{appName}} {{env}}] The key log knows more than the database',
      body: 'For {{count}} names the key log did not take what the database says, because it has something newer or other. After a restore from a backup that is expected, and it ends when the devices of these people have handed their lists back. Without a restore it means that somebody changed the tables of devices by hand. Look at chat_log_names where refused is set.',
    },
    keyLogDumpStale: {
      subject: '[{{appName}} {{env}}] No recent backup of the key log',
      body: 'The newest dump of the key log is older than 36 hours or missing. Age in hours: {{hoursSinceNewest}}. Until there is one, no page of its journal is deleted, so nothing is lost. The line backup.failed with of key_log in the log of the backup service says which step failed.',
    },
    databasePutBack: {
      subject: '[{{appName}} {{env}}] Private chats are closed: the database is an older one',
      body: 'The database is older than the mark beside the backups, as after a restore. Private chats stay closed until reconcile.js has run with --apply, and nothing on a device is deleted for it. The runbook for a restore has the steps.',
    },
    restoreMarkStuck: {
      subject: '[{{appName}} {{env}}] A restored database would not be noticed',
      body: 'For more than 15 minutes the worker could not compare the database with restore/mark.json in the bucket of the backups. Private chats that are open stay open. If the database starts again meanwhile, they are closed until the two are compared. Look at restore.mark_failed in the logs of the worker, and whether the bucket answers.',
    },
    workerAwayAtStart: {
      subject: '[{{appName}} {{env}}] The database started again while the worker was away',
      body: 'The worker last counted the mark of the database at {{lastCounted}}, and the database has started again since. If it was put back from a backup, private chats are open all the same: stop the API and the admin service, run reconcile.js with --apply and a --since no later than that time, and start them again, as the runbook for a restore says. If it only started again, there is nothing to do.',
    },
    storeKeyChanged: {
      subject:
        '[{{appName}} {{env}}] A key of the private chats in browsers was changed or is missing',
      body: 'In CHAT_STORE_KEYS the key with the number {{version}} is missing, or is not the one the server had before. Browsers that keep private chats under it get no answer until the former key is back; nothing in them is deleted. Put the former key back. A new key always gets a number of its own, after the others.',
    },
    keyLogDamaged: {
      subject: '[{{appName}} {{env}}] The key log cannot prove some of its names',
      body: 'For at least one name the key log gives no proof, or one that no phone takes, while the log as a whole goes on. After a day the private chats with that person are paused. Its rows were changed or lost: look for keylog.damaged in the logs of the worker and keylog.unavailable with damaged in those of the API, and put the database of the log back from its newest dump, as the runbook of the key log says.',
    },
  },
} as const;
