import { test, expect } from "./fixture.mjs";
import { open } from "./timeline.mjs";
import { hoverMessage } from "./message-actions.mjs";

const earlier = "33333333-3333-4333-8333-333333333333";
// Native identity custody is scripted; the composer, send and archive flows stay real.
test.use({
  productionBroker: true,
  // Advertise NIP-29, so the prepared Ask draft can start a chat.
  channelCreation: true,
  localAgentActivity: true,
  channelIds: ["alpha", "beta", earlier],
  channelNames: { [earlier]: "Earlier with Honey" },
  soloChannels: [earlier],
  ownSoloChannels: [earlier],
  // Overflow the transcript to exercise bringing each new question into view.
  historyCounts: { alpha: 2, beta: 0, [earlier]: 8 },
  video: "on",
});

test("an Ask chat brings follow-ups into view and disappears after archiving", async ({
  page,
  app,
}) => {
  const agent =
    "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
  app.serveMembers(earlier, [agent]);
  await page.goto(app.origin);
  await expect
    .poll(() =>
      page.evaluate(
        (key) => !!window.localAgentFixture?.services().agents.find(key),
        agent,
      ),
    )
    .toBe(true);
  await page.evaluate(
    async ({ channel, agent }) => {
      const session = window.localAgentFixture
        .services()
        .relay.snapshot().session;
      await session.sidebarPreferences.ensure();
      await session.sidebarPreferences.createAndAssign(channel, {
        id: `ask-agent:${agent}`,
        name: "Chats with Local tester",
      });
    },
    { channel: earlier, agent },
  );
  const ask = page.getByRole("button", { name: "Ask an agent", exact: true });
  const panel = page.getByRole("dialog", { name: "Ask an agent", exact: true });
  const recent = panel.getByRole("button", {
    name: "Earlier with Honey",
    exact: true,
  });
  await ask.click();
  await recent.click();
  const composer = panel.getByRole("textbox", {
    name: "Message Local tester",
    exact: true,
  });
  await expect(composer).toBeEditable();
  const transcript = panel.getByRole("region", { name: "Chat messages" });
  const send = panel.getByRole("button", { name: "Send message", exact: true });
  await expect(send).toBeVisible();
  await expect(send).toBeDisabled();
  await composer.fill("Continue this chat");
  await send.click();
  await expect
    .poll(() =>
      app.report.publications.some(({ event }) =>
        event.content.includes("Continue this chat"),
      ),
    )
    .toBe(true);
  await expect(composer).toHaveText("");
  await expect(
    transcript.getByText("Continue this chat", { exact: true }),
  ).toBeInViewport();
  // A sent question opens answer-sized space in the transcript while the
  // compact follow-up field stays below it.
  const question = transcript.locator("[data-ask-message]").filter({
    hasText: "Continue this chat",
  });
  await expect
    .poll(async () => {
      const [history, message] = await Promise.all([
        transcript.boundingBox(),
        question.boundingBox(),
      ]);
      return !!history && !!message && Math.abs(message.y - history.y) < 16;
    })
    .toBe(true);
  const response = "Here is the answer. ".repeat(120);
  app.append("primary", earlier, response, true, false);
  await expect(
    transcript.getByText(response.trim(), { exact: true }),
  ).toBeVisible();
  // Deliberately read older content; another reply must not pull us to the tail.
  await transcript.evaluate((node) => {
    node.scrollTop = 0;
  });
  app.append("primary", earlier, "One more detail", true, false);
  await expect(
    transcript.getByText("One more detail", { exact: true }),
  ).toBeAttached();
  await expect
    .poll(() => transcript.evaluate((node) => node.scrollTop))
    .toBe(0);
  await composer.fill("And what next?");
  await send.click();
  await expect(
    transcript.getByText("And what next?", { exact: true }),
  ).toBeInViewport();
  await composer.fill("Keep this draft");
  // Escape first returns from the conversation to recents, then closes Ask.
  await page.keyboard.press("Escape");
  await expect(recent).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await ask.click();
  await recent.click();
  await expect(composer).toHaveText("Keep this draft");
  await composer.fill("");
  await panel
    .getByRole("button", { name: "Chat actions", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Archive chat", exact: true })
    .click();
  await expect(panel).toHaveCount(0);
  await ask.click();
  await expect(recent).toHaveCount(0);
});

async function dragAgent(
  page,
  ask,
  target,
  { cancel = false, valid = true, denied = false, duringDrag, screenshot } = {},
) {
  await target.scrollIntoViewIfNeeded();
  const source = await ask.boundingBox();
  const end = await target.boundingBox();
  expect(source).toBeTruthy();
  expect(end).toBeTruthy();
  await page.mouse.move(
    source.x + source.width / 2,
    source.y + source.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, {
    steps: 12,
  });
  await expect(
    page.getByRole("status").filter({
      hasText: denied
        ? "This agent can’t access this conversation"
        : valid
          ? "Release to ask about"
          : "Drop on a message",
    }),
  ).toBeVisible();
  await duringDrag?.();
  if (screenshot) await page.screenshot({ path: screenshot });
  if (cancel) await page.keyboard.press("Escape");
  await page.mouse.up();
}

test("private source denial stops a drop and follows visibility changes during a drag", async ({
  page,
  app,
}) => {
  app.setChannelMetadata("alpha", [
    ["name", "Alpha"],
    ["t", "stream"],
    ["public"],
  ]);
  await open(page, app);
  const ask = page.getByRole("button", { name: "Ask an agent", exact: true });
  const panel = page.getByRole("dialog", { name: "Ask an agent", exact: true });
  const prompt = panel.getByRole("textbox");
  await dragAgent(page, ask, page.locator('[data-channel-id="beta"]'));
  await prompt.pressSequentially("Keep my existing draft");
  await page.keyboard.press("Escape");
  const message = app.append(
    "primary",
    "alpha",
    "Private source excerpt must not enter the draft",
  );
  const target = page
    .locator(`[data-message-id="${message.id}"]`)
    .getByText("Private source excerpt must not enter the draft", {
      exact: true,
    });
  await dragAgent(page, ask, target, {
    duringDrag: async () => {
      app.setChannelMetadata("alpha", [
        ["name", "Alpha"],
        ["t", "stream"],
        ["private"],
      ]);
      await expect(
        page
          .getByRole("status")
          .filter({ hasText: "This agent can’t access this conversation" }),
      ).toBeVisible();
    },
  });
  await expect(panel).toHaveCount(0);
  await dragAgent(page, ask, target, { denied: true });
  await expect(panel).toHaveCount(0);
  await ask.click();
  await expect(prompt).toContainText("Keep my existing draft");
  const draft = await prompt.evaluate((element) => element.value);
  expect(draft).toContain("buzz://channel/beta");
  expect(draft).not.toContain(message.id);
  expect(draft).not.toContain("Private source excerpt");
  expect(
    app.report.publications.filter(({ event }) => event.kind === 9),
  ).toHaveLength(0);
});

// Pointer capture, hit testing and release/click ordering require a real browser.
test("dragging the agent onto content adds its link without sending", async ({
  page,
  app,
}, testInfo) => {
  app.serveMembers(earlier, [
    "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
  ]);
  await open(page, app);
  const ask = page.getByRole("button", { name: "Ask an agent", exact: true });
  await expect(ask).toHaveAttribute("data-ask-draggable", "");
  const panel = page.getByRole("dialog", { name: "Ask an agent", exact: true });
  const prompt = panel.getByRole("textbox");
  const expectDraft = (link) =>
    expect
      .poll(() => prompt.evaluate((element) => element.value))
      .toContain(link);
  const drag = (target, options) => dragAgent(page, ask, target, options);
  const root = app.append("primary", "alpha", "Ask about this message");
  const row = page.locator(`[data-message-id="${root.id}"]`);
  const bubble = row.getByText("Ask about this message", { exact: true });
  await expect(bubble).toBeVisible();
  await drag(
    page.getByRole("button", { name: "Channel actions", exact: true }),
    { valid: false },
  );
  await expect(panel).toHaveCount(0);
  await drag(bubble, {
    cancel: true,
    screenshot: testInfo.outputPath("message-drag.png"),
  });
  await expect(panel).toHaveCount(0);
  await drag(bubble);
  const messageLink = `buzz://message?channel=alpha&id=${root.id}`;
  await expectDraft(messageLink);
  await expect(
    panel.getByText(
      "Solo preferences or channel creation are unavailable. Your draft is saved.",
      { exact: true },
    ),
  ).toHaveCount(0);
  const messageReference = prompt
    .locator("[data-source]")
    .filter({ hasText: "Ask about this message" });
  await expect(messageReference).toBeVisible();
  await prompt.pressSequentially("Explain this");
  await expectDraft(messageLink);
  await page.screenshot({ path: testInfo.outputPath("attached-message.png") });
  await prompt.evaluate((element) => {
    const source = element.querySelector("[data-source]").dataset.source;
    element.setSelectionRange(0, source.length);
  });
  await prompt.press("Backspace");
  await expect(messageReference).toHaveCount(0);
  await expect
    .poll(() => prompt.evaluate((element) => element.value))
    .not.toContain(messageLink);
  await expect(prompt).toContainText("Explain this");
  await page.keyboard.press("Escape");
  const beta = page.locator('[data-channel-id="beta"]');
  await drag(beta);
  await expect(prompt).toContainText("Explain this");
  await expectDraft("buzz://channel/beta");
  await page.screenshot({ path: testInfo.outputPath("sidebar-drop.png") });
  await page.keyboard.press("Escape");
  // A Solo item in the left nav uses the same address as its Copy link action.
  await drag(page.locator(`[data-solo-destination-id="${earlier}"]`));
  await expectDraft(`buzz://channel/${earlier}`);
  await page.keyboard.press("Escape");
  await hoverMessage(row);
  await row.getByRole("button", { name: "Reply", exact: true }).click();
  const thread = page.getByRole("region", { name: "Thread messages" });
  await expect(thread.locator(`[data-message-id="${root.id}"]`)).toBeVisible();
  await expect(thread).toHaveAttribute("aria-busy", "false");
  const title = page.getByRole("tab", {
    name: "Ask about this message",
    exact: true,
  });
  await drag(title);
  await expectDraft(messageLink);
  await expectDraft("buzz://channel/beta");
  await expect(prompt).toContainText("Explain this");
  await page.keyboard.press("Escape");
  const url = `buzz://repo?owner=${"a".repeat(64)}&d=example`;
  const object = app.append("primary", "alpha", `[Example repository](${url})`);
  const objectLink = page
    .locator(`[data-message-id="${object.id}"]`)
    .getByRole("link", { name: "Example repository" });
  await expect(objectLink).toBeVisible();
  await drag(objectLink);
  await expectDraft(url);
  await page.keyboard.press("Escape");
  // A plain click still opens the normal prompt after a drag.
  await ask.click();
  await expect(prompt).toBeEditable();
  await page.keyboard.press("Escape");
  await page.reload();
  await ask.click();
  await expect(prompt.getByText("Beta", { exact: true })).toBeVisible();
  await expectDraft("buzz://channel/beta");
  await expect(prompt).toContainText("Explain this");
  expect(
    app.report.publications.filter(({ event }) => event.kind === 9),
  ).toHaveLength(0);
});

test.describe("inline threads", () => {
  test.use({ threadPlacement: "inline" });
  test("the agent can attach a thread from its sheet title", async ({
    page,
    app,
  }, testInfo) => {
    await page.setViewportSize({ width: 800, height: 900 });
    await open(page, app);
    await page.evaluate(() => {
      document.documentElement.classList.add("dark");
      document.documentElement.dataset.colorMode = "dark";
      document.documentElement.style.fontSize = "20px";
    });
    const root = app.append("primary", "alpha", "Explain this inline thread");
    const row = page.locator(`[data-message-id="${root.id}"]`);
    await hoverMessage(row);
    await row.getByRole("button", { name: "Reply", exact: true }).click();
    const history = page.getByRole("region", { name: "Thread messages" });
    await expect(history).toHaveAttribute("aria-busy", "false");
    const title = page.locator("[data-ask-thread]");
    const ask = page.getByRole("button", { name: "Ask an agent", exact: true });
    await dragAgent(page, ask, title, {
      screenshot: testInfo.outputPath("inline-thread-drag.png"),
    });
    const prompt = page
      .getByRole("dialog", { name: "Ask an agent", exact: true })
      .getByRole("textbox");
    await expect
      .poll(() => prompt.evaluate((element) => element.value))
      .toContain(`buzz://message?channel=alpha&id=${root.id}`);
    await expect(
      page.getByText(
        "Solo preferences or channel creation are unavailable. Your draft is saved.",
        { exact: true },
      ),
    ).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath("inline-thread-ask.png"),
    });
    expect(
      app.report.publications.filter(({ event }) => event.kind === 9),
    ).toHaveLength(0);
  });
});

test("a source chat reopens and posts an answer only after reviewing its draft", async ({
  page,
  app,
}, testInfo) => {
  await open(page, app);
  const root = app.append(
    "primary",
    "alpha",
    "A source worth discussing. " +
      "More background for the discussion. ".repeat(12),
  );
  const row = page
    .getByRole("region", { name: "Channel message history", exact: true })
    .locator(`[data-message-id="${root.id}"]`);
  const ask = page.getByRole("button", { name: "Ask an agent", exact: true });
  const panel = page.getByRole("dialog", { name: "Ask an agent", exact: true });
  await dragAgent(
    page,
    ask,
    row.getByText(/A source worth discussing\. More background/),
  );
  const prompt = panel.getByRole("textbox");
  await expect(prompt).toContainText("A source worth discussing");
  await expect(prompt).not.toContainText("More background for the discussion.");
  await prompt.pressSequentially("Explain the tradeoffs");
  await prompt.press("Enter");
  await expect.poll(() => app.report.soloCreations?.length ?? 0).toBe(1);
  const creation = app.report.soloCreations[0];
  const chatId = creation.tags.find(([key]) => key === "h")[1];
  await expect(panel.getByRole("region", { name: "Chat sources" })).toHaveCount(
    0,
  );
  // Source data is ordinary metadata; the prompt remains its only initial message.
  expect(creation.tags.find(([key]) => key === "about")[1]).toContain(root.id);
  await expect
    .poll(
      () =>
        app.report.publications.filter(
          ({ event }) =>
            event.kind === 9 &&
            event.tags.some(([key, id]) => key === "h" && id === chatId),
        ).length,
    )
    .toBe(1);
  const firstMessage = app.report.publications.find(
    ({ event }) =>
      event.kind === 9 &&
      event.tags.some(([key, id]) => key === "h" && id === chatId),
  ).event;
  expect(firstMessage.content).toContain(root.id);
  expect(firstMessage.content).toContain("…");
  expect(firstMessage.content).not.toContain(
    "More background for the discussion.",
  );
  // Wait for the real broker's new-channel subscription before a fixture reply.
  await expect
    .poll(() =>
      app.report.liveRequests.some(({ filters }) =>
        filters.some((filter) => filter["#h"]?.includes(chatId)),
      ),
    )
    .toBe(true);
  app.append(
    "primary",
    chatId,
    "Consider this answer before sharing",
    true,
    false,
  );
  const answer = panel
    .locator("[data-ask-message]")
    .filter({ hasText: "Consider this answer before sharing" });
  await expect(answer).toBeVisible();
  const sourcePosts = () =>
    app.report.publications.filter(
      ({ event }) =>
        event.kind === 9 &&
        event.tags.some(([key, id]) => key === "h" && id === "alpha"),
    );
  expect(sourcePosts()).toHaveLength(0);
  await page.screenshot({ path: testInfo.outputPath("ask-source-answer.png") });
  await panel
    .locator(`a[href="buzz://message?channel=alpha&id=${root.id}"]`)
    .first()
    .click();
  await expect(panel).toHaveCount(0);
  const shortcut = page.getByRole("menuitem", {
    name: "Open your agent chat",
    exact: true,
  });
  const showShortcut = async () => {
    await hoverMessage(row);
    await row
      .getByRole("button", { name: "More message actions", exact: true })
      .click();
    await expect(shortcut).toBeVisible();
  };
  await showShortcut();
  await shortcut.click();
  await expect(answer).toBeVisible();
  await page.reload();
  // A real source composer holds a note before we return the answer.
  await row
    .getByText(/A source worth discussing\. More background/)
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "Reply", exact: true }).click();
  const reply = page.getByRole("textbox", {
    name: "Reply to thread",
    exact: true,
  });
  await reply.fill("My note before the answer");
  // The same private shortcut is also reachable through the context menu.
  await row
    .getByText(/A source worth discussing\. More background/)
    .click({ button: "right" });
  await expect(shortcut).toBeVisible();
  await shortcut.click();
  await expect(answer).toBeVisible();
  await answer.getByRole("button", { name: "Post back", exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(reply).toContainText("My note before the answer");
  await expect(
    page.getByRole("button", { name: "Remove forwarded message", exact: true }),
  ).toBeVisible();
  expect(sourcePosts()).toHaveLength(0);
  await expect(
    page.getByText("Consider this answer before sharing", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("ask-post-back-draft.png"),
  });
  const form = reply.locator("xpath=ancestor::form");
  await form.getByRole("button", { name: "Send message", exact: true }).click();
  await expect.poll(() => sourcePosts().length).toBe(1);
  expect(sourcePosts()[0].event.content).toContain("My note before the answer");
  expect(sourcePosts()[0].event.tags).toContainEqual([
    "e",
    root.id,
    "",
    "reply",
  ]);
});

test("post-back lets the person choose among sources", async ({
  page,
  app,
}) => {
  const agent =
    "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
  const root = app.append(
    "primary",
    "alpha",
    "Choose where this answer belongs",
    false,
  );
  const other = app.append(
    "primary",
    "alpha",
    "A different discussion in the same channel",
    false,
  );
  app.append(
    "primary",
    earlier,
    "An answer with two possible destinations",
    false,
    false,
  );
  app.serveMembers(earlier, [agent]);
  app.setChannelMetadata(earlier, [
    ["name", "A source discussion"],
    ["t", "stream"],
    ["private"],
    ["t", "buzz.solo"],
    ["P", root.pubkey],
    [
      "about",
      `Ask about:\nbuzz://message?channel=alpha&id=${root.id}\nbuzz://message?channel=alpha&id=${other.id}\nbuzz://channel/beta\n\nPost back there only when asked.`,
    ],
  ]);
  await open(page, app);
  await page.evaluate(
    async ({ agent, channel }) => {
      const session = window.localAgentFixture
        .services()
        .relay.snapshot().session;
      await session.sidebarPreferences.ensure();
      await session.sidebarPreferences.createAndAssign(channel, {
        id: `ask-agent:${agent}`,
        name: "Chats with Local tester",
      });
    },
    { agent, channel: earlier },
  );
  await page.getByRole("button", { name: "Ask an agent", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Ask an agent", exact: true });
  await panel
    .getByRole("button", { name: "A source discussion", exact: true })
    .click();
  const answer = panel
    .locator("[data-ask-message]")
    .filter({ hasText: "An answer with two possible destinations" });
  const destination =
    "Message 2 in #Alpha · A different discussion in the same channel";
  await answer.getByRole("button", { name: "Post back…", exact: true }).click();
  await expect(
    page.getByRole("menuitem", { name: "#Beta", exact: true }),
  ).toBeVisible();
  await page.getByRole("menuitem", { name: destination, exact: true }).click();
  await expect(panel).toHaveCount(0);
  const composer = page.getByRole("textbox", {
    name: "Reply to thread",
    exact: true,
  });
  await expect(composer).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Remove forwarded message", exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Thread messages" })
      .locator(`[data-message-id="${other.id}"]`),
  ).toBeVisible();
  expect(
    app.report.publications.filter(({ event }) => event.kind === 9),
  ).toHaveLength(0);
});
