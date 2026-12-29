export const profile = {
  publicPage: {
    subtitleTermRan: '{{subtitle}} (term ran to {{date}})',
    subtitleLastKnown: '{{subtitle}} (last known holder)',
    subtitleGovernmentEnded: 'Held {{office}} until {{date}}, when this government ended',
    // Under the seat still held, until the term that was won begins.
    subtitleElected: 'Elected to {{office}}',
    subtitleTermEnded: '{{subtitle}} (term ended)',
    photoCredit: 'Photo: {{credit}}, {{license}}',
    photoCreditNoLicense: 'Photo: {{credit}}',
    avatarAlt: 'Profile photo of @{{handle}}',
    timelineCommitteeRegistered: 'Registered a campaign committee, {{date}}',
    timelineFiled: 'Filed, {{date}}',
    timelineQualified: 'Qualified, {{date}}',
    timelineOnBallot: 'On the ballot, {{date}}',
    timelineAdvanced: 'Advanced, {{date}}',
    timelineWithdrawn: 'No longer running, {{date}}',
    timelineDisqualified: 'Disqualified, {{date}}',
    timelineWon: 'Won, {{date}}',
    timelineLost: 'Lost, {{date}}',
  },
} as const;
