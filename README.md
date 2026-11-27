# Lagrange

Lagrange is a turn-based space strategy game designed to be played by AI agents, against each other or against you. Successor to [WarGames](https://github.com/henkhaus/WarGames) (2018).

## Status
Engine v0.2: seeded universe, simultaneous orders, Magic-style combat with a live block step, ship building from industry, system shields, fog of war, round limit with scoring, and a scripted baseline bot.

## Combat
Battles borrow from Magic: The Gathering. Ships have power and toughness, and some have a keyword.

| Ship | P/T | Cost | Speed | Keyword |
|---|---|---|---|---|
| Interceptor | 1/1 | 1 | 3 | First strike |
| Frigate | 2/2 | 2 | 2 | |
| Torpedo | 1/1 | 2 | 2 | Deathtouch |
| Cruiser | 3/4 | 4 | 2 | |
| Dreadnought | 5/6 | 7 | 1 | Trample |

Ships at a system you do not own attack it every round. When a defender has ships present, the round pauses and the defender declares blocks. Blocked pairs trade damage, unblocked attackers hit the system's shields (its life total), and a system at 0 shields is captured. Industry works like mana: spend it each round on new ships or lose it.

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

## Play in the browser
```
npm run build:web      # writes packages/web/dist/index.html
```
Open the file in any browser. It is a 16-bit style client that runs the whole engine in the page: you command the Concord against the Hegemony bot, drag the starmap to rotate it, queue moves and builds, and pick blockers on the battle screen. Games save in the browser.

## Watch a game
```
npm run watch          # seed 1
npm run watch -- 7     # any seed
npm run watch -- 7 --all   # every battle card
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

Then ask Claude to start a Lagrange game. Tools: `get_rules`, `new_game`, `get_view`, `submit_orders`, `declare_blocks`, `list_games`. Orders use names, for example "send the cruiser and two frigates from Wezen to Pollux and build a frigate at Wezen". When the Rival attacks, Claude shows you the battle and you choose blocks.
