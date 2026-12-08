# Plugins

## What they're for

Plugins let people and agents build new product experiences in Buzz with code,
without changing the app. A designer can build an experimental Channels page on
real data, a team can add a rich integration to conversations, and someone with
the installed app can extend it on the fly, with no upstream contribution and no
dev server.

A plugin can be substantial: several pages, panels, settings and agent tools. It
builds with ordinary React components, the session's shared data (channels,
messages, profiles, agents) and a small set of extension points. The app keeps
navigation, Settings, installation and error boundaries, so a plugin whose page
fails to render doesn't take the rest of the app with it.

Bundled plugins and installed ones use the same contracts. Much of the app
(Channels, Agents, Inbox, GitHub, the agent harnesses) is built as bundled
plugins, and those are the best examples.

## Cordis in brief

Plugins run on Cordis (`@deepseek-ai/cordis`), a small library for services and
lifetimes. Each plugin gets a Cordis context, `ctx`:

- **Services.** The app provides everything through named services: `pages`,
  `react`, `shortcuts`, `notifications`, and so on. A plugin lists the ones it
  needs in `inject`, and its `apply(ctx)` runs only once all of them are
  available.
- **Lifetimes.** Everything a plugin registers through `ctx` belongs to it. When
  the plugin is disabled or replaced, or a service it needs goes away, Cordis
  cleans all of it up. Wrap anything else you start (timers, listeners,
  processes) in `ctx.effect(() => cleanup)`, and it's cleaned up the same way.

So a plugin never has to track its own teardown, and an update can swap it out
while the app runs.

## Stability

**Treat every specific as unstable.** The API is a preview tied to the host
version, nothing is promised across versions, and the author types are versioned
`0.0.0-preview.2`. The code is the reference: the author types in
[`src/plugins/author.ts`](../src/plugins/author.ts) and the bundled plugins in
`src/bundled/`.

A plugin that needs a newer host can say so: a manifest's `minBuzzVersion` stops
an older Buzz from installing it, updating to it or running it (see the
[authoring guide](plugin-authoring-guide.md#contract-rules)).

Some parts change less often than others:

- **Steadier:** the envelope (manifest, `inject`/`apply`, `ctx.effect`), owning a
  whole page or panel, host access grants, agent tools (`addTool`), shortcuts,
  notifications, settings cards, the host's UI controls, and opening plugin pages,
  Home and Settings.
- **In between:** decisions, and renderers for links and code blocks.
- **Expect breakage:** the relay session read model, conversation contributions,
  sidebar sections and rows, the conversation in view (`conversationFocus`),
  the Solo region and backdrops, agent hooks and the
  harness kit, artifact storage, the plugin installer, federated identity, the
  browser view, and where pages and panels are placed.

## Trust

**Installing a plugin means trusting its author completely.** Plugins aren't
sandboxed. They run as ordinary JavaScript inside the app, with the same reach as
the app's own code. A plugin can read anything the app can, act as you on the
relay, and reach your machine through the app. The manifest's access list
(commands, processes, network origins, files) says what a plugin means to use so
the host can wire it up. It isn't a boundary, and a plugin that wants to get
around it can. Install only plugins from authors you'd trust with your account
and your computer.

By default, unsigned plugins can run and supplied signatures are always verified.
Set `BUZZ_REQUIRE_PLUGIN_SIGNATURES=1` to require signatures, or use a
[plugin trust file](plugin-trust.md) to allow only signed plugins from specific
publishers. Manage the file with `buzzodz plugin trust`.

### Saved credentials

A plugin can declare credential slots in `host.secrets`. The plugin can show a
host button that opens entry for one when the user activates it, and can clear
it for a Disconnect. Each enabled plugin's
details in Settings also list them with **Set**, **Replace** and **Clear**, for
recovery or a plugin that doesn't ask. Buzz adds a
value only to the plugin's requests that name its slot and match its origin,
method and directory, then removes echoes of it from the text response. "Saved"
means stored under the slot's current policy, not that the provider accepts it.

The value is typed into a separate private window that Buzz opens itself. It
loads only its own built page, with no plugins, app code or network access, and
only that window can save. The main window never sees the value. Cancel, closing
the window, or a plugin change before the new value is written leaves the old
value as it was; once it's written, it stays. Each Save checks the plugin again,
so changes to other plugins or credentials don't block an open form. If this
plugin is off or no longer what the form shows, or its saved value changed since
the form opened, Save refuses; open the form again. If Buzz can't confirm a save
or Reset finished, it says so; check the status rather than trying again.

- The window opens only in a packaged build, debug or release, never from the
  development server, and not while automation is attached. On Windows it
  opens only where WebView2 confirms an InPrivate profile.
- An unreadable credential can't be replaced. **Reset saved credentials**
  deletes the signed-in identity's saved plugin credentials across its profiles
  in this build. Other identities keep theirs.
- Plugins are trusted code in the main window. The plugin API limits each one
  to its own declared slots, but a plugin that calls Buzz's native commands
  directly can check, open a form for, clear or reset any plugin's credentials.
  It still can't read or save a value: only the form's own window submits one.
- Buzz asks the OS to keep the form out of screen captures and, on Windows, turns
  off WebView2's general autofill. Neither is guaranteed, and password managers
  may still offer to fill the field.

Saved values live
outside every app data folder and profile, under the OS account's home in
`.buzz-foundation/plugin-vaults/<build>/`, one vault per signed-in identity.
`.buzz-foundation` may be a link to a folder of your choice, but the folders
Buzz makes inside it can't be links. Every launch creates the build's folder and
its lock file, even before anything is saved, so copies of Buzz can't sign out
while another is running.
Each value is encrypted with that identity's own key from the OS credential
store, bound to its profile, plugin, slot and request policy. The plugin, slot,
profile hash and identity stay readable so management can remove rows without
any key; that metadata is only checked for shape until a row is decrypted.

- A row whose key is missing, denied or wrong is unreadable, never treated as
  absent. Only an explicit reset clears it. Reading never creates a key.
- Changing a slot's request policy, disabling, uninstalling or recovering a
  plugin removes its saved values before the change applies. Changing only a
  label keeps them. While a credential is read for a request, until Buzz hands
  the request to the network, saving, Clear, Reset and plugin management report
  that it's busy, even for an unrelated plugin. After that the request runs on
  its own copy of the value, so they can go ahead, and a sign-out waits for the
  request to end. Settings can still show every status. At most four requests
  run at once.
- A plugin change, page reload, sign-out, Clear or Reset before a request is
  handed to the network stops it, and nothing is sent. After that, Buzz stops
  waiting for the response and discards it; the outcome is unknown and nothing
  is undone. A value saved meanwhile doesn't change a request already sent:
  echoes of the value it was sent with are still replaced. Any plugin change
  before its answer is chosen discards that answer too.
- Sign out removes the departing identity's key and vault on the next launch,
  before the rest of sign-out; other identities are left alone. Sign out and
  erase removes every identity's vault in that build. The sign-out is recorded
  with its cleanup, so the next launch of any copy of that build finishes it,
  even one using different app storage. A sign-out recorded by an older Buzz
  finishes only in a launch using the same app storage. Until it finishes,
  saved credentials refuse every use in every copy.
- Each sign-out is also recorded where Buzz builds from before these vaults
  look, so an older build opened next still finishes it, removing the human key
  and, for an erase, local data. It can't remove saved credentials, which keep
  refusing every use until a newer Buzz opens and repeats the sign-out,
  removing whichever human key is saved by then. For an erase, it also erases
  local data again, and agent keys if chosen, even data made since the older
  build finished. If Buzz stops between saving
  the two records, an older build may not see the sign-out at all. Sign out and
  erase is unavailable while `.buzz-foundation` is a link.
- If Buzz can't read a pending sign-out, it doesn't start and removes nothing.
  Open the newest Buzz you've used: an older build can't read a newer build's
  record. If it still won't start, the record is damaged or its folders can't
  be trusted. Leave it in place and ask for help in the Buzz community.
  Deleting, renaming or changing the permissions of the record or vault folder
  can leave keys you meant to erase.
- If that home folder can't be found, Buzz can't tell whether a sign-out is
  pending there, so it doesn't open; enabling, updating or recovering a plugin
  is refused too. Disabling and removing still work.
- On macOS and Linux, files and folders are synced before a first key is
  created, so an erase finds every key even after a crash or power loss. Windows
  flushes files but can't flush folder entries: after a Windows crash or power
  loss, a new vault's registration, a pending sign-out, its finished record, a
  saved change or a removal may be lost. Buzz then works from what the disk
  kept, so a key may outlive an erase, or a sign-out may need repeating.

Being in the same process also means a React error boundary can't contain an
infinite loop or undo a side effect. If a plugin freezes startup, launch with
`BUZZODZ_SAFE_MODE=1` to pause installed plugins for that launch.

## Writing one

Start with the [plugin authoring guide](plugin-authoring-guide.md). Agents also
get it as a tool inside Buzz. For a quick start without the app, see
[`examples/plugins`](../examples/plugins/README.md).
