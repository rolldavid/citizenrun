// Local pages can name a dollar figure without setting today's rate. This veto is
// shared with the bundle reader so reused extraction files get the same protection.
// It never creates a rate or a statutory maximum. The rest of the source, target,
// period, grounding and plausibility checks still have to pass.
const BOUND =
  /\b(?:up to|at (?:most|least)|no (?:more|less) than|not (?:to )?exceed(?:ing)?|not (?:more|less) than|(?:cap(?:ped)?|limit(?:ed)?|ceilings?|max(?:imum)?|min(?:imum)?)(?: (?:salary|pay|compensation|stipend|amount))?(?: (?:is|of|at|to))?)\s*:?\s*\$|\$\s*\d[\d,.]*(?: (?:per|a|each) \w+)? (?:max(?:imum)?|min(?:imum)?|limit|cap|ceiling)\b/i;
const CONDITIONAL =
  /\b(?:(?:may|could|might|will|would|can)(?: each| also)? (?:be |elect to )?(?:receive|earn|paid|compensated|pay|entitled|granted|collect)|(?:eligible|authorized|permitted) to (?:receive|earn|collect|pay)|(?:eligible|qualif(?:y|ies)) for (?:an? )?(?:(?:annual|monthly) )?(?:stipend|salary|compensation|pay))\b/i;
const NOT_CURRENT =
  /\b(?:would|propos(?:e[ds]?|al)|pending|draft|recommended|recommendation|motion (?:to|was)|voted against|formerly|previously)\b|\b(?:not (?:be )?(?:paid|receive|earn|compensated|entitled)(?=[^$]{0,80}\$)|(?:was|were) (?:paid|compensated)|(?:raise|increas(?:e[ds]?|ing)|decreas(?:e[ds]?|ing)|reduc(?:e[ds]?|ing)) (?:\w+ ){0,5}(?:by|to|of) \$)/i;
const PERCENT = /%|\bpercent(?:age)?\b/i;

export function excludesLocalRate(quote: string | null): boolean {
  if (!quote) return false;
  const text = quote.replace(/\s+/g, ' ');
  return BOUND.test(text) || CONDITIONAL.test(text) || NOT_CURRENT.test(text) || PERCENT.test(text);
}

// S09 targets ordinary members or the mayor. A director of a department,
// a deputy or an executive hired by the board is not one of those targets.
const NON_MEMBER =
  /\b(?:GM|CEO|CFO|deputy|vice[- ]mayor|mayor pro[- ]?tem|(?:law|legal|finance|financial|public works|executive|administrative|development|planning|safety|service|human resources|medical) director)\b/i;
// "Meeting minutes" does not turn an hourly or service-day rate into a
// per-meeting stipend. Require the meeting itself to be the unit of pay.
const DIFFERENT_UNIT =
  /\b(?:hourly|daily|weekly|biweekly|(?:a|an|per|each|every) (?:hour|day|week|session|pay period))\b|\/\s*(?:hr|hour|day|week)\b/i;
const MEETING_RATE =
  /\b(?:a|per|each|every) (?:(?:regular|special|attended|board|commission|council|district|committee|trustee|supervisor|school|governing|town|city|county|village|borough|parish|public) ){0,3}meeting\b|\/\s*meeting\b/i;

export function excludesBodyRate(quote: string | null): boolean {
  if (!quote) return false;
  const text = quote.replace(/\s+/g, ' ');
  return (
    NON_MEMBER.test(text) ||
    DIFFERENT_UNIT.test(text) ||
    (/\bmeeting\b/i.test(text) && !MEETING_RATE.test(text))
  );
}
