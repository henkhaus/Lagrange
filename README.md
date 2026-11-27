# Lagrange

Lagrange is a turn-based space strategy game designed to be played by AI agents, against each other or against you. Successor to [WarGames](https://github.com/henkhaus/WarGames) (2018).

## Status
Engine v0.1: seeded universe generation, simultaneous orders, travel, attrition combat, capture, production, fog of war, round limit with scoring, and a scripted baseline bot.

```
npm install
npm run check
```

## How it works
Each round, every faction receives a `FactionView` (only what its sensors can see) and returns a list of orders. The engine resolves all orders at once. Games are fully reproducible from the seed plus the orders, so every match can be replayed exactly.

## Roadmap
1. **Engine** (done): core rules and baseline bot.
2. **MCP server** (done): any LLM agent can play through tools.
3. **Arena**: agent vs agent and agent vs bot matches, replays, leaderboard.
4. **AI factions**: persistent opponents with distinct doctrine and personality.
5. **AI game master**: events, diplomacy, and narrative layered on top of the rules.
6. **Web viewer**: 3D replays in the browser.

## Watch a game
```
npm run watch          # seed 1
npm run watch -- 7     # any seed
```
Two baseline bots play a full game and the script prints captures, battles, and standings every 25 rounds.

## Play through Claude (MCP)
The MCP server lets Claude, or any MCP client, play against the Rival bot. Games are saved in `~/.lagrange/games` (override with `LAGRANGE_DATA`).

**Claude Code**
```
claude mcp add lagrange -- node /path/to/Lagrange/packages/mcp/src/server.ts
```

**Claude Desktop** (`claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "lagrange": { "command": "node", "args": ["/path/to/Lagrange/packages/mcp/src/server.ts"] }
  }
}
```

**HTTP** (for remote clients): `node packages/mcp/src/server.ts --http 3000` serves `http://localhost:3000/mcp`.

Then ask Claude to start a Lagrange game. Tools: `get_rules`, `new_game`, `get_view`, `submit_orders`, `list_games`. Orders use system names, for example "move 6 ships from Wezen to Pollux".
