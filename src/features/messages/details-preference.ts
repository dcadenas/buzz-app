import { useSyncExternalStore } from "react";
import type { DeviceSetting } from "../../shared/device-settings";

/** How details messages show: "open" opens the latest from one of the
 * viewer's agents in full, "all-open" opens every one, and "collapsed" shows
 * each as its brief with Show more. */
export type DetailsDisplay = "collapsed" | "open" | "all-open";
const displays: readonly DetailsDisplay[] = ["collapsed", "open", "all-open"];
function isDetailsDisplay(value: unknown): value is DetailsDisplay {
  return displays.includes(value as DetailsDisplay);
}
const preferenceKey = "buzz-latest-details-display.v1";
const changedEvent = "buzz-latest-details-display-changed";
let unsavedPreference: DetailsDisplay | undefined;

/** Device-local display of details messages, "open" by default. */
export function detailsDisplayPreference(): DetailsDisplay {
  if (unsavedPreference !== undefined) return unsavedPreference;
  try {
    const saved = localStorage.getItem(preferenceKey);
    return isDetailsDisplay(saved) ? saved : "open";
  } catch {
    return "open";
  }
}
function subscribe(listener: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key !== preferenceKey && event.key !== null) return;
    unsavedPreference = undefined;
    listener();
  };
  window.addEventListener(changedEvent, listener);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(changedEvent, listener);
    window.removeEventListener("storage", storage);
  };
}
export function useDetailsDisplayPreference() {
  const display = useSyncExternalStore(subscribe, detailsDisplayPreference);
  // Saving the same active choice changes recovery state, not its behavior.
  const unsaved = useSyncExternalStore(
    subscribe,
    () => unsavedPreference !== undefined,
  );
  return { display, unsaved };
}
export function setDetailsDisplayPreference(value: DetailsDisplay): void {
  unsavedPreference = value;
  try {
    localStorage.setItem(preferenceKey, value);
    unsavedPreference = undefined;
  } catch {
    // Retain the active choice and its recovery state across settings remounts.
  }
  window.dispatchEvent(new Event(changedEvent));
}

/** How details messages show, as a device setting. The key predates
 * "all-open" and stays for saved settings and agents that set it. */
export const detailsDisplaySetting: DeviceSetting = {
  key: "conversations.latest_agent_message",
  description:
    "How longer agent messages show in a channel or thread: open your agent's latest one in full (open), open every one in full (all-open), or show each collapsed to its opening summary with Show more (collapsed).",
  schema: { type: "string", enum: [...displays] },
  read: () => ({
    value: detailsDisplayPreference(),
    unsaved:
      unsavedPreference === undefined
        ? null
        : "This choice is active, but could not be saved on this device.",
  }),
  write: (value) => setDetailsDisplayPreference(value as DetailsDisplay),
  subscribe,
};
