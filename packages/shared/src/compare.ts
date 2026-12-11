import { BuildTarget, GearItem, GearSlot, SlotTarget } from "./schemas/index.js";

export type CompareVerdict = "upgrade" | "sidegrade_or_conditional" | "keep_equipped";

export interface ItemBuildEvaluation {
  name: string;
  rarity: string;
  itemPower: number;
  masterworkLevel: number;
  matchesTargetName: boolean;
  matchedRequiredAffixes: string[];
  missingRequiredAffixes: string[];
  matchedPreferredGA: string[];
  hasRequiredAspect: boolean;
  matchedSeasonalModifiers: string[];
  currentScore: number;
  potentialScore: number;
}

export interface GearComparisonResult {
  slot: GearSlot;
  buildName: string;
  targetSummary?: {
    name: string;
    rarity: string;
    minItemPower: number;
    requiredAffixes: string[];
    preferredGreaterAffixes: string[];
    requiredAspect?: string;
    minMasterworkLevel: number;
  };
  equipped?: GearItem;
  candidate: GearItem;
  equippedEvaluation?: ItemBuildEvaluation;
  candidateEvaluation: ItemBuildEvaluation;
  verdict: CompareVerdict;
  currentScoreDelta: number;
  potentialScoreDelta: number;
  itemPowerDelta: number;
  masterworkDelta: number;
  affixDiff: {
    gainedRequired: string[];
    lostRequired: string[];
    gainedPreferredGA: string[];
    lostPreferredGA: string[];
  };
  seasonalModifierDiff: {
    gained: string[];
    lost: string[];
  };
  upgradeActionsNeeded: string[];
  reasons: string[];
}

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

function includesNorm(list: string[], needle: string): boolean {
  const n = normalize(needle);
  return list.some((entry) => normalize(entry).includes(n));
}

function evaluateSingleItem(
  item: GearItem,
  target: SlotTarget | undefined
): ItemBuildEvaluation {
  const allAffixes = [...item.affixes, ...item.greaterAffixes];
  let currentScore = 0;
  let potentialScore = 0;

  // Base item power & Greater Affix quality (still meaningful even without a strict build target)
  const ipBase = Math.round(item.itemPower / 25);
  currentScore += ipBase + item.greaterAffixes.length * 8 + Math.min(25, item.masterworkLevel);
  potentialScore += ipBase + item.greaterAffixes.length * 8 + Math.max(25, item.masterworkLevel);

  if (!target) {
    return {
      name: item.name,
      rarity: item.rarity,
      itemPower: item.itemPower,
      masterworkLevel: item.masterworkLevel,
      matchesTargetName: false,
      matchedRequiredAffixes: [],
      missingRequiredAffixes: [],
      matchedPreferredGA: [],
      hasRequiredAspect: true,
      matchedSeasonalModifiers: Object.entries(item.seasonalModifiers).map(
        ([k, v]) => `${k}=${String(v)}`
      ),
      currentScore,
      potentialScore,
    };
  }

  const isNamedTarget = target.rarity === "Unique" || target.rarity === "Mythic";
  const matchesTargetName =
    isNamedTarget && normalize(item.name) === normalize(target.name);
  if (matchesTargetName) {
    currentScore += target.rarity === "Mythic" ? 55 : 48;
    potentialScore += target.rarity === "Mythic" ? 55 : 48;
  }

  if (item.itemPower >= target.minItemPower) {
    currentScore += 15;
    potentialScore += 15;
  } else {
    const penalty = Math.min(20, Math.round((target.minItemPower - item.itemPower) * 0.25));
    currentScore -= penalty;
    potentialScore -= penalty;
  }

  const matchedRequiredAffixes = target.requiredAffixes.filter((req) =>
    includesNorm(allAffixes, req)
  );
  const missingRequiredAffixes = target.requiredAffixes.filter(
    (req) => !includesNorm(allAffixes, req)
  );
  currentScore += matchedRequiredAffixes.length * 14;
  potentialScore += matchedRequiredAffixes.length * 14;

  const matchedPreferredGA = target.preferredGreaterAffixes.filter((ga) =>
    includesNorm(item.greaterAffixes, ga)
  );
  currentScore += matchedPreferredGA.length * 12;
  potentialScore += matchedPreferredGA.length * 12;

  const hasRequiredAspect =
    !target.requiredAspect ||
    target.rarity !== "Legendary" ||
    (item.aspect !== undefined &&
      normalize(item.aspect).includes(normalize(target.requiredAspect)));

  if (target.requiredAspect && target.rarity === "Legendary") {
    if (hasRequiredAspect) {
      currentScore += 10;
    }
    // Legendary aspects can be imprinted at the Occultist, so potentialScore always counts it
    potentialScore += 10;
  }

  const matchedSeasonalModifiers: string[] = [];
  for (const [k, expectedVal] of Object.entries(target.requiredSeasonalModifiers)) {
    const actualVal = item.seasonalModifiers[k];
    if (JSON.stringify(actualVal) === JSON.stringify(expectedVal)) {
      matchedSeasonalModifiers.push(`${k}=${String(expectedVal)}`);
      currentScore += 12;
      potentialScore += 12;
    }
  }

  // Reward any seasonal modifier present (even if target didn't specify one yet)
  const extraSeasonalKeys = Object.keys(item.seasonalModifiers).filter(
    (k) => !(k in target.requiredSeasonalModifiers)
  );
  currentScore += extraSeasonalKeys.length * 4;
  potentialScore += extraSeasonalKeys.length * 4;

  return {
    name: item.name,
    rarity: item.rarity,
    itemPower: item.itemPower,
    masterworkLevel: item.masterworkLevel,
    matchesTargetName,
    matchedRequiredAffixes,
    missingRequiredAffixes,
    matchedPreferredGA,
    hasRequiredAspect,
    matchedSeasonalModifiers,
    currentScore,
    potentialScore,
  };
}

export function compareGearItems(
  slot: GearSlot,
  equipped: GearItem | undefined,
  candidate: GearItem,
  buildTarget: BuildTarget
): GearComparisonResult {
  const target = buildTarget.slots[slot];
  const candidateEval = evaluateSingleItem(candidate, target);
  const equippedEval = equipped ? evaluateSingleItem(equipped, target) : undefined;

  const itemPowerDelta = candidate.itemPower - (equipped?.itemPower ?? 0);
  const masterworkDelta = candidate.masterworkLevel - (equipped?.masterworkLevel ?? 0);
  const currentScoreDelta = candidateEval.currentScore - (equippedEval?.currentScore ?? 0);
  const potentialScoreDelta =
    candidateEval.potentialScore - (equippedEval?.potentialScore ?? 0);

  const eqReqSet = new Set(equippedEval?.matchedRequiredAffixes ?? []);
  const candReqSet = new Set(candidateEval.matchedRequiredAffixes);
  const gainedRequired = [...candReqSet].filter((a) => !eqReqSet.has(a));
  const lostRequired = [...eqReqSet].filter((a) => !candReqSet.has(a));

  const eqGaSet = new Set(equippedEval?.matchedPreferredGA ?? []);
  const candGaSet = new Set(candidateEval.matchedPreferredGA);
  const gainedPreferredGA = [...candGaSet].filter((a) => !eqGaSet.has(a));
  const lostPreferredGA = [...eqGaSet].filter((a) => !candGaSet.has(a));

  const eqModEntries = Object.entries(equipped?.seasonalModifiers ?? {}).map(
    ([k, v]) => `${k}=${String(v)}`
  );
  const candModEntries = Object.entries(candidate.seasonalModifiers).map(
    ([k, v]) => `${k}=${String(v)}`
  );
  const eqModSet = new Set(eqModEntries);
  const candModSet = new Set(candModEntries);
  const gainedMods = candModEntries.filter((m) => !eqModSet.has(m));
  const lostMods = eqModEntries.filter((m) => !candModSet.has(m));

  const upgradeActionsNeeded: string[] = [];
  if (
    target?.requiredAspect &&
    candidate.rarity === "Legendary" &&
    !candidateEval.hasRequiredAspect
  ) {
    upgradeActionsNeeded.push(`Imprint ${target.requiredAspect} at the Occultist.`);
  }
  if (equipped && candidate.masterworkLevel < equipped.masterworkLevel) {
    upgradeActionsNeeded.push(
      `Masterwork candidate from ${candidate.masterworkLevel} to ${equipped.masterworkLevel}+ to match or surpass current gear.`
    );
  } else if (target && candidate.masterworkLevel < target.minMasterworkLevel) {
    upgradeActionsNeeded.push(
      `Masterwork candidate to at least ${target.minMasterworkLevel}.`
    );
  }

  const reasons: string[] = [];
  if (!equipped) {
    reasons.push(`Slot "${slot}" currently has no equipped item; equipping ${candidate.name} is an immediate upgrade.`);
  } else {
    if (target && (target.rarity === "Unique" || target.rarity === "Mythic")) {
      if (candidateEval.matchesTargetName && !equippedEval?.matchesTargetName) {
        reasons.push(`Candidate is your target ${target.rarity} (${target.name})!`);
      } else if (!candidateEval.matchesTargetName && equippedEval?.matchesTargetName) {
        reasons.push(`Equipped item is already your target ${target.rarity} (${target.name}); candidate is not.`);
      }
    }
    if (itemPowerDelta !== 0) {
      reasons.push(
        `Item Power ${itemPowerDelta > 0 ? `+${itemPowerDelta}` : itemPowerDelta} (${equipped.itemPower} -> ${candidate.itemPower}).`
      );
    }
    if (gainedRequired.length > 0) {
      reasons.push(`Gains required build affix(es): ${gainedRequired.join(", ")}.`);
    }
    if (lostRequired.length > 0) {
      reasons.push(`Loses required build affix(es): ${lostRequired.join(", ")}.`);
    }
    if (gainedPreferredGA.length > 0) {
      reasons.push(`Gains preferred Greater Affix(es): ${gainedPreferredGA.join(", ")}.`);
    }
    if (lostPreferredGA.length > 0) {
      reasons.push(`Loses preferred Greater Affix(es): ${lostPreferredGA.join(", ")}.`);
    }
    if (gainedMods.length > 0) {
      reasons.push(`Gains seasonal modifier(s): ${gainedMods.join(", ")}.`);
    }
    if (lostMods.length > 0) {
      reasons.push(`Loses seasonal modifier(s): ${lostMods.join(", ")}.`);
    }
    if (masterworkDelta < 0 && potentialScoreDelta > 0) {
      reasons.push(
        `Candidate starts lower on Masterworking (${candidate.masterworkLevel} vs ${equipped.masterworkLevel}) but has higher upgraded potential (+${potentialScoreDelta} potential score).`
      );
    }
  }

  let verdict: CompareVerdict;
  if (!equipped) {
    verdict = "upgrade";
  } else if (potentialScoreDelta >= 8 && (currentScoreDelta >= 0 || potentialScoreDelta >= 12)) {
    verdict = "upgrade";
  } else if (potentialScoreDelta <= -8) {
    verdict = "keep_equipped";
  } else {
    verdict = "sidegrade_or_conditional";
  }

  if (reasons.length === 0) {
    reasons.push("Items are closely matched; compare exact affix roll values and tempering/sanctification.");
  }

  return {
    slot,
    buildName: buildTarget.buildName,
    targetSummary: target
      ? {
          name: target.name,
          rarity: target.rarity,
          minItemPower: target.minItemPower,
          requiredAffixes: target.requiredAffixes,
          preferredGreaterAffixes: target.preferredGreaterAffixes,
          requiredAspect: target.requiredAspect,
          minMasterworkLevel: target.minMasterworkLevel,
        }
      : undefined,
    equipped,
    candidate,
    equippedEvaluation: equippedEval,
    candidateEvaluation: candidateEval,
    verdict,
    currentScoreDelta,
    potentialScoreDelta,
    itemPowerDelta,
    masterworkDelta,
    affixDiff: {
      gainedRequired,
      lostRequired,
      gainedPreferredGA,
      lostPreferredGA,
    },
    seasonalModifierDiff: {
      gained: gainedMods,
      lost: lostMods,
    },
    upgradeActionsNeeded,
    reasons,
  };
}
