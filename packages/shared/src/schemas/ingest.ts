import { z } from "zod";
import {
  GearItemSchema,
  GearSlotSchema,
  SeasonalSlottedItemSchema,
} from "./character.js";

export const GearTooltipIngestSchema = z.object({
  kind: z.literal("gear_tooltip"),
  slot: GearSlotSchema,
  item: GearItemSchema,
});
export type GearTooltipIngest = z.infer<typeof GearTooltipIngestSchema>;

export const GearCompareIngestSchema = z.object({
  kind: z.literal("gear_compare"),
  slot: GearSlotSchema,
  equippedItem: GearItemSchema.optional(),
  candidateItem: GearItemSchema,
  notes: z.string().optional(),
});
export type GearCompareIngest = z.infer<typeof GearCompareIngestSchema>;

export const SeasonalItemIngestSchema = z.object({
  kind: z.literal("seasonal_item"),
  systemName: z.string().min(1).optional(),
  item: SeasonalSlottedItemSchema,
});
export type SeasonalItemIngest = z.infer<typeof SeasonalItemIngestSchema>;

export const StatSheetIngestSchema = z.object({
  kind: z.literal("stat_sheet"),
  meta: z
    .object({
      name: z.string().min(1).optional(),
      class: z.string().min(1).optional(),
      tormentTier: z.number().int().min(0).optional(),
      comfortableBossTormentTier: z.number().int().min(0).optional(),
      paragonLevel: z.number().int().min(0).optional(),
      gold: z.number().min(0).optional(),
    })
    .optional(),
  stats: z
    .object({
      armor: z.number().min(0).optional(),
      resistances: z.record(z.string(), z.number()).optional(),
      critChance: z.number().min(0).optional(),
      critDamage: z.number().min(0).optional(),
      attackSpeed: z.number().min(0).optional(),
      cooldownReduction: z.number().min(0).optional(),
      resourceStats: z.record(z.string(), z.number()).optional(),
      extra: z.record(z.string(), z.union([z.number(), z.string()])).optional(),
    })
    .optional(),
});
export type StatSheetIngest = z.infer<typeof StatSheetIngestSchema>;

export const InventoryKeysIngestSchema = z.object({
  kind: z.literal("inventory_keys"),
  inventory: z.record(z.string(), z.number().min(0)),
  mode: z.enum(["replace_keys", "delta"]).default("replace_keys"),
});
export type InventoryKeysIngest = z.infer<typeof InventoryKeysIngestSchema>;

export const IngestPayloadSchema = z.discriminatedUnion("kind", [
  GearTooltipIngestSchema,
  GearCompareIngestSchema,
  SeasonalItemIngestSchema,
  StatSheetIngestSchema,
  InventoryKeysIngestSchema,
]);
export type IngestPayload = z.infer<typeof IngestPayloadSchema>;

export const PendingComparisonSchema = z.object({
  createdAt: z.string(),
  source: z.enum(["screenshot", "api", "mcp"]).default("screenshot"),
  slot: GearSlotSchema,
  equippedItem: GearItemSchema.optional(),
  candidateItem: GearItemSchema,
  notes: z.string().optional(),
});
export type PendingComparison = z.infer<typeof PendingComparisonSchema>;
