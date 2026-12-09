import { afterEach, expect, it } from "vitest";
import { createRelaySession } from "./session";
import type { LiveCallbacks } from "./live";
import {
  flush,
  keypair,
  message,
  roster,
  scriptedTransport,
  signed,
} from "./testing";

const owners: ReturnType<typeof createRelaySession>[] = [];
afterEach(() => {
  for (const owner of owners.splice(0)) owner.dispose();
});

/** A session whose saved outbox holds one reaction to a message it has not seen. */
async function setup() {
  const viewer = keypair(),
    peer = keypair(),
    relay = keypair();
  const channel = "general";
  const target = message(peer, channel, "Hello", 1_700_000_100);
  const reaction = signed(viewer, {
    kind: 7,
    content: "👍",
    created_at: 1_700_000_200,
    tags: [
      ["e", target.id],
      ["h", channel],
    ],
  });
  const wire = scriptedTransport(viewer.pubkey, relay.pubkey);
  let live!: LiveCallbacks;
  const owner = createRelaySession(
    {
      ...wire.transport,
      writer: {
        sign: async (template) => signed(viewer, template),
        publish: async () => undefined as never,
      },
      subscribe(callbacks) {
        live = callbacks;
        return { update() {}, retry() {}, dispose() {} };
      },
    },
    {
      outboxStorage: {
        load: async () => [
          {
            event: reaction,
            signed: reaction,
            delivery: "accepted",
          },
        ],
        save() {},
      },
    },
  );
  owners.push(owner);
  const { session } = owner;
  session.channels.ensure(channel);
  live.receive([roster(relay, channel, [viewer.pubkey, peer.pubkey], 1)]);
  await flush();
  await session.outbox?.ready();
  return { session, live, relay, viewer, peer, channel, target, reaction };
}

it("shows a saved reaction once its target arrives, and not before", async () => {
  const { session, live, relay, target, reaction, channel } = await setup();
  const observed = session.observe([
    { kinds: [7], "#h": [channel], limit: 20 },
  ]);

  // Without its target the reaction has no known channel to be shown in.
  expect(observed.snapshot().events).toEqual([]);

  live.receive([target]);
  await flush();
  expect(observed.snapshot().events).toMatchObject([{ id: reaction.id }]);

  // The viewer leaves the channel: nothing of it is shown any more.
  live.receive([roster(relay, channel, [], 2)]);
  expect(observed.snapshot().events).toEqual([]);
});
