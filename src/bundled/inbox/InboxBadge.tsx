import { useSyncExternalStore } from "react";
import { useRelayConnection } from "../../features/relay/react";
import type { RelayData } from "../../features/relay/service";
import { CountBadge } from "../../shared/design-system/ui/CountBadge";
import { activityCount } from "../../features/relay/inbox";
import { useAgentUpdatesPreference } from "../../features/relay/agent-updates-preference";
import { useActivityMutes } from "./useActivityMutes";

/** Sidebar count of unread Activity conversations, the total the hover card
 * leads with. It reads the unread evidence the sidebar already loads. */
export function InboxBadge({ relay }: { relay: RelayData }) {
  const connection = useRelayConnection(relay);
  const { unread } = connection.session;
  const muted = useActivityMutes(connection.session);
  const inbox = useSyncExternalStore(
    unread.subscribeInbox,
    unread.inbox,
    unread.inbox,
  );
  const foldAgentUpdates = useAgentUpdatesPreference().enabled;
  const count =
    connection.status === "ready"
      ? activityCount(inbox, muted, undefined, foldAgentUpdates)
      : 0;
  return <CountBadge count={count} label={`${count} unread`} />;
}
