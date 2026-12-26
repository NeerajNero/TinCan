/** Search in chat on narrow phones: finds, reads further back on request, and opens a result inside its conversation. */
import { expect, test } from "@playwright/test";

import { collectErrors } from "./violations";

for (const width of [320, 411]) {
  test(`chat search works at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    const errors = collectErrors(page);
    await page.goto("/e2e/chat-search");
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Open search" }).click();
    const sheet = page.getByRole("dialog", { name: "Search in chat" });
    const results = sheet.locator("mark");
    await sheet.getByLabel("Search in chat").fill("mango");
    await expect(results).toHaveText(["Mángo"]);
    await sheet.getByRole("button", { name: "Search older messages" }).click();
    await expect(results).toHaveText(["Mángo", "Mango"]);
    await expect(sheet.getByRole("button", { name: "Search older messages" })).toBeHidden();

    await results.last().click();
    await expect(sheet.getByText("Mango season starts today")).toBeInViewport();
    await expect(sheet.getByText("Message number 131", { exact: true })).toBeAttached();
    await sheet.getByRole("button", { name: "Back to results" }).click();
    await expect(sheet.getByLabel("Search in chat")).toHaveValue("mango");

    await sheet.getByLabel("Search in chat").fill("nowhere");
    await expect(sheet.getByText("Nothing found in your whole chat.")).toBeVisible();
    const doc = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
    expect(doc.scroll).toBeLessThanOrEqual(doc.client);
    expect(errors).toEqual([]);
  });
}
