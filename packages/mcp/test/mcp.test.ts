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
  assert.deepEqual(names, ["get_rules", "get_view", "list_games", "new_game", "submit_orders"]);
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
    arguments: { game_id: "game-42", orders: [{ from: home.name, to: target.name.toLowerCase(), ships: 6 }] },
  }));
  assert.match(after, /round 1 of/);
  assert.match(after, /in transit/);
  assert.equal(store.load("game-42").history.length, 1);
});

test("bad orders are reported without blocking the round", async () => {
  const { client } = await connect();
  await client.callTool({ name: "new_game", arguments: { seed: 3 } });
  const r = textOf(await client.callTool({
    name: "submit_orders",
    arguments: { game_id: "game-3", orders: [{ from: "Nowhere", to: "Vega" }] },
  }));
  assert.match(r, /Rejected orders/);
  assert.match(r, /round 1 of/);
});

test("unknown game returns a tool error", async () => {
  const { client } = await connect();
  const r: any = await client.callTool({ name: "get_view", arguments: { game_id: "nope" } });
  assert.equal(r.isError, true);
});
