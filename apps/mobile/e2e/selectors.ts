/** A test id a composite component derives from `base`: `<base>-<value>` or `<base>-<part>`. */
export type Derived<A extends string> = { readonly base: string; readonly id: (arg: A) => string };

/** Registers the ids a composite component derives from the `testID` it is given. */
export function derived<A extends string>(base: string, id: (arg: A) => string): Derived<A> {
  return { base, id };
}

/** Every `testID` the journeys and the phone flows find an element by, grouped by feature. */
export const SELECTORS = {
  auth: {
    signIn: 'auth.sign-in',
    methodsTerms: 'auth.methods-terms',
    methodsPrivacy: 'auth.methods-privacy',
    appleButton: 'auth.apple-button',
    googleButton: 'auth.google-button',
    passkeyButton: 'auth.passkey-button',
    passkeyCreate: 'auth.passkey-create',
    passkeySignIn: 'auth.passkey-sign-in',
    emailOpen: 'auth.email-open',
    emailField: 'auth.email-field',
    // What a visitor pressed before signing up, and the line that says it was done.
    waiting: 'auth.waiting',
    actionFinished: 'auth.action-finished',
    emailContinue: 'auth.email-continue',
    codeField: 'auth.code-field',
    codeVerify: 'auth.code-verify',
    // Its words change with the clock.
    codeResend: 'auth.code-resend-live',
    codeChangeEmail: 'auth.code-change-email',
    stateSelect: 'auth.state-select',
    // A row of the list a wide window opens, then of the sheet a phone opens.
    stateOption: derived('auth.state-select', (code: string) => `auth.state-select-${code}`),
    stateOptionCompact: derived(
      'auth.state-select',
      (code: string) => `auth.state-select-options-${code}`,
    ),
    stateContinue: 'auth.state-continue',
    reauthSheet: 'auth.reauth-sheet',
    reauthEmail: 'auth.reauth-email',
    reauthLost: 'auth.reauth-lost',
    reauthLogoutOthers: 'auth.reauth-logout-others',
    lostEmail: 'auth.lost-email',
    wayInRequested: 'auth.way-in-requested',
    wayInRequestedSignIn: 'auth.way-in-requested-sign-in',
    addEmailSheet: 'auth.add-email-sheet',
  },
  onboarding: {
    photo: 'onboarding.photo',
    photoChoose: 'onboarding.photo-choose',
    photoSkip: 'onboarding.photo-skip',
    photoContinue: 'onboarding.photo-continue',
    photoRetry: 'onboarding.photo-retry',
    photoSettings: 'onboarding.photo-settings',
    handle: 'onboarding.handle',
    handleField: 'onboarding.handle-field',
    // The field is described by its status line, which has no element of its own.
    handleStatus: 'onboarding.handle-field',
    handleContinue: 'onboarding.handle-continue',
    issues: 'onboarding.issues',
    issue: derived('onboarding.issue', (issueId: string) => `onboarding.issue-${issueId}`),
    issueStar: derived('onboarding.issue', (issueId: string) => `onboarding.issue-${issueId}-star`),
    issuesContinue: 'onboarding.issues-continue',
    issuesShowAll: 'onboarding.issues-show-all',
    issuesPart: derived('onboarding.issues', (part: 'retry') => `onboarding.issues-${part}`),
    location: 'onboarding.location',
    locationSkip: 'onboarding.location-skip',
    locationZip: 'onboarding.location-zip',
    locationFind: 'onboarding.location-find',
    locationContinue: 'onboarding.location-continue',
    // The district reveal, drawn by the location step in place of its content.
    reveal: 'onboarding.reveal',
    revealMap: 'onboarding.reveal-map',
    revealSummary: 'onboarding.reveal-summary',
    // Each district's row.
    revealRow: 'onboarding.reveal-row',
    revealMayInclude: 'onboarding.reveal-may-include',
    // A district that may include the person, and the control that shows more of them.
    revealMayRow: 'onboarding.reveal-may-row',
    revealMayMore: 'onboarding.reveal-may-more',
    revealContinue: 'onboarding.reveal-continue',
  },
  // The window that shares an office, a person, a vote, a period's money or a result.
  share: {
    sheet: 'share.sheet',
    card: 'share.card',
    close: 'share.close',
    message: 'share.message',
    copy: 'share.copy',
  },
  votes: {
    list: 'votes.list',
    rowReceipt: derived('votes.row', (n: string) => `votes.row-${n}-receipt`),
    rowShare: derived('votes.row', (n: string) => `votes.row-${n}-share`),
    // What brings the icon into view and takes it out again.
    rowSharePlace: derived('votes.row', (n: string) => `votes.row-${n}-share-place`),
    detail: 'votes.detail',
    detailShare: derived<'share'>('votes.detail', () => 'votes.detail-share'),
  },
  office: {
    screen: 'office.screen',
    hero: 'office.hero',
    // Who holds the office and its next date, over the hero's edge: every page that knows one has it.
    now: 'office.now',
    heldBy: 'office.held-by',
    nextDate: 'office.next-date',
    about: 'office.about',
    // A section link and the part it opens, by the part.
    detail: derived('office.detail', (part: string) => `office.detail-${part}`),
    // One element per field, by its camelCase name.
    field: derived('office.field', (field: string) => `office.field-${field}`),
    actions: 'office.actions',
    runButton: 'office.run-button',
    followButton: 'office.follow-button',
    bookmarkButton: 'office.bookmark-button',
    miniMap: 'office.mini-map',
    miniMapPart: derived(
      'office.mini-map',
      (part: 'frame' | 'credit' | 'map') => `office.mini-map-${part}`,
    ),
    actionCard: 'office.action-card',
    results: 'office.results',
    lean: 'office.lean',
    leanPrimaryDecides: 'office.lean-primary-decides',
    // Each candidate who filed.
    candidateRow: 'office.candidate-row',
    // The people who say they are running: the block, each row from 0 in order, and Show all.
    declaredRunners: 'office.declared-runners',
    declaredRunner: derived('office.declared-runner', (index: string) => {
      return `office.declared-runner-${index}`;
    }),
    declaredShowAll: 'office.declared-show-all',
    share: 'office.share',
    electoral: 'office.electoral',
    resultTurnout: 'office.result-turnout',
    resultRetention: 'office.result-retention',
    noticePartySeat: 'office.notice-party-seat',
  },
  run: {
    // What a press on Run asks first, and its parts: `yes`, `no`, `closes`, `last`, `failure`; and
    // where three runs are open, `row-` with the id of each, and `ends`.
    question: 'run.question',
    questionPart: derived('run.question', (part: string) => `run.question-${part}`),
    // What stands for a moment once the server has started the run.
    celebration: 'run.celebration',
    // The run plan: a sheet on a phone, a page wider.
    sheet: 'run.sheet',
    // The sheet's close control on a phone; wider, the app bar's back button leaves the plan.
    close: 'run.close',
    // The deadline block, whose day count changes with the clock.
    deadline: 'run.deadline-live',
    // Each option of the ballot-line choice by its value: `party-democratic`, `independent`,
    // `write-in`, `nonpartisan`.
    ballotLine: derived('run.ballot-line', (value: string) => `run.ballot-line-${value}`),
    // Each checklist row, by its step id, which is written with `_` as `-`.
    step: derived('run.step', (stepId: string) => `run.step-${stepId.replace(/_/g, '-')}`),
    // A dated step's deadline, inside its row.
    stepDeadline: 'run.step-deadline',
    // The row that leads to the email reminders where the device has no push; the nudge that
    // follows Run stands over it.
    alertsEmail: 'run.alerts-email',
    stepSheet: 'run.step-sheet',
    // The button of a form in its step's sheet that opens the form sheet, by the form's id.
    formFill: derived('run.step-form', (formId: string) => `run.step-form-${formId}-fill`),
    fillSheet: 'run.fill-sheet',
    // One field of the form sheet per source, written with `_` as `-`.
    fillField: derived('run.fill-field', (source: string) => {
      return `run.fill-field-${source.replace(/_/g, '-')}`;
    }),
    fillSubmit: 'run.fill-submit',
    fillPreview: 'run.fill-preview',
    fillDownload: 'run.fill-download',
    calendarAdd: 'run.calendar-add',
    calendarAdded: 'run.calendar-added',
    calendarDownload: 'run.calendar-download',
    pushEnable: 'run.push-enable',
    publicToggle: 'run.public-toggle',
    publicDialog: 'run.public-dialog',
    publicConfirm: 'run.public-confirm',
    withdraw: 'run.withdraw',
    withdrawConfirm: 'run.withdraw-confirm',
    // "Did you file using the app?": the dialog and its three buttons.
    surveyDialog: 'run.survey-dialog',
    surveyYes: 'run.survey-yes',
    surveyNo: 'run.survey-no',
    surveySkip: 'run.survey-skip',
  },
  // The start of the site for a visitor.
  landing: {
    screen: 'landing.screen',
    navExplore: 'landing.nav-explore',
    signIn: 'landing.sign-in',
    signUp: 'landing.sign-up',
    explore: 'landing.explore',
    zip: 'landing.zip',
    closeExplore: 'landing.close-explore',
  },
  explore: {
    screen: 'explore.screen',
    // Each cell, a thumbnail or a row card, by its office's id.
    grid: derived('explore.grid', (officeId: string) => `explore.grid-${officeId}`),
    // The grid itself, which holds the cells.
    gridList: 'explore.grid',
    issueChip: derived('explore.issue-chip', (issueId: string) => `explore.issue-chip-${issueId}`),
    issueChipAll: derived<'all'>('explore.issue-chip', () => 'explore.issue-chip-all'),
    issueHeart: derived(
      'explore.issue-heart',
      (issueId: string) => `explore.issue-heart-${issueId}`,
    ),
    topicsOpen: 'explore.topics-open',
    topicsPanel: 'explore.topics',
    topicsDone: 'explore.topics-done',
    showUpdated: 'explore.show-updated',
    sort: derived(
      'explore.sort',
      (sort: 'opportunity' | 'impact' | 'ease' | 'pay' | 'deadline') => `explore.sort-${sort}`,
    ),
    // The button that names the order in force, and the menu it opens.
    sortOpen: 'explore.sort-open',
    filterOpen: 'explore.filter-open',
    // The filters, with the buttons of their foot.
    filter: derived('explore.filter', (part: 'apply' | 'clear') => `explore.filter-${part}`),
    filterWhere: derived(
      'explore.filter-where',
      (scope: 'mine' | 'state' | 'nation') => `explore.filter-where-${scope}`,
    ),
    filterMinPay: 'explore.filter-min-pay',
    filterMinPayOption: derived(
      'explore.filter-min-pay',
      (dollars: 'any' | '10000' | '40000' | '80000') => `explore.filter-min-pay-${dollars}`,
    ),
    filterFitsDayJob: 'explore.filter-fits-day-job',
    filterDeadline: derived(
      'explore.filter-deadline',
      (days: 'any' | '30' | '90') => `explore.filter-deadline-${days}`,
    ),
    filterLevel: derived(
      'explore.filter-level',
      (level: 'all' | 'federal' | 'state' | 'county' | 'local' | 'special') =>
        `explore.filter-level-${level}`,
    ),
    // Where the map's own buttons are in view: which level they stand at.
    filterLevelNote: 'explore.filter-level-note',
    filterShow: derived(
      'explore.filter-show',
      (kind: 'office' | 'candidate' | 'post') => `explore.filter-show-${kind}`,
    ),
    resultsSentence: 'explore.results-sentence',
    resultsLine: 'explore.results-line',
    locationOff: 'explore.location-off',
    locationOffSet: 'explore.location-off-set',
    // Above a visitor's grid: the ZIP field, or what the ZIP code covers.
    zipCard: 'explore.zip-card',
    zipField: 'explore.zip-field',
    zipNear: 'explore.zip-near',
    zipClear: 'explore.zip-clear',
    zipSignUp: 'explore.zip-sign-up',
    emptyClear: 'explore.empty-clear',
    searchField: 'explore.search-field',
    searchResults: 'explore.search-results',
    searchPlace: 'explore.search-place',
    searchResult: 'explore.search-result',
    searchEmpty: 'explore.search-empty',
    mode: derived('explore.mode', (mode: 'grid' | 'map') => `explore.mode-${mode}`),
    map: 'explore.map',
    // In the development variant only.
    mapStatus: 'explore.map-status',
    level: derived(
      'explore.level',
      (level: 'all' | 'federal' | 'state' | 'county' | 'local' | 'special') =>
        `explore.level-${level}`,
    ),
    mapSheet: 'explore.map-sheet',
    mapSheetClose: derived<'close'>('explore.map-sheet', () => 'explore.map-sheet-close'),
    mapCleared: 'explore.map-cleared',
    mapEmpty: 'explore.map-empty',
    mapPrompt: 'explore.map-prompt',
    mapNearMe: 'explore.map-near-me',
    mapJump: 'explore.map-jump',
    // The states of the whole country, on a map too small for their numbers.
    mapStates: 'explore.map-states',
    mapState: derived('explore.map-state', (code: string) => `explore.map-state-${code}`),
    mapZoomIn: 'explore.map-zoom-in',
    mapZoomOut: 'explore.map-zoom-out',
    mapNotice: 'explore.map-notice',
    mapSelectedPin: 'explore.map-selected-pin',
    mapUnsupported: 'explore.map-unsupported',
    mapRetry: 'explore.map-retry',
    retry: 'explore.retry',
    // A person row of search, between the offices and the accounts.
    searchPerson: 'explore.search-person',
    // An account row of search.
    searchAccount: 'explore.search-account',
  },
  activity: {
    screen: 'activity.screen',
    list: 'activity.list',
    // Each notification row.
    row: 'activity.row',
    pushEnable: 'activity.push-enable',
    pushSettings: 'activity.push-settings',
    emptyExplore: 'activity.empty-explore',
    retry: 'activity.retry',
    // Follow on the row of a single new follower.
    followBack: 'activity.follow-back',
    // "This is me" on a claim prompt, pinned or in its day.
    claimAction: 'activity.claim-action',
  },
  messages: {
    // The list of chats.
    inbox: 'messages.inbox',
    filterAll: 'messages.filter-all',
    filterDm: 'messages.filter-dm',
    filterGroup: 'messages.filter-group',
    filterDiscussion: 'messages.filter-discussion',
    newMessage: 'messages.new',
    // Each chat.
    row: 'messages.row',
    // New chat: a person, a group, or a discussion; then its steps.
    newDirect: 'messages.new-direct',
    newGroup: 'messages.new-group',
    newDiscussion: 'messages.new-discussion',
    newNext: 'messages.new-next',
    newCreate: 'messages.new-create',
    chosenPerson: 'messages.chosen',
    groupName: 'messages.group-name',
    // The picker's field, and each account in it.
    pickerSearch: 'messages.picker-search',
    pickerRow: 'messages.picker-row',
    // The thread: its list of messages, each bubble, and "Seen" under the last one read.
    thread: 'messages.thread',
    bubble: 'messages.bubble',
    seen: 'messages.seen',
    // The message bar: its foot, its field, the arrow that is there with something to send, the
    // photo button and the emojis.
    bar: 'messages.composer-row',
    composer: 'messages.composer',
    send: 'messages.send',
    attach: 'messages.attach',
    // What stands over the bar until it is sent, and a file in a message.
    attachment: 'messages.attachment',
    file: 'messages.file',
    // The card of an office, a person, a post or an account in a message.
    shared: 'messages.shared',
    emoji: 'messages.emoji',
    emojiPanel: 'messages.emoji-panel',
    emojiItem: 'messages.emoji-item',
    // The line that stands in the composer's place while a reply is awaited.
    waitError: 'messages.wait-error',
    // The line under the app bar of a help thread while the candidate has no approved claim.
    unverified: 'messages.unverified',
    // The bar over a chat with somebody new, and its Accept.
    request: 'messages.sealed-request',
    requestAccept: 'messages.request-accept',
    // The button that opens the conversation's menu, and the way to the page of the other person.
    menu: 'messages.menu',
    threadProfile: 'messages.thread-profile',
    // In a room: the line over what is new, the way to the newest message, the way in for somebody
    // outside, and the question before one leaves.
    newLine: 'messages.new-line',
    toNewest: 'messages.to-newest',
    join: 'messages.join',
    outsideSentence: 'messages.outside-sentence',
    // The line over the chats while groups and discussions let nobody in.
    leaveDialog: 'messages.leave-dialog',
    leaveStay: 'messages.leave-stay',
    leaveConfirm: 'messages.leave-confirm',
    // The invitations in Requests, with their two answers.
    invitation: 'messages.invitation',
    invitationAccept: 'messages.invitation-accept',
    invitationDecline: 'messages.invitation-decline',
    // The page of an invitation to a private group, with its two answers.
    invitedRoom: 'messages.invited-room',
    invitedJoin: 'messages.invited-join',
    invitedNotNow: 'messages.invited-not-now',
    // The line at the top of a private chat.
    encrypted: 'messages.encrypted',
    // What stands in the place of the message bar where nothing can be written.
    barClosed: 'messages.composer-closed',
    // A question in the place of the message bar, with its two answers.
    question: 'messages.question',
    questionYes: 'messages.question-yes',
    questionNo: 'messages.question-no',
    // The sheet of a group: its members, what can be done about one, and the question before it.
    group: 'messages.group',
    groupBody: 'messages.group-body',
    groupRename: 'messages.group-rename',
    groupSave: 'messages.group-save',
    member: 'messages.member',
    memberRemove: 'messages.member-remove',
    memberAdmin: 'messages.member-admin',
    memberAnswer: 'messages.member-answer',
    groupInvite: 'messages.group-invite',
    groupStay: 'messages.group-stay',
    groupConfirm: 'messages.group-confirm',
    // The unread count on the Messages entry point: Home's app bar, or the rail.
    unreadBadge: 'messages.unread-badge',
    // The list pane beside the thread on a wide window.
    listPane: 'messages.list-pane',
    // The button of the pane beside the list while no conversation is open.
    paneNew: 'messages.pane-new',
    paneCampaigns: 'messages.pane-campaigns',
    // The ways on from an empty list.
    emptyNew: 'messages.empty-new',
    emptyExplore: 'messages.empty-explore',
    // The question before one deletes a chat.
    deleteConfirm: 'messages.delete-confirm',
  },
  sealed: {
    // The one line over the list.
    card: 'sealed.card',
    // The way to begin anew where the chats are on another device.
    fresh: 'sealed.fresh',
    // The one press that tells of an account and blocks it.
    reportConfirm: 'sealed.report-confirm',
    // The answer to the question whose the other places are.
    stillDone: 'sealed.still-done',
    // A new place on the others: whose it is, the question before it goes, and taking it off at once.
    cardNo: 'sealed.card-no',
    removeConfirm: 'sealed.remove-confirm',
    cardLeaving: 'sealed.card-leaving',
    cardNow: 'sealed.card-now',
  },
  unlock: {
    // The two answers in the sheet of a first private chat.
    continue: 'unlock.continue',
    notNow: 'unlock.not-now',
    // The button of the locked part over the list, and the way on without the old chats.
    open: 'unlock.open',
    startOver: 'unlock.start-over',
    startOverConfirm: 'unlock.start-over-confirm',
    // The locked part itself, and the card that offers a passkey.
    locked: 'unlock.locked',
    card: 'unlock.card',
  },
  profile: {
    screen: 'profile.screen',
    settings: 'profile.settings',
    // The gear in the bar of a phone.
    settingsBar: 'profile.settings-bar',
    // The office an account runs for, in its header.
    runningChip: 'profile.running-chip',
    header: 'profile.header',
    // The whole content of another user's page.
    content: 'profile.content',
    edit: 'profile.edit',
    // One tab of C-Tabs per value: Running and Bookmarks.
    tab: derived('profile.tab', (tab: 'running' | 'bookmarks') => 'profile.tab-' + tab),
    runningList: 'profile.running-list',
    runningRow: 'profile.running-row',
    bookmarkGrid: 'profile.bookmark-grid',
    bookmarkRow: 'profile.bookmark-row',
    emptyExplore: 'profile.empty-explore',
    retry: 'profile.retry',
    // Another user's profile, and the button of its menu on a wide window.
    menu: 'profile.menu',
    more: 'profile.more',
    // The same menu's button in the bar of a phone.
    moreBar: 'profile.more-bar',
    follow: 'profile.follow',
    followers: 'profile.followers',
    following: 'profile.following',
    followList: 'profile.follow-list',
    unblock: 'profile.unblock',
    // "Message" on another user's profile.
    messageButton: 'profile.message-button',
    // The viewer's own profile once they own a person: the way to the public page.
    claimedLink: 'profile.claimed-link',
    // "People who offered to help", in the Running tab.
    supporters: 'profile.supporters',
    supporterRow: 'profile.supporter-row',
    supporterMessage: 'profile.supporter-message',
  },
  person: {
    miniMap: 'person.mini-map',
    miniMapPart: derived(
      'person.mini-map',
      (part: 'frame' | 'credit' | 'map') => `person.mini-map-${part}`,
    ),
    screen: 'person.screen',
    // The page's folded parts, each opened by its row.
    part: derived(
      'person.part',
      (id: 'votes' | 'record' | 'money' | 'filings' | 'offices' | 'background' | 'where') =>
        `person.part-${id}`,
    ),
    // The office the person holds, as a row that leads to it.
    office: 'person.office',
    // The rows that lead to Funding and the Record where the page shows "I'll help".
    fundingEntry: 'person.funding-entry',
    recordEntry: 'person.record-entry',
    // The campaign's website, under the top of the page.
    website: 'person.website',
    // The actions of a person's page. "I'll help" is the same button on an account's page.
    follow: 'person.follow',
    helpButton: 'person.help-button',
    // Donate and Volunteer each open a small window first: the site, and the link that leaves.
    donateOpen: 'person.donate-open',
    donate: 'person.donate',
    donateDomain: 'person.donate-domain',
    volunteerOpen: 'person.volunteer-open',
    volunteer: 'person.volunteer',
    volunteerDomain: 'person.volunteer-domain',
    claim: 'person.claim',
    // The owner's own controls.
    editProfile: 'person.edit-profile',
    editLinks: 'person.edit-links',
    changePhoto: 'person.change-photo',
    // The notices under the header.
    claimNotice: 'person.claim-notice',
    helpNotice: 'person.help-notice',
    photoNotice: 'person.photo-notice',
    photoRetry: 'person.photo-retry',
    // "Is this you?": the form, then the instruction with its code.
    claimDialog: 'person.claim-dialog',
    claimWebsite: 'person.claim-website',
    claimEmail: 'person.claim-email',
    claimCancel: 'person.claim-cancel',
    claimConfirm: 'person.claim-confirm',
    claimCode: 'person.claim-code',
    claimDone: 'person.claim-done',
    // The owner's links sheet.
    linksSheet: 'person.links-sheet',
    linksWebsite: 'person.links-website',
    linksDonate: 'person.links-donate',
    linksVolunteer: 'person.links-volunteer',
    linksSave: 'person.links-save',
    // The filing timeline: a candidacy's menu, its one action's menu and the list's own page.
    timeline: 'person.timeline',
  },
  settings: {
    rowProfile: 'settings.row-profile',
    rowIssues: 'settings.row-issues',
    rowLocation: 'settings.row-location',
    rowAccount: 'settings.row-account',
    rowNotifications: 'settings.row-notifications',
    rowPrivacy: 'settings.row-privacy',
    rowAppearance: 'settings.row-appearance',
    rowExport: 'settings.row-export',
    rowDeleteAccount: 'settings.row-delete-account',
    // The page of the places with private chats, which stands there once passkeys keep them.
    rowPrivateChats: 'settings.row-private-chats',
    removeChats: 'settings.remove-chats',
    removeChatsConfirm: 'settings.remove-chats-confirm',
    rowAbout: 'settings.row-about',
    // The settings list beside a page on a wide window, and the question about an unsaved change.
    listPane: 'settings.list-pane',
    unsavedKeep: 'settings.unsaved-keep',
    unsavedDiscard: 'settings.unsaved-discard',
    logout: 'settings.logout',
    profile: 'settings.profile',
    profilePart: derived('settings.profile', (part: 'retry') => `settings.profile-${part}`),
    profileChangePhoto: 'settings.profile-change-photo',
    profileRemovePhoto: 'settings.profile-remove-photo',
    profileName: 'settings.profile-name',
    profileBio: 'settings.profile-bio',
    profileLink: 'settings.profile-link',
    profileHandle: 'settings.profile-handle',
    profileSave: 'settings.profile-save',
    issues: 'settings.issues',
    issuesPart: derived('settings.issues', (part: 'retry') => `settings.issues-${part}`),
    issuesSave: 'settings.issues-save',
    account: 'settings.account',
    accountPart: derived('settings.account', (part: 'retry') => `settings.account-${part}`),
    accountEmail: 'settings.account-email',
    accountAddEmail: 'settings.account-add-email',
    accountMethodEmail: 'settings.account-method-email',
    accountMethodApple: 'settings.account-method-apple',
    accountMethodGoogle: 'settings.account-method-google',
    accountPasskey: 'settings.account-passkey',
    accountAddPasskey: 'settings.account-add-passkey',
    // A passkey was added and keeps no private chats.
    accountNotKept: 'settings.account-not-kept',
    accountRemovePasskey: 'settings.account-remove-passkey',
    // One other device is still logged in, and the button that touches a passkey for it.
    accountStays: 'settings.account-stays',
    accountStaysPasskey: 'settings.account-stays-passkey',
    accountRemoveEmail: 'settings.account-remove-email',
    accountRemoveGoogle: 'settings.account-remove-google',
    accountWaiting: 'settings.account-waiting',
    accountWaitingCancel: 'settings.account-waiting-cancel',
    appearanceScreen: 'settings.appearance-screen',
    appearance: 'settings.appearance',
    appearanceOption: derived(
      'settings.appearance',
      (choice: 'system' | 'light' | 'dark') => `settings.appearance-${choice}`,
    ),
    privacy: 'settings.privacy',
    privacyPart: derived('settings.privacy', (part: 'retry') => `settings.privacy-${part}`),
    export: 'settings.export',
    exportPart: derived('settings.export', (part: 'retry') => `settings.export-${part}`),
    exportReady: 'settings.export-ready',
    exportRequest: 'settings.export-request',
    exportDownload: 'settings.export-download',
    delete: 'settings.delete',
    deletePart: derived('settings.delete', (part: 'retry') => `settings.delete-${part}`),
    deleteExportFirst: 'settings.delete-export-first',
    deleteAction: 'settings.delete-action',
    deleteDialog: 'settings.delete-dialog',
    deleteCancel: 'settings.delete-cancel',
    deleteConfirm: 'settings.delete-confirm',
    about: 'settings.about',
    aboutPrivacy: 'settings.about-privacy',
    aboutTerms: 'settings.about-terms',
    aboutContentPolicy: 'settings.about-content-policy',
    aboutHowWeCount: 'settings.about-how-we-count',
    aboutCorrections: 'settings.about-corrections',
    // "Contact support" among About's information links.
    aboutSupport: 'settings.about-support',
    locationDevice: 'settings.location-device',
    locationAddress: 'settings.location-address',
    locationFind: 'settings.location-find',
    locationSettings: 'settings.location-settings',
    locationRetry: 'settings.location-retry',
    locationRemove: 'settings.location-remove',
    locationRemoveConfirm: 'settings.location-remove-confirm',
    notifications: 'settings.notifications',
    // This device's push state; its words say whether the device is registered.
    pushDeviceStatus: 'settings.push-device-status',
    pushEnable: 'settings.push-enable',
    pushOpenSettings: 'settings.push-open-settings',
    pushWeb: 'settings.push-web',
    notifyOffices: 'settings.notify-offices',
    notifyMoneyVotes: 'settings.notify-money-votes',
    notifyResults: 'settings.notify-results',
    notifyHolders: 'settings.notify-holders',
    notifyDeadlineReminder: 'settings.notify-deadline-reminder',
    notifyDeadlineChanged: 'settings.notify-deadline-changed',
    notifyFollowers: 'settings.notify-followers',
    notifyMessages: 'settings.notify-messages',
    notifyHelp: 'settings.notify-help',
    notifyAccount: 'settings.notify-account',
    notifyEmailDeadlineReminder: 'settings.notify-email-deadline-reminder',
    notifyEmailDeadlineChanged: 'settings.notify-email-deadline-changed',
    notifyEmailAccount: 'settings.notify-email-account',
    notifyPreviews: 'settings.notify-previews',
    notifyAddEmail: 'settings.notify-add-email',
    calendar: 'settings.calendar',
    calendarCreate: 'settings.calendar-create',
    calendarSubscribe: 'settings.calendar-subscribe',
    calendarRotate: 'settings.calendar-rotate',
    calendarRotateDialog: 'settings.calendar-rotate-dialog',
    calendarRotateCancel: 'settings.calendar-rotate-cancel',
    calendarRotateConfirm: 'settings.calendar-rotate-confirm',
    calendarDisable: 'settings.calendar-disable',
    rowCalendar: 'settings.row-calendar',
    rowBlocked: 'settings.row-blocked',
    blockedUnblock: 'settings.blocked-unblock',
    logoutAll: 'settings.logout-all',
    logoutAllDialog: 'settings.logout-all-dialog',
    logoutAllCancel: 'settings.logout-all-cancel',
    logoutAllConfirm: 'settings.logout-all-confirm',
    // "Who can message me" on the privacy screen.
    dmPolicy: 'settings.dm-policy',
    // "Let people offer to help my campaign" on the privacy screen.
    privacyHelp: 'settings.privacy-help',
  },
  shell: {
    // A screen's back button in the app bar.
    appBarBack: 'shell.app-bar-back',
    // An item of the tab bar on a phone, and of the rail on a wider window.
    tab: derived('shell.tab', (item: string) => `shell.tab-${item}`),
    rail: derived('shell.rail', (item: string) => `shell.rail-${item}`),
    // A visitor's "Sign in": in the bar at the top of a phone, and in the rail of a wide window.
    visitorLogIn: 'shell.visitor-log-in',
    railLogIn: 'shell.rail-log-in',
    // The person's own button at the rail's foot, which opens the menu with Log out.
    account: 'shell.account',
  },
  campaigns: {
    screen: 'campaigns.screen',
    search: 'campaigns.search',
    list: 'campaigns.list',
    row: 'campaigns.row',
    view: 'campaigns.view',
    discuss: 'campaigns.discuss',
    emptyExplore: 'campaigns.empty-explore',
  },
  system: {
    // The one page of every post's address.
    postGone: 'system.post-gone',
    postGoneExplore: 'system.post-gone-explore',
    adultsOnly: 'system.adults-only',
    adultsOnlyClose: 'system.adults-only-close',
    stateUnavailable: 'system.state-unavailable',
    stateUnavailableBrowse: 'system.state-unavailable-browse',
    stateUnavailableDelete: 'system.state-unavailable-delete',
    agreements: 'system.agreements',
    agreementsTerms: 'system.agreements-terms',
    agreementsPolicy: 'system.agreements-policy',
    agreementsPrivacy: 'system.agreements-privacy',
    agreementsDelete: 'system.agreements-delete',
    agreementsAgree: 'system.agreements-agree',
    suspendedAppeal: 'system.suspended-appeal',
    suspendedContinue: 'system.suspended-continue',
    suspendedBanner: 'system.suspended-banner',
    updateAction: 'system.update-action',
  },
  safety: {
    reportSheet: 'safety.report-sheet',
    blockDialog: 'safety.block-dialog',
    blockConfirm: 'safety.block-confirm',
    shareMenu: 'safety.share-menu',
  },
  funding: {
    // The section, inline on a person's page or on its own screen.
    section: 'funding.section',
    scope: 'funding.scope',
    // The period control, and each of its cells by cycle.
    period: 'funding.period',
    periodCell: derived('funding.period', (cycle: string) => `funding.period-${cycle}`),
    raised: 'funding.raised',
    // The type breakdown's rows of a period, by position.
    typeBreakdown: derived('funding.type-breakdown', (n: string) => `funding.type-breakdown-${n}`),
    // Each group of a period by its name; a row of it by the group's name and its position from 0
    // (`campaign:0`), and its link to the committee.
    group: derived('funding.group', (group: string) => `funding.group-${group}`),
    groupRow: derived('funding.group', (at: `${string}:${number}`) => {
      const [group, n] = at.split(':');
      return `funding.group-${group ?? ''}-row-${n ?? ''}`;
    }),
    groupRowCommittee: derived('funding.group', (at: `${string}:${number}`) => {
      const [group, n] = at.split(':');
      return `funding.group-${group ?? ''}-row-${n ?? ''}-committee`;
    }),
    // A group's Show all, Show more and Show fewer, by the group's name.
    showAll: derived('funding.show-all', (group: string) => `funding.show-all-${group}`),
    showMore: derived('funding.show-more', (group: string) => `funding.show-more-${group}`),
    showFewer: derived('funding.show-fewer', (group: string) => `funding.show-fewer-${group}`),
    // On a person's page: a group's row that opens all of it, by the group's name, the row that opens
    // who spent it, the rows of the details, the one sheet they open, and its link to a committee.
    all: derived('funding.calm-all', (group: string) => `funding.calm-all-${group}`),
    who: 'funding.calm-who',
    detail: derived('funding.calm-detail', (group: string) => `funding.calm-detail-${group}`),
    sheet: 'funding.calm-sheet',
    sheetCommittee: 'funding.calm-committee',
    topicRows: derived('funding.topic-rows', (group: string) => `funding.topic-rows-${group}`),
    footer: 'funding.footer',
    // The campaign's own spending as filed, the state lobbying reports and where the money comes from.
    groupSpending: 'funding.group-spending',
    groupLobbying: 'funding.group-lobbying',
    sources: 'funding.sources',
    gifts: 'funding.gifts',
    outside: 'funding.outside',
    history: 'funding.history',
    historyLink: 'funding.history-link',
    // The person's own Funding screen.
    screen: 'funding.screen',
    person: 'funding.person',
    notFound: 'funding.not-found',
  },
  committee: {
    screen: 'committee.screen',
    header: 'committee.header',
    kind: 'committee.kind',
    facts: 'committee.facts',
    // Each fact by position, and its report control.
    fact: derived('committee.fact', (n: string) => `committee.fact-${n}`),
    totals: 'committee.totals',
    totalsReported: 'committee.totals-reported',
    reach: 'committee.reach',
    transfers: 'committee.transfers',
    registrant: 'committee.registrant',
    notFound: 'committee.not-found',
    // The topic lists the committee is on, each by position from 0: its row, its topic name's link
    // and its report control.
    topics: 'committee.topics',
    topic: derived('committee.topic', (n: string) => `committee.topic-${n}`),
  },
  method: {
    screen: 'method.screen',
    contents: 'method.contents',
    // Each section of How we count, and its table, by its anchor (`not-shown`).
    section: derived('method.section', (anchor: string) => `method.section-${anchor}`),
    notFound: 'method.not-found',
    // A topic's block by its issue id, the control that opens its list, and its list's parts: a
    // committee by position from 0, the next-page control and the error line.
    topic: derived('method.topic', (issueId: string) => `method.topic-${issueId}`),
    topicShow: derived('method.topic-show', (issueId: string) => `method.topic-show-${issueId}`),
    topicCommittee: derived('method.topic', (at: `${string}:${number}`) => {
      const [issueId = '', n = ''] = at.split(':');
      return `method.topic-${issueId}-committee-${n}`;
    }),
    topicMore: derived('method.topic', (issueId: string) => `method.topic-${issueId}-more`),
    topicError: derived('method.topic', (issueId: string) => `method.topic-${issueId}-error`),
    // The basis sheet a listed committee opens: its link to the committee's page and its report.
    basisSheet: 'method.basis-sheet',
    basisSheetCommittee: derived<'committee'>(
      'method.basis-sheet',
      () => 'method.basis-sheet-committee',
    ),
    // The coverage section's table of each scope and each asymmetry table, by position from 0.
    coverage: derived('method.coverage', (n: string) => `method.coverage-${n}`),
    asymmetry: derived('method.asymmetry', (n: string) => `method.asymmetry-${n}`),
  },
  corrections: {
    screen: 'corrections.screen',
    // Each entry of the list, by position from 0.
    item: derived('corrections.item', (n: string) => `corrections.item-${n}`),
    none: 'corrections.none',
    notFound: 'corrections.not-found',
  },
  record: {
    // The Record section, on a person's page and on its own screen.
    section: 'record.section',
    coverage: 'record.coverage',
    coverageLink: 'record.coverage-link',
    summary: 'record.summary',
    composition: 'record.composition',
    otherTopic: 'record.section-other-topic',
    // A topic of the section, by position from 0, and its parts.
    topic: derived('record.topic', (n: string) => `record.topic-${n}`),
    topicPart: derived(
      'record.topic',
      (
        at: `${number}:${
          | 'votes'
          | 'quote'
          | 'quote-source'
          | 'quote-history'
          | 'quote-report'
          | 'reply'
          | 'reply-edit'
          | 'money-line'
          | 'money-line-detail'
          | 'money-line-detail-list'
          | 'money-line-list'
          | 'money-line-report'
          | 'actions'}`,
      ) => {
        const [n = '', part = ''] = at.split(':');
        return `record.topic-${n}-${part}`;
      },
    ),
    // A measure family of a topic, both by position from 0, and its parts.
    topicFamily: derived('record.topic', (at: `${number}:${number}`) => {
      const [n = '', m = ''] = at.split(':');
      return `record.topic-${n}-family-${m}`;
    }),
    topicFamilyPart: derived(
      'record.topic',
      (at: `${number}:${number}:${'side-rule' | 'side-rule-detail' | 'report'}`) => {
        const [n = '', m = '', part = ''] = at.split(':');
        return `record.topic-${n}-family-${m}-${part}`;
      },
    ),
    // The lens over the topics: "Your issues" or "All topics".
    lens: 'record.lens',
    // Under each body, by position from 0: its attendance lines and its committee seats.
    bodyAttendance: derived('record.body', (n: string) => `record.body-${n}-attendance`),
    bodyCommittees: derived('record.body', (n: string) => `record.body-${n}-committees`),
    // The executive block, its latest actions by position from 0, and its "See all".
    executive: 'record.executive',
    executiveRow: derived('record.executive-row', (n: string) => `record.executive-row-${n}`),
    executiveAll: 'record.executive-all',
    // The disclosures and ethics records, each by position from 0.
    documents: 'record.documents',
    document: derived('record.document', (n: string) => `record.document-${n}`),
    // The owner's reply editor and the dialog that confirms a removal.
    replyEditor: 'record.reply-editor',
    replyEditorPart: derived(
      'record.reply-editor',
      (part: 'field' | 'save' | 'remove' | 'error') => `record.reply-editor-${part}`,
    ),
    replyRemoveDialog: 'record.reply-remove-dialog',
    replyRemoveDialogPart: derived(
      'record.reply-remove-dialog',
      (part: 'cancel' | 'confirm') => `record.reply-remove-dialog-${part}`,
    ),
    // A topic's statements, and each of them by position from 0.
    quoteHistory: 'record.quote-history',
    quoteHistoryItem: derived('record.quote-history', (n: string) => `record.quote-history-${n}`),
    // The person's Record on a screen of its own.
    screen: 'record.screen',
    person: 'record.person',
    notFound: 'record.not-found',
    // One topic's receipts screen and its vote rows and detail sheet.
    issueScreen: 'record.issue-screen',
    issueShare: 'record.issue-share',
    issueBody: 'record.issue-body',
    issueTabs: 'record.issue-tabs',
    issueTab: derived('record.issue-tabs', (tab: 'votes' | 'larger') => `record.issue-tabs-${tab}`),
    issueNone: 'record.issue-none',
    issueFamily: derived('record.issue-family', (m: string) => `record.issue-family-${m}`),
    issueLarger: 'record.issue-larger',
    issueQuote: 'record.issue-quote',
    issueReply: 'record.issue-reply',
    issueReplyEdit: 'record.issue-reply-edit',
    issueMoneyLine: 'record.issue-money-line',
    vote: derived('record.vote', (n: string) => `record.vote-${n}`),
    voteReceipt: derived('record.vote', (n: string) => `record.vote-${n}-receipt`),
    voteDetail: 'record.vote-detail',
    voteDetailPart: derived(
      'record.vote-detail',
      (part: 'source' | 'measure' | 'share') => `record.vote-detail-${part}`,
    ),
  },
  // A person's executive actions on a page of their own.
  actions: {
    list: 'actions.list',
  },
  measure: {
    screen: 'measure.screen',
    share: 'measure.share',
    header: 'measure.header',
    source: 'measure.source',
    versions: 'measure.versions',
    topic: derived('measure.topic', (n: string) => `measure.topic-${n}`),
    rollCall: derived('measure.roll-call', (n: string) => `measure.roll-call-${n}`),
    notFound: 'measure.not-found',
  },
  // The prompt that asks a visitor for an account over the page they are on.
  signUp: {
    prompt: 'signup.prompt',
    promptPart: derived(
      'signup.prompt',
      (part: 'apple' | 'google' | 'email' | 'log-in' | 'close') => `signup.prompt-${part}`,
    ),
  },
  // The announcement bar above every web page.
  appbar: {
    close: 'appbar.close',
    getApp: 'appbar.get-app',
    qr: 'appbar.qr',
  },
  // The prompt to get the app on the run plan, by its own id, and its close button. The id keeps its
  // own spelling.
  nudge: {
    afterRun: 'nudge.after_run',
    dismiss: 'nudge.dismiss',
  },
  // The list of active shortcuts that `?` opens.
  shortcuts: {
    dialog: 'shortcuts.dialog',
    dialogClose: 'shortcuts.dialog-close',
    // Each row of the list: one key and what it does.
    dialogRow: 'shortcuts.dialog-row',
  },
} as const;
