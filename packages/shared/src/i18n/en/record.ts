export const record = {
  record: {
    label_changed:
      'Label changed on {{date, date}}: {{oldPhrase}} to {{newPhrase}}, reason: {{reasonPhrase}}.',
    correction_in_force:
      'Corrected on {{date, date}} after a report. The next data update will carry the correction.',
  },
  changeReason: {
    rubric_edit: 'an edit to the published rubric',
    new_text_version: "a new version of the measure's text",
    audit_correction: 'a correction found in the audit',
    dispute_upheld: 'an upheld report',
    source_correction: 'a correction in the official source',
    owner_review: "the owner's review",
  },
  labelValue: {
    none: 'no label',
    tagged: '{{topic}}',
    directed: '{{topic}}, counted as a measure that would {{phrase}}',
    mixed: '{{topic}}, a larger or mixed bill',
    withdrawn: 'withdrawn',
    listed: 'on the list for {{topic}}',
    notListed: 'not on the list for {{topic}}',
    shown: 'shown',
    hidden: 'not shown',
    platform: 'a payment platform',
    notPlatform: 'not a payment platform',
    displayName: '{{name}}',
  },
  publicPage: {
    title: '{{name}}: Record | {{appName}}',
    description: 'Record',
  },
  ui: {
    report: {
      open: 'Report a problem',
      title: 'Report a problem',
      acceptedMoney: 'Accepted: the FEC filing or amendment, or the state report.',
      acceptedCommittee:
        "Accepted: the committee's own published description, or its FEC registration.",
      notAccepted:
        'Not accepted: a request to remove an accurate vote or row, or a claim about why a vote was cast or money was given.',
      source: 'Link to the official source',
      sourceHelper: 'An https link on the official site.',
      note: 'Add details (optional)',
      send: 'Send report',
      gone: 'This item is no longer shown.',
      sentTitle: 'Report sent.',
      sentHeld: 'This item now reads Under review until the report is checked against the source.',
      sentQueued: 'The report is checked against the source.',
      sentDue: 'A decision is due by {{date, date}}.',
      form: 'Report a problem with the correction form',
    },
    reason: {
      wrong_value: 'The value shown is wrong',
      wrong_person: 'This belongs to another person',
      not_netted: 'A refund or a voided contribution is not taken off',
      missing: 'Something is missing',
    },
  },
} as const;
