// Selbsttest für score.js: node test_score.js
const assert = require("node:assert");
const { scorePlayers } = require("./score.js");

const market = { snapshots: [
  { date: "2026-12-18", players: [{ name: "A", mv: 10e6 }, { name: "B", mv: 5e6, own: true }] },
  { date: "2026-12-21", players: [
    { name: "A", mv: 10.6e6, status: "fit" },                         // +6 % in 3 Tagen
    { name: "B", mv: 4.9e6, own: true, status: "verletzt" },
    { name: "C", mv: 2e6, delta: 40000 },                             // neu, nur Tages-Delta
  ] },
] };
const signals = {
  phase: { type: "pause", pause: "winterpause", days_to_restart: 3 },
  players: { A: { creators: [{ kind: "buy", source: "YT", title: "A kaufen!", url: "u" }] } },
};
const tips = [{ name: "C", kind: "sell", source: "TikTok", date: "2026-12-20" }, { name: "C", kind: "buy", source: "alt", date: "2026-11-01" }];
const r = Object.fromEntries(scorePlayers(market, signals, tips, Date.parse("2026-12-21")).map((p) => [p.name, p]));

assert.strictEqual(r.A.rec, null);                                      // Auswahl macht buyPicks (test_kader.js)
assert.deepStrictEqual(r.A.signals.map((s) => s.pts), [24, 15, 10]);   // Trend 2 %/T * 12, Creator (Winterpause 15), Neustart naht

// Winterpause weit vor Neustart: kein Abzug, Creator-Kauf zählt 15; Länderspielpause weiter -6 und Creator 10
const at = (phase) => Object.fromEntries(scorePlayers(market, { ...signals, phase }, [], Date.parse("2026-12-21")).map((p) => [p.name, p]));
const w = at({ type: "pause", pause: "winterpause", days_to_restart: 18 }).A;
assert.deepStrictEqual(w.signals.map((s) => s.pts), [24, 15]);
assert.strictEqual(w.signals[1].label, "Creator: Kauf, Winterpause (1)");
assert.deepStrictEqual(at({ type: "pause", pause: "lsp", days_to_restart: 12 }).A.signals.map((s) => s.pts), [24, 10, -6]);
assert.strictEqual(r.B.rec, "Verkaufen");
assert.ok(r.B.signals.some((s) => s.label === "Status: verletzt"));
assert.deepStrictEqual(r.C.signals.map((s) => s.label), ["MW heute +2,0 %", "Tipp: Verkauf (1)", "Neustart in 3 T"]); // alter Tipp ignoriert
assert.strictEqual(r.C.score, 19);                                      // 24 - 15 + 10
// Bietpreis: an jedem Marktspieler, nicht am eigenen Kader
const { bidPrice } = require("./score.js");
for (const p of Object.values(r)) assert.strictEqual(!!p.bid, !p.own, p.name);
assert.strictEqual(r.A.bid.amount, 11236000);                           // 10,6 Mio + 1 % + 3 % (2 %/T) + 2 % Creator
assert.strictEqual(bidPrice({ mv: 1000500 }, null, 0).amount, 1011000);  // Trend unbekannt: 1 %, auf 1.000 aufgerundet
assert.strictEqual(bidPrice({ mv: 1e6 }, -3, 0).amount, 1010000);        // fallender Wert senkt nicht unter +1 %
assert.strictEqual(bidPrice({ mv: 1e6 }, 20, 5).amount, 1100000);        // Deckel 10 %
assert.strictEqual(bidPrice({ mv: 1e6, price: 1500000 }, 0, 0).amount, 1500000); // nie unter dem geforderten Preis
// Mitmanager: höherer Grundaufschlag und Deckel als bei Kickbase; unbekannter Anbieter wird genannt
const from = (seller, daily = 0, tips = 0, extra = {}) => bidPrice({ mv: 1e6, seller, ...extra }, daily, tips);
assert.strictEqual(from("kickbase").amount, 1010000); assert.strictEqual(from("manager").amount, 1080000);
assert.strictEqual(from("manager", 2, 1).amount, 1130000);               // 8 + 3 + 2 %
assert.strictEqual(from("manager", 20, 5).amount, 1200000);              // Deckel 20 %
assert.strictEqual(from("manager", 0, 0, { price: 1400000 }).amount, 1400000);
assert.ok(from("manager").why.includes("Mitmanager verkauft") && from(undefined).why.includes("noch nicht erfasst"));
assert.deepStrictEqual(scorePlayers({ snapshots: [] }, {}, []), []);
console.log("ok");
