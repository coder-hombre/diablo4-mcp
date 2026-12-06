import { ChangelogEntry } from "@d4-mcp/shared";
import {
  detectClasses,
  extractKeywords,
  extractPatchVersion,
  FetchLike,
  parseBlizzardFeedXml,
  parsePatchNotesHtml,
  stripHtml,
} from "./blizzard-feed.js";

export const WOWHEAD_D4_RSS_URL = "https://www.wowhead.com/diablo-4/news/rss/all";
export const GOOGLE_NEWS_D4_UNDOCUMENTED_RSS_URL =
  "https://news.google.com/rss/search?q=%22Diablo+4%22+(undocumented+OR+stealth+OR+%22not+in+patch+notes%22+OR+datamined+OR+secret+OR+hidden)+when:30d&hl=en-US&gl=US&ceid=US:en";
export const D4GUIDES_NEWS_URL = "https://d4guides.gg/en/news";

export interface CommunitySyncResult {
  entries: ChangelogEntry[];
  sourcesUsed: string[];
  warnings: string[];
}

const DIABLO4_SCOPE_REGEX =
  /\b(diablo\s*(?:4|iv)|d4|sanctuary|horadric|torment\s+[1-4]|lair\s+boss|kurast\s+undercity|infernal\s+hordes)\b/i;

const UNDOCUMENTED_OR_COMMUNITY_REGEX =
  /\b(undocumented|stealth|shadow\s*nerf|shadow\s*buff|hidden|secret|psa|not\s+in\s+(?:the\s+)?patch\s*notes|bug|bugged|broken|hotfix|datamined|datamine|drop\s*rate|loot\s*table|nerf|buff|exploit|disabled|re-enabled|discovered|players\s+found|community\s+found)\b/i;

const DATAMINE_REGEX = /\b(datamine|datamined|datamining|ptr\s+files|string\s+dump)\b/i;

const VERIFIED_SIGNAL_REGEX =
  /\b(confirmed|tested|proof|sample\s+size|data\s+from|100\s+runs|verified|blizzard\s+confirmed|dev\s+confirmed|blue\s+post)\b/i;

export function parseNewsRssToCommunityEntries(
  xml: string,
  options: {
    sourceName: string;
    fallbackPatch: string;
    requireDiablo4Scope: boolean;
    defaultVerification: "community_verified" | "community_reported";
    maxItems?: number;
  }
): ChangelogEntry[] {
  const items = parseBlizzardFeedXml(xml);
  const entries: ChangelogEntry[] = [];

  for (const item of items) {
    const cleanDesc = stripHtml(item.description);
    const combined = `${item.title} ${cleanDesc} ${item.link}`;

    if (options.requireDiablo4Scope && !DIABLO4_SCOPE_REGEX.test(combined)) {
      continue;
    }
    if (!UNDOCUMENTED_OR_COMMUNITY_REGEX.test(combined)) {
      continue;
    }

    const isDatamined = DATAMINE_REGEX.test(combined);
    const summary = (cleanDesc || item.title).slice(0, 320);
    const patch = extractPatchVersion(combined) ?? options.fallbackPatch;
    const parsedDate = item.pubDate ? new Date(item.pubDate) : new Date();
    const date = Number.isNaN(parsedDate.getTime())
      ? new Date().toISOString().slice(0, 10)
      : parsedDate.toISOString().slice(0, 10);

    const verificationStatus = isDatamined
      ? "datamined"
      : VERIFIED_SIGNAL_REGEX.test(combined)
        ? "community_verified"
        : options.defaultVerification;

    entries.push({
      patch,
      date,
      category: isDatamined
        ? "Datamined Findings"
        : "Community & Undocumented Changes",
      classes: detectClasses(combined),
      title: item.title.slice(0, 160),
      summary,
      keywords: Array.from(
        new Set([
          ...(isDatamined ? ["datamined"] : ["undocumented", "community"]),
          ...extractKeywords(item.title, summary, "community"),
        ])
      ).slice(0, 10),
      sourceType: isDatamined ? "datamined" : "community_undocumented",
      verificationStatus,
      sourceName: options.sourceName,
      sourceUrl: item.link,
    });
  }

  return entries.slice(0, options.maxItems ?? 10);
}

export function parseD4GuidesNewsToCommunityEntries(
  html: string,
  fallbackPatch: string,
  sourceUrl = D4GUIDES_NEWS_URL
): ChangelogEntry[] {
  const parsed = parsePatchNotesHtml(html, {
    fallbackTitle: "d4guides Community News",
    sourceUrl,
    sourceName: "d4guides.gg (Community News)",
  });

  return parsed.entries
    .filter((entry) => {
      const combined = `${entry.title} ${entry.summary}`;
      return UNDOCUMENTED_OR_COMMUNITY_REGEX.test(combined);
    })
    .map((entry) => {
      const combined = `${entry.title} ${entry.summary}`;
      const isDatamined = DATAMINE_REGEX.test(combined);
      return {
        ...entry,
        patch: entry.patch === "latest" ? fallbackPatch : entry.patch,
        category: isDatamined
          ? "Datamined Findings"
          : "Community & Undocumented Changes",
        sourceType: isDatamined ? ("datamined" as const) : ("community_undocumented" as const),
        verificationStatus: isDatamined
          ? ("datamined" as const)
          : VERIFIED_SIGNAL_REGEX.test(combined)
            ? ("community_verified" as const)
            : ("community_reported" as const),
        sourceName: "d4guides.gg (Community News)",
      };
    })
    .slice(0, 8);
}

export async function syncCommunityUndocumentedChanges(options?: {
  fallbackPatch?: string;
  wowheadUrl?: string;
  googleNewsUrl?: string;
  d4GuidesNewsUrl?: string;
  fetchImpl?: FetchLike;
}): Promise<CommunitySyncResult> {
  const fetchFn: FetchLike = options?.fetchImpl ?? fetch;
  const fallbackPatch = options?.fallbackPatch ?? "latest";
  const wowheadUrl = options?.wowheadUrl ?? WOWHEAD_D4_RSS_URL;
  const googleNewsUrl = options?.googleNewsUrl ?? GOOGLE_NEWS_D4_UNDOCUMENTED_RSS_URL;
  const d4GuidesNewsUrl = options?.d4GuidesNewsUrl ?? D4GUIDES_NEWS_URL;

  const entries: ChangelogEntry[] = [];
  const sourcesUsed: string[] = [];
  const warnings: string[] = [];

  const rssFeeds: Array<{
    url: string;
    label: string;
    sourceName: string;
    requireDiablo4Scope: boolean;
    defaultVerification: "community_verified" | "community_reported";
    maxItems: number;
  }> = [
    {
      url: wowheadUrl,
      label: "Wowhead Diablo 4 RSS",
      sourceName: "Wowhead Diablo 4",
      requireDiablo4Scope: true,
      defaultVerification: "community_verified",
      maxItems: 10,
    },
    {
      url: googleNewsUrl,
      label: "Google News Diablo 4 Community RSS",
      sourceName: "Community News Aggregator",
      requireDiablo4Scope: true,
      defaultVerification: "community_reported",
      maxItems: 10,
    },
  ];

  for (const feed of rssFeeds) {
    try {
      const res = await fetchFn(feed.url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) diablo4-mcp-sync/1.0",
          Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9",
        },
      });
      if (!res.ok) {
        warnings.push(`${feed.label} returned HTTP ${res.status}`);
        continue;
      }
      const xml = await res.text();
      sourcesUsed.push(feed.url);
      entries.push(
        ...parseNewsRssToCommunityEntries(xml, {
          sourceName: feed.sourceName,
          fallbackPatch,
          requireDiablo4Scope: feed.requireDiablo4Scope,
          defaultVerification: feed.defaultVerification,
          maxItems: feed.maxItems,
        })
      );
    } catch (err) {
      warnings.push(
        `${feed.label} unavailable: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  // d4guides.gg community news (catches unlisted mechanics, hotfixes, and PTR/community discoveries)
  try {
    const res = await fetchFn(d4GuidesNewsUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) diablo4-mcp-sync/1.0",
      },
    });
    if (!res.ok) {
      warnings.push(`d4guides.gg community news returned HTTP ${res.status}`);
    } else {
      const html = await res.text();
      sourcesUsed.push(d4GuidesNewsUrl);
      entries.push(
        ...parseD4GuidesNewsToCommunityEntries(html, fallbackPatch, d4GuidesNewsUrl)
      );
    }
  } catch (err) {
    warnings.push(
      `d4guides.gg community news unavailable: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  return {
    entries,
    sourcesUsed,
    warnings,
  };
}
