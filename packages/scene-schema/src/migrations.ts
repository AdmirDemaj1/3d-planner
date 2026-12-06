import { SCHEMA_VERSION, type Scene, scene } from "./schema.js";

/**
 * A migration upgrades raw scene JSON from version `from` to `from + 1`.
 * Migrations operate on unknown JSON because older versions have no TS types here.
 */
export interface SceneMigration {
  from: number;
  migrate: (input: Record<string, unknown>) => Record<string, unknown>;
}

/**
 * Registry of migrations, ordered by `from`. Empty while v1 is the only version.
 * When v2 ships: add `{ from: 1, migrate: (s) => ({ ...s, schemaVersion: 2, ... }) }`.
 */
export const migrations: readonly SceneMigration[] = [];

export class SceneVersionError extends Error {
  override name = "SceneVersionError";
}

function readVersion(input: Record<string, unknown>): number {
  const v = input["schemaVersion"];
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0) {
    throw new SceneVersionError("Scene JSON has no valid integer schemaVersion");
  }
  return v;
}

/**
 * Brings any stored scene JSON up to the current schema version, then validates it.
 * Throws SceneVersionError for unknown/future versions and ZodError for invalid content.
 */
export function migrateScene(
  input: unknown,
  registry: readonly SceneMigration[] = migrations,
): Scene {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new SceneVersionError("Scene JSON must be an object");
  }
  let current = input as Record<string, unknown>;
  let version = readVersion(current);

  if (version > SCHEMA_VERSION) {
    throw new SceneVersionError(
      `Scene schemaVersion ${version} is newer than supported version ${SCHEMA_VERSION}`,
    );
  }

  while (version < SCHEMA_VERSION) {
    const step = registry.find((m) => m.from === version);
    if (!step) {
      throw new SceneVersionError(`No migration from schemaVersion ${version}`);
    }
    current = step.migrate(current);
    const next = readVersion(current);
    if (next !== version + 1) {
      throw new SceneVersionError(
        `Migration from ${version} produced schemaVersion ${next}, expected ${version + 1}`,
      );
    }
    version = next;
  }

  return scene.parse(current);
}
