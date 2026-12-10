import { useSyncExternalStore } from "react";
import type { DeviceSetting } from "../../shared/device-settings";

const preferenceKey = "buzz-activity-fold-agent-updates.v1";
const changedEvent = "buzz-activity-fold-agent-updates-changed";
let unsavedPreference: boolean | undefined;

/** Device-local choice to fold agent updates (`InboxItem.agentUpdate`) into
 * one Activity row that the Activity badge and the Dock leave out. On unless
 * turned off. */
export function agentUpdatesPreference(): boolean {
  if (unsavedPreference !== undefined) return unsavedPreference;
  try {
    return localStorage.getItem(preferenceKey) !== "off";
  } catch {
    return true;
  }
}
export function subscribeAgentUpdatesPreference(listener: () => void) {
  // Hosts without a window (workers, tests) only ever read the default.
  if (typeof window === "undefined") return () => {};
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
export function useAgentUpdatesPreference() {
  const enabled = useSyncExternalStore(
    subscribeAgentUpdatesPreference,
    agentUpdatesPreference,
  );
  // Saving the same active choice changes recovery state, not its behavior.
  const unsaved = useSyncExternalStore(
    subscribeAgentUpdatesPreference,
    () => unsavedPreference !== undefined,
  );
  return { enabled, unsaved };
}
export function setAgentUpdatesPreference(enabled: boolean): void {
  unsavedPreference = enabled;
  try {
    localStorage.setItem(preferenceKey, enabled ? "on" : "off");
    unsavedPreference = undefined;
  } catch {
    // Retain the active choice and its recovery state across settings remounts.
  }
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event(changedEvent));
}

/** Folding agent updates in Activity, as a device setting. */
export const agentUpdatesSetting: DeviceSetting = {
  key: "activity.fold_agent_updates",
  description:
    "Folds Activity threads where only agents posted since you read them, without mentioning you, into one Agent updates row that the Activity badge and Dock count leave out.",
  schema: { type: "boolean" },
  read: () => ({
    value: agentUpdatesPreference(),
    unsaved:
      unsavedPreference === undefined
        ? null
        : "This choice is active, but could not be saved on this device.",
  }),
  write: (value) => setAgentUpdatesPreference(value as boolean),
  subscribe: subscribeAgentUpdatesPreference,
};
