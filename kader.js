// Kader: erwartete Punkte, beste Aufstellung und Verkaufsrechner. Reine Rechnung, damit node sie testen kann.
const FORMATIONS = [[3, 4, 3], [3, 5, 2], [4, 2, 4], [4, 3, 3], [4, 4, 2], [4, 5, 1], [5, 3, 2], [5, 4, 1]]; // ABW-MF-ANG + 1 TW
const STATUS_F = { fit: 1, angeschlagen: 0.7, fraglich: 0.5, aufbautraining: 0.3, verletzt: 0, gesperrt: 0 };
const START_F = { sicher: 1, wahrscheinlich: 0.8, unsicher: 0.5, unwahrscheinlich: 0.2, ausgeschlossen: 0 };
const MAX_SELL = 4;
// Kaderbegrenzung laut Kickbase-Ligaeinstellungen. Weicht eine Liga ab, steht ihr Wert als squad_limit in data/market.json
const SQUAD_LIMIT = 16;
const squadLimit = (league) => league.squad_limit ?? SQUAD_LIMIT;
const MAX_MINUS = 0.33;  // höchstens 33 % des Mannschaftswerts im Minus
const r1 = (x) => Math.round(x * 10) / 10;
const dec = (x) => String(x).replace(".", ",");
const signedPct = (x) => (x > 0 ? "+" : "") + x.toFixed(1).replace(".", ",") + " %";
// Kickbase rechnet in deutscher Zeit (Marktwerte um 22 Uhr). Deshalb nie die Uhr des Geräts nehmen, sie kann im Urlaub anders gehen.
const BERLIN = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "medium" });
const berlinTime = (t) => { const [Y, M, D, h, m, s] = BERLIN.format(t).match(/\d+/g); return `${Y}-${M}-${D}T${h}:${m}:${s}`; };
const berlinMs = (iso) => {  // "2026-12-23T18:08:48" ohne Zeitzone ist deutsche Zeit
  if (/(Z|[+-]\d\d:\d\d)$/.test(iso)) return Date.parse(iso);
  const utc = Date.parse(iso + "Z");
  return utc - (Date.parse(berlinTime(utc) + "Z") - utc);
};
// Wie viele Marktwert-Updates (täglich 22 Uhr deutscher Zeit) fehlen in diesem Stand? 0 = aktuell
const dataAge = (date, now) => {
  const t = berlinTime(now), newest = Date.parse(t.slice(0, 10)) - (t.slice(11, 13) < "22" ? 864e5 : 0);
  return Math.max(0, Math.round((newest - Date.parse(date)) / 864e5));
};
const gameText = (g) => `${g.opp} (${g.home ? "H" : "A"})`;
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : null;
};

// Übliche Ø-Punkte je Wurzel-Million. Wurzel statt linear: 50 Mio bringen nicht zehnmal so viele Punkte wie 5 Mio.
const pointsPerRoot = (ps) => median(ps.filter((p) => p.avg > 0 && p.mv).map((p) => p.avg / Math.sqrt(p.mv / 1e6)));

// Erwartete Punkte = Ø-Punkte × Status × Startelf-Chance × News × nächster Gegner. Jeder Faktor landet als Begründung in "why".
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
    const game = signals.fixtures?.[p.team]?.[0];  // ohne bekannten Verein bleibt der Gegner neutral
    if (game) { f *= game.ease; why.push(`gegen ${gameText(game)} ×${dec(game.ease)}`); }
    return { ...p, pos: p.pos === "ST" ? "ANG" : p.pos, exp: r1(base * f), why, game };
  });
}

// Einsatzfähig = spielt voraussichtlich: nicht verletzt/gesperrt/ausgeschlossen (dann exp 0) und nicht "unwahrscheinlich"
const isReady = (p) => p.exp > 0 && p.start !== "unwahrscheinlich";

// Beste Formation: zuerst möglichst viele einsatzfähige Spieler, dann die meisten erwarteten Punkte. Wer nicht spielt,
// füllt nur auf. gaps = Plätze ohne einsatzfähigen Spieler, need = auf welchen Positionen sie fehlen.
function bestLineup(players) {
  const by = (pos) => players.filter((p) => p.pos === pos).sort((a, b) => isReady(b) - isReady(a) || b.exp - a.exp);
  const [tw, abw, mf, ang] = ["TW", "ABW", "MF", "ANG"].map(by);
  let best = null;
  for (const [d, m, f] of FORMATIONS) {
    const start = [...tw.slice(0, 1), ...abw.slice(0, d), ...mf.slice(0, m), ...ang.slice(0, f)];
    const total = r1(start.reduce((a, p) => a + p.exp, 0));
    const missing = 11 - start.length;
    const ready = start.filter(isReady), gaps = 11 - ready.length;
    const need = Object.fromEntries([["TW", 1], ["ABW", d], ["MF", m], ["ANG", f]]
      .map(([pos, n]) => [pos, n - ready.filter((p) => p.pos === pos).length]).filter(([, n]) => n > 0));
    if (!best || gaps < best.gaps || (gaps === best.gaps && (total > best.total || (total === best.total && missing < best.missing))))
      best = { formation: `${d}-${m}-${f}`, start, total, missing, gaps, need };
  }
  const inStart = new Set(best.start);
  return { ...best, bench: players.filter((p) => !inStart.has(p)) };
}

// Verkaufsrechner: kleinste Kombination aus bis zu 4 Spielern, die das Budget auf >= 0 bringt,
// ohne BIGBOYS (nur wenn es anders nicht reicht, dann so wenige wie möglich), ohne eine Lücke in die Startelf zu reißen, dann mit möglichst wenig Verlust an erwarteten Startelf-Punkten,
// danach mit möglichst wenig Überschuss.
// Verkauf an Kickbase bringt genau den Marktwert.
// extra = Spieler, die mitspielen, aber nicht verkauft werden können (gewonnene Gebote, geplante Käufe).
const bigboys = (ps) => ps.filter((p) => p.bigboy).length;
const less = (a, b) => { const i = a.findIndex((x, k) => x !== b[k]); return i >= 0 && a[i] < b[i]; };  // erster Unterschied entscheidet
// Wie viel Platz ist noch für Gebote? own = Kader (ohne Verkaufte), money = Konto minus offene Gebote, open = Anzahl offener Gebote.
// Offene Gebote zählen so, als hättest du sie gewonnen. Ohne Kader oder Kontostand ist die jeweilige Grenze unbekannt (null).
function bidRoom(own, money, open, limit) {
  const value = own.reduce((a, p) => a + p.mv, 0), floor = -Math.floor(value * MAX_MINUS);
  return { used: own.length + open, open, limit, value, floor, money,
    slots: own.length ? limit - own.length - open : null, left: own.length && money != null ? money - floor : null };
}
// Warum ein Gebot nicht möglich ist: "kader" und/oder "minus". Leer = möglich. Jede Grenze sperrt für sich allein.
const bidBlock = (room, amount, count = 1) => [room.slots != null && room.slots < count && "kader", room.left != null && amount > room.left && "minus"].filter(Boolean);

function sellPlan(squad, budget, bidSum, extra = []) {
  const saldo = budget - bidSum;
  const need = Math.max(0, -saldo);
  const base = bestLineup([...squad, ...extra]);
  if (!need) return { saldo, need, sells: [], proceeds: 0, after: saldo, loss: 0, lineup: base };
  let best = null;
  const chosen = [];
  const search = (from, sum) => {
    if (chosen.length && sum >= need) {
      const lineup = bestLineup([...squad.filter((p) => !chosen.includes(p)), ...extra]);
      const loss = r1(base.total - lineup.total);
      const rank = [bigboys(chosen), lineup.gaps, loss, sum];
      if (!best || less(rank, best.rank)) best = { rank, sells: [...chosen], proceeds: sum, loss, lineup };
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

// Plan für eine volle Startelf: Was fehlt jetzt, was fehlt nach gewonnenen Geboten, und wen dafür noch kaufen?
// picks = alle Kaufkandidaten nach Score sortiert, free = Kontostand minus Gebote.
// thrifty = immer den günstigsten Lückenfüller nehmen, damit für das Minus kein BIGBOY gehen muss.
function elevenPlan(own, bidPlayers, picks, free, thrifty = false) {
  const team = [...own, ...bidPlayers], buys = [];
  const now = bestLineup(own), withBids = bestLineup(team);
  let lu = withBids, money = free;
  while (lu.gaps > 0) {
    const fits = picks.filter((p) => !buys.includes(p) && isReady(p) && bestLineup([...team, p]).gaps < lu.gaps);
    if (!fits.length) break;
    const byPrice = [...fits].sort((a, b) => a.bid.amount - b.bid.amount);
    // Geld für die restlichen Lücken zurücklegen, damit der erste Kauf nicht alles aufbraucht
    const payable = fits.filter((p) => p.bid.amount <= money - (lu.gaps - 1) * byPrice[0].bid.amount);
    // Reicht das Geld nicht: der günstigste, der noch ordentlich punktet
    const next = thrifty ? byPrice[0] : payable[0] || byPrice.find((p) => p.exp >= 30) || byPrice[0];
    buys.push(next); team.push(next); money -= next.bid.amount;
    lu = bestLineup(team);
  }
  return { now, withBids, buys, cost: free - money, after: money, gaps: lu.gaps, need: lu.need };
}

// Startklar zum Spieltag: volle Startelf UND Konto nicht im Minus. Probiert durch, welche Gebote man behält, füllt Lücken
// mit Käufen und gleicht ein Minus mit Verkäufen aus. Es gewinnt: wenigste verkaufte BIGBOYS, dann wenigste Lücken, dann wenigste
// zurückgezogene Gebote (die hat der Nutzer bewusst abgegeben), dann meiste Punkte, dann meistes Geld.
// bids = [{ name, amount, player }], player fehlt, wenn der Spieler nicht im erfassten Markt steht (Gebot bleibt dann).
// shortcut: höchstens die 7 teuersten Gebote werden variiert (128 Fälle), damit die Seite schnell bleibt
function matchdayPlan(own, bids, picks, budget, limit = SQUAD_LIMIT) {
  const flexible = bids.filter((b) => b.player).sort((a, b) => b.amount - a.amount).slice(0, 7);
  const fixed = bids.filter((b) => !flexible.includes(b));
  let best = null;
  for (let mask = 0; mask < 1 << flexible.length; mask++) {
    const keep = [...fixed, ...flexible.filter((_, i) => mask & (1 << i))];
    const won = keep.filter((b) => b.player).map((b) => b.player);
    const money = budget - keep.reduce((a, b) => a + b.amount, 0), drop = flexible.filter((b) => !keep.includes(b));
    // Müsste ein BIGBOY gehen: günstigere Lückenfüller probieren, dann gar keine
    for (const fillers of ["normal", "günstig", "keine"]) {
      const fill = elevenPlan(own, won, fillers === "keine" ? [] : picks, money, fillers === "günstig");
      const sale = sellPlan(own, fill.after, 0, [...won, ...fill.buys]);
      if (!sale.sells) continue; // Minus nicht ausgleichbar
      const { gaps, total, need } = sale.lineup;
      const rank = [bigboys(sale.sells), gaps, drop.length, -total, -sale.after];
      if (!best || less(rank, best.rank))
        best = { rank, keep, drop, buys: fill.buys, sells: sale.sells, after: sale.after, gaps, need, total,
          formation: sale.lineup.formation, saved: fillers !== "normal" };
      if (!rank[0]) break;
    }
  }
  if (best) {  // zu großer Kader: Spieler aussortieren, die ohnehin nicht spielen, zuerst nicht einsatzfähige, dann die günstigsten
    const added = best.keep.length + best.buys.length, over = added ? own.length - best.sells.length + added - limit : 0;
    const starts = bestLineup([...own.filter((p) => !best.sells.includes(p)), ...best.keep.filter((b) => b.player).map((b) => b.player), ...best.buys]).start;
    best.trim = own.filter((p) => !p.bigboy && !starts.includes(p) && !best.sells.includes(p)).sort((a, b) => isReady(a) - isReady(b) || a.mv - b.mv).slice(0, Math.max(0, over));
    // Sind die Käufe erst nach einem Verkauf erlaubt?
    const cost = (xs, f) => xs.reduce((a, x) => a + f(x), 0), room = bidRoom(own, budget - cost(best.keep, (b) => b.amount), best.keep.length, limit);
    best.sellFirst = best.buys.length ? bidBlock(room, cost(best.buys, (p) => p.bid.amount), best.buys.length) : [];
    best.after += best.trim.reduce((a, p) => a + p.mv, 0);
  }
  return { now: bestLineup(own), best };
}

// Tauschen: Wen kaufen und wer geht dafür? Baut auf dem Plan bis zum Spieltag auf (plan = matchdayPlan().best).
// Auslöser: Der Neue macht die Startelf klar besser, oder ein Creator bzw. eigener Tipp empfiehlt ihn (p.tippedBy).
// Es geht, wer die wenigsten Startelf-Punkte kostet, bei Gleichstand der mit dem schlechteren Markt-Score. Nie: BIGBOYS, mehr Lücken
// oder Konto unter 0. Zwei gehen nur, wenn der Erlös von einem nicht reicht. Jeder Tausch gilt für sich allein.
// shortcut: ab 10 Punkten "klar besser" ist geschätzt; anpassen, wenn zu viele oder zu wenige Tausche kommen
const SWAP_MIN = 10;
function swapPicks(own, plan, picks, n = 3) {
  const gone = [...plan.sells, ...plan.trim], stay = own.filter((p) => !gone.includes(p));
  const extra = [...plan.keep.filter((b) => b.player).map((b) => b.player), ...plan.buys];
  const before = bestLineup([...stay, ...extra]), can = stay.filter((p) => !p.bigboy), swaps = [];
  const singles = can.map((p) => [p]), pairs = can.flatMap((p, i) => can.slice(i + 1).map((q) => [p, q]));
  for (const p of picks) {
    if (extra.some((q) => playerKey(q) === playerKey(p))) continue; // kauft der Plan schon
    const money = (out) => plan.after - p.bid.amount + out.reduce((a, q) => a + q.mv, 0);
    let best = null;
    for (const outs of [singles, pairs]) {
      for (const out of outs) {
        if (money(out) < 0) continue;
        const lineup = bestLineup([...stay.filter((q) => !out.includes(q)), ...extra, p]);
        const rank = [lineup.gaps, -lineup.total, out.reduce((a, q) => a + (q.score || 0), 0)];
        if (!best || less(rank, best.rank)) best = { rank, in: p, out, gaps: lineup.gaps, gain: r1(lineup.total - before.total), after: money(out) };
      }
      if (best) break;
    }
    if (!best || best.gaps > before.gaps) continue;
    best.better = best.gaps < before.gaps || best.gain >= SWAP_MIN;
    // Nur wegen eines Tipps geht keiner, der selbst empfohlen ist
    if (best.better || (p.tippedBy?.length && !best.out.some((q) => q.tippedBy?.length))) swaps.push(best);
  }
  // Die n besten, Empfehlungen der Creator immer dazu
  return swaps.sort((a, b) => a.gaps - b.gaps || b.gain - a.gain).filter((s, i) => i < n || s.in.tippedBy?.length);
}

// Team-Vorschau: So sieht das Team mit den angehakten Geboten, Käufen und Verkäufen aus.
// bids = [{ amount, player }], buys = Spieler mit Bietpreis, sells = eigene Spieler (Verkauf an Kickbase = Marktwert)
const playerKey = (p) => `${p.name}|${p.team || ""}`;  // zwei Götze in zwei Vereinen sind zwei Spieler
function teamPreview(own, budget, bids = [], buys = [], sells = []) {
  const gone = new Set(sells.map(playerKey)), sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);
  const squad = [...own.filter((p) => !gone.has(playerKey(p))), ...bids.filter((b) => b.player).map((b) => b.player), ...buys];
  return { squad, lineup: bestLineup(squad),
    money: budget == null ? null : budget - sum(bids, (b) => b.amount) - sum(buys, (p) => p.bid.amount) + sum(sells, (p) => p.mv) };
}

// Was ändert sich von Vorschau a zu Vorschau b? Rein/Raus bezieht sich auf die Startelf.
function teamDiff(a, b) {
  const minus = (x, y) => { const has = new Set(y.map(playerKey)); return x.filter((p) => !has.has(playerKey(p))); };
  return { points: r1(b.lineup.total - a.lineup.total), ready: a.lineup.gaps - b.lineup.gaps, money: b.money - a.money,
    in: minus(b.lineup.start, a.lineup.start), out: minus(a.lineup.start, b.lineup.start) };
}

// Kaufempfehlungen: immer die n sinnvollsten Marktspieler einer Liga. Zum Markt-Score aus score.js (Trend, Status, News,
// Creator, Tipps) kommen Punkte für die eigene Startelf, Preis-Leistung, Gegner und freies Geld, jeweils als Chip sichtbar.
// Ausgeschlossen: verletzt, gesperrt, spielt nicht, ohne erwartete Punkte, oder du bietest schon.
// shortcut: Gewichte sind geschätzt; nachjustieren, wenn Spieltage und Marktwerte zeigen, welche Käufe sich gelohnt haben
function buyPicks(players, league, signals, free, now = Date.now(), n = 5) {
  const played = (signals.phase?.next_matchday || 1) - 1;
  const bidding = new Set((league.bids || []).filter((b) => !b.expires_at || berlinMs(b.expires_at) > now).map((b) => b.name));
  const all = expectedPoints(players, signals);
  const own = all.filter((p) => p.own), current = bestLineup(own), before = current.total;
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
    const after = bestLineup([...own, { ...p, exp }]);
    const gain = r1(after.total - before);
    if (after.gaps < current.gaps) extra.push({ label: `füllt Startelf-Lücke (${p.pos})`, pts: 25,
      why: `Dir fehlen ${current.gaps} einsatzfähige Spieler für eine volle Startelf, er schließt eine Lücke.` });
    if (gain > 0) extra.push({ label: `Startelf +${dec(gain)} P`, pts: Math.min(30, Math.round(gain * 0.3)),
      why: `Verstärkt deine Startelf um ${dec(gain)} erwartete Punkte (${dec(exp)} P: ${why.join(", ")}).` });
    const normal = r1(usual * Math.sqrt(p.mv / 1e6));
    extra.push({ label: `Preis-Leistung ${exp >= normal ? "gut" : "schwach"}`, pts: limit((exp - normal) * 0.3, 20),
      why: `${dec(exp)} erwartete Punkte, für diesen Marktwert üblich sind ${dec(normal)}.` });
    const next = signals.fixtures?.[p.team] || [];
    const later = next.slice(1);  // das erste Spiel steckt schon in den erwarteten Punkten
    if (later.length) {
      const ease = later.reduce((a, g) => a + g.ease, 0) / later.length;
      extra.push({ label: `Gegner ${ease >= 1.02 ? "leicht" : ease <= 0.98 ? "schwer" : "mittel"}`, pts: limit((ease - 1) * 100, 15),
        why: `Übernächste Spiele: ${later.map((g) => `${g.opp} (${g.home ? "heim" : "auswärts"})`).join(", ")}.` });
    }
    if (p.bigboy) extra.push({ label: "BIGBOY", pts: 15, why: "Sehr beliebt und sehr punktstark. Solche Spieler kommen selten auf den Markt, deshalb bewusst deutlich über Wert bieten." });
    // Der Overpay an einen Mitmanager ist beim Weiterverkauf an Kickbase verloren und kostet deshalb Score
    if (p.seller === "manager") extra.push({ label: `Mitmanager, Overpay ${signedPct(p.bid.pct)}`, pts: -Math.min(p.bigboy ? 8 : 20, Math.round(p.bid.pct)), // der bewusste BIGBOY-Aufschlag zählt nicht als Nachteil
      why: "Von einem Mitmanager angeboten: Du musst stärker überbieten, und beim Verkauf an Kickbase bekommst du nur den Marktwert zurück." });
    const tooExpensive = free != null && p.bid.amount > free;
    // Bei leerem Konto gilt das für alle gleich und sagt nichts über die Reihenfolge
    if (tooExpensive && free > 0) extra.push({ label: "über deinem freien Geld", pts: -10, why: "Dafür müsstest du vorher verkaufen oder Gebote zurückziehen." });
    picks.push({ ...p, exp, why, rec: "Kaufen", tooExpensive, next, score: p.score + extra.reduce((a, x) => a + x.pts, 0),
      signals: [...extra.filter((x) => x.pts !== 0), ...p.signals] });
  }
  return picks.sort((a, b) => b.score - a.score).slice(0, n);
}

// Gebote einer Liga mit Spielerdaten; abgelaufene sind markiert
const leagueBids = (league, all, now) => (league.bids || []).map((b) => ({ ...b, expired: !!b.expires_at && berlinMs(b.expires_at) <= now,
  player: all.find((p) => !p.own && p.name === b.name) }));

// Gebote, die du auf der Seite als gewonnen oder verloren einträgst: results = [{ date, league, name, team, amount, expires_at, seller, won }].
// Gewonnen: Spieler kommt in den Kader, der Betrag geht vom Konto ab. Verloren: Spieler fällt vom Markt weg, weil ihn ein anderer hat.
// Verkauft (sold: true): Spieler geht aus dem Kader, der Betrag kommt aufs Konto.
// Zeigt ein späterer Upload Kader, Markt, Konto oder Gebote, gilt dafür wieder der Upload (seen aus inbox.py). Für die Bietpreise zählt das Ergebnis weiter.
const stillTold = (league, r, kind) => !(berlinMs(league.seen?.[kind] || "1970-01-01T00:00:00") > Date.parse(r.date));
function tellResults(market, results) {
  const leagues = { ...market.leagues };
  for (const r of results) {
    const lg = leagues[r.league], last = lg?.snapshots.at(-1);
    if (!last) continue;
    const same = (p) => p.name === r.name && (!p.team || !r.team || p.team === r.team), told = (kind) => stillTold(lg, r, kind);
    if (r.sold) {
      const gone = last.players.find((p) => p.own && same(p)), now = { ...last };
      if (told("squad") && !gone && last.players.some((p) => p.own)) continue;  // gehört dir nicht (mehr), z. B. weil der Kauf rückgängig gemacht wurde
      if (told("squad") && gone) Object.assign(now, { players: last.players.filter((p) => p !== gone), sold: [...(last.sold || []), ...(gone.told ? [] : [r.name])] });
      if (told("budget") && last.budget != null) Object.assign(now, { budget: last.budget + r.amount, told: true });
      leagues[r.league] = { ...lg, snapshots: [...lg.snapshots.slice(0, -1), now] };
      continue;
    }
    const bought = r.won && told("squad") && last.players.some((p) => p.own) && !last.players.some((p) => p.own && same(p));
    const known = last.players.find((p) => !p.own && same(p)) || lg.snapshots.flatMap((s) => s.players).findLast(same) || { name: r.name, team: r.team, mv: r.amount };
    const pay = r.won && last.budget != null && told("budget");
    const now = { ...last, players: last.players.filter((p) => p.own || !same(p) || !(bought || told("market"))) };
    if (bought) now.players.push({ ...known, own: true, paid: r.amount, told: true });
    if (pay) Object.assign(now, { budget: last.budget - r.amount, told: true });
    const log = lg.bid_log || [], i = log.findIndex((b) => b.name === r.name && b.expires_at === r.expires_at);
    const entry = { name: r.name, date: last.date, expires_at: r.expires_at || berlinTime(Date.parse(r.date)), seller: r.seller, ...log[i], amount: r.amount, won: r.won, withdrawn: false };
    leagues[r.league] = { ...lg, snapshots: [...lg.snapshots.slice(0, -1), now], bids: (lg.bids || []).filter((b) => b.name !== r.name || !told("bids")),
      bid_log: i < 0 ? [...log, entry] : log.map((b, j) => (j === i ? entry : b)) };
  }
  return { ...market, leagues };
}
// "12.500.000 €" → 12500000. Zu kleine Zahlen wie "12,5" meinen Millionen: lieber nachfragen als raten (null)
function parseEuro(text) {
  const m = /^([\d.\s]+)(,\d{1,2})?\s*€?$/.exec(text.trim()), v = m ? +m[1].replace(/\D/g, "") : 0;
  return v >= 1e5 && v < 1e9 ? v : null;
}

// Ganzer Transfermarkt: picks = buyPicks(…, Infinity), max = höchster Bietpreis in Mio €
const MARKET_SORT = { score: (p) => p.score, points: (p) => p.exp, price: (p) => -p.bid.amount, value: (p) => p.exp / p.bid.amount, rise: (p) => p.daily ?? -Infinity };
const filterMarket = (picks, { pos = "", max = 0, sort = "score" } = {}) => picks.filter((p) => (!pos || p.pos === pos) && (!+max || p.bid.amount <= max * 1e6))
  .sort((a, b) => { const x = MARKET_SORT[sort](a), y = MARKET_SORT[sort](b); return x === y ? 0 : y - x; });

// Abgleich zwischen Geräten: Was hier seit dem letzten Abgleich (base) geändert oder gelöscht wurde, kommt zum Stand der anderen Geräte (remote) dazu.
function mergeState(base, local, remote) {
  const out = { ...remote };
  for (const k of new Set([...Object.keys(base), ...Object.keys(local)])) {
    if (JSON.stringify(base[k]) === JSON.stringify(local[k])) continue;
    if (k in local) out[k] = local[k]; else delete out[k];
  }
  return out;
}
const sameState = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));

// Verkaufs-Fahrplan: Wann bringt ein Verkauf am meisten? Kickbase zahlt genau den Marktwert, also lohnt Warten, solange er steigt.
// Letzter guter Zeitpunkt ist nach dem letzten Marktwert-Update (22 Uhr) vor dem Anpfiff, danach steigt nichts mehr.
// sells = Verkäufe aus dem Plan. Dazu kommen Bankspieler, deren Marktwert fällt. BIGBOYS gehen nur, wenn der Plan es verlangt.
const DAY_MS = 864e5;
const riseOf = (p) => p.delta ?? (p.daily == null ? null : Math.round((p.mv * p.daily) / (100 + p.daily)));  // € seit gestern
function sellTimes(own, sells, kickoff, now = Date.now()) {
  const end = kickoff ? Date.parse(kickoff) : null;
  const last = end && berlinMs(new Date(Date.parse(berlinTime(end).slice(0, 10)) - DAY_MS).toISOString().slice(0, 10) + "T22:00:00");
  const gone = new Set(sells.map(playerKey)), stay = own.filter((p) => !gone.has(playerKey(p))), start = new Set(bestLineup(stay).start);
  const out = { end, last, rise: own.reduce((a, p) => a + (riseOf(p) || 0), 0), sellNow: [], wait: [] };
  for (const p of own) {
    const rise = riseOf(p), e = { p, rise };
    if (gone.has(playerKey(p))) {
      if (last && now >= last) out.sellNow.push({ ...e, why: "Vor dem Anpfiff gibt es kein Marktwert-Update mehr." });
      else if (rise != null && rise <= 0) out.sellNow.push({ ...e, why: rise ? "Der Marktwert fällt, Warten kostet Geld." : "Der Marktwert steht still, Warten bringt nichts." });
      else out.wait.push(e);
    } else if (rise < 0 && !p.bigboy && !start.has(p))
      out.sellNow.push({ ...e, why: "Der Marktwert fällt, und er steht nicht in deiner Startelf." });
  }
  out.wait.sort((a, b) => (a.rise ?? 0) - (b.rise ?? 0));
  return out;
}
const kickoffOf = (signals) => signals.phase?.kickoff || signals.phase?.restart || null;

// Trading: einen Spieler, der laut Plan ohnehin geht, früher verkaufen und bis zum Spieltag einen halten, dessen Marktwert schneller steigt.
// Gerechnet wird vorsichtig: vom bisherigen Anstieg des Neuen zählt nur die Hälfte, beim Alten der ganze, der Overpay ist verloren
// und das erste Marktwert-Update fällt weg, weil das Gebot erst gewonnen sein muss. Ist noch Platz und Geld da, geht niemand (out = null).
// cash = Konto minus offene Gebote, open = Anzahl offener Gebote, last = letztes Update vor dem Anpfiff, skip = schon als Tausch gezeigt.
// Die Vorschläge bauen aufeinander auf, jeder Spieler kommt nur einmal vor.
// shortcut: die Hälfte ist vorsichtig geschätzt (21. bis 29.12.2026 hielten Anstiege meist zu 70 bis 100 % an); mit Daten nach der Winterpause nachjustieren
const TRADE_KEEP = 0.5, TRADE_MIN = 250e3;
function tradePicks(own, plan, picks, { cash, open, limit, last, now, skip = [] }, n = 3) {
  const updates = last > now ? Math.floor((last - now) / DAY_MS) : 0;
  if (updates < 2) return [];
  const taken = new Set([...plan.buys, ...skip].map(playerKey)), trades = [];
  const cands = picks.filter((p) => p.seller !== "manager" && !p.estimated && p.daily > 0 && !taken.has(playerKey(p)));
  const outs = [...plan.sells, ...plan.trim].filter((p) => !p.bigboy && p.daily != null);
  const growth = (p) => (p.mv * p.daily * updates) / 100;
  while (trades.length < n) {
    let best = null;
    for (const p of cands) {
      const won = growth(p) * TRADE_KEEP, over = p.bid.amount - p.mv;
      for (const out of [null, ...outs]) {
        if (bidBlock(bidRoom(own.filter((q) => q !== out), cash + (out?.mv || 0), open, limit), p.bid.amount).length) continue;
        const missed = out ? Math.max(0, growth(out)) : 0, net = Math.round(won - over - missed);
        if (net >= TRADE_MIN && (!best || net > best.net)) best = { in: p, out, net, risk: Math.round(over + missed), updates };
      }
    }
    if (!best) break;
    trades.push(best);
    cands.splice(cands.indexOf(best.in), 1);
    if (best.out) { outs.splice(outs.indexOf(best.out), 1); own = own.filter((q) => q !== best.out); cash += best.out.mv; }
    cash -= best.in.bid.amount; open++;
  }
  return trades;
}

// Kurzfassung einer Liga für den Überblick: Konto, Startelf, Datenstand und der wichtigste nächste Schritt.
// players = scorePlayers() dieser Liga. Rechnet mit dem Stand aus Kickbase, ohne die Häkchen auf der Seite.
function leagueStatus(players, league, signals, now = Date.now()) {
  const last = league.snapshots.at(-1);
  if (!last) return { age: null, step: "Lade eine Aufnahme hoch." };
  const own = expectedPoints(players.filter((p) => p.own), signals), budget = last.budget ?? null;
  const s = { date: last.date, age: dataAge(last.date, now), budget, gaps: own.length ? bestLineup(own).gaps : null };
  if (!own.length || budget == null) return { ...s, step: "Kader oder Kontostand fehlt. Zeig beides in der nächsten Aufnahme." };
  const allBids = leagueBids(league, expectedPoints(players, signals), now), bids = allBids.filter((b) => !b.expired), limit = squadLimit(league);
  s.expired = allBids.filter((b) => b.expired);
  const cands = buyPicks(players, league, signals, null, now, Infinity), { best } = matchdayPlan(own, bids, cands, budget, limit);
  if (!best) return { ...s, step: "Das Minus ist mit 4 Verkäufen nicht auszugleichen. Zieh Gebote zurück oder verkaufe mehr." };
  const names = (xs) => xs.map((x) => x.name).join(", "), sells = [...best.sells, ...best.trim];
  const times = sellTimes(own, sells, kickoffOf(signals), now), later = times.wait.map((x) => x.p), soon = times.sellNow.map((x) => x.p);
  const until = times.end ? `Bis ${berlinTime(times.end).slice(8, 10)}.${berlinTime(times.end).slice(5, 7)}. verkaufen` : "Verkaufen";
  const steps = [best.drop.length && `Gebot zurückziehen: ${names(best.drop)}`, best.buys.length && `Kaufen${best.sellFirst.length ? " (erst nach einem Verkauf möglich)" : ""}: ${names(best.buys)}`,
    soon.length && `Jetzt verkaufen: ${names(soon)}`, later.length && `${until}: ${names(later)}`, best.gaps && `Danach ${best.gaps === 1 ? "fehlt noch 1 Spieler" : `fehlen noch ${best.gaps} Spieler`}, schau täglich auf den Markt`].filter(Boolean);
  const swaps = swapPicks(own, best, cands);
  const trades = tradePicks(own, best, cands, { cash: budget - bids.reduce((a, b) => a + b.amount, 0), open: bids.length, limit, last: times.last, now, skip: swaps.map((x) => x.in) });
  return { ...s, best, times, swap: swaps.find((x) => x.better), trade: trades[0], later: later.length ? `${until}: ${names(later)}.` : "", step: steps.length ? steps.join(". ") + "." : "Alles bereit für den Spieltag." };
}

if (typeof module !== "undefined") module.exports = { tellResults, stillTold, parseEuro, bidRoom, bidBlock, squadLimit, median, leagueBids, mergeState, sameState, kickoffOf, filterMarket, sellTimes, tradePicks, dataAge, leagueStatus, expectedPoints, bestLineup, sellPlan, buyPicks, elevenPlan, matchdayPlan, swapPicks, teamPreview, teamDiff, playerKey, berlinTime, berlinMs, FORMATIONS };
