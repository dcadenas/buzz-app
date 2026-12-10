# Writing a Buzz plugin

A plugin is a folder with `manifest.json` and one self-contained ES module, `plugin.js`, that exports `inject` (the service names it needs) and `apply(ctx)`. It runs as ordinary, unsandboxed code inside the Buzz desktop app. `apply` must finish within 10 seconds.

API v1 loads one file from a blob URL: no CSS, no assets and no runtime imports. React comes from `ctx.react`, so use classic `React.createElement`; the automatic JSX runtime and bundler chunks don't work.

**Every specific here is a preview and can change between versions.** The reference is the code: the author types in [`src/plugins/author.ts`](https://github.com/block/buzz-app/blob/main/src/plugins/author.ts) and the bundled plugins in [`src/bundled/`](https://github.com/block/buzz-app/tree/main/src/bundled). [Plugins](https://github.com/block/buzz-app/blob/main/docs/plugins.md) says which parts change least. It describes the latest Buzz, which can have services this app doesn't.

## Workflow

1. Write a small first version as plain JS in a folder in your workspace, with no build step. A bundler is worth it only if it emits a single `plugin.js` with classic JSX and no runtime imports.
2. The owner installs it the first time. Either call `plugin_request` with `action` `install` and the folder's absolute path as `repository`, or ask them to open **Settings → Plugins → Manage plugins**, choose **Add**, then **Browse** under Add from folder. It must be **Browse**: a dragged-in folder is copied, so there's nothing to reload.
3. After that, edit the files and call `plugin_reload` with the manifest id. If the new code fails to start, the running revision comes back. Read its `application` result (`applied`, `saved` or `failed`, with `nextStep`). `plugin_status` shows state, errors and what the plugin registered.
4. Reload refuses a changed `manifest.host` or `id`. The owner applies a host change with the plugin's **Update** in Settings; a new id is a new plugin.
5. Check what the user will see, then refine.

## Minimal template

`manifest.json`
```json
{ "id": "example.hello", "name": "Hello", "apiVersion": 1, "description": "Say hello from a plugin page." }
```

`plugin.js`
```js
export const inject = ["react", "pages"];

export function apply(ctx) {
  const React = ctx.react;
  ctx.pages.register({
    id: "main",
    title: "Hello",
    primary: true, // adds a navigation entry; without it the page is search/deep-link only
    component: function Hello() {
      const [count, setCount] = React.useState(0);
      return React.createElement(
        "section",
        { className: "ui-card", style: { padding: "var(--space-panel-inset)" } },
        React.createElement("h1", null, "Hello"),
        React.createElement("button", { type: "button", onClick: () => setCount(count + 1) }, `Clicked ${count} times`),
      );
    },
  });
}
```

## Contract rules

- **Manifest:** `id`, `name`, `apiVersion` (`1`), and optional `description`, `discovery` and `host`. Unknown keys reject the whole folder.
- **Minimum Buzz:** optional `"minBuzzVersion": "1.2.0"` names the oldest Buzz release the plugin runs on, as `MAJOR.MINOR.PATCH`. An older Buzz refuses to install the plugin, or to update, reload or roll it back to that version, and keeps the installed copy. If Buzz is downgraded below it, Buzz keeps the installed plugin but doesn't run it, shows why in Settings, and runs it again once Buzz is updated. Previews and betas count as their release. Development and debug builds (`pnpm tauri dev`, `tauri build --debug`) don't check it; any other bundle checks against its configured version, so a local or distributor release bundle must set its real version (as `--config` does for official releases) or it refuses plugins that need a newer Buzz than `tauri.conf.json` says. A Buzz from before the field rejects it as an unknown key, so it refuses too, with a less helpful message. Buzz doesn't save the field in its list of installed plugins, so downgrading to such a Buzz affects only the plugins that set it. Other manifest fields that a Buzz doesn't know, such as a newer `host` grant, are saved, and after a downgrade they stop that Buzz from reading any installed plugin. Set it when a release starts using host features that older Buzz lacks, instead of feature-detecting them.
- **Plugin id:** lowercase letters, digits, `.` and `-`, starting with a letter, at most 80 bytes, no empty segments, no underscores. Bundled plugins’ IDs are reserved. Use `buzz.*` for new Buzz-owned bundled plugins and a publisher-specific namespace for external plugins. Before bundling an existing plugin under its published ID, verify an upgrade from an installed copy. Updates match on `id`.
- **Contribution ids** (pages, panels, shortcuts and so on) match `/^[a-z0-9][a-z0-9._-]*$/` and are unique within the plugin.
- **No work at module top level.** Do everything in `apply`. Enabled plugins activate even when their page is never opened.
- **Declare every service in `inject`.** `apply` runs only once all are available, so a missing one means it never runs; check `plugin_status` after installing. Optional services (`sidebarSections`, `subjectLift`, `notices`, `pluginInstaller`, `seen`, `tours`, `ui`, `communityJoin`) aren't listed in `inject`: read them with `ctx.reflect.get("name")`, which returns `undefined` on hosts without them.
- **Own everything you start** with `ctx.effect(() => { start(); return () => stop(); })`. Everything you register through `ctx` is removed when the plugin is disabled or replaced.
- **State:** React state resets on reload. The module is evaluated once per revision per app session. Use the `seen` service to remember a one-time experience. A tour or other introduction that opens on its own is declared to the `tours` service in `apply`, then asks it for a turn before opening.
- **Errors:** an invalid `register` call fails activation, and the error shows in Settings and `plugin_status`. Pages and panels render in error boundaries, but loops and global side effects aren't contained.

## Local agent action evidence

`session.agentActivity.snapshot(channelId).local` may include
`lastAction: { turnId: string, sequence: number, occurredAt: number }` on a work
row. `occurredAt` is the host's first observation time in Unix milliseconds;
`turnId` identifies that local attempt and `sequence` increases for distinct
identified harness actions. Match the row's agent, channel, thread and request,
not just its agent. The field is optional and is retained after completion.

This is local evidence, not a heartbeat or a promise of ongoing progress. Replays,
typing, human input and snapshot reads do not refresh it. Unidentified stream
chunks and activity ambiguous between several thread scopes have no action time.
After uncorrelated steering, action evidence is omitted until the next native turn;
acknowledging queued input does not establish which request produced an action.
Use the work row's separate state for queued, running and terminal outcomes.

## Services

Each line is the main call. Read the types for every field.

| Inject | For | Main call |
| --- | --- | --- |
| `pages` | A page, optionally in navigation | `ctx.pages.register({ id, title, component, primary? })` |
| `pages` | A quick view: a body in the host's search-style palette | `ctx.pages.registerQuickView({ id, title, component })`, then `ctx.pages.openQuickView(id)`, for example from a shortcut. The component gets `close()`; call it after opening something. Check that `registerQuickView` exists first; older hosts lack it. |
| `pages` | A group of your rows in Buzz search | `ctx.pages.registerSearchSupplement?.({ id, title, search(request), subscribe? })`, below. Older hosts lack it. |
| `panels` | A side panel for a link or target | `ctx.panels.register({ id, title, matches(target), component })` |
| `settingsCards` | A Settings destination | `ctx.settingsCards.register({ id, title, component })`. The host supplies navigation and the column, not a heading. |
| `accountActions` | An account menu entry | `ctx.accountActions.register({ id, title, component })` |
| `sidebarSections` (optional) | A sidebar card, below | `registerCard({ id, title, component, icon?, actions?, header? })`, or `register({ version: 1, id, title, icon, rows, select })` for a card of rows |
| `conversation` | Composer and message UI | `registerAccessory`, `registerMessage` (with `ownsSurface: true`, a renderer that draws the whole message gets no bubble padding or fill; the host keeps the row's author, time and actions, and puts the bubble back when the renderer fails. Default false; older hosts ignore it; separately, a message carries `messageData`, the JSON string of its current event's one `message-data` tag, for structured cards; like the text, it is whatever the author signed, so parse it defensively. An edit signed by a different key than the original, such as an agent owner's, carries no `messageData`, so the message's `signerId ?? authorId` is always the key that signed it), `registerMessageAction` (optional `group`: `primary`, `share` or the default `more`, and `order`, place it in the message menu; `placement: "toolbar"` adds a hover-toolbar button, and `placement: "open"` makes the action what a tap on a one-line thread title row does instead of opening the thread, while Reply and the reply count still open it. On other rows, such as the title in full in its thread or a reply, an `open` action shows only at its `openFallback`: `toolbar` or `menuItem`. Check `conversation.messageOpenActions === true` first; older hosts list an `open` action in the menu), `registerLink` (props `{ url, written, messageId?, interactive, dismiss? }`; `written` is `"bare"`, `"angle"` or `"labeled"`, and `"angle"` means no preview), `registerLinkPreview` (props include `dismiss?`, present only when the viewer may edit the message; it rewrites that link to `<url>`, or a labeled one to `[label](<url>)`, which gets no card either, and `report?(content)`, where a card says it is `"loading"`, `"found"` or `"empty"`; the host hides empty cards beside one that found something and keeps only the first when all are empty, and a card that never reports counts as found. A message previews only the first five links a renderer claims, and the rest stay plain links. With `drafts: true` the card also previews a link in the composer before it's sent, where `messageId` is absent and `dismiss` rewrites the draft; without it the card waits for the sent message, and the draft shows no card for that link. A link-preview renderer that needs setup first adds `status()`, `subscribe(listener)` and `settings`, its Settings card id; while `status()` is `"needs-setup"` the host draws a card that opens that Settings card), `registerSendGate`, `registerDetailsPolicy` (see [Open details messages](#open-details-messages)), `registerComposerDefault` (see [Default composer recipient](#default-composer-recipient)), and host components under `ctx.conversation.ui` (Markdown, MessageBody for a message's body without its row, with an optional `lines` clamp, DocumentEditor, ImageViewer, MembersDialog, Workspace) |
| `agents` | Agent tools and instructions | `ctx.agents.addTool({ name, description, inputSchema, call })`; `addInstructions({ id, text })`; `wake`; `registerAvatarSource({ id, title, icon, image, component })` adds an avatar picker tab: the component calls `choose(seed)` and the host draws that seed once with `image(seed)` for the preview and Save (see `AgentAvatarSource`); hooks need `host.agentHooks` |
| `shortcuts` | Key bindings | `ctx.shortcuts.register({ id, title, binding, run })` |
| `navigation` | Open a destination | `await ctx.navigation.open({ version: 1, kind: "plugin", pluginId, pageId? })` |
| `notifications` | OS notifications or a macOS Dock count | `ctx.notifications.register({ id, label }).submit({ sourceKey, target, title?, body? })`; `ctx.notifications.dockBadge({ id, count, subscribe, order? })` lets one plugin owner contribute a positive attention count; competing external owners leave the host dot in place. |
| `decisions` | Typed judgments about text | `await ctx.decisions.decide({ state, questions, community })`. It never rejects. |
| `speech` | Speech to text | `ctx.speech.listen({ community, delay?, onText, onPause?, onEnd, onError? })` returns `{ stop, cancel }`; failures arrive on `onError`. `delay` (`minimal`, `low`, `medium`, `high` or `xhigh`) lets the model wait longer for more speech before it writes a word, for more accurate dictation. To be a provider, `ctx.speech.registerProvider(...)`, below. |
| `browser` | An embedded website (macOS) | `ctx.browser.View` inside a panel |
| `pluginInstaller` (optional) | Inspect one installed plugin package digest | `ctx.reflect.get("pluginInstaller")?.getInstallationArtifactHash?.(id)` |
| `conversationFocus` (optional, preview) | The conversation the owner has in view, including a chat or thread in a Channels side tab, and opening a chat beside it | `ctx.reflect.get("conversationFocus")?.snapshot()` gives `{ scope, channelId, threadId?, pane: "main" \| "side" }`, or `undefined` while no conversation is on screen; `subscribe(listener)` tells you when it changes. The side tab counts while the owner works in the side pane. A page's tab from `ctx.conversation.ui.Tabs`, such as a chat or thread opened in Activity, counts as a side tab while it is selected and visible, if the page passes its `navigation` to `Tabs`; `threadId` is the thread's root. `openInSide({ scope, channelId })` opens or selects that chat's side tab and returns `false` when Channels isn't showing a conversation in that community. Fall back to `navigation`'s entry when the service is missing. |
| `notices` (optional) | A notice on any page, with up to three buttons | `await ctx.reflect.get("notices")?.show({ title, description?, actions? }, { signal? })` resolves with the picked action's `id`, or `undefined` if dismissed or aborted. Proceed only on an allow `id`. Pass a tool call's `client.signal` to ask the owner before it runs. |
| `deviceSettings` (optional) | Buzz's own preferences on this device: appearance, clock, names, conversations | `const settings: DeviceSettings \| undefined = ctx.reflect.get("deviceSettings")`, with `DeviceSettings` from `@buzz/author`; `settings?.list()` gives each `{ key, description, schema, value, saved }`; `settings.get(key)`; `settings.set(key, value)` needs `host.deviceSettingWrites: true` in the manifest, takes exactly a schema value, and throws otherwise; reading and subscribing need no grant; `ctx.effect(() => settings.subscribe(listener))` calls `listener()` on any change, including from Settings and other windows, and the effect stops it with the plugin. These are the settings agents change with `settings_set`; change them only when the person asks. Omit `deviceSettingWrites` rather than set it to `false`: a host that doesn't know the key refuses the manifest. The grant tells the owner at install and gates `set`; it is a disclosure and review gate, not a sandbox, since plugins run in the app's JavaScript. It guards against other plugins only as far as they can't reach a granted plugin's scope. A plugin that provides an agent type can also change these settings through its agents' `settings_set`, without the grant. |
| `ui` (optional) | The host's own controls | `Button`, `Input`, `Field`, `Switch`, `Dialog`; on newer hosts `Menu` (check `ui.Menu`), and with `ui.Select` also `Avatar`, `Badge`, `CountBadge`, `Tabs`, `Tooltip`, `PreviewCard`, `Checkbox`, `RadioGroup`, `SettingsGroup`, `SettingsGroupExpand`, `PreferenceRow`, `EmptyState` and `LoadingRegion`; with `ui.Accordion` also `AlertDialog`, `Popover`, `SearchField`, `AvatarStack`, `IconButton`, `SplitButton`, `ValueChip`, `KeyboardShortcut`, `PanelHeader` (for a page, not a panel) and `SwitchPreferenceRow`; with `ui.MessageListRow` also Buzz's composite views: `MessageListRow` (a message in a list, as Activity draws it), `NavigationItem`, `IdentityRow`, `UserStatus` (a person's status by `pubkey`, read from the current community) and `RelativeTime`. For in-page navigation use `Tabs variant="navigation"`, or `NavigationItem` rows with `selected` on the current one. `Menu` takes `items` (`label`, `onSelect`, `tone: "destructive"`, `disabled`), a `label` or `aria-label`, `icon` and `align`. When `ui.menuItemKinds === true`, items may also set `description` or a `kind`; see [Menu items](#menu-items). `SplitButton` takes the same `items`. Props are in `PluginUi` in the author types; values of the wrong type fall back to the default. Fall back to plain elements when a control is missing. |
| `host` | Commands, HTTPS, processes, files | Needs `manifest.host`, below |

One eligible plugin owner can replace the macOS Dock unread dot with a positive,
bounded attention count. Host-shipped plugins take precedence. If none contribute,
exactly one external plugin must contribute for its badges to be eligible.
The lowest finite `order` wins across eligible badges, including badges from
different host-shipped plugins. The contribution key breaks ties.
Buzz displays `1` through `99` directly and shows `99+` for larger counts.
When there is no positive plugin count, Buzz shows the ordinary dot for unread
activity. The host owns permission, validation, ordered native writes,
notification gates, and teardown. The host calls
`count(allows)` after subscribing, when the plugin signals a change, and when
notification gates change. Counts are scoped to the current viewer and selected
community session, so Buzz also re-asks on viewer, community-session, relay
readiness, and channel-access changes. Derive the count from current accessible
session state, and apply `allows(target)` to each conversation before aggregating.
The plugin owns and documents what its number means. Windows, Linux, and browsers
accept the contribution but show no shell badge.

Declare `notifications` in your plugin's `inject` list. In `apply`, check for
`dockBadge` before registering your contribution. Older versions of Buzz can
provide `notifications` without `dockBadge`, so the plugin should skip just the
badge registration and continue its other setup.

```ts
if (typeof ctx.notifications?.dockBadge === "function") {
  ctx.notifications.dockBadge({ id: "attention", count, subscribe });
}
```

Agent tool names match `/^[a-z][a-z0-9_]{0,63}$/` and are unique across plugins; prefix them with your plugin. Changing a tool's name, description or schema restarts some agent sessions. `addInstructions` text is sent on every turn, so keep it short.

In a Solo region, check `ctx.soloNavigation.independentWorkspaces === true`
before registering a source without `composeWorkspaces: true` when you want
native `ui.Workspace` controls and `openWorkspace` selection routing while
leaving ordinary Solo chats and workspace sections in their host sections.
Older hosts omit that property and provide `ui.Workspace` and `openWorkspace`
only when `composeWorkspaces: true`.

In a Solo region, check `ui.headerMenuActions === true` before passing
`headerMenuActions` to `ui.Workspace` or `ui.ChannelGroup`. Each **Actions**
entry has a unique `id`, a `label`, and an `onSelect` callback.
`onSelect` can return a promise. The host reports callback failures in the
heading.

In a Solo channel group, entries follow **View channel details**. An optional
`icon` supplies decorative artwork and `hint` adds short help on focus or hover.
The host rechecks the row’s channel membership before calling `onSelect`.

With `placement: "team-row"`, the channel group uses the native
Team menu and ignores these entries.

Check `ctx.conversation.workspaceSlots?.headerActions === true` when you
render, before passing `headerActions` to `ui.Workspace`. The Channels
workspace renders those controls in the main tab's toolbar, before the
three-dot menu. The flag is absent on an older host or when the active
workspace provider does not declare the slot; keep the controls in your page
then. Use compact icon buttons with an `aria-label` and `title`, and set
`aria-pressed` or `aria-expanded` on a toggle. A plugin that replaces the
workspace with `registerWorkspace(component, { slots })` names the optional
props its component renders.

Check `ctx.conversation.workspaceSlots?.trailing === true` in the same way
before passing `trailing` to `ui.Workspace`. The Channels workspace shows that
content as a card over the bottom of the main tab's history, in its own scroll
layer: scrolling over the card grows it, then slides it up. When your `target`
names a thread, the card sits over that thread's replies, so build it from the
same `channelId` and `threadId` you passed. Render the whole card at rest too,
since growing scrolls it into view: let `expanded` change labels, not what the
card holds. Keep its controls in view with `position: sticky; bottom: 0` and an
opaque background, and draw its outline with a box shadow rather than a bottom
border.

Check `ctx.conversation.workspaceSlots?.aside === true` before passing `aside`
to `ui.Workspace`. The host places it in a box of `asideWidth` (default 320)
over the history's end edge, left of its scrollbar, from the history's top to
the reader's bottom. Docked, the history's rows and the composer keep to the
width beside it; when the reader would get too narrow, it floats over the
history instead, and over the composer's end while open. The box draws nothing
in either mode: draw your own card, let it size to its content,
and scroll inside it when it is taller than the box. Only your content takes
pointer input, so the wheel beside or below it scrolls the history. A popover
escapes over the history only from a portal, as `ui.Menu`'s does.
Drive it from your own header control with `asideOpen` and
`onAsideOpenChange`: docked, it shows by default; floating, it shows only once
opened. The host closes it as it floats, restores the docked state when the
reader widens, and closes the overlay on Escape or a press elsewhere in the
reader, reporting each change. Without that control a floating aside stays
closed. `onAsideFloatingChange` tells you whether it floats, for example to
close it after a pick. Messages under the overlay are not marked read.

Check `ctx.conversation.workspaceSlots?.replyHold === true` before passing
`replyHold` to `ui.Workspace`. Use it while your page confirms that `target` is
still the right destination, for example after opening from a saved copy. The
workspace shows as usual and its composers take typing, but nothing in it
sends until you clear the hold: no messages, no Send to channel and no typing
indicator. Files and voice notes also wait for the release. Clear it once you confirm the target, with the
confirmed `target` in the same render if it changed. Text typed in the main
composer while held belongs to the workspace `id`, not to a conversation. On
release, the host adds it to the confirmed target's draft, after any saved
text. If you never release, it stays with that `id` only, so give each task
or page its own `id`. On an older host, wait to mount the workspace until you
confirm the target.

Check `ctx.conversation.workspaceSlots?.composerDefault === true` before
relying on `composerDefault`, a pubkey such as the agent working on your
page's task. The workspace's main composer, in the thread or channel that
`target` names, starts addressed to it, ahead of any `registerComposerDefault`
answer and the viewer's latest message. It follows the same rules: it tags
only a draft holding nothing the viewer typed, edited or attached, follows a
changed value, and tags it again after a send that addressed no one. A saved
draft keeps its own recipients. Conversations opened beside the main tab, and
the same thread shown in Channels, keep their usual seed. Older hosts ignore
the prop.

For `ctx.agents.ui.Transcript`, give each turn a unique `turnId` that stays the same across reads. Return a new turn when it changes. Leave previously returned turns and their items untouched.

A contributed page can opt into handling **Reload Buzz** (`⌘R` / `Ctrl+R`, or the user's rebound shortcut) while it is the visible, uncovered page by registering a synchronous handler on its `navigation` prop inside an effect (check `navigation?.onReload` for older hosts): `useEffect(() => navigation?.onReload?.(() => { refresh(); return true; }), [navigation])`. Return `true` synchronously to consume the reload and handle async refresh work yourself; return `false` to fall back to Buzz's ordinary community reload. The handler unregisters automatically when the page navigates away, its plugin disables or reloads, or its `navigation.forSession(...)` binding changes; still return the unregister function from `useEffect` cleanup. Pages covered by Settings, another modal, or a focused or covering companion panel stay suspended until uncovered (modeless dialogs leave the page eligible). **Reload Buzz and restart agents** (`⌘⇧R` / `Ctrl+Shift+R`) is unchanged.

### Search supplements

A search supplement adds one group, named by its `title`, to Buzz search.
Search asks `search({ query, scope, limit, signal })` each time the typed text
changes, so answer from data the plugin already holds: never make a relay or
network request per call. Return `{ items, status? }`. Each item has an `id`,
a one-line `label`, an optional one-line `detail` that tells equal labels
apart, and a `target`. `status` is one quiet line below the group.

A `target` must be a version 1 `page` target for one of your own registered
pages, with the request's `scope` and no `join`. The request and its `scope`
are frozen. Search reads only the first `limit` items and drops invalid ones
and repeated ids. If reading the answer throws, the group shows that it could
not load. A row whose page you unregister leaves search. The page's route
validator still decides whether its route applies when the row opens.
`subscribe(listener)` tells search to ask again when your data changes; search
subscribes only while it can ask. From the moment you call the listener until
your next answer arrives, the rows already shown stay in place. A row chosen
then opens once that answer arrives, if it still has the row. Your group keeps
its place even when another group has the same title. Answer within one
second: a slower answer counts as failed, and search aborts its `signal`.
Each search gets its own second, but Enter and Ask wait at most one second
for your answers to the same text: calling the listener does not extend that
wait. Your next answer starts a fresh one.

Search asks only for plain typed text in a connected community: not in a
conversation's search, with filters, or with `ask:`. The group ranks with the
other groups by its best label, and an exact label leads it. Otherwise your
order stands. An exact label also comes before a chat with the same exact
name when no other built-in group has an exact match, so Enter opens your row;
the chat stays in the list. A newer query, a change of community, viewer or connection, or
your plugin stopping aborts the `signal` and stops older rows from opening.

### Installed plugin artifact hash

The optional `pluginInstaller` service has an optional `getInstallationArtifactHash(id)` capability on newer hosts. It returns only the native SHA-256 recorded for that plugin's catalogued revision. The lookup and subscription read catalog state; neither rehashes the current package file, so an `available` result is not a fresh integrity check. The `PluginInstallationArtifactHash` result type is exported from `@buzz/author`:

```js
const installer = ctx.reflect.get("pluginInstaller");
const result = installer?.getInstallationArtifactHash?.("example.helper");
if (result?.status === "available") {
  console.log(result.sha256);
}
```

`available` includes a 64-character lowercase hexadecimal SHA-256 in `sha256`. `absent` means a ready catalog has no matching ID. `unavailable` means the catalog is not ready, the ID is ambiguous, or Buzz cannot confirm a supported stored artifact digest (for example, an errored entry, a bundled plugin, or invalid digest metadata). A disabled external plugin can still have an available digest. Subscribe with `subscribeInstallationStatus(id, listener)` before reading; its callback is an invalidation signal, so re-read the hash when it fires.

Equal recorded digests mean the catalogued revisions have the same package digest. They do not verify current file bytes or prove a common source, publisher, trust level, or version order.

### Route a message link to your page

A versioned page route can define `route.resolveMessageLink(link, signal)`.
Buzz offers an activated message link after it confirms live channel access and
verifies the message and its thread root. `link` contains `scope`, `channelId`,
`messageId`, and `threadRootId`. Both message IDs match for a top-level message.

Return JSON params for your own page, or `undefined` to decline. Buzz keeps the
link's scope and checks the params with `route.validate`. Active pages get offers
in contribution-key order, with a shared budget of up to one second. Honor the
`AbortSignal` when the visit, reader, session, or page registration changes, or
when the budget ends. Your page still checks access to its own data.

If no resolver supplies a valid route in time, Channels opens the message. The
original link address and history visit stay the same. Back and Forward recheck
access and resolve the link again. Settings resumes an ordinary Channels visit.
If Settings covered a contributed page, Buzz rechecks the link and preserves the
page's local state when the same page and route return.

## Speech providers

The host owns speech to text end to end: the microphone, a WebRTC peer
connection with one audio track and an `oai-events` data channel, the
transcript, pauses and the end of a listen. A provider only answers the call.
`ctx.speech.registerProvider({ id, label, description, status, subscribe,
connect, Settings? })` adds it to Settings > Speech to text, and the user
chooses it there. Builderlab is the default; audio never goes to a provider
the user didn't choose.

`connect({ offer, community?, maxSeconds?, delay?, timeoutMs }, { signal })`
gets the host's SDP offer and resolves with `{ outcome: "answered", sdp,
maxSeconds? }`, an OpenAI Realtime transcription session's SDP answer, or
`{ outcome: "failed", reason }`. The session must send Realtime transcription
events (`…delta`, `…completed`, `input_audio_buffer.committed`) and leave turn
detection off: the host commits the audio at each pause and at the end. Use
`delay` as the session's transcription delay if the model has one; otherwise
ignore it. `status()` reports `ready`, `checking`, `unconfirmed` or
`needs-setup`, and `Settings` is its sign-in or setup UI.

## Add custom emoji without replacing an entry

After the user confirms the name and image, check
`session.emoji.addSupportsNoReplace === true` before calling
`session.emoji.add(name, uploadedUrl, { replace: false })`. Older hosts omit
the capability marker. Keep the add action unavailable on those hosts when
replacement would be unsafe.

The call uses the normal custom emoji upload and write permissions. It returns
the normalized shortcode after the host receives publication acknowledgment.
If the viewer's latest known set already contains that name, the call rejects
with `code: "emoji_name_taken"` before signing. Other write errors can leave the
outcome unconfirmed. Check the catalog before offering a retry.

This guard applies to the viewer's own set in the current session. Checks for
built-in and other members' names are advisory. Concurrent writers in other
sessions or devices can still race. The ordinary two-argument `add` retains
its existing replacement behavior.

## Create a channel from a section or template

Check `session.channelCreation.supportsSectionAndTemplate === true` before
passing `section` or `template` to `session.channelCreation.create(input)`.
Older hosts omit the marker and would ignore both fields.

- `section` is a sidebar section's id or name, from
  `session.sidebarPreferences`. The channel is filed there.
- `template` is a channel template's id or name, from
  `session.channelCreation.templates()`, which lists `{ id, name }` as a frozen snapshot; `session.channelCreation.subscribeTemplates(listener)` calls back when it changes.
- A section alone applies its default template, as New channel does in that
  section. A template alone applies that template outside any section. Both
  file the channel in the section with the chosen template.

Ids match first, then trimmed names, ignoring case. Don't pass `setup` with
either field. Identical concurrent calls share one create. Before anything is
written, `create` rejects with `code` `section_not_found`,
`section_ambiguous`, `template_not_found` or `template_ambiguous`. A rejection
without a code, such as sections that couldn't load, may succeed on retry.
Visibility and lifetime (`ttlSeconds`) apply as usual.

## Migration writes

Check `ctx.relay.snapshot().session.supportsMigrationWrites === true` before
starting an import that needs migration labels. Older hosts omit this property.
The property confirms that the host signs the label. Relay support for throttling
depends on the connected community.

Pass `migration: "example-import"` in `session.channelCreation.create(input)`
and in `session.memberAdditions.add(channelId, pubkey, options)`. The host signs
`["migration", source]` on channel creation (kind 9007) and membership additions
(kind 9000). The source must be a nonempty string. The tag classifies workload.
The normal access checks still apply.

The host batches membership additions by source. A migration batch that fails
delivery stops and reports the error. If a successful batch only adds some of
its members, the host keeps the source on individual additions for the rest.
Both calls report relay migration throttling with an error that starts with
`rate-limited:`. Pause the import before issuing another write when you see it.

## Host access (`manifest.host`)

Declare in `manifest.json` the commands, processes, network origins and files your plugin uses, then add `"host"` to `inject`. The host's own APIs only do what's declared, so this is how they get wired up. It isn't a security boundary: plugin code runs in the app and can reach past it.

```json
{
  "id": "example.status",
  "name": "Status",
  "apiVersion": 1,
  "host": {
    "commands": [{ "id": "status", "program": "git", "args": ["status", "--short"] }],
    "networkOrigins": ["https://api.example.com"],
    "processes": [{ "id": "agent", "program": "example-agent" }],
    "files": true
  }
}
```

- `await ctx.host.runCommand("status", input?)` runs a declared command with no shell and a 5 s deadline. It returns stdout, or `null` on failure. The command's environment has `BUZZ_PLUGIN_ID`, the calling plugin's manifest id. It names a well-behaved plugin, not proof: an unsandboxed plugin can call the host command with another plugin's id.
- `await ctx.host.request({ url, method?, headers?, body? })` calls a declared HTTPS origin and returns `{ status, headers, body }`. Plain `fetch` to other origins is blocked, so use this.
- `await ctx.host.writeClipboardText?.(text)` copies plain text the way Buzz does. It needs no grant; check it exists.
- `ctx.host.spawn?.(id, { args?, onStdout? })` starts a declared process (desktop only).
- `files: true` enables `ctx.host.readFile` and `ctx.host.resolveDirectory`.
- `webhookGateway: true` enables `ctx.host.webhookGateway` (desktop only). `relay` is one of the user's communities, by its `wss://` or `https://` origin; `ctx.host` refuses any other before a request, but the native command doesn't, so an unsandboxed plugin can reach the gateway another relay names. The host discovers the community’s gateway with `discover(relay)` and signs calls as the user. `createIntegration(relay, body)` returns the gateway-assigned ID and delivery URL. `putIntegration(relay, integrationId, body)` updates an existing webhook's settings. `putIntegrationSecret(relay, integrationId, body)` sets or rotates its provider signing secret, with the gateway's `operation_id`, next `revision` and `secret`. `listIntegrations(relay, after?)` lists the user’s webhooks. `deleteIntegration(relay, integrationId)` deletes one. Each call rejects on a non-2xx answer, a 2xx that isn't a JSON object, a redirect, a sign-in or proxy page, or a local failure. A rejection carries `status`, the gateway's error `code` and, for a `stale_revision` conflict, the gateway's `current` revision. A write was refused only when `status` is a 4xx and `code` is set. Any other rejection, with or without a `status`, may have been applied, so retry it with the same `operation_id` and revision. A delete has no `operation_id` and a repeat delete returns 404, so after an uncertain delete, a 404 or the webhook's absence from `listIntegrations` means it's gone. The grant names a well-behaved plugin, not proof: an unsandboxed plugin can call the host command with another plugin's id.

Other grants (`mcp`, `managedFiles`, `publicImages`, `publicPages`, `agentHooks`, `agentPromptSections`, `deviceSettingWrites`) are in the types. A host that doesn't know a `host` field refuses the whole manifest.

## UI

- The host supplies the shell, navigation, error boundaries, and the outer surface of panels and Settings. Don't add your own page frame, overlays, global styles or theme. Panels sit in a host card, so render only the body. Pages own their padding and scrolling.
- A link panel can appear in a tab or inline over a conversation. Use the
  plugin or tool name as the registered panel `title`, and keep the item's
  title and actions in the body. When the panel opens as an inline sheet, Buzz
  supplies **Move to side panel** and **Close** in the header.
- Use the `ui` controls for buttons, fields, search, choices, menus, tabs, sections, settings rows, dialogs, confirmations, popovers, hints and empty or loading states. Use `className="ui-card"` for a card, `var(--space-panel-inset)` and `var(--space-2)` for spacing, and inline styles for layout. Plain `h1`–`h3`, `p` and `button` get host styling.
- Use host color tokens (`var(--...)`) so light and dark themes both work. Rely only on the `core` roles in `src/shared/design-system/tokens/registry.ts`; other custom properties, classes and `data-*` attributes are internal.
- Avoid fixed widths; pages can be narrow.
- A page's `badge` can opt its sidebar label into the unread-channel weight by
  rendering `data-navigation-unread="true"` on an element. Remove the marker,
  set it to `"false"`, or render nothing when read to restore the normal weight.
  A count alone does not imply unread state. This changes only the sidebar
  label's weight, not selected-row colors or badges on other surfaces.
- The legacy `buzz.relay-notes/notes` page uses the host's Notes icon even when installed as an external plugin.
- A canonical plugin page link can open beside a conversation if the named
  plugin registers a matching panel with `addressable: true`. Links fall back
  to the plugin page if the panel does not qualify.
- A registered panel can set `linkMenu: { label, icon? }` to add an
  action below the standard link actions when a web link in a draft or sent
  message resolves to that panel. Use a plain-text label of up to 120 characters.
- Call `ctx.panels.useTabTitle(label, icon?, actions?)` inside a panel to set
  its tab title. Optional `{ label, run }` actions appear in its context menu
  while the panel is mounted. Keep the actions array stable across renders.
- For `ctx.agents.ui.Transcript`, set `endedAt` on a finished turn, or supply `outcome` if its end time is unknown. Use `at: 0` for an unknown item timestamp. Omit `completedAt` when a tool's start time is unknown.

### Menu items

Check `ui.menuItemKinds === true` before passing an item with a `kind` or a
`description` to `ui.Menu`. Older hosts show every item with a `label` as a
plain action and drop the rest. An item without a `kind` is an action.

| `kind` | Fields | Notes |
| --- | --- | --- |
| `"checkbox"` | `label`, `checked`, `onCheckedChange`, `description?`, `disabled?` | An independent toggle with a check mark |
| `"radio"` | `label?` or `aria-label`, `value`, `onValueChange`, `options` (`value`, `label`, `description?`, `disabled?`) | One choice; `label` is a heading over the options |
| `"group"` | `label`, `items` | A heading over related items |
| `"submenu"` | `label`, `items`, `disabled?` | Opens beside the row by pointer, Enter or the right arrow; the left arrow closes it |
| `"separator"` | none | A line between groups |
| `"note"` | `text` | Short supporting text, not an item |

Choosing a checkbox or radio option leaves the menu open so the check mark
moves; choosing an action closes it. Keep labels unique among their siblings
and submenus to one level.

```js
items: [
  { kind: "submenu", label: "View", items: [
    { kind: "radio", label: "Order", value: order, onValueChange: setOrder,
      options: [{ value: "plan", label: "Plan order" }, { value: "attention", label: "Attention first" }] },
    { kind: "separator" },
    { kind: "checkbox", label: "Show second line", checked, onCheckedChange: setChecked },
    { kind: "note", text: "Applies to every task." },
  ] },
]
```

## Sidebar cards

A card appears in a community's sidebar. Buzz draws its frame: title, icon,
header `actions`, collapse, dragging it into place, and a Retry when the body
throws. Your `component` draws only the body. Check that `registerCard` exists
first; older hosts have only `register`.

The body gets `target`, what the sidebar has open; `open(destination)`, which
opens it and reports a failure in the card's header; `active()`; and `Row`,
Buzz's own sidebar row (`label`, `icon?`, `trailing?`, `destination`). Use
`Row` for anything that opens somewhere, so it looks, selects and accepts
dragged files like every other row. Draw anything else your own way with host
tokens. A card is as tall as its body up to a limit, and a taller body
scrolls inside the card.

`header: false` draws no title row, so the body is the whole card. Such a
card can't be collapsed and takes no `actions`; its `title` still names it to
assistive technology and in the drag preview, and it is dragged by its body;
a press in a text field, select or editable text edits it instead.
It has no menu, so the keyboard can move its neighbours past it but not the
card itself. An older host ignores `header` and draws the title row.

`register` is a shorthand for a card whose body lists `rows` with `Row`.

When `sidebarSections.soloRegionCards === true`, a plugin that registered a
non-composing Solo region with `soloNavigation.registerSource` can pass its
returned handle as `registerCard({ id, title, icon?, soloRegion })`. Buzz
renders that source's native Solo region body, header actions, workspace and
conversation controls, reveal, and recovery inside the movable card frame
instead of a separate Solo region section. The handle must belong to the same
plugin, its card `title` must match the source's title so reveal and recovery
name the same section, and `component`, `actions`, and `header` are omitted.

## Solo draft titles

`SoloRegionSource.draftHeader(binding, input)` can label a native Solo draft.
It is a pure, optional callback. See [the region contract](../src/features/channel-navigation/solo-navigation-contract.ts)
for inputs and label bounds. Empty output keeps “New chat”; failed or invalid
output also shows a notice. Labels grant no destination or parent authority.
The full path is readable in Chat settings, including when the title is clipped.
Channel panels can use `panels.useTabTitle`.

## Open details messages

`ctx.conversation.registerDetailsPolicy({ id, title, opensByDefault })` opens
longer (details) messages in full where they first show, instead of their
brief with Show more. Conversation contributions are in the **Expect
breakage** tier (see [Plugins](plugins.md)), so this contract may change.

- `opensByDefault(message, { conversationKind, isLatest })` answers `true` to
  open the message. Any other answer leaves it to Buzz, and so does a throw,
  which Buzz logs once per policy. A policy can't collapse a message.
  `message` is a frozen copy.
- Any one policy that answers `true` opens it, whatever the order plugins
  activated in.
- Once opened, it stays open as newer messages arrive, also after the list
  scrolls it away and back. The reader's own Show more or Show less always
  wins. Disabling the plugin doesn't fold messages it already opened; they
  stay open until the reader folds them or the list unmounts them.
- `conversationKind` is `"solo"`, `"dm"` or `"channel"`. Buzz asks only once
  it knows the conversation's kind, so messages shown before then wait. `isLatest` is the last public message in the
  view, a channel's or a thread's (in a thread without replies, the root), not
  the latest details message.
- Buzz asks in channel timelines and threads, including DMs and Solo chats. It
  doesn't ask where a message shows outside a conversation, such as search
  results, activity, huddles or media review, so details messages there keep
  their brief.
- Buzz asks on each render until a policy opens the message, so answer at
  once.
- There is no plugin storage API. To let people turn your policy on or off,
  keep the choice in `localStorage` and offer it on a `settingsCards` card.

## Default composer recipient

`ctx.conversation.registerComposerDefault({ id, recipient, subscribe })` names
who a conversation's top-level composer starts addressed to, such as the agent
that leads a channel. Conversation contributions are in the **Expect breakage**
tier (see [Plugins](plugins.md)), so this contract may change.

- `recipient(channelId, session)` answers a pubkey, or `undefined` for none.
  Buzz tags it only once it is a member of that conversation with a known name.
  Buzz asks on render, so answer at once from local state, and call the
  `subscribe` listener whenever the answer may have changed.
- While the composer holds nothing the viewer typed, edited or attached, the
  default replaces the agents the viewer's latest top-level message notified.
  After a send that leaves the next message addressed to no one, Buzz tags it
  again. Until the viewer changes the draft, the tag follows later answers, and
  Buzz removes it when no default answers.
- A draft the viewer saved keeps its own recipients, including one whose tag
  they removed. Thread replies, edits and composers whose page passes its own
  `defaultMention` are unaffected.
- Buzz asks defaults in contribution-key order and uses the first answer it
  can tag. Any other answer, or a throw, passes to the next.
- Older hosts lack the method, so call it as `registerComposerDefault?.()`.

## Embedded New chat

Pass the page's navigation visit and any initial workspace or agent to
`ctx.conversation.ui.NewChat`. Drafts are shared with Messages. On confirmation,
`onCreated` reports the chat ID and workspace chosen at Send. Wait for the chat
and any requested filing before opening it. If `NewChat` is absent, use Messages' `solo-draft` route.

## Common mistakes

- Any runtime import, including `react` or `react/jsx-runtime`.
- A service missing from `inject`, or an optional one listed there instead of read with `ctx.reflect.get`.
- Work at module top level, or `ctx.react` used outside `apply`.
- Timers, listeners or subscriptions without `ctx.effect`, so they leak across reloads.
- A bundler emitting several chunks, CSS or assets. Only `plugin.js` loads.
- Expecting `plugin_reload` to apply a `manifest.host` change.
- Invalid ids, or an unknown manifest key.
- Expecting React state to survive a reload, or a dragged-in folder to be reloadable.
