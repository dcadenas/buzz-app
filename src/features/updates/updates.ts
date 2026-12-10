import { invoke, isTauri } from "@tauri-apps/api/core";
import { check, Update } from "@tauri-apps/plugin-updater";

export type UpdateChannel = { id: string; label: string };
export type UpdateChannelConfig = {
  channels: UpdateChannel[];
  default: string;
};
const CHANNEL_KEY = "buzz-update-channel.v1";

export type UpdateStatus =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "up-to-date" }
  | { state: "blocked"; version: string }
  | { state: "unavailable" }
  | { state: "available"; version: string }
  | { state: "downloading" }
  | { state: "ready"; version: string; isOlder: boolean }
  // `version` is the release the current step works on: the shown one while
  // checking and installing, a newer one while it downloads.
  | {
      state: "installing";
      version: string;
      isOlder: boolean;
      step: InstallStep;
    }
  | { state: "error"; message: string };

export type InstallStep = "checking" | "downloading" | "installing";

/** The subset of the Tauri updater handle this owner uses. */
export type UpdateHandle = {
  version: string;
  isOlder?: boolean;
  download(onEvent: undefined, options: { timeout: number }): Promise<void>;
  install(): Promise<void>;
  close(): Promise<void>;
};

type BlockedUpdate = { blocked: true; version: string };

export function blockedUpdateMessage(version: string) {
  return `Buzz can’t confirm that version ${version} will keep your Attention history. Check again for a compatible release.`;
}

export type UpdatePlatform = {
  desktop: boolean;
  channels?(): Promise<UpdateChannelConfig | null>;
  check(
    channel?: string,
    allowOlder?: boolean,
  ): Promise<UpdateHandle | BlockedUpdate | null>;
  relaunch(): Promise<void>;
};

export const BACKGROUND_UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;
// Native request deadlines, so a stalled server cannot pin a check or download.
// The updater does not carry the check timeout over to the download.
export const UPDATE_CHECK_TIMEOUT_MS = 30 * 1000;
export const UPDATE_DOWNLOAD_TIMEOUT_MS = 30 * 60 * 1000;
// Neither a background nor a manual check replaces an update in progress.
const CHECK_BLOCKED_STATES = new Set<UpdateStatus["state"]>([
  "available",
  "downloading",
  "installing",
  "ready",
]);

const tauriPlatform: UpdatePlatform = {
  desktop: isTauri(),
  channels: () => invoke("update_channels"),
  check: async (channel, allowOlder) => {
    if (channel) {
      const metadata = await invoke<
        | (ConstructorParameters<typeof Update>[0] & { isOlder?: boolean })
        | BlockedUpdate
        | null
      >("update_channel_check", { channel, allowOlder });
      if (!metadata) return null;
      if ("blocked" in metadata) return metadata;
      const update = new Update(metadata);
      return metadata.isOlder
        ? Object.assign(update, { isOlder: true })
        : update;
    }
    return check({
      headers: { "Cache-Control": "no-cache" },
      timeout: UPDATE_CHECK_TIMEOUT_MS,
    });
  },
  // Exits as Quit does, which stops local agents without asking, then opens
  // Buzz again.
  relaunch: () => invoke("update_restart"),
};

/** SemVer precedence, ignoring build metadata; positive when `a` is newer. */
function compareVersions(a: string, b: string) {
  const parse = (version: string) => {
    const [core = "", pre] = (version.split("+")[0] ?? "").split(/-(.*)/);
    return [core.split("."), pre ? pre.split(".") : []] as const;
  };
  const [coreA, preA] = parse(a);
  const [coreB, preB] = parse(b);
  for (let i = 0; i < 3; i++) {
    const difference = Number(coreA[i] ?? 0) - Number(coreB[i] ?? 0);
    if (difference) return difference;
  }
  // A release outranks its prereleases.
  if (!preA.length || !preB.length) return preB.length - preA.length;
  for (let i = 0; i < Math.max(preA.length, preB.length); i++) {
    const x = preA[i];
    const y = preB[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const numericX = /^\d+$/.test(x);
    const numericY = /^\d+$/.test(y);
    if (numericX && numericY) return Number(x) - Number(y);
    if (numericX !== numericY) return numericX ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

const toErrorMessage = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

// Builds without updater configuration do not register the native plugin.
const isUpdaterUnavailable = (message: string) =>
  message.includes("plugin updater not found") ||
  message.includes("not initialized");

export const MOVE_TO_APPLICATIONS =
  "Buzz can't update itself where it's running. Quit Buzz, move it to your Applications folder, and open it from there.";

/** App-wide update lifecycle: background checks, download, install and relaunch. */
export function createUpdates(
  platform: UpdatePlatform = tauriPlatform,
  host: Window | undefined = typeof window === "undefined" ? undefined : window,
) {
  let status: UpdateStatus = { state: "idle" };
  let channelsLoaded = false;
  let channelState = {
    channels: [] as UpdateChannel[],
    selected: "",
    error: null as string | null,
  };
  let revision = 0;
  let disposed = false;
  let update: UpdateHandle | null = null;
  let checkInFlight = false;
  /** Settles when the check in flight does. */
  let checkSettled: Promise<void> | null = null;
  let downloadInFlight = false;
  let installInFlight = false;
  let manualResultRequested = false;
  let inlineViews = 0;
  let noticeRecovery = false;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const setStatus = (next: UpdateStatus) => {
    status = next;
    if (next.state === "ready") noticeRecovery = false;
    notify();
  };
  const setReady = (current: UpdateHandle) => {
    setStatus({
      state: "ready",
      version: current.version,
      isOlder: current.isOlder === true,
    });
  };

  const closeUpdate = async () => {
    if (downloadInFlight || installInFlight || !update) return;
    const current = update;
    update = null;
    await current.close();
  };

  const download = async () => {
    const current = update;
    if (downloadInFlight || !current) return;
    downloadInFlight = true;
    try {
      setStatus({ state: "downloading" });
      await current.download(undefined, {
        timeout: UPDATE_DOWNLOAD_TIMEOUT_MS,
      });
      setReady(current);
    } catch (err) {
      setStatus({ state: "error", message: toErrorMessage(err) });
    } finally {
      downloadInFlight = false;
      if (disposed) await closeUpdate();
    }
  };

  const installAndRelaunch = async (shown: UpdateStatus) => {
    const current = update;
    if (
      disposed ||
      installInFlight ||
      !current ||
      shown !== status ||
      shown.state !== "ready"
    )
      return;
    installInFlight = true;
    try {
      setStatus({
        ...shown,
        state: "installing",
        step: shown.isOlder ? "installing" : "checking",
      });
      // Background checks pause while an update is ready. A replacement needs
      // its own install action so the version on the button stays accurate.
      if (!shown.isOlder) {
        const channel = channelState.selected;
        const latest = await (channel
          ? platform.check(channel, false)
          : platform.check(undefined)
        ).catch(() => null);
        if (latest && !("blocked" in latest)) {
          const newer =
            !disposed &&
            !latest.isOlder &&
            compareVersions(latest.version, current.version) > 0;
          if (newer)
            setStatus({
              state: "installing",
              version: latest.version,
              isOlder: false,
              step: "downloading",
            });
          const downloaded =
            newer &&
            (await latest
              .download(undefined, { timeout: UPDATE_DOWNLOAD_TIMEOUT_MS })
              .then(
                () => true,
                () => false,
              ));
          if (downloaded && !disposed) {
            update = latest;
            await current.close();
            if (!disposed) setReady(latest);
            return;
          }
          await latest.close();
        }
      }
      if (disposed) return;
      if (status.state !== "installing" || status.step !== "installing")
        setStatus({
          state: "installing",
          version: current.version,
          isOlder: current.isOlder === true,
          step: "installing",
        });
      await current.install();
      update = null;
      await platform.relaunch();
    } catch (err) {
      noticeRecovery = true;
      const message = toErrorMessage(err);
      // The updater replaces the app where it runs, which a macOS disk image or
      // translocated copy refuses as a read-only file system (EROFS).
      setStatus({
        state: "error",
        message:
          /Mac/.test(navigator.platform) && message.includes("os error 30")
            ? MOVE_TO_APPLICATIONS
            : message,
      });
    } finally {
      installInFlight = false;
      if (disposed) await closeUpdate();
    }
  };

  const runCheck = async (background: boolean) => {
    if (disposed) return;
    if (!platform.desktop) {
      if (!background) setStatus({ state: "unavailable" });
      return;
    }
    if (checkInFlight) {
      if (!background) {
        manualResultRequested = true;
        setStatus({ state: "checking" });
      }
      return;
    }
    if (CHECK_BLOCKED_STATES.has(status.state)) return;

    checkInFlight = true;
    let settle = () => {};
    checkSettled = new Promise((resolve) => (settle = resolve));
    manualResultRequested = false;
    const started = revision;
    let backgroundChannelCheck = false;
    // A selected-feed background check cannot answer a request for an older release.
    const needsManualCheck = () =>
      manualResultRequested && (started !== revision || backgroundChannelCheck);
    try {
      await closeUpdate();
      if (disposed || started !== revision) return;
      if (!background) setStatus({ state: "checking" });
      if (!channelsLoaded) {
        const config = await platform.channels?.();
        if (disposed) return;
        channelsLoaded = true;
        if (config) {
          channelState = {
            channels: config.channels,
            selected: "",
            error: null,
          };
          try {
            const saved =
              host?.localStorage.getItem(CHANNEL_KEY) ?? config.default;
            if (config.channels.some((channel) => channel.id === saved))
              channelState.selected = saved;
            else
              channelState.error =
                "Your saved update channel is no longer supported. Choose a channel to resume updates.";
          } catch {
            channelState.error =
              "Your update channel could not be read. Choose a channel to resume updates.";
          }
          notify();
        }
      }
      if (channelState.channels.length && !channelState.selected) {
        setStatus({ state: "idle" });
        return;
      }
      const channel = channelState.selected;
      const allowOlder = !background || manualResultRequested;
      backgroundChannelCheck = Boolean(channel) && !allowOlder;
      const found = await (channel
        ? platform.check(channel, allowOlder)
        : platform.check(undefined));
      if (disposed || started !== revision || needsManualCheck()) {
        if (found && !("blocked" in found)) await found.close();
        return;
      }
      if (found && "blocked" in found) {
        setStatus({ state: "blocked", version: found.version });
      } else if (found) {
        update = found;
        setStatus({ state: "available", version: found.version });
        void download();
      } else if (!background || manualResultRequested) {
        setStatus({ state: "up-to-date" });
      }
    } catch (err) {
      if (disposed || started !== revision || needsManualCheck()) return;
      const message = toErrorMessage(err);
      if (!background || manualResultRequested || !channelsLoaded)
        setStatus(
          isUpdaterUnavailable(message)
            ? { state: "unavailable" }
            : { state: "error", message },
        );
    } finally {
      const recheck = !disposed && needsManualCheck();
      manualResultRequested = false;
      checkInFlight = false;
      checkSettled = null;
      settle();
      if (recheck) void runCheck(false);
    }
  };

  void runCheck(true);
  const interval = setInterval(
    () => void runCheck(true),
    BACKGROUND_UPDATE_CHECK_INTERVAL_MS,
  );

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot: () => status,
    channelSnapshot: () => channelState,
    selectChannel(id: string) {
      if (disposed || downloadInFlight || installInFlight) return;
      if (!channelState.channels.some((channel) => channel.id === id))
        throw new Error("Unsupported update channel");
      if (channelState.selected === id && !channelState.error) return;
      try {
        if (!host) throw new Error("Storage unavailable");
        host.localStorage.setItem(CHANNEL_KEY, id);
      } catch {
        channelState = {
          ...channelState,
          error:
            "The update channel could not be saved. Try again. Your channel has not changed.",
        };
        notify();
        return;
      }
      revision++;
      manualResultRequested = false;
      channelState = { ...channelState, selected: id, error: null };
      noticeRecovery = false;
      setStatus({ state: "idle" });
      const selectedRevision = revision;
      void closeUpdate().catch((error) => {
        if (
          !disposed &&
          selectedRevision === revision &&
          status.state === "idle"
        )
          setStatus({ state: "error", message: toErrorMessage(error) });
      });
    },
    /** Settings shows the same action inline; the toast yields while it is on screen. */
    showInline() {
      inlineViews++;
      notify();
      return () => {
        inlineViews--;
        notify();
      };
    },
    inlineVisible: () => inlineViews > 0,
    dismissNotice() {
      noticeRecovery = false;
      notify();
    },
    /** Keep failed installs and their retry results reachable outside Settings. */
    noticeRecovery: () => noticeRecovery,
    checkForUpdate: () => runCheck(false),
    /** A background check, or the one already in flight; settles with it. */
    checkInBackground: () => checkSettled ?? runCheck(true),
    installAndRelaunch,
    dispose() {
      disposed = true;
      revision++;
      clearInterval(interval);
      void closeUpdate();
    },
  };
}

export type Updates = ReturnType<typeof createUpdates>;
