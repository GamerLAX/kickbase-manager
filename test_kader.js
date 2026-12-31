// Selbsttest für kader.js: node test_kader.js
const assert = require("node:assert");
const { tradePicks, bidRoom, bidBlock, squadLimit, mergeState, sameState, filterMarket, sellTimes, dataAge, leagueStatus, expectedPoints, bestLineup, sellPlan, buyPicks, elevenPlan, matchdayPlan, swapPicks, teamPreview, teamDiff, berlinTime, berlinMs } = require("./kader.js");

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

// Nächster Gegner zählt mit, ohne Verein bleibt er neutral
const vs = expectedPoints([P("H", "MF", 100, 5, { team: "L" }), P("O", "MF", 100, 5)], { fixtures: { L: [{ opp: "X", home: false, ease: 0.9 }, { opp: "Y", home: true, ease: 1.2 }] } });
assert.deepStrictEqual(vs.map((p) => p.exp), [90, 100]);
assert.ok(vs[0].why.includes("gegen X (A) ×0,9") && !vs[1].game);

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
// BIGBOYS werden nicht verkauft, solange es anders reicht, sonst so wenige wie möglich
const bigs = (...ns) => pts.map((p) => (ns.includes(p.name) ? { ...p, bigboy: true } : p));
const noBig = sellPlan(bigs(big.sells[0].name), -30e6, 0);
assert.ok(noBig.after >= 0 && !noBig.sells.some((p) => p.bigboy), noBig.sells?.map((p) => p.name));
const rich = [P("Star1", "MF", 200, 50, { bigboy: true }), P("Star2", "MF", 190, 50, { bigboy: true }), P("Klein", "MF", 20, 1)].map((p) => ({ ...p, exp: p.avg }));
assert.deepStrictEqual(sellPlan(rich, -40e6, 0).sells.map((p) => p.name), ["Star2"]);
// Lieber ein Gebot zurückziehen als einen BIGBOY verkaufen
const keepBig = matchdayPlan(rich, [{ name: "G", amount: 10e6, player: { name: "G", pos: "ABW", exp: 90, mv: 10e6 } }], [], 5e6).best;
assert.deepStrictEqual([keepBig.sells.length, keepBig.drop.map((b) => b.name)], [0, ["G"]]);
// Teurer Lückenfüller würde einen BIGBOY kosten: dann der günstige
const tight = [P("TWx", "TW", 90, 5), P("Star", "MF", 200, 50, { bigboy: true }), P("Opfer", "ANG", 50, 10)].map((p) => ({ ...p, exp: p.avg }));
const saved = matchdayPlan(tight, [], [["Teuer", 100, 20], ["Billig", 10, 1]].map(([name, exp, mio]) => ({ name, pos: "ABW", exp, bid: { amount: mio * 1e6 } })), -5e6).best;
assert.ok(saved.saved && !saved.sells.some((p) => p.bigboy) && saved.after >= 0 && saved.buys.every((p) => p.name === "Billig"), JSON.stringify(saved));
// Unerreichbar mit 4 Verkäufen
assert.strictEqual(sellPlan(pts, -500e6, 0).sells, null);

// Schätzung ohne Ø wächst mit der Wurzel: vierfacher Marktwert = doppelte Punkte, keine 400-Punkte-Spieler
const est = expectedPoints([P("R", "MF", 60, 4), P("T", "MF", null, 16)]);
assert.strictEqual(est[1].exp, 120);

// Startelf: Verletzte und Unwahrscheinliche zählen nicht als einsatzfähig, die Lücke wird mit Position genannt
const hurt = expectedPoints(squad.map((p) => (["TW1", "TW2"].includes(p.name) ? { ...p, status: "verletzt" } : p.name === "M1" ? { ...p, start: "unwahrscheinlich" } : p)));
const hl = bestLineup(hurt);
assert.strictEqual(lu.gaps, 0); assert.strictEqual(hl.gaps, 1); assert.deepStrictEqual(hl.need, { TW: 1 });
assert.strictEqual(hl.start.length, 11);                                       // Verletzter füllt nur auf
// Verkaufen reißt keine Lücke, solange es anders geht: der einzige fitte TW bleibt, auch wenn er am wenigsten punktet
const thin = expectedPoints([P("T", "TW", 5, 9), ...squad.filter((p) => p.pos !== "TW")]);
const safe = sellPlan(thin, -9e6, 0);
assert.ok(safe.lineup.gaps === 0 && !safe.sells.some((p) => p.name === "T") && safe.after >= 0, safe.sells.map((p) => p.name));

// Kaufempfehlungen: immer welche, nach Nutzen für den Kader, Gegner und Geld
const M = (name, pos, avg, mv, extra = {}) => ({ name, pos, avg, mv: mv * 1e6, score: 0, signals: [], start: "sicher",
  bid: { amount: mv * 1e6 }, ...extra });
const mine = squad.map((p) => ({ ...p, score: 0, signals: [] }));
const g = (ease) => [{ md: 15, opp: "X", home: true, ease: 1 }, { md: 16, opp: "Y", home: true, ease }];
const sig = { phase: { next_matchday: 15 }, fixtures: { L: g(1.15), S: g(0.85) } };
const names = (ps) => ps.map((p) => p.name);
const pick = (market, free = 100e6, bids = []) => buyPicks([...mine, ...market], { bids }, sig, free, Date.parse("2026-12-22"));
let b = pick([M("Gut", "ABW", 90, 9), M("Schlecht", "ABW", 20, 9)]);
assert.deepStrictEqual(names(b), ["Gut", "Schlecht"]);                         // auch schwache Auswahl liefert Empfehlungen
assert.ok(b.every((p) => p.rec === "Kaufen" && p.bid));
b = pick([M("Leicht", "ABW", 90, 9, { team: "L" }), M("Schwer", "ABW", 90, 9, { team: "S" })]);
assert.strictEqual(b[0].name, "Leicht"); assert.strictEqual(b[0].score - b[1].score, 30);  // Gegner +15 / -15
b = pick([M("Privat", "ABW", 90, 9, { seller: "manager", bid: { amount: 9720000, pct: 8 } }), M("Bank", "ABW", 90, 9, { seller: "kickbase" })]);
assert.deepStrictEqual(names(b), ["Bank", "Privat"]); assert.strictEqual(b[0].score - b[1].score, 8);  // Overpay kostet Score
b = pick([M("Star", "ABW", 90, 9, { bigboy: true, seller: "manager", bid: { amount: 1e7, pct: 15 } }), M("Normal", "ABW", 90, 9, { seller: "manager", bid: { amount: 1e7, pct: 15 } })]);
assert.strictEqual(b[0].name, "Star"); assert.strictEqual(b[0].score - b[1].score, 22);  // +15 Bonus, nur 8 statt 15 Abzug
b = pick([M("Teuer", "ABW", 90, 9), M("Passt", "ABW", 90, 9, { bid: { amount: 1e6 } })], 5e6);
assert.strictEqual(b[0].name, "Passt"); assert.ok(b[1].tooExpensive);
assert.strictEqual(pick([M("A", "ABW", 90, 9)], -5e6).length, 1);              // Konto im Minus: trotzdem Empfehlung
b = pick([M("V", "MF", 90, 9, { status: "verletzt" }), M("N", "MF", 90, 9, { start: "ausgeschlossen" }), M("Null", "MF", 0, 1),
  M("Schon", "MF", 90, 9), M("Alt", "MF", 90, 9)], 1e8, [{ name: "Schon", amount: 1 }, { name: "Alt", amount: 1, expires_at: "2026-12-01T00:00:00" }]);
assert.deepStrictEqual(names(b), ["Alt"]);                                     // nur abgelaufenes Gebot zählt nicht als Gebot
b = pick([M("Ersatz", "TW", 84, 1, { start: null, points: 420 })]);            // 5 von 14 Einsätzen
assert.strictEqual(b[0].exp, 30);
assert.strictEqual(pick([1, 2, 3, 4, 5, 6, 7].map((i) => M("P" + i, "MF", 50 + i, 5))).length, 5);

// Abgleich: eigene Änderungen und Löschungen kommen dazu, fremde bleiben, bei Streit gewinnt die neuere eigene Änderung
assert.deepStrictEqual(mergeState({ a: 1, b: 1, c: 1 }, { a: 2, c: 1, d: 1 }, { a: 1, b: 1, c: 5, e: 1 }), { a: 2, c: 5, d: 1, e: 1 });
assert.deepStrictEqual(mergeState({}, { tip: { n: 1 } }, { other: true }), { tip: { n: 1 }, other: true });  // erster Abgleich: nichts geht verloren
assert.deepStrictEqual(mergeState({ a: 1, b: 1 }, { a: 1, b: 1 }, { b: 1 }), { b: 1 });                       // woanders gelöscht
assert.deepStrictEqual([sameState({ a: 1, b: { x: 1 } }, { b: { x: 1 }, a: 1 }), sameState({ a: 1 }, { a: true }), sameState({ a: 1 }, {})], [true, false, false]);

// Ganzer Markt: filtern und sortieren, unbekannter Trend steht hinten
const mk = [["A", "TW", 10, 60, 1, 5], ["B", "MF", 30, 90, 20, null], ["C", "MF", 20, 50, 2, 9]].map(([name, pos, score, exp, mio, daily]) => ({ name, pos, score, exp, daily, bid: { amount: mio * 1e6 } }));
const fm = (f) => names(filterMarket(mk, f)).join("");
assert.deepStrictEqual([fm(), fm({ pos: "MF" }), fm({ max: "2" }), fm({ max: "0" }), fm({ sort: "price" }), fm({ sort: "points" }), fm({ sort: "value" }), fm({ sort: "rise" })],
  ["BCA", "BC", "CA", "BCA", "ACB", "BAC", "ACB", "CAB"]);

// Plan zur vollen Startelf: laufende Gebote zuerst, dann passende Käufe im Rahmen des Geldes
const cand = (name, pos, exp, bid, extra = {}) => ({ name, pos, exp, bid: { amount: bid * 1e6 }, ...extra });
const small = pts.filter((p) => !["TW1", "TW2", "A1", "A2"].includes(p.name));   // es fehlen TW und Abwehr
assert.deepStrictEqual([bestLineup(small).gaps, bestLineup(small).need], [2, { TW: 1, ABW: 1 }]);
let ep = elevenPlan(small, [cand("Gebot", "ABW", 50, 1)], [cand("TWteuer", "TW", 100, 20), cand("TWok", "TW", 60, 4), cand("MF", "MF", 200, 1)], 5e6);
assert.deepStrictEqual([ep.now.gaps, ep.withBids.gaps, names(ep.buys), ep.gaps, ep.after], [2, 1, ["TWok"], 0, 1e6]);
ep = elevenPlan(small, [], [cand("TWa", "TW", 90, 6), cand("TWb", "TW", 60, 2), cand("ABWa", "ABW", 80, 4)], 7e6);
assert.deepStrictEqual([names(ep.buys).sort(), ep.gaps, ep.after], [["ABWa", "TWb"], 0, 1e6]);  // Rücklage: beide Lücken bezahlbar
ep = elevenPlan(small, [], [cand("TWx", "TW", 40, 3), cand("Unw", "ABW", 90, 1, { start: "unwahrscheinlich" })], -1e6);
assert.deepStrictEqual([names(ep.buys), ep.gaps, ep.need, ep.after], [["TWx"], 1, { ABW: 1 }, -4e6]);  // Minus und Restlücke werden gemeldet
// Startklar: volle Elf und Konto >= 0 zugleich; unnötiges teures Gebot wird zurückgezogen statt einen Starter zu verkaufen
const bid = (name, pos, exp, mio) => ({ name, amount: mio * 1e6, player: { name, pos, exp, mv: mio * 1e6 } });
let md = matchdayPlan(small, [bid("TWgeb", "TW", 60, 4), bid("Luxus", "MF", 95, 40)], [cand("ABWa", "ABW", 80, 4)], 9e6).best;
assert.deepStrictEqual([names(md.keep), names(md.drop), names(md.buys), names(md.sells), md.gaps, md.after], [["TWgeb"], ["Luxus"], ["ABWa"], [], 0, 1e6]);
md = matchdayPlan(small, [bid("TWgeb", "TW", 10, 4), bid("ABWgeb", "ABW", 10, 4)], [cand("TWb", "TW", 90, 1), cand("ABWb", "ABW", 90, 1)], 9e6).best;
assert.deepStrictEqual([names(md.keep).sort(), names(md.drop), names(md.buys)], [["ABWgeb", "TWgeb"], [], []]);  // Gebote bleiben, wenn die Elf damit voll ist
md = matchdayPlan(small, [], [], 1e6);
assert.ok(md.now.gaps === 2 && md.best.gaps === 2 && md.best.after >= 0 && md.best.need.TW === 1);   // Markt gibt nichts her: ehrlich melden
assert.strictEqual(matchdayPlan(small, [], [], -900e6).best, null);
// 16er-Grenze: 9 + 6 unbrauchbare + 2 Gebote = 17, also den günstigsten Unbrauchbaren aussortieren
const dead = [1, 2, 3, 4, 5, 6].map((i) => ({ name: "D" + i, pos: "MF", exp: 0, mv: i * 1e5 }));
md = matchdayPlan([...small, ...dead], [bid("TWgeb", "TW", 60, 4), bid("ABWgeb", "ABW", 60, 4)], [], 9e6).best;
assert.deepStrictEqual([names(md.trim), md.gaps, md.after], [["D1"], 0, 1.1e6]);
b = pick([M("Schließt", "TW", 60, 5)]);
assert.ok(!b[0].signals.some((x) => x.label.startsWith("füllt")));              // volle Elf: kein Lücken-Bonus

// Tauschen: besserer Spieler oder Empfehlung rein, dafür geht der mit dem kleinsten Verlust
const none = { sells: [], trim: [], keep: [], buys: [], after: 0 }, worst = [...lu.start].filter((p) => p.pos === "MF").sort((x, y) => x.exp - y.exp)[0];
const swap = (cands, plan = none, own = pts) => swapPicks(own, plan, cands);
let sw = swap([cand("Neu", "MF", worst.exp + 60, worst.mv / 1e6)])[0];
assert.ok(sw.better && sw.gain >= 10 && sw.after >= 0 && sw.out.length === 1 && sw.gaps === 0, JSON.stringify(sw));
assert.deepStrictEqual(swap([cand("Kaum", "MF", worst.exp + 1, 0.5)]), []);                       // kaum besser: kein Tausch
const tipp = swap([cand("Tipp", "MF", 1, 0.5, { tippedBy: [{ source: "Bredka" }] })])[0];
assert.ok(tipp && !tipp.better && tipp.gain === 0, JSON.stringify(tipp));                         // Empfehlung reicht als Auslöser, Bank geht
assert.deepStrictEqual(swapPicks(pts.map((p) => ({ ...p, tippedBy: [{ source: "Bredka" }] })), none, [cand("Tipp", "MF", 1, 0.5, { tippedBy: [{ source: "Bredka" }] })]), []);  // kein Empfohlener geht für einen anderen
assert.deepStrictEqual(swap([cand("Teuer", "MF", 300, 500, { tippedBy: [{ source: "Bredka" }] })]), []);  // nicht bezahlbar
assert.deepStrictEqual(swap([cand("Neu", "MF", 300, 1)], none, pts.map((p) => ({ ...p, bigboy: true }))), []);  // BIGBOYS gehen nie
const zwei = swap([cand("Zwei", "MF", 300, Math.max(...pts.map((p) => p.mv)) / 1e6 + 1)])[0];
assert.ok(zwei.out.length === 2 && zwei.after >= 0);                                             // einer reicht nicht: zwei gehen
assert.ok(!swap([cand("Neu", "MF", 200, 1)], { ...none, sells: [worst] })[0].out.includes(worst)); // schon im Plan verkauft
assert.deepStrictEqual(swap([cand("TWneu", "TW", 200, 1)], none, pts.filter((p) => p.pos !== "TW")).map((s) => [s.gaps, s.better]), [[0, true]]);  // schließt eine Lücke
assert.deepStrictEqual(swap([cand("Neu", "MF", 200, 1)], { ...none, buys: [cand("Neu", "MF", 200, 1)] }), []);  // kauft der Plan schon

// Team-Vorschau: Abwählen und wieder Anwählen heben sich genau auf
const buyTW = cand("TWneu", "TW", 60, 4, { team: "X" }), geb = bid("ABWgeb", "ABW", 50, 3);
const heute = teamPreview(small, 9e6), mit = teamPreview(small, 9e6, [geb], [buyTW]), ohne = teamPreview(small, 9e6, [geb]);
assert.deepStrictEqual([heute.lineup.gaps, mit.lineup.gaps, mit.money], [2, 0, 2e6]);
let df = teamDiff(mit, ohne);
assert.deepStrictEqual([names(df.out), names(df.in), df.ready, df.points, df.money], [["TWneu"], [], -1, -60, 4e6]);
df = teamDiff(ohne, mit);
assert.deepStrictEqual([names(df.in), names(df.out), df.ready, df.points, df.money], [["TWneu"], [], 1, 60, -4e6]);
// Verkauf: der Bankspieler rückt nach, der Marktwert kommt aufs Konto
const star = bestLineup(pts).start.find((p) => p.pos === "MF"), weg = teamPreview(pts, 0, [], [], [star]);
df = teamDiff(teamPreview(pts, 0), weg);
assert.ok(df.out.includes(star) && !weg.squad.includes(star) && df.money === star.mv && df.points <= 0);
// Gleicher Nachname in zwei Vereinen: nur der gewählte geht
const gg = [{ name: "Götze", team: "SGE", pos: "MF", exp: 50, mv: 1e6 }, { name: "Götze", team: "SCP", pos: "MF", exp: 40, mv: 2e6 }];
assert.deepStrictEqual(teamPreview(gg, 0, [], [], [gg[1]]).squad, [gg[0]]);
// Der Startklar-Plan ergibt in der Vorschau genau das versprochene Ergebnis
md = matchdayPlan(small, [bid("TWgeb", "TW", 60, 4), bid("Luxus", "MF", 95, 40)], [cand("ABWa", "ABW", 80, 4)], 9e6).best;
const vp = teamPreview(small, 9e6, md.keep, md.buys, [...md.sells, ...md.trim]);
assert.deepStrictEqual([vp.lineup.gaps, vp.lineup.total, vp.money], [md.gaps, md.total, md.after]);
assert.strictEqual(teamPreview(small, null, [geb]).money, null);                // Kontostand unbekannt bleibt unbekannt
// Bietgrenzen: höchstens 33 % des Mannschaftswerts im Minus und voller Kader, jede sperrt für sich allein
const ten = Array.from({ length: 10 }, (_, i) => ({ name: "K" + i, mv: 10e6 })), room = (money, open, limit = 16, own = ten) => bidRoom(own, money, open, limit);
assert.deepStrictEqual([room(0, 0).floor, room(0, 0).left, room(0, 0).slots], [-33e6, 33e6, 6]);
assert.deepStrictEqual([bidBlock(room(0, 0), 33e6), bidBlock(room(0, 0), 33e6 + 1), bidBlock(room(-33e6, 0), 1)], [[], ["minus"], ["minus"]]);  // genau 33 % ist erlaubt
assert.deepStrictEqual([bidBlock(room(900e6, 5), 1), bidBlock(room(900e6, 6), 1), bidBlock(room(900e6, 0, 10), 1)], [[], ["kader"], ["kader"]]);  // offene Gebote zählen als Spieler
assert.deepStrictEqual([bidBlock(room(-40e6, 6), 1), bidBlock(room(900e6, 4), 1, 3)], [["kader", "minus"], ["kader"]]);
assert.deepStrictEqual([bidBlock(room(null, 0), 9e9), bidBlock(room(null, 6), 1), bidBlock(room(0, 0, 16, []), 9e9)], [[], ["kader"], []]);        // unbekannt sperrt nicht, die andere Grenze gilt weiter
assert.deepStrictEqual([squadLimit({}), squadLimit({ squad_limit: 20 })], [16, 20]);
// Plan: voller Kader heißt erst Platz schaffen, dann kaufen. Er endet nie über der Grenze, Bigboys und Startelf bleiben
const bench = [1, 2].map((i) => ({ name: "B" + i, pos: "MF", exp: 1, mv: i * 1e6 }));
md = matchdayPlan([...small, ...bench], [], [cand("TWa", "TW", 60, 1), cand("ABWa", "ABW", 60, 1)], 9e6, 11).best;
assert.deepStrictEqual([names(md.buys).sort(), names(md.trim).sort(), md.sellFirst], [["ABWa", "TWa"], ["B1", "B2"], ["kader"]]);
md = matchdayPlan([...small, ...bench], [], [cand("TWa", "TW", 60, 1), cand("ABWa", "ABW", 60, 1)], 9e6, 13).best;
assert.deepStrictEqual([md.trim, md.sellFirst], [[], []]);
assert.deepStrictEqual(matchdayPlan([...small, ...bench], [], [], 9e6, 5).best.trim, []);   // ohne Zugang muss niemand gehen

// Gebot von Hand als gewonnen oder verloren eintragen, ohne neuen Upload
{
  const { tellResults, stillTold, parseEuro } = require("./kader.js"), { scorePlayers, bidResults, mvHistory, clubsByName } = require("./score.js");
  const exp = "2026-12-26T10:00:00", P = (name, mv, own, x) => ({ name, pos: "MF", mv, own, ...x });
  const L = (seen) => ({ leagues: { A: { seen, squad_limit: 20, bids: [{ name: "Neu", amount: 5e6, expires_at: exp }, { name: "Rest", amount: 1e6, expires_at: exp }],
    bid_log: [{ name: "Neu", date: "2026-12-25", amount: 5e6, expires_at: exp, seller: "kickbase", withdrawn: true }],
    snapshots: [{ date: "2026-12-25", budget: 10e6, players: [P("Alt", 8e6, true), P("Neu", 4e6, false), P("Rest", 9e5, false)] }] }, B: { bids: [], snapshots: [{ date: "2026-12-25", budget: 1, players: [P("Neu", 4e6, false)] }] } } });
  const res = (won, x) => ({ date: "2026-12-26T11:00:00.000Z", league: "A", name: "Neu", amount: 5.5e6, expires_at: exp, won, ...x });  // 12 Uhr deutscher Zeit
  const run = (r, seen) => { const m = L(seen), before = JSON.stringify(m), out = tellResults(m, [r]), a = out.leagues.A, s = a.snapshots[0];
    assert.strictEqual(JSON.stringify(m), before);                      // der Upload selbst bleibt unverändert
    assert.deepStrictEqual(out.leagues.B, m.leagues.B);                 // andere Ligen auch
    return { own: s.players.filter((p) => p.own).map((p) => p.name), market: s.players.filter((p) => !p.own).map((p) => p.name), budget: s.budget, bids: a.bids.map((b) => b.name), league: a, all: out.leagues }; };
  const pick = ({ own, market, budget, bids }) => [own, market, budget, bids];
  const won = run(res(true)), lost = run(res(false));
  assert.deepStrictEqual(pick(won), [["Alt", "Neu"], ["Rest"], 4.5e6, ["Rest"]]);
  assert.deepStrictEqual(pick(lost), [["Alt"], ["Rest"], 10e6, ["Rest"]]);
  assert.deepStrictEqual([won.league.squad_limit, scorePlayers(won.league, {}, [], 0, won.all).find((p) => p.name === "Neu").paid], [20, 5.5e6]);
  // für die Bietpreise zählt das Ergebnis genau einmal, auch wenn der Upload „zurückgezogen“ vermutet hat
  const results = (x) => { const h = mvHistory(x.all); return bidResults(x.league, h, clubsByName(h)).map((b) => [b.name, b.won, b.amount]); };
  assert.deepStrictEqual([results(won), results(lost)], [[["Neu", true, 5.5e6]], [["Neu", false, 5.5e6]]]);
  // späterer Upload: gilt für alles, was er zeigt. Ein früherer Upload ändert nichts
  const at = (t) => ({ squad: t, market: t, budget: t, bids: t }), later = "2026-12-26T12:01:00";
  assert.deepStrictEqual(pick(run(res(true), at("2026-12-26T11:59:00"))), pick(won));
  assert.deepStrictEqual(pick(run(res(true), at(later))), [["Alt"], ["Neu", "Rest"], 10e6, ["Neu", "Rest"]]);
  assert.deepStrictEqual(pick(run(res(true), { budget: later })), [["Alt", "Neu"], ["Rest"], 10e6, ["Rest"]]);
  assert.deepStrictEqual([stillTold({}, res(true), "squad"), stillTold({ seen: at(later) }, res(true), "squad")], [true, false]);
  // Spieler ohne erfasste Daten zählt als Platz und Betrag; unbekanntes Konto bleibt unbekannt; fremde Liga wird übergangen
  assert.deepStrictEqual(run(res(true, { name: "Fremd" })).own, ["Alt", "Fremd"]);
  const none = L(); delete none.leagues.A.snapshots[0].budget;
  assert.strictEqual(tellResults(none, [res(true)]).leagues.A.snapshots[0].budget, undefined);
  assert.deepStrictEqual(tellResults(L(), [res(true, { league: "Weg" })]), L());
  // Verkauft: Spieler geht, Geld kommt. Ein früher gewonnenes Gebot auf ihn bleibt gewonnen
  const sale = (x) => ({ date: "2026-12-26T11:30:00.000Z", league: "A", name: "Alt", amount: 8.1e6, sold: true, ...x });
  const sold = run(sale());
  assert.deepStrictEqual(pick(sold), [[], ["Neu", "Rest"], 18.1e6, ["Neu", "Rest"]]);
  sold.league.bid_log = [{ name: "Alt", date: "2026-12-23", amount: 7e6, expires_at: "2026-12-25T10:00:00" }];
  assert.strictEqual(results(sold)[0][1], true);
  assert.deepStrictEqual(pick(run(sale(), at("2026-12-26T12:31:00"))), [["Alt"], ["Neu", "Rest"], 10e6, ["Neu", "Rest"]]);  // späterer Upload zählt
  assert.deepStrictEqual(pick(run(sale({ name: "Neu" }))), pick(run(res(true, { league: "Weg" }))));                        // gehört dir nicht: nichts passiert
  const both = tellResults(L(), [res(true), sale(), sale({ name: "Neu", amount: 4e6, date: "2026-12-26T11:40:00.000Z" })]).leagues.A;  // gekauft und wieder verkauft
  assert.deepStrictEqual([both.snapshots[0].players.map((p) => p.name), both.snapshots[0].budget, both.snapshots[0].sold], [["Rest"], 16.6e6, ["Alt"]]);
  assert.deepStrictEqual(["12.500.000", "12500000 €", "504.470,00", "12,5", "12,5 Mio", "", "abc", "-5.000.000"].map(parseEuro), [125e5, 125e5, 504470, null, null, null, null, null]);
}

// Datenstand: bis 22 Uhr deutscher Zeit ist der Vortag aktuell
const age = (iso) => dataAge("2026-12-25", berlinMs(iso));
assert.deepStrictEqual(["2026-12-25T22:30:00", "2026-12-26T21:59:00", "2026-12-26T22:00:00", "2026-12-28T10:00:00"].map(age), [0, 0, 1, 2]);
// Überblick: Konto, Lücken und nächster Schritt aus dem Plan
const st = (players, budget, extra) => leagueStatus(players, { snapshots: [{ date: "2026-12-25", budget, players }], bids: [], ...extra }, {}, berlinMs("2026-12-26T12:00:00"));
assert.deepStrictEqual([st(mine, 1e6).gaps, st(mine, 1e6).age, st(mine, 1e6).step], [0, 0, "Alles bereit für den Spieltag."]);
assert.ok(st(mine, -1.5e6).step.startsWith("Verkaufen: "));
const noKeeper = mine.filter((p) => p.pos !== "TW");
assert.strictEqual(st([...noKeeper, M("TWx", "TW", 60, 1, { own: false })], 5e6).step, "Kaufen: TWx.");
assert.ok(st(noKeeper, 5e6).step.includes("fehlt noch 1 Spieler"));
assert.ok(st(mine, undefined).step.includes("Kontostand fehlt") && leagueStatus([], { snapshots: [] }, {}).age === null);
// Verkaufs-Fahrplan: steigende halten bis zum letzten Update, fallende und stehende sofort, Bank mit fallendem Wert dazu
const kick = "2027-01-08T19:30:00+00:00", w = (name, delta, extra) => ({ name, pos: "MF", exp: 50, mv: 5e6, delta, ...extra });
const crew = [w("Steigt", 1e5), w("Faellt", -1e5), w("Steht", 0), w("Trend", undefined, { daily: 2 }), w("Offen", undefined), ...pts, w("Bank", -5e4, { exp: 0 }), w("Gross", -5e4, { exp: 0, bigboy: true })];
let plan5 = sellTimes(crew, crew.slice(0, 5), kick, berlinMs("2026-12-26T12:00:00"));
assert.deepStrictEqual([plan5.wait.map((x) => x.p.name), plan5.sellNow.map((x) => x.p.name)], [["Offen", "Trend", "Steigt"], ["Faellt", "Steht", "Bank"]]);
assert.deepStrictEqual([berlinTime(plan5.last), berlinTime(plan5.end), plan5.wait[1].rise], ["2027-01-07T22:00:00", "2027-01-08T20:30:00", 98039]);
assert.strictEqual(sellTimes(crew, crew.slice(0, 5), kick, berlinMs("2027-01-07T22:00:00")).wait.length, 0);  // letztes Update vorbei: alle jetzt
assert.deepStrictEqual([sellTimes(pts, [], null).end, sellTimes(pts, [], null).sellNow], [null, []]);
// Trading: 4 Updates zählen (5 minus das erste). Neu: 10 Mio × 10 % × 4 × ½ = 2 Mio, minus 0,2 Mio Overpay; Alt verpasst 8 Mio × 1 % × 4 = 0,32 Mio
const T = (name, mv, daily, extra) => ({ name, pos: "MF", exp: 1, mv: mv * 1e6, daily, bid: { amount: mv * 1.02e6 }, ...extra });
const alt = T("Alt", 8, 1), planT = { buys: [], sells: [alt], trim: [] }, kern = T("Kern", 90, 0), t0 = berlinMs("2027-01-03T12:00:00"), lastT = berlinMs("2027-01-07T22:00:00");
const trade = (cands, extra, plan = planT) => tradePicks([kern, alt], plan, cands, { cash: 0, open: 0, limit: 2, last: lastT, now: t0, ...extra });
let tr = trade([T("Neu", 10, 10), T("Lahm", 10, 0.5)]);
assert.deepStrictEqual(tr.map((x) => [x.in.name, x.out.name, x.net, x.risk, x.updates]), [["Neu", "Alt", 1480000, 520000, 4]]);
assert.deepStrictEqual(trade([T("Neu", 10, 10)], { limit: 3 }).map((x) => [x.out, x.net]), [[null, 1800000]]);                       // Platz und Geld da: niemand geht
assert.deepStrictEqual(trade([T("A", 10, 10), T("B", 10, 9)], { limit: 3 }).map((x) => [x.in.name, x.out?.name]), [["A", undefined], ["B", "Alt"]]);  // bauen aufeinander auf
for (const extra of [{ seller: "manager" }, { estimated: true }, { daily: -1 }, { daily: null }]) assert.deepStrictEqual(trade([T("Neu", 10, 10, extra)]), []);
assert.deepStrictEqual(trade([T("Neu", 60, 10)]), []);                                                                                // über der 33-%-Grenze
assert.deepStrictEqual(trade([T("Neu", 10, 10)], { now: berlinMs("2027-01-06T12:00:00") }), []);                                       // zu kurz vor dem Spieltag
assert.deepStrictEqual(trade([T("Neu", 10, 10)], { skip: [T("Neu", 10, 10)] }), []);                                                   // schon als Tausch gezeigt
assert.deepStrictEqual(trade([T("Neu", 10, 10)], {}, { buys: [], sells: [{ ...alt, bigboy: true }], trim: [] }), []);                   // Bigboys gehen nie
// Deutsche Zeit, egal wo das Gerät steht. Auch mit TZ=America/New_York und TZ=Asia/Bangkok laufen lassen.
assert.strictEqual(berlinTime(Date.UTC(2026, 11, 22, 21, 5, 9)), "2026-12-22T22:05:09");   // Winterzeit
assert.strictEqual(berlinTime(Date.UTC(2026, 11, 22, 23, 0, 0)), "2026-12-23T00:00:00");   // Mitternacht ist 00, nicht 24
assert.strictEqual(berlinMs("2026-12-23T18:08:48"), Date.UTC(2026, 11, 23, 17, 8, 48));
assert.strictEqual(berlinMs("2026-07-01T12:00:00"), Date.UTC(2026, 6, 1, 10));             // Sommerzeit
assert.strictEqual(berlinMs("2026-12-23T18:08:48+00:00"), Date.UTC(2026, 11, 23, 18, 8, 48));
console.log("ok");
