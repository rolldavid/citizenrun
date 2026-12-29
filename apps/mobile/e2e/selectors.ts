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
    agreeTerms: 'auth.agree-terms',
    agreePrivacy: 'auth.agree-privacy',
    reauthSheet: 'auth.reauth-sheet',
    reauthEmail: 'auth.reauth-email',
    addEmailSheet: 'auth.add-email-sheet',
  },
  onboarding: {
    // The first step of sign-up is drawn by the sign-in screen.
    termsAgree: 'onboarding.terms-agree',
    termsContinue: 'onboarding.terms-continue',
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
    locationDevice: 'onboarding.location-device',
    locationAddress: 'onboarding.location-address',
    locationFind: 'onboarding.location-find',
    locationContinue: 'onboarding.location-continue',
    locationSettings: 'onboarding.location-settings',
    locationRetry: 'onboarding.location-retry',
    // The district reveal, drawn by the location step in place of its content.
    reveal: 'onboarding.reveal',
    revealMap: 'onboarding.reveal-map',
    revealSummary: 'onboarding.reveal-summary',
    // Each district's row.
    revealRow: 'onboarding.reveal-row',
    revealMayInclude: 'onboarding.reveal-may-include',
    revealApproximate: 'onboarding.reveal-approximate',
    revealContinue: 'onboarding.reveal-continue',
  },
  feed: {
    home: 'feed.home',
    list: 'feed.list',
    // Each office card's action row. The row derives each part's id from its own: Follow and
    // Bookmark, and the Run control, which Home does not draw yet.
    item: 'feed.item',
    itemFollow: derived<'follow'>('feed.item', () => 'feed.item-follow'),
    itemBookmark: derived<'bookmark'>('feed.item', () => 'feed.item-bookmark'),
    itemRun: derived<'run'>('feed.item', () => 'feed.item-run'),
    itemMedia: 'feed.item-media',
    itemMenu: 'feed.item-menu',
    itemHide: 'feed.item-hide',
    itemWhy: 'feed.item-why',
    itemLike: 'feed.item-like',
    canvas: 'feed.canvas-live',
    why: 'feed.why-sheet',
    toast: 'feed.toast',
    rightColumn: 'feed.right-column',
    asideDeadlines: 'feed.aside-deadlines-live',
    asidePeople: 'feed.aside-people',
    upload: 'feed.upload',
    uploadRetry: 'feed.upload-retry',
    uploadDiscard: 'feed.upload-discard',
    // A post the viewer made in this session, under the app bar.
    ownPost: 'feed.own-post',
    // The line over a repost or an office share, and a single reposter's note under the header.
    repostHeader: 'feed.repost-header',
    itemNote: derived<'note'>('feed.item', () => 'feed.item-note'),
    // The share menu's Repost item.
    itemRepost: 'feed.item-repost',
    // Home's Messages button in the compact app bar.
    messagesButton: 'feed.messages-button',
    // The box of an office card, which grows into its office page (MO-card-to-page).
    itemHero: 'feed.item-hero',
  },
  // The window that shares an office, a person, a vote, a period's money or a result.
  share: {
    sheet: 'share.sheet',
    card: 'share.card',
    main: 'share.main',
    see: 'share.see',
  },
  votes: {
    list: 'votes.list',
    rowReceipt: derived('votes.row', (n: string) => `votes.row-${n}-receipt`),
    rowShare: derived('votes.row', (n: string) => `votes.row-${n}-share`),
    detail: 'votes.detail',
    detailShare: derived<'share'>('votes.detail', () => 'votes.detail-share'),
  },
  post: {
    // Create: the first stage, on a phone and in the dialog alike.
    fileInput: 'post.file-input',
    starter: derived('post.starter', (n) => `post.starter-${n}`),
    capture: 'post.capture',
    createDialog: 'post.create-dialog',
    pausedBanner: 'post.paused-banner',
    // The studio, in each of its stages.
    studio: 'post.studio',
    // The stage of the slides: the slide in view, its texts, the field one is typed in, the strip.
    canvas: 'post.canvas',
    canvasBox: derived('post.canvas', (n) => `post.canvas-box-${n}`),
    canvasTyping: derived<'typing'>('post.canvas', () => 'post.canvas-typing'),
    addText: 'post.add-text',
    addSticker: 'post.add-sticker',
    stickers: 'post.stickers',
    stickerName: 'post.sticker-name',
    stickerBack: 'post.sticker-back',
    cropConfirm: 'post.crop-confirm',
    strip: 'post.strip',
    stripRatio: derived<'ratio'>('post.strip', () => 'post.strip-ratio'),
    stripRemove: derived<'remove'>('post.strip', () => 'post.strip-remove'),
    // The details stage.
    captionField: 'post.caption-field',
    tagRow: 'post.tag-row',
    tagSheet: 'post.tag-sheet',
    // The tag sheet's grabber, which draws it down on a phone.
    tagSheetPart: derived<'grabber'>('post.tag-sheet', () => 'post.tag-sheet-grabber'),
    // The tag picker in the sheet: its search field, a result row by kind, a chosen tag by its id.
    tagOffice: 'post.tag-office',
    tagOfficeSearch: derived<'search'>('post.tag-office', () => 'post.tag-office-search'),
    tagOfficeResult: derived(
      'post.tag-office',
      (kind: 'office' | 'person' | 'user') => `post.tag-office-${kind}`,
    ),
    tagOfficeChosen: derived('post.tag-office', (id: string) => `post.tag-office-chosen-${id}`),
    submit: 'post.submit',
    back: 'post.back',
    discard: 'post.discard',
    keep: 'post.keep',
    // The post page, and its dialog form at expanded.
    card: 'post.card',
    // The author's line of the card, which opens their profile.
    cardHeader: derived<'header'>('post.card', () => 'post.card-header'),
    // The whole content of the post page.
    content: 'post.content',
    // The author row of the post page's side pane at expanded; its line under the name holds the age.
    author: 'post.author',
    media: 'post.media',
    // The media box a grid's photo grows into (MO-grid-to-post).
    mediaHero: 'post.media-hero',
    processing: 'post.processing',
    actions: 'post.actions',
    like: 'post.like',
    menu: 'post.menu',
    menuButton: 'post.menu-button',
    commentRow: 'post.comment-row',
    // The composer under the comments, and its parts.
    commentField: derived<'field'>('post.comment', () => 'post.comment-field'),
    commentSend: derived<'send'>('post.comment', () => 'post.comment-send'),
    signIn: 'post.sign-in',
    deleteConfirm: 'post.delete-confirm',
    dialog: 'post.dialog',
    // The post page's Repost control and its count, and the repost dialog with its parts.
    repostButton: 'post.repost-button',
    repostCount: 'post.repost-count',
    repostDialog: 'post.repost-dialog',
    repostNote: 'post.repost-note',
    repostError: 'post.repost-error',
    repostCancel: 'post.repost-cancel',
    repostConfirm: 'post.repost-confirm',
  },
  // The field proof sheet every fact opens (D-944).
  common: {
    fieldProofSheet: 'common.field-proof-sheet',
  },
  office: {
    screen: 'office.screen',
    hero: 'office.hero',
    // What the page does not know: one line per section, and the card that names the empty ones.
    missing: derived('office.missing', (section: string) => `office.missing-${section}`),
    stillCollecting: 'office.still-collecting',
    dealLine: 'office.deal-line',
    // One element per field, by its camelCase name: among them the fact rows `costToRunCents`,
    // `effortHours`, `effortCostCents` and `cashOnHandCents`.
    field: derived('office.field', (field: string) => `office.field-${field}`),
    // A section's source rows (`pay-1`, `filing-2`) and the deadline's (`deadline`).
    sourceLink: derived('office.source-link', (part: string) => `office.source-link-${part}`),
    // The rows of the sources section, from 1 in display order.
    sourcesOpen: derived('office.sources-open', (n: string) => `office.sources-open-${n}`),
    sourcesSheet: 'office.sources-sheet',
    actions: 'office.actions',
    runButton: 'office.run-button',
    followButton: 'office.follow-button',
    bookmarkButton: 'office.bookmark-button',
    miniMap: 'office.mini-map',
    miniMapPart: derived(
      'office.mini-map',
      (part: 'frame' | 'credit' | 'map') => `office.mini-map-${part}`,
    ),
    stepsOpen: 'office.steps-open',
    stepsSheet: 'office.steps-sheet',
    reportOpen: 'office.report-open',
    reportSheet: 'office.report-sheet',
    reportSend: 'office.report-send',
    actionCard: 'office.action-card',
    results: 'office.results',
    lean: 'office.lean',
    leanPrimaryDecides: 'office.lean-primary-decides',
    holderEntrenched: 'office.holder-entrenched',
    meterEase: 'office.meter-ease',
    meterImpact: 'office.meter-impact',
    easeInputs: 'office.ease-inputs',
    impactInputs: 'office.impact-inputs',
    easeInputsSources: 'office.ease-inputs-sources',
    impactInputsSources: 'office.impact-inputs-sources',
    // One sentence per stored effort assumption, by its key.
    effortAssumption: derived(
      'office.effort-assumption',
      (key: string) => `office.effort-assumption-${key}`,
    ),
    // Each candidate who filed, and the `more` button of each such row, which offers Report.
    candidateRow: 'office.candidate-row',
    candidateMenu: 'office.candidate-menu',
    // The people who say they are running: the block, each row from 0 in order, and Show all.
    declaredRunners: 'office.declared-runners',
    declaredRunner: derived('office.declared-runner', (index: string) => {
      return `office.declared-runner-${index}`;
    }),
    declaredShowAll: 'office.declared-show-all',
    // The funding pointer under each listed person; the list is read by position.
    fundingPointer: 'office.funding-pointer',
    recordPointer: 'office.record-pointer',
    trackRecord: 'office.track-record',
    raceOutside: 'office.race-outside',
    share: 'office.share',
    // The posts block that tags the office, and its grid.
    posts: 'office.posts',
    postGrid: 'office.post-grid',
    postsMore: 'office.posts-more',
    // A declared runner's row menu, which offers Report.
    runnerMenu: 'office.runner-menu',
    proofSheet: 'office.proof-sheet',
    // "What it takes to win": the block, and each part by its key (`last_result`, `money`, ...).
    winPath: 'office.win-path',
    winPart: derived('office.win-part', (key: string) => `office.win-part-${key}`),
    // A holder's or candidate's row control, from 0 in order; its positions by issue; its links.
    personOpen: derived('office.person-open', (n: string) => `office.person-open-${n}`),
    position: derived('office.position', (part: string) => `office.position-${part}`),
    support: derived('office.support', (n: string) => `office.support-${n}`),
    electoral: 'office.electoral',
    resultTurnout: 'office.result-turnout',
    resultRetention: 'office.result-retention',
    holderTerm: 'office.holder-term',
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
    stepSource: 'run.step-source',
    // A paperwork row's button that opens the form sheet, by the form's id.
    formFill: derived('run.form', (formId: string) => `run.form-${formId}-fill`),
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
  explore: {
    screen: 'explore.screen',
    // Each cell, a thumbnail or a row card, by its office's id.
    grid: derived('explore.grid', (officeId: string) => `explore.grid-${officeId}`),
    // The grid itself, which holds the cells.
    gridList: 'explore.grid',
    issueChip: derived('explore.issue-chip', (issueId: string) => `explore.issue-chip-${issueId}`),
    issueChipMine: derived<'mine'>('explore.issue-chip', () => 'explore.issue-chip-mine'),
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
    locationOff: 'explore.location-off',
    locationOffSet: 'explore.location-off-set',
    // Above a visitor's grid: the ZIP field, or what the ZIP code covers.
    zipCard: 'explore.zip-card',
    zipField: 'explore.zip-field',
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
    // The list of chats of the inbox, and of requests; the quiet row that leads to them.
    inbox: 'messages.inbox',
    requestsList: 'messages.requests',
    requestsRow: 'messages.requests-row',
    filterAll: 'messages.filter-all',
    filterDm: 'messages.filter-dm',
    filterGroup: 'messages.filter-group',
    filterDiscussion: 'messages.filter-discussion',
    newMessage: 'messages.new',
    // Each chat, and each request.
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
    emoji: 'messages.emoji',
    emojiPanel: 'messages.emoji-panel',
    emojiItem: 'messages.emoji-item',
    // The line that stands in the composer's place while a reply is awaited.
    waitError: 'messages.wait-error',
    // The line under the app bar of a help thread while the candidate has no approved claim.
    unverified: 'messages.unverified',
    // Accept and Decline, in the composer's place in a request.
    requestAccept: 'messages.request-accept',
    requestDecline: 'messages.request-decline',
    // The button that opens the conversation's menu.
    menu: 'messages.menu',
    // In a room: the line over what is new, the way to the newest message, the way in for somebody
    // outside, and the question before one leaves.
    newLine: 'messages.new-line',
    toNewest: 'messages.to-newest',
    join: 'messages.join',
    outsideSentence: 'messages.outside-sentence',
    reportDiscussion: 'messages.report-discussion',
    // The line over the chats while groups and discussions let nobody in.
    roomsSoon: 'messages.rooms-soon',
    leaveDialog: 'messages.leave-dialog',
    leaveStay: 'messages.leave-stay',
    leaveConfirm: 'messages.leave-confirm',
    // The invitations in Requests, with their two answers.
    invitation: 'messages.invitation',
    invitationAccept: 'messages.invitation-accept',
    invitationDecline: 'messages.invitation-decline',
    // The sheet of a group: its members, what can be done about one, and the question before it.
    group: 'messages.group',
    groupBody: 'messages.group-body',
    groupRename: 'messages.group-rename',
    groupSave: 'messages.group-save',
    member: 'messages.member',
    memberRemove: 'messages.member-remove',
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
    // One tab of C-Tabs per value: Posts, Running and Bookmarks.
    tab: derived('profile.tab', (tab: 'posts' | 'running' | 'bookmarks') => 'profile.tab-' + tab),
    runningList: 'profile.running-list',
    runningRow: 'profile.running-row',
    bookmarkGrid: 'profile.bookmark-grid',
    bookmarkRow: 'profile.bookmark-row',
    emptyExplore: 'profile.empty-explore',
    retry: 'profile.retry',
    // Another user's profile, and the viewer's own posts.
    menu: 'profile.menu',
    follow: 'profile.follow',
    followers: 'profile.followers',
    following: 'profile.following',
    followList: 'profile.follow-list',
    unblock: 'profile.unblock',
    // The grid of posts, and each cell by its post's id.
    postGrid: 'profile.post-grid',
    postCell: derived('profile.post-grid', (postId: string) => `profile.post-grid-${postId}`),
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
    trackRecord: 'person.track-record',
    facts: 'person.facts',
    partyNote: 'person.party-note',
    miniMap: 'person.mini-map',
    miniMapPart: derived(
      'person.mini-map',
      (part: 'frame' | 'credit' | 'map') => `person.mini-map-${part}`,
    ),
    screen: 'person.screen',
    // The page's sections; Record and Funding are tabs only where the page asks for no help.
    tab: derived(
      'person.tab',
      (tab: 'posts' | 'record' | 'funding' | 'filings') => `person.tab-${tab}`,
    ),
    // The office the header names, and its row beside the page.
    office: 'person.office',
    officeRow: 'person.office-row',
    menu: 'person.menu',
    // The posts block of a person's page, and its grid.
    posts: 'person.posts',
    postGrid: 'person.post-grid',
    // The links beside the tabs that open Funding and the Record where the page shows "I'll help".
    fundingEntry: 'person.funding-entry',
    recordEntry: 'person.record-entry',
    // The header's parts: the status tag, "Created from public filings" and the campaign's website.
    badge: 'person.badge',
    unclaimedNote: 'person.unclaimed-note',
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
    candidacyMenu: 'person.candidacy-menu',
    matchMenu: 'person.match-menu',
    timelineSource: 'person.timeline-source',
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
    notifySocial: 'settings.notify-social',
    notifyMessages: 'settings.notify-messages',
    notifyTagsHelp: 'settings.notify-tags-help',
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
    privacyTags: 'settings.privacy-tags',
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
    // "Open Create": the tab bar's Post item on a phone, the rail's on a wider window.
    createOpenPhone: derived<'post'>('shell.tab', () => 'shell.tab-post'),
    createOpenDesktop: derived<'post'>('shell.rail', () => 'shell.rail-post'),
  },
  campaigns: {
    screen: 'campaigns.screen',
    search: 'campaigns.search',
    list: 'campaigns.list',
    row: 'campaigns.row',
    view: 'campaigns.view',
    emptyExplore: 'campaigns.empty-explore',
  },
  system: {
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
    methodLink: 'funding.method-link',
    scope: 'funding.scope',
    stateSeeAll: 'funding.state-see-all',
    // The period control, and each of its cells by cycle.
    period: 'funding.period',
    periodCell: derived('funding.period', (cycle: string) => `funding.period-${cycle}`),
    raised: 'funding.raised',
    // The type breakdown's rows of a period, by position.
    typeBreakdown: derived('funding.type-breakdown', (n: string) => `funding.type-breakdown-${n}`),
    // Each group of a period by its name; a row of it by the group's name and its position from 0
    // (`campaign:0`), and the row's receipt.
    group: derived('funding.group', (group: string) => `funding.group-${group}`),
    groupRow: derived('funding.group', (at: `${string}:${number}`) => {
      const [group, n] = at.split(':');
      return `funding.group-${group ?? ''}-row-${n ?? ''}`;
    }),
    groupRowReceipt: derived('funding.group', (at: `${string}:${number}`) => {
      const [group, n] = at.split(':');
      return `funding.group-${group ?? ''}-row-${n ?? ''}-receipt`;
    }),
    // A group's Show all, Show more and Show fewer, by the group's name.
    showAll: derived('funding.show-all', (group: string) => `funding.show-all-${group}`),
    showMore: derived('funding.show-more', (group: string) => `funding.show-more-${group}`),
    showFewer: derived('funding.show-fewer', (group: string) => `funding.show-fewer-${group}`),
    topicRows: derived('funding.topic-rows', (group: string) => `funding.topic-rows-${group}`),
    ieNone: 'funding.ie-none',
    ieNoneReport: 'funding.ie-none-report',
    ieUnchecked: 'funding.ie-unchecked',
    noCommitteeMoneyReport: 'funding.no-committee-money-report',
    notShown: 'funding.not-shown',
    footer: 'funding.footer',
    // The campaign's own spending as filed, the state lobbying reports and where the money comes from.
    groupSpending: 'funding.group-spending',
    groupLobbying: 'funding.group-lobbying',
    sources: 'funding.sources',
    gifts: 'funding.gifts',
    outside: 'funding.outside',
    coverageLink: 'funding.coverage-link',
    history: 'funding.history',
    historyLink: 'funding.history-link',
    underReview: 'funding.under-review',
    // A row's detail sheet: its links by position, its committee page, its report and its share.
    detail: 'funding.detail',
    detailLink: derived('funding.detail', (n: string) => `funding.detail-link-${n}`),
    detailCommittee: derived<'committee'>('funding.detail', () => 'funding.detail-committee'),
    detailReport: derived<'report'>('funding.detail', () => 'funding.detail-report'),
    detailShare: derived<'share'>('funding.detail', () => 'funding.detail-share'),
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
    factReport: derived('committee.fact', (n: string) => `committee.fact-report-${n}`),
    totals: 'committee.totals',
    totalsReported: 'committee.totals-reported',
    totalsShown: 'committee.totals-shown',
    reach: 'committee.reach',
    transfers: 'committee.transfers',
    status: 'committee.status',
    registrant: 'committee.registrant',
    links: 'committee.links',
    changes: 'committee.changes',
    report: 'committee.report',
    notFound: 'committee.not-found',
    // The topic lists the committee is on, each by position from 0: its row, its topic name's link
    // and its report control.
    topics: 'committee.topics',
    topic: derived('committee.topic', (n: string) => `committee.topic-${n}`),
    topicLink: derived('committee.topic-link', (n: string) => `committee.topic-link-${n}`),
    topicReport: derived('committee.topic-report', (n: string) => `committee.topic-report-${n}`),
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
    basisSheetReport: derived<'report'>('method.basis-sheet', () => 'method.basis-sheet-report'),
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
    // The report sheet, on every screen that draws it, and its parts.
    reportSheet: 'record.report-sheet',
    reportSheetPart: derived(
      'record.report-sheet',
      (part: 'reason' | 'source' | 'note' | 'send' | 'error' | 'sent' | 'done') =>
        `record.report-sheet-${part}`,
    ),
    // One reason of the sheet's choice, by its value.
    reportSheetReason: derived(
      'record.report-sheet',
      (reason: string) => `record.report-sheet-reason-${reason}`,
    ),
    // The Record section, on a person's page and on its own screen.
    section: 'record.section',
    methodLink: 'record.method-link',
    coverage: 'record.coverage',
    coverageLink: 'record.coverage-link',
    asOf: 'record.as-of',
    summary: 'record.summary',
    composition: 'record.composition',
    footers: 'record.footers',
    footersLink: derived('record.footers', (n: string) => `record.footers-link-${n}`),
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
    // Where a vote row was read: its marker, by position from 0.
    voteSource: derived('record.vote-source', (n: string) => `record.vote-source-${n}`),
    voteDetail: 'record.vote-detail',
    voteDetailPart: derived(
      'record.vote-detail',
      (part: 'source' | 'measure' | 'report-vote' | 'report-label' | 'share') =>
        `record.vote-detail-${part}`,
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
    label: derived('measure.label', (n: string) => `measure.label-${n}`),
    report: 'measure.report',
    rollCall: derived('measure.roll-call', (n: string) => `measure.roll-call-${n}`),
    changes: 'measure.changes',
    notFound: 'measure.not-found',
  },
  // The copy a shared transition flies over the pages.
  transition: {
    overlay: 'transition.overlay',
  },
  // The landing page a visitor with no session sees on the web.
  landing: {
    logIn: 'landing.log-in',
    explore: 'landing.explore',
    zip: 'landing.zip',
    card: 'landing.card',
    footer: 'landing.footer',
  },
  // The prompt that asks a visitor for an account over the page they are on.
  signUp: {
    prompt: 'signup.prompt',
    promptPart: derived(
      'signup.prompt',
      (part: 'apple' | 'google' | 'email' | 'log-in' | 'close') => `signup.prompt-${part}`,
    ),
  },
  // The footer of the public pages, for a visitor with no session.
  public: {
    footer: 'public.footer',
    signUp: 'public.sign-up',
    openInApp: 'public.open-in-app',
    qr: 'public.qr',
  },
  // The announcement bar above every web page.
  appbar: {
    close: 'appbar.close',
    getApp: 'appbar.get-app',
    qr: 'appbar.qr',
  },
  // The prompts to get the app: each inline nudge by its own id, the card of Home's right column,
  // and an inline nudge's close button. An id keeps its own spelling.
  nudge: {
    afterRun: 'nudge.after_run',
    afterFollowOffice: 'nudge.after_follow_office',
    messagesInbox: 'nudge.messages_inbox',
    afterPost: 'nudge.after_post',
    activityEmpty: 'nudge.activity_empty',
    rightRail: 'nudge.right_rail',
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
