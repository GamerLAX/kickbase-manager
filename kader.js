// Kader: erwartete Punkte, beste Aufstellung und Verkaufsrechner. Reine Rechnung, damit node sie testen kann.
const FORMATIONS = [[3, 4, 3], [3, 5, 2], [4, 2, 4], [4, 3, 3], [4, 4, 2], [4, 5, 1], [5, 3, 2], [5, 4, 1]]; // ABW-MF-ANG + 1 TW
const STATUS_F = { fit: 1, angeschlagen: 0.7, fraglich: 0.5, aufbautraining: 0.3, verletzt: 0, gesperrt: 0 };
const START_F = { sicher: 1, wahrscheinlich: 0.8, unsicher: 0.5, unwahrscheinlich: 0.2, ausgeschlossen: 0 };
const MAX_SELL = 4;
const r1 = (x) => Math.round(x * 10) / 10;
const dec = (x) => String(x).replace(".", ",");
const signedPct = (x) => (x > 0 ? "+" : "") + x.toFixed(1).replace(".", ",") + " %";
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null;
};

// Übliche Ø-Punkte je Wurzel-Million. Wurzel statt linear: 50 Mio bringen nicht zehnmal so viele Punkte wie 5 Mio.
const pointsPerRoot = (ps) => median(ps.filter((p) => p.avg > 0 && p.mv).map((p) => p.avg / Math.sqrt(p.mv / 1e6)));

// Erwartete Punkte = Ø-Punkte × Status × Startelf-Chance × News. Jeder Faktor landet als Begründung in "why".
function expectedPoints(squad, signals = {}) {
  // ohne Ø-Punkte: aus dem Marktwert schätzen, im Verhältnis der Spieler, deren Ø bekannt ist
  const ratio = pointsPerRoot(squad);
  return squad.map((p) => {
    const why = [];
    let base;
    if (p.avg != null) { base = p.avg; why.push(`Ø ${dec(p.avg)} P`); }
    else if (ratio != null) { base = r1(Math.sqrt(p.mv / 1e6) * ratio); why.push(`Ø geschätzt ${dec(base)} P (aus Marktwert)`); }
    else { base = r1(p.mv / 1e6); why.push(`keine Ø-Punkte: Marktwert ${dec(base)} Mio als Ersatz`); }
    let f = 1;
    const st = p.status || "fit";
    if (STATUS_F[st] !== undefined && STATUS_F[st] !== 1) { f *= STATUS_F[st]; why.push(`${st} ×${dec(STATUS_F[st])}`); }
    if (START_F[p.start] !== undefined) {
      f *= START_F[p.start];
      why.push(START_F[p.start] === 1 ? "Startelf sicher" : `Startelf ${p.start} ×${dec(START_F[p.start])}`);
    }
    const news = ((signals.players || {})[p.name] || {}).news || [];
    if (st === "fit" && news.some((n) => n.kind === "injury")) { f *= 0.5; why.push("News: Ausfall ×0,5"); }
    return { ...p, pos: p.pos === "ST" ? "ANG" : p.pos, exp: r1(base * f), why };
  });
}

// Beste Formation: die mit den meisten erwarteten Punkten; leere Plätze zählen 0.
function bestLineup(players) {
  const by = (pos) => players.filter((p) => p.pos === pos).sort((a, b) => b.exp - a.exp);
  const [tw, abw, mf, ang] = ["TW", "ABW", "MF", "ANG"].map(by);
  let best = null;
  for (const [d, m, f] of FORMATIONS) {
    const start = [...tw.slice(0, 1), ...abw.slice(0, d), ...mf.slice(0, m), ...ang.slice(0, f)];
    const total = r1(start.reduce((a, p) => a + p.exp, 0));
    const missing = 11 - start.length;
    if (!best || total > best.total || (total === best.total && missing < best.missing))
      best = { formation: `${d}-${m}-${f}`, start, total, missing };
  }
  const inStart = new Set(best.start);
  return { ...best, bench: players.filter((p) => !inStart.has(p)) };
}

// Verkaufsrechner: kleinste Kombination aus bis zu 4 Spielern, die das Budget auf >= 0 bringt,
// mit möglichst wenig Verlust an erwarteten Startelf-Punkten, danach mit möglichst wenig Überschuss.
// Verkauf an Kickbase bringt genau den Marktwert.
function sellPlan(squad, budget, bidSum) {
  const saldo = budget - bidSum;
  const need = Math.max(0, -saldo);
  const base = bestLineup(squad);
  if (!need) return { saldo, need, sells: [], proceeds: 0, after: saldo, loss: 0, lineup: base };
  let best = null;
  const chosen = [];
  const search = (from, sum) => {
    if (chosen.length && sum >= need) {
      const lineup = bestLineup(squad.filter((p) => !chosen.includes(p)));
      const loss = r1(base.total - lineup.total);
      if (!best || loss < best.loss || (loss === best.loss && sum < best.proceeds))
        best = { sells: [...chosen], proceeds: sum, loss, lineup };
      return; // noch mehr verkaufen bringt nur mehr Verlust
    }
    if (chosen.length === MAX_SELL) return;
    for (let i = from; i < squad.length; i++) {
      chosen.push(squad[i]);
      search(i + 1, sum + squad[i].mv);
      chosen.pop();
    }
  };
  search(0, 0);
  if (!best) return { saldo, need, sells: null, proceeds: 0, after: saldo, loss: null, lineup: base };
  return { saldo, need, ...best, after: saldo + best.proceeds };
}

// Kaufempfehlungen: immer die n sinnvollsten Marktspieler einer Liga. Zum Markt-Score aus score.js (Trend, Status, News,
// Creator, Tipps) kommen Punkte für die eigene Startelf, Preis-Leistung, Gegner und freies Geld, jeweils als Chip sichtbar.
// Ausgeschlossen: verletzt, gesperrt, spielt nicht, ohne erwartete Punkte, oder du bietest schon.
// shortcut: Gewichte sind geschätzt; nachjustieren, wenn Spieltage und Marktwerte zeigen, welche Käufe sich gelohnt haben
function buyPicks(players, league, signals, free, now = Date.now(), n = 5) {
  const played = (signals.phase?.next_matchday || 1) - 1;
  const bidding = new Set((league.bids || []).filter((b) => !b.expires_at || Date.parse(b.expires_at) > now).map((b) => b.name));
  const all = expectedPoints(players, signals);
  const own = all.filter((p) => p.own), before = bestLineup(own).total;
  const usual = pointsPerRoot(all) || 0;
  const limit = (x, m) => Math.max(-m, Math.min(m, Math.round(x)));
  const picks = [];
  for (const p of all) {
    if (p.own || bidding.has(p.name) || ["verletzt", "gesperrt"].includes(p.status) || p.start === "ausgeschlossen") continue;
    let { exp, why } = p;
    if (p.start == null && p.avg > 0 && p.points > 0 && played > 0) {  // Startchance unbekannt: Einsätze als Anhaltspunkt
      const games = Math.min(played, Math.round(p.points / p.avg));
      exp = r1((exp * games) / played);
      why = [...why, `Startchance unbekannt, ${games} von ${played} Einsätzen`];
    }
    if (exp <= 0) continue;
    const extra = [];
    const gain = r1(bestLineup([...own, { ...p, exp }]).total - before);
    if (gain > 0) extra.push({ label: `Startelf +${dec(gain)} P`, pts: Math.min(30, Math.round(gain * 0.3)),
      why: `Verstärkt deine Startelf um ${dec(gain)} erwartete Punkte (${dec(exp)} P: ${why.join(", ")}).` });
    const normal = r1(usual * Math.sqrt(p.mv / 1e6));
    extra.push({ label: `Preis-Leistung ${exp >= normal ? "gut" : "schwach"}`, pts: limit((exp - normal) * 0.3, 20),
      why: `${dec(exp)} erwartete Punkte, für diesen Marktwert üblich sind ${dec(normal)}.` });
    const next = signals.fixtures?.[p.team] || [];
    if (next.length) {
      const ease = next.reduce((a, g) => a + g.ease, 0) / next.length;
      extra.push({ label: `Gegner ${ease >= 1.02 ? "leicht" : ease <= 0.98 ? "schwer" : "mittel"}`, pts: limit((ease - 1) * 100, 15),
        why: `Nächste Spiele: ${next.map((g) => `${g.opp} (${g.home ? "heim" : "auswärts"})`).join(", ")}.` });
    }
    if (p.bigboy) extra.push({ label: "⭐ BIGBOY", pts: 15, why: "Sehr beliebt und sehr punktstark. Solche Spieler kommen selten auf den Markt, deshalb bewusst deutlich über Wert bieten." });
    // Der Overpay an einen Mitmanager ist beim Weiterverkauf an Kickbase verloren und kostet deshalb Score
    if (p.seller === "manager") extra.push({ label: `Mitmanager, Overpay ${signedPct(p.bid.pct)}`, pts: -Math.min(p.bigboy ? 8 : 20, Math.round(p.bid.pct)), // der bewusste BIGBOY-Aufschlag zählt nicht als Nachteil
      why: "Von einem Mitmanager angeboten: Du musst stärker überbieten, und beim Verkauf an Kickbase bekommst du nur den Marktwert zurück." });
    const tooExpensive = free != null && p.bid.amount > free;
    // Bei leerem Konto gilt das für alle gleich und sagt nichts über die Reihenfolge
    if (tooExpensive && free > 0) extra.push({ label: "über deinem freien Geld", pts: -10, why: "Dafür müsstest du vorher verkaufen oder Gebote zurückziehen." });
    picks.push({ ...p, exp, rec: "Kaufen", tooExpensive, next, score: p.score + extra.reduce((a, x) => a + x.pts, 0),
      signals: [...extra.filter((x) => x.pts !== 0), ...p.signals] });
  }
  return picks.sort((a, b) => b.score - a.score).slice(0, n);
}

if (typeof module !== "undefined") module.exports = { expectedPoints, bestLineup, sellPlan, buyPicks, FORMATIONS };
