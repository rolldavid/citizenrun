export const record = {
  record: {
    direction_line_one:
      'Voted for {{x}} of {{count}} contested measure that would {{phrase}}. ({{firstYear}} to {{lastYear}}, {{body}})',
    direction_line_other:
      'Voted for {{x}} of {{count}} contested measures that would {{phrase}}. ({{firstYear}} to {{lastYear}}, {{body}})',
    all_for_one:
      'Voted for all {{count}} contested measure that would {{phrase}}. ({{firstYear}} to {{lastYear}}, {{body}})',
    all_for_other:
      'Voted for all {{count}} contested measures that would {{phrase}}. ({{firstYear}} to {{lastYear}}, {{body}})',
    all_against_one:
      'Voted against all {{count}} contested measure that would {{phrase}}. ({{firstYear}} to {{lastYear}}, {{body}})',
    all_against_other:
      'Voted against all {{count}} contested measures that would {{phrase}}. ({{firstYear}} to {{lastYear}}, {{body}})',
    fast_track_note_one:
      '1 of these was decided on a motion to bring the measure to a vote. A yes on that motion is counted as a vote for the measure.',
    fast_track_note_other:
      '{{count}} of these were decided on a motion to bring the measure to a vote. A yes on that motion is counted as a vote for the measure.',
    body_line_one: 'The {{body}} passed {{j}} of these {{count}}.',
    body_line_other: 'The {{body}} passed {{j}} of these {{count}}.',
    side_line_one: 'Taken together: {{k}} of {{count}} vote on the side of {{outcome}}.',
    side_line_other: 'Taken together: {{k}} of {{count}} votes on the side of {{outcome}}.',
    side_rule:
      'A vote is on this side when it is for a measure that would {{effect}} or against a measure that would {{reverse}}.',
    category_for: 'Votes: mostly for {{outcome}}.',
    category_against: 'Votes: mostly against {{outcome}}.',
    too_few: 'Too few counted votes for a category.',
    one_or_two_one: 'Counted votes: 1. It is listed below.',
    one_or_two_other: 'Counted votes: {{count}}. They are listed below.',
    listed_only_one: 'No votes counted under our rules. 1 related vote is listed below.',
    listed_only_other:
      'No votes counted under our rules. {{count}} related votes are listed below.',
    larger_bills_one: '1 larger or mixed bill touches this topic. It is listed, not counted.',
    larger_bills_other:
      '{{count}} larger or mixed bills touch this topic. They are listed, not counted.',
    absences_one: 'Did not vote on {{count}} more.',
    absences_other: 'Did not vote on {{count}} more.',
    summary_lead_one:
      '1 vote counted under our rules, of {{recorded}} recorded votes cast since {{sinceYear}} ({{body}}).',
    summary_lead_other:
      '{{count}} votes counted under our rules, of {{recorded}} recorded votes cast since {{sinceYear}} ({{body}}).',
    summary_topic_one: '{{topic}}: {{k}} of {{count}} vote on the side of {{outcome}}.',
    summary_topic_other: '{{topic}}: {{k}} of {{count}} votes on the side of {{outcome}}.',
    summary_more_one: '1 more topic has votes listed and too few counted.',
    summary_more_other: '{{count}} more topics have votes listed and too few counted.',
    composition_one:
      'Of the {{count}} measure counted in the {{body}} since {{sinceYear}}, {{a}} were backed by most Republicans and opposed by most Democrats, {{b}} the reverse, and {{c}} had majorities of both.',
    composition_other:
      'Of the {{count}} measures counted in the {{body}} since {{sinceYear}}, {{a}} were backed by most Republicans and opposed by most Democrats, {{b}} the reverse, and {{c}} had majorities of both.',
    composition_procedural_one:
      '1 measure decided only on procedural votes is listed, not counted.',
    composition_procedural_other:
      '{{count}} measures decided only on procedural votes are listed, not counted.',
    footer_recorded_only:
      'Only recorded votes appear. Many decisions are made by voice vote or consent.',
    footer_one_part:
      'Recorded votes are one part of a record. Committee work, negotiation and constituent service are not shown.',
    no_votes_yet: 'No votes in this office yet.',
    no_vote_data: 'No vote data for this body yet: {{reason}}.',
    no_covered_office: 'No votes in an office we cover.',
    member_incomplete: "This member's vote data is incomplete.",
    as_of: 'Votes as of {{date, date}} ({{body}}).',
    lopsided: 'Lopsided vote',
    party_tallies: '{{party}} {{yes}} yes, {{no}} no',
    tally_result: '{{yes}} yes, {{no}} no. Result: {{result}}.',
    yes_stopped_measure: 'A yes vote stopped this measure.',
    procedural_vote: 'A vote on procedure, not on the measure itself.',
    text_changed: 'The text changed after this vote.',
    tagged_by_model: "Tagged by an AI model from the measure's own text. Check the source.",
    effect: 'A measure that would {{phrase}}.',
    under_review: 'Under review',
    has_said: "Has said: '{{quote}}' ({{source}}, {{date, date}}).",
    sponsored_one: 'Sponsored 1 measure that would {{phrase}}.',
    sponsored_other: 'Sponsored {{count}} measures that would {{phrase}}.',
    office_pointer_one:
      'Voting record: {{count}} vote counted on {{issues}} of your issues. See record.',
    office_pointer_other:
      'Voting record: {{count}} votes counted on {{issues}} of your issues. See record.',
    office_pointer_no_issues_one: 'Voting record: {{count}} vote counted. See record.',
    office_pointer_no_issues_other: 'Voting record: {{count}} votes counted. See record.',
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
    measureTitle: '{{identifier}}: Measure | {{appName}}',
    measureDescription: 'Measure',
    personRecord_one: '{{count}} recorded vote.',
    personRecord_other: '{{count}} recorded votes.',
    topicRecord_one: '{{count}} recorded vote on {{topic}}.',
    topicRecord_other: '{{count}} recorded votes on {{topic}}.',
    measureLine: '{{identifier}}: {{title}}. Voted {{date}}.',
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
