import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { GenericContainer, type StartedTestContainer, Wait } from "testcontainers";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
    meiliUrl: string;
  }
}

let container: StartedPostgreSqlContainer | undefined;
let meili: StartedTestContainer | undefined;
export const MEILI_TEST_KEY = "test-meili-master-key-0000";

/**
 * Testcontainers only looks at DOCKER_HOST and /var/run/docker.sock. Docker Desktop alternatives
 * (Rancher Desktop, Colima, OrbStack) expose their socket through the active docker context.
 */
function useActiveDockerContext(): void {
  if (process.env["DOCKER_HOST"]) return;
  try {
    const host = execFileSync(
      "docker",
      ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
      {
        encoding: "utf8",
      },
    ).trim();
    if (host && host !== "unix:///var/run/docker.sock") {
      process.env["DOCKER_HOST"] = host;
      // Inside the VM the daemon socket is still at the standard path (needed by the Ryuk reaper).
      process.env["TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE"] ??= "/var/run/docker.sock";
    }
  } catch {
    // No docker CLI: let Testcontainers report its own error.
  }
}

/** Starts the same Postgres + pgvector image as docker compose and applies all migrations. */
export async function setup(project: TestProject): Promise<void> {
  useActiveDockerContext();
  // Same Meilisearch version as docker compose.
  const meiliStarting = new GenericContainer("getmeili/meilisearch:v1.59.0")
    .withEnvironment({
      MEILI_MASTER_KEY: MEILI_TEST_KEY,
      MEILI_NO_ANALYTICS: "true",
      MEILI_ENV: "development",
    })
    .withExposedPorts(7700)
    .withWaitStrategy(Wait.forHttp("/health", 7700))
    .start();

  container = await new PostgreSqlContainer("pgvector/pgvector:0.8.7-pg18-trixie")
    .withDatabase("homecraft_test")
    .withUsername("homecraft")
    .withPassword("homecraft")
    .start();
  const databaseUrl = container.getConnectionUri();

  const apiDir = fileURLToPath(new URL("../..", import.meta.url));
  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
    cwd: apiDir,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: "pipe",
  });

  meili = await meiliStarting;
  project.provide("databaseUrl", databaseUrl);
  project.provide("meiliUrl", `http://${meili.getHost()}:${meili.getMappedPort(7700)}`);
}

export async function teardown(): Promise<void> {
  await Promise.all([container?.stop(), meili?.stop()]);
}
