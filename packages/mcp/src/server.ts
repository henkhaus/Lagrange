#!/usr/bin/env node
// Lagrange MCP server. Lets any MCP client (Claude Desktop, Claude Code, or a
// remote client over HTTP) play Lagrange against the baseline bot.
//
//   node packages/mcp/src/server.ts              stdio (local clients)
//   node packages/mcp/src/server.ts --http 3000  streamable HTTP at /mcp
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { GameStore, RULES, renderView } from "./session.ts";

export function buildServer(store: GameStore): McpServer {
  const server = new McpServer({ name: "lagrange", version: "0.2.0" });
  const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
  const fail = (e: unknown) => ({ ...text(`Error: ${(e as Error).message}`), isError: true });

  server.registerTool("get_rules", {
    title: "Get rules",
    description: "Read the Lagrange rules. Call this before your first move.",
    inputSchema: {},
  }, async () => text(RULES));

  server.registerTool("new_game", {
    title: "New game",
    description: "Start a new game against the Rival bot. Returns the game id and your opening view.",
    inputSchema: {
      seed: z.number().int().nonnegative().optional().describe("Map seed. Same seed, same map."),
      max_rounds: z.number().int().min(10).max(500).optional().describe("Round limit, default 150"),
    },
  }, async ({ seed, max_rounds }) => {
    try {
      const rec = store.newGame({ seed, maxRounds: max_rounds });
      return text(`Started ${rec.id}.\n\n${renderView(rec)}`);
    } catch (e) { return fail(e); }
  });

  server.registerTool("list_games", {
    title: "List games",
    description: "List saved games with their current round and winner.",
    inputSchema: {},
  }, async () => {
    const games = store.list();
    return text(games.length
      ? games.map((g) => `${g.id}: round ${g.round}${g.phase === "blocks" ? ", waiting for blocks" : ""}${g.winner ? `, won by ${g.winner}` : ""}`).join("\n")
      : "No games yet. Use new_game.");
  });

  server.registerTool("get_view", {
    title: "Get view",
    description: "See the current state of a game from your side, including fog of war.",
    inputSchema: { game_id: z.string() },
  }, async ({ game_id }) => {
    try { return text(renderView(store.load(game_id))); } catch (e) { return fail(e); }
  });

  server.registerTool("submit_orders", {
    title: "Submit orders",
    description:
      "Submit all your moves and builds for this round. The Rival acts at the same time. " +
      "If the Rival attacks a system where you have ships, the round pauses and you must call declare_blocks. " +
      "Systems and ship types can be given by name. An empty list passes the round.",
    inputSchema: {
      game_id: z.string(),
      orders: z.array(z.discriminatedUnion("action", [
        z.object({
          action: z.literal("move"),
          from: z.string().describe("System where your ships are docked"),
          to: z.string().describe("Destination system"),
          ships: z.array(z.string()).optional()
            .describe('Ship ids ("F3") or types ("frigate", one ship each). Omit to send every docked ship.'),
        }),
        z.object({
          action: z.literal("build"),
          at: z.string().describe("One of your systems"),
          ship: z.enum(["interceptor", "frigate", "torpedo", "cruiser", "dreadnought"]),
        }),
      ])),
    },
  }, async ({ game_id, orders }) => {
    try {
      const { rec, rejected } = store.submit(game_id, orders);
      const note = rejected.length ? `Rejected orders:\n${rejected.map((r) => `  ${r}`).join("\n")}\n\n` : "";
      return text(`${note}${renderView(rec)}`);
    } catch (e) { return fail(e); }
  });

  server.registerTool("declare_blocks", {
    title: "Declare blocks",
    description:
      "When a battle pauses the round, assign your defending ships to block attackers, then the battle resolves. " +
      "Each blocker blocks one attacker; several blockers may gang up on one attacker. An empty list means no blocks.",
    inputSchema: {
      game_id: z.string(),
      blocks: z.array(z.object({
        blocker: z.string().describe("Your ship id"),
        attacker: z.string().describe("Attacking ship id"),
      })),
    },
  }, async ({ game_id, blocks }) => {
    try { return text(renderView(store.declareBlocks(game_id, blocks))); } catch (e) { return fail(e); }
  });

  return server;
}

async function main() {
  const store = new GameStore(process.env.LAGRANGE_DATA ?? join(homedir(), ".lagrange", "games"));
  const httpFlag = process.argv.indexOf("--http");
  if (httpFlag === -1) {
    await buildServer(store).connect(new StdioServerTransport());
    return;
  }
  const port = Number(process.argv[httpFlag + 1] ?? 3000);
  createServer(async (req, res) => {
    if (!req.url?.startsWith("/mcp")) { res.writeHead(404).end(); return; }
    // Stateless: a fresh server per request. Game state lives in the store.
    const server = buildServer(store);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res);
  }).listen(port, () => console.error(`Lagrange MCP listening on http://localhost:${port}/mcp`));
}

const isEntry = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) main().catch((e) => { console.error(e); process.exit(1); });
