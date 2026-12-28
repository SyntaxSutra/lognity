import { expect, openDemo, test } from "./helpers";

test("the 3D track in the Crash Laboratory chooses a moment, and agrees with the list", async ({ page }) => {
  test.skip(!!process.env.CI, "GitHub's machines have no graphics card, so there is no 3D to test");
  await page.goto("/app/lab");
  const track = page.locator("[data-3d=ready]", { hasText: "Sync to disk" });
  await expect(track).toBeVisible();
  const at = async (stage: number) => {
    // Locked while an experiment runs, and another test may have started one.
    await expect(track.getByText("Click the track")).toBeVisible({ timeout: 40_000 });
    await track.locator("canvas").scrollIntoViewIfNeeded(); // a banner above can push it out of sight
    const box = (await track.locator("canvas").boundingBox())!;
    await page.mouse.click(box.x + (box.width * (stage + 0.5)) / 6, box.y + box.height * 0.62);
  };
  await at(1);
  await expect(page.getByRole("radio", { name: "Disk full" })).toBeChecked();
  await at(3); // two of them fail here: a second click takes the other one
  await expect(page.getByRole("radio", { name: "Provider timeout" })).toBeChecked();
  await at(3);
  await expect(page.getByRole("radio", { name: "Lost reply" })).toBeChecked();
  await expect(page.getByText("the answer never arrives")).toBeVisible();
});

test("the Crash Laboratory names a normal refund in words, and does not say the engine stopped", async ({
  page,
}) => {
  await page.goto("/app");
  await openDemo(page);
  await page.getByRole("button", { name: "Send a test refund" }).click();
  await expect(page.getByText("What happened?")).toBeVisible();
  await page.goto("/app/lab");
  await expect(page.getByRole("heading", { name: "A test refund" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Progress" })).not.toContainText("Engine stopped");
});

test("everything works without 3D", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.goto("/app/lab");
  await expect(page.getByRole("img", { name: /Failure point/ })).toBeVisible();
  await expect(page.getByText("Click the track")).toHaveCount(0);
  await page.getByRole("radio", { name: "Power cut" }).check();
  await expect(page.getByText("half of the unsynced bytes disappear")).toBeVisible();
  // The empty place of the 3D picture must not lie over the button. Only tries the click.
  await page.getByRole("button", { name: "Run experiment" }).click({ trial: true, timeout: 40_000 });
  await page.goto("/app/playground");
  await page.getByRole("button", { name: "Send 10 at the same time" }).click();
  await expect(page.getByText(/^New refund job-/)).toHaveCount(1);
  await expect(page.getByText(/^Same refund job-.*nothing new$/)).toHaveCount(9);
  await expect(page.getByText("payment in the simulator's record", { exact: true })).toBeVisible(); // one, not "payments"
});

test("the mark under the tabs follows the page, and stands still for people who want that", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/app");
  const nav = page.getByRole("navigation", { name: "Main" }).filter({ visible: true });
  for (const name of ["Jobs", "Connect", "Home"]) {
    const link = nav.getByRole("link", { name: new RegExp(`^${name}`) });
    await link.click();
    await expect
      .poll(async () => {
        const [a, b] = [
          await link.boundingBox(),
          await nav.locator("span[aria-hidden]").last().boundingBox(),
        ];
        return Math.abs(a!.x - b!.x) + Math.abs(a!.width - b!.width);
      })
      .toBeLessThan(2);
  }
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  await page.goto("/app/settings");
  await page.getByRole("link", { name: "People" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: "People" })).toBeFocused(); // the tabs stay where they are
});
