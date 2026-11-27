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
2. **MCP server**: let any LLM agent play through tools.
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
