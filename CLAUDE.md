# Working in this repo

This codebase is built mostly by coding agents. These rules keep it coherent.

## Architecture rules
- `packages/engine` is pure and deterministic. No I/O, no `Date.now()`, no `Math.random()`. All randomness comes from `rng.ts`, seeded from game state.
- `resolveRound(state, orders)` never mutates its input. State must stay JSON-serializable.
- Players never see `GameState`. Every player (human, scripted bot, LLM agent, AI faction) gets a `FactionView` from `viewFor()` and returns `Order[]`. Fog of war is enforced only there.
- All factions submit orders simultaneously; resolution order is sorted and deterministic.
- New mechanics go in `rules.ts` as a named phase, with a test.
- A round has two phases: `resolveRound` (orders, travel, battle detection) and, when a defender has ships at a battle, `resolveBlocks` (combat, capture, builds, scoring). `playRound` in `play.ts` runs both for scripted players.
- Combat is deterministic and Magic-style. Ship stats live only in `ships.ts`. The battle-lab tests in `engine.test.ts` cover each keyword; add one for any new keyword.

## Planned packages
- `packages/mcp` (built): MCP server. `session.ts` owns persistence and name resolution; `server.ts` only maps tools to session calls. Import the engine by relative path (Node will not strip types under node_modules).
- `packages/arena`: runs matches between agents and bots, saves replays (seed + orders per round).
- `packages/gm`: AI game master. It acts only through engine-validated events, never by editing state directly.
- `packages/web` (built): 16-bit style browser client. Runs the engine in the page against the greedy bot; renders only from `viewFor` plus the player's own ships. `npm run build:web` inlines everything into `dist/index.html`. Next: replay viewer.

## Workflow
- Node >= 22.18 runs `.ts` directly. Import with explicit `.ts` extensions.
- Run `npm run check` (typecheck + tests) before every commit. It must pass.
- Any change to game rules must keep `bot games terminate with a winner and replay identically` passing.
- Keep commits small and messages descriptive.
