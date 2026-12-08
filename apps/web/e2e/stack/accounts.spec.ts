import { expect, test } from "@playwright/test";
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  API_URL,
  PASSWORD,
  PDF,
  apiToken,
  linkFromLatestEmail,
  pathOf,
  signInUi,
  signUpUi,
  uniqueEmail,
} from "./helpers";

test.describe("Sprint 1: accounts, roles and vendor onboarding", () => {
  test("a shopper signs up, stays signed in across reloads, and cannot reach vendor or admin areas", async ({
    page,
    request,
  }) => {
    const email = uniqueEmail("shopper");
    await signUpUi(page, email, "Sara Shopper");
    await expect(page.getByRole("heading", { name: "Your account" })).toBeVisible();

    // The access token is in memory only; the refresh cookie restores the session on reload.
    await page.reload();
    await expect(page.getByLabel("Name")).toHaveValue("Sara Shopper");

    for (const path of ["/en/vendor", "/en/admin/vendors"]) {
      await page.goto(path);
      await expect(page.getByTestId("forbidden")).toBeVisible();
    }

    // Acceptance: the API itself answers 403.
    const token = await apiToken(request, email);
    for (const path of ["/v1/admin/vendors", "/v1/vendor"]) {
      const res = await request.get(`${API_URL}${path}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status()).toBe(403);
    }

    // Sign out ends the session.
    await page.goto("/en/account");
    await page.getByTestId("account-menu").click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.goto("/en/account");
    await expect(page).toHaveURL(/\/en\/sign-in\?next=%2Faccount/);
  });

  test("anonymous visitors are sent to sign-in and come back afterwards", async ({ browser }) => {
    const email = uniqueEmail("returning");
    await signUpUi(await (await browser.newContext()).newPage(), email);
    // A fresh browser (no cookies, no in-flight requests) visits a protected page.
    const page = await (await browser.newContext()).newPage();
    await page.goto("/en/vendor/apply");
    await expect(page).toHaveURL(/\/en\/sign-in\?next=%2Fvendor%2Fapply/);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/en\/vendor\/apply$/);
  });

  test("password reset by email", async ({ page, request }) => {
    const email = uniqueEmail("reset");
    await signUpUi(page, email);
    await page.context().clearCookies();

    await page.goto("/en/forgot-password");
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Send reset link" }).click();
    await expect(page.getByText("reset link is on its way")).toBeVisible();

    const link = await linkFromLatestEmail(request, email, "/reset-password");
    await page.goto(pathOf(link));
    await page.getByLabel("New password", { exact: true }).fill("a completely new passphrase");
    await page.getByLabel("Confirm new password").fill("a completely new passphrase");
    await page.getByRole("button", { name: "Set password" }).click();
    await expect(page).toHaveURL(/\/en\/sign-in\?reset=1/);

    await signInUi(page, email, "a completely new passphrase");
  });

  test("a vendor applies, an admin approves, and the vendor's staff can sign in to the portal", async ({
    browser,
    request,
  }) => {
    const company = `Desert Oak ${Date.now()}`;
    const ownerEmail = uniqueEmail("owner");
    const staffEmail = uniqueEmail("staff");

    // 1. The vendor applies.
    const owner = await (await browser.newContext()).newPage();
    await signUpUi(owner, ownerEmail, "Omar Owner");
    await owner.goto("/en/vendor/apply");
    await owner.getByLabel("Registered company name").fill(company);
    await owner.getByLabel("Trade licence number").fill("CN-7654321");
    await owner.getByRole("button", { name: "Continue" }).click();
    await owner.getByLabel("Trade licence document").setInputFiles(PDF);
    await owner.getByRole("button", { name: "Continue" }).click();
    await owner.getByLabel("Contact phone").fill("+971501234567");
    await expect(owner.getByTestId("application-summary")).toContainText(company);
    await owner.getByRole("button", { name: "Submit application" }).click();
    await expect(owner.getByText("Application submitted")).toBeVisible();

    // Pending vendors cannot use the portal yet.
    await owner.goto("/en/vendor");
    await expect(owner.getByTestId("forbidden")).toBeVisible();

    // 2. An admin reviews and approves.
    const admin = await (await browser.newContext()).newPage();
    await signInUi(admin, ADMIN_EMAIL, ADMIN_PASSWORD);
    await admin.goto("/en/admin/vendors");
    await admin.getByRole("link", { name: company }).click();
    await expect(admin.getByText("CN-7654321")).toBeVisible();
    await expect(admin.locator("iframe[title='Trade licence']")).toBeVisible();
    await admin.getByRole("button", { name: "Approve" }).click();
    await expect(admin.getByTestId("vendor-status")).toHaveText("Approved");

    // 3. The vendor admin opens the portal (a reload picks up the new role) and invites staff.
    await owner.goto("/en/vendor");
    await expect(owner.getByRole("heading", { name: company })).toBeVisible();
    await expect(owner.getByTestId("my-vendor-role")).toHaveText("Vendor admin");
    await owner.getByLabel("Email").fill(staffEmail);
    await owner.getByRole("button", { name: "Send invitation" }).click();
    await expect(owner.getByText(`Invitation sent to ${staffEmail}`)).toBeVisible();
    await expect(owner.getByTestId("invitation-list")).toContainText(staffEmail);

    // 4. Staff accept from the email and sign in to the vendor portal.
    const invite = pathOf(
      await linkFromLatestEmail(request, staffEmail, "/vendor/invitations/accept"),
    );
    const staff = await (await browser.newContext()).newPage();
    await staff.goto(invite);
    await expect(staff).toHaveURL(/\/en\/sign-in\?next=/);
    await staff.getByRole("link", { name: "Create an account" }).click();
    await staff.getByLabel("Full name").fill("Sami Staff");
    await staff.getByLabel("Email").fill(staffEmail);
    await staff.getByLabel("Password").fill(PASSWORD);
    await staff.getByRole("button", { name: "Create account" }).click();
    await expect(staff).toHaveURL(/\/en\/vendor\/invitations\/accept/);
    await staff.getByRole("button", { name: "Accept invitation" }).click();
    await expect(staff).toHaveURL(/\/en\/vendor$/);
    await expect(staff.getByTestId("my-vendor-role")).toHaveText("Staff");
    await expect(staff.getByTestId("team-list")).toContainText(ownerEmail);
    // Staff cannot manage the team.
    await expect(staff.getByRole("button", { name: "Send invitation" })).toHaveCount(0);
  });

  test("sign-in pages render right-to-left in Arabic", async ({ page }) => {
    await page.goto("/ar/sign-in");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("تسجيل الدخول");
  });
});
