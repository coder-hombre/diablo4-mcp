import { z } from "zod";

export const STANDARD_GEAR_SLOTS = [
  "helm",
  "chest",
  "gloves",
  "pants",
  "boots",
  "amulet",
  "ring1",
  "ring2",
  "weapon",
  "offhand",
] as const;

export type GearSlot = (typeof STANDARD_GEAR_SLOTS)[number];

export const GearSlotSchema = z.enum(STANDARD_GEAR_SLOTS);

export const RaritySchema = z.enum(["Legendary", "Unique", "Mythic", "Seasonal"]);
export type Rarity = z.infer<typeof RaritySchema>;

export const SeasonalModifierValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
]);

export const GearItemSchema = z.object({
  name: z.string().min(1),
  rarity: RaritySchema,
  itemPower: z.number().int().min(0),
  maxItemPowerForTier: z.number().int().min(0).default(800),
  greaterAffixes: z.array(z.string()).default([]),
  affixes: z.array(z.string()).default([]),
  aspect: z.string().optional(),
  masterworkLevel: z.number().int().min(0).default(0),
  seasonalModifiers: z.record(z.string(), SeasonalModifierValueSchema).default({}),
  lockedForNow: z.boolean().default(false),
});
export type GearItem = z.infer<typeof GearItemSchema>;

export const GearItemPatchSchema = GearItemSchema.partial().extend({
  aspect: z.string().nullable().optional(),
  seasonalModifiers: z
    .record(z.string(), SeasonalModifierValueSchema.nullable())
    .nullable()
    .optional(),
});
export type GearItemPatch = z.infer<typeof GearItemPatchSchema>;

export const SeasonalContainerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.string().min(1),
  capacity: z.number().int().min(0),
  tags: z.array(z.string()).default([]),
  notes: z.string().optional(),
});
export type SeasonalContainer = z.infer<typeof SeasonalContainerSchema>;

export const SeasonalSlottedItemSchema = z.object({
  id: z.string().min(1),
  containerId: z.string().min(1),
  name: z.string().min(1),
  rarity: RaritySchema.optional(),
  tier: z.number().int().min(0).optional(),
  setTag: z.string().optional(),
  affixes: z.array(z.string()).default([]),
  modifiers: z.record(z.string(), SeasonalModifierValueSchema).default({}),
  lockedForNow: z.boolean().default(false),
});
export type SeasonalSlottedItem = z.infer<typeof SeasonalSlottedItemSchema>;

export const SeasonalLoadoutSchema = z.object({
  systemName: z.string().min(1),
  containers: z.array(SeasonalContainerSchema).default([]),
  slottedItems: z.array(SeasonalSlottedItemSchema).default([]),
});
export type SeasonalLoadout = z.infer<typeof SeasonalLoadoutSchema>;

export const ActiveProfileSchema = z.object({
  activeProfile: z.string().min(1).default("default"),
  updatedAt: z.string(),
});
export type ActiveProfileConfig = z.infer<typeof ActiveProfileSchema>;

export const CharacterMetaSchema = z.object({
  name: z.string().min(1),
  class: z.string().min(1),
  activeSeason: z.string().min(1),
  tormentTier: z.number().int().min(0).default(1),
  comfortableBossTormentTier: z.number().int().min(0).default(1),
  paragonLevel: z.number().int().min(0).default(0),
  gold: z.number().min(0).default(0),
  updatedAt: z.string(),
});
export type CharacterMeta = z.infer<typeof CharacterMetaSchema>;

export const CharacterStatsSchema = z.object({
  armor: z.number().min(0).default(0),
  resistances: z.record(z.string(), z.number()).default({}),
  critChance: z.number().min(0).default(0),
  critDamage: z.number().min(0).default(0),
  attackSpeed: z.number().min(0).default(0),
  cooldownReduction: z.number().min(0).default(0),
  resourceStats: z.record(z.string(), z.number()).default({}),
  extra: z.record(z.string(), z.union([z.number(), z.string()])).default({}),
});
export type CharacterStats = z.infer<typeof CharacterStatsSchema>;

export const GearMapSchema = z.partialRecord(GearSlotSchema, GearItemSchema);

export const CharacterSchema = z.object({
  meta: CharacterMetaSchema,
  gear: z.object({
    helm: GearItemSchema.optional(),
    chest: GearItemSchema.optional(),
    gloves: GearItemSchema.optional(),
    pants: GearItemSchema.optional(),
    boots: GearItemSchema.optional(),
    amulet: GearItemSchema.optional(),
    ring1: GearItemSchema.optional(),
    ring2: GearItemSchema.optional(),
    weapon: GearItemSchema.optional(),
    offhand: GearItemSchema.optional(),
  }),
  seasonalLoadout: SeasonalLoadoutSchema,
  inventory: z.record(z.string(), z.number().min(0)).default({}),
  stats: CharacterStatsSchema,
});
export type CharacterState = z.infer<typeof CharacterSchema>;

export const CharacterPatchSchema = z.object({
  meta: CharacterMetaSchema.omit({ updatedAt: true }).partial().optional(),
  gear: z.partialRecord(GearSlotSchema, GearItemPatchSchema).optional(),
  seasonalLoadout: z
    .object({
      systemName: z.string().min(1).optional(),
      containers: z.array(SeasonalContainerSchema).optional(),
      slottedItems: z.array(SeasonalSlottedItemSchema).optional(),
      upsertSlottedItems: z.array(SeasonalSlottedItemSchema).optional(),
      removeSlottedItemIds: z.array(z.string()).optional(),
    })
    .optional(),
  inventory: z.record(z.string(), z.number().min(0)).optional(),
  inventoryDeltas: z.record(z.string(), z.number()).optional(),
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
export type CharacterPatch = z.infer<typeof CharacterPatchSchema>;
