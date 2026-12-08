import { randomUUID } from "node:crypto";
import { type APIRequestContext, expect, test } from "@playwright/test";
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  API_URL,
  MAILPIT_URL,
  PASSWORD,
  apiToken,
  signInUi,
  uniqueEmail,
} from "./helpers";

const RUN = `e2e${randomUUID().slice(0, 8)}`;

async function seedProduct(
  request: APIRequestContext,
  token: string,
  title: string,
  priceAed: number,
  stock: number,
): Promise<{ slug: string; productId: string }> {
  const headers = { Authorization: `Bearer ${token}` };
  const categories = (await (await request.get(`${API_URL}/v1/categories`)).json()) as {
    id: string;
    slug: string;
  }[];
  const product = await (
    await request.post(`${API_URL}/v1/admin/products`, {
      headers,
      data: {
        categoryId: categories.find((c) => c.slug === "sofas-armchairs")!.id,
        titleEn: title,
        titleAr: title,
      },
    })
  ).json();
  await request.post(`${API_URL}/v1/admin/products/${product.id}/variants`, {
    headers,
    data: {
      sku: `${RUN}-${priceAed}`,
      priceMinor: priceAed * 100,
      stock,
      widthMm: 2000,
      depthMm: 900,
      heightMm: 850,
    },
  });
  await request.patch(`${API_URL}/v1/admin/products/${product.id}`, {
    headers,
    data: { status: "published" },
  });
  return { slug: product.slug, productId: product.id };
}

test("Sprint 5: guest cart → sign up (cart merged) → checkout → admin fulfils → shopper sees delivered", async ({
  browser,
  request,
}) => {
  test.setTimeout(90_000);
  const adminToken = await apiToken(request, ADMIN_EMAIL, ADMIN_PASSWORD);
  const sofa = await seedProduct(request, adminToken, `Order sofa ${RUN}`, 2999, 3);
  const lamp = await seedProduct(request, adminToken, `Order lamp ${RUN}`, 199, 10);

  // 1. A guest fills the cart from product pages.
  const page = await (await browser.newContext()).newPage();
  await page.goto(`/en/p/${sofa.slug}`);
  await page.getByTestId("add-to-cart").click();
  await expect(page.getByTestId("added-to-cart")).toBeVisible();
  await expect(page.getByTestId("cart-count")).toHaveText("1");

  await page.goto(`/en/p/${lamp.slug}`);
  await page.getByLabel("Quantity").selectOption("2");
  await page.getByTestId("add-to-cart").click();
  await expect(page.getByTestId("cart-count")).toHaveText("3");

  // 2. Cart: totals and free delivery from AED 2,000.
  await page.getByTestId("cart-button").click();
  await expect(page.getByTestId("cart-line")).toHaveCount(2);
  await expect(page.getByTestId("subtotal")).toHaveText("AED 3,397.00");
  await expect(page.getByTestId("delivery-fee")).toHaveText("Free");
  const lampLine = page.getByTestId("cart-line").filter({ hasText: "Order lamp" });
  await lampLine.getByRole("button", { name: "Decrease quantity" }).click();
  await expect(lampLine.getByTestId("line-quantity")).toHaveText("1");
  await expect(page.getByTestId("total")).toHaveText("AED 3,198.00");

  // 3. Checkout requires an account; the guest cart survives signing up.
  await page.getByTestId("go-to-checkout").click();
  await expect(page).toHaveURL(/\/en\/sign-in\?next=%2Fcheckout/);
  await page.getByRole("link", { name: "Create an account" }).click();
  const email = uniqueEmail("buyer");
  await page.getByLabel("Full name").fill("Bilal Buyer");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/en\/checkout$/);
  await expect(page.getByTestId("total")).toHaveText("AED 3,198.00");

  // 4. Place the order.
  await expect(page.getByLabel("Full name")).toHaveValue("Bilal Buyer");
  await page.getByLabel("Mobile number").fill("+971501234567");
  await page.getByLabel("Emirate").selectOption("sharjah");
  await page.getByLabel("Area").fill("Al Nahda");
  await page.getByLabel("Street").fill("Al Nahda Street");
  await page.getByLabel("Building / villa").fill("Tower 7");
  await page.getByTestId("place-order").click();
  await expect(page).toHaveURL(/\/en\/orders\/HC-\d{6}\?placed=1$/);
  await expect(page.getByTestId("order-placed")).toBeVisible();
  await expect(page.getByTestId("order-status")).toHaveText("Placed");
  await expect(page.getByTestId("order-total")).toHaveText("AED 3,198.00");
  await expect(page.getByTestId("cart-count")).toHaveCount(0);
  const number = page.url().match(/HC-\d{6}/)![0];

  // Confirmation email, and stock was reserved.
  await expect
    .poll(async () => {
      const res = await request.get(`${MAILPIT_URL}/api/v1/search`, {
        params: { query: `to:"${email}"` },
      });
      return ((await res.json()) as { messages: { Subject: string }[] }).messages
        .map((m) => m.Subject)
        .join("|");
    })
    .toContain(number);
  const product = await (await request.get(`${API_URL}/v1/products/${sofa.slug}`)).json();
  expect(product.variants[0].stock).toBe(2);

  // 5. The admin confirms, ships with tracking, and delivers.
  const admin = await (await browser.newContext()).newPage();
  await signInUi(admin, ADMIN_EMAIL, ADMIN_PASSWORD);
  await admin.goto("/en/admin/orders");
  await admin.getByRole("link", { name: number }).click();
  await expect(admin.getByTestId("order-customer")).toHaveText(email);
  await admin.getByRole("button", { name: "Confirm" }).click();
  await expect(admin.getByTestId("order-status")).toHaveText("Confirmed");
  await admin.getByRole("button", { name: "Mark shipped" }).click();
  await admin.getByLabel("Tracking number").fill("ARX-998877");
  await admin.getByRole("button", { name: "Mark shipped" }).last().click();
  await expect(admin.getByTestId("order-status")).toHaveText("Shipped");
  await admin.getByRole("button", { name: "Mark delivered" }).click();
  await expect(admin.getByTestId("order-status")).toHaveText("Delivered");
  await expect(admin.getByText("Paid", { exact: true })).toBeVisible();

  // 6. The shopper sees the whole timeline.
  await page.goto(`/en/orders/${number}`);
  await expect(page.getByTestId("order-status")).toHaveText("Delivered");
  await expect(page.getByTestId("order-timeline").getByRole("listitem")).toHaveCount(4);
  await expect(page.getByText("ARX-998877")).toBeVisible();
  await page.goto("/en/orders");
  await expect(page.getByTestId("orders-table")).toContainText(number);
});
