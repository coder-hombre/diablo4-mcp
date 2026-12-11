import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DataStore } from "@d4-mcp/shared";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const seedDataDir = path.join(rootDir, "data");

const tempDirs: string[] = [];

async function makeTempStore(): Promise<DataStore> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "d4-mcp-profiles-"));
  tempDirs.push(dir);
  await fs.cp(seedDataDir, dir, { recursive: true });
  await fs.copyFile(path.join(dir, "character.example.json"), path.join(dir, "character.json"));
  await fs.copyFile(
    path.join(dir, "build-target.example.json"),
    path.join(dir, "build-target.json")
  );
  return new DataStore(dir);
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("Multi-character profile management", () => {
  it("creates, switches, isolates, and deletes character profiles cleanly", async () => {
    const store = await makeTempStore();

    // Default profile is active initially
    const initialProfiles = await store.listProfiles();
    expect(initialProfiles).toHaveLength(1);
    expect(initialProfiles[0]?.profileId).toBe("default");
    expect(initialProfiles[0]?.isActive).toBe(true);

    // Create a second character (Spiritborn alt) and activate it
    const created = await store.createProfile("kael", {
      name: "Kael",
      class: "Spiritborn",
      buildName: "Quill Volley Spiritborn",
      tormentTier: 4,
      comfortableBossTormentTier: 4,
      paragonLevel: 260,
      activate: true,
    });
    expect(created.profileId).toBe("kael");
    expect(created.activated).toBe(true);
    expect((await store.readActiveProfile()).activeProfile).toBe("kael");

    // Equipping gear on Kael must NOT alter the default Sorcerer
    await store.patchCharacter({
      gear: {
        weapon: {
          name: "Rod of Kepeleke",
          rarity: "Unique",
          itemPower: 800,
          greaterAffixes: ["+3 to Velocity"],
          affixes: ["+3 to Velocity", "+16% Chance for Core Skills to Hit Twice"],
          masterworkLevel: 12,
        },
      },
    });

    const kaelChar = await store.readCharacter("kael");
    const defaultChar = await store.readCharacter("default");
    expect(kaelChar.gear.weapon?.name).toBe("Rod of Kepeleke");
    expect(defaultChar.gear.weapon?.name).toBe("Stormcaller's Wand");

    // Switching by character display name ("Aurelia") resolves to "default"
    const switched = await store.setActiveProfile("Aurelia");
    expect(switched.activeProfile).toBe("default");

    // Cannot delete default or active profile, CAN delete inactive alt
    await expect(store.deleteProfile("default")).rejects.toThrow(/Cannot delete/);
    const deleted = await store.deleteProfile("Kael");
    expect(deleted.deletedProfileId).toBe("kael");
    expect(await store.listProfiles()).toHaveLength(1);
  });
});
