import type { TFunction } from '@citizenrun/shared';

import type { RecordSectionProps } from '@/ui/components/record-section';
import {
  presentDocuments,
  presentExecutive,
  presentRecordLens,
  presentRecordSection,
  presentRecordService,
} from '@/ui/present/present-record';
import type {
  RecordBodyDepth,
  RecordDocumentsProps,
  RecordExecutiveProps,
  RecordLensProps,
  RecordSectionT,
} from '@/ui/present/present-record';

import type { RecordSectionData } from '../view-models/record-section.types';

/** A body of the record, with its attendance and committee seats where they were sent. */
export type RecordBodyShown = Omit<RecordSectionProps['bodies'][number], 'depth'> & {
  depth: RecordBodyDepth | null;
};

/** A person's record in words, for the section and for the rows on their page alike. */
export type RecordShown = {
  props: RecordSectionProps;
  bodies: readonly RecordBodyShown[];
  executive: RecordExecutiveProps | null;
  documents: RecordDocumentsProps | null;
  lens: RecordLensProps | null;
  /** Nothing in the record can be read: it says so in one plain sentence. */
  nothing: boolean;
};

/**
 * Every line of a person's record as the server sent it, in its order. While the answer is stale,
 * every control that writes is shown and cannot be used.
 */
export function recordShown(
  data: RecordSectionData,
  stale: boolean,
  t: RecordSectionT,
): RecordShown {
  const { record, reply } = data;
  const service = presentRecordService(data.service, record.bodies, t);
  const executive = record.executive === null ? null : presentExecutive(record.executive, t);
  const documents = data.documents === null ? null : presentDocuments(data.documents, t);
  const { props } = presentRecordSection(record, data.personName, t, {
    // Only "Your issues" hides a topic; every other state lists the record's own topics.
    ...(data.lens.shown && data.lens.value === 'mine' ? { topics: data.topics } : {}),
    alsoDropped: service.dropped + (executive?.dropped ?? 0),
    topic: {
      onOpenHistory: data.quoteHistory.onOpen,
      reply: reply === null ? null : { onOpen: reply.onOpen },
      offline: stale,
      fundingHref: data.fundingHref,
    },
    ownerReply: reply === null ? null : { otherTopics: reply.otherTopics, onSelect: reply.onOpen },
  });
  const bodies: RecordBodyShown[] = [
    ...props.bodies.map((body) => ({ ...body, depth: service.bodies.get(body.id) ?? null })),
    // What was sent for a body the record does not list stands after the bodies, under its name.
    ...service.rest.map((group) => ({
      id: group.id,
      name: group.name,
      lines: [],
      summary: null,
      composition: null,
      depth: group.depth,
    })),
  ];
  const nothing =
    props.coverage === null &&
    props.topics.length === 0 &&
    props.ownerReply === null &&
    (executive?.props ?? null) === null &&
    documents === null &&
    data.votes === null &&
    bodies.every(
      (body) =>
        body.name === null &&
        body.lines.length === 0 &&
        body.summary === null &&
        !body.composition?.length &&
        body.depth === null,
    );
  return {
    props,
    bodies,
    executive: executive?.props ?? null,
    documents,
    lens: presentRecordLens(data.lens, t),
    nothing,
  };
}

/** A topic's neutral name: from the record, else from the topics a reply may still be started on. */
export function topicNameIn({ record, reply }: RecordSectionData, issueId: string): string {
  return (
    record.topics.find((topic) => topic.issueId === issueId)?.topicName ??
    reply?.otherTopics.find((topic) => topic.issueId === issueId)?.topicName ??
    ''
  );
}

/** The line of a record with nothing in it, so an opened part is never blank. */
export function nothingLine(t: TFunction | RecordSectionT): string {
  return (t as TFunction)('record:ui.nothing');
}

/** Whether a record without votes has anything to read but the sentence that says why there are none. */
export function recordHolds({ record, service, documents, votes }: RecordSectionData): boolean {
  return (
    record.topics.length > 0 ||
    record.executive !== null ||
    documents !== null ||
    (service !== null && service.bodies.length > 0) ||
    (votes?.status === 'ready' && votes.rows.length > 0)
  );
}
