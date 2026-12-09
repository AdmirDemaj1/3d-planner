import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { API_URL, apiToken, signUpUi, uniqueEmail } from "./helpers";

const here = path.dirname(fileURLToPath(import.meta.url));
const PLAN = path.join(here, "..", "fixtures", "floor-plan.png");
// Ground truth of the fixture (services/vision synthetic seed 2): 14.60 × 10.70 m, 3 rooms.
const WIDTH_MM = 14600;
const DEPTH_MM = 10700;

const area = (text: string | null) => Number((text ?? "").replace(/[^\d.]/g, ""));

test.describe("Sprint 8: floor plan upload and recognition", () => {
  test("acceptance: upload → recognition → mandatory calibration → accept and edit", async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const email = uniqueEmail("upload");
    await signUpUi(page, email, "Uma Uploader");
    await page.goto("/en/planner");
    await page.getByTestId("upload-plan-link").click();
    await expect(page).toHaveURL(/\/en\/planner\/upload$/);

    await page.getByTestId("plan-file").setInputFiles(PLAN);
    await expect(page).toHaveURL(/\/en\/planner\/upload\?job=[0-9a-f-]{36}$/);
    const overlay = page.getByTestId("recognition-overlay");
    await expect(overlay).toBeVisible({ timeout: 90_000 });
    await expect(page.getByTestId("detected-wall").first()).toBeAttached();
    expect(await page.getByTestId("detected-wall").count()).toBeGreaterThanOrEqual(6);
    expect(await page.getByTestId("detected-opening").count()).toBeGreaterThanOrEqual(3);

    // With an Anthropic key, Claude reads the dimension text and proposes the scale; without one
    // the plan is not calibrated and accepting is blocked. Both setups are valid.
    const required = page.getByTestId("calibration-required");
    const proposed = page.getByTestId("calibration-status");
    await expect(required.or(proposed)).toBeVisible();
    if (await required.isVisible()) {
      await expect(page.getByTestId("accept-plan")).toBeDisabled();
    } else {
      await expect(proposed).toContainText("Read from");
      // The automatic scale must give the right size: within 3 % of the true area.
      const auto = area(await page.getByTestId("upload-total-area").textContent());
      const real = (WIDTH_MM * DEPTH_MM) / 1e6;
      expect(Math.abs(auto - real) / real).toBeLessThan(0.03);
    }

    // Calibrate by hand: click both ends of the top exterior wall (its centreline is 14.60 m).
    const jobId = new URL(page.url()).searchParams.get("job")!;
    const token = await apiToken(request, email);
    const job = await (
      await request.get(`${API_URL}/v1/ai-jobs/${jobId}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json();
    const walls = job.result.walls as { id: string; a: [number, number]; b: [number, number] }[];
    const top = walls
      .filter((w) => w.a[1] === w.b[1])
      .sort((x, y) => x.a[1] - y.a[1] || Math.abs(y.b[0] - y.a[0]) - Math.abs(x.b[0] - x.a[0]))[0]!;
    const box = (await overlay.boundingBox())!;
    const scale = box.width / Number(await overlay.getAttribute("data-width"));
    await page.getByTestId("tool-calibrate").click();
    for (const p of [top.a, top.b])
      await page.mouse.click(box.x + p[0] * scale, box.y + p[1] * scale);
    await expect(page.getByTestId("calibration-line")).toBeAttached();
    await page.getByTestId("calibration-length").fill(String(WIDTH_MM / 10));
    await page.getByTestId("apply-calibration").click();
    await expect(page.getByTestId("calibration-status")).toContainText(
      "Set from your line of 1460 cm",
    );

    // The user sanity-checks the areas: within 1.5 % of the true 14.60 × 10.70 m.
    const total = area(await page.getByTestId("upload-total-area").textContent());
    expect(
      Math.abs(total - (WIDTH_MM * DEPTH_MM) / 1e6) / ((WIDTH_MM * DEPTH_MM) / 1e6),
    ).toBeLessThan(0.015);
    await expect(page.getByTestId("summary-room")).toHaveCount(3);

    // A wrong wall can be removed (and brought back) before accepting.
    const interior = page.locator(
      `[data-testid="detected-wall"][data-wall-id="${walls.find((w) => w.id !== top.id && w.a[0] === w.b[0] && w.a[0] > top.a[0] + 20 && w.a[0] < top.b[0] - 20)!.id}"]`,
    );
    await page.getByTestId("tool-remove-walls").click();
    await interior.dispatchEvent("click");
    await expect(interior).toHaveAttribute("data-excluded", "true");
    await expect(page.getByTestId("summary-room")).toHaveCount(2);
    await interior.dispatchEvent("click");
    await expect(page.getByTestId("summary-room")).toHaveCount(3);

    await page.getByLabel("Home name").fill("Recognised villa");
    await expect(page.getByTestId("accept-plan")).toBeEnabled();
    await page.getByTestId("accept-plan").click();

    // The plan opens in the editor, scaled, and can be edited like any other.
    await expect(page).toHaveURL(/\/en\/planner\/[0-9a-f-]{36}$/);
    await expect(page.getByTestId("editor-title")).toHaveText("Recognised villa");
    await page.getByTestId("tab-plan").click();
    await expect(page.getByTestId("room-row")).toHaveCount(3);
    const editorTotal = area(await page.getByTestId("total-area").textContent());
    expect(Math.abs(editorTotal - total)).toBeLessThan(0.05);
  });

  test("a file that is not a plan is refused with a clear message", async ({ page }) => {
    await signUpUi(page, uniqueEmail("upload-bad"), "Bo Badfile");
    await page.goto("/en/planner/upload");
    await page.getByTestId("plan-file").setInputFiles({
      name: "plan.png",
      mimeType: "image/png",
      buffer: Buffer.from("not really a png"),
    });
    await expect(page.getByTestId("upload-error")).toHaveText(
      "Upload a PNG, JPEG or PDF floor plan.",
    );
  });
});
