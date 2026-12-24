// Deterministic HTML DOM segmenter, CMS family detector, and news/blog page filter for
// governing-body board pages. Pure TypeScript using cheerio's HTML5 tree; never stores emails,
// phone numbers, or street addresses.
import { load } from 'cheerio';

export type DomRegion = 'nav' | 'foot' | 'side' | 'main';

export type HeadingTag = 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';

export type SectionHeading = {
  readonly level: number;
  readonly text: string;
};

export type DomSegment = {
  /** Collapsed visible text of this DOM segment. */
  readonly text: string;
  /** 1-level block path + innermost inline tag (`tag.cls|inline`). */
  readonly s1: string;
  /** 2-level block path + innermost inline tag. */
  readonly s2: string;
  /** 3-level block path + innermost inline tag. */
  readonly s3: string;
  /** Nearest preceding heading text (or parent heading when this segment itself is a heading). */
  readonly heading: string;
  /** Enclosing section heading stack (outermost to innermost) for heading-scoped filtering. */
  readonly sectionHeadings: readonly SectionHeading[];
  /** Heading tag when this segment sits inside h1..h6, else null. */
  readonly headingTag: HeadingTag | null;
  /** Structural page region (`nav`, `foot`, `side`, `main`). */
  readonly region: DomRegion;
  /** Innermost inline wrapper tag name, or empty string. */
  readonly inlineTag: string;
  /** Innermost block tag name, or empty string. */
  readonly blockTag: string;
  /** Ancestor element sequence IDs from root to leaf. */
  readonly parentIds: readonly number[];
  /** 1-based table row counter when inside a `<tr>`, else 0. */
  readonly tableRow: number;
  /** Boolean signal that a mailto link precedes/wraps this segment (address is never stored). */
  readonly hasMailto: boolean;
  /** Boolean signal that an image immediately precedes this segment. */
  readonly hasImage: boolean;
};

export type BoardCmsFamily =
  | 'CivicPlus'
  | 'Revize'
  | 'Municode/Drupal'
  | 'Wix'
  | 'Squarespace'
  | 'GovOffice'
  | 'Granicus'
  | 'Streamline'
  | 'EvoGov'
  | 'Weebly'
  | 'Duda'
  | 'WordPress'
  | 'other';

export type ParsedDomDocument = {
  readonly title: string;
  readonly segments: readonly DomSegment[];
  readonly cmsFamily: BoardCmsFamily;
};

export type NewsPageCheck = {
  readonly isNewsOrBlog: boolean;
  readonly reason: string | null;
};

const VOID_TAGS: ReadonlySet<string> = new Set([
  'br',
  'img',
  'input',
  'meta',
  'link',
  'hr',
  'source',
  'area',
  'base',
  'col',
  'embed',
  'param',
  'track',
  'wbr',
]);

const SKIP_TAGS: ReadonlySet<string> = new Set([
  'script',
  'style',
  'noscript',
  'svg',
  'template',
  'select',
  'option',
  'iframe',
]);

const INLINE_TAGS: ReadonlySet<string> = new Set([
  'a',
  'span',
  'strong',
  'b',
  'em',
  'i',
  'font',
  'u',
  'small',
  'sup',
  'sub',
  'label',
  'mark',
  'abbr',
  'time',
]);

const HEADING_LEVELS: Readonly<
  Record<string, { readonly tag: HeadingTag; readonly level: number }>
> = Object.freeze({
  h1: { tag: 'h1', level: 1 },
  h2: { tag: 'h2', level: 2 },
  h3: { tag: 'h3', level: 3 },
  h4: { tag: 'h4', level: 4 },
  h5: { tag: 'h5', level: 5 },
  h6: { tag: 'h6', level: 6 },
});

const NAV_CLASS_RE = /(?:^|[.\-_])(?:nav|menu|navbar|megamenu|breadcrumb)/;
const ZERO_WIDTH_OR_SPACE_RE = /[\s\u200b\ufeff]+/g;
const HAS_LETTER_RE = /[A-Za-z]/;

const BOARD_CMS_FAMILIES: readonly { readonly family: BoardCmsFamily; readonly pattern: RegExp }[] =
  [
    {
      family: 'CivicPlus',
      pattern: /civicplus|\/CivicAlerts\.aspx|\/Archive\.aspx\?|\/DocumentCenter\//i,
    },
    { family: 'Revize', pattern: /revize/i },
    {
      family: 'Municode/Drupal',
      pattern: /municodeweb|aha-consulting|\/sites\/default\/files|drupal/i,
    },
    { family: 'Wix', pattern: /wixstatic|wix\.com/i },
    { family: 'Squarespace', pattern: /squarespace/i },
    { family: 'GovOffice', pattern: /govoffice|catalis/i },
    { family: 'Granicus', pattern: /granicus|vision-internet|govaccess/i },
    { family: 'Streamline', pattern: /getstreamline|streamline/i },
    { family: 'EvoGov', pattern: /evogov|evo\.gov|evocloud/i },
    { family: 'Weebly', pattern: /weebly/i },
    { family: 'Duda', pattern: /dudamobile|multiscreensite|irp\.cdn/i },
    { family: 'WordPress', pattern: /wp-content|wp-includes|wp-json/i },
  ];

type StackFrame = {
  readonly tag: string;
  readonly cls: string;
  readonly id: number;
};

type WalkNode = {
  readonly type: string;
  readonly data?: string;
  readonly name?: string;
  readonly attribs?: Readonly<Record<string, string>>;
  readonly children?: readonly WalkNode[];
};

function isElementNode(node: WalkNode): node is WalkNode & {
  readonly name: string;
  readonly attribs: Readonly<Record<string, string>>;
  readonly children: readonly WalkNode[];
} {
  return (
    (node.type === 'tag' || node.type === 'script' || node.type === 'style') &&
    node.name !== undefined
  );
}

/** Normalizes CSS class attributes into up to 3 sorted, digit-generalized tokens. */
export function normalizeClassSignature(classAttr: string | undefined): string {
  if (!classAttr) return '';
  const tokens = classAttr
    .toLowerCase()
    .split(/\s+/)
    .filter((token) => token.length > 0)
    .map((token) => token.replace(/\d+/g, '#'))
    .filter((token) => {
      if (token.length >= 40) return false;
      let hashes = 0;
      for (const ch of token) {
        if (ch === '#') hashes += 1;
      }
      return hashes < 2;
    });
  const unique = [...new Set(tokens)].sort();
  return unique.slice(0, 3).join('.');
}

function classifyRegion(frames: readonly StackFrame[]): DomRegion {
  if (frames.some((frame) => frame.tag === 'nav' || NAV_CLASS_RE.test(frame.cls))) {
    return 'nav';
  }
  if (frames.some((frame) => frame.tag === 'footer' || frame.cls.includes('footer'))) {
    return 'foot';
  }
  if (frames.some((frame) => frame.tag === 'aside' || frame.cls.includes('sidebar'))) {
    return 'side';
  }
  return 'main';
}

function buildPathSignature(
  blocks: readonly StackFrame[],
  depth: number,
  inlineTag: string,
): string {
  const slice = blocks.slice(-depth);
  const blockPath = slice.map((frame) => `${frame.tag}.${frame.cls}`).join('>');
  return `${blockPath}|${inlineTag}`;
}

/** Detects the CMS family label matching the learned structural path table. */
export function detectBoardCmsFamily(html: string): BoardCmsFamily {
  for (const entry of BOARD_CMS_FAMILIES) {
    if (entry.pattern.test(html)) {
      return entry.family;
    }
  }
  return 'other';
}

/**
 * Parses an HTML document into ordered visible text segments annotated with structural DOM
 * signatures (`s1`, `s2`, `s3`), heading context, region flags, and table row identifiers.
 */
export function parseBoardDom(html: string): ParsedDomDocument {
  const $ = load(html);
  const root = $.root().get(0) as unknown as WalkNode | undefined;

  const segments: DomSegment[] = [];
  const stack: StackFrame[] = [];
  const headingOutline: SectionHeading[] = [];

  let title = '';
  let inTitle = false;
  let buffer = '';
  let bufferAt: StackFrame[] | null = null;
  let nodeSeq = 0;
  let tableRow = 0;
  let currentHeading = '';
  let previousHeading = '';
  let hasMailto = false;
  let hasImage = false;

  const flush = (): void => {
    const cleaned = buffer.replace(ZERO_WIDTH_OR_SPACE_RE, ' ').trim();
    if (cleaned.length > 0 && HAS_LETTER_RE.test(cleaned)) {
      const at = bufferAt ?? [...stack];
      const blocks = at.filter((frame) => !INLINE_TAGS.has(frame.tag));
      const inlines = at.filter((frame) => INLINE_TAGS.has(frame.tag));
      const inTableRow = at.some((frame) => frame.tag === 'tr');

      let headingTag: HeadingTag | null = null;
      let headingLevel: number | null = null;
      for (let idx = at.length - 1; idx >= 0; idx -= 1) {
        const frame = at[idx];
        if (frame === undefined) continue;
        const info = HEADING_LEVELS[frame.tag];
        if (info !== undefined) {
          headingTag = info.tag;
          headingLevel = info.level;
          break;
        }
      }

      const inlineTag = inlines.at(-1)?.tag ?? '';
      const blockTag = blocks.at(-1)?.tag ?? '';
      const region = classifyRegion(at);
      const sectionHeadings =
        headingLevel === null
          ? [...headingOutline]
          : headingOutline.filter((entry) => entry.level < headingLevel);

      segments.push({
        text: cleaned,
        s1: buildPathSignature(blocks, 1, inlineTag),
        s2: buildPathSignature(blocks, 2, inlineTag),
        s3: buildPathSignature(blocks, 3, inlineTag),
        heading: headingTag === null ? currentHeading : previousHeading,
        sectionHeadings,
        headingTag,
        region,
        inlineTag,
        blockTag,
        parentIds: at.map((frame) => frame.id),
        tableRow: inTableRow ? tableRow : 0,
        hasMailto,
        hasImage,
      });
      hasMailto = false;
      hasImage = false;
    }
    buffer = '';
    bufferAt = null;
  };

  const walk = (node: WalkNode): void => {
    if (node.type === 'root') {
      for (const child of node.children ?? []) {
        walk(child);
      }
      return;
    }
    if (node.type === 'text') {
      const data = node.data ?? '';
      if (inTitle) {
        title += data;
        return;
      }
      if (data.trim().length > 0 && buffer.trim().length === 0) {
        bufferAt = [...stack];
      }
      buffer += data;
      return;
    }
    if (!isElementNode(node)) {
      return;
    }

    const tag = node.name.toLowerCase();
    if (SKIP_TAGS.has(tag)) {
      return;
    }
    if (tag === 'title' && title.length === 0) {
      inTitle = true;
      for (const child of node.children) {
        walk(child);
      }
      inTitle = false;
      return;
    }
    if (tag === 'img') {
      hasImage = true;
      return;
    }
    if (tag === 'a') {
      const href = node.attribs.href ?? '';
      if (href.toLowerCase().includes('mailto:')) {
        hasMailto = true;
      }
    }
    if (VOID_TAGS.has(tag)) {
      if (tag === 'br' || tag === 'hr') {
        flush();
      }
      return;
    }

    const isInline = INLINE_TAGS.has(tag);
    if (!isInline) {
      flush();
    }
    if (tag === 'tr') {
      tableRow += 1;
    }

    nodeSeq += 1;
    const headingInfo = HEADING_LEVELS[tag];
    let headingStart = segments.length;
    if (headingInfo !== undefined) {
      previousHeading = currentHeading;
      headingStart = segments.length;
    }

    stack.push({
      tag,
      cls: normalizeClassSignature(node.attribs.class),
      id: nodeSeq,
    });
    if (stack.length > 200) {
      stack.splice(0, stack.length - 200);
    }

    for (const child of node.children) {
      walk(child);
    }

    if (!isInline) {
      flush();
    }
    if (headingInfo !== undefined) {
      const headingText = segments
        .slice(headingStart)
        .map((segment) => segment.text)
        .join(' ')
        .slice(0, 200)
        .trim();
      currentHeading = headingText;
      if (headingText.length > 0) {
        while (
          headingOutline.length > 0 &&
          (headingOutline.at(-1)?.level ?? 0) >= headingInfo.level
        ) {
          headingOutline.pop();
        }
        headingOutline.push({ level: headingInfo.level, text: headingText });
      }
    }

    stack.pop();
  };

  if (root !== undefined) {
    walk(root);
  }
  flush();

  return {
    title: title.replace(ZERO_WIDTH_OR_SPACE_RE, ' ').trim(),
    segments,
    cmsFamily: detectBoardCmsFamily(html),
  };
}

const NEWS_URL_RE =
  /(?:^|\/)(?:news|blog|press-?releases?|media-?releases?|announcements?|civicalerts(?:\.aspx)?|alerts|articles?|stories|posts?|newsletter|updates|minutes|agendas?)(?:\/|\.aspx|\?|$)|\/20[12]\d\/(?:0[1-9]|1[0-2])\/[^/]+/i;

const NEWS_TITLE_RE =
  /\b(?:press release|news release|for immediate release|breaking news|election results|unofficial results|certified results|meeting minutes|blog post|newsletter)\b/i;

const NEWS_META_ARTICLE_RE =
  /<meta[^>]+(?:property=["']og:type["'][^>]+content=["']article["']|content=["']article["'][^>]+property=["']og:type["'])/i;

const NEWS_JSONLD_RE = /"@type"\s*:\s*"(?:NewsArticle|BlogPosting|Article|ReportageNewsArticle)"/i;

const NEWS_BYLINE_RE =
  /\b(?:for immediate release|press release|media contact|posted on\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2},?\s+20\d\d|published\s+(?:on\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2},?\s+20\d\d|by\s+[A-Z][a-z]+\s+[A-Z][a-z]+\s*[|·\-–]\s*(?:staff|reporter|editor|correspondent))\b/i;

const BOARD_URL_ALLOW_RE =
  /(?:city-?council|town-?council|village-?council|borough-?council|county-?(?:board|commission|council|supervisors)|board-?of-?(?:trustees|commissioners|supervisors|selectmen|aldermen|education|directors)|school-?board|select-?board|elected-?officials|governing-?body|council-?members?|board-?members?|commissioners|trustees|aldermen|supervisors)/i;

/**
 * Rejects news articles, press releases, blog posts, and election-result writeups that frequently
 * mention winners in prose and should never be read as standing board rosters.
 */
export function detectNewsOrBlogPage(
  url: string,
  html: string,
  title: string,
  segments: readonly DomSegment[],
): NewsPageCheck {
  let pathname = url;
  try {
    const parsed = new URL(url);
    pathname = `${parsed.pathname}${parsed.search}`;
  } catch {
    pathname = url;
  }

  if (NEWS_URL_RE.test(pathname)) {
    return { isNewsOrBlog: true, reason: 'news_or_blog_url' };
  }
  if (NEWS_TITLE_RE.test(title)) {
    return { isNewsOrBlog: true, reason: 'news_or_press_release_title' };
  }
  if (NEWS_JSONLD_RE.test(html)) {
    return { isNewsOrBlog: true, reason: 'news_article_structured_data' };
  }

  const mainSegments = segments.filter((segment) => segment.region === 'main');
  const firstMainText = mainSegments
    .slice(0, 12)
    .map((segment) => segment.text)
    .join(' ');
  if (NEWS_BYLINE_RE.test(firstMainText)) {
    return { isNewsOrBlog: true, reason: 'press_release_or_byline_marker' };
  }

  // `og:type=article` is occasionally set by CMS templates on real roster pages; only reject
  // when the URL does not look like a standing board roster AND the page reads like prose.
  if (NEWS_META_ARTICLE_RE.test(html) && !BOARD_URL_ALLOW_RE.test(pathname)) {
    const longParagraphs = mainSegments.filter(
      (segment) => segment.blockTag === 'p' && segment.text.length >= 160,
    ).length;
    if (longParagraphs >= 2) {
      return { isNewsOrBlog: true, reason: 'article_meta_with_prose' };
    }
  }

  return { isNewsOrBlog: false, reason: null };
}
