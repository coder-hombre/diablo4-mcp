import { z } from "zod";

export const ChangelogSourceTypeSchema = z.enum([
  "official_patch_notes",
  "datamined",
  "community_undocumented",
]);
export type ChangelogSourceType = z.infer<typeof ChangelogSourceTypeSchema>;

export const ChangelogVerificationStatusSchema = z.enum([
  "official",
  "datamined",
  "community_verified",
  "community_reported",
]);
export type ChangelogVerificationStatus = z.infer<
  typeof ChangelogVerificationStatusSchema
>;

export const ChangelogEntrySchema = z.object({
  patch: z.string().min(1),
  date: z.string().min(1),
  category: z.string().min(1),
  classes: z.array(z.string()).default(["All"]),
  title: z.string().min(1),
  summary: z.string().min(1),
  keywords: z.array(z.string()).default([]),
  sourceType: ChangelogSourceTypeSchema.default("official_patch_notes"),
  verificationStatus: ChangelogVerificationStatusSchema.default("official"),
  sourceName: z.string().optional(),
  sourceUrl: z.string().optional(),
});
export type ChangelogEntry = z.infer<typeof ChangelogEntrySchema>;

export const ChangelogSchema = z.object({
  activeVersion: z.string().min(1),
  buildId: z.string().optional(),
  lastSyncedAt: z.string(),
  sources: z.array(z.string()).default([]),
  entries: z.array(ChangelogEntrySchema).default([]),
});
export type Changelog = z.infer<typeof ChangelogSchema>;
