/**
 * Parse X-Plane 12 pilot logbook (type 2 lines).
 * Date: YYMMDD. Airports: OACI, FAA, custom scenery IDs, etc.
 */
const LINE_RE =
  /^2\s+(\d{6})\s+(\S+)\s+(\S+)\s+([012])\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+(\S+)\s*(.*)$/;

const CHART_COLORS = {
  legsChange: "#6b9bd1",
  legsSame: "#4a5568",
  cond0: "#6b7280",
  cond1: "#34d399",
  cond2: "#a78bfa",
  month: "#7eb0e8",
};

function parseLogbook(text) {
  const lines = text.split(/\r?\n/);
  const entries = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t || t === "I" || t === "99" || /^1\s+Version/i.test(t)) continue;
    const m = t.match(LINE_RE);
    if (!m) continue;
    const [
      ,
      dateRaw,
      dep,
      arr,
      condStr,
      totalS,
      flightS,
      nightS,
      instS,
      tail,
      model,
    ] = m;
    entries.push({
      dateRaw,
      dep,
      arr,
      condition: parseInt(condStr, 10),
      total: parseFloat(totalS) || 0,
      flight: parseFloat(flightS) || 0,
      night: parseFloat(nightS) || 0,
      instrument: parseFloat(instS) || 0,
      tail: tail.trim(),
      model: (model || "").trim() || "—",
    });
  }
  return entries;
}

function yearFromYYMMDD(dateRaw) {
  const yy = parseInt(dateRaw.slice(0, 2), 10);
  return yy >= 70 ? 1900 + yy : 2000 + yy;
}

function formatDateYYMMDD(raw) {
  if (!raw || raw.length !== 6) return raw;
  const mm = raw.slice(2, 4);
  const dd = raw.slice(4, 6);
  const year = yearFromYYMMDD(raw);
  return `${dd}/${mm}/${year}`;
}

/** Affichage court jj/mm/aaaa depuis un objet Date (minuit local). */
function formatDateFromDate(d) {
  const yy = d.getFullYear() % 100;
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return formatDateYYMMDD(String(yy).padStart(2, "0") + mm + dd);
}

function monthSortKey(dateRaw) {
  const y = yearFromYYMMDD(dateRaw);
  const mm = dateRaw.slice(2, 4);
  return `${y}-${mm}`;
}

function monthLabel(dateRaw) {
  const y = yearFromYYMMDD(dateRaw);
  const mm = dateRaw.slice(2, 4);
  return `${mm}/${y}`;
}

function hoursStr(h) {
  return h.toFixed(1);
}

/** Date locale du navigateur → chaîne YYMMDD comme dans le carnet X-Plane */
function toYYMMDD(d) {
  const yy = d.getFullYear() % 100;
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return String(yy).padStart(2, "0") + mm + dd;
}

function todayYYMMDD() {
  return toYYMMDD(new Date());
}

function yesterdayYYMMDD() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return toYYMMDD(d);
}

/** Minuit local pour comparaisons « 7 derniers jours » */
function dateFromRawMidnight(raw) {
  const yy = parseInt(raw.slice(0, 2), 10);
  const y = yy >= 70 ? 1900 + yy : 2000 + yy;
  const m = parseInt(raw.slice(2, 4), 10) - 1;
  const day = parseInt(raw.slice(4, 6), 10);
  return new Date(y, m, day, 0, 0, 0, 0);
}

function formatLongDate(d) {
  return d.toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** Date limite « il y a deux mois » à partir de la fin du carnet (référence dateMax). */
function twoMonthsBeforeFromRaw(dateRaw) {
  const d = dateFromRawMidnight(dateRaw);
  const t = new Date(d.getTime());
  t.setMonth(t.getMonth() - 2);
  t.setHours(0, 0, 0, 0);
  return t;
}

function topNWithPercent(items, n, totalWeight) {
  const sorted = [...items].sort((a, b) => b.count - a.count);
  const top = sorted.slice(0, n);
  const topSum = top.reduce((s, x) => s + x.count, 0);
  const pct = totalWeight > 0 ? (topSum / totalWeight) * 100 : 0;
  return { top, pct, topSum };
}

function computeStats(entries) {
  if (!entries.length) {
    return null;
  }

  let totalBlock = 0;
  let totalFlight = 0;
  let totalNight = 0;
  let totalInst = 0;

  const airportCounts = new Map();
  const aircraftCounts = new Map();
  const aircraftKey = (e) => `${e.tail}\t${e.model}`;

  let realFlights = 0;
  let groundLocal = 0;

  const firstSeenTail = new Map();
  const conditionCount = { 0: 0, 1: 0, 2: 0 };

  const routeCounts = new Map();
  const modelEntries = new Map();
  const modelBlock = new Map();
  const modelFlight = new Map();
  const aircraftHours = new Map();
  const monthAgg = new Map();
  const entriesPerDay = new Map();

  let longestLegFlight = 0;
  let longestLegLabel = "—";

  const todayRaw = todayYYMMDD();
  const yesterdayRaw = yesterdayYYMMDD();
  const now = new Date();
  const startRolling7 = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 6,
    0,
    0,
    0,
    0,
  );
  const todayMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    0,
    0,
    0,
    0,
  );

  let todayEntries = 0;
  let todayBlock = 0;
  let todayFlight = 0;
  let todayNight = 0;
  let todayInst = 0;
  let todayMoves = 0;

  let yesterdayEntries = 0;
  let yesterdayBlock = 0;

  let last7Entries = 0;
  let last7Block = 0;
  let last7Flight = 0;
  let last7Moves = 0;

  for (const e of entries) {
    totalBlock += e.total;
    totalFlight += e.flight;
    totalNight += e.night;
    totalInst += e.instrument;

    airportCounts.set(e.dep, (airportCounts.get(e.dep) || 0) + 1);
    airportCounts.set(e.arr, (airportCounts.get(e.arr) || 0) + 1);

    const ak = aircraftKey(e);
    aircraftCounts.set(ak, (aircraftCounts.get(ak) || 0) + 1);

    if (!aircraftHours.has(ak)) {
      aircraftHours.set(ak, { block: 0, flight: 0 });
    }
    const ah = aircraftHours.get(ak);
    ah.block += e.total;
    ah.flight += e.flight;

    if (e.dep !== e.arr) {
      realFlights += 1;
      const rk = `${e.dep} → ${e.arr}`;
      routeCounts.set(rk, (routeCounts.get(rk) || 0) + 1);
      if (e.flight > longestLegFlight) {
        longestLegFlight = e.flight;
        longestLegLabel = rk;
      }
    } else {
      groundLocal += 1;
    }

    const prevFirst = firstSeenTail.get(ak);
    if (prevFirst == null || e.dateRaw < prevFirst) {
      firstSeenTail.set(ak, e.dateRaw);
    }

    if (conditionCount[e.condition] != null) {
      conditionCount[e.condition] += 1;
    }

    modelEntries.set(e.model, (modelEntries.get(e.model) || 0) + 1);
    modelBlock.set(e.model, (modelBlock.get(e.model) || 0) + e.total);
    modelFlight.set(e.model, (modelFlight.get(e.model) || 0) + e.flight);

    const mk = monthSortKey(e.dateRaw);
    if (!monthAgg.has(mk)) {
      monthAgg.set(mk, {
        sortKey: mk,
        label: monthLabel(e.dateRaw),
        entries: 0,
        block: 0,
        flight: 0,
      });
    }
    const mo = monthAgg.get(mk);
    mo.entries += 1;
    mo.block += e.total;
    mo.flight += e.flight;

    entriesPerDay.set(e.dateRaw, (entriesPerDay.get(e.dateRaw) || 0) + 1);

    if (e.dateRaw === todayRaw) {
      todayEntries += 1;
      todayBlock += e.total;
      todayFlight += e.flight;
      todayNight += e.night;
      todayInst += e.instrument;
      if (e.dep !== e.arr) todayMoves += 1;
    }
    if (e.dateRaw === yesterdayRaw) {
      yesterdayEntries += 1;
      yesterdayBlock += e.total;
    }

    const dayD = dateFromRawMidnight(e.dateRaw);
    if (dayD >= startRolling7 && dayD <= todayMidnight) {
      last7Entries += 1;
      last7Block += e.total;
      last7Flight += e.flight;
      if (e.dep !== e.arr) last7Moves += 1;
    }
  }

  const entryCount = entries.length;
  const airportList = [...airportCounts.entries()]
    .map(([code, count]) => ({ code, count }))
    .sort((a, b) => a.code.localeCompare(b.code));

  const airportOccurrences = airportList.reduce((s, x) => s + x.count, 0);
  const airportTop = topNWithPercent(airportList, 5, airportOccurrences);

  const aircraftList = [...aircraftCounts.entries()].map(([key, count]) => {
    const [tail, model] = key.split("\t");
    const hrs = aircraftHours.get(key) || { block: 0, flight: 0 };
    return {
      tail,
      model,
      count,
      firstDate: firstSeenTail.get(key),
      block: hrs.block,
      flight: hrs.flight,
    };
  });
  aircraftList.sort((a, b) => a.tail.localeCompare(b.tail));

  const aircraftByFlightHours = [...aircraftList].sort(
    (a, b) => b.flight - a.flight,
  );

  const aircraftForTop = aircraftList.map((x) => ({
    label: `${x.model} (${x.tail})`,
    count: x.count,
  }));
  const aircraftOccSum = aircraftList.reduce((s, x) => s + x.count, 0);
  const aircraftTop = topNWithPercent(aircraftForTop, 5, aircraftOccSum);

  const dates = entries.map((e) => e.dateRaw).sort();
  const dateMin = dates[0];
  const dateMax = dates[dates.length - 1];

  const newAircraftSince = twoMonthsBeforeFromRaw(dateMax);
  const newAircraft = [...aircraftList]
    .filter(
      (a) => dateFromRawMidnight(a.firstDate) >= newAircraftSince,
    )
    .sort((a, b) => {
      const byDate = b.firstDate.localeCompare(a.firstDate);
      if (byDate !== 0) return byDate;
      return a.tail.localeCompare(b.tail);
    });

  const uniqueDays = entriesPerDay.size;
  let busiestDayRaw = dateMin;
  let busiestDayCount = 0;
  for (const [d, c] of entriesPerDay) {
    if (c > busiestDayCount) {
      busiestDayCount = c;
      busiestDayRaw = d;
    }
  }

  const avgEntriesPerActiveDay =
    uniqueDays > 0 ? entryCount / uniqueDays : 0;
  const avgBlockPerEntry = entryCount > 0 ? totalBlock / entryCount : 0;
  const avgFlightPerMove =
    realFlights > 0
      ? entries
          .filter((e) => e.dep !== e.arr)
          .reduce((s, e) => s + e.flight, 0) / realFlights
      : 0;

  const pctNightOfFlight =
    totalFlight > 0 ? (totalNight / totalFlight) * 100 : 0;
  const pctInstOfFlight =
    totalFlight > 0 ? (totalInst / totalFlight) * 100 : 0;

  const hubCode = airportTop.top[0]?.code || "—";
  const hubCount = airportTop.top[0]?.count || 0;

  const routeList = [...routeCounts.entries()]
    .map(([route, count]) => ({ route, count }))
    .sort((a, b) => b.count - a.count);

  const modelList = [...modelEntries.keys()].map((model) => ({
    model,
    entries: modelEntries.get(model),
    block: modelBlock.get(model) || 0,
    flight: modelFlight.get(model) || 0,
  }));
  modelList.sort((a, b) => b.block - a.block);

  const monthlyList = [...monthAgg.values()].sort((a, b) =>
    a.sortKey.localeCompare(b.sortKey),
  );

  return {
    entryCount,
    totalBlock,
    totalFlight,
    totalNight,
    totalInst,
    airportList,
    airportTop,
    airportOccurrences,
    aircraftList,
    aircraftTop,
    aircraftByFlightHours,
    realFlights,
    groundLocal,
    pctReal: entryCount > 0 ? (realFlights / entryCount) * 100 : 0,
    dateMin,
    dateMax,
    newAircraft,
    newAircraftSince,
    conditionCount,
    routeList,
    modelList,
    monthlyList,
    uniqueDays,
    busiestDayRaw,
    busiestDayCount,
    avgEntriesPerActiveDay,
    avgBlockPerEntry,
    avgFlightPerMove,
    pctNightOfFlight,
    pctInstOfFlight,
    hubCode,
    hubCount,
    longestLegFlight,
    longestLegLabel,

    todayRaw,
    refDateLabel: formatLongDate(now),
    todayEntries,
    todayBlock,
    todayFlight,
    todayNight,
    todayInst,
    todayMoves,
    yesterdayEntries,
    yesterdayBlock,
    last7Entries,
    last7Block,
    last7Flight,
    last7Moves,
  };
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function conicGradientFromParts(parts) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  let from = 0;
  const segs = [];
  for (const p of parts) {
    const pct = (p.value / total) * 100;
    if (pct <= 0) continue;
    segs.push(`${p.color} ${from}% ${from + pct}%`);
    from += pct;
  }
  if (!segs.length) return "conic-gradient(#333 0% 100%)";
  return `conic-gradient(${segs.join(", ")})`;
}

function renderDonut(container, parts) {
  container.innerHTML = "";
  const ring = document.createElement("div");
  ring.className = "donut-ring donut-ring--enter";
  ring.style.background = conicGradientFromParts(parts);
  ring.setAttribute("role", "img");
  ring.setAttribute(
    "aria-label",
    parts.map((p) => `${p.label} ${p.value}`).join(", "),
  );
  container.appendChild(ring);
}

function renderLegend(ul, parts, totalForPct) {
  ul.innerHTML = "";
  const total = totalForPct || parts.reduce((s, p) => s + p.value, 0) || 1;
  let idx = 0;
  for (const p of parts) {
    if (p.value <= 0) continue;
    const li = document.createElement("li");
    li.className = "chart-legend-item chart-legend-item--enter";
    li.style.setProperty("--enter-delay", `${0.12 + idx * 0.07}s`);
    idx += 1;
    const sw = el("span", "legend-swatch");
    sw.style.background = p.color;
    li.appendChild(sw);
    const pct = ((p.value / total) * 100).toFixed(1);
    li.appendChild(
      el("span", "legend-text", `${p.label} — ${p.value} (${pct} %)`),
    );
    ul.appendChild(li);
  }
}

function renderHoursBars(container, stats) {
  container.innerHTML = "";
  const data = [
    { label: "Bloc (total)", v: stats.totalBlock, c: "#6b9bd1" },
    { label: "Vol", v: stats.totalFlight, c: "#5eead4" },
    { label: "Nuit", v: stats.totalNight, c: "#c4b5fd" },
    { label: "Instruments", v: stats.totalInst, c: "#fcd34d" },
  ];
  const max = Math.max(...data.map((d) => d.v), 0.01);
  const wrap = el("div", "hours-bars");
  for (const d of data) {
    const row = el("div", "hours-row");
    row.appendChild(el("span", "hours-label", d.label));
    const track = el("div", "hours-track");
    const fill = el("div", "hours-fill");
    fill.style.background = d.c;
    const pct = (d.v / max) * 100;
    fill.dataset.pct = String(pct);
    fill.style.width = "0%";
    track.appendChild(fill);
    row.appendChild(track);
    row.appendChild(el("span", "hours-val", `${hoursStr(d.v)} h`));
    wrap.appendChild(row);
  }
  container.appendChild(wrap);
}

function renderMonthlyBars(container, stats) {
  container.innerHTML = "";
  const list = stats.monthlyList;
  if (!list.length) return;
  const max = Math.max(...list.map((m) => m.block), 0.01);
  const wrap = el("div", "monthly-bars");
  for (const m of list) {
    const row = el("div", "monthly-row");
    row.appendChild(el("span", "monthly-label", m.label));
    const track = el("div", "monthly-track");
    const fill = el("div", "monthly-fill");
    const pct = (m.block / max) * 100;
    fill.dataset.pct = String(pct);
    fill.style.width = "0%";
    track.appendChild(fill);
    row.appendChild(track);
    row.appendChild(
      el("span", "monthly-meta", `${hoursStr(m.block)} h · ${m.entries} entr.`),
    );
    wrap.appendChild(row);
  }
  container.appendChild(wrap);
}

function renderCharts(stats) {
  const totalEntries = stats.entryCount;

  renderHoursBars(document.getElementById("chart-hours"), stats);

  const legsParts = [
    {
      label: "Changement d’aéroport",
      value: stats.realFlights,
      color: CHART_COLORS.legsChange,
    },
    {
      label: "Même aéroport",
      value: stats.groundLocal,
      color: CHART_COLORS.legsSame,
    },
  ];
  renderDonut(document.getElementById("chart-legs"), legsParts);
  renderLegend(document.getElementById("legend-legs"), legsParts, totalEntries);

  const cond = stats.conditionCount;
  const condParts = [
    { label: "0 — sol / démarrage", value: cond[0], color: CHART_COLORS.cond0 },
    { label: "1 — décollage", value: cond[1], color: CHART_COLORS.cond1 },
    { label: "2 — vol spécifique", value: cond[2], color: CHART_COLORS.cond2 },
  ];
  renderDonut(document.getElementById("chart-conditions"), condParts);
  renderLegend(
    document.getElementById("legend-conditions"),
    condParts,
    totalEntries,
  );

  renderMonthlyBars(document.getElementById("chart-monthly"), stats);

  document.querySelectorAll(".charts-grid .chart-card").forEach((el, i) => {
    el.classList.add("chart-card--enter");
    el.style.setProperty("--enter-delay", `${0.08 + i * 0.065}s`);
  });
}

function renderBarList(container, topData, totalEntriesForLabel) {
  container.innerHTML = "";
  const rows = topData.top || [];
  if (!rows.length) return;
  const max = Math.max(...rows.map((x) => x.count), 1);
  for (const row of rows) {
    const label =
      row.code != null ? row.code : row.label != null ? row.label : String(row);
    const count = row.count;
    const pctRow =
      totalEntriesForLabel > 0 ? (count / totalEntriesForLabel) * 100 : 0;
    const li = document.createElement("li");
    li.appendChild(el("span", null, label));
    const meta = el("span", "meta", `${count} · ${pctRow.toFixed(1)} %`);
    li.appendChild(meta);
    const track = el("div", "bar-track");
    const fill = el("div", "bar-fill");
    const pct = (count / max) * 100;
    fill.dataset.pct = String(pct);
    fill.style.width = "0%";
    track.appendChild(fill);
    li.appendChild(track);
    container.appendChild(li);
  }
}

function renderAirportChips(stats, filterText) {
  const wrap = document.getElementById("airports-chips");
  wrap.innerHTML = "";
  const q = (filterText || "").trim().toLowerCase();
  let shown = 0;
  for (const a of stats.airportList) {
    if (q && !a.code.toLowerCase().includes(q)) continue;
    const chip = el("span", "tag", `${a.code} (${a.count})`);
    chip.dataset.code = a.code;
    wrap.appendChild(chip);
    shown += 1;
  }
  if (shown === 0) {
    wrap.appendChild(el("p", "muted-note", "Aucun terrain ne correspond au filtre."));
  }
}

function renderTodayGrid(stats) {
  const grid = document.getElementById("grid-today");
  const explain = document.getElementById("today-explain");
  grid.innerHTML = "";
  explain.textContent =
    `Comparaison avec la date du navigateur : ${stats.refDateLabel}. ` +
    `Le carnet X-Plane 12 utilise le même format de date (YYMMDD) ; si vous n’avez pas enregistré de session « aujourd’hui » dans le simulateur, les totaux ci-dessous restent à zéro.`;

  const cards = [
    ["Entrées aujourd’hui", String(stats.todayEntries)],
    ["Temps bloc aujourd’hui", `${hoursStr(stats.todayBlock)} h`],
    ["Temps de vol aujourd’hui", `${hoursStr(stats.todayFlight)} h`],
    ["Déplacements (départ ≠ arrivée) — aujourd’hui", String(stats.todayMoves)],
    [
      "Hier (jour précédent)",
      `${stats.yesterdayEntries} entrée(s) · ${hoursStr(stats.yesterdayBlock)} h bloc`,
    ],
    [
      "7 derniers jours (fenêtre glissante)",
      `${stats.last7Entries} entrées · ${hoursStr(stats.last7Block)} h bloc · ${hoursStr(stats.last7Flight)} h vol · ${stats.last7Moves} dépl.`,
    ],
  ];
  cards.forEach(([label, value], i) => {
    const card = el("div", "today-card stat-card--enter");
    card.style.setProperty("--enter-delay", `${i * 0.055}s`);
    if (stats.todayEntries > 0 && i < 4) {
      card.classList.add("today-card--pulse");
    }
    card.appendChild(el("div", "label", label));
    card.appendChild(el("div", "value", value));
    grid.appendChild(card);
  });
}

function animateBarWidths(root) {
  const sel =
    "[data-pct].bar-fill, [data-pct].hours-fill, [data-pct].monthly-fill";
  const fills = root.querySelectorAll(sel);
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)")
    .matches;
  if (reduced) {
    fills.forEach((f) => {
      const p = f.dataset.pct;
      if (p != null) f.style.width = `${p}%`;
    });
    return;
  }
  fills.forEach((f) => {
    f.style.width = "0%";
  });
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      fills.forEach((f) => {
        const p = f.dataset.pct;
        if (p != null) f.style.width = `${p}%`;
      });
    });
  });
}

function applyAircraftFilter() {
  const pack = window.__lastStats;
  if (!pack?.stats) return;
  const q = (
    document.getElementById("aircraft-filter")?.value || ""
  ).trim().toLowerCase();
  const tbody = document.querySelector("#table-aircraft tbody");
  for (const tr of tbody.querySelectorAll("tr")) {
    const hay = tr.dataset.search || "";
    tr.classList.toggle("row-hidden", q !== "" && !hay.includes(q));
  }
}

function renderResults(stats, fileLabel) {
  const results = document.getElementById("results");
  results.classList.remove("hidden");
  results.classList.add("results--visible");

  document.getElementById("summary-file").textContent = fileLabel || "—";

  const totalEntries = stats.entryCount;
  const tag = document.getElementById("results-tagline");
  tag.textContent = `${totalEntries} entrées · ${stats.airportList.length} terrains distincts · ${stats.aircraftList.length} appareils (immat. + modèle) · ${stats.uniqueDays} jour${stats.uniqueDays > 1 ? "s" : ""} d’activité · ${stats.routeList.length} itinéraires distincts (départ ≠ arrivée)`;

  document.getElementById("airport-count-label").textContent =
    `${stats.airportList.length} terrain${stats.airportList.length > 1 ? "s" : ""}`;

  renderTodayGrid(stats);

  const grid = document.getElementById("grid-stats");
  grid.innerHTML = "";
  const cards = [
    ["Entrées analysées", String(stats.entryCount)],
    ["Temps total (bloc)", `${hoursStr(stats.totalBlock)} h`],
    ["Temps de vol", `${hoursStr(stats.totalFlight)} h`],
    ["De nuit", `${hoursStr(stats.totalNight)} h`],
    ["Aux instruments", `${hoursStr(stats.totalInst)} h`],
    [
      "Période (fichier)",
      `${formatDateYYMMDD(stats.dateMin)} → ${formatDateYYMMDD(stats.dateMax)}`,
    ],
  ];
  cards.forEach(([label, value], i) => {
    const card = el("div", "stat-card stat-card--enter");
    card.style.setProperty("--enter-delay", `${0.02 + i * 0.045}s`);
    card.appendChild(el("div", "label", label));
    card.appendChild(el("div", "value", value));
    grid.appendChild(card);
  });

  const realCard = el("div", "stat-card stat-card--wide stat-card--enter");
  realCard.style.setProperty("--enter-delay", `${0.02 + cards.length * 0.045}s`);
  realCard.appendChild(el("div", "label", "Vols avec changement d’aéroport"));
  realCard.appendChild(
    el(
      "div",
      "value",
      `${stats.realFlights} (${stats.pctReal.toFixed(1)} %)`,
    ),
  );
  const sub = el(
    "div",
    "label",
    `Même aéroport (local / au sol) : ${stats.groundLocal}`,
  );
  sub.style.marginTop = "0.5rem";
  realCard.appendChild(sub);
  grid.appendChild(realCard);

  const cond = stats.conditionCount;
  const condCard = el("div", "stat-card stat-card--wide stat-card--enter");
  condCard.style.setProperty(
    "--enter-delay",
    `${0.02 + (cards.length + 1) * 0.045}s`,
  );
  condCard.appendChild(el("div", "label", "Condition X-Plane 12 (0 / 1 / 2)"));
  const c0 =
    totalEntries > 0 ? ((cond[0] / totalEntries) * 100).toFixed(1) : "0";
  const c1 =
    totalEntries > 0 ? ((cond[1] / totalEntries) * 100).toFixed(1) : "0";
  const c2 =
    totalEntries > 0 ? ((cond[2] / totalEntries) * 100).toFixed(1) : "0";
  condCard.appendChild(
    el(
      "div",
      "value",
      `0: ${cond[0]} (${c0} %) · 1: ${cond[1]} (${c1} %) · 2: ${cond[2]} (${c2} %)`,
    ),
  );
  const condHint = el(
    "div",
    "label",
    "Codes tels qu’enregistrés par le simulateur dans le carnet.",
  );
  condHint.style.marginTop = "0.5rem";
  condCard.appendChild(condHint);
  grid.appendChild(condCard);

  const hubCard = el("div", "stat-card stat-card--wide stat-card--enter");
  hubCard.style.setProperty(
    "--enter-delay",
    `${0.02 + (cards.length + 2) * 0.045}s`,
  );
  hubCard.appendChild(el("div", "label", "Terrain le plus « actif » (occurrences)"));
  hubCard.appendChild(
    el(
      "div",
      "value",
      `${stats.hubCode} — ${stats.hubCount} passages (départ + arrivée)`,
    ),
  );
  grid.appendChild(hubCard);

  const insights = document.getElementById("grid-insights");
  insights.innerHTML = "";
  const insightCards = [
    [
      "Jours avec au moins une entrée",
      String(stats.uniqueDays),
    ],
    [
      "Moyenne entrées / jour actif",
      stats.avgEntriesPerActiveDay.toFixed(1),
    ],
    [
      "Bloc moyen par entrée",
      `${hoursStr(stats.avgBlockPerEntry)} h`,
    ],
    [
      "Vol moyen (lignes départ ≠ arrivée)",
      `${hoursStr(stats.avgFlightPerMove)} h`,
    ],
    [
      "Nuit / temps de vol (cumuls)",
      `${stats.pctNightOfFlight.toFixed(1)} %`,
    ],
    [
      "Instruments / temps de vol (cumuls)",
      `${stats.pctInstOfFlight.toFixed(1)} %`,
    ],
    [
      "Journée la plus chargée",
      `${formatDateYYMMDD(stats.busiestDayRaw)} (${stats.busiestDayCount} entrées)`,
    ],
    [
      "Plus long segment (temps vol)",
      stats.longestLegFlight > 0
        ? `${hoursStr(stats.longestLegFlight)} h — ${stats.longestLegLabel}`
        : "—",
    ],
  ];
  insightCards.forEach(([label, value], i) => {
    const card = el("div", "stat-card stat-card--insight stat-card--enter");
    card.style.setProperty("--enter-delay", `${0.04 + i * 0.04}s`);
    card.appendChild(el("div", "label", label));
    card.appendChild(el("div", "value", value));
    insights.appendChild(card);
  });

  renderCharts(stats);

  document.getElementById("top5-airports-pct").textContent =
    `Les 5 terrains les plus fréquents représentent ${stats.airportTop.pct.toFixed(1)} % de toutes les occurrences (départ + arrivée).`;
  renderBarList(
    document.getElementById("list-airports-top"),
    {
      top: stats.airportTop.top.map((x) => ({ code: x.code, count: x.count })),
    },
    stats.airportOccurrences,
  );

  document.getElementById("top5-aircraft-pct").textContent =
    `Les 5 appareils les plus présents représentent ${stats.aircraftTop.pct.toFixed(1)} % des entrées.`;
  renderBarList(
    document.getElementById("list-aircraft-top"),
    stats.aircraftTop,
    stats.entryCount,
  );

  animateBarWidths(results);

  document.getElementById("airport-filter").value = "";
  renderAirportChips(stats, "");

  const tbodyRoutes = document.querySelector("#table-routes tbody");
  tbodyRoutes.innerHTML = "";
  const topRoutes = stats.routeList.slice(0, 15);
  topRoutes.forEach((r, i) => {
    const tr = document.createElement("tr");
    tr.appendChild(el("td", null, String(i + 1)));
    tr.appendChild(el("td", "mono-cell", r.route));
    tr.appendChild(el("td", null, String(r.count)));
    tbodyRoutes.appendChild(tr);
  });
  if (!topRoutes.length) {
    const tr = document.createElement("tr");
    const td = el("td", "muted-cell", "Aucun itinéraire (toutes les entrées sont au même terrain).");
    td.colSpan = 3;
    tr.appendChild(td);
    tbodyRoutes.appendChild(tr);
  }

  const tbodyModels = document.querySelector("#table-models tbody");
  tbodyModels.innerHTML = "";
  for (const m of stats.modelList.slice(0, 25)) {
    const tr = document.createElement("tr");
    tr.appendChild(el("td", null, m.model));
    tr.appendChild(el("td", null, String(m.entries)));
    tr.appendChild(el("td", "mono-cell", hoursStr(m.block)));
    tr.appendChild(el("td", "mono-cell", hoursStr(m.flight)));
    tbodyModels.appendChild(tr);
  }

  const tbodyAH = document.querySelector("#table-aircraft-hours tbody");
  tbodyAH.innerHTML = "";
  for (const a of stats.aircraftByFlightHours) {
    const tr = document.createElement("tr");
    tr.appendChild(el("td", null, a.tail));
    tr.appendChild(el("td", null, a.model));
    tr.appendChild(el("td", null, String(a.count)));
    tr.appendChild(el("td", "mono-cell", hoursStr(a.block)));
    tr.appendChild(el("td", "mono-cell", hoursStr(a.flight)));
    tr.appendChild(el("td", null, formatDateYYMMDD(a.firstDate)));
    tbodyAH.appendChild(tr);
  }

  const tbody = document.querySelector("#table-aircraft tbody");
  tbody.innerHTML = "";
  document.getElementById("aircraft-filter").value = "";
  for (const a of stats.aircraftList) {
    const tr = document.createElement("tr");
    const search = `${a.tail} ${a.model}`.toLowerCase();
    tr.dataset.search = search;
    tr.appendChild(el("td", null, a.tail));
    tr.appendChild(el("td", null, a.model));
    tr.appendChild(el("td", null, String(a.count)));
    tr.appendChild(el("td", null, formatDateYYMMDD(a.firstDate)));
    tbody.appendChild(tr);
  }

  const newWrap = document.getElementById("new-aircraft");
  newWrap.innerHTML = "";
  if (stats.newAircraft.length === 0) {
    newWrap.appendChild(
      el(
        "p",
        "muted-note",
        `Aucun appareil dont la première apparition remonte à moins de deux mois avant la fin du carnet (${formatDateYYMMDD(stats.dateMax)}).`,
      ),
    );
  } else {
    const p = el("p", "muted-note");
    p.textContent =
      `Première apparition entre le ${formatDateFromDate(stats.newAircraftSince)} et le ${formatDateYYMMDD(stats.dateMax)} (fenêtre glissante de deux mois) : `;
    newWrap.appendChild(p);
    const chips = el("div", "chips");
    for (const a of stats.newAircraft) {
      chips.appendChild(el("span", "tag tag--accent", `${a.model} — ${a.tail}`));
    }
    newWrap.appendChild(chips);
  }

  window.__lastStats = { stats, fileLabel };

  document.getElementById("btn-csv").disabled = false;

  requestAnimationFrame(() => {
    results.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

function buildCsvAircraftSummary(stats) {
  const header = ["immatriculation", "modele", "entrees", "bloc_h", "vol_h", "premiere_vue"];
  const lines = [header.join(";")];
  for (const a of stats.aircraftByFlightHours) {
    lines.push(
      [
        a.tail,
        `"${String(a.model).replace(/"/g, '""')}"`,
        a.count,
        hoursStr(a.block),
        hoursStr(a.flight),
        formatDateYYMMDD(a.firstDate),
      ].join(";"),
    );
  }
  return lines.join("\n");
}

function downloadCsv(content, filename) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function pdfEnsureSpace(doc, y, need, margin, pageH) {
  if (y + need > pageH - 16) {
    doc.addPage();
    return margin;
  }
  return y;
}

function pdfDrawFooter(doc, margin, pageW) {
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(130, 135, 150);
    doc.text("vol · Carnet X-Plane 12 · document généré localement", margin, 287);
    doc.text(`Page ${i} / ${n}`, pageW - margin, 287, { align: "right" });
  }
}

function buildPdf(stats, fileLabel) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const margin = 16;
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const colW = pageW - 2 * margin;
  const lineH = 5.2;
  let y = margin;

  const navy = [22, 28, 38];
  const accent = [62, 120, 168];
  const textMuted = [95, 100, 112];

  doc.setFillColor(...navy);
  doc.rect(0, 0, pageW, 38, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.text("vol", margin, 18);
  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text("Récapitulatif du carnet de pilote — X-Plane 12", margin, 26);
  doc.setFontSize(8.5);
  doc.setTextColor(200, 205, 220);
  const gen = new Date().toLocaleString("fr-FR", {
    dateStyle: "long",
    timeStyle: "short",
  });
  doc.text(`Généré le ${gen}`, margin, 33);
  y = 46;

  doc.setTextColor(...textMuted);
  doc.setFontSize(9);
  doc.text(`Fichier source : ${fileLabel || "—"}`, margin, y);
  y += 10;

  doc.setDrawColor(220, 225, 232);
  doc.setLineWidth(0.35);
  doc.line(margin, y, pageW - margin, y);
  y += 8;

  const c = stats.conditionCount;
  const rows = [
    ["Entrées", String(stats.entryCount)],
    ["Temps bloc", `${hoursStr(stats.totalBlock)} h`],
    ["Temps vol", `${hoursStr(stats.totalFlight)} h`],
    ["Nuit", `${hoursStr(stats.totalNight)} h`],
    ["Instruments", `${hoursStr(stats.totalInst)} h`],
    [
      "Période",
      `${formatDateYYMMDD(stats.dateMin)} → ${formatDateYYMMDD(stats.dateMax)}`,
    ],
    ["Jours d’activité", String(stats.uniqueDays)],
    ["Vols départ ≠ arrivée", `${stats.realFlights} (${stats.pctReal.toFixed(1)} %)`],
    ["Même aéroport", String(stats.groundLocal)],
    ["Condition 0 / 1 / 2", `${c[0]} / ${c[1]} / ${c[2]}`],
    ["Hub (occurrences)", `${stats.hubCode} (${stats.hubCount})`],
    ["Nuit / vol (ratio)", `${stats.pctNightOfFlight.toFixed(1)} %`],
    ["IFR / vol (ratio)", `${stats.pctInstOfFlight.toFixed(1)} %`],
    ["Plus long segment (vol)", `${hoursStr(stats.longestLegFlight)} h`],
    ["Part top 5 terrains", `${stats.airportTop.pct.toFixed(1)} %`],
    ["Part top 5 appareils", `${stats.aircraftTop.pct.toFixed(1)} %`],
    ["Terrains distincts", String(stats.airportList.length)],
    ["Appareils (immat. + modèle)", String(stats.aircraftList.length)],
    [
      "Aujourd’hui (navigateur)",
      `${stats.todayEntries} entr. · ${hoursStr(stats.todayBlock)} h bloc`,
    ],
    ["Hier", `${stats.yesterdayEntries} entr. · ${hoursStr(stats.yesterdayBlock)} h bloc`],
    [
      "7 derniers jours",
      `${stats.last7Entries} entr. · ${hoursStr(stats.last7Block)} h bloc`,
    ],
  ];

  doc.setFillColor(245, 247, 250);
  doc.roundedRect(margin, y - 3, colW, 9, 1.2, 1.2, "F");
  doc.setTextColor(...navy);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("Synthèse", margin + 3, y + 3);
  y += 12;

  const labelW = 72;
  const valW = colW - labelW - 6;
  rows.forEach(([label, val], idx) => {
    y = pdfEnsureSpace(doc, y, lineH + 1, margin, pageH);
    if (idx % 2 === 0) {
      doc.setFillColor(252, 253, 255);
      doc.rect(margin, y - 3.5, colW, lineH + 1.2, "F");
    }
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...textMuted);
    doc.text(label, margin + 2, y);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(...navy);
    const vlines = doc.splitTextToSize(String(val), valW);
    doc.text(vlines, margin + labelW, y);
    y += Math.max(lineH, vlines.length * 4.2) + 0.5;
  });

  y += 6;
  y = pdfEnsureSpace(doc, y, 24, margin, pageH);
  doc.setFillColor(245, 247, 250);
  doc.roundedRect(margin, y - 3, colW, 9, 1.2, 1.2, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...navy);
  doc.text("Top 10 itinéraires (départ ≠ arrivée)", margin + 3, y + 3);
  y += 12;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  for (let i = 0; i < Math.min(10, stats.routeList.length); i++) {
    y = pdfEnsureSpace(doc, y, lineH, margin, pageH);
    const r = stats.routeList[i];
    doc.setTextColor(...accent);
    doc.text(String(i + 1), margin + 2, y);
    doc.setTextColor(...navy);
    doc.text(r.route, margin + 10, y);
    doc.setTextColor(...textMuted);
    doc.text(String(r.count), pageW - margin - 2, y, { align: "right" });
    y += lineH - 0.5;
  }

  y += 6;
  y = pdfEnsureSpace(doc, y, 40, margin, pageH);
  doc.setFillColor(245, 247, 250);
  doc.roundedRect(margin, y - 3, colW, 9, 1.2, 1.2, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...navy);
  doc.text("Top 5 terrains", margin + 3, y + 3);
  y += 12;
  doc.setFontSize(8);
  for (const a of stats.airportTop.top) {
    y = pdfEnsureSpace(doc, y, lineH, margin, pageH);
    const pct =
      stats.airportOccurrences > 0
        ? ((a.count / stats.airportOccurrences) * 100).toFixed(1)
        : "0";
    doc.setTextColor(...navy);
    doc.text(a.code, margin + 2, y);
    doc.setTextColor(...textMuted);
    doc.text(`${a.count} passages (${pct} %)`, margin + 28, y);
    y += lineH - 0.5;
  }

  y += 6;
  y = pdfEnsureSpace(doc, y, 40, margin, pageH);
  doc.setFillColor(245, 247, 250);
  doc.roundedRect(margin, y - 3, colW, 9, 1.2, 1.2, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...navy);
  doc.text("Top 5 appareils", margin + 3, y + 3);
  y += 12;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  for (const a of stats.aircraftTop.top) {
    y = pdfEnsureSpace(doc, y, lineH + 2, margin, pageH);
    const pct =
      stats.entryCount > 0
        ? ((a.count / stats.entryCount) * 100).toFixed(1)
        : "0";
    const label = a.label.length > 72 ? a.label.slice(0, 69) + "…" : a.label;
    doc.setTextColor(...navy);
    const lines = doc.splitTextToSize(label, colW - 40);
    doc.text(lines, margin + 2, y);
    doc.setTextColor(...textMuted);
    doc.text(`${a.count} (${pct} %)`, pageW - margin - 2, y, { align: "right" });
    y += lines.length * 3.8 + 1;
  }

  pdfDrawFooter(doc, margin, pageW);
  doc.save(`recap-xplane12-logbook-${Date.now()}.pdf`);
}

function processFile(file) {
  const err = document.getElementById("error");
  err.classList.add("hidden");
  err.textContent = "";

  const reader = new FileReader();
  reader.onload = () => {
    try {
      const text = String(reader.result || "");
      const entries = parseLogbook(text);
      const stats = computeStats(entries);
      if (!stats) {
        err.textContent =
          "Aucune entrée reconnue. Vérifiez que le fichier provient du carnet X-Plane 12 (lignes type 2).";
        err.classList.remove("hidden");
        const res = document.getElementById("results");
        res.classList.add("hidden");
        res.classList.remove("results--visible");
        document.getElementById("btn-pdf").disabled = true;
        document.getElementById("btn-csv").disabled = true;
        return;
      }
      renderResults(stats, file.name);
      document.getElementById("btn-pdf").disabled = false;
      err.classList.add("hidden");
    } catch (e) {
      err.textContent = `Erreur de lecture : ${e.message}`;
      err.classList.remove("hidden");
      const res = document.getElementById("results");
      res.classList.add("hidden");
      res.classList.remove("results--visible");
      document.getElementById("btn-pdf").disabled = true;
      document.getElementById("btn-csv").disabled = true;
    }
  };
  reader.readAsText(file, "UTF-8");
}

function init() {
  const input = document.getElementById("file-input");
  const zone = document.getElementById("drop-zone");
  const btnPdf = document.getElementById("btn-pdf");
  const btnCsv = document.getElementById("btn-csv");
  const fileName = document.getElementById("file-name");
  const airportFilter = document.getElementById("airport-filter");

  zone.addEventListener("click", () => input.click());
  zone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      input.click();
    }
  });
  zone.addEventListener("dragover", (e) => {
    e.preventDefault();
    zone.classList.add("dragover");
  });
  zone.addEventListener("dragleave", () => zone.classList.remove("dragover"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("dragover");
    const f = e.dataTransfer.files[0];
    if (f) {
      fileName.textContent = f.name;
      processFile(f);
    }
  });

  input.addEventListener("change", () => {
    const f = input.files[0];
    if (f) {
      fileName.textContent = f.name;
      processFile(f);
    }
  });

  btnPdf.addEventListener("click", () => {
    const pack = window.__lastStats;
    if (pack && pack.stats) buildPdf(pack.stats, pack.fileLabel);
  });

  btnCsv.addEventListener("click", () => {
    const pack = window.__lastStats;
    if (!pack?.stats) return;
    const csv = buildCsvAircraftSummary(pack.stats);
    const base = (pack.fileLabel || "carnet").replace(/\.[^.]+$/, "");
    downloadCsv(csv, `${base}-vol-synthese-appareils.csv`);
  });

  airportFilter.addEventListener("input", () => {
    const pack = window.__lastStats;
    if (pack?.stats) renderAirportChips(pack.stats, airportFilter.value);
  });

  document.getElementById("aircraft-filter").addEventListener("input", applyAircraftFilter);
}

init();
