import fs from "node:fs/promises";
import path from "node:path";
import {
  BuildTarget,
  BuildTargetSchema,
  DataStore,
  GearSlot,
  Rarity,
  RaritySchema,
  SeasonalGoal,
  SlotTarget,
  STANDARD_GEAR_SLOTS,
  StatTargets,
} from "@d4-mcp/shared";

function splitCsv(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseMetaPairs(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const seg of raw.split("|")) {
    const idx = seg.indexOf(":");
    if (idx <= 0) continue;
    const k = seg.slice(0, idx).trim().toLowerCase();
    const v = seg.slice(idx + 1).trim();
    if (k && v) out[k] = v;
  }
  return out;
}

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "goal"
  );
}

/**
 * Parses a Markdown build checklist into a Zod-validated BuildTarget.
 */
export function parseBuildTargetMarkdown(markdown: string): BuildTarget {
  const lines = markdown.split(/\r?\n/);
  let buildName = "Custom Diablo 4 Build";
  let buildClass = "Sorcerer";
  let priorityOrder: string[] = [];
  let currentSection = "";

  const slots: Partial<Record<GearSlot, SlotTarget>> = {};
  const seasonalGoals: SeasonalGoal[] = [];
  const statTargets: StatTargets = {};
  const notesLines: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith("# ") && buildName === "Custom Diablo 4 Build") {
      buildName = line.slice(2).trim();
      continue;
    }

    if (line.startsWith("## ")) {
      currentSection = line.slice(3).trim().toLowerCase();
      continue;
    }

    if (!currentSection) {
      const classMatch = line.match(/^(?:-\s*)?class\s*:\s*(.+)$/i);
      if (classMatch?.[1]) {
        buildClass = classMatch[1].trim();
        continue;
      }
      const priorityMatch = line.match(/^(?:-\s*)?priority(?:\s*order)?\s*:\s*(.+)$/i);
      if (priorityMatch?.[1]) {
        priorityOrder = splitCsv(priorityMatch[1]);
        continue;
      }
    }

    if (currentSection.includes("slot") || currentSection.includes("gear")) {
      if (!line.startsWith("- ")) continue;
      const content = line.slice(2).trim();
      const match = content.match(/^\*{0,2}([a-z0-9]+)\*{0,2}\s*:\s*(.+)$/i);
      if (!match) continue;
      const slotCandidate = match[1]!.toLowerCase() as GearSlot;
      if (!(STANDARD_GEAR_SLOTS as readonly string[]).includes(slotCandidate)) continue;

      const rest = match[2]!;
      const firstPipe = rest.indexOf("|");
      const itemName = (firstPipe >= 0 ? rest.slice(0, firstPipe) : rest).trim();
      const meta = firstPipe >= 0 ? parseMetaPairs(rest.slice(firstPipe + 1)) : {};

      const rarityParsed = RaritySchema.safeParse(meta.rarity);
      const rarity: Rarity = rarityParsed.success ? rarityParsed.data : "Legendary";

      slots[slotCandidate] = {
        name: itemName,
        rarity,
        minItemPower: Number.parseInt(meta.ip ?? meta.minip ?? "800", 10) || 800,
        requiredAffixes: splitCsv(meta.affixes ?? meta.required),
        preferredGreaterAffixes: splitCsv(meta.ga ?? meta.greater),
        requiredAspect: meta.aspect,
        minMasterworkLevel: Number.parseInt(meta.mw ?? meta.masterwork ?? "8", 10) || 8,
        requiredSeasonalModifiers: {},
        priority: Number.parseInt(meta.priority ?? "5", 10) || 5,
        notes: meta.notes,
      };
    } else if (currentSection.includes("seasonal")) {
      if (!line.startsWith("- ")) continue;
      const content = line.slice(2).trim();
      const firstPipe = content.indexOf("|");
      const desc = (firstPipe >= 0 ? content.slice(0, firstPipe) : content).trim();
      const meta = firstPipe >= 0 ? parseMetaPairs(content.slice(firstPipe + 1)) : {};

      seasonalGoals.push({
        id: meta.id ?? `goal-${slugify(desc).slice(0, 32)}`,
        description: desc,
        setTag: meta.set ?? meta.settag,
        containerId: meta.container ?? meta.containerid,
        itemName: meta.item,
        requiredCount: Number.parseInt(meta.count ?? "1", 10) || 1,
        minTier: Number.parseInt(meta.tier ?? "1", 10) || 1,
        priority: Number.parseInt(meta.priority ?? "4", 10) || 4,
      });
    } else if (currentSection.includes("stat")) {
      const m = line.replace(/^-\s*/, "").match(/^([a-zA-Z]+)\s*:\s*([0-9.]+)/);
      if (!m) continue;
      const key = m[1]!.toLowerCase();
      const val = Number.parseFloat(m[2]!);
      if (Number.isNaN(val)) continue;
      if (key === "armor") statTargets.armor = val;
      else if (key === "resistancesmin" || key === "resistances") statTargets.resistancesMin = val;
      else if (key === "cooldownreduction" || key === "cdr") statTargets.cooldownReduction = val;
      else if (key === "critchance") statTargets.critChance = val;
      else if (key === "critdamage") statTargets.critDamage = val;
      else if (key === "attackspeed") statTargets.attackSpeed = val;
    } else if (currentSection.includes("note")) {
      notesLines.push(line.replace(/^-\s*/, ""));
    }
  }

  return BuildTargetSchema.parse({
    buildName,
    class: buildClass,
    priorityOrder,
    slots,
    seasonalGoals,
    statTargets,
    notes: notesLines.join(" "),
  });
}

export async function importBuildTargetFromFile(
  store: DataStore,
  sourcePath: string,
  profileId?: string
): Promise<BuildTarget> {
  const resolved = path.resolve(sourcePath);
  const raw = await fs.readFile(resolved, "utf8");
  const ext = path.extname(resolved).toLowerCase();

  const target =
    ext === ".json"
      ? BuildTargetSchema.parse(JSON.parse(raw) as unknown)
      : parseBuildTargetMarkdown(raw);

  return store.writeBuildTarget(target, profileId);
}
