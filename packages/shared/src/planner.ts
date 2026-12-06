import {
  BossLootTable,
  BuildTarget,
  Changelog,
  ChangelogEntry,
  CharacterState,
  CraftingRecipe,
  FarmActivity,
  GearSlot,
  SeasonFarms,
  SeasonalPassive,
  STANDARD_GEAR_SLOTS,
} from "./schemas/index.js";

export type PlanFocus = "all" | "gear" | "seasonal" | "keys" | "bossing";

export interface GearGap {
  slot: GearSlot;
  currentName: string;
  currentRarity: string;
  currentItemPower: number;
  targetName: string;
  targetRarity: string;
  targetMinItemPower: number;
  missingTargetItem: boolean;
  itemPowerDeficit: number;
  missingAffixes: string[];
  missingGreaterAffixes: string[];
  missingAspect?: string;
  masterworkDeficit: number;
  missingSeasonalModifiers: string[];
  impactScore: number;
  reasons: string[];
}

export interface SeasonalGap {
  goalId: string;
  description: string;
  currentCount: number;
  requiredCount: number;
  minTier: number;
  remaining: number;
  setTag?: string;
  containerId?: string;
  impactScore: number;
}

export interface StatGap {
  stat: string;
  current: number;
  target: number;
  deficit: number;
}

export interface GapAnalysis {
  gearGaps: GearGap[];
  lockedSlots: GearSlot[];
  seasonalGaps: SeasonalGap[];
  statGaps: StatGap[];
  summary: {
    totalGearGaps: number;
    missingKeyUniquesOrMythics: number;
    totalSeasonalGaps: number;
    totalStatGaps: number;
  };
}

export interface KeySpendingStep {
  keyType: string;
  ownedCount: number;
  costPerRun: number;
  affordableRuns: number;
  recommendedTarget: string;
  category: "bossing" | "seasonal" | "endgame" | "targeted-gear";
  tormentTier: number;
  reason: string;
  priorityScore: number;
}

export interface RecommendedActivityStep {
  rank: number;
  title: string;
  category: string;
  tormentTier: number;
  estimatedMinutes: number;
  addressesGaps: string[];
  keyRequirement?: string;
  actionSteps: string[];
  reliableDrops: string[];
  score: number;
}

export interface FarmingPlan {
  season: {
    seasonId: string;
    seasonName: string;
  };
  characterSummary: {
    name: string;
    class: string;
    buildName: string;
    paragonLevel: number;
    gold: number;
    tormentTier: number;
    comfortableBossTormentTier: number;
  };
  focus: PlanFocus;
  timeBudgetMinutes?: number;
  tormentRecommendation: {
    generalFarmingTier: number;
    bossingTier: number;
    guidance: string;
  };
  topGaps: {
    gear: GearGap[];
    seasonal: SeasonalGap[];
    stats: StatGap[];
  };
  rankedPlan: RecommendedActivityStep[];
  keySpendingOrder: KeySpendingStep[];
  bossLootPicks: Array<{
    bossName: string;
    location: string;
    keyType: string;
    keyCost: number;
    ownedKeys: number;
    affordableRuns: number;
    matchedTargets: string[];
    tormentTier: number;
  }>;
  craftingOpportunities: CraftingRecipe[];
  recommendedPassives: SeasonalPassive[];
  relevantPatchNotes: ChangelogEntry[];
  relevantUndocumentedChanges: ChangelogEntry[];
}

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

function includesNormalized(haystack: string[], needle: string): boolean {
  const n = normalize(needle);
  return haystack.some((entry) => normalize(entry).includes(n));
}

function priorityWeight(order: string[], key: string, fallbackPriority: number): number {
  const idx = order.findIndex((item) => normalize(item) === normalize(key));
  const orderBonus = idx >= 0 ? Math.max(0, 30 - idx * 2.5) : 0;
  const targetBonus = Math.max(0, 22 - fallbackPriority * 2);
  return orderBonus + targetBonus;
}

export function analyzeGaps(
  character: CharacterState,
  buildTarget: BuildTarget
): GapAnalysis {
  const gearGaps: GearGap[] = [];
  const lockedSlots: GearSlot[] = [];

  for (const slot of STANDARD_GEAR_SLOTS) {
    const equipped = character.gear[slot];
    const target = buildTarget.slots[slot];

    if (equipped?.lockedForNow) {
      lockedSlots.push(slot);
      continue;
    }
    if (!target) continue;

    const reasons: string[] = [];
    let score = priorityWeight(buildTarget.priorityOrder, slot, target.priority);

    const currentName = equipped?.name ?? "(Empty)";
    const currentRarity = equipped?.rarity ?? "None";
    const currentItemPower = equipped?.itemPower ?? 0;

    const isNamedTarget = target.rarity === "Unique" || target.rarity === "Mythic";
    const missingTargetItem =
      !equipped || (isNamedTarget && normalize(equipped.name) !== normalize(target.name));

    if (missingTargetItem) {
      if (target.rarity === "Mythic") {
        score += 48;
        reasons.push(`Missing target Mythic: ${target.name}`);
      } else if (target.rarity === "Unique") {
        score += 45;
        reasons.push(`Missing target Unique: ${target.name}`);
      } else {
        score += 40;
        reasons.push(`Empty slot; needs ${target.name}`);
      }
    }

    const effectiveMaxIp = Math.max(
      target.minItemPower,
      equipped?.maxItemPowerForTier ?? target.minItemPower
    );
    const itemPowerDeficit = Math.max(0, effectiveMaxIp - currentItemPower);
    if (itemPowerDeficit > 0) {
      score += Math.min(30, Math.round(itemPowerDeficit * 0.45));
      reasons.push(`Item Power ${currentItemPower}/${effectiveMaxIp} (-${itemPowerDeficit})`);
    }

    const allEquippedAffixes = [
      ...(equipped?.affixes ?? []),
      ...(equipped?.greaterAffixes ?? []),
    ];
    const missingAffixes = target.requiredAffixes.filter(
      (req) => !includesNormalized(allEquippedAffixes, req)
    );
    if (missingAffixes.length > 0 && !missingTargetItem) {
      score += missingAffixes.length * 10;
      reasons.push(`Missing affixes: ${missingAffixes.join(", ")}`);
    }

    const missingGreaterAffixes = target.preferredGreaterAffixes.filter(
      (ga) => !includesNormalized(equipped?.greaterAffixes ?? [], ga)
    );
    if (missingGreaterAffixes.length > 0 && !missingTargetItem) {
      score += Math.min(10, missingGreaterAffixes.length * 4);
      reasons.push(`No Greater Affix on: ${missingGreaterAffixes.join(", ")}`);
    }

    let missingAspect: string | undefined;
    if (
      target.requiredAspect &&
      target.rarity === "Legendary" &&
      (!equipped?.aspect || normalize(equipped.aspect) !== normalize(target.requiredAspect))
    ) {
      missingAspect = target.requiredAspect;
      score += 12;
      reasons.push(`Missing aspect: ${target.requiredAspect}`);
    }

    const masterworkDeficit = Math.max(
      0,
      target.minMasterworkLevel - (equipped?.masterworkLevel ?? 0)
    );
    if (masterworkDeficit > 0 && !missingTargetItem) {
      score += Math.min(16, masterworkDeficit * 2);
      reasons.push(
        `Masterwork ${equipped?.masterworkLevel ?? 0}/${target.minMasterworkLevel}`
      );
    }

    const missingSeasonalModifiers: string[] = [];
    for (const [modKey, modVal] of Object.entries(target.requiredSeasonalModifiers)) {
      const currentVal = equipped?.seasonalModifiers?.[modKey];
      if (JSON.stringify(currentVal) !== JSON.stringify(modVal)) {
        missingSeasonalModifiers.push(`${modKey}=${String(modVal)}`);
      }
    }
    if (missingSeasonalModifiers.length > 0) {
      score += missingSeasonalModifiers.length * 9;
      reasons.push(`Missing seasonal modifiers: ${missingSeasonalModifiers.join(", ")}`);
    }

    if (reasons.length > 0) {
      gearGaps.push({
        slot,
        currentName,
        currentRarity,
        currentItemPower,
        targetName: target.name,
        targetRarity: target.rarity,
        targetMinItemPower: target.minItemPower,
        missingTargetItem,
        itemPowerDeficit,
        missingAffixes,
        missingGreaterAffixes,
        missingAspect,
        masterworkDeficit,
        missingSeasonalModifiers,
        impactScore: Math.round(score),
        reasons,
      });
    }
  }

  gearGaps.sort((a, b) => b.impactScore - a.impactScore);

  const seasonalGaps: SeasonalGap[] = [];
  for (const goal of buildTarget.seasonalGoals) {
    const matchingItems = character.seasonalLoadout.slottedItems.filter((item) => {
      if (goal.minTier > 0 && (item.tier ?? 0) < goal.minTier) return false;
      if (goal.setTag && normalize(item.setTag ?? "") !== normalize(goal.setTag)) return false;
      if (goal.containerId && item.containerId !== goal.containerId) return false;
      if (goal.itemName && !normalize(item.name).includes(normalize(goal.itemName))) {
        return false;
      }
      return true;
    });

    const currentCount = matchingItems.length;
    const remaining = Math.max(0, goal.requiredCount - currentCount);
    if (remaining > 0) {
      const basePriority = priorityWeight(
        buildTarget.priorityOrder,
        "seasonal",
        goal.priority
      );
      const impactScore = Math.round(basePriority + remaining * 12 + goal.minTier * 4);
      seasonalGaps.push({
        goalId: goal.id,
        description: goal.description,
        currentCount,
        requiredCount: goal.requiredCount,
        minTier: goal.minTier,
        remaining,
        setTag: goal.setTag,
        containerId: goal.containerId,
        impactScore,
      });
    }
  }
  seasonalGaps.sort((a, b) => b.impactScore - a.impactScore);

  const statGaps: StatGap[] = [];
  const targets = buildTarget.statTargets;
  if (targets.armor !== undefined && character.stats.armor < targets.armor) {
    statGaps.push({
      stat: "armor",
      current: character.stats.armor,
      target: targets.armor,
      deficit: Number((targets.armor - character.stats.armor).toFixed(1)),
    });
  }
  if (targets.resistancesMin !== undefined) {
    for (const [element, value] of Object.entries(character.stats.resistances)) {
      if (value < targets.resistancesMin) {
        statGaps.push({
          stat: `resistance:${element}`,
          current: value,
          target: targets.resistancesMin,
          deficit: Number((targets.resistancesMin - value).toFixed(1)),
        });
      }
    }
  }
  if (
    targets.cooldownReduction !== undefined &&
    character.stats.cooldownReduction < targets.cooldownReduction
  ) {
    statGaps.push({
      stat: "cooldownReduction",
      current: character.stats.cooldownReduction,
      target: targets.cooldownReduction,
      deficit: Number(
        (targets.cooldownReduction - character.stats.cooldownReduction).toFixed(1)
      ),
    });
  }
  if (targets.critChance !== undefined && character.stats.critChance < targets.critChance) {
    statGaps.push({
      stat: "critChance",
      current: character.stats.critChance,
      target: targets.critChance,
      deficit: Number((targets.critChance - character.stats.critChance).toFixed(1)),
    });
  }
  if (targets.critDamage !== undefined && character.stats.critDamage < targets.critDamage) {
    statGaps.push({
      stat: "critDamage",
      current: character.stats.critDamage,
      target: targets.critDamage,
      deficit: Number((targets.critDamage - character.stats.critDamage).toFixed(1)),
    });
  }
  if (
    targets.attackSpeed !== undefined &&
    character.stats.attackSpeed < targets.attackSpeed
  ) {
    statGaps.push({
      stat: "attackSpeed",
      current: character.stats.attackSpeed,
      target: targets.attackSpeed,
      deficit: Number((targets.attackSpeed - character.stats.attackSpeed).toFixed(1)),
    });
  }

  return {
    gearGaps,
    lockedSlots,
    seasonalGaps,
    statGaps,
    summary: {
      totalGearGaps: gearGaps.length,
      missingKeyUniquesOrMythics: gearGaps.filter(
        (g) => g.missingTargetItem && (g.targetRarity === "Unique" || g.targetRarity === "Mythic")
      ).length,
      totalSeasonalGaps: seasonalGaps.length,
      totalStatGaps: statGaps.length,
    },
  };
}

function resolveActivityTorment(
  activity: FarmActivity,
  character: CharacterState
): number {
  if (activity.recommendedTormentRule === "use_boss_comfort_tier") {
    return Math.max(activity.minTormentTier, character.meta.comfortableBossTormentTier);
  }
  if (activity.recommendedTormentRule === "fixed_min") {
    return activity.minTormentTier;
  }
  return Math.max(activity.minTormentTier, character.meta.tormentTier);
}

function matchBossTargets(boss: BossLootTable, gearGaps: GearGap[]): GearGap[] {
  const normalizedDrops = boss.targetUniques.map(normalize);
  const isSelectablePool = normalizedDrops.some((d) => d.includes("selectable"));
  return gearGaps.filter((gap) => {
    if (gap.targetRarity !== "Unique" && gap.targetRarity !== "Mythic") return false;
    const targetNorm = normalize(gap.targetName);
    if (normalizedDrops.some((drop) => drop.includes(targetNorm) || targetNorm.includes(drop))) {
      return true;
    }
    return isSelectablePool && gap.targetRarity === "Unique";
  });
}

function estimatedActivityMinutes(
  category: string,
  clearSpeed: "fast" | "medium" | "slow",
  runs = 1
): number {
  const basePerRun =
    category === "bossing"
      ? 3
      : clearSpeed === "fast"
        ? 5
        : clearSpeed === "medium"
          ? 10
          : 15;
  return Math.max(5, Math.min(20, basePerRun * Math.min(runs, 3)));
}

export function buildFarmingPlan(
  character: CharacterState,
  buildTarget: BuildTarget,
  farms: SeasonFarms,
  changelog: Changelog,
  options?: {
    focus?: PlanFocus;
    timeBudgetMinutes?: number;
  }
): FarmingPlan {
  const focus: PlanFocus = options?.focus ?? "all";
  const timeBudgetMinutes = options?.timeBudgetMinutes;
  const gaps = analyzeGaps(character, buildTarget);

  const generalTorment = character.meta.tormentTier;
  const bossTorment = character.meta.comfortableBossTormentTier;
  const tormentGuidance =
    bossTorment < generalTorment
      ? `Farm open-world, dungeons, and seasonal activities on Torment ${generalTorment}, but drop to Torment ${bossTorment} for Lair/Pinnacle bosses until key upgrades & defenses catch up.`
      : `Run both general farming and boss encounters on Torment ${generalTorment}.`;

  // 1. Evaluate Boss Loot Table Picks
  const bossEvaluations = farms.bossLootTables
    .map((boss) => {
      const matched = matchBossTargets(boss, gaps.gearGaps);
      const ownedKeys = character.inventory[boss.keyType] ?? 0;
      const affordableRuns =
        boss.keyCost > 0 ? Math.floor(ownedKeys / boss.keyCost) : 0;
      const topGapScore = matched.reduce(
        (max, g) => Math.max(max, g.impactScore),
        0
      );
      const missingBonus = matched.some((g) => g.missingTargetItem) ? 25 : 0;
      const readyKeysBonus = affordableRuns > 0 ? 22 : -8;
      const score = topGapScore + missingBonus + readyKeysBonus + matched.length * 8;
      return {
        boss,
        matched,
        ownedKeys,
        affordableRuns,
        score,
      };
    })
    .filter((entry) => entry.matched.length > 0 || entry.affordableRuns > 0)
    .sort((a, b) => b.score - a.score);

  const bossLootPicks = bossEvaluations
    .filter((b) => b.matched.length > 0)
    .slice(0, 5)
    .map((entry) => ({
      bossName: entry.boss.bossName,
      location: entry.boss.location,
      keyType: entry.boss.keyType,
      keyCost: entry.boss.keyCost,
      ownedKeys: entry.ownedKeys,
      affordableRuns: entry.affordableRuns,
      matchedTargets: entry.matched.map(
        (m) => `${m.targetName} (${m.slot}${m.missingTargetItem ? " - missing" : " - upgrade"})`
      ),
      tormentTier: bossTorment,
    }));

  // 2. Build Key-Spending Order from character.inventory
  const keySpendingMap = new Map<string, KeySpendingStep>();

  for (const entry of bossEvaluations) {
    if (entry.affordableRuns <= 0) continue;
    const existing = keySpendingMap.get(entry.boss.keyType);
    const candidate: KeySpendingStep = {
      keyType: entry.boss.keyType,
      ownedCount: entry.ownedKeys,
      costPerRun: entry.boss.keyCost,
      affordableRuns: entry.affordableRuns,
      recommendedTarget: `${entry.boss.bossName} (${entry.boss.location})`,
      category: "bossing",
      tormentTier: bossTorment,
      reason:
        entry.matched.length > 0
          ? `Targets ${entry.matched.map((m) => m.targetName).join(", ")}`
          : `Spend ${entry.boss.keyType} for Uniques/Mythic rolls & bonus drops`,
      priorityScore: entry.score,
    };
    if (!existing || candidate.priorityScore > existing.priorityScore) {
      keySpendingMap.set(entry.boss.keyType, candidate);
    }
  }

  for (const activity of farms.activities) {
    if (!activity.keyCost) continue;
    for (const [keyType, cost] of Object.entries(activity.keyCost)) {
      const owned = character.inventory[keyType] ?? 0;
      const affordableRuns = cost > 0 ? Math.floor(owned / cost) : 0;
      if (affordableRuns <= 0) continue;

      const isSeasonalActivity =
        activity.category === "seasonal" || activity.tags.includes("seasonal");
      const seasonalBoost = isSeasonalActivity && gaps.seasonalGaps.length > 0 ? 45 : 0;
      const masterworkBoost =
        activity.tags.includes("masterworking") &&
        gaps.gearGaps.some((g) => g.masterworkDeficit > 0)
          ? 35
          : 0;
      const gearBoost =
        activity.tags.some((t) => ["gear", "ancestrals", "targeted-gear"].includes(t)) &&
        gaps.gearGaps.some((g) => g.targetRarity === "Legendary")
          ? 28
          : 0;

      const priorityScore = 30 + seasonalBoost + masterworkBoost + gearBoost;
      const existing = keySpendingMap.get(keyType);
      if (!existing || priorityScore > existing.priorityScore) {
        const category =
          activity.category === "bossing" ||
          activity.category === "seasonal" ||
          activity.category === "endgame" ||
          activity.category === "targeted-gear"
            ? activity.category
            : "endgame";

        keySpendingMap.set(keyType, {
          keyType,
          ownedCount: owned,
          costPerRun: cost,
          affordableRuns,
          recommendedTarget: activity.name,
          category,
          tormentTier: resolveActivityTorment(activity, character),
          reason:
            isSeasonalActivity && gaps.seasonalGaps.length > 0
              ? `Advances seasonal goal: ${gaps.seasonalGaps[0]?.description}`
              : activity.reliableDrops.slice(0, 2).join(" + "),
          priorityScore,
        });
      }
    }
  }

  const keySpendingOrder = Array.from(keySpendingMap.values()).sort(
    (a, b) => b.priorityScore - a.priorityScore
  );

  // 3. Build Candidate Ranked Plan Steps
  const candidates: Array<Omit<RecommendedActivityStep, "rank">> = [];

  // 3a. Top bossing steps (at most one primary boss per keyType to avoid competing for the same keys)
  const usedBossKeyTypes = new Set<string>();
  const selectedBossEntries = bossEvaluations.filter((entry) => {
    if (entry.matched.length === 0) return false;
    if (usedBossKeyTypes.has(entry.boss.keyType)) return false;
    usedBossKeyTypes.add(entry.boss.keyType);
    return true;
  });

  for (const entry of selectedBossEntries.slice(0, 3)) {
    let score = entry.score;
    if (focus === "bossing") score += 40;
    if (focus === "gear") score += 25;
    if (focus === "keys" && entry.affordableRuns > 0) score += 35;
    if (focus === "seasonal") score -= 20;

    const actionSteps: string[] = [];
    if (entry.affordableRuns > 0) {
      actionSteps.push(
        `Run ${entry.boss.bossName} at ${entry.boss.location} up to ${entry.affordableRuns}x using ${entry.boss.keyType} (${entry.boss.keyCost}/run; you have ${entry.ownedKeys}).`
      );
    } else {
      actionSteps.push(
        `Farm ${entry.boss.keyType} (need ${entry.boss.keyCost}/run; currently ${entry.ownedKeys}) to run ${entry.boss.bossName} at ${entry.boss.location}.`
      );
    }
    if (
      entry.boss.targetUniques.some((u) => normalize(u).includes("selectable")) &&
      entry.matched[0]
    ) {
      actionSteps.push(
        `Select the loot pool containing ${entry.matched[0].targetName} when opening the hoard.`
      );
    }

    candidates.push({
      title: `Boss Farm: ${entry.boss.bossName}`,
      category: "bossing",
      tormentTier: bossTorment,
      estimatedMinutes: estimatedActivityMinutes("bossing", "fast", Math.max(1, entry.affordableRuns)),
      addressesGaps: entry.matched.map((m) => `${m.slot}: ${m.targetName}`),
      keyRequirement: `${entry.boss.keyCost}x ${entry.boss.keyType} (owned: ${entry.ownedKeys})`,
      actionSteps,
      reliableDrops: entry.matched.map((m) => m.targetName).concat(entry.boss.bonusDrops.slice(0, 2)),
      score,
    });
  }

  // 3b. Evaluate each non-boss activity in active season farms.json
  for (const activity of farms.activities) {
    if (activity.category === "bossing") continue;

    let score = 20;
    const addressesGaps: string[] = [];
    const actionSteps: string[] = [];

    const isSeasonal =
      activity.category === "seasonal" || activity.tags.includes("seasonal");
    const isMasterworking = activity.tags.includes("masterworking");
    const isTargetedGear =
      activity.category === "targeted-gear" ||
      activity.tags.includes("targeted-gear") ||
      activity.tags.includes("ancestrals");
    const dropsKeys = activity.tags.includes("keys");

    if (isSeasonal && gaps.seasonalGaps.length > 0) {
      score += 45 + Math.min(25, gaps.seasonalGaps[0]!.impactScore * 0.4);
      for (const sg of gaps.seasonalGaps.slice(0, 2)) {
        addressesGaps.push(
          `Seasonal: ${sg.description} (${sg.currentCount}/${sg.requiredCount})`
        );
      }
    }

    const legendaryGearGaps = gaps.gearGaps.filter(
      (g) => g.targetRarity === "Legendary" || g.itemPowerDeficit > 0
    );
    if (isTargetedGear && legendaryGearGaps.length > 0) {
      score += 32 + Math.min(20, legendaryGearGaps[0]!.impactScore * 0.3);
      for (const lg of legendaryGearGaps.slice(0, 2)) {
        addressesGaps.push(`${lg.slot}: ${lg.reasons[0] ?? lg.targetName}`);
      }
    }

    const masterworkGaps = gaps.gearGaps.filter((g) => g.masterworkDeficit > 0);
    if (isMasterworking && masterworkGaps.length > 0) {
      score += 28 + Math.min(18, masterworkGaps.length * 4);
      addressesGaps.push(
        `Masterworking upgrades needed on ${masterworkGaps.length} slot(s)`
      );
    }

    if (dropsKeys && bossEvaluations.some((b) => b.affordableRuns === 0 && b.matched.length > 0)) {
      score += 24;
      addressesGaps.push("Restock Boss Lair Keys for missing Uniques/Mythics");
    }

    let keyRequirement: string | undefined;
    let affordableRuns = 0;
    if (activity.keyCost) {
      const parts: string[] = [];
      for (const [k, cost] of Object.entries(activity.keyCost)) {
        const owned = character.inventory[k] ?? 0;
        const runs = cost > 0 ? Math.floor(owned / cost) : 0;
        affordableRuns = Math.max(affordableRuns, runs);
        parts.push(`${cost}x ${k} (owned: ${owned})`);
      }
      keyRequirement = parts.join(", ");
      if (affordableRuns > 0) {
        score += 22;
        actionSteps.push(
          `Run ${activity.name} (${affordableRuns} run(s) ready with current keys/tributes).`
        );
      } else {
        score -= 10;
        actionSteps.push(`Acquire ${keyRequirement} before running ${activity.name}.`);
      }
    } else {
      actionSteps.push(`Run ${activity.name} (no key cost).`);
    }

    if (activity.notes) {
      actionSteps.push(activity.notes);
    }

    // Apply focus adjustments
    if (focus === "seasonal") {
      score += isSeasonal ? 45 : -25;
    } else if (focus === "gear") {
      score += isTargetedGear || isMasterworking ? 30 : -10;
    } else if (focus === "keys") {
      score += affordableRuns > 0 ? 35 : dropsKeys ? 15 : -25;
    } else if (focus === "bossing") {
      score += dropsKeys ? 15 : -20;
    }

    if (addressesGaps.length === 0 && affordableRuns === 0) continue;

    candidates.push({
      title: activity.name,
      category: activity.category,
      tormentTier: resolveActivityTorment(activity, character),
      estimatedMinutes: estimatedActivityMinutes(
        activity.category,
        activity.clearSpeed,
        Math.max(1, affordableRuns)
      ),
      addressesGaps: addressesGaps.length > 0 ? addressesGaps : ["Spend unspent activity keys"],
      keyRequirement,
      actionSteps,
      reliableDrops: activity.reliableDrops,
      score: Math.round(score),
    });
  }

  // 3c. Targeted Slot Gambling / Quick Currency Spend (e.g., Obols or other targeted currencies)
  const topSlotGaps = gaps.gearGaps.slice(0, 3);
  for (const gap of topSlotGaps) {
    const slotFarm = farms.targetedSlotFarms.find((f) => f.slot === gap.slot);
    if (!slotFarm || !slotFarm.recommendedCurrency) continue;
    const ownedCurrency = character.inventory[slotFarm.recommendedCurrency] ?? 0;
    if (
      ownedCurrency > 0 &&
      !farms.bossLootTables.some((b) => b.keyType === slotFarm.recommendedCurrency) &&
      !farms.activities.some((a) => a.keyCost && slotFarm.recommendedCurrency! in a.keyCost)
    ) {
      let score = 42 + Math.round(gap.impactScore * 0.35);
      if (focus === "gear" || focus === "keys") score += 25;
      candidates.push({
        title: `Targeted ${gap.slot.toUpperCase()} Spend (${slotFarm.recommendedCurrency})`,
        category: "targeted-gear",
        tormentTier: generalTorment,
        estimatedMinutes: 5,
        addressesGaps: [`${gap.slot}: ${gap.reasons[0] ?? gap.targetName}`],
        keyRequirement: `${ownedCurrency} ${slotFarm.recommendedCurrency} available`,
        actionSteps: slotFarm.methods.slice(0, 2),
        reliableDrops: [`Targeted ${gap.slot} rolls (${gap.targetName})`],
        score,
      });
      break;
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  // Shape plan to time budget if provided
  const selected: RecommendedActivityStep[] = [];
  let accumulatedMinutes = 0;
  for (const step of candidates) {
    if (selected.length >= 6) break;
    if (
      timeBudgetMinutes !== undefined &&
      selected.length > 0 &&
      accumulatedMinutes + step.estimatedMinutes > timeBudgetMinutes
    ) {
      continue;
    }
    selected.push({
      rank: selected.length + 1,
      ...step,
    });
    accumulatedMinutes += step.estimatedMinutes;
  }

  // 4. Crafting Opportunities matching gaps or focus
  const gapTags = new Set<string>([focus]);
  if (gaps.seasonalGaps.length > 0) gapTags.add("seasonal");
  if (gaps.gearGaps.some((g) => g.targetRarity === "Mythic")) gapTags.add("mythics");
  for (const g of gaps.gearGaps.slice(0, 3)) gapTags.add(g.slot);

  const craftingOpportunities = farms.craftingRecipes.filter((recipe) =>
    recipe.tags.some((t) => gapTags.has(normalize(t)))
  );

  // 5. Recommended Seasonal Passives
  const recommendedPassives = farms.seasonalPassives.filter((passive) =>
    passive.recommendedFor.some((tag) => {
      const n = normalize(tag);
      return (
        gapTags.has(n) ||
        selected.some((s) => normalize(s.category) === n) ||
        (n === "masterworking" && gaps.gearGaps.some((g) => g.masterworkDeficit > 0)) ||
        (n === "keys" && keySpendingOrder.length > 0)
      );
    })
  );

  // 6. Relevant Patch Notes (strictly separated: official vs. undocumented/datamined)
  const charClassNorm = normalize(character.meta.class);
  const topTerms = [
    charClassNorm,
    ...selected.slice(0, 3).map((s) => normalize(s.title)),
    ...gaps.gearGaps.slice(0, 2).map((g) => normalize(g.targetName)),
  ];
  const matchedChangelog = changelog.entries.filter((entry) => {
    const classMatch = entry.classes.some((c) => normalize(c) === charClassNorm);
    const keywordMatch = entry.keywords.some((kw) =>
      topTerms.some((term) => term.includes(normalize(kw)) || normalize(kw).includes(term))
    );
    return classMatch || keywordMatch;
  });
  const relevantPatchNotes = matchedChangelog
    .filter((entry) => entry.sourceType === "official_patch_notes")
    .slice(0, 4);
  const relevantUndocumentedChanges = matchedChangelog
    .filter((entry) => entry.sourceType !== "official_patch_notes")
    .slice(0, 4);

  return {
    season: {
      seasonId: farms.seasonId,
      seasonName: farms.seasonName,
    },
    characterSummary: {
      name: character.meta.name,
      class: character.meta.class,
      buildName: buildTarget.buildName,
      paragonLevel: character.meta.paragonLevel,
      gold: character.meta.gold,
      tormentTier: generalTorment,
      comfortableBossTormentTier: bossTorment,
    },
    focus,
    timeBudgetMinutes,
    tormentRecommendation: {
      generalFarmingTier: generalTorment,
      bossingTier: bossTorment,
      guidance: tormentGuidance,
    },
    topGaps: {
      gear: gaps.gearGaps.slice(0, 5),
      seasonal: gaps.seasonalGaps,
      stats: gaps.statGaps,
    },
    rankedPlan: selected,
    keySpendingOrder,
    bossLootPicks,
    craftingOpportunities,
    recommendedPassives,
    relevantPatchNotes,
    relevantUndocumentedChanges,
  };
}
