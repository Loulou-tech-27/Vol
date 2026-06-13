/**
 * Analyse heuristique des replays X-Plane 12 (.rep).
 * Format non documenté par Laminar — extraction par balayage des doubles (lon/lat) et lissage
 * léger, sans heuristique de « chaîne la plus longue » (trop instable en pratique).
 */
/** Octets du magic enregistré par X-Plane (ASCII « XPLANErp »). */
const MAGIC_BYTES = new Uint8Array([
  0x58, 0x50, 0x4c, 0x41, 0x4e, 0x45, 0x72, 0x70,
]);

/** Même chaîne en UTF-16 LE (certains binaires mélangent les encodages). */
const MAGIC_UTF16LE = new Uint8Array([
  0x58, 0, 0x50, 0, 0x4c, 0, 0x41, 0, 0x4e, 0, 0x45, 0, 0x72, 0, 0x70, 0,
]);

function readF64(view, offset) {
  if (offset + 8 > view.byteLength) return NaN;
  return view.getFloat64(offset, true);
}

function readU32(view, offset) {
  if (offset + 4 > view.byteLength) return 0;
  return view.getUint32(offset, true);
}

/**
 * Quelques champs lisibles autour du magic « XPLANErp » (structure réelle non documentée).
 */
function parseReplayHeaderMeta(view, magicOff) {
  if (magicOff < 0 || magicOff + 64 > view.byteLength) {
    return { rawU32BeforeMagic: null, afterMagic: [] };
  }
  const afterMagic = [];
  const base = magicOff + 8;
  for (let k = 0; k < 12; k++) {
    afterMagic.push(readU32(view, base + k * 4));
  }
  return {
    rawU32BeforeMagic: magicOff >= 4 ? readU32(view, magicOff - 4) : null,
    afterMagic,
  };
}

/**
 * Repère « XPLANErp » dans le fichier (souvent à l’offset 4, pas toujours — d’où le scan).
 */
function findMagicOffset(u8) {
  const last = u8.length - MAGIC_BYTES.length;
  if (last < 0) return -1;
  const f0 = MAGIC_BYTES[0];
  for (let i = 0; i <= last; i++) {
    if (u8[i] !== f0) continue;
    let ok = true;
    for (let j = 1; j < MAGIC_BYTES.length; j++) {
      if (u8[i + j] !== MAGIC_BYTES[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return -1;
}

function findUtf16LeMagicOffset(u8) {
  const last = u8.length - MAGIC_UTF16LE.length;
  if (last < 0) return -1;
  const f0 = MAGIC_UTF16LE[0];
  for (let i = 0; i <= last; i++) {
    if (u8[i] !== f0) continue;
    let ok = true;
    for (let j = 1; j < MAGIC_UTF16LE.length; j++) {
      if (u8[i + j] !== MAGIC_UTF16LE[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return -1;
}

function findReplaySignature(u8) {
  let off = findMagicOffset(u8);
  if (off >= 0) return { offset: off, kind: "ascii" };
  off = findUtf16LeMagicOffset(u8);
  if (off >= 0) return { offset: off, kind: "utf16le" };
  return { offset: -1, kind: null };
}

/**
 * Si le fichier est compressé en gzip (rare mais possible), on décompresse puis on analyse la charge utile.
 */
async function decompressReplayIfNeeded(arrayBuffer) {
  const u8 = new Uint8Array(arrayBuffer);
  if (u8.length < 3 || u8[0] !== 0x1f || u8[1] !== 0x8b) {
    return arrayBuffer;
  }
  if (typeof DecompressionStream === "undefined") {
    return arrayBuffer;
  }
  try {
    const stream = new Blob([arrayBuffer]).stream().pipeThrough(
      new DecompressionStream("gzip"),
    );
    return await new Response(stream).arrayBuffer();
  } catch {
    return arrayBuffer;
  }
}

function extractStrings(u8) {
  const out = new Set();
  let cur = "";
  for (let i = 0; i < u8.length; i++) {
    const c = u8[i];
    if (c >= 32 && c < 127 && c !== 127) {
      cur += String.fromCharCode(c);
    } else {
      if (cur.length >= 12 && /[A-Za-z]/.test(cur)) {
        out.add(cur);
      }
      cur = "";
    }
  }
  const arr = [...out];
  arr.sort((a, b) => b.length - a.length);
  return arr.slice(0, 80);
}

function isPlausibleLonLat(lon, lat) {
  if (Number.isNaN(lon) || Number.isNaN(lat)) return false;
  if (lon < -180 || lon > 180 || lat < -90 || lat > 90) return false;
  if (Math.abs(lon) + Math.abs(lat) < 2.5) return false;
  if (Math.abs(lat) > 85) return false;
  return true;
}

function haversineM(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toR = (d) => (d * Math.PI) / 180;
  const dLat = toR(lat2 - lat1);
  const dLon = toR(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toR(lat1)) * Math.cos(toR(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

function median(values) {
  if (!values.length) return 0;
  const arr = [...values].sort((a, b) => a - b);
  const mid = Math.floor(arr.length / 2);
  return arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
}

function pickLonLatOptions(v0, v1) {
  const out = [];
  if (isPlausibleLonLat(v0, v1) && Math.abs(v0) > 0.01 && Math.abs(v1) > 0.01) {
    out.push({ lon: v0, lat: v1 });
  }
  if (isPlausibleLonLat(v1, v0) && Math.abs(v1) > 0.01 && Math.abs(v0) > 0.01) {
    const same = out.some((p) => Math.abs(p.lon - v1) < 1e-12 && Math.abs(p.lat - v0) < 1e-12);
    if (!same) out.push({ lon: v1, lat: v0 });
  }
  return out;
}

function segmentLooksSynthetic(segment) {
  if (segment.length < 40) return false;
  const dif = segment.map((p) => Math.abs(p.lon - p.lat));
  const medLonLatDiff = median(dif);
  const dx = [];
  const dy = [];
  for (let i = 1; i < segment.length; i++) {
    dx.push(segment[i].lon - segment[i - 1].lon);
    dy.push(segment[i].lat - segment[i - 1].lat);
  }
  const medStepDelta = median(dx.map((v, i) => Math.abs(v - dy[i])));
  return medLonLatDiff < 2 && medStepDelta < 1e-3;
}

function segmentScore(segment) {
  if (!segment.length) return 0;
  const lons = segment.map((p) => p.lon);
  const lats = segment.map((p) => p.lat);
  const span = (Math.max(...lons) - Math.min(...lons)) + (Math.max(...lats) - Math.min(...lats));
  const medSep = median(segment.map((p) => Math.abs(p.lon - p.lat)));
  return segment.length * (1 + Math.min(span, 3)) * Math.min(1, medSep / 6);
}

/**
 * Extraction robuste : construit des segments continus, rejette les motifs synthétiques
 * (artefacts de balayage), fusionne les segments voisins plausibles, puis retient le meilleur.
 */
function extractTrack(view, startOffset) {
  const len = view.byteLength;
  const i0 = Math.max(0, startOffset);
  const segments = [];
  let current = [];
  let prev = null;

  for (let i = i0; i < len - 16; i += 8) {
    const v0 = readF64(view, i);
    const v1 = readF64(view, i + 8);
    const opts = pickLonLatOptions(v0, v1);
    if (!opts.length) continue;

    let chosen = opts[0];
    if (prev && opts.length > 1) {
      const d0 = Math.abs(opts[0].lon - prev.lon) + Math.abs(opts[0].lat - prev.lat);
      const d1 = Math.abs(opts[1].lon - prev.lon) + Math.abs(opts[1].lat - prev.lat);
      chosen = d1 < d0 ? opts[1] : opts[0];
    }
    const pt = { offset: i, lon: chosen.lon, lat: chosen.lat };

    if (!prev) {
      current.push(pt);
      prev = pt;
      continue;
    }
    const d = Math.abs(pt.lon - prev.lon) + Math.abs(pt.lat - prev.lat);
    if (d < 0.35) {
      current.push(pt);
      prev = pt;
    } else {
      if (current.length >= 6 && !segmentLooksSynthetic(current)) segments.push(current);
      current = [pt];
      prev = pt;
    }
  }
  if (current.length >= 6 && !segmentLooksSynthetic(current)) segments.push(current);
  if (!segments.length) return [];

  segments.sort((a, b) => a[0].offset - b[0].offset);
  const merged = [];
  for (const seg of segments) {
    if (!merged.length) {
      merged.push([...seg]);
      continue;
    }
    const last = merged[merged.length - 1][merged[merged.length - 1].length - 1];
    const first = seg[0];
    const doff = first.offset - last.offset;
    const dgeo = Math.abs(first.lon - last.lon) + Math.abs(first.lat - last.lat);
    if (doff < 4_000_000 && dgeo < 0.25) {
      merged[merged.length - 1].push(...seg);
    } else {
      merged.push([...seg]);
    }
  }

  merged.sort((a, b) => segmentScore(b) - segmentScore(a));
  const best = merged[0];
  const out = [];
  let prevKey = "";
  for (const p of best) {
    const k = `${p.lon.toFixed(5)},${p.lat.toFixed(5)}`;
    if (k === prevKey) continue;
    prevKey = k;
    out.push({ lat: p.lat, lon: p.lon, offset: p.offset });
  }
  return out;
}

/** Réduit le nombre de points pour Leaflet (performance) sans changer les stats. */
function simplifyTrackForMap(track, maxPts) {
  if (track.length <= maxPts) return track;
  const step = Math.ceil(track.length / maxPts);
  const out = [];
  for (let i = 0; i < track.length; i += step) {
    out.push(track[i]);
  }
  if (out[out.length - 1] !== track[track.length - 1]) {
    out.push(track[track.length - 1]);
  }
  return out;
}

/**
 * Altitudes (m MSL typ.) : recherche conservative sur quelques décalages fixes après le point.
 */
function trySampleAltitudes(view, track, maxSamples) {
  const alts = [];
  const step = Math.max(1, Math.floor(track.length / maxSamples));
  for (let ti = 0; ti < track.length; ti += step) {
    const off = track[ti].offset;
    let found = NaN;
    for (const delta of [16, 24, 32, 40, 48, 56, 64]) {
      const v = readF64(view, off + delta);
      if (
        v > 150 &&
        v < 20000 &&
        Math.abs(v - track[ti].lon) > 1 &&
        Math.abs(v - track[ti].lat) > 1
      ) {
        found = v;
        break;
      }
    }
    alts.push(Number.isFinite(found) ? found : null);
  }
  const valid = alts.filter((x) => x != null);
  if (valid.length < Math.max(5, alts.length * 0.08)) return null;
  return alts;
}

function cumulativeDistanceM(track) {
  let acc = 0;
  const dists = [0];
  for (let i = 1; i < track.length; i++) {
    acc += haversineM(
      track[i - 1].lat,
      track[i - 1].lon,
      track[i].lat,
      track[i].lon,
    );
    dists.push(acc);
  }
  return dists;
}

/**
 * Estime touchdown : dernier minimum local d'altitude dans les 12 % finaux, si profil cohérent.
 */
function estimateLanding(alts) {
  const vals = [];
  alts.forEach((a, idx) => {
    if (a != null && Number.isFinite(a)) vals.push({ idx, a });
  });
  if (vals.length < 10) return null;
  const tailStart = Math.floor(vals.length * 0.85);
  const tail = vals.slice(tailStart);
  let minIdx = 0;
  for (let i = 1; i < tail.length; i++) {
    if (tail[i].a < tail[minIdx].a) minIdx = i;
  }
  if (minIdx === 0) return null;
  const td = tail[minIdx];
  const prev = tail[minIdx - 1];
  const dIdx = Math.max(1, td.idx - prev.idx);
  const da = td.a - prev.a;
  if (da >= 0) return null;
  const vsMps = da / (dIdx * 0.2);
  const fpm = vsMps * 196.85;
  if (!Number.isFinite(fpm) || Math.abs(fpm) > 6000) return null;
  return { fpm, altFt: td.a * 3.28084, approx: true };
}

function formatNum(n, d) {
  return n.toFixed(d);
}

let mapInstance = null;
let mapLayer = null;
let chartDist = null;
let chartAlt = null;

function destroyCharts() {
  if (chartDist) {
    chartDist.destroy();
    chartDist = null;
  }
  if (chartAlt) {
    chartAlt.destroy();
    chartAlt = null;
  }
}

function renderReplayResults(parsed, fileName, bytesRead) {
  const metaEl = document.getElementById("replay-meta");
  const warnEl = document.getElementById("replay-warnings");
  const landEl = document.getElementById("replay-landing");
  const strEl = document.getElementById("replay-strings");
  const mapEl = document.getElementById("replay-map");
  const chartDistEl = document.getElementById("replay-chart-dist");
  const chartAltEl = document.getElementById("replay-chart-alt");

  destroyCharts();
  if (mapInstance) {
    mapInstance.remove();
    mapInstance = null;
    mapLayer = null;
  }

  metaEl.innerHTML = "";
  warnEl.innerHTML = "";
  landEl.innerHTML = "";
  strEl.innerHTML = "";

  const p1 = document.createElement("p");
  p1.className = "replay-summary-line";
  if (parsed.formatUnknown) {
    p1.innerHTML = `<strong>${fileName}</strong> — ${formatNum(bytesRead / (1024 * 1024), 1)} Mo · <strong>${parsed.track.length}</strong> points (heuristique, sans signature standard).`;
  } else {
    const enc =
      parsed.magicKind === "utf16le"
        ? "UTF-16 LE"
        : "ASCII";
    p1.innerHTML = `<strong>${fileName}</strong> — ${formatNum(bytesRead / (1024 * 1024), 1)} Mo · signature ${enc} à l’offset <strong>${parsed.magicOffset}</strong> · <strong>${parsed.track.length}</strong> points.`;
  }
  metaEl.appendChild(p1);

  warnEl.innerHTML =
    '<p class="replay-warn">La trajectoire est reconstruite par balayage des coordonnées dans le binaire (méthode simple, sans spec Laminar). Ce n’est pas une relecture officielle du replay — à interpréter avec prudence.</p>';

  if (parsed.formatUnknown) {
    warnEl.innerHTML +=
      '<p class="replay-warn">Signature « XPLANErp » absente ; analyse tout de même sur l’intégralité du fichier.</p>';
  }

  if (parsed.truncated) {
    warnEl.innerHTML +=
      '<p class="replay-warn">Analyse tronquée : la taille lue ne correspond pas au fichier (erreur de lecture).</p>';
  }

  if (parsed.track.length < 3) {
    warnEl.innerHTML +=
      '<p class="replay-warn">Peu de points géographiques détectés. Le format .rep est propriétaire ; l’extraction reste indicative.</p>';
    mapEl.innerHTML = "";
    chartDistEl.innerHTML = "";
    chartAltEl.innerHTML = "";
    return;
  }

  const mapTrack =
    parsed.track.length > 7000
      ? simplifyTrackForMap(parsed.track, 7000)
      : parsed.track;
  const ll = mapTrack.map((t) => [t.lat, t.lon]);
  const center = ll[Math.floor(ll.length / 2)];

  mapEl.innerHTML = "";
  mapEl.style.height = "280px";
  mapInstance = L.map(mapEl, { attributionControl: true, zoomControl: true }).setView(center, 12);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap",
    maxZoom: 19,
  }).addTo(mapInstance);
  mapLayer = L.polyline(ll, {
    color: "#7eb0e8",
    weight: 3,
    opacity: 0.9,
  }).addTo(mapInstance);
  mapInstance.fitBounds(mapLayer.getBounds(), { padding: [24, 24] });
  setTimeout(() => {
    if (mapInstance) mapInstance.invalidateSize();
  }, 200);

  const dists = cumulativeDistanceM(parsed.track);
  const distKm = dists.map((m) => m / 1000);
  chartDistEl.innerHTML = '<canvas id="canvas-dist" height="200"></canvas>';
  const ctxD = document.getElementById("canvas-dist").getContext("2d");
  chartDist = new Chart(ctxD, {
    type: "line",
    data: {
      labels: distKm.map((_, i) => i),
      datasets: [
        {
          label: "Distance cumulée (km)",
          data: distKm,
          borderColor: "#7eb0e8",
          backgroundColor: "rgba(126,176,232,0.12)",
          fill: true,
          tension: 0.15,
          pointRadius: 0,
        },
      ],
    },
    options: {
      responsive: true,
      plugins: { legend: { labels: { color: "#a0a0a8" } } },
      scales: {
        x: { ticks: { color: "#6b6b73" }, grid: { color: "rgba(255,255,255,0.06)" } },
        y: { ticks: { color: "#6b6b73" }, grid: { color: "rgba(255,255,255,0.06)" } },
      },
    },
  });

  chartAltEl.innerHTML = '<canvas id="canvas-alt" height="200"></canvas>';
  const ctxA = document.getElementById("canvas-alt").getContext("2d");

  if (parsed.altitudes && parsed.altitudes.some((x) => x != null)) {
    const landing = estimateLanding(parsed.altitudes);
    if (landing) {
      landEl.innerHTML = `<p class="replay-landing-box">Estimation d’atterrissage (ordre de grandeur, données partielles) : <strong>${formatNum(Math.abs(landing.fpm), 0)} fpm</strong> verticale au voisinage du dernier creux d’altitude échantillonné. Alt. ~ ${formatNum(landing.altFt, 0)} ft (MSL indicatif).</p>`;
    } else {
      landEl.innerHTML =
        '<p class="muted-note">Profil d’altitude trop fragmenté pour estimer un landing rate fiable.</p>';
    }
    chartAlt = new Chart(ctxA, {
      type: "line",
      data: {
        labels: parsed.altitudes.map((_, i) => i),
        datasets: [
          {
            label: "Altitude (m, échantillons sporadiques)",
            data: parsed.altitudes.map((x) => (x == null ? null : x)),
            borderColor: "#5eead4",
            spanGaps: true,
            tension: 0.2,
            pointRadius: 2,
          },
        ],
      },
      options: {
        responsive: true,
        plugins: { legend: { labels: { color: "#a0a0a8" } } },
        scales: {
          x: { ticks: { color: "#6b6b73" } },
          y: { ticks: { color: "#6b6b73" } },
        },
      },
    });
  } else {
    chartAltEl.innerHTML =
      '<p class="muted-note chart-alt-fallback">Profil d’altitude : non reconstruit (échantillonnage DataRefs non documenté dans le .rep). Exportez des données depuis X-Plane (Datarefs / enregistrement) pour une courbe fiable.</p>';
    landEl.innerHTML =
      '<p class="muted-note">Landing rate (fpm) et angle d’incidence au toucher des roues : calculs non disponibles sans séries temporelles d’altitude / attitude alignées.</p>';
  }

  const acf = parsed.strings.find((s) => s.includes(".acf") && s.includes("Aircraft"));
  const ul = document.createElement("ul");
  ul.className = "replay-string-list";
  const show = parsed.strings.filter((s) => s.length > 20).slice(0, 12);
  for (const s of show) {
    const li = document.createElement("li");
    li.textContent = s;
    ul.appendChild(li);
  }
  const pStr = document.createElement("p");
  pStr.className = "muted-note";
  pStr.textContent =
    "Extraits textuels (chemins appareil / scènes). " +
    (acf ? `Appareil probable : ${acf.split("/").pop()}` : "");
  strEl.appendChild(pStr);
  strEl.appendChild(ul);

  document.getElementById("btn-replay-json").disabled = false;
  document.getElementById("btn-replay-json").onclick = () => {
    const blob = new Blob(
      [
            JSON.stringify(
          {
            fileName,
            bytesRead,
            formatUnknown: parsed.formatUnknown,
            magicOffset: parsed.magicOffset,
            magicKind: parsed.magicKind,
            headerMeta: parsed.headerMeta,
            points: parsed.track,
            altitudes: parsed.altitudes,
            strings: parsed.strings.slice(0, 40),
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = (fileName || "replay").replace(/\.rep$/i, "") + "-extract.json";
    a.click();
    URL.revokeObjectURL(a.href);
  };
}

function parseReplayBuffer(arrayBuffer, fileSize, bytesReadFromDisk) {
  const u8 = new Uint8Array(arrayBuffer);
  if (u8.length < 32) {
    throw new Error("Fichier trop court pour être analysé comme un replay.");
  }
  const sig = findReplaySignature(u8);
  const formatUnknown = sig.offset < 0;
  const view = new DataView(arrayBuffer);
  const strings = extractStrings(u8);
  const headerMeta = parseReplayHeaderMeta(view, sig.offset);
  const dataStart = sig.offset >= 0 ? sig.offset + 8 : 0;
  const track = extractTrack(view, dataStart);
  const altitudes = trySampleAltitudes(view, track, 400);
  const readOk = bytesReadFromDisk ?? arrayBuffer.byteLength;
  return {
    strings,
    track,
    altitudes,
    magicOffset: sig.offset,
    magicKind: sig.kind,
    formatUnknown,
    truncated: fileSize > readOk,
    headerMeta,
  };
}


function initReplayTab() {
  const tabLog = document.getElementById("tab-logbook");
  const tabRep = document.getElementById("tab-replay");
  const panLog = document.getElementById("panel-logbook");
  const panRep = document.getElementById("panel-replay");

  function activate(which) {
    const isLog = which === "logbook";
    tabLog.setAttribute("aria-selected", isLog);
    tabRep.setAttribute("aria-selected", !isLog);
    tabLog.classList.toggle("app-tab--active", isLog);
    tabRep.classList.toggle("app-tab--active", !isLog);
    panLog.hidden = !isLog;
    panRep.hidden = isLog;
    if (!isLog && mapInstance) {
      setTimeout(() => mapInstance.invalidateSize(), 250);
    }
  }

  tabLog.addEventListener("click", () => activate("logbook"));
  tabRep.addEventListener("click", () => activate("replay"));

  const zone = document.getElementById("replay-drop-zone");
  const input = document.getElementById("replay-file-input");
  const err = document.getElementById("replay-error");
  const prog = document.getElementById("replay-progress");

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
    if (f) processReplayFile(f);
  });

  input.addEventListener("change", () => {
    const f = input.files[0];
    if (f) processReplayFile(f);
  });

  function processReplayFile(file) {
    err.classList.add("hidden");
    err.textContent = "";
    prog.textContent = "Lecture du fichier entier en cours…";
    document.getElementById("replay-results").classList.add("hidden");
    document.getElementById("btn-replay-json").disabled = true;

    const reader = new FileReader();
    reader.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) {
        const pct = Math.round((100 * e.loaded) / e.total);
        prog.textContent = `Lecture ${pct} % (${(e.loaded / (1024 * 1024)).toFixed(0)} / ${(e.total / (1024 * 1024)).toFixed(0)} Mo)…`;
      }
    };
    reader.onload = () => {
      (async () => {
        try {
          const raw = reader.result;
          if (!raw || !(raw instanceof ArrayBuffer)) {
            throw new Error("Lecture du fichier vide ou invalide.");
          }
          const bytesReadFromDisk = raw.byteLength;
          prog.textContent = "Décompression éventuelle…";
          const buf = await decompressReplayIfNeeded(raw);
          prog.textContent = "Analyse binaire sur la totalité du buffer…";
          const parsed = parseReplayBuffer(buf, file.size, bytesReadFromDisk);
          document.getElementById("replay-results").classList.remove("hidden");
          renderReplayResults(parsed, file.name, buf.byteLength);
          prog.textContent = `Terminé — ${(buf.byteLength / (1024 * 1024)).toFixed(1)} Mo analysés (lecture disque : ${(bytesReadFromDisk / (1024 * 1024)).toFixed(1)} Mo).`;
        } catch (e) {
          err.textContent = e.message || String(e);
          err.classList.remove("hidden");
          prog.textContent = "";
        }
      })();
    };
    reader.onerror = () => {
      err.textContent =
        reader.error?.message || "Erreur de lecture du fichier (très volumineux ?).";
      err.classList.remove("hidden");
      prog.textContent = "";
    };
    reader.readAsArrayBuffer(file);
  }
}

document.addEventListener("DOMContentLoaded", initReplayTab);
