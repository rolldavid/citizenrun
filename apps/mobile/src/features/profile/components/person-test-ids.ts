/** The ids of SCR-c-slug's parts. A seat's row adds its office's slug to `seat`. */
export const PERSON_TEST_IDS = {
  screen: 'person.screen',
  loading: 'person.loading',
  loadingOverPosts: 'person.loading-over-posts',
  header: 'person.header',
  /** The whole photo under the header, for a licence that keeps it there. */
  photo: 'person.photo',
  retiredNotice: 'person.notice-retired',
  notFoundAction: 'person.not-found-action',
  retry: 'person.screen-retry',
  seat: 'person.seat',
  seatSource: 'person.term-source',
  fundingEntry: 'person.funding-entry',
  recordEntry: 'person.record-entry',
  tab: 'person.tab',
  /** What the page holds beside its tabs at expanded, and under them elsewhere. */
  aside: 'person.aside',
  nameAsFiled: 'person.name-as-filed',
  postsRetry: 'person.posts-retry',
  sectionRetry: 'person.section-retry',
  share: 'person.share',
  more: 'person.more',
  moreBar: 'person.more-bar',
  menu: 'person.menu',
  postGrid: 'person.post-grid',
  /** Around the posts that tag the person: their head and their grid. */
  posts: 'person.posts',
  // The header's parts, named through C-CandidateHeader.
  badge: 'person.badge',
  unclaimedNote: 'person.unclaimed-note',
  website: 'person.website',
  // The office the header names: a link in its line, and a row beside the page.
  office: 'person.office',
  officeRow: 'person.office-row',
  /** What the person does inside the body they sit in, in the header; its source is one press away. */
  duty: 'person.duty',
  /** What is known of the person beside the office: the group, a line by its kind, and its control. */
  about: 'person.about',
  aboutMore: 'person.about-more',
  // The actions. Donate and Volunteer open a small window each; the link in it leaves the app.
  follow: 'person.follow',
  helpButton: 'person.help-button',
  donateOpen: 'person.donate-open',
  donate: 'person.donate',
  donateDomain: 'person.donate-domain',
  volunteerOpen: 'person.volunteer-open',
  volunteer: 'person.volunteer',
  volunteerDomain: 'person.volunteer-domain',
  claim: 'person.claim',
  editProfile: 'person.edit-profile',
  editLinks: 'person.edit-links',
  changePhoto: 'person.change-photo',
  // The notices under the header.
  claimNotice: 'person.claim-notice',
  helpNotice: 'person.help-notice',
  photoPending: 'person.photo-pending',
  photoNotice: 'person.photo-notice',
  photoRetry: 'person.photo-retry',
  photoProgress: 'person.photo-progress',
  // The claim dialog.
  claimDialog: 'person.claim-dialog',
  claimWebsite: 'person.claim-website',
  claimEmail: 'person.claim-email',
  claimError: 'person.claim-error',
  claimCode: 'person.claim-code',
  claimCancel: 'person.claim-cancel',
  claimConfirm: 'person.claim-confirm',
  claimDone: 'person.claim-done',
  // The links sheet.
  linksSheet: 'person.links-sheet',
  linksWebsite: 'person.links-website',
  linksDonate: 'person.links-donate',
  linksVolunteer: 'person.links-volunteer',
  linksError: 'person.links-error',
  linksSave: 'person.links-save',
  // The filing timeline.
  timeline: 'person.timeline',
  candidacyOffice: 'person.candidacy-office',
  candidacyResults: 'person.candidacy-results',
  candidacyMenu: 'person.candidacy-menu',
  matchMenu: 'person.match-menu',
  timelineSource: 'person.timeline-source',
  // "On your issues": the group, a summary by its issue's id, and the sentence for none.
  positions: 'person.positions',
  position: 'person.position',
  positionsNone: 'person.positions-none',
  // The person's votes and money, in two figures over the tabs.
  trackRecord: 'person.track-record',
  // The campaign's own links: the block, a link by its kind, a source page by its place from 1.
  support: 'person.support',
  supportSource: 'person.support-source',
} as const;
