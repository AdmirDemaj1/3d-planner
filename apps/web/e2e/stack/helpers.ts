import { randomUUID } from "node:crypto";
import { type APIRequestContext, type Page, expect } from "@playwright/test";

export const API_URL = process.env["E2E_API_URL"] ?? "http://localhost:4000";
export const MAILPIT_URL = process.env["E2E_MAILPIT_URL"] ?? "http://localhost:8025";
export const ADMIN_EMAIL = process.env["ADMIN_EMAIL"] ?? "admin@homecraft.local";
export const ADMIN_PASSWORD = process.env["ADMIN_PASSWORD"] ?? "change-me-admin-local-only";
export const PASSWORD = "correct horse battery staple";

export function uniqueEmail(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}@example.com`;
}

export const PDF = {
  name: "trade-licence.pdf",
  mimeType: "application/pdf",
  buffer: Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"),
};

export async function signUpUi(
  page: Page,
  email: string,
  name = "Test User",
  next?: string,
): Promise<void> {
  await page.goto(next ? `/en/sign-up?next=${encodeURIComponent(next)}` : "/en/sign-up");
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(next ? new RegExp(`${next.split("?")[0]}`) : /\/en\/account$/);
}

export async function signInUi(page: Page, email: string, password = PASSWORD): Promise<void> {
  await page.goto("/en/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/en\/account$/);
}

/** Signs in through the API and returns an access token (for direct 403 checks). */
export async function apiToken(
  request: APIRequestContext,
  email: string,
  password = PASSWORD,
): Promise<string> {
  const res = await request.post(`${API_URL}/v1/auth/login`, { data: { email, password } });
  expect(res.ok()).toBe(true);
  return (await res.json()).accessToken as string;
}

interface MailpitSummary {
  ID: string;
}

/** Waits for the newest email to `to` in Mailpit and returns its first link containing `pathPart`. */
export async function linkFromLatestEmail(
  request: APIRequestContext,
  to: string,
  pathPart: string,
): Promise<string> {
  let link: string | undefined;
  await expect
    .poll(
      async () => {
        const search = await request.get(`${MAILPIT_URL}/api/v1/search`, {
          params: { query: `to:"${to}"` },
        });
        const messages = ((await search.json()) as { messages: MailpitSummary[] }).messages ?? [];
        if (!messages.length) return null;
        const message = await request.get(`${MAILPIT_URL}/api/v1/message/${messages[0]!.ID}`);
        const text = ((await message.json()) as { Text: string }).Text;
        link = text.match(new RegExp(`https?://\\S*${pathPart}\\S*`))?.[0];
        return link ?? null;
      },
      { timeout: 15_000, message: `email to ${to} with a ${pathPart} link` },
    )
    .not.toBeNull();
  return link!;
}

/** Turns an absolute link from an email into a path on the app under test. */
export function pathOf(link: string): string {
  const url = new URL(link);
  return url.pathname + url.search;
}

/** Plan point (mm) to page pixels on the 2D canvas. */
export async function mmToPage2d(
  page: Page,
  x: number,
  z: number,
): Promise<{ x: number; y: number }> {
  const canvas = page.getByTestId("plan-canvas");
  const box = (await canvas.boundingBox())!;
  const [scale, ox, oy] = await Promise.all(
    ["data-scale", "data-ox", "data-oy"].map(async (a) => Number(await canvas.getAttribute(a))),
  );
  return { x: box.x + ox! + x * scale!, y: box.y + oy! + z * scale! };
}
