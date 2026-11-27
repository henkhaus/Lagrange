// Watch two baseline bots play a full game.
// Usage: npm run watch [-- <seed>]
import { createGame, resolveRound, viewFor, greedyBot, score, type RoundOrders } from "../packages/engine/src/index.ts";

const seed = Number(process.argv[2] ?? 1);
let state = createGame({ seed, factions: [{ id: "red", name: "Red" }, { id: "blue", name: "Blue" }] });

const summary = () =>
  Object.values(state.factions).map((f) => {
    const systems = Object.values(state.systems).filter((s) => s.owner === f.id).length;
    const ships = Object.values(state.fleets).filter((fl) => fl.owner === f.id).reduce((n, fl) => n + fl.ships, 0);
    return `${f.name}: ${systems} systems, ${ships} ships, score ${score(state, f.id)}`;
  }).join(" | ");

console.log(`Lagrange, seed ${seed}: ${Object.keys(state.systems).length} systems in a ${state.diameter}^3 universe`);
console.log(`Round 0  ${summary()}`);

while (!state.winner) {
  const orders: RoundOrders = {};
  for (const id of Object.keys(state.factions)) orders[id] = greedyBot(viewFor(state, id));
  state = resolveRound(state, orders);
  const notable = state.events.filter((e) => e.round === state.round && (e.kind === "battle" || e.kind === "captured" || e.kind === "eliminated"));
  for (const e of notable) console.log(`  r${e.round}: ${e.text}`);
  if (state.round % 25 === 0) console.log(`Round ${state.round}  ${summary()}`);
}
console.log(`\nWinner: ${state.factions[state.winner].name} after ${state.round} rounds`);
console.log(summary());
