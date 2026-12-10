// Installs the latest update once a day at a local time the owner picks, on
// this device only. It works through the update owner's own check, download and
// install, so the result shows where a manual update's would.
import type { Updates } from "./updates";

export const INSTALL_SCHEDULE_KEY = "buzz-update-install-schedule.v1";
export const DEFAULT_INSTALL_TIME = "03:00";
/** How long after the chosen time an install may still start, for a Mac that
 * slept through it. Later than this, the install waits for the next day. */
export const INSTALL_WINDOW_MS = 2 * 60 * 60 * 1000;
/** Wall-clock comparisons this often notice the time after sleep, time-zone
 * and daylight-saving changes, which a long timer would miss. */
export const SCHEDULE_TICK_MS = 60 * 1000;
/** Working agents delay the install until this long before the window ends;
 * then it goes ahead and stops them. A few ticks, so a late timer still
 * catches it. */
export const INSTALL_ANYWAY_MS = 5 * 60 * 1000;

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const validInstallTime = (time: string) => TIME.test(time);

/** The local date of `at`, as `YYYY-MM-DD`. */
export function localDay(at: number) {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * When `time` (`HH:MM`) falls on the local date `daysFromNow` days after the
 * one holding `now`. Each date has exactly one: a time skipped by
 * spring-forward lands just after the gap, and a time repeated at fall-back is
 * its first occurrence.
 */
export function scheduledAt(now: number, time: string, daysFromNow = 0) {
  const [, hours = "0", minutes = "0"] = TIME.exec(time) ?? [];
  const date = new Date(now);
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + daysFromNow,
    Number(hours),
    Number(minutes),
  ).getTime();
}

/** The next time at or after `now` that `time` comes round. */
export function nextScheduledAt(now: number, time: string) {
  const today = scheduledAt(now, time);
  return today >= now ? today : scheduledAt(now, time, 1);
}

export type DueSlot = { day: string; at: number };

/**
 * The scheduled install due at `now`, if any: a day's time has passed within
 * the install window, came after `armedAt` (the launch, or the owner's last
 * change to the schedule) and that day has no attempt yet. A launch therefore
 * never installs at once; a Mac waking within the window does.
 */
export function dueSlot({
  now,
  time,
  armedAt,
  attempted,
}: {
  now: number;
  time: string;
  armedAt: number;
  attempted: string | null;
}): DueSlot | null {
  // Yesterday's time can still be in its window just after midnight.
  for (const offset of [0, -1]) {
    const at = scheduledAt(now, time, offset);
    const day = localDay(at);
    if (
      at <= now &&
      now < at + INSTALL_WINDOW_MS &&
      at >= armedAt &&
      day !== attempted
    )
      return { day, at };
  }
  return null;
}

export type InstallScheduleState = {
  /** The daily local time, or null when scheduled installs are off. */
  time: string | null;
  error: string | null;
};

type Run = DueSlot & { checked: boolean; installs: number; working: boolean };

const WAITING = new Set(["available", "downloading", "checking"]);

/** The daily install schedule and the owner that carries it out. */
export function createInstallSchedule(
  updates: Updates,
  {
    host = typeof window === "undefined" ? undefined : window,
    now = Date.now,
    agentsWorking = () => false,
    inCall = () => false,
  }: {
    host?: Window | undefined;
    now?: () => number;
    /** Whether a local agent has a turn working. The install waits for it,
     * but not past the window: then it stops the agent. */
    agentsWorking?: () => boolean;
    /** Whether a call is connected. The install waits for it; a call that
     * lasts the window skips the install to the next day. */
    inCall?: () => boolean;
  } = {},
) {
  const read = (): string | null => {
    try {
      const saved = host?.localStorage.getItem(INSTALL_SCHEDULE_KEY) ?? null;
      return saved && validInstallTime(saved) ? saved : null;
    } catch {
      return null;
    }
  };
  let state: InstallScheduleState = { time: read(), error: null };
  let armedAt = now();
  let attempted: string | null = null;
  let run: Run | null = null;
  let disposed = false;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };

  const advance = () => {
    const current = run;
    if (disposed || !current || current.working) return;
    const status = updates.snapshot();
    // An install still in progress finishes; nothing new starts late.
    if (!state.time || now() >= current.at + INSTALL_WINDOW_MS) {
      run = null;
      return;
    }
    if (status.state === "ready") {
      // Only a manual check offers an older release; never install it unasked.
      if (status.isOlder) {
        run = null;
        return;
      }
      if (
        inCall() ||
        (agentsWorking() &&
          now() < current.at + INSTALL_WINDOW_MS - INSTALL_ANYWAY_MS)
      )
        return;
      // A newer release found while installing comes back ready for its own
      // install, once.
      if (current.installs >= 2) {
        run = null;
        return;
      }
      current.installs++;
      current.working = true;
      void updates.installAndRelaunch(status).finally(() => {
        current.working = false;
        advance();
      });
      return;
    }
    if (WAITING.has(status.state)) return;
    // A manual install is under way, or the last step failed: leave it.
    if (status.state === "installing" || current.checked || current.installs) {
      run = null;
      return;
    }
    current.checked = true;
    current.working = true;
    void updates.checkInBackground().finally(() => {
      current.working = false;
      advance();
    });
  };

  const tick = () => {
    if (disposed || !state.time) return;
    if (!run) {
      const slot = dueSlot({
        now: now(),
        time: state.time,
        armedAt,
        attempted,
      });
      if (!slot) return;
      // One attempt per day, whatever it comes to.
      attempted = slot.day;
      run = { ...slot, checked: false, installs: 0, working: false };
    }
    advance();
  };

  const unsubscribe = updates.subscribe(advance);
  const interval = setInterval(tick, SCHEDULE_TICK_MS);

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot: () => state,
    /** Turns scheduled installs on at `time` (`HH:MM`), or off with null. */
    setTime(time: string | null) {
      if (disposed) return;
      if (time !== null && !validInstallTime(time))
        throw new Error("Unsupported install time");
      try {
        if (!host) throw new Error("Storage unavailable");
        if (time === null) host.localStorage.removeItem(INSTALL_SCHEDULE_KEY);
        else host.localStorage.setItem(INSTALL_SCHEDULE_KEY, time);
      } catch {
        state = {
          ...state,
          error:
            "The install schedule could not be saved. Try again. Your schedule has not changed.",
        };
        notify();
        return;
      }
      // A time already past today waits for tomorrow, as at launch.
      armedAt = now();
      attempted = null;
      if (run && !run.working) run = null;
      state = { time, error: null };
      notify();
    },
    /** Runs a check of the schedule now, as the minute timer does. */
    tick,
    dispose() {
      disposed = true;
      clearInterval(interval);
      unsubscribe();
    },
  };
}

export type InstallSchedule = ReturnType<typeof createInstallSchedule>;
