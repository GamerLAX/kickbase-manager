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

assert.strictEqual(r.A.rec, "Kaufen");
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
assert.strictEqual(r.C.rec, "Kaufen");                                  // 24 - 15 + 10 = 19
assert.deepStrictEqual(scorePlayers({ snapshots: [] }, {}, []), []);
console.log("ok");
