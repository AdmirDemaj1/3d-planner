// Creates (or promotes) the platform admin from ADMIN_EMAIL / ADMIN_PASSWORD. Idempotent.
// Usage: pnpm --filter @homecraft/api admin:create   (also run by the compose api-migrate job)
import "dotenv/config";
import { hash } from "@node-rs/argon2";
import { PrismaPg } from "@prisma/adapter-pg";
import { ARGON2_OPTIONS } from "../auth/password.service.js";
import { PrismaClient } from "../generated/prisma/client.js";

const email = process.env["ADMIN_EMAIL"]?.trim().toLowerCase();
const password = process.env["ADMIN_PASSWORD"];
const databaseUrl = process.env["DATABASE_URL"];

if (!email || !password) {
  console.log("create-admin: ADMIN_EMAIL / ADMIN_PASSWORD not set — skipping.");
  process.exit(0);
}
if (password.length < 10) {
  console.error("create-admin: ADMIN_PASSWORD must be at least 10 characters.");
  process.exit(1);
}
if (!databaseUrl) {
  console.error("create-admin: DATABASE_URL is not set.");
  process.exit(1);
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
try {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    if (!existing.roles.includes("admin")) {
      await prisma.user.update({ where: { id: existing.id }, data: { roles: { push: "admin" } } });
      console.log("create-admin: existing user promoted to admin.");
    } else {
      console.log("create-admin: admin already exists.");
    }
  } else {
    await prisma.user.create({
      data: {
        email,
        name: "Platform admin",
        roles: ["shopper", "admin"],
        passwordHash: await hash(password, ARGON2_OPTIONS),
        emailVerifiedAt: new Date(),
      },
    });
    console.log("create-admin: admin created.");
  }
} finally {
  await prisma.$disconnect();
}
