import { z } from "zod";
import { GearSlotSchema } from "./character.js";

export const ActiveSeasonSchema = z.object({
  activeSeason: z.string().min(1),
  updatedAt: z.string(),
});
export type ActiveSeasonConfig = z.infer<typeof ActiveSeasonSchema>;

export const ActivitySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().min(1),
  clearSpeed: z.enum(["fast", "medium", "slow"]).default("medium"),
  minTormentTier: z.number().int().min(0).default(1),
  recommendedTormentRule: z
    .enum(["use_general_torment_tier", "use_boss_comfort_tier", "fixed_min"])
    .default("use_general_torment_tier"),
  keyCost: z.record(z.string(), z.number().min(0)).optional(),
  reliableDrops: z.array(z.string()).default([]),
  rngDrops: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  notes: z.string().optional(),
});
export type FarmActivity = z.infer<typeof ActivitySchema>;

export const BossLootTableSchema = z.object({
  bossName: z.string().min(1),
  tier: z.string().min(1),
  location: z.string().min(1),
  keyType: z.string().min(1),
  keyCost: z.number().int().min(0),
  targetUniques: z.array(z.string()).default([]),
  bonusDrops: z.array(z.string()).default([]),
});
export type BossLootTable = z.infer<typeof BossLootTableSchema>;

export const TargetedSlotFarmSchema = z.object({
  slot: GearSlotSchema,
  methods: z.array(z.string()).default([]),
  recommendedCurrency: z.string().optional(),
});
export type TargetedSlotFarm = z.infer<typeof TargetedSlotFarmSchema>;

export const CraftingRecipeSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  station: z.string().min(1),
  inputs: z.array(z.string()).default([]),
  output: z.string().min(1),
  tags: z.array(z.string()).default([]),
});
export type CraftingRecipe = z.infer<typeof CraftingRecipeSchema>;

export const SeasonalPassiveSchema = z.object({
  id: z.string().min(1),
  group: z.string().min(1),
  name: z.string().min(1),
  effect: z.string().min(1),
  recommendedFor: z.array(z.string()).default([]),
});
export type SeasonalPassive = z.infer<typeof SeasonalPassiveSchema>;

export const SeasonFarmsSchema = z.object({
  seasonId: z.string().min(1),
  seasonName: z.string().min(1),
  schemaVersion: z.number().int().min(1).default(1),
  maxItemPowerByTorment: z.record(z.string(), z.number().int().min(0)).default({}),
  activities: z.array(ActivitySchema).default([]),
  bossLootTables: z.array(BossLootTableSchema).default([]),
  targetedSlotFarms: z.array(TargetedSlotFarmSchema).default([]),
  craftingRecipes: z.array(CraftingRecipeSchema).default([]),
  seasonalPassives: z.array(SeasonalPassiveSchema).default([]),
});
export type SeasonFarms = z.infer<typeof SeasonFarmsSchema>;
