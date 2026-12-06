import { ChangelogEntry } from "@d4-mcp/shared";

export const BLIZZARD_D4_FEED_URL = "https://news.blizzard.com/en-us/feed/diablo-4";
export const D4GUIDES_PATCH_NOTES_URL = "https://d4guides.gg/en/patch-notes";

export type FetchLike = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;

export interface PatchNotesSyncResult {
  latestVersion?: string;
  entries: ChangelogEntry[];
  sourcesUsed: string[];
  warnings: string[];
}

const KNOWN_CLASSES = [
  "Barbarian",
  "Druid",
  "Necromancer",
  "Rogue",
  "Sorcerer",
  "Spiritborn",
  "Paladin",
  "Warlock",
];

export function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&rsquo;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .trim();
}

export function extractPatchVersion(text: string): string | undefined {
  const match =
    text.match(/\b(?:patch|version|update)\s+(\d+\.\d+(?:\.\d+)?[a-z]?)\b/i) ??
    text.match(/\b(\d+\.\d+\.\d+[a-z]?)\b/);
  return match?.[1];
}

export function detectClasses(text: string): string[] {
  const lower = text.toLowerCase();
  const matched = KNOWN_CLASSES.filter((cls) => lower.includes(cls.toLowerCase()));
  return matched.length > 0 ? matched : ["All"];
}

export function extractKeywords(title: string, summary: string, category: string): string[] {
  const stopWords = new Set([
    "the",
    "and",
    "for",
    "with",
    "that",
    "this",
    "from",
    "have",
    "been",
    "now",
    "will",
    "into",
    "more",
    "when",
    "your",
    "their",
    "fixed",
    "issue",
    "where",
    "could",
    "notes",
    "patch",
  ]);
  const tokens = `${category} ${title} ${summary}`
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stopWords.has(w));
  return Array.from(new Set(tokens)).slice(0, 10);
}

interface FeedItem {
  title: string;
  link: string;
  pubDate: string;
  description: string;
}

export function parseBlizzardFeedXml(xml: string): FeedItem[] {
  const items: FeedItem[] = [];
  const itemMatches = xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi);
  for (const match of itemMatches) {
    const block = match[1] ?? "";
    const title = decodeXmlEntities(block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
    const link = decodeXmlEntities(block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)?.[1] ?? "");
    const pubDate = decodeXmlEntities(
      block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1] ?? ""
    );
    const description = decodeXmlEntities(
      block.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i)?.[1] ?? ""
    );
    if (title && link) {
      items.push({ title, link, pubDate, description });
    }
  }

  // Fallback for Atom <entry> feeds
  if (items.length === 0) {
    const entryMatches = xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi);
    for (const match of entryMatches) {
      const block = match[1] ?? "";
      const title = decodeXmlEntities(
        block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? ""
      );
      const link = decodeXmlEntities(
        block.match(/<link\b[^>]*href=["']([^"']+)["']/i)?.[1] ?? ""
      );
      const pubDate = decodeXmlEntities(
        block.match(/<(?:updated|published)\b[^>]*>([\s\S]*?)<\/(?:updated|published)>/i)?.[1] ??
          ""
      );
      const description = decodeXmlEntities(
        block.match(/<(?:summary|content)\b[^>]*>([\s\S]*?)<\/(?:summary|content)>/i)?.[1] ?? ""
      );
      if (title && link) {
        items.push({ title, link, pubDate, description });
      }
    }
  }

  return items;
}

function normalizeIsoDate(rawDate: string): string {
  if (!rawDate) return new Date().toISOString().slice(0, 10);
  const parsed = new Date(rawDate);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

export function parsePatchNotesHtml(
  html: string,
  meta: { fallbackTitle: string; pubDate?: string; sourceUrl: string; sourceName?: string }
): { version?: string; entries: ChangelogEntry[] } {
  const fullPlainText = stripHtml(html);
  const version =
    extractPatchVersion(meta.fallbackTitle) ??
    extractPatchVersion(fullPlainText.slice(0, 1500)) ??
    "latest";
  const date = normalizeIsoDate(meta.pubDate ?? "");
  const sourceName = meta.sourceName ?? "Blizzard Official";
  const entries: ChangelogEntry[] = [];

  // Split by h2/h3 headings to capture structured sections
  const sectionRegex = /<(h2|h3)\b[^>]*>([\s\S]*?)<\/\1>([\s\S]*?)(?=<(?:h2|h3)\b|$)/gi;
  for (const match of html.matchAll(sectionRegex)) {
    const heading = stripHtml(match[2] ?? "");
    const bodyHtml = match[3] ?? "";
    if (!heading || heading.length > 120) continue;

    const bullets: string[] = [];
    for (const li of bodyHtml.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)) {
      const text = stripHtml(li[1] ?? "");
      if (text.length >= 12) bullets.push(text);
    }

    if (bullets.length > 0) {
      // Group concise bullets per section (cap at 5 entries per section to keep JSON compact)
      for (const bullet of bullets.slice(0, 5)) {
        const splitIdx = bullet.indexOf(":");
        const title =
          splitIdx > 4 && splitIdx < 70
            ? bullet.slice(0, splitIdx).trim()
            : `${heading}: ${bullet.slice(0, 64).trim()}${bullet.length > 64 ? "..." : ""}`;
        const summary = bullet.slice(0, 320);
        const entryPatch =
          extractPatchVersion(heading) ?? extractPatchVersion(bullet) ?? version;
        const classes = detectClasses(`${heading} ${bullet}`);
        entries.push({
          patch: entryPatch,
          date,
          category: heading,
          classes,
          title,
          summary,
          keywords: extractKeywords(title, summary, heading),
          sourceType: "official_patch_notes",
          verificationStatus: "official",
          sourceName,
          sourceUrl: meta.sourceUrl,
        });
      }
    } else {
      const paragraphText = stripHtml(bodyHtml);
      if (paragraphText.length >= 25) {
        const summary = paragraphText.slice(0, 320);
        const entryPatch =
          extractPatchVersion(heading) ?? extractPatchVersion(summary) ?? version;
        entries.push({
          patch: entryPatch,
          date,
          category: heading,
          classes: detectClasses(`${heading} ${summary}`),
          title: heading,
          summary,
          keywords: extractKeywords(heading, summary, heading),
          sourceType: "official_patch_notes",
          verificationStatus: "official",
          sourceName,
          sourceUrl: meta.sourceUrl,
        });
      }
    }
  }

  // Fallback if article had no recognizable h2/h3 sections
  if (entries.length === 0 && fullPlainText.length > 20) {
    const summary = fullPlainText.slice(0, 320);
    entries.push({
      patch: version,
      date,
      category: "Patch Notes",
      classes: detectClasses(`${meta.fallbackTitle} ${summary}`),
      title: meta.fallbackTitle,
      summary,
      keywords: extractKeywords(meta.fallbackTitle, summary, "Patch Notes"),
      sourceType: "official_patch_notes",
      verificationStatus: "official",
      sourceName,
      sourceUrl: meta.sourceUrl,
    });
  }

  return {
    version: version === "latest" ? undefined : version,
    entries: entries.slice(0, 30),
  };
}

export function parseD4GuidesSummaryHtml(
  html: string,
  sourceUrl = D4GUIDES_PATCH_NOTES_URL
): { version?: string; entries: ChangelogEntry[] } {
  const parsed = parsePatchNotesHtml(html, {
    fallbackTitle: "Diablo IV Patch Notes Summary",
    sourceUrl,
    sourceName: "d4guides.gg (Patch Summary)",
  });
  return parsed;
}

export async function syncBlizzardPatchNotes(options?: {
  feedUrl?: string;
  secondaryUrl?: string;
  fetchImpl?: FetchLike;
  includeSecondary?: boolean;
}): Promise<PatchNotesSyncResult> {
  const fetchFn: FetchLike = options?.fetchImpl ?? fetch;
  const feedUrl = options?.feedUrl ?? BLIZZARD_D4_FEED_URL;
  const secondaryUrl = options?.secondaryUrl ?? D4GUIDES_PATCH_NOTES_URL;
  const includeSecondary = options?.includeSecondary ?? true;

  const entries: ChangelogEntry[] = [];
  const sourcesUsed: string[] = [];
  const warnings: string[] = [];
  let latestVersion: string | undefined;

  try {
    const feedRes = await fetchFn(feedUrl, {
      headers: { "User-Agent": "diablo4-mcp-sync/1.0" },
    });
    if (!feedRes.ok) {
      warnings.push(`Blizzard feed returned HTTP ${feedRes.status}`);
    } else {
      const feedXml = await feedRes.text();
      sourcesUsed.push(feedUrl);
      const feedItems = parseBlizzardFeedXml(feedXml);
      const patchItems = feedItems.filter((item) =>
        /patch\s*notes|hotfix|update\s+\d+\.\d+/i.test(`${item.title} ${item.link}`)
      );

      if (patchItems.length === 0) {
        warnings.push("No patch notes articles found in Blizzard Diablo 4 feed.");
      } else {
        for (const item of patchItems.slice(0, 2)) {
          try {
            const articleRes = await fetchFn(item.link, {
              headers: { "User-Agent": "diablo4-mcp-sync/1.0" },
            });
            if (!articleRes.ok) {
              warnings.push(`Failed fetching patch article ${item.link} (HTTP ${articleRes.status})`);
              // Fall back to RSS description
              const fallbackVersion = extractPatchVersion(`${item.title} ${item.description}`);
              if (fallbackVersion && !latestVersion) latestVersion = fallbackVersion;
              if (item.description) {
                const summary = stripHtml(item.description).slice(0, 320);
                entries.push({
                  patch: fallbackVersion ?? "latest",
                  date: normalizeIsoDate(item.pubDate),
                  category: "Patch Notes",
                  classes: detectClasses(`${item.title} ${summary}`),
                  title: item.title,
                  summary,
                  keywords: extractKeywords(item.title, summary, "Patch Notes"),
                  sourceType: "official_patch_notes",
                  verificationStatus: "official",
                  sourceName: "Blizzard Official",
                  sourceUrl: item.link,
                });
              }
              continue;
            }
            const articleHtml = await articleRes.text();
            const parsed = parsePatchNotesHtml(articleHtml, {
              fallbackTitle: item.title,
              pubDate: item.pubDate,
              sourceUrl: item.link,
            });
            if (parsed.version && !latestVersion) {
              latestVersion = parsed.version;
            }
            entries.push(...parsed.entries);
          } catch (err) {
            warnings.push(
              `Error fetching patch article ${item.link}: ${err instanceof Error ? err.message : String(err)}`
            );
          }
        }
      }
    }
  } catch (err) {
    warnings.push(
      `Failed to fetch Blizzard feed: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  if (includeSecondary) {
    try {
      const secRes = await fetchFn(secondaryUrl, {
        headers: { "User-Agent": "diablo4-mcp-sync/1.0" },
      });
      if (!secRes.ok) {
        warnings.push(`Secondary source ${secondaryUrl} returned HTTP ${secRes.status}`);
      } else {
        const html = await secRes.text();
        sourcesUsed.push(secondaryUrl);
        const parsed = parseD4GuidesSummaryHtml(html, secondaryUrl);
        if (!latestVersion && parsed.version) {
          latestVersion = parsed.version;
        }
        entries.push(...parsed.entries.slice(0, 10));
      }
    } catch (err) {
      warnings.push(
        `Secondary source ${secondaryUrl} unavailable: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  return {
    latestVersion,
    entries,
    sourcesUsed,
    warnings,
  };
}
