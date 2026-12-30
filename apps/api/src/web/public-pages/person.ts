// E-WEB-16 GET /c/:slug: the candidate page's head, its visible hero and its placeholder data.
import {
  candidacyTimeline,
  currentRace,
  electedAgain,
  formatDate,
  incomingRace,
  licenseInCredit,
  localDateTimeIn,
  personPageMeta,
  personStanding,
  seatVoteOf,
} from '@citizenrun/shared';
import type { OfficeRef, OfficeSummary, PersonDetail, TFunction } from '@citizenrun/shared';
import { mapOfficeOf, personFactsOf } from '@citizenrun/shared/pages/person-facts';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { ApiEnv } from '../../env.ts';
import { civicReadContextOf, loadOfficeSummaries } from '../../services/civic/loaders.ts';
import { readElections } from '../../services/offices/get-office.ts';
import { personFundingHeadLine } from '../../services/funding/web-status.ts';
import { loadPersonDetail } from '../../services/people/get-person.ts';
import { personRecordHeadLine } from '../../services/records/web-status.ts';
import { escapeHtml, isSafeHref } from '../escape.ts';
import { buildPublicPageData, publicPageResult } from '../inject.ts';
import type { PublicPageResult, PublicSeat } from '../inject.ts';
import { previewImageMeta } from '../og.ts';
import { hasUpperCase, pageContextOf } from './context.ts';
import {
  closedSeatLine,
  heroImg,
  heroLink,
  personSubtitle,
  sourceDomain,
  timelineLine,
} from './hero-format.ts';
import type { FrameViewer } from './frame-view.ts';
import { personView } from './person-view.ts';
import { personStructuredData } from './structured-data.ts';

/** The seats a government's end closed that the subtitle speaks of: those of its office, or any where it names none. */
function closedSeats(detail: PersonDetail, office: OfficeRef | null): PersonDetail['seats'] {
  return office === null
    ? detail.seats
    : detail.seats.some((seat) => seat.current && seat.office.id === office.id)
      ? []
      : detail.seats.filter((seat) => seat.office.id === office.id);
}

/** True where the term of the person's seat in that office ended with no successor on file. */
function termEndedIn(detail: PersonDetail, office: OfficeRef): boolean {
  return detail.seats.some(
    (seat) => seat.current && seat.termEndedOn !== null && seat.office.id === office.id,
  );
}

/**
 * The race a person who sits in an office has won, until its term begins, as their page in the app
 * says it: the office, or that they were elected again, and the election day. '' for everyone else.
 */
function electedLine(detail: PersonDetail, now: Date, t: TFunction): string {
  const won =
    currentRace(detail, now) === null && detail.seats.some((seat) => seat.current)
      ? incomingRace(detail, now)
      : null;
  if (won === null) {
    return '';
  }
  const elected = electedAgain(detail, won)
    ? t('profile:person.electedAgain')
    : t('profile:publicPage.subtitleElected', {
        office: personSubtitle(won.office, null, null, t),
      });
  const day = t('profile:timeline.election', {
    date: formatDate(won.electionDate, 'en', 'medium'),
  });
  const said = t('common:overTime.joined', { head: elected, next: day });
  return `<p class="os-hero__subtitle">${escapeHtml(said)}</p>`;
}

/** The office line of a person whose term has run out: the day it ran to, else that they are the last known. */
function ranOutSubtitle(subtitle: string, on: string | null, t: TFunction): string {
  return on === null
    ? t('profile:publicPage.subtitleLastKnown', { subtitle })
    : t('profile:publicPage.subtitleTermRan', { subtitle, date: formatDate(on, 'en', 'medium') });
}

// The photo with its credit under it (D-333); none without a photo of known size.
function photoFigure(detail: PersonDetail, t: TFunction): { html: string; src: string } | null {
  const { photo } = detail;
  if (photo === null || photo.width === null || photo.height === null) {
    return null;
  }
  const src = `/m/${photo.key}`;
  const img = heroImg(
    src,
    photo.width,
    photo.height,
    t('profile:publicPage.photoAlt', { name: detail.name }),
  );
  if (img === null) {
    return null;
  }
  let caption = '';
  if (detail.photoCredit !== null) {
    const license = licenseInCredit(detail.photoCredit, detail.photoLicense);
    const credit =
      license.kind === 'none'
        ? t('profile:publicPage.photoCreditNoLicense', { credit: detail.photoCredit })
        : t('profile:publicPage.photoCredit', {
            credit: detail.photoCredit,
            license: license.kind === 'id' ? license.id : t('profile:photo.publicDomain'),
          });
    caption = `<figcaption class="os-hero__credit">${escapeHtml(credit)}</figcaption>`;
  }
  return {
    html: `<figure class="os-hero__media os-hero__media--photo">${img}${caption}</figure>`,
    src,
  };
}

// A photo whose licence keeps it off every crop and preview, whole and under the name (D-1111), with
// its credit, its licence and its source. It is never the page's preload or its preview image.
function wholePhotoFigure(detail: PersonDetail, t: TFunction): string {
  const { profilePhoto } = detail;
  if (
    profilePhoto === null ||
    profilePhoto.media.width === null ||
    profilePhoto.media.height === null
  ) {
    return '';
  }
  const { media, credit, licenseName, licenseUrl, sourceUrl } = profilePhoto;
  const src = `/m/${media.key}`;
  if (!isSafeHref(src)) {
    return '';
  }
  const alt = t('profile:publicPage.photoAlt', { name: detail.name });
  const domain = sourceDomain(sourceUrl);
  const caption = [
    escapeHtml(t('profile:photo.creditNoLicense', { credit })),
    heroLink(licenseUrl, licenseName, null),
    ...(domain === null ? [] : [heroLink(sourceUrl, t('profile:photo.source', { domain }), null)]),
  ].join(' ');
  return (
    '<figure class="os-hero__photo">' +
    `<img src="${escapeHtml(src)}" width="${String(media.width)}" height="${String(media.height)}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async">` +
    `<figcaption class="os-hero__credit os-hero__link">${caption}</figcaption></figure>`
  );
}

/** What the page's top needs of the office of the seat, as the app reads it from that office itself. */
async function seatOfficeOf(
  deps: Deps,
  summary: OfficeSummary | undefined,
  personId: string,
  now: Date,
): Promise<PublicSeat | null> {
  if (summary === undefined) {
    return null;
  }
  const { id: officeId, slug, partisan, nextElection } = summary;
  const [seats, { upcoming, next }] = await Promise.all([
    // index: officeholders_person
    deps.db.execute<{ isUp: boolean | null }>(
      sql`select oh.seat_up_next as "isUp"
          from officeholders oh
          where oh.person_id = ${personId}::uuid
            and oh.office_id = ${officeId}::uuid
            and oh.until is null`,
      'objects',
    ),
    readElections(deps.db, {
      officeId,
      today: localDateTimeIn(summary.jurisdiction.timezone, now).date,
      nextId: nextElection?.id ?? null,
      now,
      ctx: civicReadContextOf(deps),
    }),
  ]);
  return {
    slug,
    partisan,
    // Read by the apps from before `nextVote`.
    nextElection:
      nextElection === null
        ? null
        : { id: nextElection.id, electionDate: nextElection.electionDate },
    nextElectionDetail:
      next === null ? null : { id: next.id, electionDateMeta: next.electionDateMeta },
    nextVote: seatVoteOf(
      { ...summary, upcomingElections: upcoming },
      seats.map(({ isUp }) => isUp),
      now,
    ),
  };
}

/**
 * E-WEB-16: an upper-case slug answers 301 to its lower case; the person is read through E-PPL-01's
 * service with no viewer; a merged person or an id answers 301 to the slug read. Posts, the
 * claiming user and supporters are never in the page (INV-56). `viewer` chooses the frame alone.
 */
export async function personPage(
  deps: Deps,
  env: ApiEnv,
  slugParam: string,
  viewer: FrameViewer,
  now: Date,
): Promise<PublicPageResult> {
  if (hasUpperCase(slugParam)) {
    return { kind: 'redirect', status: 301, location: `/c/${slugParam.toLowerCase()}` };
  }
  const detail = await loadPersonDetail(deps, {
    idOrSlug: slugParam,
    viewerId: null,
    now,
    publicPage: true,
  });
  if (detail === null) {
    return { kind: 'not_found' };
  }
  if (detail.slug !== slugParam) {
    return { kind: 'redirect', status: 301, location: `/c/${detail.slug}` };
  }
  const ctx = pageContextOf(env);
  const { t } = ctx;
  const standing = personStanding(detail, now);
  // The lines of the sections the page's data carries (D-949), under the same switches and holds.
  const [image, funding, record] = await Promise.all([
    previewImageMeta(deps, { type: 'person', id: detail.id, now }),
    detail.funding === null ? null : personFundingHeadLine(deps, now, detail.id, t),
    detail.record === null ? null : personRecordHeadLine(deps, now, detail.id, t),
  ]);
  const meta = personPageMeta(
    detail,
    { t, origin: ctx.origin, appStoreId: ctx.appStoreId, image },
    { standing, lines: [funding, record] },
  );
  const figure = photoFigure(detail, t);

  // The hero, the head and the preview image name the person by the same office (D-1144).
  const { office, race } = standing;
  const seat = detail.seats.find((each) => each.current) ?? null;
  const mapped = mapOfficeOf(detail, now);
  // OfficeRef carries no `partisan` and no district: the office summary is their one reader.
  const summaries = await loadOfficeSummaries(deps.db, {
    ids: [office, seat?.office ?? null, mapped].flatMap((each) => (each === null ? [] : [each.id])),
    viewerId: null,
    now,
    ctx: civicReadContextOf(deps),
  });
  // A seat that closed with its government is said with its day, whether or not the race that won it
  // is on file (D-1111); only a seat still held or a race for another office comes before it.
  const closed = closedSeatLine(closedSeats(detail, office), t);
  let subtitle = closed === '' ? '' : `<p class="os-hero__subtitle">${escapeHtml(closed)}</p>`;
  if (office !== null && closed === '') {
    const partisan = summaries.get(office.id)?.partisan ?? null;
    const named = personSubtitle(office, detail.party, partisan, t);
    // The mark stands beside the office here as it does in the app (D-1111).
    const words = termEndedIn(detail, office)
      ? t('profile:publicPage.subtitleTermEnded', { subtitle: named })
      : standing.status === 'term_ran'
        ? ranOutSubtitle(named, standing.ranTo ?? null, t)
        : named;
    subtitle = `<p class="os-hero__subtitle">${escapeHtml(words)}</p>`;
  }
  subtitle += electedLine(detail, now, t);
  // The days of a race stand only under the office of that race.
  const days = race === null ? null : candidacyTimeline(race);
  const filed =
    days === null || days.filed === null
      ? ''
      : `<p class="os-hero__subtitle">${escapeHtml(
          t('profile:timeline.filedOn', { date: formatDate(days.filed, 'en', 'medium') }),
        )}</p>`;
  const timeline =
    days === null
      ? ''
      : `${filed}<ol class="os-hero__timeline">${days.steps
          .map(({ status, day }) => `<li>${escapeHtml(timelineLine(status, day, t))}</li>`)
          .join('')}</ol>`;
  const domain = detail.website === null ? null : sourceDomain(detail.website);
  const link =
    detail.website === null || domain === null
      ? ''
      : `<p class="os-hero__link">${heroLink(detail.website, domain, null)}</p>`;
  const seatOffice =
    seat === null ? null : await seatOfficeOf(deps, summaries.get(seat.office.id), detail.id, now);
  const place = mapped === null ? undefined : summaries.get(mapped.id);
  const view = personView(
    {
      viewer,
      facts: personFactsOf(detail, seatOffice, false),
      place: place?.district.name ?? null,
      now,
      zone: seat?.timezone ?? null,
    },
    ctx,
  );
  // The page's summary, for whoever reads it without scripts, stands after the app's own first screen.
  const hero =
    '<div id="os-hero" class="os-hero os-hero--person">' +
    view +
    (figure?.html ?? '') +
    `<h1 class="os-hero__title">${escapeHtml(detail.name)}</h1>` +
    subtitle +
    wholePhotoFigure(detail, t) +
    link +
    timeline +
    '</div>';
  return publicPageResult({
    meta,
    appName: ctx.appName,
    hero,
    preloadSrc: figure?.src ?? null,
    data: buildPublicPageData({
      route: 'person',
      slug: detail.slug,
      data: detail,
      seat: seatOffice,
      place: place === undefined ? null : { slug: place.slug, name: place.district.name },
    }),
    structuredData: personStructuredData(detail, {
      url: meta.canonicalUrl,
      origin: ctx.origin,
      now,
    }),
    noindexHeader: false,
    heroCss: 'page',
  });
}
