import { ChangelogEntry } from "@d4-mcp/shared";
import { FetchLike, extractPatchVersion } from "./blizzard-feed.js";

export const D4DATA_GITHUB_REPO = "DiabloTools/d4data";

export interface D4DataSyncResult {
  buildId?: string;
  detectedVersion?: string;
  latestCommitSha?: string;
  latestCommitDate?: string;
  changedDataFiles: string[];
  entries: ChangelogEntry[];
  warnings: string[];
}

interface GitHubCommitSummary {
  sha: string;
  commit: {
    message: string;
    author?: { date?: string };
    committer?: { date?: string };
  };
  html_url?: string;
}

interface GitHubCommitDetail extends GitHubCommitSummary {
  files?: Array<{
    filename: string;
    status: string;
  }>;
}

export async function syncD4DataMetadata(options?: {
  repo?: string;
  githubToken?: string;
  fetchImpl?: FetchLike;
}): Promise<D4DataSyncResult> {
  const fetchFn: FetchLike = options?.fetchImpl ?? fetch;
  const repo = options?.repo ?? D4DATA_GITHUB_REPO;
  const token = options?.githubToken ?? process.env.GITHUB_TOKEN;
  const warnings: string[] = [];

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "diablo4-mcp-sync/1.0",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const listUrl = `https://api.github.com/repos/${repo}/commits?per_page=5`;
    const listRes = await fetchFn(listUrl, { headers });
    if (!listRes.ok) {
      return {
        changedDataFiles: [],
        entries: [],
        warnings: [`GitHub API returned HTTP ${listRes.status} for ${repo}`],
      };
    }

    const commits = (await listRes.json()) as GitHubCommitSummary[];
    if (!Array.isArray(commits) || commits.length === 0) {
      return {
        changedDataFiles: [],
        entries: [],
        warnings: [`No commits returned from ${repo}`],
      };
    }

    const latest = commits[0]!;
    const shortSha = latest.sha.slice(0, 10);
    const commitMsg = latest.commit.message.split("\n")[0]?.trim() ?? "";
    const commitDate = (
      latest.commit.committer?.date ??
      latest.commit.author?.date ??
      new Date().toISOString()
    ).slice(0, 10);

    const detectedVersion = extractPatchVersion(commitMsg);
    const buildMatch = commitMsg.match(/\b(\d+\.\d+\.\d+\.\d+|\bbuild\s*\d+)\b/i);
    const buildId = buildMatch?.[1] ?? `d4data-${shortSha}`;

    let changedDataFiles: string[] = [];
    const detailUrl = `https://api.github.com/repos/${repo}/commits/${latest.sha}`;
    const detailRes = await fetchFn(detailUrl, { headers });
    if (detailRes.ok) {
      const detail = (await detailRes.json()) as GitHubCommitDetail;
      const files = detail.files ?? [];
      changedDataFiles = files
        .map((f) => `${f.status}:${f.filename}`)
        .filter((f) =>
          /(?:item|recipe|affix|unique|aspect|season|boss|loot|quest|tribute|charm|seal)/i.test(f)
        )
        .slice(0, 25);
    } else {
      warnings.push(`GitHub commit detail returned HTTP ${detailRes.status}`);
    }

    const entries: ChangelogEntry[] = [];
    if (changedDataFiles.length > 0 || commitMsg) {
      const summaryParts = [
        `d4data commit ${shortSha}: ${commitMsg || "game data update"}.`,
      ];
      if (changedDataFiles.length > 0) {
        summaryParts.push(
          `Relevant data file updates (${changedDataFiles.length}): ${changedDataFiles
            .slice(0, 6)
            .join(", ")}.`
        );
      }
      entries.push({
        patch: detectedVersion ?? buildId,
        date: commitDate,
        category: "Datamined Game Data (d4data)",
        classes: ["All"],
        title: `d4data Build ${buildId} Update`,
        summary: summaryParts.join(" "),
        keywords: [
          "d4data",
          "datamined",
          "build",
          buildId.toLowerCase(),
          ...(detectedVersion ? [detectedVersion] : []),
          ...changedDataFiles
            .slice(0, 4)
            .map((f) => f.split("/").pop()?.replace(/\.json$/i, "").toLowerCase() ?? "")
            .filter(Boolean),
        ],
        sourceType: "datamined",
        verificationStatus: "datamined",
        sourceName: "DiabloTools/d4data",
        sourceUrl: latest.html_url ?? `https://github.com/${repo}/commit/${latest.sha}`,
      });
    }

    return {
      buildId,
      detectedVersion,
      latestCommitSha: latest.sha,
      latestCommitDate: commitDate,
      changedDataFiles,
      entries,
      warnings,
    };
  } catch (err) {
    return {
      changedDataFiles: [],
      entries: [],
      warnings: [
        `Failed to query DiabloTools/d4data: ${err instanceof Error ? err.message : String(err)}`,
      ],
    };
  }
}
