import { expect, test } from "./playwright-test.mjs";
import { build, preview } from "./vite-server.mjs";
import react from "@vitejs/plugin-react";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { watchPageErrors } from "./page-errors.mjs";

let server;
let directory;
let url;

test.beforeAll(async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  directory = await mkdtemp(join(tmpdir(), "buzz-reminders-layout-"));
  const config = {
    root,
    configFile: false,
    envFile: false,
    logLevel: "error",
    plugins: [react()],
    build: {
      rollupOptions: {
        input: join(root, "tests/browser/reminders-layout.html"),
      },
      outDir: join(directory, "dist"),
      emptyOutDir: true,
      target: "esnext",
    },
  };
  await build(config);
  server = await preview({
    ...config,
    preview: { host: "127.0.0.1", port: 0, strictPort: true },
  });
  url = `http://127.0.0.1:${server.httpServer.address().port}/tests/browser/reminders-layout.html`;
});
test.afterAll(async () => {
  if (server) await new Promise((resolve) => server.httpServer.close(resolve));
  if (directory) await rm(directory, { recursive: true, force: true });
});

test("Space completes a Today reminder, moves focus to the next row, and updates Done under reduced motion", async ({
  page,
}) => {
  const { errors } = watchPageErrors(page);
  await page.clock.setFixedTime(new Date("2026-10-14T12:00:00Z"));
  await page.goto(`${url}?width=900&demo`);
  const today = page.getByRole("region", { name: "Today", exact: true });
  await page
    .getByRole("region", { name: "Overdue" })
    .getByRole("checkbox")
    .click();
  await expect(page.getByRole("region", { name: "Overdue" })).toHaveCount(0);
  await today.getByRole("checkbox").first().click();
  const done = page.getByRole("region", { name: "Done", exact: true });
  await expect(done.getByRole("button", { name: "Done 2" })).toBeVisible();
  // Keyboard completion is immediate and focus stays on another actionable row.
  await today.getByRole("checkbox").first().focus();
  await page.keyboard.press("Space");
  await expect(today.getByRole("checkbox")).toHaveCount(1);
  await expect(today.getByRole("checkbox")).toBeFocused();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await today.getByRole("checkbox").click();
  await expect(
    page.getByRole("region", { name: "Today", exact: true }),
  ).toHaveCount(0);
  await expect(done.getByRole("button", { name: "Done 4" })).toBeVisible();
  expect(errors).toEqual([]);
});
