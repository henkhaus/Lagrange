// Lagrange browser client. Runs the engine locally: you are the Concord, the
// greedy bot plays the Hegemony. Rendering uses only your FactionView (plus
// your own ships' routes), so fog of war holds here too.
import {
  createGame, resolveRound, resolveBlocks, viewFor, greedyBot, greedyBlocks, score, distance,
  SHIPS, SHIP_TYPES, supplyCap,
  type GameState, type Order, type Block, type FactionView, type ShipType, type RoundOrders,
} from "../../engine/src/index.ts";

const YOU = "you", RIVAL = "rival", SAVE = "lagrange-save-v2";
const $ = (id: string) => document.getElementById(id)!;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// ------------------------------------------------------------ game state

interface Save { state: GameState; history: { orders: RoundOrders; blocks?: Record<string, Block[]> }[] }
let game = undefined as unknown as Save;
let queue: Order[] = [];
let selected: string | null = null;
let picked = new Set<string>();
let targeting = false;
let assign = new Map<string, string>(); // blocker -> attacker
let pickBlocker: string | null = null;
let yaw = 0.6, pitch = 0.55, dragging = false, dragX = 0, dragY = 0, moved = 0;

function newGame(seed = Math.floor(Math.random() * 1e9)) {
  game = {
    state: createGame({ seed, factions: [{ id: YOU, name: "Concord" }, { id: RIVAL, name: "Hegemony" }] }),
    history: [],
  };
  queue = []; selected = homeId(); picked.clear(); targeting = false;
  save();
  say(`Seed ${seed}. The Concord holds ${sysName(homeId()!)}.\nThe Hegemony is out there somewhere.\nTap a star, pick ships, and END TURN.`);
}
function save() { try { localStorage.setItem(SAVE, JSON.stringify(game)); } catch { /* storage unavailable */ } }
function load(): boolean {
  try { const raw = localStorage.getItem(SAVE); if (raw) { game = JSON.parse(raw); return true; } } catch { /* ignore */ }
  return false;
}
const view = (): FactionView => viewFor(game.state, YOU);
const homeId = () => view().systems.find((s) => s.owner === YOU)?.id ?? null;
const sysName = (id: string) => view().systems.find((s) => s.id === id)?.name ?? id;

// ------------------------------------------------------------ sprites

const ART: Record<ShipType, string[]> = {
  interceptor: ["...##...", "..#++#..", "..####..", ".#.##.#.", "#..##..#", "...##...", "..#..#..", "........"],
  frigate: ["...##...", "..####..", ".##++##.", "########", "#.####.#", "..####..", ".##..##.", "........"],
  torpedo: ["....#...", "...###..", "...#+#..", "...###..", "...###..", "..#####.", "..#.#.#.", "........"],
  cruiser: ["..####..", ".##++##.", "########", "##+##+##", "########", ".######.", "##.##.##", "#......#"],
  dreadnought: ["#.####.#", "########", "##++++##", "########", "#+####+#", "########", ".######.", "##.##.##"],
};
const COLORS: Record<string, [string, string]> = { you: ["#47c8ff", "#eaffff"], rival: ["#ff4d6d", "#ffe0e6"] };
const spriteCache = new Map<string, HTMLCanvasElement>();
function sprite(type: ShipType, owner: string): HTMLCanvasElement {
  const key = `${type}:${owner}`;
  if (spriteCache.has(key)) return spriteCache.get(key)!;
  const c = document.createElement("canvas");
  c.width = c.height = 8;
  const g = c.getContext("2d")!;
  const [body, light] = COLORS[owner] ?? COLORS.rival;
  ART[type].forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch === ".") return;
    g.fillStyle = ch === "+" ? light : body;
    g.fillRect(x, y, 1, 1);
  }));
  spriteCache.set(key, c);
  return c;
}
const spriteUrl = (type: ShipType, owner: string) => sprite(type, owner).toDataURL();
const statText = (t: ShipType) => {
  const s = SHIPS[t];
  const kw = s.keywords.map((k) => ({ first_strike: "FS", deathtouch: "DT", trample: "TR" })[k]).join(" ");
  return `${s.power}/${s.toughness}${kw ? " " + kw : ""}`;
};

// ------------------------------------------------------------ starmap

const canvas = $("map") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;
const W = 256, H = 224;
const bgStars = Array.from({ length: 70 }, (_, i) => ({ x: (i * 97) % W, y: (i * 53 + i * i) % H, p: i % 3 }));

function project(p: { x: number; y: number; z: number }) {
  const D = game.state.diameter, c = D / 2;
  const px = p.x - c, py = p.y - c, pz = p.z - c;
  const x1 = px * Math.cos(yaw) - pz * Math.sin(yaw);
  const z1 = px * Math.sin(yaw) + pz * Math.cos(yaw);
  const y2 = py * Math.cos(pitch) - z1 * Math.sin(pitch);
  const depth = py * Math.sin(pitch) + z1 * Math.cos(pitch);
  const scale = Math.min(W, H) / (D * 1.55);
  return { x: Math.round(W / 2 + x1 * scale), y: Math.round(H / 2 + 8 + y2 * scale), depth };
}

function line(a: { x: number; y: number }, b: { x: number; y: number }, color: string, dash = 0) {
  ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.setLineDash(dash ? [dash, dash] : []);
  ctx.beginPath(); ctx.moveTo(a.x + 0.5, a.y + 0.5); ctx.lineTo(b.x + 0.5, b.y + 0.5); ctx.stroke();
  ctx.setLineDash([]);
}

function draw(t = 0) {
  const v = view();
  ctx.fillStyle = "#0b0b2a"; ctx.fillRect(0, 0, W, H);
  for (const s of bgStars) {
    ctx.fillStyle = (Math.floor(t / 600) + s.p) % 3 === 0 ? "#8a8ad0" : "#3a3a7a";
    ctx.fillRect(s.x, s.y, 1, 1);
  }
  // Floor grid of the universe cube.
  const D = game.state.diameter;
  for (let i = 0; i <= D; i += D / 5) {
    line(project({ x: i, y: D, z: 0 }), project({ x: i, y: D, z: D }), "#2a2a6a");
    line(project({ x: 0, y: D, z: i }), project({ x: D, y: D, z: i }), "#2a2a6a");
  }
  const pos = new Map(v.systems.map((s) => [s.id, project(s.pos)]));

  // Queued moves and own ships in transit.
  for (const o of queue) if (o.type === "move") {
    const from = game.state.ships[o.ships[0]]?.at;
    if (from) line(pos.get(from)!, pos.get(o.to)!, "#ffd447", 2);
  }
  for (const s of Object.values(game.state.ships)) {
    if (s.owner !== YOU || !s.transit) continue;
    const a = pos.get(s.transit.from)!, b = pos.get(s.transit.to)!;
    line(a, b, "#2f6f9a", 1);
    const total = distance(game.state.systems[s.transit.from].pos, game.state.systems[s.transit.to].pos);
    const f = 1 - s.transit.remaining / total;
    ctx.fillStyle = "#eaffff";
    ctx.fillRect(Math.round(a.x + (b.x - a.x) * f) - 1, Math.round(a.y + (b.y - a.y) * f) - 1, 3, 3);
  }

  const order = [...v.systems].sort((a, b) => pos.get(b.id)!.depth - pos.get(a.id)!.depth);
  for (const s of order) {
    const p = pos.get(s.id)!;
    const r = Math.max(1, Math.round(2 + s.industry * 0.6 - p.depth / D));
    const col = !s.visible ? "#4a4a8a" : s.owner === YOU ? "#47c8ff" : s.owner === RIVAL ? "#ff4d6d" : "#c9c9dc";
    if (s.owner === YOU || s.owner === RIVAL) { ctx.fillStyle = col + "33"; ctx.fillRect(p.x - r - 2, p.y - r - 2, r * 2 + 5, r * 2 + 5); }
    ctx.fillStyle = col; ctx.fillRect(p.x - r, p.y - r, r * 2 + 1, r * 2 + 1);
    ctx.fillStyle = "#fff"; ctx.fillRect(p.x - r + 1, p.y - r + 1, 1, 1);
    const enemy = v.visibleEnemyShips.find((e) => e.at === s.id);
    if (enemy) ctx.drawImage(sprite(enemy.type, enemy.owner), p.x + r + 1, p.y - r - 8);
    const mine = v.yourShips.find((e) => e.at === s.id);
    if (mine && s.owner !== YOU) ctx.drawImage(sprite(mine.type, YOU), p.x - r - 9, p.y - r - 8);
    if (s.id === selected) {
      const k = Math.floor(t / 250) % 2 ? 4 : 5;
      ctx.strokeStyle = "#ffd447"; ctx.strokeRect(p.x - r - k + 0.5, p.y - r - k + 0.5, r * 2 + k * 2, r * 2 + k * 2);
    }
  }
  if (selected) {
    const p = pos.get(selected)!;
    ctx.font = "8px 'Press Start 2P', monospace";
    const label = sysName(selected).toUpperCase();
    const w = ctx.measureText(label).width;
    const x = Math.min(W - w - 4, Math.max(4, p.x - w / 2));
    const y = p.y + 16 > H - 14 ? p.y - 12 : p.y + 16;
    ctx.fillStyle = "#000a"; ctx.fillRect(x - 2, y - 8, w + 4, 10);
    ctx.fillStyle = "#ffd447"; ctx.fillText(label, x, y);
  }
  requestAnimationFrame(draw);
}

function toCanvas(e: PointerEvent) {
  const r = canvas.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
}
canvas.addEventListener("pointerdown", (e) => { dragging = true; dragX = e.clientX; dragY = e.clientY; moved = 0; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener("pointermove", (e) => {
  if (!dragging) return;
  const dx = e.clientX - dragX, dy = e.clientY - dragY;
  moved += Math.abs(dx) + Math.abs(dy);
  yaw += dx * 0.01; pitch = Math.max(0.1, Math.min(1.3, pitch + dy * 0.008));
  dragX = e.clientX; dragY = e.clientY;
});
canvas.addEventListener("pointerup", (e) => {
  dragging = false;
  if (moved > 8) return;
  const c = toCanvas(e);
  let best: { id: string; d: number } | null = null;
  for (const s of view().systems) {
    const p = project(s.pos);
    const d = Math.hypot(p.x - c.x, p.y - c.y);
    if (d < 12 && (!best || d < best.d)) best = { id: s.id, d };
  }
  if (best) tapSystem(best.id);
});

// ------------------------------------------------------------ commands

const queuedShips = () => new Set(queue.flatMap((o) => (o.type === "move" ? o.ships : [])));
const queuedCost = () => queue.reduce((n, o) => n + (o.type === "build" ? SHIPS[o.ship].cost : 0), 0);
const queuedBuilds = () => queue.filter((o) => o.type === "build").length;

function tapSystem(id: string) {
  if (targeting && selected && picked.size) {
    if (id === selected) { targeting = false; render(); return; }
    queue.push({ type: "move", ships: [...picked], to: id });
    say(`${picked.size} ship${picked.size > 1 ? "s" : ""} ordered from ${sysName(selected)} to ${sysName(id)}.`);
    picked.clear(); targeting = false; render(); return;
  }
  selected = id; picked.clear(); targeting = false; render();
}

function render() {
  const v = view(), st = game.state;
  const budget = v.budget - queuedCost();
  const room = v.supply.cap - v.supply.fielded - queuedBuilds();
  $("hud").innerHTML = `<span>RND ${v.round}/${v.maxRounds}</span><span class="you">YOU ${score(st, YOU)}</span><span class="rival">FOE ${score(st, RIVAL)}</span>`;
  $("hint").textContent = v.winner ? (v.winner === YOU ? "VICTORY" : "DEFEAT")
    : targeting ? "TAP A DESTINATION" : "DRAG TO ROTATE  TAP A STAR";
  ($("endTurn") as HTMLButtonElement).disabled = !!v.winner;

  const s = v.systems.find((x) => x.id === selected);
  let html = "";
  if (!s) html = `<h2>COMMAND</h2><p class="muted">Tap a star on the map.</p>`;
  else {
    const owner = !s.visible ? `<span class="unseen">UNSEEN</span>` : s.owner === YOU ? `<span class="you">CONCORD</span>`
      : s.owner === RIVAL ? `<span class="rival">HEGEMONY</span>` : `<span class="neutral">NEUTRAL</span>`;
    const shields = s.shields === null ? "?" : `${s.shields}/${s.maxShields}`;
    html += `<h2>${esc(s.name.toUpperCase())}</h2><div class="row muted" style="margin-bottom:8px">
      <span>${owner}</span><span>IND ${s.industry}</span><span>SHIELD ${shields}</span></div>`;
    const taken = queuedShips();
    const docked = v.yourShips.filter((x) => x.at === s.id);
    if (docked.length) {
      html += `<div class="row">${docked.map((x) => `<button class="chip${picked.has(x.id) ? " on" : ""}" data-ship="${x.id}" ${taken.has(x.id) ? "disabled" : ""}>
        <img alt="" src="${spriteUrl(x.type, YOU)}"><span>${x.id}<br><small>${statText(x.type)}</small></span></button>`).join("")}</div>
        <div class="row" style="margin-top:8px"><button class="cmd go" id="moveBtn" ${picked.size ? "" : "disabled"}>MOVE ${picked.size || ""}</button>
        <button class="cmd" id="allBtn">SELECT ALL</button></div>`;
    }
    const foes = v.visibleEnemyShips.filter((x) => x.at === s.id);
    if (foes.length) html += `<p class="rival" style="margin:10px 0 4px">HOSTILES</p><div class="row">${foes.map((x) =>
      `<span class="chip"><img alt="" src="${spriteUrl(x.type, x.owner)}"><span>${x.id}<br><small>${statText(x.type)}</small></span></span>`).join("")}</div>`;
    if (s.owner === YOU) {
      html += `<p style="margin:12px 0 4px">BUILD <span class="muted">industry ${budget}, supply ${Math.max(0, room)}</span></p><div class="row">${SHIP_TYPES.map((t) =>
        `<button class="chip" data-build="${t}" ${SHIPS[t].cost > budget || room <= 0 || v.winner ? "disabled" : ""}><img alt="" src="${spriteUrl(t, YOU)}">
        <span>${t.slice(0, 5).toUpperCase()} ${SHIPS[t].cost}<br><small>${statText(t)}</small></span></button>`).join("")}</div>`;
    }
    if (targeting) {
      const from = v.systems.find((x) => x.id === selected)!;
      html += `<p class="muted" style="margin:12px 0 4px">Or pick a destination:</p><div class="list">${v.systems
        .filter((x) => x.id !== selected)
        .map((x) => ({ x, d: distance(from.pos, x.pos) })).sort((a, b) => a.d - b.d)
        .map(({ x, d }) => `<button data-dest="${x.id}"><span>${esc(x.name)}</span><span class="${!x.visible ? "unseen" : x.owner === YOU ? "you" : x.owner === RIVAL ? "rival" : "neutral"}">${d.toFixed(1)}</span></button>`).join("")}</div>`;
    }
  }
  $("panel").innerHTML = html;

  $("queue").innerHTML = queue.length ? `<div class="list">${queue.map((o, i) => `<button data-undo="${i}"><span>${o.type === "move"
    ? `MOVE ${o.ships.length} → ${esc(sysName(o.to))}` : `BUILD ${o.ship.toUpperCase()} @ ${esc(sysName(o.at))}`}</span><span class="muted">✕</span></button>`).join("")}</div>`
    : `<p class="muted" style="margin:0">No orders yet. Supply ${v.supply.fielded}/${supplyCap(v.systems.filter((x) => x.owner === YOU).length)}.</p>`;
}

$("panel").addEventListener("click", (e) => {
  const el = (e.target as HTMLElement).closest("button");
  if (!el || !selected) return;
  if (el.dataset.ship) { picked.has(el.dataset.ship) ? picked.delete(el.dataset.ship) : picked.add(el.dataset.ship); targeting = false; }
  else if (el.id === "allBtn") { const taken = queuedShips(); view().yourShips.filter((x) => x.at === selected && !taken.has(x.id)).forEach((x) => picked.add(x.id)); }
  else if (el.id === "moveBtn") targeting = true;
  else if (el.dataset.build) queue.push({ type: "build", at: selected, ship: el.dataset.build as ShipType });
  else if (el.dataset.dest) { tapSystem(el.dataset.dest); return; }
  render();
});
$("queue").addEventListener("click", (e) => {
  const el = (e.target as HTMLElement).closest("button");
  if (el?.dataset.undo) { queue.splice(Number(el.dataset.undo), 1); render(); }
});

// ------------------------------------------------------------ turns

function endTurn() {
  if (game.state.winner) return;
  const orders: RoundOrders = { [YOU]: queue, [RIVAL]: greedyBot(viewFor(game.state, RIVAL)) };
  game.state = resolveRound(game.state, orders);
  game.history.push({ orders });
  queue = []; picked.clear(); targeting = false;
  if (game.state.phase === "blocks") {
    if (view().blocksNeeded.length) { openBattle(); save(); render(); return; }
    finishBlocks([]);
  }
  afterRound();
}

function finishBlocks(mine: Block[]) {
  const blocks = { [YOU]: mine, [RIVAL]: greedyBlocks(viewFor(game.state, RIVAL)) };
  game.state = resolveBlocks(game.state, blocks);
  game.history[game.history.length - 1].blocks = blocks;
}

function afterRound(defense = "") {
  save();
  const st = game.state;
  const defended = new Set(st.events.filter((e) => e.round === st.round && e.kind === "battle" && e.text.includes("(Concord defends)"))
    .map((e) => e.text));
  const events = st.events.filter((e) => e.round === st.round && (e.visibleTo.length === 0 || e.visibleTo.includes(YOU))
    && e.kind !== "arrived" && !(defense && defended.has(e.text)) && !(e.kind === "battle" && e.text.includes("is under attack")));
  const text = [defense, ...events.map((e) => e.text)].filter(Boolean).join("\n\n") || "Quiet round. Nothing stirs.";
  say(`ROUND ${st.round}\n${text}`);
  if (selected && !view().systems.find((s) => s.id === selected)) selected = homeId();
  render();
}

// ------------------------------------------------------------ battle screen

interface Forecast {
  dead: Set<string>;
  shields: Record<string, number>;
  falls: Record<string, boolean>;
  toShields: Map<string, number>; // attacker -> damage it deals to shields
}

/** Run the real engine on a copy with the current blocks to show exactly what will happen. */
function forecast(blocks: Block[]): Forecast {
  const after = resolveBlocks(game.state, { [YOU]: blocks, [RIVAL]: greedyBlocks(viewFor(game.state, RIVAL)) });
  const v = view();
  const dead = new Set<string>();
  const shields: Record<string, number> = {}, falls: Record<string, boolean> = {};
  const toShields = new Map<string, number>();
  for (const b of v.blocksNeeded) {
    for (const a of b.attackers) if (!after.ships[a.id]) dead.add(a.id);
    for (const id of b.blockers) if (!after.ships[id]) dead.add(id);
    falls[b.system] = after.systems[b.system].owner !== YOU;
    shields[b.system] = falls[b.system] ? 0 : after.systems[b.system].shields;
    for (const a of b.attackers) {
      const blockedBy = blocks.filter((x) => x.attacker === a.id);
      const st = SHIPS[a.type];
      if (!blockedBy.length) { toShields.set(a.id, st.power); continue; }
      if (!st.keywords.includes("trample")) continue;
      const absorb = blockedBy.reduce((n, x) => n + SHIPS[v.yourShips.find((y) => y.id === x.blocker)!.type].toughness, 0);
      if (st.power > absorb) toShields.set(a.id, st.power - absorb);
    }
  }
  return { dead, shields, falls, toShields };
}

function openBattle() {
  assign = new Map(); pickBlocker = null;
  $("battle").classList.add("open");
  renderBattle();
}

const shipChip = (id: string, type: ShipType, owner: string, extra = "", attrs = "") =>
  `<button class="chip ${extra}" ${attrs}><img alt="" src="${spriteUrl(type, owner)}"><span>${id}<br><small>${statText(type)}</small></span></button>`;

function renderBattle() {
  const v = view();
  const blocks = [...assign].map(([blocker, attacker]) => ({ blocker, attacker }));
  const f = forecast(blocks);
  $("battleWin").innerHTML = v.blocksNeeded.map((b) => {
    const s = v.systems.find((x) => x.id === b.system)!;
    const max = s.maxShields ?? 1, now = s.shields ?? 0, next = f.shields[b.system];
    const lostYours = b.blockers.filter((id) => f.dead.has(id)).length;
    const killed = b.attackers.filter((a) => f.dead.has(a.id)).length;
    const verdict = f.falls[b.system]
      ? `<div class="verdict bad">${esc(s.name.toUpperCase())} FALLS</div>`
      : `<div class="verdict good">${esc(s.name.toUpperCase())} HOLDS</div>`;
    const lanes = b.attackers.map((a) => {
      const blockers = [...assign].filter(([, at]) => at === a.id).map(([bl]) => bl);
      const hit = f.toShields.get(a.id);
      const result = [
        f.dead.has(a.id) ? `<span class="good">DESTROYED</span>` : "",
        hit ? `<span class="bad">-${hit} SHIELDS</span>` : "",
        !f.dead.has(a.id) && !hit ? `<span class="muted">STOPPED</span>` : "",
      ].join(" ");
      return `<div class="lane${pickBlocker ? " target" : ""}" data-lane="${a.id}">
        <div class="side-a">${shipChip(a.id, a.type, a.owner, f.dead.has(a.id) ? "dies" : "", `data-lane="${a.id}"`)}</div>
        <div class="vsx">VS</div>
        <div class="side-b">${blockers.length ? blockers.map((id) => shipChip(id, v.yourShips.find((y) => y.id === id)!.type, YOU,
          f.dead.has(id) ? "assigned dies" : "assigned", `data-blocker="${id}"`)).join("") : `<span class="open-slot" data-lane="${a.id}">UNBLOCKED</span>`}</div>
        <div class="result">${result}</div>
      </div>`;
    }).join("");
    const reserves = b.blockers.filter((id) => !assign.has(id));
    return `<h2>BATTLE AT ${esc(s.name.toUpperCase())}</h2>
      ${verdict}
      <div class="row muted"><span>SHIELDS ${now} → ${next} of ${max}</span><span>YOU LOSE ${lostYours}</span><span>THEY LOSE ${killed}</span></div>
      <div class="bar"><i style="width:${Math.round((next / max) * 100)}%"></i><u style="width:${Math.round(((now - next) / max) * 100)}%"></u></div>
      <div class="lanes">${lanes}</div>
      <div class="vs" style="color:var(--you)">YOUR RESERVES${reserves.length ? "" : ": all assigned"}</div>
      <div class="row">${reserves.map((id) => shipChip(id, v.yourShips.find((y) => y.id === id)!.type, YOU,
        `${pickBlocker === id ? "on" : ""} ${f.dead.has(id) ? "dies" : ""}`, `data-blocker="${id}"`)).join("")}</div>`;
  }).join("<hr style='border-color:#fff3;margin:14px 0'>") + `
    <p class="muted" style="margin:12px 0">${pickBlocker
      ? `Now tap the attacker ${pickBlocker} should block.`
      : "Each attacker gets a row. Tap one of your reserves, then the row it should block. Unblocked attackers hit the shields. Tap a blocker to send it back. The forecast updates as you go."}</p>
    <div class="row"><button class="cmd" id="autoBlocks">SUGGEST</button><button class="cmd" id="clearBlocks">CLEAR</button>
    <button class="cmd go" id="fight">FIGHT!</button></div>`;
}

$("battleWin").addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  const el = target.closest("button");
  const lane = target.closest("[data-lane]") as HTMLElement | null;
  if (el?.dataset.blocker) {
    const id = el.dataset.blocker;
    if (assign.has(id)) { assign.delete(id); pickBlocker = null; }
    else pickBlocker = pickBlocker === id ? null : id;
  } else if (lane && pickBlocker) { assign.set(pickBlocker, lane.dataset.lane!); pickBlocker = null; }
  else if (el?.id === "autoBlocks") { assign = new Map(greedyBlocks(view()).map((b) => [b.blocker, b.attacker])); pickBlocker = null; }
  else if (el?.id === "clearBlocks") { assign.clear(); pickBlocker = null; }
  else if (el?.id === "fight") { fight(); return; }
  else return;
  renderBattle();
});

function fight() {
  const blocks = [...assign].map(([blocker, attacker]) => ({ blocker, attacker }));
  const f = forecast(blocks);
  const v = view();
  const summary = v.blocksNeeded.map((b) => {
    const name = sysName(b.system);
    const lost = b.blockers.filter((id) => f.dead.has(id));
    const killed = b.attackers.filter((a) => f.dead.has(a.id)).map((a) => a.id);
    return `BATTLE AT ${name.toUpperCase()}\n` +
      `You destroyed: ${killed.length ? killed.join(", ") : "nothing"}\n` +
      `You lost: ${lost.length ? lost.join(", ") : "nothing"}\n` +
      (f.falls[b.system] ? `${name} has fallen to the Hegemony.` : `${name} holds. Shields at ${f.shields[b.system]}.`);
  }).join("\n\n");
  const done = () => {
    finishBlocks(blocks);
    $("battle").classList.remove("open");
    afterRound(summary);
  };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { done(); return; }
  // Play it out: lanes clash one at a time, then the shield bar drains.
  const lanes = [...document.querySelectorAll<HTMLElement>("#battleWin .lane")];
  ($("fight") as HTMLButtonElement).disabled = true;
  lanes.forEach((lane, i) => setTimeout(() => {
    lane.classList.add("clash");
    lane.querySelectorAll(".dies").forEach((c) => c.classList.add("boom"));
  }, 180 * i));
  setTimeout(() => document.querySelectorAll<HTMLElement>("#battleWin .bar u").forEach((u) => u.classList.add("drain")), 180 * lanes.length);
  setTimeout(done, 180 * lanes.length + 900);
}

// ------------------------------------------------------------ dialog

let typing = 0;
function say(text: string) {
  const box = $("dialog");
  clearInterval(typing);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce || text.length > 900) { box.textContent = text; return; }
  let i = 0;
  box.textContent = "";
  typing = window.setInterval(() => {
    i = Math.min(text.length, i + 3);
    box.textContent = text.slice(0, i);
    if (i >= text.length) { clearInterval(typing); box.insertAdjacentHTML("beforeend", ' <span class="more">▼</span>'); }
  }, 16);
  box.onclick = () => { clearInterval(typing); box.textContent = text; };
}

$("rulesWin").innerHTML = `<h2>HOW TO PLAY</h2>
  <p>You command the <span class="you">Concord</span>. Take star systems from the neutral worlds and the <span class="rival">Hegemony</span>.</p>
  <p><b>Each round</b> you queue moves and builds, then END TURN. The Hegemony moves at the same time.</p>
  <p><b>Industry</b> from your systems buys ships. Spend it or lose it. Supply cap: 6 + 3 per system.</p>
  <p><b>Ships at a system you do not own attack it</b> every round. Unblocked damage hits its shields. At 0 shields it falls.</p>
  <p><b>Battles</b> work like a card game. Each attacking ship either gets blocked or hits the shields.</p>
  <p>A blocked pair trades damage: each deals its first number (power) to the other. A ship dies when damage reaches its second number (toughness). Several of your ships can gang up on one attacker.</p>
  <p>When you defend, the battle screen shows one row per attacker and a live forecast: which ships die, how far the shields drop, and whether the system holds. Damage heals after each battle.</p>
  <div class="list" style="max-height:none">${SHIP_TYPES.map((t) => `<div class="chip"><img alt="" src="${spriteUrl(t, YOU)}"><span>${t.toUpperCase()} cost ${SHIPS[t].cost}, speed ${SHIPS[t].speed}<br><small>${statText(t)}</small></span></div>`).join("")}</div>
  <p class="muted">FS first strike: hits first. DT deathtouch: any damage kills. TR trample: excess damage hits shields.</p>
  <p class="muted">Highest score at round ${150} wins: 100 per system, 20 per industry, plus fleet value.</p>
  <button class="cmd go" id="closeRules">BACK</button>`;
$("rulesBtn").onclick = () => $("rules").classList.add("open");
$("rules").addEventListener("click", (e) => { if ((e.target as HTMLElement).id === "closeRules" || e.target === $("rules")) $("rules").classList.remove("open"); });
$("newGame").onclick = () => { newGame(); render(); };
$("endTurn").onclick = endTurn;

// ------------------------------------------------------------ boot

if (load() && game?.state?.phase) {
  selected = homeId();
  say(`Welcome back, commander. Round ${game.state.round}.`);
  if (game.state.phase === "blocks" && view().blocksNeeded.length) openBattle();
} else newGame();
render();
requestAnimationFrame(draw);
