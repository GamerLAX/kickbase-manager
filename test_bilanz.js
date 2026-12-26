// Selbsttest für bilanz.js: node test_bilanz.js
const assert = require("node:assert");
const { record, evaluate } = require("./bilanz.js");
const P = (name, mv, extra) => ({ name, team: "FCB", pos: "MF", mv, own: false, ...extra });
// Vier Tage: "Gut" steigt stark, "Lahm" schwach, der Rest um 2 %, "Weg" ist nur am ersten Tag zu sehen, "Mo" gehört einem Mitmanager
const day = (i) => ({ date: `2026-12-2${i}`, budget: 5e6, players: [P("Gut", 1e6 * (1 + 0.1 * i)), P("Lahm", 1e6 + 1e3 * i), ...["R1", "R2", "R3"].map((n) => P(n, 1e6 * 1.02 ** i)),
  P("Mo", 9e6, { seller: "manager" }), ...(i ? [] : [P("Weg", 1e6)])] });
const leagues = { A: { snapshots: [0, 1, 2, 3].map(day), bids: [] } };
const b = (name, mv, bid) => ({ name, team: "FCB", mv, bid }), e = (date, league, buys, wait = [], sell = []) => ({ date, league, buys, wait, sell });
const log = [e("2026-12-20", "A", [b("Gut", 1e6, 1.1e6), b("Lahm", 1e6, 1.1e6), b("Weg", 1e6, 1.1e6), b("Mo", 9e6, 1e7)], [b("Gut", 1e6)], [b("Lahm", 1e6)]),
  e("2026-12-20", "B", [{ name: "Gut", mv: 1e6, bid: 1.1e6 }]), e("2026-12-21", "A", [b("Gut", 1.1e6, 1.2e6)])];
const tips = { v1: { source: "Kanal", date: "2026-12-20T21:30:00+00:00", tips: [{ name: "Gut", kind: "buy" }, { name: "Lahm", kind: "sell" }, { name: "Weg", kind: "buy" }] } };  // 22:30 Uhr deutsche Zeit
const r = evaluate({ log, tips }, leagues);
assert.deepStrictEqual([r.buys.total, r.buys.measured, r.buys.up, r.buys.good, r.buys.paid], [4, 2, 2, 1, 1]);  // "Gut" zählt nur einmal, auch ohne Verein und am Tag danach
assert.deepStrictEqual(r.buys.items[0], { name: "Gut", date: "2026-12-20", to: "2026-12-23", change: 30, usual: 6.1, paid: true, good: true });
assert.deepStrictEqual([r.wait.measured, r.wait.good, r.wait.items[0].to, r.sell.measured, r.sell.good], [1, 1, "2026-12-21", 1, 0]);
assert.deepStrictEqual([r.creators.Kanal.total, r.creators.Kanal.measured, r.creators.Kanal.good], [3, 2, 2]);

// Aufzeichnen: gleicher Tag wird ersetzt, frühere Tage und Tipps gelöschter Videos bleiben
const market = { leagues }, old = { log: [e("2026-12-23", "A", [b("Alt", 1, 1)]), e("2026-12-19", "A", [b("Alt", 1, 1)])], tips };
const next = record(old, market, {}, { v2: [{ name: "Gut", kind: "buy", quote: "x" }], v3: [], v4: [{ name: "Gut", kind: "buy", quote: "x" }] }, { v2: { source: "K2", date: "2026-12-23T10:00:00+00:00" }, v3: {} }, Date.parse("2026-12-24T10:00:00Z"));
assert.deepStrictEqual(next.log.map((x) => x.date), ["2026-12-19", "2026-12-23"]);
assert.ok(next.log[1].buys.length && next.log[1].buys.every((x) => x.bid >= x.mv && x.name !== "Alt"));
assert.deepStrictEqual([Object.keys(next.tips), next.tips.v2.tips], [["v1", "v2"], [{ name: "Gut", kind: "buy" }]]);
console.log("ok");
