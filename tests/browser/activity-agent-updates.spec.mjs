import { test, expect } from "./fixture.mjs";
import {
  activityRow,
  closeSettings,
  openPage,
  openSettings,
  selectSettingsSection,
} from "./navigation.mjs";

test.use({
  productionBroker: true,
  readState: true,
  agentUpdates: true,
  historyCounts: { alpha: 1, beta: 1 },
});

// Threads only the viewer's verified agents answered, without a mention, fold
// into one Agent updates row that opens in place and leaves the badge.
test("agent updates fold into one row that opens in place, until the setting is off", async ({
  page,
  app,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(app.origin);
  await openPage(page, "Activity");
  const inbox = page.getByRole("region", { name: "Activity", exact: true });
  await expect(inbox.getByText("Checking recent activity…")).toHaveCount(0);
  const list = inbox.getByRole("list", { name: "Activity", exact: true });
  const rows = list.getByRole("listitem");
  const fold = list.getByRole("button", {
    name: "2 threads with agent updates",
    exact: true,
  });
  // A person's reply and an agent's question stay listed; the two agent-only
  // threads share one row where the newer of them sorts.
  await expect(rows).toHaveText([
    /Dana.*The release plan looks good to me/,
    /Zypo.*Which branch do you want\?/,
    /Agent updates.*2 threads.*Zoord and Zypo posted updates\. None of them mention you\./,
  ]);
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect(activityRow(page)).toHaveAccessibleName("Activity 2 unread");

  await fold.click();
  await expect(fold).toHaveAttribute("aria-expanded", "true");
  await expect(rows).toHaveText([
    /Dana/,
    /Zypo.*Which branch/,
    /Agent updates/,
    /Zoord.*The docs are updated/,
    /Zypo.*The build is green again/,
  ]);
  // Opened, they are still unread and still out of the badge.
  await expect(rows.nth(3)).toHaveAttribute("data-unread", "true");
  await expect(activityRow(page)).toHaveAccessibleName("Activity 2 unread");

  await openSettings(page);
  await selectSettingsSection(page, "Notifications");
  const setting = page.getByRole("switch", {
    name: "Fold agent-only updates in Activity",
  });
  await expect(setting).toBeChecked();
  await setting.click();
  await expect(setting).not.toBeChecked();
  await closeSettings(page);
  // Off, every thread lists as its own row and counts again.
  await expect(fold).toHaveCount(0);
  await expect(rows).toHaveText([
    /Dana/,
    /Zypo.*Which branch/,
    /Zoord.*The docs are updated/,
    /Zypo.*The build is green again/,
  ]);
  await expect(activityRow(page)).toHaveAccessibleName("Activity 4 unread");
});
