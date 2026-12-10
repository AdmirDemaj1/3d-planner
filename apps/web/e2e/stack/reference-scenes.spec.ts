import { expect, test } from "@playwright/test";
import { API_URL, apiToken, signUpUi, uniqueEmail } from "./helpers";

/**
 * Realism review (Sprint 13): renders 10 reference scenes (sample homes, furnished by the AI
 * designer's demo catalog where a room is furnished) at high quality, in the 3D view and in the
 * tour, into `reference-scenes/` for a person to sign off. Opt-in: REFERENCE_SCENES=1.
 */
const SAMPLES = [
  "studio-compact",
  "studio-bright",
  "one-bedroom-compact",
  "one-bedroom-spacious",
  "two-bedroom-compact",
  "two-bedroom-family",
  "three-bedroom",
  "villa-ground-floor",
  "office-open-plan",
  "room-living-5x4",
];

test.skip(!process.env["REFERENCE_SCENES"], "set REFERENCE_SCENES=1 to render the review set");

test("render the 10 reference scenes for visual review", async ({ page, request }) => {
  test.setTimeout(300_000);
  const email = uniqueEmail("review");
  await signUpUi(page, email, "Rae Reviewer");
  const headers = { Authorization: `Bearer ${await apiToken(request, email)}` };
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const sample of SAMPLES) {
    const home = await (
      await request.post(`${API_URL}/v1/homes`, {
        headers,
        data: { name: sample, sampleSlug: sample },
      })
    ).json();
    const designId = home.designs[0].id as string;
    await page.goto(`/en/planner/${designId}?quality=high`);
    await page.getByTestId("view-3d").click();
    await expect(page.getByTestId("plan-3d")).toHaveAttribute("data-ready", "1", {
      timeout: 30_000,
    });
    await page.waitForTimeout(2000);
    await page.getByTestId("plan-3d").screenshot({ path: `reference-scenes/${sample}-3d.png` });
    await page.goto(`/en/planner/${designId}/tour?quality=high`);
    await expect(page.getByTestId("tour-view")).toHaveAttribute("data-x", /\d+/, {
      timeout: 30_000,
    });
    await page.waitForTimeout(2000);
    await page.getByTestId("tour-view").screenshot({ path: `reference-scenes/${sample}-tour.png` });
  }
});
