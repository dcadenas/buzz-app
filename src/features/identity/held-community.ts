import { communityDestination } from "../communities/destination";

/**
 * The community an invite or community link opened before this device had an
 * identity, kept so a quit while first run holds it doesn't lose it. Only the
 * community's public address is kept, as the join journal keeps no invite
 * codes, policy receipts or keys: after a relaunch the link's code is gone,
 * and a community that needs one asks for it on Join.
 */
const KEY = "buzz.first-run-held-community.v1";
/** How long a kept community outlives the launch that held it. */
export const HELD_COMMUNITY_TTL = 24 * 60 * 60 * 1000;

export function holdCommunity(community: string, now = Date.now()) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ community, at: now }));
  } catch {
    // Storage full or unavailable: the link is held for this launch only.
  }
}

export function releaseCommunity() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing kept can be read back either.
  }
}

/**
 * The kept community, if one was held less than `HELD_COMMUNITY_TTL` ago and
 * is still a valid destination; anything else kept is removed.
 */
export function heldCommunity(now = Date.now()): string | undefined {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === null) return undefined;
    const kept: unknown = JSON.parse(raw);
    if (
      kept &&
      typeof kept === "object" &&
      "community" in kept &&
      "at" in kept &&
      typeof kept.community === "string" &&
      typeof kept.at === "number" &&
      now >= kept.at &&
      now - kept.at < HELD_COMMUNITY_TTL &&
      communityDestination(kept.community).url === kept.community
    )
      return kept.community;
  } catch {
    // Unreadable: removed below.
  }
  releaseCommunity();
  return undefined;
}
