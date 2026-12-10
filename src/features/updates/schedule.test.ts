import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  it,
  vi,
} from "vitest";
import {
  createInstallSchedule,
  INSTALL_SCHEDULE_KEY,
  nextScheduledAt,
  scheduledAt,
  SCHEDULE_TICK_MS,
  type InstallSchedule,
} from "./schedule";
import {
  createUpdates,
  type UpdateHandle,
  type UpdatePlatform,
  type Updates,
} from "./updates";

const zone = process.env.TZ;
beforeAll(() => {
  // A zone with daylight saving: 2026-03-08 skips 02:00–03:00 and
  // 2026-11-01 repeats 01:00–02:00.
  process.env.TZ = "America/Los_Angeles";
});
afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

const local = (text: string) => new Date(text).getTime();

let releases: string[];
let platform: UpdatePlatform & {
  check: ReturnType<typeof vi.fn>;
  relaunch: ReturnType<typeof vi.fn>;
};
let handles: (UpdateHandle & { install: ReturnType<typeof vi.fn> })[];
let updates: Updates | undefined;
let schedule: InstallSchedule | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  releases = [];
  handles = [];
  platform = {
    desktop: true,
    // Each check finds the next queued release, or none.
    check: vi.fn(async () => {
      const version = releases.shift();
      if (!version) return null;
      const update = {
        version,
        download: vi.fn(async () => {}),
        install: vi.fn(async () => {}),
        close: vi.fn(async () => {}),
      };
      handles.push(update);
      return update;
    }),
    relaunch: vi.fn(async () => {}),
  };
});

afterEach(() => {
  schedule?.dispose();
  updates?.dispose();
  schedule = undefined;
  updates = undefined;
  vi.useRealTimers();
});

function storage(saved: Record<string, string> = {}) {
  const values = new Map(Object.entries(saved));
  return {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    },
  } as unknown as Window;
}

/** Launches the app at `at` with the schedule saved at `time`. */
async function launch(at: string, time: string | null = "03:00") {
  vi.setSystemTime(local(at));
  const host = storage(time ? { [INSTALL_SCHEDULE_KEY]: time } : {});
  const checks = platform.check.mock.calls.length;
  updates = createUpdates(platform, host);
  schedule = createInstallSchedule(updates, { host });
  // The launch check finds nothing.
  await vi.waitFor(() =>
    expect(platform.check).toHaveBeenCalledTimes(checks + 1),
  );
  await settle();
  return { updates, schedule };
}

async function settle() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

/** Lets the minute timer run up to `at`, as an app left open would. */
async function runUntil(at: string) {
  await vi.advanceTimersByTimeAsync(local(at) - Date.now());
  await settle();
}

/** Jumps to `at` without timers firing, as a Mac asleep would, then wakes. */
async function wake(at: string) {
  vi.setSystemTime(local(at));
  schedule?.tick();
  await settle();
}

const installed = () => platform.relaunch.mock.calls.length;

it("finds the next install time across a day boundary", () => {
  expect(nextScheduledAt(local("2026-06-10T02:00"), "03:00")).toBe(
    local("2026-06-10T03:00"),
  );
  expect(nextScheduledAt(local("2026-06-10T03:01"), "03:00")).toBe(
    local("2026-06-11T03:00"),
  );
  // Spring-forward skips 02:30; that day's install runs just after the gap.
  expect(nextScheduledAt(local("2026-03-08T00:00"), "02:30")).toBe(
    Date.UTC(2026, 2, 8, 10, 30),
  );
  // Fall-back repeats 01:30; that day's install is the first one.
  expect(scheduledAt(local("2026-11-01T12:00"), "01:30")).toBe(
    Date.UTC(2026, 10, 1, 8, 30),
  );
});

it("checks, downloads and installs at the chosen time", async () => {
  // Hourly background checks run at half past.
  await launch("2026-06-10T22:30");
  await runUntil("2026-06-11T02:59");
  releases.push("1.2.4");
  await runUntil("2026-06-11T03:01");
  expect(handles[0]?.version).toBe("1.2.4");
  expect(handles[0]?.install).toHaveBeenCalledOnce();
  expect(installed()).toBe(1);
});

it("installs when the Mac wakes within two hours of the time, otherwise the next day", async () => {
  await launch("2026-06-10T22:00");
  releases.push("1.2.4");
  await wake("2026-06-11T04:30");
  expect(installed()).toBe(1);

  updates?.dispose();
  schedule?.dispose();
  await launch("2026-06-11T22:00");
  const checks = platform.check.mock.calls.length;
  releases.push("1.2.5");
  await wake("2026-06-12T05:30");
  expect(platform.check).toHaveBeenCalledTimes(checks);
  expect(installed()).toBe(1);
  await runUntil("2026-06-13T03:01");
  expect(installed()).toBe(2);
});

it("doesn't install at launch after a missed time, or right after the time is set", async () => {
  await launch("2026-06-11T03:30");
  releases.push("1.2.4");
  await runUntil("2026-06-11T04:00");
  schedule?.setTime("03:45");
  await runUntil("2026-06-11T05:00");
  expect(updates?.snapshot().state).toBe("ready");
  expect(installed()).toBe(0);
  await runUntil("2026-06-12T03:46");
  expect(installed()).toBe(1);
});

it("waits for a download in progress, and doesn't retry a failed install that day", async () => {
  const { updates } = await launch("2026-06-10T22:00");
  let finish = () => {};
  platform.check.mockImplementationOnce(async () => {
    const update = {
      version: "1.2.4",
      download: vi.fn(() => new Promise<void>((done) => (finish = done))),
      install: vi.fn(async () => {
        throw new Error("signature mismatch");
      }),
      close: vi.fn(async () => {}),
    };
    handles.push(update);
    return update;
  });
  void updates.checkInBackground();
  await settle();
  expect(updates.snapshot().state).toBe("downloading");
  await runUntil("2026-06-11T03:30");
  expect(handles[0]?.install).not.toHaveBeenCalled();
  finish();
  await settle();
  expect(handles[0]?.install).toHaveBeenCalledOnce();
  expect(updates.snapshot()).toMatchObject({ state: "error" });

  // The next hourly check readies it again within the window.
  releases.push("1.2.4");
  await runUntil("2026-06-11T23:00");
  expect(updates.snapshot().state).toBe("ready");
  expect(installed()).toBe(0);
  await runUntil("2026-06-12T03:01");
  expect(handles[1]?.install).toHaveBeenCalledOnce();
  expect(installed()).toBe(1);
});

it("waits for working agents, and stops them when the window is closing", async () => {
  vi.setSystemTime(local("2026-06-10T22:00"));
  const host = storage({ [INSTALL_SCHEDULE_KEY]: "03:00" });
  const working = true;
  updates = createUpdates(platform, host);
  schedule = createInstallSchedule(updates, {
    host,
    agentsWorking: () => working,
  });
  releases.push("", "1.2.4");
  await runUntil("2026-06-11T04:54");
  expect(updates.snapshot().state).toBe("ready");
  expect(installed()).toBe(0);
  await runUntil("2026-06-11T04:56");
  expect(installed()).toBe(1);
});

it("installs once agents finish within the window", async () => {
  vi.setSystemTime(local("2026-06-10T22:00"));
  const host = storage({ [INSTALL_SCHEDULE_KEY]: "03:00" });
  let working = true;
  updates = createUpdates(platform, host);
  schedule = createInstallSchedule(updates, {
    host,
    agentsWorking: () => working,
  });
  releases.push("", "1.2.4");
  await runUntil("2026-06-11T03:30");
  expect(installed()).toBe(0);
  working = false;
  await vi.advanceTimersByTimeAsync(SCHEDULE_TICK_MS);
  await settle();
  expect(installed()).toBe(1);
});

it("skips to the next day when a call lasts the window", async () => {
  vi.setSystemTime(local("2026-06-10T22:00"));
  const host = storage({ [INSTALL_SCHEDULE_KEY]: "03:00" });
  let calling = true;
  updates = createUpdates(platform, host);
  schedule = createInstallSchedule(updates, {
    host,
    agentsWorking: () => true,
    inCall: () => calling,
  });
  releases.push("", "1.2.4");
  await runUntil("2026-06-11T05:01");
  calling = false;
  await runUntil("2026-06-11T23:00");
  expect(updates.snapshot().state).toBe("ready");
  expect(installed()).toBe(0);
  await runUntil("2026-06-12T04:56");
  expect(installed()).toBe(1);
});
