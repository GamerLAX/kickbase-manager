// Kader: erwartete Punkte, beste Aufstellung und Verkaufsrechner. Reine Rechnung, damit node sie testen kann.
const FORMATIONS = [[3, 4, 3], [3, 5, 2], [4, 2, 4], [4, 3, 3], [4, 4, 2], [4, 5, 1], [5, 3, 2], [5, 4, 1]]; // ABW-MF-ANG + 1 TW
const STATUS_F = { fit: 1, angeschlagen: 0.7, fraglich: 0.5, aufbautraining: 0.3, verletzt: 0, gesperrt: 0 };
const START_F = { sicher: 1, wahrscheinlich: 0.8, unsicher: 0.5, unwahrscheinlich: 0.2, ausgeschlossen: 0 };
const MAX_SELL = 4;
const r1 = (x) => Math.round(x * 10) / 10;
const dec = (x) => String(x).replace(".", ",");
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null;
};

// Erwartete Punkte = Ø-Punkte × Status × Startelf-Chance × News. Jeder Faktor landet als Begründung in "why".
function expectedPoints(squad, signals = {}) {
  // ohne Ø-Punkte: aus dem Marktwert schätzen, im Verhältnis der Spieler, deren Ø bekannt ist
  const ratio = median(squad.filter((p) => p.avg != null && p.mv).map((p) => p.avg / (p.mv / 1e6)));
  return squad.map((p) => {
    const why = [];
    let base;
    if (p.avg != null) { base = p.avg; why.push(`Ø ${dec(p.avg)} P`); }
    else if (ratio != null) { base = r1((p.mv / 1e6) * ratio); why.push(`Ø geschätzt ${dec(base)} P (aus Marktwert)`); }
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

if (typeof module !== "undefined") module.exports = { expectedPoints, bestLineup, sellPlan, FORMATIONS };
