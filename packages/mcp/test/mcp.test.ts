import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer } from "../src/server.ts";
import { GameStore } from "../src/session.ts";

async function connect() {
  const store = new GameStore(mkdtempSync(join(tmpdir(), "lagrange-")));
  const [a, b] = InMemoryTransport.createLinkedPair();
  await buildServer(store).connect(a);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);
  return { client, store };
}
const textOf = (r: any) => r.content[0].text as string;

test("lists the game tools", async () => {
  const { client } = await connect();
  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  assert.deepEqual(names, ["declare_blocks", "get_rules", "get_view", "list_games", "new_game", "submit_orders"]);
});

test("plays rounds by system name and persists", async () => {
  const { client, store } = await connect();
  const started = textOf(await client.callTool({ name: "new_game", arguments: { seed: 42 } }));
  assert.match(started, /Started game-42/);

  const rec = store.load("game-42");
  const home = Object.values(rec.state.systems).find((s) => s.owner === "you")!;
  const target = Object.values(rec.state.systems).find((s) => s.owner === null)!;

  const after = textOf(await client.callTool({
    name: "submit_orders",
    arguments: { game_id: "game-42", orders: [
      { action: "move", from: home.name, to: target.name.toLowerCase(), ships: ["cruiser", "frigates"] },
      { action: "build", at: home.name, ship: "frigate" },
    ] },
  }));
  assert.match(after, /round 1 of/);
  assert.match(after, /in transit/);
  assert.match(after, /Built frigate/);
  assert.equal(store.load("game-42").history.length, 1);
});

test("bad orders are reported without blocking the round", async () => {
  const { client } = await connect();
  await client.callTool({ name: "new_game", arguments: { seed: 3 } });
  const r = textOf(await client.callTool({
    name: "submit_orders",
    arguments: { game_id: "game-3", orders: [{ action: "move", from: "Nowhere", to: "Vega" }] },
  }));
  assert.match(r, /Rejected orders/);
  assert.match(r, /round 1 of/);
});

test("unknown game returns a tool error", async () => {
  const { client } = await connect();
  const r: any = await client.callTool({ name: "get_view", arguments: { game_id: "nope" } });
  assert.equal(r.isError, true);
});

test("a rival attack pauses for blocks, and declare_blocks resolves it", async () => {
  const { client, store } = await connect();
  await client.callTool({ name: "new_game", arguments: { seed: 5 } });
  let rec = store.load("game-5");
  // Sit at home until the rival attacks a system we defend.
  while (rec.state.phase !== "blocks" && !rec.state.winner) {
    await client.callTool({ name: "submit_orders", arguments: { game_id: "game-5", orders: [] } });
    rec = store.load("game-5");
  }
  assert.equal(rec.state.phase, "blocks");
  const prompt = textOf(await client.callTool({ name: "get_view", arguments: { game_id: "game-5" } }));
  assert.match(prompt, /BATTLE: declare blocks/);

  const blocked: any = await client.callTool({ name: "submit_orders", arguments: { game_id: "game-5", orders: [] } });
  assert.equal(blocked.isError, true);

  const battle = rec.state.pendingBattles.find((b) => b.defender === "you")!;
  const after = textOf(await client.callTool({
    name: "declare_blocks",
    arguments: { game_id: "game-5", blocks: [{ blocker: battle.blockers[0].toLowerCase(), attacker: battle.attackers[0] }] },
  }));
  assert.match(after, /Battle at/);
  assert.equal(store.load("game-5").state.phase, "orders");
  assert.ok(store.load("game-5").history.at(-1)!.blocks);
});
