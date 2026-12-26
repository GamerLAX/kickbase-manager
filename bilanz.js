// Trefferquote: merkt sich täglich die Empfehlungen und vergleicht sie später mit den Marktwerten.
// node bilanz.js -> data/bilanz.json = { log, tips, result }. Läuft in .github/workflows/daily.yml nach update.py.
const { scorePlayers, mvHistory, clubsByName, teamOf, realMv } = require("./score.js");
const { leagueStatus, leagueBids, buyPicks, median, playerKey, berlinTime } = require("./kader.js");
const DAY = 864e5, MAX_DAYS = 7;
const plus = (date, n) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);

// Die Empfehlungen einer Liga, so wie die Seite sie zeigt (ohne eigene Tipps, die kennt nur der Browser)
function recommend(name, market, signals, now) {
  const league = market.leagues[name], players = scorePlayers(league, signals, [], now, market.leagues);
  if (!players.length) return null;
  const { date, budget, times } = leagueStatus(players, league, signals, now), slim = (p) => ({ name: p.name, team: p.team, mv: p.mv });
  const bids = leagueBids(league, players, now).filter((b) => !b.expired).reduce((a, b) => a + b.amount, 0);
  return { date, league: name, buys: buyPicks(players, league, signals, budget == null ? null : budget - bids, now).map((p) => ({ ...slim(p), bid: p.bid.amount })),
    wait: (times?.wait || []).map((x) => slim(x.p)), sell: (times?.sellNow || []).map((x) => slim(x.p)) };
}

// Ein Eintrag pro Liga und Tagesstand, der letzte Stand des Tages gilt
function record(old, market, signals, checked, videos, now) {
  const fresh = Object.keys(market.leagues).map((n) => recommend(n, market, signals, now)).filter(Boolean);
  const log = [...old.log.filter((e) => !fresh.some((f) => f.date === e.date && f.league === e.league)), ...fresh].sort((a, b) => (a.date + a.league < b.date + b.league ? -1 : 1));
  const tips = { ...old.tips };  // Videos fallen nach einer Weile aus creator_videos.json, hier bleiben ihre Tipps
  for (const [id, list] of Object.entries(checked)) if (videos[id] && list.length)
    tips[id] = { source: videos[id].source, date: videos[id].date, tips: list.map(({ name, kind }) => ({ name, kind })) };
  return { log, tips };
}

function evaluate({ log, tips }, leagues) {
  const h = mvHistory(leagues), clubs = clubsByName(h), loose = {}, cache = {};
  for (const lg of Object.values(leagues)) for (const s of lg.snapshots) for (const p of s.players.filter(realMv)) (loose[p.name] ??= {})[s.date] ??= p.mv;
  const daysOf = (p, date) => {  // Verein unbekannt: nur wenn der Name eindeutig ist
    const team = p.team || (p.mv ? teamOf(h, clubs, p, date) : clubs.get(p.name)?.length === 1 ? clubs.get(p.name)[0] : undefined);
    return team ? h[`${p.name}|${team}`] : clubs.has(p.name) ? null : loose[p.name];
  };
  // So viel hat ein mittlerer Spieler im selben Zeitraum gewonnen. Im Winter steigt fast alles, "gestiegen" allein sagt wenig.
  const usual = (from, to) => (cache[from + to] ??= median(Object.values(h).filter((d) => d[from] && d[to]).map((d) => (d[to] / d[from] - 1) * 100)) ?? 0);
  const follow = (p, date, max) => {
    const days = daysOf(p, date), to = Object.keys(days || {}).filter((d) => d > date && d <= plus(date, max)).sort().at(-1), from = days?.[date];
    return to && from ? { name: p.name, date, to, change: (days[to] / from - 1) * 100, usual: usual(date, to), mv: days[to] } : null;
  };
  // Derselbe Spieler zählt nur einmal pro Zeitraum, auch wenn er in mehreren Ligen oder an mehreren Tagen empfohlen wird
  const first = (kind, gap) => {
    const last = new Map();
    return log.flatMap((e) => e[kind].map((p) => ({ p, date: e.date }))).filter(({ p, date }) => {
      const k = daysOf(p, date) || playerKey(p);  // derselbe Verlauf = derselbe Spieler, auch wenn einmal der Verein fehlt
      if (last.has(k) && date < plus(last.get(k), gap)) return false;
      last.set(k, date); return true;
    });
  };
  const sum = (list, max, good) => {
    const items = list.map(({ p, date, ...more }) => { const r = follow(p, date, max); return r && { ...r, ...more, ...(p.bid ? { paid: r.mv >= p.bid } : {}), good: good(r, p) }; }).filter(Boolean)
      .map(({ mv, ...r }) => ({ ...r, change: Math.round(r.change * 10) / 10, usual: Math.round(r.usual * 10) / 10 }));
    return { total: list.length, measured: items.length, good: items.filter((x) => x.good).length, up: items.filter((x) => x.change > 0).length, paid: items.filter((x) => x.paid).length, items };
  };
  const better = (r) => r.change > r.usual;
  const creators = {};
  for (const v of Object.values(tips)) {
    const t = berlinTime(Date.parse(v.date)), day = t.slice(11, 13) < "22" ? plus(t.slice(0, 10), -1) : t.slice(0, 10);  // Marktwert, den man beim Erscheinen sah
    for (const p of v.tips) {
      const days = daysOf(p, day), date = [day, plus(day, 1)].find((d) => days?.[d]);  // Stand vom selben oder nächsten Tag
      (creators[v.source] ??= []).push({ p, date: date || day, kind: p.kind });
    }
  }
  return { buys: sum(first("buys", MAX_DAYS), MAX_DAYS, better), wait: sum(first("wait", 1), 1, (r) => r.change > 0), sell: sum(first("sell", MAX_DAYS), MAX_DAYS, (r) => r.change < 0),
    creators: Object.fromEntries(Object.entries(creators).map(([k, l]) => [k, sum(l, MAX_DAYS, (r, p) => (p.kind === "buy" ? better(r) : r.change < r.usual))])) };
}

if (require.main === module) {
  const fs = require("node:fs"), file = (f) => `${__dirname}/data/${f}`, read = (f, empty) => (fs.existsSync(file(f)) ? JSON.parse(fs.readFileSync(file(f), "utf8")) : empty);
  const market = read("market.json"), next = record(read("bilanz.json", { log: [], tips: {} }), market, read("signals.json"), read("checked_tips.json", {}), read("creator_videos.json", {}), Date.now());
  const result = evaluate(next, market.leagues);
  fs.writeFileSync(file("bilanz.json"), JSON.stringify({ ...next, result }, null, 1) + "\n");
  console.log(`Kaufempfehlungen: ${result.buys.measured} von ${result.buys.total} messbar, ${result.buys.good} besser als der Schnitt`);
}
module.exports = { recommend, record, evaluate };
