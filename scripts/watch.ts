// Watch two baseline bots play a full game.
// Usage: npm run watch [-- <seed> [--all]]
import { createGame, playRound, greedyBot, greedyBlocks, score, SHIPS } from "../packages/engine/src/index.ts";

const seed = Number(process.argv[2] ?? 1);
const verbose = process.argv.includes("--all");
const bot = { orders: greedyBot, blocks: greedyBlocks };
let state = createGame({ seed, factions: [{ id: "red", name: "Red" }, { id: "blue", name: "Blue" }] });

const summary = () =>
  Object.values(state.factions).map((f) => {
    const systems = Object.values(state.systems).filter((s) => s.owner === f.id).length;
    const ships = Object.values(state.ships).filter((s) => s.owner === f.id);
    const power = ships.reduce((n, s) => n + SHIPS[s.type].power, 0);
    return `${f.name}: ${systems} systems, ${ships.length} ships (power ${power}), score ${score(state, f.id)}`;
  }).join(" | ");

console.log(`Lagrange, seed ${seed}: ${Object.keys(state.systems).length} systems in a ${state.diameter}^3 universe`);
console.log(`Round 0  ${summary()}`);

while (!state.winner) {
  state = playRound(state, { red: bot, blue: bot });
  for (const e of state.events.filter((e) => e.round === state.round)) {
    const interesting = e.kind === "captured" || e.kind === "eliminated" || e.kind === "game_over" ||
      (e.kind === "battle" && e.text.startsWith("Battle") && (verbose || e.text.includes("Blocks:")));
    if (interesting && (verbose || state.round <= 40 || e.kind !== "battle")) console.log(`  r${e.round}: ${e.text}`);
  }
  if (state.round % 25 === 0) console.log(`Round ${state.round}  ${summary()}`);
}
console.log(`\nWinner: ${state.factions[state.winner].name} after ${state.round} rounds`);
console.log(summary());
