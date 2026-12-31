// Bewertung: Marktdaten + Signale + Tipps -> Score und Empfehlung pro Spieler.
// Jedes Signal bleibt einzeln sichtbar (label, pts, links), damit die Empfehlung nachvollziehbar ist.
const DAY = 864e5;
const STATUS_PTS = { verletzt: -40, aufbautraining: -25, gesperrt: -30, angeschlagen: -15, fraglich: -15 };
const SELL_AT = -10;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const pct = (x) => (x > 0 ? "+" : "") + x.toFixed(1).replace(".", ",") + " %";

function phaseSignal(ph) {
  if (!ph) return null;
  const name = { winterpause: "Winterpause", lsp: "Länderspielpause", sommerpause: "Sommerpause" }[ph.pause];
  if (ph.type === "vor_pause")
    return { label: `${name} naht`, pts: -12, why: "In Pausen gibt es keine Punkte, Marktwerte fallen meist. Eher verkaufen, nicht kaufen." };
  // Winterpause ohne Abzug: Reset-Ligen kaufen jetzt neu ein und treiben die (ligaübergreifenden) Marktwerte gefragter Spieler.
  // shortcut: Annahme aus Creator-Aussagen, nicht an Daten geprüft; nach ein paar Tagen Marktdaten nachjustieren
  if (ph.type === "pause" && ph.pause === "winterpause" && ph.days_to_restart > 5)
    return { label: `Winterpause, Neustart in ${ph.days_to_restart} T`, pts: 0, why: "Trading-Phase: Reset-Ligen kaufen neu ein, "
      + "das treibt die Marktwerte gefragter Spieler. Creator-Kauftipps zählen deshalb stärker (+15 statt +10)." };
  if (ph.type === "pause" && ph.days_to_restart > 5)
    return { label: `${name}, Neustart in ${ph.days_to_restart} T`, pts: -6, why: "Werte stagnieren oder fallen. Geld halten, günstig einsteigen erst kurz vor Neustart." };
  if (ph.type === "pause")
    return { label: `Neustart in ${ph.days_to_restart} T`, pts: 10, why: "Vor dem ersten Spieltag kaufen viele Manager, Marktwerte ziehen an." };
  return null;
}

// Summe pro Signal-Art, gedeckelt, mit Quellen als Links
function grouped(entries, perKind, label, cap) {
  const out = [];
  for (const [kind, pts] of Object.entries(perKind)) {
    const hits = entries.filter((e) => e.kind === kind);
    if (hits.length)
      out.push({ label: `${label[kind]} (${hits.length})`, pts: clamp(pts * hits.length, -cap, cap),
                 links: hits.map((h) => ({ title: `${h.source}: ${h.title}${h.quote ? ` – „${h.quote}“` : ""}`, url: h.url })) });
  }
  return out;
}

// Bietpreis: Marktwert plus Aufschlag. Verkaufen an Kickbase bringt nur den Marktwert, deshalb darf der Aufschlag
// höchstens die Hälfte des erwarteten 3-Tage-Gewinns kosten, dazu kommt ein kleiner Zuschlag für gefragte Spieler.
// Mitmanager bekommen von Kickbase jederzeit den Marktwert und nehmen nur klar bessere Gebote an: höherer Grundaufschlag.
// Fällt der Marktwert, reicht weniger (falling); steigt er stark, darf das Gebot bis cap mitgehen.
const PREMIUM = { kickbase: { base: 1, falling: 0, cap: 15 }, manager: { base: 8, falling: 5, cap: 25 } };
// shortcut: Prozentsätze sind geschätzt, nicht aus gewonnenen/verlorenen Geboten gelernt; nachjustieren, sobald genug vorliegen
// BIGBOYS: extrem beliebt und punktstark, da bieten viele mit. Beliebtheit = Marktwert, denn der entsteht aus der Nachfrage
// aller Kickbase-Ligen; Leistung = Ø-Punkte. Vom Nutzer genannte Namen zählen immer, sonst entscheiden die Werte.
// shortcut: feste Grenzen, passend zur Saison 26/27; anpassen, wenn das Marktwertniveau deutlich steigt oder fällt
const BIGBOY_NAMES = ["Olise", "Kimmich", "Kane", "Díaz", "Diaz"];
const BIGBOY_PREMIUM = { kickbase: { base: 10, falling: 8, cap: 25 }, manager: { base: 15, falling: 12, cap: 35 } };
function isBigboy(p) {
  return BIGBOY_NAMES.includes(p.name) || (p.mv >= 40e6 && (p.avg == null || p.avg >= 120)) || (p.mv >= 30e6 && p.avg >= 150);
}

// Ausgang früherer Gebote einer Liga (bid_log aus inbox.py): won = im ersten Kader nach Ablauf dabei, null = noch offen.
// pct = Gebot gegenüber dem Marktwert bei Ablauf. Die Stände heißen nach dem 22-Uhr-Update, daher der Marktwert-Tag.
function bidResults(league, history, clubs) {
  const squads = league.snapshots.filter((s) => s.sold || s.players.some((p) => p.own));  // sold: von Hand als verkauft eingetragen
  return (league.bid_log || []).map((b) => {
    const d = b.expires_at.slice(0, 10), day = b.expires_at.slice(11, 13) < "22" ? new Date(Date.parse(d) - DAY).toISOString().slice(0, 10) : d;
    const has = (s) => s.sold?.includes(b.name) || s.players.some((p) => p.own && !p.told && p.name === b.name), after = squads.find((s) => s.date > day);
    const won = b.won ?? (squads.some((s) => s.date === day && has(s)) || (after ? has(after) : null));  // von Hand eingetragen zählt zuerst
    const days = history[`${b.name}|${teamOf(history, clubs, { name: b.name, mv: b.amount }, b.date)}`] || {};
    const mv = days[Object.keys(days).filter((x) => x <= day).sort().at(-1)];
    const big = league.snapshots.some((s) => s.players.some((p) => p.name === b.name && isBigboy(p)));
    return { ...b, won, mv, big, pct: mv ? (b.amount / mv - 1) * 100 : null };
  }).filter((b) => b.won || !b.withdrawn); // im Kader zählt mehr als eine unvollständig gezeigte Gebote-Liste
}
// Ab welchem Aufschlag gewinnst du in dieser Liga? Gesucht ist die Grenze, die gewonnene und verlorene Gebote am besten trennt,
// im Zweifel die niedrigere. BIGBOYS und Mitmanager haben eigene Regeln und zählen nicht mit.
// shortcut: hebt Gebote nur an und braucht 8 Ergebnisse; bei deutlich mehr Daten auch senken
const LEARN_MIN = 8;
function learnPremium(results) {
  const known = results.filter((b) => b.won != null && b.pct != null && b.seller !== "manager" && !b.big);
  const won = known.filter((b) => b.won), out = { n: known.length, won: won.length, from: null };
  if (known.length < LEARN_MIN || !won.length || won.length === known.length) return out;
  const errors = (t) => known.filter((b) => b.won !== b.pct >= t).length;
  const best = won.map((b) => b.pct).sort((a, b) => a - b).reduce((a, t) => (errors(t) < errors(a) ? t : a));
  return { ...out, from: Math.max(0, Math.ceil(best * 10) / 10) };
}
// Kaufpreis: aus der Kader-Ansicht "Marktwert" (paid) oder aus dem gewonnenen Gebot, sonst unbekannt
function paidFor(league, results, p) {
  for (const s of [...league.snapshots].reverse()) {
    const q = s.players.find((x) => x.own && x.name === p.name && (!x.team || !p.team || x.team === p.team));
    if (!q) { if (s.players.some((x) => x.own)) break; continue; } // vorher gehörte er dir nicht
    if (q.paid != null) return q.paid;
  }
  return results.findLast((b) => b.won && b.name === p.name)?.amount ?? null;
}

function bidPrice(p, daily, buyTips, estimated = false, learned = null) {
  const trend = Math.max(0, daily || 0) * 3 * 0.5;
  const demand = Math.min(4, 2 * buyTips);
  const big = isBigboy(p), table = big ? BIGBOY_PREMIUM : PREMIUM;
  const kind = table[p.seller] || table.kickbase, cap = kind.cap;
  const base = daily < 0 ? kind.falling : kind.base;
  const own = base + trend + demand, raise = !big && p.seller !== "manager" && learned > own;
  const premium = Math.min(cap, raise ? learned : own);
  const why = [`${base} % Grundaufschlag${big ? ", weil er ein BIGBOY ist und viele mitbieten" : ""}${p.seller === "manager" ? `${big ? " und" : ","} weil ein Mitmanager verkauft` : ""}`];
  if (!p.seller) why.push(`Anbieter noch nicht erfasst, wie Kickbase gerechnet; bei einem Mitmanager eher ${table.manager.base} % und mehr`);
  if (trend) why.push(`${pct(trend)} für den steigenden Marktwert (${pct(daily)} pro Tag${estimated ? ", geschätzt" : ""}, davon der halbe 3-Tage-Gewinn)`);
  else if (daily < 0) why.push(`vorsichtig, weil der Marktwert fällt${estimated ? "" : ` (${pct(daily)} pro Tag)`}`);
  else if (daily == null) why.push("Marktwerttrend noch unbekannt");
  if (demand) why.push(`+${demand} % weil Creator/Tipps ihn empfehlen und andere mitbieten`);
  if (raise) why.push(`angehoben auf ${pct(learned)}, weil du in dieser Liga erst ab dort meistens gewonnen hast`);
  if (own > cap) why.push(`gedeckelt bei ${cap} %`);
  if (p.price > p.mv * (1 + premium / 100)) why.push("angehoben auf den geforderten Preis");
  // nie unter dem geforderten Preis, auf volle 1.000 € aufgerundet
  // erst auf ganze Euro runden, sonst macht ein Rechenrest aus 55.000.000 gleich 55.001.000
  const amount = Math.ceil(Math.round(Math.max(p.mv * (1 + premium / 100), p.price || 0)) / 1000) * 1000;
  return { amount, pct: (amount / p.mv - 1) * 100, why: why.join(", ") };
}

// Bei Mitmanagern zeigt die Marktliste den geforderten Preis. Der bleibt tagelang stehen und ist nicht der Marktwert,
// außer die Spielerseite war zu sehen (dann gibt es delta oder einen eigenen price).
const realMv = (p) => p.seller !== "manager" || p.price != null || p.delta != null;

// Marktwerte sind in allen Ligen gleich. Deshalb darf der Verlauf eines Spielers (nur Marktwerte, sonst nichts) aus allen
// eigenen Ligen kommen: {"Name|Verein": {Datum: Marktwert}}. "Seit gestern" liefert den Vortag gleich mit.
// Der Transfermarkt zeigt keinen Verein, diese Stände kommen im zweiten Durchgang dazu (siehe teamOf).
function mvHistory(leagues) {
  const h = {}, seen = Object.values(leagues).flatMap((lg) => lg.snapshots.flatMap((s) => s.players.map((p) => ({ p, date: s.date }))));
  const add = (p, team, date) => {
    const days = (h[`${p.name}|${team}`] ??= {});
    if (!realMv(p)) return Object.defineProperty(days, "asked", { value: p.mv, configurable: true });  // unsichtbar im Verlauf, nur Anhaltspunkt für teamOf
    days[date] ??= p.mv;
    if (p.delta != null) days[new Date(Date.parse(date) - DAY).toISOString().slice(0, 10)] ??= p.mv - p.delta;
  };
  for (const { p, date } of seen) if (p.team) add(p, p.team, date);
  const clubs = clubsByName(h);
  for (const { p, date } of seen) if (!p.team) { const team = teamOf(h, clubs, p, date); if (team) add(p, team, date); }
  return h;
}
const clubsByName = (h) => {
  const out = new Map();
  for (const k of Object.keys(h)) { const [name, team] = k.split("|"); out.set(name, [...(out.get(name) || []), team]); }
  return out;
};
// Verein eines Marktspielers: nur wenn der Name bei genau einem Verein bekannt ist und der Marktwert zum nächstgelegenen
// Stand passt. Sonst könnte es ein Namensvetter sein (Götze/SGE und Götze/SCP), dann bleibt der Verein unbekannt.
function teamOf(h, clubs, p, date) {
  if (p.team) return p.team;
  const teams = clubs.get(p.name) || [];
  if (teams.length !== 1) return undefined;
  const days = h[`${p.name}|${teams[0]}`], away = (d) => Math.abs(Date.parse(d) - Date.parse(date));
  const near = days[Object.keys(days).sort((a, b) => away(a) - away(b))[0]] ?? days.asked;
  return Math.max(p.mv / near, near / p.mv) <= 1.5 ? teams[0] : undefined;
}

// % pro Tag bis zum Datum date: gegen den jüngsten Stand, der mindestens 3 Tage alt ist, sonst gegen den ältesten
function changeUntil(days, date) {
  const before = Object.keys(days || {}).filter((d) => d < date).sort();
  if (!before.length || !days[date]) return null;
  const from = before.findLast((d) => Date.parse(date) - Date.parse(d) >= 3 * DAY) || before[0];
  const n = Math.round((Date.parse(date) - Date.parse(from)) / DAY);
  const total = (days[date] / days[from] - 1) * 100;
  return { total, days: n, daily: total / n };
}

// Marktwert-Kurve: [[Datum, Marktwert], …], älteste zuerst. slowing = der letzte Tag brachte weniger als halb so viel wie die Tage davor im Schnitt.
function mvCurve(days) {
  const points = Object.entries(days || {}).sort(([a], [b]) => (a < b ? -1 : 1));
  if (points.length < 3) return null; // zwei Punkte sind noch keine Kurve
  const daily = points.slice(1).map(([d, v], i) => ((v / points[i][1] - 1) * 100) / Math.round((Date.parse(d) - Date.parse(points[i][0])) / DAY));
  const today = daily.pop(), before = daily.reduce((a, x) => a + x, 0) / daily.length;
  return { points, slowing: before > 0 && today < before / 2 };
}

// Nur der Pfeil nach oben ist bekannt: mittlerer Anstieg der 5 ähnlich teuersten Spieler, die gerade steigen
function typicalRise(history, date, mv) {
  const near = Object.values(history).map((d) => ({ mv: d[date], c: changeUntil(d, date) })).filter((x) => x.c?.daily > 0)
    .sort((a, b) => Math.abs(Math.log(a.mv / mv)) - Math.abs(Math.log(b.mv / mv))).slice(0, 5).map((x) => x.c.daily).sort((a, b) => a - b);
  return near.length ? near[near.length >> 1] : null;
}

function scorePlayers(market, signals, tips, now = Date.now(), leagues = { market }) {
  const snaps = market.snapshots;
  if (!snaps.length) return [];
  const last = snaps[snaps.length - 1];
  const lastT = Date.parse(last.date);
  // Vergleichsstand: der jüngste Snapshot, der mindestens 3 Tage älter ist, sonst der älteste
  const base = [...snaps].reverse().find((s) => lastT - Date.parse(s.date) >= 3 * DAY) || snaps[0];
  const phase = phaseSignal(signals.phase);
  const history = mvHistory(leagues), clubs = clubsByName(history);
  const winter = signals.phase?.type === "pause" && signals.phase.pause === "winterpause";
  const results = bidResults(market, history, clubs), learned = learnPremium(results).from;
  const freshTips = tips.filter((t) => now - Date.parse(t.date) <= 7 * DAY);

  return last.players.map((q) => {
    const team = teamOf(history, clubs, q, last.date), p = team ? { ...q, team } : { ...q }, real = realMv(q);
    if (!real) {  // Marktwert aus anderen Aufnahmen der letzten 3 Tage, der Betrag aus der Liste ist der geforderte Preis
      const days = history[`${p.name}|${p.team}`] || {}, day = Object.keys(days).filter((d) => d <= last.date && lastT - Date.parse(d) <= 3 * DAY).sort().at(-1);
      if (day) { p.mv = days[day]; p.price = q.mv; }
    }
    const sig = [];
    let daily = null, estimated = false; // Marktwerttrend in % pro Tag, null = unbekannt
    const other = changeUntil(history[`${p.name}|${p.team}`], last.date);
    const prev = real && base !== last && base.players.find((q) => realMv(q) && q.name === p.name && (!q.team || !p.team || q.team === p.team));
    if (prev) {
      const days = Math.round((lastT - Date.parse(base.date)) / DAY);
      const ch = ((p.mv - prev.mv) / prev.mv) * 100;
      daily = ch / days;
      sig.push({ label: `MW ${pct(ch)} (${days} T)`, pts: clamp(Math.round(daily * 12), -30, 30) });
    } else if (p.delta) {
      const ch = (p.delta / (p.mv - p.delta)) * 100;
      daily = ch;
      sig.push({ label: `MW heute ${pct(ch)}`, pts: clamp(Math.round(ch * 12), -30, 30) });
    } else if (other) {
      daily = other.daily;
      if (daily) sig.push({ label: `MW ${pct(other.total)} (${other.days} T)`, pts: clamp(Math.round(daily * 12), -30, 30) });
    } else if (p.arrow === "up" || p.arrow === "down") {
      estimated = true;
      const rise = p.arrow === "up" ? typicalRise(history, last.date, p.mv) : null;
      daily = p.arrow === "up" ? rise : -0.1; // beim Fallen zählt nur die Richtung
      sig.push(p.arrow === "down" ? { label: "MW fällt ↘", pts: -5 }
        // halbes Gewicht, weil nur die Richtung sicher ist
        : { label: rise ? `MW steigt ↗ (ca. ${pct(rise)}/T)` : "MW steigt ↗", pts: rise ? clamp(Math.round(rise * 6), 1, 15) : 3,
            why: "Der Pfeil in Kickbase zeigt nach oben. Die Höhe ist geschätzt, nach ähnlich teuren Spielern, die gerade steigen." });
    }
    // Ohne bekannten Verein: Stände dieser Liga mit demselben Namen, außer es gibt Namensvettern
    const curve = mvCurve(team ? history[`${p.name}|${team}`] : (clubs.get(p.name) || []).length > 1 ? null
      : Object.fromEntries(snaps.flatMap((s) => s.players.filter((x) => x.name === p.name && realMv(x)).map((x) => [s.date, x.mv]))));
    if (STATUS_PTS[p.status]) sig.push({ label: `Status: ${p.status}`, pts: STATUS_PTS[p.status] });

    const s = (signals.players || {})[p.name] || {};
    sig.push(...grouped(s.news || [], { injury: -20, lineup: 8 }, { injury: "News: Ausfall", lineup: "News: Startelf" }, 30));
    sig.push(...grouped(s.creators || [], { buy: winter ? 15 : 10, sell: -10 },
      { buy: winter ? "Creator: Kauf, Winterpause" : "Creator: Kauf", sell: "Creator: Verkauf" }, 30));
    sig.push(...grouped(s.creators || [], { mention: 3 }, { mention: "Creator: erwähnt" }, 6)); // oft erwähnt ist noch kein Tipp
    const myTips = freshTips.filter((t) => t.name === p.name);
    sig.push(...grouped(myTips.map((t) => ({ kind: t.kind, source: "Tipp", title: t.source, url: t.url || "" })),
      { buy: 15, sell: -15 }, { buy: "Tipp: Kauf", sell: "Tipp: Verkauf" }, 30));
    if (phase) sig.push(phase);

    const score = sig.reduce((a, x) => a + x.pts, 0);
    // Kaufempfehlungen wählt buyPicks() in kader.js aus, weil dafür Kader und Geld nötig sind
    const bigboy = isBigboy(p);
    const rec = p.own ? (score <= SELL_AT && !bigboy ? "Verkaufen" : "Halten") : null; // Wunsch des Nutzers: BIGBOYS immer behalten
    const advice = [...(s.creators || []), ...myTips], adviceOf = (kind) => advice.filter((x) => x.kind === kind);
    const buyTips = adviceOf("buy").length;
    const tippedBy = buyTips > adviceOf("sell").length ? adviceOf("buy") : []; // widersprechen sich die Tipps, zählt keiner als Empfehlung
    const bid = p.own ? null : bidPrice(p, daily, buyTips, estimated, learned);
    if (p.own) p.paid = paidFor(market, results, p);
    return { ...p, daily, estimated, curve, score, rec, bid, bigboy, tippedBy, signals: sig.filter((x) => x.pts !== 0) };
  });
}

if (typeof module !== "undefined") module.exports = { scorePlayers, phaseSignal, bidPrice, isBigboy, mvCurve, mvHistory, clubsByName, teamOf, realMv, bidResults, learnPremium };
