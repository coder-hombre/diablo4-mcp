import { z } from "zod";
import { GearSlotSchema, RaritySchema, SeasonalModifierValueSchema } from "./character.js";

export const SlotTargetSchema = z.object({
  name: z.string().min(1),
  rarity: RaritySchema,
  minItemPower: z.number().int().min(0).default(800),
  requiredAffixes: z.array(z.string()).default([]),
  preferredGreaterAffixes: z.array(z.string()).default([]),
  requiredAspect: z.string().optional(),
  minMasterworkLevel: z.number().int().min(0).default(8),
  requiredSeasonalModifiers: z.record(z.string(), SeasonalModifierValueSchema).default({}),
  priority: z.number().int().min(1).default(5),
  notes: z.string().optional(),
});
export type SlotTarget = z.infer<typeof SlotTargetSchema>;

export const SeasonalGoalSchema = z.object({
  id: z.string().min(1),
  description: z.string().min(1),
  setTag: z.string().optional(),
  containerId: z.string().optional(),
  itemName: z.string().optional(),
  requiredCount: z.number().int().min(1).default(1),
  minTier: z.number().int().min(0).default(1),
  priority: z.number().int().min(1).default(5),
});
export type SeasonalGoal = z.infer<typeof SeasonalGoalSchema>;

export const StatTargetsSchema = z
  .object({
    armor: z.number().min(0).optional(),
    resistancesMin: z.number().min(0).optional(),
    critChance: z.number().min(0).optional(),
    critDamage: z.number().min(0).optional(),
    attackSpeed: z.number().min(0).optional(),
    cooldownReduction: z.number().min(0).optional(),
  })
  .default({});
export type StatTargets = z.infer<typeof StatTargetsSchema>;

export const BuildTargetSchema = z.object({
  buildName: z.string().min(1),
  class: z.string().min(1),
  priorityOrder: z.array(z.string()).default([]),
  slots: z.partialRecord(GearSlotSchema, SlotTargetSchema).default({}),
  seasonalGoals: z.array(SeasonalGoalSchema).default([]),
  statTargets: StatTargetsSchema,
  notes: z.string().default(""),
});
export type BuildTarget = z.infer<typeof BuildTargetSchema>;

export const BuildTargetPatchSchema = z.object({
  buildName: z.string().min(1).optional(),
  class: z.string().min(1).optional(),
  priorityOrder: z.array(z.string()).optional(),
  slots: z.partialRecord(GearSlotSchema, SlotTargetSchema.partial()).optional(),
  seasonalGoals: z.array(SeasonalGoalSchema).optional(),
  statTargets: StatTargetsSchema.optional(),
  notes: z.string().optional(),
});
export type BuildTargetPatch = z.infer<typeof BuildTargetPatchSchema>;
