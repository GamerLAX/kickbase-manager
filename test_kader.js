// Selbsttest für kader.js: node test_kader.js
const assert = require("node:assert");
const { expectedPoints, bestLineup, sellPlan } = require("./kader.js");

const P = (name, pos, avg, mv, extra = {}) => ({ name, pos, avg, mv: mv * 1e6, own: true, ...extra });
const squad = [
  P("TW1", "TW", 50, 5), P("TW2", "TW", 20, 1),
  P("A1", "ABW", 80, 10), P("A2", "ABW", 70, 8), P("A3", "ABW", 60, 6), P("A4", "ABW", 30, 2),
  P("M1", "MF", 90, 12), P("M2", "MF", 85, 11), P("M3", "MF", 40, 3), P("M4", "MF", 35, 2),
  P("S1", "ANG", 100, 20), P("S2", "ANG", 95, 18), P("S3", "ANG", 10, 1),
];

// Faktoren und Begründung
const ex = Object.fromEntries(expectedPoints([...squad,
  P("V", "MF", 60, 5, { status: "verletzt" }), P("U", "MF", 60, 5, { start: "unsicher" }), P("X", "ST", null, 4)],
  { players: { A1: { news: [{ kind: "injury" }] } } }).map((p) => [p.name, p]));
assert.strictEqual(ex.V.exp, 0);
assert.strictEqual(ex.U.exp, 30);
assert.ok(ex.U.why.includes("Startelf unsicher ×0,5"));
assert.strictEqual(ex.A1.exp, 40);                 // News: Ausfall halbiert
assert.strictEqual(ex.X.pos, "ANG");               // ST wird zu ANG
assert.ok(ex.X.why[0].startsWith("Ø geschätzt"));  // ohne Ø aus Marktwert geschätzt

// Aufstellung: 3 starke ANG, 2 starke MF -> 4-3-3 bzw. 3-4-3 schlägt Formationen mit 4 MF
const pts = expectedPoints(squad);
const lu = bestLineup(pts);
assert.strictEqual(lu.start.length, 11);
assert.strictEqual(lu.missing, 0);
assert.ok(lu.start.some((p) => p.name === "TW1") && !lu.start.some((p) => p.name === "TW2"));
const best = Math.max(...[[3,4,3],[3,5,2],[4,2,4],[4,3,3],[4,4,2],[4,5,1],[5,3,2],[5,4,1]].map(([d, m, f]) =>
  50 + [80, 70, 60, 30].slice(0, d).reduce((a, b) => a + b, 0) + [90, 85, 40, 35].slice(0, m).reduce((a, b) => a + b, 0)
     + [100, 95, 10].slice(0, f).reduce((a, b) => a + b, 0)));
assert.strictEqual(lu.total, best);
assert.strictEqual(lu.bench.length, squad.length - 11);

// Verkaufsrechner: Budget reicht
assert.deepStrictEqual(sellPlan(pts, 5e6, 2e6).sells, []);
// Es fehlen 1,5 Mio: Bankspieler TW2 (1 Mio) reicht nicht allein, TW2 + S3 (2 Mio) kosten 0 Startelf-Punkte
const plan = sellPlan(pts, -1e6, 0.5e6);
assert.strictEqual(plan.need, 1.5e6);
assert.strictEqual(plan.loss, 0);
assert.ok(plan.after >= 0);
assert.ok(plan.sells.every((p) => lu.bench.includes(p)), plan.sells.map((p) => p.name));
// Bei gleichem Verlust gewinnt der kleinere Überschuss
assert.ok(plan.proceeds <= 3e6, plan.proceeds);
// Viel Geld nötig: Verkauf aus der Startelf, Verlust > 0, Budget danach >= 0
const big = sellPlan(pts, -30e6, 0);
assert.ok(big.loss > 0 && big.after >= 0 && big.sells.length <= 4);
// Unerreichbar mit 4 Verkäufen
assert.strictEqual(sellPlan(pts, -500e6, 0).sells, null);
console.log("ok");
