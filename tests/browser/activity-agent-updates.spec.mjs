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

// Off by default. Once on, threads only the viewer's verified agents answered,
// without a mention, fold into one Agent updates row that opens in place and
// leaves the badge.
test("agent updates fold into one row that opens in place while the setting is on", async ({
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
  // Off by default: every thread lists as its own row and counts.
  await expect(rows).toHaveText([
    /Dana/,
    /Zypo.*Which branch/,
    /Zoord.*The docs are updated/,
    /Zypo.*The build is green again/,
  ]);
  await expect(fold).toHaveCount(0);
  await expect(activityRow(page)).toHaveAccessibleName("Activity 4 unread");
  const toggleFold = async (on) => {
    await openSettings(page);
    await selectSettingsSection(page, "Notifications");
    const setting = page.getByRole("switch", {
      name: "Fold agent-only updates in Activity",
    });
    await expect(setting).toBeChecked({ checked: !on });
    await setting.click();
    await expect(setting).toBeChecked({ checked: on });
    await closeSettings(page);
  };
  await toggleFold(true);
  // A person's reply and an agent's question stay listed; the two agent-only
  // threads share one row where the newer of them sorts.
  await expect(rows).toHaveText([
    /Dana.*The release plan looks good to me/,
    /Zypo.*Which branch do you want\?/,
    /Agent updates.*2 threads.*Zoord and Zypo posted updates\. None of them mention you\./,
  ]);
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await expect(fold).toHaveAccessibleDescription(
    "Zoord and Zypo posted updates. None of them mention you.",
  );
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
  await fold.click();
  await expect(fold).toHaveAttribute("aria-expanded", "false");

  // The hover card counts only what the badge counts, and names the rest apart.
  await openPage(page, "Messages");
  await activityRow(page).hover();
  const card = page.getByRole("dialog", { name: "Activity", exact: true });
  await expect(
    card.getByText("2 unread · 1 mention · 1 thread", { exact: true }),
  ).toBeVisible();
  await expect(
    card.getByText("Plus 2 threads with agent updates in Activity", {
      exact: true,
    }),
  ).toBeVisible();
  await page.mouse.move(900, 450);
  await expect(card).toHaveCount(0);
  await openPage(page, "Activity");

  // Under Unread, reading the row above the closed fold moves focus to it.
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await inbox.getByRole("switch", { name: "Unread", exact: true }).click();
  const question = rows.filter({ hasText: "Which branch do you want?" });
  await question.hover();
  await question.getByRole("button", { name: /^Mark as read / }).click();
  await expect(question).toHaveCount(0);
  await expect(fold).toBeFocused();
  await expect(rows).toHaveText([/Dana/, /Agent updates/]);
  await inbox.getByRole("switch", { name: "Unread", exact: true }).click();

  await toggleFold(false);
  // Off again, every thread lists as its own row and counts again.
  await expect(fold).toHaveCount(0);
  await expect(rows).toHaveText([
    /Dana/,
    /Zypo.*Which branch/,
    /Zoord.*The docs are updated/,
    /Zypo.*The build is green again/,
  ]);
  await expect(activityRow(page)).toHaveAccessibleName("Activity 3 unread");
});
