/*
 * peBs Kostenaufstellung – Karte für Home Assistant
 *
 * type: custom:pebs-kostenaufstellung-karte
 * titel: Kostenaufstellung      # optional
 * arten: [fahrzeug]             # optional: nur Gruppen dieser Arten (fahrzeug, haus, sonstiges, person) – z. B. im Dashboard der Autos
 * gruppen: [Kombi, Stromer]     # optional: nur diese Gruppen (Name oder Kennung)
 * ansicht: gruppen              # optional: Start-Ansicht (gruppen, kategorien)
 *
 * Alle Daten kommen von der Integration „peBs Kostenaufstellung“ (Dienst pebs_kostenaufstellung.daten); sie liest die
 * Belege aus peBs Assistent, die Buchungen aus peBs Kontoauszüge, Tankungen und Ladekosten aus dem Fahrtenbuch und
 * (ab 1.7.0) die Artikel je Person von den Kassenzetteln aus peBs Einkäufe.
 * Sprünge aus anderen peBs-Karten: window.pebsKosten.oeffnen(hass, { dokument | key | gruppe }) bzw. ?pebs_kosten=<key>
 * (z. B. dok:d…) oder ?pebs_kosten_gruppe=<Kennung>. Quelle: peBs (MIT-Lizenz)
 */
(() => {
  const TAG = "pebs-kostenaufstellung-karte";
  const VERSION = "1.24.0";
  if (customElements.get(TAG)) return;
  const DOMAIN = "pebs_kostenaufstellung";
  const HERKUNFT = "peBs Kostenaufstellung";
  const PARAM = "pebs_kosten";

  // Validierte Kategorienfarben (feste Reihenfolge, hell und dunkel); ab dem 8. Eintrag „Übrige“ in Grau
  const FARBEN_HELL = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
  const FARBEN_DUNKEL = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];
  const GRAU_HELL = "#9e9e9e";
  const GRAU_DUNKEL = "#7a7a7a";
  const ROT = "var(--error-color, #db4437)";
  const GRUEN = "var(--success-color, #43a047)";
  const QUELLE_ICON = { dok: "mdi:file-document-outline", konto: "mdi:bank-outline", tank: "mdi:gas-station",
    laden: "mdi:ev-station", hand: "mdi:pencil-outline", einkauf: "mdi:cart-outline" };
  const QUELLE_NAME = { dok: "Beleg (peBs Assistent)", konto: "Buchung (peBs Kontoauszüge)", tank: "Tankung (Fahrtenbuch)",
    laden: "Ladekosten (Fahrtenbuch)", hand: "Eigener Eintrag", einkauf: "Kassenzettel (peBs Einkäufe)" };
  const VON_NAME = { hand: "von dir", claude: "von Claude", regel: "per Regel", fahrtenbuch: "Fahrtenbuch",
    stichwort: "Stichwort", konto: "Kategorie im Konto", name: "Name der Gruppe", einzig: "einzige passende Gruppe", standard: "Standard der Kategorie",
    person: "Person im Assistenten", konto_person: "Konto der Person", einkauf: "Kassenzettel" };
  // Woher in peBs Einkäufe die Person eines Artikels kommt
  const EK_VON = { hand: "von dir gewählt", produkt: "wie bei diesem Produkt", claude: "von Claude erkannt", bon: "für wen der Bon ist" };

  // ------------------------------------------------------------------ Hilfen
  const ok = (v) => typeof v === "number" && Number.isFinite(v);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const nf = {};
  const zahlF = (v, d = 0) => {
    if (!ok(v)) return "–";
    const k = String(d);
    nf[k] = nf[k] || new Intl.NumberFormat("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d });
    return nf[k].format(v).replace("-", "−");
  };
  const NB = "\u00a0";
  const eur = (v, d = 2) => (ok(v) ? `${zahlF(v, d)}${NB}€` : "–");
  const eurK = (v) => (!ok(v) ? "–" : Math.abs(v) >= 10000 ? `${zahlF(v / 1000, 0)}${NB}T€` : Math.abs(v) >= 1000 ? `${zahlF(v / 1000, 1)}${NB}T€` : `${zahlF(v, 0)}${NB}€`);
  const datum = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "–");
  const datumK = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(2, 4)}` : "–");
  const MONATE = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
  const MONATE_L = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
  const monatK = (m) => (m ? `${MONATE[Number(m.slice(5, 7)) - 1]}${m.slice(0, 4) !== String(new Date().getFullYear()) ? ` ${m.slice(2, 4)}` : ""}` : "–");
  const monatL = (m) => (m ? `${MONATE_L[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : "–");
  const zeit = (iso) => (iso ? `${datum(iso.slice(0, 10))} ${iso.slice(11, 16)}` : "–");
  const monatPlus = (m, n) => {
    const j = Number(m.slice(0, 4));
    const mo = Number(m.slice(5, 7)) - 1 + n;
    return `${String(j + Math.floor(mo / 12)).padStart(4, "0")}-${String(((mo % 12) + 12) % 12 + 1).padStart(2, "0")}`;
  };
  const monateZwischen = (von, bis) => {
    const aus = [];
    for (let m = von; m && bis && m <= bis && aus.length < 600; m = monatPlus(m, 1)) aus.push(m);
    return aus;
  };
  const pfadOk = (p) => typeof p === "string" && p.length <= 300 && /^\/[^/\\\s<>"'`][^\\\s<>"'`]*$/.test(p);
  const navigieren = (pfad) => {
    history.pushState(null, "", pfad);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
  };
  // Zahl aus einem Eingabefeld: „1.234,5“, „48,12“, „48.12“; ganz: „97.205“ ist 97205 (km-Stand)
  const zahlLesen = (t, ganz = false) => {
    let s = String(t ?? "").trim().replace(/\s/g, "").replace("€", "");
    if (!s) return null;
    if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
    else if (ganz) s = s.replace(/\./g, "");
    const x = Number(s);
    return Number.isFinite(x) ? x : NaN;
  };
  const heute = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const norm = (s) => String(s || "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
  // Kennzeichen ohne Trenner („AB-CD 123“ → „abcd123“) – wie in der Integration (logik._kz_kompakt)
  const kzKompakt = (s) => {
    const m = /^([a-z]{1,3})[ -]*([a-z]{1,2})[ -]*(\d{1,4})[eh]?$/.exec(norm(s).replace(/[^a-z0-9 -]+/g, " ").replace(/\s+/g, " ").trim());
    return m ? m[1] + m[2] + m[3] : "";
  };
  // Kategorie aus peBs Kontoauszüge zum Vergleichen und Suchen: „Mobilität/Parken“ = „mobilitaet parken“
  const kNorm = (s) => norm(s).replace(/[^a-z0-9]+/g, " ").trim();
  // „Haupt/Unter“ → ["Haupt", "Unter"] (Unterkategorien können selbst „/“ enthalten: „Bauen / Renovieren“)
  const kTeile = (s) => {
    const i = String(s).indexOf("/");
    return i < 0 ? ["", String(s)] : [String(s).slice(0, i), String(s).slice(i + 1)];
  };
  // Gesuchte Wörter fett (ohne Groß/klein; Umlaute nur, wenn sie gleich geschrieben sind)
  const hervorheben = (text, woerter) => {
    const t = String(text);
    const klein = t.toLowerCase();
    const an = new Array(t.length).fill(false);
    for (const w of woerter) {
      if (!w) continue;
      const anfang = klein.search(new RegExp(`(^|[^a-zäöüß0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
      const i = anfang >= 0 ? anfang + (/[^a-zäöüß0-9]/.test(klein[anfang] || "") ? 1 : 0) : klein.indexOf(w);
      if (i >= 0 && klein.slice(i, i + w.length) === w) for (let j = i; j < i + w.length; j++) an[j] = true;
    }
    let aus = "";
    let fett = false;
    for (let j = 0; j < t.length; j++) {
      if (an[j] !== fett) {
        aus += an[j] ? "<b>" : "</b>";
        fett = an[j];
      }
      aus += esc(t[j]);
    }
    return fett ? `${aus}</b>` : aus;
  };

  // ------------------------------------------------------------------ Diagramm: Säulen je Monat (gestapelt, SVG)
  function skala(max, n = 4) {
    if (!ok(max) || max <= 0) return { hi: 1, ticks: [0, 1] };
    const roh = max / n;
    const mag = 10 ** Math.floor(Math.log10(roh));
    const norm1 = roh / mag;
    const step = (norm1 < 1.5 ? 1 : norm1 < 3 ? 2 : norm1 < 7 ? 5 : 10) * mag;
    const hi = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = 0; v <= hi + step / 2; v += step) ticks.push(Number(v.toFixed(8)));
    return { hi, ticks };
  }

  // Stapel-Säulen: labels[], tipLabels[], reihen [{name, farbe, werte[]}] (negative Werte – Erstattungen – nach unten),
  // dünne Säulen mit 4px rundem Ende, 2px Abstand zwischen den Teilen (Kartenfarbe), Tooltip je Monat über data-tip
  function saeulen(o) {
    const B = Math.max(260, o.breite || 300);
    const H = o.hoehe || 190;
    const n = o.labels.length;
    if (!n || !o.reihen.length) return `<div class="leer">Noch keine Daten</div>`;
    let max = 0;
    let min = 0;
    for (let i = 0; i < n; i++) {
      let pos = 0;
      let neg = 0;
      for (const r of o.reihen) {
        const v = r.werte[i] || 0;
        if (v > 0) pos += v;
        else neg += v;
      }
      max = Math.max(max, pos);
      min = Math.min(min, neg);
    }
    const sk = skala(Math.max(max, -min * 0.2) || 1, H < 170 ? 3 : 4);
    const unten = min < 0 ? Math.min(-min, sk.hi * 0.5) : 0;
    const L = Math.max(34, Math.max(...sk.ticks.map((t) => eurK(t).length)) * 6.2 + 8);
    const R = 4;
    const T = 8;
    const U = 20;
    const hoehe = H - T - U;
    const Y = (v) => T + (1 - (v + unten) / (sk.hi + unten)) * hoehe;
    const slot = (B - L - R) / n;
    const bw = Math.max(3, Math.min(26, slot * 0.62));
    let s = `<svg class="dia" width="${B}" height="${H}" viewBox="0 0 ${B} ${H}" role="img" aria-label="${esc(o.titel || "Kosten je Monat")}">`;
    for (const t of sk.ticks) {
      s += `<line x1="${L}" x2="${B - R}" y1="${Y(t).toFixed(1)}" y2="${Y(t).toFixed(1)}" class="gitter"/>`;
      s += `<text x="${L - 5}" y="${(Y(t) + 3.5).toFixed(1)}" class="achse" text-anchor="end">${esc(eurK(t))}</text>`;
    }
    const jedes = Math.max(1, Math.ceil(n / Math.max(1, Math.floor((B - L - R) / 40))));
    for (let i = 0; i < n; i++) {
      const x = L + slot * i + (slot - bw) / 2;
      const teile = o.reihen.map((r) => ({ r, v: r.werte[i] || 0 })).filter((t) => t.v > 0.004);
      let pos = 0;
      teile.forEach((t, j) => {
        const y1 = Y(pos + t.v);
        const y2 = Y(pos);
        pos += t.v;
        const h = Math.max(1, y2 - y1 - (j ? 2 : 0)); // 2px Abstand zum Teil darunter
        const oben = j === teile.length - 1;
        const rr = oben ? Math.min(4, h, bw / 2) : 0;
        const yo = y1;
        const yu = yo + h;
        s += rr
          ? `<path d="M${x.toFixed(1)},${yu.toFixed(1)}V${(yo + rr).toFixed(1)}Q${x.toFixed(1)},${yo.toFixed(1)} ${(x + rr).toFixed(1)},${yo.toFixed(1)}H${(x + bw - rr).toFixed(1)}Q${(x + bw).toFixed(1)},${yo.toFixed(1)} ${(x + bw).toFixed(1)},${(yo + rr).toFixed(1)}V${yu.toFixed(1)}Z" style="fill:${t.r.farbe}"/>`
          : `<rect x="${x.toFixed(1)}" y="${yo.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" style="fill:${t.r.farbe}"/>`;
      });
      const negTeile = o.reihen.map((r) => ({ r, v: r.werte[i] || 0 })).filter((t) => t.v < -0.004);
      let neg = 0;
      negTeile.forEach((t) => {
        const y1 = Y(neg);
        const y2 = Y(Math.max(-unten, neg + t.v));
        neg += t.v;
        s += `<rect x="${x.toFixed(1)}" y="${(y1 + 1).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, y2 - y1 - 1).toFixed(1)}" style="fill:${t.r.farbe};opacity:.45"/>`;
      });
      const summe = [...teile, ...negTeile].reduce((a, t) => a + t.v, 0);
      const zeilen = [...teile].reverse().map((t) => `<i style="background:${t.r.farbe}"></i>${esc(t.r.name)}: ${esc(eur(t.v))}`)
        .concat(negTeile.map((t) => `<i style="background:${t.r.farbe}"></i>${esc(t.r.name)}: ${esc(eur(t.v))} (Erstattung)`));
      const tip = `<b>${esc(o.tipLabels ? o.tipLabels[i] : o.labels[i])}</b>${zeilen.length ? `<br>${zeilen.join("<br>")}` : "<br>nichts"}${zeilen.length > 1 ? `<br><b>Summe: ${esc(eur(summe))}</b>` : ""}`;
      s += `<rect x="${(L + slot * i).toFixed(1)}" y="${T}" width="${slot.toFixed(1)}" height="${hoehe}" fill="transparent" data-tip="${esc(tip)}"/>`;
      if (i % jedes === 0) s += `<text x="${(L + slot * i + slot / 2).toFixed(1)}" y="${H - 5}" class="achse" text-anchor="middle">${esc(o.labels[i])}</text>`;
    }
    s += `<line x1="${L}" x2="${B - R}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" class="null"/>`;
    return `${s}</svg>`;
  }

  const STIL = `
    :host { display:block; }
    /* clip statt hidden: schneidet genauso ab, lässt aber die Leiste „Markierte“ unten beim Blättern mitlaufen (sticky) */
    ha-card { overflow:hidden; overflow:clip; position:relative; }
    /* Home Assistant sperrt im Dashboard das Markieren (hui-root: user-select:none) – Texte der Karte wieder markierbar */
    ha-card { -webkit-user-select:text; user-select:text; -webkit-touch-callout:default; }
    button, select, label, summary, .chips, .tip, .kopfzeile .pfeil { -webkit-user-select:none; user-select:none; }
    .kopf { display:flex; align-items:center; gap:10px; padding:14px 16px 4px; }
    .kopf > ha-icon { color:var(--primary-color); }
    .kopf .t { font-size:1.2rem; font-weight:600; flex:1; min-width:0; }
    .kopf .stand { font-size:.74rem; font-weight:400; color:var(--secondary-text-color); }
    .kopf button.rund { border:0; background:transparent; color:var(--secondary-text-color); border-radius:50%; width:38px; height:38px; display:inline-flex; align-items:center; justify-content:center; cursor:pointer; padding:0; flex:none; }
    .kopf button.rund:hover, .kopf button.rund.an { background:rgba(127,127,127,.12); color:var(--primary-color); }
    .kopf button.rund ha-icon { --mdc-icon-size:22px; }
    .inhalt { padding:6px 16px 16px; }
    .leiste { display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin:4px 0 8px; }
    .chips { display:flex; gap:5px; flex-wrap:wrap; }
    .chips button, button.chip { font:inherit; font-size:.8rem; border:1px solid var(--divider-color); background:transparent; color:var(--primary-text-color); border-radius:14px; padding:4px 11px; cursor:pointer; display:inline-flex; align-items:center; gap:4px; }
    .chips button.an { background:var(--primary-color); border-color:var(--primary-color); color:var(--text-primary-color, #fff); }
    .chips button ha-icon, button.chip ha-icon { --mdc-icon-size:16px; }
    .suche { flex:1; min-width:150px; }
    .suche input, .feld input, .feld select, .feld textarea { font:inherit; font-size:.88rem; padding:7px 9px; border-radius:10px; border:1px solid var(--divider-color); background:var(--card-background-color); color:var(--primary-text-color); width:100%; box-sizing:border-box; }
    .feld textarea { min-height:56px; resize:vertical; }
    .kpis { display:grid; grid-template-columns:repeat(auto-fill, minmax(min(140px, 46%), 1fr)); gap:8px; margin:6px 0 10px; }
    .kpi { background:var(--secondary-background-color, rgba(127,127,127,.08)); border-radius:12px; padding:9px 11px; min-width:0; }
    .kpi .l { font-size:.74rem; color:var(--secondary-text-color); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .kpi .w { font-size:1.12rem; font-weight:700; margin-top:2px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .kpi .s { font-size:.72rem; color:var(--secondary-text-color); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    h3 { font-size:.98rem; margin:16px 0 6px; display:flex; align-items:center; gap:6px; }
    h3 ha-icon { --mdc-icon-size:20px; color:var(--primary-color); }
    h3 .r { margin-left:auto; font-size:.78rem; font-weight:400; color:var(--secondary-text-color); }
    .chart { width:100%; overflow:hidden; }
    .dia text.achse { font-size:10px; fill:var(--secondary-text-color); }
    .dia .gitter { stroke:var(--divider-color); stroke-width:1; opacity:.7; }
    .dia .null { stroke:var(--secondary-text-color); stroke-width:1; opacity:.55; }
    .leg { display:flex; flex-wrap:wrap; gap:3px 12px; font-size:.76rem; color:var(--secondary-text-color); margin:2px 0 6px; }
    .leg i, .tip i, .pebs-mk-inhalt i { display:inline-block; width:9px; height:9px; border-radius:2px; margin-right:4px; vertical-align:middle; }
    .tip { position:absolute; z-index:5; pointer-events:none; background:var(--card-background-color, #fff); color:var(--primary-text-color); border:1px solid var(--divider-color); border-radius:8px; padding:6px 8px; font-size:.78rem; box-shadow:0 2px 8px rgba(0,0,0,.18); max-width:260px; display:none; line-height:1.45; }
    .gruppe { border:1px solid var(--divider-color); border-radius:14px; margin:8px 0; overflow:hidden; background:var(--card-background-color); }
    .gruppe.auf { border-color:var(--gfarbe, var(--primary-color)); box-shadow:inset 4px 0 0 var(--gfarbe, var(--primary-color)); }
    .kopfzeile { display:flex; align-items:center; gap:10px; padding:10px 12px; cursor:pointer; }
    .kopfzeile .sym { width:34px; height:34px; border-radius:10px; display:flex; align-items:center; justify-content:center; flex:none; color:#fff; background:var(--gfarbe, var(--primary-color)); }
    .kopfzeile .sym ha-icon { --mdc-icon-size:20px; }
    .kopfzeile .mitte { flex:1; min-width:0; }
    .kopfzeile .n { font-weight:600; font-size:.98rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .kopfzeile .u { font-size:.76rem; color:var(--secondary-text-color); overflow-wrap:anywhere; }
    .kopfzeile .b { font-weight:700; font-variant-numeric:tabular-nums; white-space:nowrap; text-align:right; }
    .kopfzeile .b small { display:block; font-weight:400; font-size:.72rem; color:var(--secondary-text-color); }
    .kopfzeile .pfeil { --mdc-icon-size:22px; color:var(--secondary-text-color); flex:none; transition:transform .2s; }
    .gruppe.auf > .kopfzeile .pfeil, .kat.auf > .katzeile .pfeil { transform:rotate(180deg); }
    .gruppe-inhalt { padding:2px 12px 12px; }
    .kat { border-top:1px solid var(--divider-color); }
    .katzeile { display:grid; grid-template-columns:24px minmax(0, 1fr) auto 20px; gap:2px 8px; align-items:center; padding:8px 2px; cursor:pointer; }
    .katzeile > ha-icon:first-child { --mdc-icon-size:18px; }
    .katzeile .n { font-size:.9rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .katzeile .b { font-variant-numeric:tabular-nums; font-weight:600; font-size:.9rem; white-space:nowrap; text-align:right; }
    .katzeile .balken { grid-column:2 / 4; height:5px; border-radius:3px; background:var(--divider-color); overflow:hidden; }
    .katzeile .balken div { height:100%; border-radius:3px; }
    .katzeile .pfeil { --mdc-icon-size:18px; color:var(--secondary-text-color); transition:transform .2s; }
    .posten-liste { padding:0 0 6px 28px; }
    .posten { border-bottom:1px solid var(--divider-color); }
    .posten:last-child { border-bottom:0; }
    .pzeile { display:grid; grid-template-columns:26px auto minmax(0, 1fr) auto; gap:1px 8px; padding:7px 2px; cursor:pointer; align-items:center; }
    .pzeile > .wahl, .pzeile > .wahl-leer { grid-row:span 2; align-self:center; }
    .pzeile .d { font-size:.74rem; color:var(--secondary-text-color); font-variant-numeric:tabular-nums; white-space:nowrap; }
    .pzeile .t { font-size:.88rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; display:flex; align-items:center; gap:5px; }
    .pzeile .t ha-icon { --mdc-icon-size:15px; color:var(--secondary-text-color); flex:none; }
    .pzeile .u { grid-column:3 / 5; font-size:.74rem; color:var(--secondary-text-color); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    /* Mehrfachauswahl (ab 1.5.0): Haken je Posten, „Alle markieren“ über jeder Liste, Leiste unten */
    .wahl { width:32px; height:32px; margin:-6px -3px -6px -3px; padding:0; border:0; border-radius:8px; background:transparent; color:var(--secondary-text-color); cursor:pointer; display:inline-flex; align-items:center; justify-content:center; flex:none; box-sizing:border-box; }
    .wahl ha-icon { --mdc-icon-size:21px; }
    .wahl[aria-checked="true"], .wahl[aria-checked="mixed"], .wahl-alle .wahl.an { color:var(--primary-color); }
    button.wahl:hover, button.wahl:focus-visible { background:rgba(127,127,127,.14); outline:none; }
    .posten.gewaehlt { background:rgba(var(--rgb-primary-color, 3, 169, 244), .08); border-radius:8px; }
    .wahl-kopf { display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding:6px 2px; border-bottom:1px solid var(--divider-color); }
    button.wahl-alle { display:inline-flex; align-items:center; gap:8px; border:0; background:transparent; padding:0; font:inherit; font-size:.82rem; color:var(--primary-color); cursor:pointer; text-align:left; }
    button.wahl-alle:focus-visible { outline:2px solid var(--primary-color); outline-offset:2px; border-radius:8px; }
    .liste-suche { margin:2px 0 4px; }
    .wahl-unten { position:sticky; bottom:8px; z-index:4; margin:14px 0 0; padding:10px 12px; border:1px solid var(--primary-color); border-radius:14px; background:var(--card-background-color, #fff); box-shadow:0 4px 18px rgba(0,0,0,.22); }
    .wahl-unten .wl-kopf { display:flex; flex-wrap:wrap; align-items:center; gap:4px 8px; font-size:.9rem; }
    .wahl-unten .wl-kopf > ha-icon { --mdc-icon-size:20px; color:var(--primary-color); flex:none; }
    .wahl-unten .wl-kopf .rechts { margin-left:auto; }
    .wahl-unten .feld { margin:8px 0 2px; grid-template-columns:repeat(auto-fill, minmax(min(220px, 100%), 1fr)); max-width:720px; }
    .wahl-unten label.haken { margin:4px 0; }
    .wahl-unten.fertig { display:flex; align-items:center; gap:8px; border-color:${GRUEN}; font-size:.9rem; }
    .wahl-unten.fertig > ha-icon { --mdc-icon-size:22px; color:${GRUEN}; flex:none; }
    .wahl-unten.fertig > span { flex:1; min-width:0; }
    .wahl-unten button.mini { border:0; background:transparent; color:var(--secondary-text-color); cursor:pointer; padding:4px; border-radius:8px; display:inline-flex; }
    .wahl-unten button.mini ha-icon { --mdc-icon-size:18px; }
    .pzeile .b { font-variant-numeric:tabular-nums; font-weight:600; font-size:.88rem; white-space:nowrap; text-align:right; }
    .pzeile .b.minus { color:${GRUEN}; }
    .pzeile .b.info { font-weight:400; color:var(--secondary-text-color); }
    .posten.markiert { background:rgba(var(--rgb-primary-color, 3, 169, 244), .10); border-radius:8px; }
    .details { font-size:.82rem; background:var(--secondary-background-color, rgba(127,127,127,.06)); border-radius:10px; padding:8px 10px; margin:0 0 8px; line-height:1.5; cursor:default; }
    .details .zeile2 { display:grid; grid-template-columns:86px minmax(0, 1fr); gap:6px; align-items:baseline; padding:1px 0; }
    .details .zeile2 > span:first-child { color:var(--secondary-text-color); }
    .details .zeile2 > span:last-child { overflow-wrap:anywhere; }
    .marke { display:inline-block; font-size:.7rem; font-weight:600; padding:1px 7px; border-radius:8px; background:rgba(127,127,127,.15); color:var(--secondary-text-color); white-space:nowrap; }
    .marke.blau { background:rgba(37,125,224,.14); color:#257de0; }
    .marke.gruen { background:rgba(67,160,71,.15); color:#2e7d32; }
    .marke.orange { background:rgba(244,114,48,.15); color:#c2410c; }
    .knoepfe { display:flex; gap:6px; flex-wrap:wrap; margin-top:6px; }
    button.k { font:inherit; font-size:.8rem; border:1px solid var(--divider-color); background:var(--card-background-color); color:var(--primary-text-color); border-radius:14px; padding:4px 11px; cursor:pointer; display:inline-flex; align-items:center; gap:4px; }
    button.k ha-icon { --mdc-icon-size:16px; }
    button.k.haupt { background:var(--primary-color); color:var(--text-primary-color, #fff); border-color:var(--primary-color); }
    button.k.rot { color:${ROT}; border-color:currentColor; }
    button.link { background:none; border:none; padding:0; font:inherit; color:var(--primary-color); cursor:pointer; text-decoration:underline; text-align:left; }
    .form { border:1px solid var(--divider-color); border-radius:12px; padding:10px; margin:8px 0; background:var(--card-background-color); }
    .form h4 { margin:0 0 6px; font-size:.92rem; display:flex; align-items:center; gap:6px; }
    .feld { display:grid; grid-template-columns:repeat(auto-fill, minmax(min(170px, 100%), 1fr)); gap:8px; margin:6px 0; }
    .feld label { font-size:.74rem; color:var(--secondary-text-color); display:block; }
    .feld label > span { display:block; margin-bottom:2px; }
    .feld .breit { grid-column:1 / -1; }
    /* Kategorien aus dem Konto: gewählte als Chips, beim Tippen Vorschläge darunter */
    .kfeld { font-size:.74rem; color:var(--secondary-text-color); min-width:0; }
    .kfeld > .ktitel { display:block; margin-bottom:2px; }
    .kwahl { display:flex; flex-wrap:wrap; gap:5px; margin:1px 0 6px; }
    .kwahl:empty { display:none; }
    .kchip { display:inline-flex; align-items:center; gap:2px; max-width:100%; min-width:0; font-size:.84rem; color:var(--primary-text-color); background:rgba(var(--rgb-primary-color, 3, 169, 244), .12); border:1px solid rgba(var(--rgb-primary-color, 3, 169, 244), .35); border-radius:15px; padding:1px 1px 1px 10px; }
    .kchip > span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .kchip .kh, .kvz .kh { color:var(--secondary-text-color); }
    .kchip-x { border:0; background:transparent; color:var(--secondary-text-color); width:28px; height:28px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; cursor:pointer; padding:0; flex:none; }
    .kchip-x:hover { background:rgba(127,127,127,.16); color:var(--primary-text-color); }
    .kchip-x ha-icon { --mdc-icon-size:16px; }
    .kvor { display:flex; flex-direction:column; margin-top:4px; border:1px solid var(--divider-color); border-radius:10px; overflow:hidden; background:var(--card-background-color); box-shadow:0 2px 8px rgba(0,0,0,.10); }
    .kvor:empty { display:none; }
    .kvz { font:inherit; font-size:.9rem; text-align:left; border:0; border-bottom:1px solid var(--divider-color); background:transparent; color:var(--primary-text-color); padding:10px 11px; min-height:42px; cursor:pointer; display:flex; align-items:center; gap:4px 8px; flex-wrap:wrap; }
    .kvz:last-child { border-bottom:0; }
    .kvz.an { background:rgba(var(--rgb-primary-color, 3, 169, 244), .12); }
    @media (hover: hover) { .kvz:hover { background:rgba(var(--rgb-primary-color, 3, 169, 244), .12); } }
    .kvz ha-icon { --mdc-icon-size:18px; color:var(--primary-color); flex:none; }
    .kvz .kn { flex:1; min-width:0; overflow-wrap:anywhere; }
    .kvz .kn b { font-weight:700; color:var(--primary-color); }
    .kvhinweis { font-size:.8rem; color:var(--secondary-text-color); padding:8px 11px; }
    .kvhinweis + .kvhinweis { padding-top:0; }
    label.haken { display:flex; gap:6px; align-items:center; font-size:.84rem; margin:6px 0; cursor:pointer; }
    label.haken ha-icon { --mdc-icon-size:16px; color:var(--secondary-text-color); }
    .wahl-liste { display:grid; grid-template-columns:repeat(auto-fill, minmax(min(190px, 100%), 1fr)); gap:0 10px; margin:2px 0 4px; }
    .wahl-liste label.haken { margin:3px 0; }
    .person-info { display:flex; gap:8px; align-items:flex-start; font-size:.82rem; color:var(--secondary-text-color); margin:2px 0 8px; }
    .person-info ha-icon { --mdc-icon-size:18px; flex:none; }
    .hinweis { border-left:4px solid var(--primary-color); padding:8px 10px; margin:8px 0; border-radius:8px; background:var(--secondary-background-color, rgba(127,127,127,.06)); font-size:.86rem; display:flex; gap:8px; align-items:flex-start; }
    .hinweis > ha-icon { --mdc-icon-size:20px; color:var(--primary-color); flex:none; margin-top:1px; }
    .hinweis.offen { border-color:#f47230; }
    .hinweis.offen > ha-icon { color:#f47230; }
    .hinweis.fehler { border-color:${ROT}; }
    .hinweis .t { font-weight:600; }
    .chronik { margin:6px 0 2px; }
    .chronik .ce { display:grid; grid-template-columns:auto 18px minmax(0, 1fr); gap:6px; align-items:start; font-size:.84rem; padding:4px 0; }
    .chronik .ce .d { font-size:.74rem; color:var(--secondary-text-color); font-variant-numeric:tabular-nums; padding-top:1px; }
    .chronik .ce ha-icon { --mdc-icon-size:16px; color:var(--secondary-text-color); }
    .chronik .ce .x { color:var(--secondary-text-color); font-size:.76rem; }
    .kpi.erg { border-left:4px solid var(--gfarbe, var(--primary-color)); }
    .kpis.ergebnis { grid-template-columns:repeat(auto-fit, minmax(min(150px, 46%), 1fr)); max-width:640px; }
    .kpi.erg .w { font-size:1.35rem; }
    .kpi.erg .s { white-space:normal; }
    .prognose { margin-top:14px; }
    .prognose .satz { margin-top:6px; }
    .nenner { margin:2px 0 10px; max-width:640px; }
    .nenner .satz { margin-top:6px; }
    .kpi.erg .gleich { margin-top:4px; color:var(--primary-text-color); }
    .satz { font-size:.9rem; margin:0 0 8px; }
    .vergleich-rahmen { overflow-x:auto; margin-top:6px; }
    .vergleich th .leg { justify-content:flex-end; margin:0; }
    .vergleich tr.summe td { font-weight:700; border-top:2px solid var(--primary-text-color); }
    .vergleich tr.ohne td, .kat.ohne > .katzeile, .kpi.ohne .w { opacity:.5; }
    .vergleich tr.text td { white-space:normal; vertical-align:top; }
    .chips.vk { margin:4px 0 8px; }
    .katzeile .vorschau { grid-column:2 / 4; }
    .bereiche { padding:0 2px 8px 32px; }
    .br { display:grid; grid-template-columns:20px minmax(0, 1fr) auto; gap:8px; align-items:center; padding:5px 0; font-size:.85rem; border-top:1px solid var(--divider-color); }
    .br:first-child { border-top:0; }
    .br > ha-icon { --mdc-icon-size:17px; color:var(--secondary-text-color); }
    .br.kopf { font-weight:600; }
    .br .z { font-variant-numeric:tabular-nums; white-space:nowrap; }
    table { width:100%; border-collapse:collapse; font-size:.84rem; }
    th, td { padding:6px 4px; border-bottom:1px solid var(--divider-color); text-align:left; vertical-align:top; }
    th { font-size:.74rem; color:var(--secondary-text-color); font-weight:600; }
    td.z, th.z { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
    .klein { font-size:.78rem; color:var(--secondary-text-color); }
    .leer { color:var(--secondary-text-color); font-size:.86rem; padding:10px 0; text-align:center; }
    .lade { padding:24px; text-align:center; color:var(--secondary-text-color); }
    .fehlertext { color:${ROT}; font-size:.84rem; }
    .meldung { margin:0 16px 6px; padding:7px 10px; border-radius:10px; background:var(--secondary-background-color, rgba(127,127,127,.08)); font-size:.84rem; }
    .einst { border:1px dashed var(--divider-color); border-radius:12px; padding:8px 12px; margin:6px 0 10px; }
    .einst h4 { margin:10px 0 4px; font-size:.9rem; display:flex; gap:6px; align-items:center; }
    .glist .gz { display:flex; align-items:center; gap:8px; padding:5px 0; border-bottom:1px solid var(--divider-color); font-size:.86rem; }
    .glist .gz .n { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .glist .gz button.mini { border:0; background:transparent; color:var(--secondary-text-color); cursor:pointer; padding:2px; border-radius:8px; }
    .glist .gz button.mini ha-icon { --mdc-icon-size:18px; }
    .stdliste summary { cursor:pointer; font-size:.84rem; color:var(--secondary-text-color); margin:6px 0 4px; }
    .stdgitter { display:grid; gap:6px; margin-bottom:6px; }
    .stdz { display:grid; grid-template-columns:minmax(0,1fr) minmax(130px,46%); align-items:center; gap:8px; font-size:.86rem; }
    .stdz > span { display:flex; align-items:center; gap:6px; min-width:0; }
    .stdz ha-icon { --mdc-icon-size:18px; color:var(--secondary-text-color); flex:none; }
    .stdz select { font:inherit; font-size:.86rem; padding:6px 8px; border-radius:10px; border:1px solid var(--divider-color); background:var(--card-background-color); color:var(--primary-text-color); width:100%; box-sizing:border-box; }
    .aus { opacity:.55; }
    .aus-liste > .posten { opacity:.55; }
    .aus-liste > .posten.gewaehlt { opacity:.85; }
    a { color:var(--primary-color); }
    /* Kleines Fragezeichen am Abschnitt (gleich in allen peBs-Karten mit Abschnitts-Erklärungen) */
    .hk-knopf { flex: none; align-self: center; width: 40px; height: 40px; margin: -9px -8px -9px auto; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--success-color, #43a047); cursor: pointer; display: inline-grid; place-items: center; font: inherit; vertical-align: middle; }
    .hk-knopf ha-icon, h2 .hk-knopf ha-icon, h3 .hk-knopf ha-icon, h4 .hk-knopf ha-icon { --mdc-icon-size: 22px; color: var(--success-color, #43a047); }
    .hk-knopf:hover, .hk-knopf:focus-visible { background: color-mix(in srgb, var(--success-color, #43a047) 18%, transparent); outline: none; }
    .hk-kopf { display: flex; align-items: center; gap: 6px; }
    .hk-text { margin: 6px 0 8px; border: 2px solid var(--success-color, #43a047); border-radius: 10px; overflow: hidden; background: color-mix(in srgb, var(--success-color, #43a047) 9%, var(--card-background-color, #fff)); font-weight: 400; text-align: left; }
    .hk-text[hidden] { display: none; }
    .hk-inhalt { padding: 8px 12px; font-size: 13px; line-height: 1.45; color: var(--primary-text-color); }
    .hk-inhalt ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; } .hk-inhalt p { margin: 6px 0 0; } .hk-inhalt b { font-weight: 600; }
    .hk-zu { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 26px; margin: 0; padding: 2px 12px; border: 0; border-radius: 0; background: var(--success-color, #43a047); color: #fff; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; text-align: left; --mdc-icon-size: 16px; }
    .hk-zu ha-icon { color: #fff; --mdc-icon-size: 16px; }
    details.pebs-hilfe { border:1px dashed var(--divider-color); border-radius:10px; padding:6px 10px; margin:6px 0 8px; }
    details.pebs-hilfe > summary { cursor:pointer; list-style:none; display:flex; gap:6px; align-items:center; color:var(--primary-color); font-size:.86rem; font-weight:500; }
    details.pebs-hilfe > summary::-webkit-details-marker { display:none; }
    details.pebs-hilfe > summary ha-icon { --mdc-icon-size:18px; flex:none; }
    details.pebs-hilfe .pebs-hilfe-pfeil { margin-left:auto; transition:transform .2s; }
    details.pebs-hilfe[open] .pebs-hilfe-pfeil { transform:rotate(180deg); }
    .pebs-hilfe-text { font-size:.84rem; line-height:1.45; padding-top:6px; color:var(--primary-text-color); }
    .pebs-hilfe-text ul { margin:0; padding-left:18px; display:flex; flex-direction:column; gap:5px; }
    .pebs-hilfe-text p { margin:6px 0 0; } .pebs-hilfe-text b { font-weight:600; }
    @media (prefers-reduced-motion: reduce) { .kopfzeile .pfeil, .katzeile .pfeil { transition:none; } }
  `;

  // ------------------------------------------------------------------ Position halten (gleich in allen peBs-Karten)
  // Was man antippt, bleibt beim Neuzeichnen der Karte genau an seiner Stelle auf dem Bildschirm – auch wenn sie kurz
  // nachlädt (solange hält die Karte ihre Höhe). Verschwindet es (z. B. ein erledigter Eintrag), rückt das Nächste an
  // seine Stelle. Zeichnet die Karte ohne Tippen neu (neue Daten), bleibt stehen, was oben im Bild ist. Rollt man selbst
  // (Wischen, Mausrad, Tasten), tippt man außerhalb der Karte oder ändert sich die Größe des Bildes (Tastatur auf dem
  // Handy), hält der Baustein nichts mehr fest; Elemente in einem Fenster über der Seite hält er nie. Von selbst rollt
  // eine Karte nie mehr ganz nach oben: PebsPosition.zeigen(el) bringt Aufgeklapptes nur so weit ins Bild, dass sein
  // Anfang zu sehen ist ({ ganz: true }: das ganze Element, wenn es passt); nur Sprünge aus einer anderen Karte dürfen
  // mit { oben: true } an den oberen Rand. Erkannt werden Elemente am Merkmal (data-…, id, name, for, href; sonst Tag und
  // Klassen) und ihrer Nummer darunter – so übersteht der Halt das Neuzeichnen (innerHTML).
  // „Weitere zeigen“ (Attribut data-pebs-weiter am Knopf, bei Umschaltern nur im zugeklappten Zustand): gehalten wird,
  // was über dem Knopf steht, nicht der Knopf oder das Nächste – neue Zeilen wachsen nach unten, die Ansicht bleibt stehen.
  // Einbinden: PebsPosition.anbinden(this.shadowRoot) direkt nach attachShadow; mehrfaches Anbinden schadet nicht.
  class PebsPosition {
    static anbinden(wurzel) {
      if (!wurzel || typeof MutationObserver === "undefined" || typeof wurzel.addEventListener !== "function") return null;
      let p = PebsPosition.gebunden.get(wurzel);
      if (!p) {
        try {
          p = new PebsPosition(wurzel);
        } catch (_e) {
          return null; // Tests ohne echtes DOM: ohne Halt
        }
        PebsPosition.gebunden.set(wurzel, p);
      }
      return p;
    }

    // Element ins Bild bringen, ohne zu springen: nur wenn sein Anfang nicht zu sehen ist, und nur so weit wie nötig.
    static zeigen(el, { oben = false, ganz = false, glatt = true } = {}) {
      if (!el?.isConnected || typeof el.getBoundingClientRect !== "function") return;
      for (const w of [el.shadowRoot, el.getRootNode?.()]) {
        const p = w && PebsPosition.gebunden.get(w);
        if (!p) continue;
        p.loslassen(); // die Karte will selbst dorthin – nichts mehr festhalten …
        p.frei = Date.now() + 1200; // … auch nicht beim gleich folgenden Neuzeichnen
      }
      const r = el.getBoundingClientRect();
      if (!r.height && !r.width) return;
      const kopf = PebsPosition.kopf(el);
      const hoehe = window.innerHeight || document.documentElement.clientHeight || 0;
      let dy = 0;
      if (oben || r.top < kopf) dy = r.top - kopf - 8;
      else {
        // so viel vom Anfang soll zu sehen sein: ein Drittel des Bildes – mit ganz das ganze Element, wenn es passt
        const passt = ganz && r.height <= hoehe - kopf - 16;
        const anfang = passt ? r.height : Math.min(r.height, Math.max(80, (hoehe - kopf) * 0.33));
        if (r.top + anfang > hoehe) dy = Math.min(r.top + anfang - hoehe + 8, r.top - kopf - 8);
      }
      if (Math.abs(dy) >= 1) PebsPosition.rollen(el, dy, glatt);
    }

    // Unterkante der Kopfleiste von Home Assistant (Titel und Tabs) – darunter beginnt das Sichtbare
    static kopf(start) {
      let n = start;
      for (let i = 0; i < 40 && n; i += 1) {
        const host = n.getRootNode?.()?.host;
        if (!host) break;
        if (host.localName === "hui-root") {
          const r = host.shadowRoot?.querySelector(".header")?.getBoundingClientRect();
          if (r) return r.height > 0 ? Math.max(0, r.bottom) : 0;
          break;
        }
        n = host;
      }
      try {
        const h = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-height"));
        return Number.isFinite(h) && h > 0 ? h : 56;
      } catch (_e) {
        return 56;
      }
    }

    // Der Bereich, in dem die Karte rollt (in Home Assistant meist die ganze Seite)
    static rollbar(start) {
      for (let n = start; n;) {
        n = n.assignedSlot || n.parentElement || n.parentNode?.host || null;
        if (!n || n === document.body || n === document.documentElement) break;
        let oy = "";
        try {
          oy = getComputedStyle(n).overflowY;
        } catch (_e) {
          oy = "";
        }
        if (["auto", "scroll", "overlay"].includes(oy) && n.scrollHeight > n.clientHeight + 1) return n;
      }
      return document.scrollingElement || document.documentElement;
    }

    // Rollen; gibt den Bereich zurück und wie weit er sich (sofort) bewegt hat
    static rollen(start, dy, glatt = false) {
      const s = PebsPosition.rollbar(start);
      const vorher = s.scrollTop;
      let ruhig = false;
      try {
        ruhig = matchMedia("(prefers-reduced-motion: reduce)").matches;
      } catch (_e) {
        ruhig = false;
      }
      try {
        s.scrollBy({ top: dy, behavior: glatt && !ruhig ? "smooth" : "instant" });
      } catch (_e) {
        s.scrollTop += dy;
      }
      return { s, bewegt: s.scrollTop - vorher };
    }

    // Merkmal eines Elements, das das Neuzeichnen übersteht (leer: keins)
    static merkmal(el) {
      if (!el || el.nodeType !== 1 || !el.attributes) return "";
      const teile = [];
      for (const a of el.attributes) {
        const stark = (a.name.startsWith("data-") && !a.name.startsWith("data-pebs")) ||
          ["id", "name", "for", "href"].includes(a.name);
        if (stark && a.value.length <= 300) teile.push(`[${a.name}="${window.CSS.escape(a.value)}"]`);
      }
      if (teile.length) return el.localName + teile.join("");
      const klassen = [...(el.classList || [])].filter((k) => !/^(auf|zu|offen|aktiv|an|aus|busy|laeuft|neu|gewaehlt|markiert)$/.test(k));
      return klassen.length ? el.localName + klassen.map((k) => `.${window.CSS.escape(k)}`).join("") : "";
    }

    static global() {
      if (PebsPosition.angemeldet) return;
      PebsPosition.angemeldet = true;
      const nutzer = () => {
        const t = Date.now();
        for (const p of PebsPosition.alle) {
          if (!p.wurzel.host?.isConnected) PebsPosition.alle.delete(p); // kommt beim nächsten Tippen wieder dazu
          p.bewegt = t;
          p.loslassen();
        }
      };
      let startY = null;
      window.addEventListener("wheel", nutzer, { passive: true, capture: true });
      window.addEventListener("touchstart", (ev) => { startY = ev.touches?.[0]?.clientY ?? null; }, { passive: true, capture: true });
      window.addEventListener("touchmove", (ev) => {
        const y = ev.touches?.[0]?.clientY;
        if (startY === null || y === undefined || Math.abs(y - startY) > 10) nutzer(); // kleines Zittern beim Tippen zählt nicht
      }, { passive: true, capture: true });
      window.addEventListener("keydown", (ev) => {
        const t = ev.composedPath?.()[0];
        if (t && (t.isContentEditable || ["input", "textarea", "select"].includes(t.localName))) return;
        if (["PageDown", "PageUp", "ArrowDown", "ArrowUp", "Home", "End", " "].includes(ev.key)) nutzer();
      }, true);
      // Ein Tipp außerhalb einer Karte (auch auf die Bildlaufleiste) beendet ihren Halt
      window.addEventListener("pointerdown", (ev) => {
        const pfad = ev.composedPath?.() || [];
        for (const p of PebsPosition.alle) if (!pfad.includes(p.wurzel)) p.loslassen();
      }, { passive: true, capture: true });
      // Tastatur auf dem Handy, Drehen, anderes Fenster: das Bild ändert sich – der Browser rollt dann selbst
      window.addEventListener("resize", nutzer, { passive: true });
      window.visualViewport?.addEventListener("resize", nutzer, { passive: true });
    }

    constructor(wurzel) {
      this.wurzel = wurzel;
      this.halt = null; // nach dem Tippen: { kette, seit, ende, max, hoehe }
      this.oben = null; // ohne Tippen: was oben im Bild ist
      this.bewegt = 0;
      this.gerollt = 0;
      this.min = null;
      this.box = null;
      this.uhr = null;
      this.bild = 0;
      this.frei = 0; // bis dahin hält der Baustein nichts fest (die Karte rollt selbst, zeigen)
      const merken = (ev) => this.tippen(ev);
      wurzel.addEventListener("pointerdown", merken, true);
      wurzel.addEventListener("click", merken, true);
      wurzel.addEventListener("change", merken, true);
      wurzel.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") merken(ev); }, true);
      PebsPosition.global();
      this.zeichnenAbfangen();
      this.beob = new MutationObserver(() => this.neu());
      this.beob.observe(wurzel, { childList: true, subtree: true });
    }

    // Zeichnet die Karte alles neu (wurzel.innerHTML = …), ist die neue ha-card einen Moment lang leer. Der Browser
    // rollte dann ganz nach oben. Deshalb vorher die Höhe festhalten; neu() gibt sie wieder frei.
    zeichnenAbfangen() {
      const art = typeof ShadowRoot === "undefined" ? null : Object.getOwnPropertyDescriptor(ShadowRoot.prototype, "innerHTML")
        || Object.getOwnPropertyDescriptor(window.Element?.prototype || {}, "innerHTML");
      if (!art?.set || !(this.wurzel instanceof ShadowRoot)) return;
      const p = this;
      Object.defineProperty(this.wurzel, "innerHTML", {
        configurable: true,
        get() { return art.get.call(this); },
        set(html) {
          const host = this.host;
          if (!p.min && host?.isConnected && host.style) {
            const h = host.getBoundingClientRect().height;
            if (h && PebsPosition.rollbar(host).scrollTop >= 1) {
              p.min = { alt: host.style.minHeight };
              host.style.minHeight = `${Math.round(h)}px`;
            }
          }
          art.set.call(this, html);
        },
      });
    }

    // Die neue ha-card, solange sie ihren Inhalt noch nicht zeigt (Lit zeichnet erst im nächsten Schritt)
    unfertig() {
      const k = this.wurzel.querySelector("ha-card");
      return k?.shadowRoot && !k.shadowRoot.querySelector("slot") ? k : null;
    }

    tippen(ev) {
      const jetzt = Date.now();
      if (ev.type !== "pointerdown" && this.halt && jetzt - this.halt.seit < 800) return; // schon gemerkt
      const host = this.wurzel.host;
      if (!host?.isConnected) return;
      const pfad = ev.composedPath?.() || [];
      const ziel = pfad.find((n) => n?.nodeType === 1 && n.getRootNode?.() === this.wurzel);
      const kette = [];
      for (let el = ziel; el && kette.length < 8; el = el.parentElement) {
        const k = this.eintrag(el);
        if (k) kette.push(k);
      }
      // Eindeutige Merkmale (data-…, id) zuerst: Klassen allein treffen nach dem Aufklappen leicht die nächste Zeile
      kette.sort((a, b) => b.sel.includes("[") - a.sel.includes("["));
      const oben = this.obenFinden();
      if (oben) kette.push(oben); // zur Not: was oben im Bild ist
      const weiter = pfad.find((n) => n?.nodeType === 1 && n.hasAttribute?.("data-pebs-weiter"));
      const fest = weiter ? this.darueber(weiter) : null;
      if (fest) kette.splice(0, kette.length, fest);
      if (!kette.length) return;
      PebsPosition.alle.add(this);
      this.anschliessen();
      this.mindestEnde();
      this.halt = { kette, seit: jetzt, ende: jetzt + PebsPosition.FENSTER, max: jetzt + PebsPosition.MAX,
        hoehe: host.getBoundingClientRect().height || 0 };
      this.wecker();
    }

    // Was über einem Knopf „Weitere zeigen“ steht (am Knopf hochsteigen, bis davor etwas mit Merkmal kommt)
    darueber(knopf) {
      for (let n = knopf; n && n.getRootNode?.() === this.wurzel; n = n.parentElement) {
        const oben = n.getBoundingClientRect().top;
        for (let v = n.previousElementSibling; v; v = v.previousElementSibling) {
          const k = v.getBoundingClientRect().bottom <= oben + 1 ? this.eintrag(v) : null;
          if (k) return { ...k, danach: null, davor: null };
        }
      }
      return null;
    }

    eintrag(el) {
      const sel = PebsPosition.merkmal(el);
      if (!sel) return null;
      const r = el.getBoundingClientRect();
      if (!r.height && !r.width) return null;
      return { sel, nr: this.nummer(el, sel), top: r.top, danach: this.nachbar(el, "nextElementSibling"),
        davor: this.nachbar(el, "previousElementSibling") };
    }

    nachbar(el, richtung) {
      let n = el[richtung];
      for (let i = 0; n && i < 6; i += 1, n = n[richtung]) {
        const sel = PebsPosition.merkmal(n);
        const r = n.getBoundingClientRect();
        if (sel && (r.height || r.width)) return { sel, nr: this.nummer(n, sel), top: r.top };
      }
      return null;
    }

    nummer(el, sel) {
      try {
        return Math.max(0, [...this.wurzel.querySelectorAll(sel)].indexOf(el));
      } catch (_e) {
        return 0;
      }
    }

    finden(sel, nr) {
      try {
        return this.wurzel.querySelectorAll(sel)[nr] || null;
      } catch (_e) {
        return null;
      }
    }

    // Nach dem Neuzeichnen (MutationObserver – noch vor dem nächsten Bild)
    neu(versuch = 0) {
      const jetzt = Date.now();
      if (this.halt && jetzt > this.halt.ende) this.loslassen(false);
      const host = this.wurzel.host;
      if (!host?.isConnected) {
        this.mindestEnde();
        return;
      }
      const karte = versuch < 5 ? this.unfertig() : null;
      if (karte) { // erst messen, wenn die ha-card fertig ist – noch vor dem nächsten Bild, notfalls im nächsten
        const weiter = () => this.neu(versuch + 1);
        if (versuch < 4) Promise.resolve(karte.updateComplete).then(weiter, weiter);
        else requestAnimationFrame(weiter);
        return;
      }
      PebsPosition.alle.add(this);
      this.anschliessen(); // ab jetzt merkt sich der Baustein beim Rollen, was oben im Bild ist
      if (jetzt < this.frei) {
        // die Karte rollt gerade selbst (zeigen) – nichts festhalten
      } else if (this.halt) {
        this.halt.ende = Math.min(this.halt.max, Math.max(this.halt.ende, jetzt + PebsPosition.NACHLAUF));
        this.mindestHalten(); // erst die Höhe halten, dann messen – sonst rollt der Browser schon nach oben
        if (this.halten(this.halt.kette, true)) this.mindestEnde();
        this.wecker();
      } else if (this.oben && jetzt - this.bewegt > 400 && jetzt - this.gerollt > 200) {
        this.halten([this.oben], false); // nicht, während die Seite noch rollt (Schwung nach dem Wischen)
      }
      if (!this.halt) this.mindestEnde();
      this.oben = this.obenFinden();
    }

    halten(kette, tipp) {
      for (const k of kette) {
        let el = this.finden(k.sel, k.nr);
        let soll = k.top;
        if (!el && k.danach) el = this.finden(k.danach.sel, k.danach.nr); // das Nächste rückt an die Stelle
        if (!el && k.davor) {
          el = this.finden(k.davor.sel, k.davor.nr);
          soll = k.davor.top;
        }
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (!r.height && !r.width) continue;
        const dy = r.top - soll;
        if (Math.abs(dy) < 1) return true;
        const { s, bewegt } = PebsPosition.rollen(this.wurzel.host, dy, false);
        if (Math.abs(bewegt) >= 1 && Math.abs(el.getBoundingClientRect().top - r.top) < 0.5) {
          // bleibt beim Rollen stehen (z. B. in einem Fenster über der Seite): zurück, das Nächste versuchen
          try {
            s.scrollBy({ top: -bewegt, behavior: "instant" });
          } catch (_e) {
            s.scrollTop -= bewegt;
          }
          continue;
        }
        return true;
      }
      return !tipp;
    }

    // Was oben im Bild ist (nur wenn die Karte oben aus dem Bild ragt)
    obenFinden() {
      const host = this.wurzel.host;
      if (!host?.isConnected || typeof this.wurzel.elementFromPoint !== "function") return null;
      const kopf = PebsPosition.kopf(host);
      const h = host.getBoundingClientRect();
      if (h.top >= kopf || h.bottom <= kopf + 20) return null;
      const x = Math.min(Math.max(h.left + h.width / 2, 1), (window.innerWidth || 1) - 1);
      let el = this.wurzel.elementFromPoint(x, kopf + 12);
      for (; el && el.getRootNode?.() === this.wurzel; el = el.parentElement) {
        const k = this.eintrag(el);
        if (k) return k;
      }
      return null;
    }

    anschliessen() {
      const s = PebsPosition.rollbar(this.wurzel.host);
      if (s === this.box) return;
      const auf = s === document.scrollingElement || s === document.documentElement ? window : s;
      if (this.box) (this.box === document.scrollingElement || this.box === document.documentElement ? window : this.box)
        .removeEventListener("scroll", this.beimRollen);
      this.beimRollen = this.beimRollen || (() => {
        this.gerollt = Date.now();
        if (this.bild) return;
        this.bild = requestAnimationFrame(() => {
          this.bild = 0;
          if (!this.halt) this.oben = this.obenFinden();
        });
      });
      auf.addEventListener("scroll", this.beimRollen, { passive: true });
      this.box = s;
    }

    mindestHalten() {
      const host = this.wurzel.host;
      if (this.min || !host?.style || !this.halt?.hoehe) return;
      this.min = { alt: host.style.minHeight };
      host.style.minHeight = `${Math.round(this.halt.hoehe)}px`;
    }

    mindestEnde() {
      const host = this.wurzel.host;
      if (!this.min) return;
      if (host?.style) host.style.minHeight = this.min.alt;
      this.min = null;
    }

    wecker() {
      clearTimeout(this.uhr);
      const h = this.halt;
      if (!h) return;
      this.uhr = setTimeout(() => {
        if (this.halt === h && Date.now() >= h.ende) this.loslassen();
        else if (this.halt === h) this.wecker();
      }, Math.max(50, h.ende - Date.now() + 20));
    }

    loslassen(freigeben = true) {
      this.halt = null;
      clearTimeout(this.uhr);
      if (freigeben) this.mindestEnde();
    }
  }
  PebsPosition.gebunden = new WeakMap();
  PebsPosition.alle = new Set();
  PebsPosition.angemeldet = false;
  PebsPosition.FENSTER = 2500; // so lange nach dem Tippen hält der Baustein fest …
  PebsPosition.NACHLAUF = 1500; // … und nach jedem Neuzeichnen noch so lange (die Antwort des Diensts kommt später) …
  PebsPosition.MAX = 10000; // … höchstens aber so lange

  // ------------------------------------------------------------------ Rückmeldung beim Speichern (gleich in allen peBs-Karten)
  // Der gedrückte Knopf blinkt „Wird gespeichert …“, danach steht dort „✓ Gespeichert“ oder „✗ Nicht gespeichert“ mit dem
  // Grund darunter. Der Zustand hängt am Merkmal des Knopfs (Aktion, Formular, Kennung, Beschriftung) und übersteht so
  // das Neuzeichnen der Karte. arbeit() meldet: false = nicht gespeichert, Text = nicht gespeichert mit Grund,
  // Fehler werfen = nicht gespeichert mit Fehlertext, null = abgebrochen bzw. Rückfrage (keine Anzeige),
  // alles andere = gespeichert.
  class PebsSpeichern {
    constructor(wurzel) {
      this.wurzel = wurzel;
      this.stand = null;
      this.geaendert = new Set();
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsSpeichern.STIL);
        wurzel.adoptedStyleSheets = [...wurzel.adoptedStyleSheets, blatt];
      } catch (e) {
        /* ohne eigenen Stil: nur der Text am Knopf wechselt */
      }
      this.beobachter = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => this.anwenden());
    }

    static merkmal(knopf) {
      const attr = (el) => [...el.attributes]
        .filter((a) => /^(data-|id$|name$|value$|type$)/.test(a.name))
        .map((a) => `${a.name}=${a.value}`).join(",");
      const teile = [`${knopf.tagName}[${attr(knopf)}]`];
      const form = knopf.closest("form");
      if (form) {
        teile.push(`form[${attr(form)}]`);
        form.querySelectorAll('input[type="hidden"]').forEach((i) => teile.push(`${i.name}=${i.value}`));
      }
      for (let el = knopf.parentElement; el; el = el.parentElement) {
        const d = el.dataset || {};
        if (el !== form && (d.id || d.key || d.uid)) {
          teile.push(`${el.tagName}[${d.id || ""},${d.key || ""},${d.uid || ""}]`);
          break;
        }
      }
      teile.push(knopf._pebsSp ? knopf._pebsSp.text : (knopf.textContent || "").trim());
      return teile.join("|");
    }

    // arbeit ausführen und den Stand am Knopf zeigen; texte: {laeuft, ok, fehler} ersetzt die Standardtexte
    async speichern(knopf, arbeit, texte = {}) {
      if (!knopf || !knopf.isConnected) return arbeit();
      const merkmal = PebsSpeichern.merkmal(knopf);
      if (this.stand && this.stand.merkmal === merkmal && this.stand.phase === "laeuft") return undefined; // läuft schon
      this.beenden();
      const s = {
        merkmal, phase: "laeuft", grund: "",
        texte: { laeuft: "Wird gespeichert …", ok: "✓ Gespeichert", fehler: "✗ Nicht gespeichert", ...texte },
      };
      this.stand = s;
      this.anwenden();
      const beginn = Date.now();
      let ergebnis;
      let grund = "";
      try {
        ergebnis = await arbeit();
      } catch (e) {
        ergebnis = false;
        grund = String(e?.message || e || "");
      }
      if (ergebnis === null && !grund) {
        if (this.stand === s) this.beenden();
        return null;
      }
      if (typeof ergebnis === "string") grund = ergebnis;
      const ok = ergebnis !== false && typeof ergebnis !== "string" && !grund;
      const rest = 450 - (Date.now() - beginn); // „Wird gespeichert …“ kurz sichtbar lassen
      if (rest > 0) await new Promise((fertig) => setTimeout(fertig, rest));
      if (this.stand !== s) return ergebnis;
      s.phase = ok ? "ok" : "fehler";
      s.grund = ok ? "" : grund;
      this.anwenden();
      clearTimeout(this.uhr);
      this.uhr = setTimeout(() => {
        if (this.stand === s) this.beenden();
      }, ok ? 2500 : 6000);
      return ergebnis;
    }

    anwenden() {
      const s = this.stand;
      if (!s || !this.wurzel) return;
      this.beobachter?.disconnect();
      try {
        for (const k of this.wurzel.querySelectorAll("button")) {
          const merk = k._pebsSp ? k._pebsSp.merkmal : PebsSpeichern.merkmal(k);
          if (merk === s.merkmal) this.zeigen(k, s);
        }
      } finally {
        this.beobachter?.observe(this.wurzel, { childList: true, subtree: true });
      }
    }

    zeigen(k, s) {
      if (!k._pebsSp) {
        k._pebsSp = { merkmal: s.merkmal, html: k.innerHTML, text: (k.textContent || "").trim(), phase: "" };
        this.geaendert.add(k);
      }
      if (k._pebsSp.phase === s.phase) return;
      k._pebsSp.phase = s.phase;
      k.classList.remove("pebs-sp-laeuft", "pebs-sp-ok", "pebs-sp-fehler");
      k.classList.add(`pebs-sp-${s.phase}`);
      k.textContent = s.texte[s.phase];
      if (s.phase === "laeuft") k.setAttribute("aria-busy", "true");
      else k.removeAttribute("aria-busy");
      // Liegt der Knopf nach dem Neuzeichnen in einem zugeklappten Bereich, steht der Stand an dessen Überschrift
      let zu = null;
      for (let el = k.parentElement; el && el !== this.wurzel; el = el.parentElement) {
        if (el.tagName === "DETAILS" && !el.open) zu = el;
      }
      const ueberschrift = zu && zu.querySelector(":scope > summary");
      k._pebsSpMarke?.remove();
      k._pebsSpMarke = null;
      if (ueberschrift) {
        const m = document.createElement("span");
        m.className = `pebs-sp-marke pebs-sp-${s.phase}`;
        m.textContent = s.texte[s.phase];
        ueberschrift.appendChild(m);
        k._pebsSpMarke = m;
      }
      k._pebsSpGrund?.remove();
      if (s.phase === "fehler" && s.grund) {
        const g = document.createElement("span");
        g.className = "pebs-sp-grund";
        g.setAttribute("role", "alert");
        g.textContent = s.grund;
        if (k.parentElement) k.parentElement.appendChild(g); // unter die Knopfreihe, nicht zwischen die Knöpfe
        else k.insertAdjacentElement("afterend", g);
        k._pebsSpGrund = g;
      }
    }

    beenden() {
      clearTimeout(this.uhr);
      this.stand = null;
      this.beobachter?.disconnect();
      for (const k of this.geaendert) {
        k._pebsSpGrund?.remove();
        k._pebsSpMarke?.remove();
        if (k.isConnected && k._pebsSp) {
          k.innerHTML = k._pebsSp.html;
          k.classList.remove("pebs-sp-laeuft", "pebs-sp-ok", "pebs-sp-fehler");
          k.removeAttribute("aria-busy");
        }
        delete k._pebsSp;
        delete k._pebsSpGrund;
        delete k._pebsSpMarke;
      }
      this.geaendert.clear();
    }
  }
  PebsSpeichern.STIL = `
    .pebs-sp-laeuft { pointer-events:none; cursor:progress; animation:pebs-sp-blinken .9s ease-in-out infinite; }
    .pebs-sp-ok { background:var(--success-color, #43a047) !important; border-color:var(--success-color, #43a047) !important; color:#fff !important; }
    .pebs-sp-fehler { background:var(--error-color, #db4437) !important; border-color:var(--error-color, #db4437) !important; color:#fff !important; }
    .pebs-sp-marke { display:inline-block; margin-left:8px; padding:1px 8px; border-radius:10px; font-size:.78rem; font-weight:600; vertical-align:middle; }
    .pebs-sp-grund { display:block; flex-basis:100%; margin-top:4px; color:var(--error-color, #db4437); font-size:.8rem; line-height:1.3; }
    @keyframes pebs-sp-blinken { 50% { opacity:.35; } }
    @media (prefers-reduced-motion: reduce) { .pebs-sp-laeuft { animation:none; opacity:.6; } }
  `;

  // ------------------------------------------------------------------ Animierter Aktualisieren-Knopf (gleich in allen peBs-Karten)
  // Knöpfe, die Daten neu holen, tragen data-pebs-ak. Gedrückt dreht sich das ⟳, ein Lichtstreifen läuft über den Knopf und
  // dort steht „Wird aktualisiert …“; danach steht kurz „Aktualisiert“ mit ✓ (grün) oder „Nicht aktualisiert“ (rot, Grund
  // darunter). Läuft eine Aktualisierung im Hintergrund (Zeitplan, anderes Gerät), setzt die Karte data-pebs-ak="laeuft" –
  // dann dreht sich der Knopf ebenso (ohne ✓ am Ende). Der Zustand hängt am Merkmal des Knopfs (Aktion,
  // Kennung, Beschriftung) und übersteht das Neuzeichnen der Karte; die Drehung läuft dabei ohne Sprung weiter. Eigene
  // Texte: data-pebs-ak-text="Wird eingelesen …|Eingelesen|Nicht eingelesen" am Knopf oder optionen beim Drücken.
  // Einbinden: PebsAktualisieren.anbinden(shadowRoot) – auch für Fenster mit eigener Wurzel; mehrfaches Anbinden schadet nicht.
  // Drücken: PebsAktualisieren.anbinden(wurzel).aktualisieren(knopf, arbeit, optionen). arbeit() meldet: false = nicht
  // aktualisiert, Text = nicht aktualisiert mit Grund, Fehler werfen = nicht aktualisiert mit Fehlertext, null = abgebrochen
  // (keine Anzeige), alles andere = aktualisiert. optionen: { laeuft, ok, fehler } ersetzt die Texte; warten (ms, Standard
  // 15 s): so lange weiterdrehen, wie die Karte den Knopf danach noch als laufend zeigt.
  class PebsAktualisieren {
    static anbinden(wurzel) {
      if (!wurzel) return null;
      let a = PebsAktualisieren.gebunden.get(wurzel);
      if (!a) {
        a = new PebsAktualisieren(wurzel);
        PebsAktualisieren.gebunden.set(wurzel, a);
      }
      return a;
    }

    constructor(wurzel) {
      this.wurzel = wurzel;
      this.staende = new Map(); // Merkmal → { phase, beginn, texte, grund }
      this.extern = new Map(); // Merkmal → Beginn einer Aktualisierung, die die Karte als laufend zeigt
      this.geaendert = new Set();
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsAktualisieren.STIL);
        wurzel.adoptedStyleSheets = [...wurzel.adoptedStyleSheets, blatt];
      } catch (e) {
        /* ohne eigenen Stil: nur Symbol und Text wechseln */
      }
      this.beobachter = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => this.anwenden());
      this.anwenden();
    }

    static merkmal(knopf) {
      if (knopf._pebsAk) return knopf._pebsAk.merkmal;
      const attr = (el) => [...el.attributes]
        .filter((a) => /^(data-|id$|name$|value$|type$)/.test(a.name) && !a.name.startsWith("data-pebs-"))
        .map((a) => `${a.name}=${a.value}`).join(",");
      const teile = [`${knopf.tagName}[${attr(knopf)}]`];
      for (let el = knopf.parentElement; el; el = el.parentElement) {
        const d = el.dataset || {};
        if (d.id || d.key || d.uid) {
          teile.push(`${el.tagName}[${d.id || ""},${d.key || ""},${d.uid || ""}]`);
          break;
        }
      }
      teile.push((knopf.textContent || "").trim());
      return teile.join("|");
    }

    static texte(knopf, s) {
      const [laeuft, ok, fehler] = String(knopf.getAttribute("data-pebs-ak-text") || "").split("|");
      const eigen = Object.fromEntries(Object.entries({ laeuft, ok, fehler }).filter(([, t]) => t));
      return { ...PebsAktualisieren.TEXTE, ...eigen, ...(s ? s.texte : {}) };
    }

    // Zeigt die Karte den Knopf (nach dem Neuzeichnen) als laufend?
    laeuftExtern(merkmal) {
      if (typeof this.wurzel.querySelectorAll !== "function") return false;
      return [...this.wurzel.querySelectorAll('[data-pebs-ak="laeuft"]')].some((k) => PebsAktualisieren.merkmal(k) === merkmal);
    }

    // arbeit ausführen und den Stand am Knopf zeigen
    async aktualisieren(knopf, arbeit, optionen = {}) {
      if (!knopf || !knopf.isConnected) return arbeit();
      if (!knopf.hasAttribute("data-pebs-ak")) knopf.setAttribute("data-pebs-ak", "");
      const merkmal = PebsAktualisieren.merkmal(knopf);
      const alt = this.staende.get(merkmal);
      if (alt && alt.phase === "laeuft") return undefined; // läuft schon
      clearTimeout(alt?.uhr);
      const { warten = 15000, ...texte } = optionen || {};
      const s = { merkmal, phase: "laeuft", beginn: this.extern.get(merkmal) ?? Date.now(), grund: "", texte };
      this.staende.set(merkmal, s);
      this.anwenden();
      const start = Date.now();
      let ergebnis;
      let grund = "";
      try {
        ergebnis = await arbeit();
      } catch (e) {
        ergebnis = false;
        grund = String(e?.message || e || "");
      }
      if (ergebnis === null && !grund) {
        if (this.staende.get(merkmal) === s) this.loesen(merkmal);
        return null;
      }
      if (typeof ergebnis === "string") grund = ergebnis;
      const ok = ergebnis !== false && typeof ergebnis !== "string" && !grund;
      const rest = 1000 - (Date.now() - start); // mindestens eine Umdrehung – man sieht, dass der Druck ankam
      if (rest > 0) await new Promise((fertig) => setTimeout(fertig, rest));
      // Zeigt die Karte noch „läuft“ (Arbeit im Hintergrund), weiterdrehen, bis sie fertig meldet
      const bis = Date.now() + warten;
      while (ok && this.staende.get(merkmal) === s && Date.now() < bis && this.laeuftExtern(merkmal)) {
        await new Promise((fertig) => setTimeout(fertig, 250));
      }
      if (this.staende.get(merkmal) !== s) return ergebnis;
      this.extern.delete(merkmal); // das ✓ kommt von hier, nicht noch einmal vom Ende im Hintergrund
      s.phase = ok ? "ok" : "fehler";
      s.grund = ok ? "" : grund;
      this.anwenden();
      s.uhr = setTimeout(() => {
        if (this.staende.get(merkmal) === s) this.loesen(merkmal);
      }, ok ? 2200 : 6000);
      return ergebnis;
    }

    loesen(merkmal) {
      clearTimeout(this.staende.get(merkmal)?.uhr);
      this.staende.delete(merkmal);
      this.anwenden();
    }

    anwenden() {
      if (!this.wurzel || typeof this.wurzel.querySelectorAll !== "function") return;
      this.beobachter?.disconnect();
      try {
        const jetzt = Date.now();
        const knoepfe = [...this.wurzel.querySelectorAll("[data-pebs-ak]")];
        const gesehen = new Map(); // Merkmal → läuft laut Karte
        for (const k of knoepfe) {
          const m = PebsAktualisieren.merkmal(k);
          gesehen.set(m, gesehen.get(m) || k.getAttribute("data-pebs-ak") === "laeuft");
        }
        // Lauf im Hintergrund zu Ende (oder Knopf nicht mehr zu sehen): einfach wieder normal – das ✓ gibt es nur nach dem Drücken
        for (const m of this.extern.keys()) {
          if (!gesehen.get(m)) this.extern.delete(m);
        }
        for (const [m, laeuft] of gesehen) {
          if (laeuft && !this.extern.has(m)) this.extern.set(m, this.staende.get(m)?.beginn ?? jetzt);
        }
        for (const k of this.geaendert) {
          if (!k.isConnected) {
            k._pebsAkGrund?.remove();
            this.geaendert.delete(k);
          }
        }
        for (const k of knoepfe) {
          const m = PebsAktualisieren.merkmal(k);
          const s = this.staende.get(m);
          const phase = s ? s.phase : this.extern.has(m) ? "laeuft" : "";
          this.zeigen(k, phase, s, s?.beginn ?? this.extern.get(m) ?? jetzt);
        }
      } finally {
        this.beobachter?.observe(this.wurzel, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-pebs-ak"] });
      }
    }

    zeigen(k, phase, s, beginn) {
      if (!phase) {
        if (k._pebsAk) this.zuruecksetzen(k);
        return;
      }
      const grund = phase === "fehler" && s ? s.grund : "";
      if (!k._pebsAk) {
        k._pebsAk = {
          merkmal: PebsAktualisieren.merkmal(k), html: k.innerHTML, phase: "", grund: "",
          titel: k.getAttribute("title"), aria: k.getAttribute("aria-label"),
        };
        this.geaendert.add(k);
      }
      if (k._pebsAk.phase === phase && k._pebsAk.grund === grund) return;
      if (phase === "laeuft" && k._pebsAk.phase !== "laeuft") {
        k.style.setProperty("--pebs-ak-phase", `-${(Date.now() - beginn) % 1000}ms`); // Drehung ohne Sprung fortsetzen
      }
      k._pebsAk.phase = phase;
      k._pebsAk.grund = grund;
      const texte = PebsAktualisieren.texte(k, s);
      const vorlage = document.createElement("template");
      vorlage.innerHTML = k._pebsAk.html;
      const inhalt = vorlage.content;
      const symbol = { laeuft: "mdi:refresh", ok: "mdi:check", fehler: "mdi:alert-circle-outline" }[phase];
      let ikon = inhalt.querySelector("ha-icon");
      if (!ikon) {
        ikon = document.createElement("ha-icon");
        const anderes = inhalt.querySelector("ha-svg-icon, svg");
        if (anderes) anderes.replaceWith(ikon);
        else inhalt.prepend(ikon);
      }
      ikon.setAttribute("icon", symbol);
      ikon.classList.add("pebs-ak-ikon");
      // Beschriftung: der erste Text außerhalb des Symbols bekommt den neuen Text (Leerzeichen davor und danach bleiben),
      // weitere Texte werden leer
      let beschriftet = false;
      const gang = document.createTreeWalker(inhalt, NodeFilter.SHOW_TEXT);
      for (let t = gang.nextNode(); t; t = gang.nextNode()) {
        if (ikon.contains(t) || !t.nodeValue.trim()) continue;
        const [, vor, , nach] = t.nodeValue.match(/^(\s*)([\s\S]*?)(\s*)$/);
        t.nodeValue = beschriftet ? "" : vor + texte[phase] + nach;
        beschriftet = true;
      }
      k.replaceChildren(inhalt);
      k.classList.remove("pebs-ak-laeuft", "pebs-ak-ok", "pebs-ak-fehler");
      k.classList.add(`pebs-ak-${phase}`);
      k.classList.toggle("pebs-ak-rund", !beschriftet);
      if (phase === "laeuft") k.setAttribute("aria-busy", "true");
      else k.removeAttribute("aria-busy");
      const titel = grund ? `${texte[phase]}: ${grund}` : texte[phase];
      k.setAttribute("title", titel);
      if (!beschriftet) k.setAttribute("aria-label", titel);
      k._pebsAkGrund?.remove();
      k._pebsAkGrund = null;
      if (grund && beschriftet) {
        const g = document.createElement("span");
        g.className = "pebs-ak-grund";
        g.setAttribute("role", "alert");
        g.textContent = grund;
        if (k.parentElement) k.parentElement.appendChild(g); // unter die Knopfreihe, nicht zwischen die Knöpfe
        else k.insertAdjacentElement("afterend", g);
        k._pebsAkGrund = g;
      }
    }

    zuruecksetzen(k) {
      const a = k._pebsAk;
      k._pebsAkGrund?.remove();
      k.innerHTML = a.html;
      k.classList.remove("pebs-ak-laeuft", "pebs-ak-ok", "pebs-ak-fehler", "pebs-ak-rund");
      k.removeAttribute("aria-busy");
      k.style.removeProperty("--pebs-ak-phase");
      if (a.titel === null) k.removeAttribute("title");
      else k.setAttribute("title", a.titel);
      if (a.aria === null) k.removeAttribute("aria-label");
      else k.setAttribute("aria-label", a.aria);
      delete k._pebsAk;
      delete k._pebsAkGrund;
      this.geaendert.delete(k);
    }
  }
  PebsAktualisieren.gebunden = new WeakMap();
  PebsAktualisieren.TEXTE = { laeuft: "Wird aktualisiert …", ok: "Aktualisiert", fehler: "Nicht aktualisiert" };
  PebsAktualisieren.STIL = `
    [data-pebs-ak] { transition:transform .12s ease, background-color .25s ease, border-color .25s ease, color .25s ease; }
    [data-pebs-ak]:active { transform:scale(.94); }
    [data-pebs-ak] ha-icon { display:inline-flex; transition:transform .45s ease; }
    @media (hover: hover) {
      [data-pebs-ak]:not(.pebs-ak-laeuft, .pebs-ak-ok, .pebs-ak-fehler, :disabled):hover ha-icon { transform:rotate(180deg); }
    }
    .pebs-ak-laeuft, .pebs-ak-ok, .pebs-ak-fehler { position:relative; overflow:hidden; opacity:1 !important; }
    .pebs-ak-laeuft { pointer-events:none; cursor:progress; }
    .pebs-ak-laeuft .pebs-ak-ikon { animation:pebs-ak-drehen 1s linear infinite; animation-delay:var(--pebs-ak-phase, 0ms); }
    .pebs-ak-laeuft:not(.pebs-ak-rund)::after {
      content:""; position:absolute; inset:0; border-radius:inherit; pointer-events:none;
      background:linear-gradient(105deg, transparent 30%, rgba(255,255,255,.5) 50%, transparent 70%) no-repeat;
      background:linear-gradient(105deg, transparent 30%, color-mix(in srgb, currentColor 40%, transparent) 50%, transparent 70%) no-repeat;
      background-size:250% 100%; animation:pebs-ak-streifen 1.4s ease-in-out infinite;
    }
    .pebs-ak-laeuft.pebs-ak-rund { color:var(--primary-color, #03a9f4) !important; animation:pebs-ak-puls 1.2s ease-out infinite; }
    .pebs-ak-ok { background:var(--success-color, #43a047) !important; border-color:var(--success-color, #43a047) !important; color:#fff !important; }
    .pebs-ak-fehler { background:var(--error-color, #db4437) !important; border-color:var(--error-color, #db4437) !important; color:#fff !important;
      animation:pebs-ak-wackeln .45s ease-in-out; }
    .pebs-ak-ok .pebs-ak-ikon { animation:pebs-ak-hupf .5s cubic-bezier(.3, 1.6, .5, 1) both; }
    .pebs-ak-grund { display:block; flex-basis:100%; margin-top:4px; color:var(--error-color, #db4437); font-size:.8rem; line-height:1.3; }
    @keyframes pebs-ak-drehen { to { transform:rotate(360deg); } }
    @keyframes pebs-ak-streifen { from { background-position:130% 0; } to { background-position:-30% 0; } }
    @keyframes pebs-ak-puls {
      from { box-shadow:0 0 0 0 rgba(3, 169, 244, .45); box-shadow:0 0 0 0 color-mix(in srgb, var(--primary-color, #03a9f4) 45%, transparent); }
      to { box-shadow:0 0 0 10px rgba(3, 169, 244, 0); box-shadow:0 0 0 10px color-mix(in srgb, var(--primary-color, #03a9f4) 0%, transparent); }
    }
    @keyframes pebs-ak-hupf { from { transform:scale(.2) rotate(-120deg); opacity:0; } to { transform:none; opacity:1; } }
    @keyframes pebs-ak-wackeln { 20%, 60% { transform:translateX(-3px); } 40%, 80% { transform:translateX(3px); } }
    @media (prefers-reduced-motion: reduce) {
      .pebs-ak-laeuft .pebs-ak-ikon { animation-duration:2.5s; }
      .pebs-ak-laeuft::after, .pebs-ak-laeuft.pebs-ak-rund, .pebs-ak-ok .pebs-ak-ikon, .pebs-ak-fehler { animation:none; }
    }
  `;

  // ------------------------------------------------------------------ Zeile „Zuletzt aktualisiert“ (gleich in allen peBs-Karten)
  // Steht neben jedem Aktualisieren-Knopf: immer mit Datum und Uhrzeit, z. B. „Zuletzt aktualisiert: 27.12.2026, 17:13 Uhr“.
  // zeit: ISO-Text, Millisekunden oder leer (dann „noch nie“). Reiner Text ohne HTML.
  const pebsStand = (zeit) => {
    const d = new Date(typeof zeit === "string" ? zeit.trim().replace(/^(\d{4}-\d{2}-\d{2}) (?=\d)/, "$1T") : zeit || NaN);
    if (Number.isNaN(d.getTime())) return "Zuletzt aktualisiert: noch nie";
    const z = (n) => String(n).padStart(2, "0");
    return `Zuletzt aktualisiert: ${z(d.getDate())}.${z(d.getMonth() + 1)}.${d.getFullYear()}, ${z(d.getHours())}:${z(d.getMinutes())} Uhr`;
  };
  // ------------------------------------------------------------------ Ende „Animierter Aktualisieren-Knopf“

  // ------------------------------------------------------------------ Suchfeld bleibt beim Tippen stehen
  // Mit innerHTML verlor ein Suchfeld nach jedem Buchstaben den Cursor (die Tastatur schloss sich). Deshalb:
  // einsetzen() lässt das Suchfeld, in das gerade getippt wird, samt seinen Vorfahren stehen und ersetzt nur alles daneben
  // (passt der Aufbau nicht, wie bisher alles). setzen() wählt ein neu gezeichnetes Feld wieder aus – notfalls einen
  // Schritt später, denn die neue ha-card zeigt ihren Inhalt erst, wenn Lit gezeichnet hat; vorher wirkt focus() nicht.
  class PebsFeld {
    static einsetzen(w, html, sel) {
      const feld = sel ? w.activeElement : null;
      let vorlage = null;
      let neu = null;
      if (feld?.localName === "input" && feld.type === "search" && feld.matches(sel)) {
        vorlage = document.createElement("template");
        vorlage.innerHTML = html;
        neu = vorlage.content.querySelector(sel);
      }
      const kette = (el, wurzel) => { const k = []; for (let n = el; n && n !== wurzel; n = n.parentNode) k.unshift(n); return k; };
      const alt = neu ? kette(feld, w) : [];
      const ziel = neu ? kette(neu, vorlage.content) : [];
      if (!alt.length || alt.length !== ziel.length || alt.some((n, i) => n.localName !== ziel[i].localName)) {
        w.innerHTML = html;
        return;
      }
      let eltern = w;
      let neueEltern = vorlage.content;
      alt.forEach((bleibt, i) => {
        const ersatz = ziel[i];
        for (const n of [...eltern.childNodes]) if (n !== bleibt) n.remove();
        const kinder = [...neueEltern.childNodes];
        const stelle = kinder.indexOf(ersatz);
        for (const n of kinder.slice(0, stelle)) eltern.insertBefore(n, bleibt);
        for (const n of kinder.slice(stelle + 1)) eltern.appendChild(n);
        // Merkmale übernehmen; das Feld selbst bleibt, wie es ist, und eigene Elemente wie ha-card behalten ihre
        if (bleibt !== feld) {
          if (!bleibt.localName.includes("-")) for (const a of [...bleibt.attributes]) if (!ersatz.hasAttribute(a.name)) bleibt.removeAttribute(a.name);
          for (const a of [...ersatz.attributes]) if (bleibt.getAttribute(a.name) !== a.value) bleibt.setAttribute(a.name, a.value);
        }
        eltern = bleibt;
        neueEltern = ersatz;
      });
    }

    static setzen(w, el, a = null, b = a) {
      if (!el || w.activeElement === el) return;
      const versuch = () => {
        el.focus({ preventScroll: true });
        if (w.activeElement !== el) return false;
        try { if (a !== null && a !== undefined) el.setSelectionRange(a, b); } catch (_e) { /* nicht jedes Feld */ }
        return true;
      };
      if (versuch()) return;
      Promise.resolve(w.querySelector("ha-card")?.updateComplete).then(() => {
        if (el.isConnected && !w.activeElement) versuch();
      });
    }
  }

  // ------------------------------------------------------------------ Auswahllisten von A bis Z (gleich in allen peBs-Karten)
  // Regel des Nutzers (30.12.2026): Auswahllisten sind alphabetisch von A bis Z sortiert – deutsch, Groß/klein egal, Umlaute
  // beim Grundbuchstaben, Zahlen nach ihrem Wert. Sortiert werden alle <datalist> (Vorschläge beim Tippen) und jedes
  // <select> mit dem Attribut data-pebs-az. Oben bleiben Einträge mit leerem Wert („alle“, „automatisch“, „bitte wählen“),
  // unten Einträge zum Neuanlegen (Wert beginnt mit „+“ oder „__“, oder ist „-“). Die Auswahl bleibt erhalten. Kein
  // data-pebs-az bekommen Listen mit eigener Reihenfolge: Zeiträume, Jahre, Sortierung, Zustand, Einheiten, Stufen.
  // Eine <datalist> mit eigener Reihenfolge bekommt data-pebs-az="aus".
  // Einbinden: PebsAz.anbinden(shadowRoot) – auch für Fenster mit eigener Wurzel; mehrfaches Anbinden schadet nicht.
  class PebsAz {
    static vergleich(a, b) {
      return String(a ?? "").localeCompare(String(b ?? ""), "de", { sensitivity: "base", numeric: true });
    }

    static ordnen(wurzel) {
      for (const liste of wurzel.querySelectorAll("select[data-pebs-az], datalist")) {
        if (liste.getAttribute("data-pebs-az") === "aus") continue;
        const wahl = liste.tagName === "SELECT";
        const vorher = wahl ? liste.value : null;
        let bewegt = false;
        for (const eltern of [liste, ...liste.querySelectorAll("optgroup")]) {
          const alt = [...eltern.children].filter((o) => o.tagName === "OPTION");
          if (alt.length < 2) continue;
          const neu = alt.map((o, i) => {
            const wert = o.hasAttribute("value") ? o.getAttribute("value") : o.textContent.trim();
            const rang = !wahl ? 1 : wert === "" ? 0 : /^(\+|__)|^-$/.test(wert) ? 2 : 1;
            return { o, i, rang, text: (wahl ? o.textContent : wert || o.textContent).trim() };
          }).sort((a, b) => a.rang - b.rang || (a.rang === 1 ? PebsAz.vergleich(a.text, b.text) : 0) || a.i - b.i).map((x) => x.o);
          if (neu.every((o, i) => o === alt[i])) continue;
          const platz = alt.map((o) => { const p = document.createComment(""); eltern.replaceChild(p, o); return p; });
          platz.forEach((p, i) => eltern.replaceChild(neu[i], p));
          bewegt = true;
        }
        if (bewegt && wahl && liste.value !== vorher) liste.value = vorher;
      }
    }

    static anbinden(wurzel) {
      if (!wurzel || PebsAz.gebunden.has(wurzel) || typeof MutationObserver === "undefined") return;
      PebsAz.gebunden.add(wurzel);
      const beobachter = new MutationObserver(() => lauf());
      const lauf = () => {
        beobachter.disconnect(); // das eigene Umsortieren nicht wieder beobachten
        try { PebsAz.ordnen(wurzel); } catch (_e) { /* eine Liste, die sich nicht sortieren lässt, bleibt, wie sie ist */ }
        beobachter.observe(wurzel, { childList: true, subtree: true });
      };
      lauf();
    }
  }
  PebsAz.gebunden = new WeakSet();
  // ------------------------------------------------------------------ Ende „Auswahllisten von A bis Z“

  // ------------------------------------------------------------------ ✕ zum Leeren (gleich in allen peBs-Karten)
  // Jedes Eingabe- und Suchfeld (Text, Zahl, Suche, E-Mail, Telefon, Passwort, mehrzeilig) zeigt rechts ein ✕, sobald etwas
  // drinsteht: in Suchfeldern immer, in den anderen Feldern, solange man darin schreibt (am Rechner auch beim Darüberfahren).
  // Ein Tipp aufs ✕ leert das Feld und meldet das der Karte wie getippt: „input“ sofort, „change“ beim Verlassen des Felds –
  // oder sofort, wenn das Feld nicht ausgewählt war. Ein Suchfeld, das nicht ausgewählt war, wird dabei nicht ausgewählt
  // (am Handy geht keine Tastatur auf). Strg+Z direkt danach holt den Text zurück. Am Aufbau der Karte ändert sich nichts:
  // Das ✕ ist ein Hintergrundbild im Feld, ein Tipp in seinen Bereich wird abgefangen. Ohne ✕ bleiben Datum und Uhrzeit,
  // schreibgeschützte Felder und Felder mit data-pebs-x="aus" (z. B. mit eigenem Knopf zum Leeren).
  // Einbinden: PebsLeeren.anbinden(shadowRoot) – auch für Fenster mit eigener Wurzel; mehrfaches Anbinden schadet nicht.
  class PebsLeeren {
    static anbinden(wurzel) {
      if (!wurzel) return null;
      let l = PebsLeeren.gebunden.get(wurzel);
      if (!l) {
        l = new PebsLeeren(wurzel);
        PebsLeeren.gebunden.set(wurzel, l);
      }
      return l;
    }

    constructor(wurzel) {
      this.wurzel = wurzel;
      this.treffer = null;
      this.ueber = null;
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsLeeren.stil());
        wurzel.adoptedStyleSheets = [...(wurzel.adoptedStyleSheets || []), blatt];
      } catch (e) {
        return; // ältere Browser oder Tests ohne echtes DOM: ohne ✕
      }
      if (typeof wurzel.addEventListener !== "function") return;
      this.markieren(wurzel);
      if (typeof MutationObserver !== "undefined") {
        new MutationObserver((liste) => {
          for (const m of liste) for (const n of m.addedNodes) if (n.nodeType === 1) this.markieren(n);
        }).observe(wurzel, { childList: true, subtree: true });
      }
      const an = (art, f) => wurzel.addEventListener(art, f, true);
      an("pointerdown", (e) => this.runter(e));
      an("mousedown", (e) => {
        // Ohne frisches pointerdown hier prüfen: Am Handy schluckt der Griff zum Vergrößern niedriger Textfelder (unten rechts,
        // für Finger größer) die Berührung, nur mousedown und click kommen an (seit 28.12.2026).
        const t = this.treffer;
        if (!t || t.el !== e.target || Date.now() - t.zeit > 2500) this.runter(e);
        if (this.treffer && this.treffer.el === e.target) e.preventDefault(); // Fokus und Einfügemarke bleiben, wo sie sind
      });
      an("click", (e) => this.klick(e));
      an("pointerover", (e) => {
        if (e.pointerType === "mouse") this.breite(e.target);
      });
      an("pointermove", (e) => this.zeiger(e));
      an("pointerout", (e) => {
        if (e.target === this.ueber) this.zeiger(null);
      });
      an("focusin", (e) => this.breite(e.target));
      an("focusout", (e) => this.verlassen(e.target));
      an("input", (e) => {
        if (e.isTrusted && e.target) delete e.target._pebsLeerAlt; // danach selbst getippt: Strg+Z wie gewohnt
        if (e.target && e.target.localName === "textarea") this.breite(e.target); // Rollbalken kann dazukommen
      });
      an("change", (e) => {
        if (e.target) delete e.target._pebsLeerOffen;
      });
      an("keydown", (e) => this.taste(e));
    }

    static feld(el) {
      if (!el || el.nodeType !== 1) return false;
      if (el.localName === "textarea") return true;
      return el.localName === "input" && PebsLeeren.TYPEN.includes(el.type);
    }

    static suche(el) {
      if (el.type === "search" || el.getAttribute("role") === "searchbox") return true;
      const d = el.dataset ? Object.values(el.dataset) : [];
      const text = [el.name, el.getAttribute("class"), el.getAttribute("aria-label"), el.getAttribute("placeholder"), ...d].join(" ");
      return /such|search|filter/i.test(text);
    }

    // Felder kennzeichnen; ohne Platzhalter bekommen sie einen leeren, damit :placeholder-shown „leer“ anzeigt
    markieren(knoten) {
      const liste = PebsLeeren.feld(knoten) ? [knoten] : knoten.querySelectorAll ? knoten.querySelectorAll("input, textarea") : [];
      for (const el of liste) {
        if (!PebsLeeren.feld(el) || el.hasAttribute("data-pebs-x")) continue;
        const suche = PebsLeeren.suche(el);
        el.setAttribute("data-pebs-x", suche ? "suche" : "");
        if (!(el.getAttribute("placeholder") || "").trim()) el.setAttribute("placeholder", " ");
        if (suche && el.isConnected) this.breite(el);
      }
    }

    aktiv(el) {
      const a = el && el.getAttribute("data-pebs-x");
      return a !== null && a !== undefined && a !== "aus";
    }

    // Schmale Felder bekommen ein kleineres ✕; in mehrzeiligen Feldern rückt es links neben den Rollbalken
    breite(el) {
      if (!PebsLeeren.feld(el) || !this.aktiv(el)) return;
      if (el.localName === "textarea") {
        const st = getComputedStyle(el);
        const rb = el.offsetWidth - el.clientWidth - (parseFloat(st.borderLeftWidth) || 0) - (parseFloat(st.borderRightWidth) || 0);
        const neu = rb > 0 ? `${rb}px` : "";
        if (el.style.getPropertyValue("--pebs-x-rb") !== neu) {
          if (neu) el.style.setProperty("--pebs-x-rb", neu);
          else el.style.removeProperty("--pebs-x-rb");
        }
        return;
      }
      const w = el.offsetWidth;
      if (w) el.toggleAttribute("data-pebs-x-eng", w < 110);
    }

    leer(el) {
      try {
        return el.matches(":placeholder-shown");
      } catch (e) {
        return !el.value;
      }
    }

    // Ist das ✕ gerade zu sehen?
    sichtbar(el, e) {
      if (!this.aktiv(el) || el.readOnly || el.disabled || this.leer(el)) return false;
      if (el.getAttribute("data-pebs-x") === "suche" || this.wurzel.activeElement === el) return true;
      if (!e || e.pointerType !== "mouse") return false;
      try {
        return matchMedia("(any-hover: hover)").matches;
      } catch (x) {
        return true;
      }
    }

    // Liegt der Zeiger auf dem ✕? Rechts im Feld, bei mehrzeiligen Feldern oben rechts
    imX(el, e) {
      const r = el.getBoundingClientRect();
      if (!r.width) return false;
      const st = getComputedStyle(el);
      const rechts = el.localName === "textarea" // mehrzeilig: links vom Rollbalken
        ? r.left + (parseFloat(st.borderLeftWidth) || 0) + el.clientWidth
        : r.right - (parseFloat(st.borderRightWidth) || 0);
      const breite = el.hasAttribute("data-pebs-x-eng") ? 26 : 34;
      if (e.clientX < rechts - breite || e.clientX > rechts + 1) return false;
      if (el.localName === "textarea") return e.clientY <= r.top + (parseFloat(st.borderTopWidth) || 0) + 34;
      return true;
    }

    runter(e) {
      this.treffer = null;
      const el = e.target;
      if (e.button || !PebsLeeren.feld(el) || !this.sichtbar(el, e) || !this.imX(el, e)) return;
      this.treffer = { el, fokus: this.wurzel.activeElement === el, zeit: Date.now() };
    }

    klick(e) {
      const t = this.treffer;
      this.treffer = null;
      if (!t || t.el !== e.target || e.button || Date.now() - t.zeit > 2500 || !this.imX(t.el, e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.leeren(t.el, t.fokus);
    }

    leeren(el, fokus) {
      el._pebsLeerAlt = el.value;
      el.value = "";
      this.melden(el, fokus);
      if (fokus && !el.isConnected) this.wiederfinden(el); // die Karte hat das Feld neu gezeichnet: dort weiterschreiben
    }

    // input sofort; change beim Verlassen des Felds wie beim Tippen – oder sofort, wenn es nicht ausgewählt ist
    melden(el, fokus) {
      let ereignis;
      try {
        ereignis = new InputEvent("input", { bubbles: true, composed: true, inputType: "deleteContentBackward" });
      } catch (x) {
        ereignis = new Event("input", { bubbles: true, composed: true });
      }
      el.dispatchEvent(ereignis);
      if (fokus && el.isConnected && this.wurzel.activeElement === el) el._pebsLeerOffen = true;
      else el.dispatchEvent(new Event("change", { bubbles: true }));
    }

    verlassen(el) {
      if (!el || !el._pebsLeerOffen) return;
      delete el._pebsLeerOffen;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }

    wiederfinden(alt) {
      const merkmal = (el) => [el.localName, el.type, el.name, el.getAttribute("class"),
        ...[...el.attributes].filter((a) => a.name.startsWith("data-") && !a.name.startsWith("data-pebs-x")).map((a) => `${a.name}=${a.value}`)].join("|");
      const m = merkmal(alt);
      const gleich = [...this.wurzel.querySelectorAll("input, textarea")].filter((el) => merkmal(el) === m);
      if (gleich.length === 1) {
        try {
          gleich[0].focus({ preventScroll: true });
        } catch (x) {
          /* nichts */
        }
      }
    }

    // Strg+Z gleich nach dem Leeren holt den Text zurück
    taste(e) {
      const el = e.target;
      if (!el || el._pebsLeerAlt === undefined || el.value !== "") return;
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase() !== "z") return;
      e.preventDefault();
      const alt = el._pebsLeerAlt;
      delete el._pebsLeerAlt;
      el.value = alt;
      const offen = el._pebsLeerOffen;
      delete el._pebsLeerOffen;
      el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      if (!offen) el.dispatchEvent(new Event("change", { bubbles: true })); // war das Leeren schon gemeldet, auch das Zurückholen
    }

    // Maus über dem ✕: Hand als Zeiger, ✕ dunkler
    zeiger(e) {
      const el = e && e.pointerType === "mouse" && PebsLeeren.feld(e.target) && this.sichtbar(e.target, e) && this.imX(e.target, e)
        ? e.target : null;
      if (el === this.ueber) return;
      if (this.ueber) this.ueber.removeAttribute("data-pebs-x-ueber");
      this.ueber = el;
      if (el) el.setAttribute("data-pebs-x-ueber", "");
    }

    static stil() {
      const bild = (deckung) => `url("data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><circle cx='12' cy='12' r='10' fill='#7a7a7a' fill-opacity='${deckung}'/>`
        + "<path d='M8.2 8.2l7.6 7.6M15.8 8.2l-7.6 7.6' stroke='#fff' stroke-width='2.2' stroke-linecap='round'/></svg>")}")`;
      const v = '[data-pebs-x]:not([data-pebs-x="aus"]):not(:placeholder-shown):read-write';
      const zu = (z) => [`${v}:is(:focus, [data-pebs-x="suche"])${z}`];
      const ueber = (z) => [`${v}:hover${z}`];
      const regel = (sel, inhalt) => `${sel.join(", ")} { ${inhalt} }`;
      const an = `padding-right:30px !important; background-image:${bild(0.6)} !important; background-repeat:no-repeat !important;
        background-size:18px 18px !important; background-position:right 7px center !important; background-origin:padding-box !important;`;
      const eng = "padding-right:24px !important; background-size:15px 15px !important; background-position:right 5px center !important;";
      const oben = "background-position:right calc(7px + var(--pebs-x-rb, 0px)) top 7px !important;";
      const ohneDreher = "-webkit-appearance:none; appearance:none; margin:0;";
      return `
        ${regel(zu(""), an)}
        ${regel(zu("[data-pebs-x-eng]"), eng)}
        ${regel(zu("").map((s) => `textarea${s}`), oben)}
        ${regel(zu("[data-pebs-x-eng]").map((s) => `input[type="number"]${s}::-webkit-inner-spin-button`), ohneDreher)}
        @media (any-hover: hover) {
          ${regel(ueber(""), an)}
          ${regel(ueber("[data-pebs-x-eng]"), eng)}
          ${regel(ueber("").map((s) => `textarea${s}`), oben)}
          ${regel(ueber("[data-pebs-x-eng]").map((s) => `input[type="number"]${s}::-webkit-inner-spin-button`), ohneDreher)}
          ${v}[data-pebs-x-ueber] { cursor:pointer !important; background-image:${bild(0.9)} !important; }
        }
        textarea[data-pebs-x]:not([data-pebs-x="aus"]):read-write { padding-right:30px !important; }
        input[type="search"][data-pebs-x]:not([data-pebs-x="aus"])::-webkit-search-cancel-button { -webkit-appearance:none; appearance:none; display:none; }
      `;
    }
  }
  PebsLeeren.TYPEN = ["text", "search", "number", "email", "url", "tel", "password"];
  PebsLeeren.gebunden = new WeakMap();
  // ------------------------------------------------------------------ Ende „✕ zum Leeren“

  // ------------------------------------------------------------------ Markieren und kopieren (gleich in allen peBs-Karten)
  // Home Assistant sperrt im Dashboard das Markieren (hui-root: user-select:none). Der Baustein macht Texte und Zahlen der
  // Karte wieder markierbar (am Handy lange drücken, am Rechner ziehen oder doppelklicken); Knöpfe, Reiter und Schalter
  // bleiben ausgenommen. Solange etwas markiert oder ein Zettel offen ist, hält halten() das Neuzeichnen an und holt es
  // danach nach. Der Klick am Ende einer Markierung löst nichts aus. In Diagrammen öffnet ein Tipp auf einen Teil mit
  // data-tip (HTML) oder SVG-<title> einen Zettel mit den Werten: Er bleibt stehen, bis woanders getippt wird, lässt sich
  // markieren und kopiert mit „Kopieren“ alles. zeigen(html|{text}, ereignis, element[, behaelter]) öffnet ihn auch für eigene Tooltips.
  // Optionen: nurIn = nur diese Teile markierbar, tips = eigene Tooltips der Karte (bei offenem Zettel ausgeblendet),
  // aktionen = weitere Teile, die selbst etwas tun (dort kein Zettel), titel = auch der Hinweistext (title) von HTML-Teilen.
  class PebsMarkieren {
    constructor(wurzel, optionen = {}) {
      this.wurzel = wurzel;
      this.opt = optionen;
      this.wartet = new Map(); // aufgeschobenes Neuzeichnen, je Aufruf nur das letzte
      this.zettelEl = null;
      this.tippsBlatt = null;
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsMarkieren.stil(optionen));
        const neu = [blatt];
        if (optionen.tips) {
          this.tippsBlatt = new CSSStyleSheet();
          this.tippsBlatt.replaceSync(`${optionen.tips} { visibility:hidden !important; }`);
          this.tippsBlatt.disabled = true;
          neu.push(this.tippsBlatt);
        }
        wurzel.adoptedStyleSheets = [...(wurzel.adoptedStyleSheets || []), ...neu];
      } catch (e) {
        /* ältere Browser: ohne eigenen Stil */
      }
      if (!wurzel || typeof wurzel.addEventListener !== "function") return; // ohne echtes DOM (Tests)
      wurzel.addEventListener("pointerdown", (e) => this._runter(e), true);
      wurzel.addEventListener("click", (e) => this._klickVorher(e), true);
      wurzel.addEventListener("click", (e) => this._klickNachher(e));
      PebsMarkieren.global();
    }

    static stil(o) {
      return `${o.nurIn || ":host"} { -webkit-user-select:text; user-select:text; -webkit-touch-callout:default; }
      ${PebsMarkieren.NICHT_MARKIERBAR} { -webkit-user-select:none; user-select:none; }
      input, textarea, [contenteditable]:not([contenteditable="false"]) { -webkit-user-select:text; user-select:text; }
      .pebs-mk-zettel { position:absolute; z-index:30; box-sizing:border-box; min-width:130px; max-width:min(300px, calc(100% - 8px));
        padding:8px 10px 6px; border-radius:10px; border:1px solid var(--divider-color, #ddd); text-align:left; white-space:normal;
        background:var(--card-background-color, var(--ha-card-background, #fff)); color:var(--primary-text-color, #212121);
        box-shadow:0 4px 14px rgba(0,0,0,.22); font-size:.82rem; line-height:1.4; font-weight:normal; letter-spacing:normal;
        -webkit-user-select:text; user-select:text; pointer-events:auto; cursor:auto; }
      .pebs-mk-inhalt { overflow-wrap:anywhere; }
      .pebs-mk-inhalt.pebs-mk-text { white-space:pre-line; }
      .pebs-mk-leiste { display:flex; justify-content:flex-end; gap:6px; margin-top:6px; }
      .pebs-mk-zettel button { all:unset; display:inline-flex; align-items:center; box-sizing:border-box; padding:3px 10px; min-height:26px;
        border-radius:13px; border:1px solid var(--divider-color, #ddd); font:inherit; font-size:.78rem; line-height:1.2;
        color:var(--primary-color, #03a9f4); background:transparent; cursor:pointer; -webkit-user-select:none; user-select:none; }
      .pebs-mk-zettel button:focus-visible { outline:2px solid var(--primary-color, #03a9f4); outline-offset:1px; }
      .pebs-mk-zettel button.pebs-mk-zu { color:var(--secondary-text-color, #727272); }`;
    }

    // Markierter Text in dieser Karte?
    markiert() {
      let s = null;
      try {
        s = this.wurzel.getSelection ? this.wurzel.getSelection() : document.getSelection();
      } catch (e) {
        s = null;
      }
      if (!s || s.isCollapsed || !s.rangeCount || !String(s).trim()) return false;
      const drin = (n) => !!n && (n === this.wurzel.host || this.wurzel.contains(n));
      if (drin(s.anchorNode) || drin(s.focusNode)) return true;
      try {
        const r = s.getComposedRanges ? s.getComposedRanges({ shadowRoots: [this.wurzel] })[0] : null;
        return !!r && (drin(r.startContainer) || drin(r.endContainer));
      } catch (e) {
        return false;
      }
    }

    belegt() {
      if (this.zettelEl && !this.zettelEl.isConnected) this.zettelZu(false);
      return !!this.zettelEl || this.markiert();
    }

    // Am Anfang des Neuzeichnens: if (this._mk.halten(() => this._render())) return; – später kommt jeder Aufruf einmal dran
    halten(weiter) {
      if (!this.belegt()) return false;
      const k = String(weiter);
      this.wartet.delete(k);
      this.wartet.set(k, weiter);
      PebsMarkieren.wartende.add(this);
      return true;
    }

    nachholen() {
      if (PebsMarkieren.unten || this.belegt()) return;
      PebsMarkieren.wartende.delete(this);
      const alle = [...this.wartet.values()];
      this.wartet.clear();
      alle.forEach((f) => {
        try {
          f();
        } catch (e) {
          console.error(e);
        }
      });
    }

    // Knopf antippen beendet die Markierung, damit er wirkt; in Text tippen erledigt der Browser selbst
    _runter(e) {
      if (e.button || !this.markiert()) return;
      let weg = !!this.opt.nurIn;
      for (const el of e.composedPath()) {
        if (el === this.wurzel) break;
        if (!el || el.nodeType !== 1) continue;
        if (el.matches(PebsMarkieren.STEUERUNG)) {
          weg = true;
          break;
        }
        const st = getComputedStyle(el);
        const us = st.userSelect || st.webkitUserSelect;
        if (us && us !== "auto") {
          weg = us === "none";
          break;
        }
      }
      if (weg) {
        try {
          document.getSelection().removeAllRanges();
        } catch (e2) {
          /* nichts */
        }
      }
    }

    // Ende einer Markierung (ziehen, doppelt oder dreifach klicken): nicht auf- und zuklappen oder auswählen
    _klickVorher(e) {
      if (e.button || !this.markiert()) return;
      let zusammenfassung = false;
      for (const el of e.composedPath()) {
        if (el === this.wurzel) break;
        if (!el || el.nodeType !== 1) continue;
        if (el.matches(PebsMarkieren.STEUERUNG)) return;
        if (el.localName === "summary") zusammenfassung = true;
      }
      e.stopImmediatePropagation();
      e.stopPropagation();
      if (zusammenfassung) e.preventDefault();
    }

    _klickNachher(e) {
      if (e.button || this.markiert()) return;
      let quelle = null;
      for (const el of e.composedPath()) {
        if (el === this.wurzel) break;
        if (!el || el.nodeType !== 1) continue;
        if (el.classList.contains("pebs-mk-zettel") || el.matches(PebsMarkieren.AKTION)) return;
        if (this.opt.aktionen && el.matches(this.opt.aktionen)) return;
        if (!quelle) quelle = PebsMarkieren.quelle(el, this.opt.titel);
      }
      if (!quelle) return;
      // erst nach den Klick-Handlern der Karte: zeichnet sie dabei neu, war es eine Aktion – dann kein Zettel
      const pfad = e.composedPath();
      const ort = { clientX: e.clientX, clientY: e.clientY, composedPath: () => pfad };
      setTimeout(() => {
        if (quelle.el.isConnected && !this.markiert()) {
          this.zeigen(quelle.html != null ? quelle.html : { text: quelle.text }, ort, quelle.el);
        }
      }, 0);
    }

    static quelle(el, mitTitel) {
      const tip = el.getAttribute("data-tip");
      if (tip && tip.trim()) return { el, html: tip };
      if (typeof SVGElement !== "undefined" && el instanceof SVGElement) {
        const t = [...el.children].find((k) => k.localName === "title");
        const text = t ? t.textContent.trim() : "";
        if (text) return { el, text };
      }
      const titel = mitTitel ? (el.getAttribute("title") || "").trim() : "";
      return titel ? { el, text: titel } : null;
    }

    // Zettel mit den Werten (html: Text mit HTML der Karte, sonst { text }); behaelter: wohin (auch die Wurzel selbst)
    zeigen(inhaltWert, ereignis, el, behaelter) {
      this.zettelZu(false);
      const pfad = ereignis && ereignis.composedPath ? ereignis.composedPath() : [];
      // Kind ohne eigenes Schatten-DOM (dort würde der Zettel nicht gezeigt), sonst die Wurzel selbst
      const ohne = (x) => x && x.nodeType === 1 && !x.shadowRoot && !/^(style|link|script|template)$/.test(x.localName);
      behaelter = behaelter
        || pfad.find((x) => x && x.localName === "ha-card" && this.wurzel.contains(x))
        || (el && el.closest && el.closest("ha-card"))
        || this.wurzel.querySelector("ha-card")
        || [...this.wurzel.children].find(ohne)
        || this.wurzel;
      const mass = behaelter.host || behaelter; // an der Wurzel selbst: an der Karte messen
      const z = document.createElement("div");
      z.className = "pebs-mk-zettel";
      z.setAttribute("role", "dialog");
      z.setAttribute("aria-label", "Werte");
      z.innerHTML = '<div class="pebs-mk-inhalt"></div><div class="pebs-mk-leiste">'
        + '<button type="button" class="pebs-mk-kopieren">Kopieren</button>'
        + '<button type="button" class="pebs-mk-zu" title="Schließen" aria-label="Schließen">✕</button></div>';
      const inhalt = z.firstElementChild;
      if (typeof inhaltWert === "string") inhalt.innerHTML = inhaltWert;
      else {
        inhalt.textContent = (inhaltWert && inhaltWert.text) || "";
        inhalt.classList.add("pebs-mk-text");
      }
      z.querySelector(".pebs-mk-kopieren").addEventListener("click", async (ev) => {
        ev.stopPropagation();
        const k = ev.currentTarget;
        const ok = await PebsMarkieren.kopieren(inhalt.innerText.trim());
        k.textContent = ok ? "✓ Kopiert" : "✗ Nicht kopiert";
        clearTimeout(k._uhr);
        k._uhr = setTimeout(() => { k.textContent = "Kopieren"; }, 1800);
      });
      z.querySelector(".pebs-mk-zu").addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.zettelZu();
      });
      if (getComputedStyle(mass).position === "static") mass.style.position = "relative";
      behaelter.appendChild(z);
      this.zettelEl = z;
      PebsMarkieren.offen.add(this);
      if (this.tippsBlatt) this.tippsBlatt.disabled = false;
      this._legen(z, mass, ereignis, el);
    }

    _legen(z, b, e, el) {
      const er = el && el.getBoundingClientRect ? el.getBoundingClientRect() : b.getBoundingClientRect();
      const x = e && e.clientX ? e.clientX : er.left + er.width / 2;
      const y = e && e.clientY ? e.clientY : er.top + er.height / 2;
      const br = b.getBoundingClientRect();
      const ox = br.left + b.clientLeft;
      const oy = br.top + b.clientTop;
      const zb = z.offsetWidth;
      const zh = z.offsetHeight;
      const bb = b.clientWidth;
      const bh = b.clientHeight;
      const links = Math.max(4, Math.min(x - ox - zb / 2, bb - zb - 4));
      let oben = y - oy + 16;
      if (oben + zh > bh - 4 && y - oy - zh - 16 >= 4) oben = y - oy - zh - 16;
      const st = getComputedStyle(b);
      const schneidet = st.overflowX !== "visible" || st.overflowY !== "visible";
      if (schneidet && (oben + zh > bh - 2 || oben < 2 || zb > bb - 8)) {
        // Karte zu klein und schneidet ab: über allem am Bildschirm festmachen
        z.style.position = "fixed";
        const fl = Math.max(4, Math.min(x - zb / 2, window.innerWidth - zb - 4));
        const fo = y + 16 + zh > window.innerHeight - 4 ? Math.max(4, y - zh - 16) : y + 16;
        z.style.left = `${fl}px`;
        z.style.top = `${fo}px`;
        const ist = z.getBoundingClientRect(); // ein Vorfahr mit transform verschiebt „fixed“ – ausgleichen
        z.style.left = `${2 * fl - ist.left}px`;
        z.style.top = `${2 * fo - ist.top}px`;
        return;
      }
      z.style.left = `${links}px`;
      z.style.top = `${oben}px`;
    }

    zettelZu(nachholen = true) {
      if (this.zettelEl) this.zettelEl.remove();
      this.zettelEl = null;
      PebsMarkieren.offen.delete(this);
      if (this.tippsBlatt) this.tippsBlatt.disabled = true;
      if (nachholen) PebsMarkieren.spaeter();
    }

    static async kopieren(text) {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch (e) {
        /* weiter mit dem alten Weg */
      }
      const feld = document.createElement("textarea");
      feld.value = text;
      feld.setAttribute("readonly", "");
      feld.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
      document.body.appendChild(feld);
      feld.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (e) {
        ok = false;
      }
      feld.remove();
      return ok;
    }

    static spaeter(ms = 150) {
      clearTimeout(PebsMarkieren.uhr);
      PebsMarkieren.uhr = setTimeout(() => [...PebsMarkieren.wartende].forEach((m) => m.nachholen()), ms);
    }

    static global() {
      if (PebsMarkieren.bereit || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
      PebsMarkieren.bereit = true;
      document.addEventListener("selectionchange", () => PebsMarkieren.spaeter());
      window.addEventListener("pointerdown", (e) => {
        PebsMarkieren.unten = true;
        const pfad = e.composedPath();
        [...PebsMarkieren.offen].forEach((m) => {
          if (!pfad.includes(m.zettelEl)) m.zettelZu();
        });
        // Tipp außerhalb einer wartenden Karte beendet deren Markierung – wo nichts markierbar ist, hebt der Browser
        // sie sonst nicht auf und die Karte bliebe angehalten
        if (!e.button) {
          [...PebsMarkieren.wartende].forEach((m) => {
            if (!pfad.includes(m.wurzel.host) && m.markiert()) {
              try {
                document.getSelection().removeAllRanges();
              } catch (e2) {
                /* nichts */
              }
            }
          });
        }
      }, true);
      const hoch = () => {
        PebsMarkieren.unten = false;
        PebsMarkieren.spaeter(300);
      };
      window.addEventListener("pointerup", hoch, true);
      window.addEventListener("pointercancel", hoch, true);
      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape") [...PebsMarkieren.offen].forEach((m) => m.zettelZu());
      }, true);
    }
  }
  PebsMarkieren.wartende = new Set();
  PebsMarkieren.offen = new Set();
  PebsMarkieren.unten = false;
  PebsMarkieren.LEER = { halten: () => false, zeigen() {}, zettelZu() {}, markiert: () => false };
  PebsMarkieren.STEUERUNG = "button, a[href], input, select, textarea, label, option, [role=tab], [role=link], [role=menuitem], "
    + "[role=option], [role=checkbox], [role=switch], [role=slider], [contenteditable]:not([contenteditable=false]), ha-icon-button, "
    + "ha-button, mwc-button, ha-switch, ha-checkbox, ha-radio, ha-select, ha-textfield, ha-slider, ha-formfield";
  PebsMarkieren.AKTION = `${PebsMarkieren.STEUERUNG}, summary, [role=button], [data-aktion], [data-action], [data-a], [data-tab], [data-pick], [onclick]`;
  PebsMarkieren.NICHT_MARKIERBAR = "button, label, select, option, [role=tab], [role=switch], [role=checkbox], [draggable=true], "
    + "ha-icon, ha-svg-icon, ha-state-icon, ha-icon-button, ha-button, mwc-button, ha-switch, ha-checkbox, ha-radio, ha-slider, ha-select";
  // ------------------------------------------------------------------ Ende „Markieren und kopieren“

  // ------------------------------------------------------------------ Weitergeben (gleich in allen peBs-Karten)
  // Unter jeder Einschätzung und jedem Eintrag – Befunden, Hinweisen, Empfehlungen, Fristen, Buchungen, Antworten von
  // Claude … – stehen vier Knöpfe: „Kopieren“ legt Titel und Text in die Zwischenablage (auch ohne HTTPS). „Teilen“ schickt
  // sie an eine App: in der Android-App von Home Assistant über die Android-Auswahl „Teilen mit …“ (ein intent:-Link, den
  // die App an Android weiterreicht), im Browser mit HTTPS über die Teilen-Funktion des Systems, sonst wird kopiert.
  // „Als Aufgabe“ öffnet das Formular „Neue Aufgabe“ von peBs Familienaufgaben vorausgefüllt über der Seite (ohne
  // Familienaufgaben fehlt der Knopf). „Claude fragen“ schickt eine Frage samt Text des Eintrags an den peBs Assistenten
  // (Dienst frage); dieselbe Claude-Aufgabe, die dort die Dokumente auswertet, beantwortet sie. Frage, Stand und Antwort
  // stehen danach unter dem Eintrag (Websocket pebs_assistent/fragen) – die Antwort wieder mit Kopieren, Teilen, Als
  // Aufgabe. Unter der letzten Antwort steht „Antworten“: Das Feld öffnet sich genau dort, die Antwort geht mit
  // antwort_auf als weitere Frage zum selben Eintrag (Assistent ab 1.68.0). Mit erledigen = { domain, ziel, was } – nur
  // bei Einträgen, die sich abhaken lassen, z. B. offenen Hinweisen – darf Claude den Eintrag abhaken, wenn die Frage
  // sagt, dass er erledigt ist: Der Assistent ruft dann <domain>.eintrag_erledigt auf (ziel, auftrag, grund, antwort →
  // ok, text, ziele); das Ergebnis steht unter der Antwort, mit „Rückgängig“ (Dienst auftrag, aktion erledigt_zurueck).
  // Angelegte Aufgaben merkt sich peBs Familienaufgaben (ab 1.13.0, Feld „verweis“ = Schlüssel des Eintrags,
  // Dienst verweise): Unter dem Eintrag steht dann auf jedem Gerät „Als Aufgabe angelegt: …“ mit Link, erledigte mit
  // „erledigt“, gelöschte nicht mehr (bei älteren Fassungen nur auf dem Gerät, das sie angelegt hat).
  // Karte: PebsWeitergeben.knoepfe(this, { id, titel, text, quelle, tags, aufgabe, notiz, kopieren, betreff, frist,
  // geplant, fragen, dom }[, { klasse, kompakt }]) gibt die Leiste als HTML zurück – id = fester Schlüssel des Eintrags
  // (sonst der Titel), quelle = Name der Integration, aufgabe = Titel der Aufgabe (sonst titel), notiz = Notiz der Aufgabe
  // (sonst Titel, Text und Herkunft), kopieren = nur dieser Text beim Kopieren, frist bzw. geplant = Frist bzw. Termin der
  // Aufgabe (JJJJ-MM-TT; vergangene Daten bleiben leer), fragen: false = ohne „Claude fragen“ (z. B. wo die Karte eigene
  // Rückfragen hat), dom: true bzw. ein CSS-Selektor = den Text erst beim Tippen aus dem umgebenden Bereich lesen (was
  // dort zu sehen ist, ohne Knöpfe und Eingabefelder) – für Abschnitte, deren Text sich schwer zusammensetzen lässt.
  // Klicks und Eingaben fängt der Baustein selbst an this.shadowRoot ab, in der Erfassungsphase – so klappt ein
  // umgebender Klick-Bereich nichts auf oder zu. PebsWeitergeben.text(...teile) setzt Zeilen ohne leere Teile zusammen.
  class PebsWeitergeben {
    static knoepfe(karte, e, opt = {}) {
      if (!karte || !e || !(e.titel || e.text)) return "";
      const k = PebsWeitergeben.schluessel(e);
      PebsWeitergeben.ablegen(karte, k, e);
      PebsWeitergeben.binden(karte);
      if (!PebsWeitergeben.karten) PebsWeitergeben.karten = new Set();
      PebsWeitergeben.karten.add(karte);
      PebsWeitergeben.verweiseLaden(karte);
      const esc = PebsWeitergeben.esc;
      const knopf = (art, icon, text, hinweis) => `<button type="button" class="pebs-wg-knopf" data-pebs-wg="${art}" data-pebs-wg-k="${k}" title="${esc(hinweis)}"><ha-icon icon="${icon}"></ha-icon><span>${text}</span></button>`;
      const fragen = PebsWeitergeben.fragenDa(karte, e);
      if (fragen) PebsWeitergeben.fragenLaden(karte, e.quelle);
      const klassen = ["pebs-wg", opt.klasse || "", opt.kompakt ? "pebs-wg-kompakt" : ""].filter(Boolean).join(" ");
      return `<div class="${esc(klassen)}" data-pebs-wg-leiste="${k}">`
        + knopf("kopieren", "mdi:content-copy", "Kopieren", "Text in die Zwischenablage kopieren")
        + knopf("teilen", "mdi:share-variant", "Teilen", "An eine App senden, z. B. WhatsApp oder E-Mail")
        + (PebsWeitergeben.aufgabenDa(karte) ? knopf("aufgabe", "mdi:clipboard-plus-outline", "Als Aufgabe", "Als Aufgabe in peBs Familienaufgaben anlegen – das Formular öffnet sich vorausgefüllt") : "")
        + (fragen ? knopf("fragen", "mdi:chat-question-outline", "Claude fragen", "Frage zu diesem Eintrag an Claude – die Antwort erscheint hier") : "")
        + `<div class="pebs-wg-unten" data-pebs-wg-unten="${k}">${PebsWeitergeben.untenHtml(karte, k, e)}</div></div>`;
    }

    // Zeilen zusammensetzen: leere Teile fallen weg, Listen werden aufgelöst
    static text(...teile) {
      return teile.flat(3).map((t) => (t === null || t === undefined || t === false ? "" : String(t).trim())).filter(Boolean).join("\n");
    }

    static schluessel(e) {
      const s = `${e.quelle || ""}|${e.id || e.titel || e.text || ""}`;
      let h = 0x811c9dc5;
      for (let i = 0; i < s.length; i += 1) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
      }
      return `w${h.toString(36)}`;
    }

    static ablegen(karte, k, e) {
      if (!karte.__pebsWg) karte.__pebsWg = new Map();
      const m = karte.__pebsWg;
      m.delete(k);
      m.set(k, e);
      if (m.size > 800) [...m.keys()].slice(0, 400).forEach((alt) => m.delete(alt));
    }

    static binden(karte) {
      const w = karte.shadowRoot;
      if (!w || typeof w.addEventListener !== "function") return;
      if (!w.__pebsWgBlatt) {
        try {
          w.__pebsWgBlatt = new CSSStyleSheet();
          w.__pebsWgBlatt.replaceSync(PebsWeitergeben.STIL);
        } catch (x) {
          w.__pebsWgBlatt = "ohne"; // ältere Browser: ohne eigenen Stil
        }
      }
      // Setzt eine Karte ihre Stile später neu, den eigenen wieder dazunehmen
      if (w.__pebsWgBlatt !== "ohne" && Array.isArray(w.adoptedStyleSheets) && !w.adoptedStyleSheets.includes(w.__pebsWgBlatt)) {
        try {
          w.adoptedStyleSheets = [...w.adoptedStyleSheets, w.__pebsWgBlatt];
        } catch (x) {
          /* ohne eigenen Stil */
        }
      }
      if (w.__pebsWgAn) return;
      w.__pebsWgAn = true;
      w.addEventListener("click", (ev) => {
        const el = ev.target && ev.target.closest ? ev.target.closest("[data-pebs-wg]") : null;
        if (el) {
          ev.preventDefault();
          ev.stopPropagation();
          PebsWeitergeben.klick(karte, el);
        } else if (ev.target && ev.target.closest && ev.target.closest(".pebs-wg-form")) {
          ev.stopPropagation(); // Tipp ins Frage-Feld: nichts auf- oder zuklappen
        }
      }, true);
      // Eingaben im Frage-Feld merken (übersteht das Neuzeichnen der Karte) und nicht an die Karte weitergeben
      const eingabe = (ev) => {
        const el = ev.target;
        if (!el || !el.dataset || !el.dataset.pebsWgFeld) return;
        ev.stopPropagation();
        const f = karte.__pebsWgFrage;
        if (f) f[el.dataset.pebsWgFeld] = el.value;
        PebsWeitergeben.schreibmarke(karte, el);
      };
      w.addEventListener("input", eingabe, true);
      w.addEventListener("change", eingabe, true);
      w.addEventListener("keydown", (ev) => {
        if (ev.target && ev.target.dataset && ev.target.dataset.pebsWgFeld) ev.stopPropagation();
      }, true);
      ["focusin", "keyup", "pointerup"].forEach((art) => w.addEventListener(art, (ev) => PebsWeitergeben.schreibmarke(karte, ev.target), true));
      // Verlässt man das Frage-Feld selbst (es ist danach noch da), bleibt es beim Neuzeichnen unausgewählt
      w.addEventListener("focusout", (ev) => {
        const el = ev.target;
        if (!el || !el.dataset || el.dataset.pebsWgFeld !== "text") return;
        setTimeout(() => {
          const f = karte.__pebsWgFrage;
          if (f && el.isConnected && w.activeElement !== el) f.tippt = 0;
        }, 0);
      }, true);
      // Zeichnet die Karte neu, während im Frage-Feld getippt wird: Feld wieder auswählen, Schreibmarke an dieselbe Stelle
      if (!w.__pebsWgBeobachter && typeof MutationObserver === "function") {
        w.__pebsWgBeobachter = new MutationObserver(() => {
          const f = karte.__pebsWgFrage;
          if (!f || !f.tippt || Date.now() - f.tippt > 300000) return;
          const feld = w.querySelector(`[data-pebs-wg-unten="${f.k}"] textarea`);
          if (!feld || w.activeElement === feld || (w.activeElement && w.activeElement !== feld)) return;
          const pos = Math.min(typeof f.pos === "number" ? f.pos : feld.value.length, feld.value.length);
          try {
            feld.focus({ preventScroll: true }); // löst „focusin“ aus und würde die Stelle überschreiben – daher vorher gemerkt
            feld.setSelectionRange(pos, pos);
            f.pos = pos;
          } catch (x) {
            /* Feld nicht auswählbar */
          }
        });
        w.__pebsWgBeobachter.observe(w, { childList: true, subtree: true });
      }
    }

    // Merkt, dass im Frage-Feld getippt wird, und wo die Schreibmarke steht
    static schreibmarke(karte, el) {
      if (!el || !el.dataset || el.dataset.pebsWgFeld !== "text") return;
      const f = karte.__pebsWgFrage;
      if (!f) return;
      f.tippt = Date.now();
      if (typeof el.selectionStart === "number") f.pos = el.selectionStart;
    }

    static async klick(karte, el) {
      const art = el.dataset.pebsWg;
      if (art === "oeffnen") {
        PebsWeitergeben.navigieren(el.getAttribute("href"));
        return;
      }
      if (el.disabled) return;
      const k = el.dataset.pebsWgK;
      const e = karte.__pebsWg && karte.__pebsWg.get(k);
      if (art === "frage-weg") {
        await PebsWeitergeben.frageWeg(karte, el);
        return;
      }
      if (art === "erledigt-zurueck") {
        await PebsWeitergeben.erledigtZurueck(karte, el);
        return;
      }
      if (!e) return;
      if (e.dom) {
        e.text = PebsWeitergeben.bereichText(el, e);
        if (e.text.startsWith(`${e.titel}\n`)) e.text = e.text.slice(e.titel.length + 1);
      }
      if (art === "kopieren") {
        const ok = await PebsWeitergeben.kopieren(PebsWeitergeben.kopierText(e));
        PebsWeitergeben.meldung(karte, el, ok ? "Kopiert" : "Kopieren ging nicht", ok);
      } else if (art === "teilen") {
        await PebsWeitergeben.teilen(karte, el, e);
      } else if (art === "aufgabe") {
        await PebsWeitergeben.alsAufgabe(karte, el, e, k);
      } else if (art === "fragen") {
        PebsWeitergeben.fragenFormular(karte, k);
      } else if (art === "antworten") {
        PebsWeitergeben.fragenFormular(karte, k, el.dataset.pebsWgQ || "");
      } else if (art === "fragen-zu") {
        karte.__pebsWgFrage = null;
        PebsWeitergeben.aktualisieren(karte, k);
      } else if (art === "senden") {
        await PebsWeitergeben.fragenSenden(karte, el, e, k);
      }
    }

    // Sichtbarer Text des Bereichs um die Leiste (ohne Knöpfe, Felder, Symbole und Erklärungen)
    static bereichText(el, e) {
      const leiste = el && el.closest ? el.closest("[data-pebs-wg-leiste]") : null;
      if (!leiste) return e.text || "";
      const wurzel = (typeof e.dom === "string" && leiste.closest(e.dom)) || leiste.parentElement;
      return PebsWeitergeben.domText(wurzel);
    }

    static domText(wurzel) {
      if (!wurzel) return "";
      const BLOCK = /^(DIV|P|LI|TR|H[1-6]|SECTION|TABLE|THEAD|TBODY|UL|OL|DL|DT|DD|DETAILS|SUMMARY|FIGURE|ARTICLE|HEADER|FOOTER|BLOCKQUOTE|PRE|HA-CARD)$/;
      const WEG = /^(BUTTON|SELECT|OPTION|INPUT|TEXTAREA|SCRIPT|STYLE|SVG|HA-ICON|DATALIST|TEMPLATE|CANVAS|IMG)$/;
      // Anzeigeart laut Stil: Ausgeblendetes fällt weg; Kästchen in der Zeile (Chips, Marken) bekommen Abstand
      const anzeige = (n) => {
        try {
          return typeof getComputedStyle === "function" && n.isConnected ? getComputedStyle(n).display || "" : "";
        } catch (_) {
          return "";
        }
      };
      let aus = "";
      const gehe = (n) => {
        if (n.nodeType === 3) {
          aus += n.nodeValue.replace(/\s+/g, " ");
          return;
        }
        if (n.nodeType !== 1) return;
        const t = String(n.tagName).toUpperCase();
        const kl = n.classList;
        if (WEG.test(t) || (kl && (kl.contains("pebs-wg") || kl.contains("pebs-hilfe") || kl.contains("pebs-mk-zettel")))) return;
        if (t === "BR") {
          aus += "\n";
          return;
        }
        const d = n === wurzel ? "" : anzeige(n);
        if (d === "none") return;
        const block = BLOCK.test(t);
        const kaestchen = !block && d !== "" && d !== "inline" && d !== "contents" && !/^table-/.test(d);
        if (block) aus += "\n";
        else if (kaestchen) aus += " ";
        if (t === "DETAILS" && !n.open) {
          const kopf = [...n.children].find((c) => String(c.tagName).toUpperCase() === "SUMMARY");
          if (kopf) gehe(kopf);
          aus += "\n";
          return;
        }
        n.childNodes.forEach(gehe);
        if (t === "TH") aus += ": ";
        else if (t === "TD") aus += "  ";
        if (block) aus += "\n";
        else if (kaestchen) aus += " ";
      };
      gehe(wurzel);
      return aus.split("\n").map((z) => z.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n");
    }

    static kopierText(e) {
      if (e.kopieren !== undefined && e.kopieren !== null) return String(e.kopieren);
      return [e.titel, e.text].map((x) => String(x || "").trim()).filter(Boolean).join("\n\n");
    }

    static teilText(e) {
      const teile = [e.titel, e.text].map((x) => String(x || "").trim()).filter(Boolean);
      if (e.quelle) teile.push(`– aus ${e.quelle} (Home Assistant)`);
      return teile.join("\n\n");
    }

    static kuerzen(t, n) {
      const x = String(t || "").trim();
      return x.length <= n ? x : `${x.slice(0, n - 1).trimEnd()}…`;
    }

    // Zwischenablage – ohne HTTPS (lokale Adresse, VPN) gibt es navigator.clipboard nicht, dann über ein Textfeld
    static async kopieren(text) {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch (x) {
        /* weiter mit dem alten Weg */
      }
      const feld = document.createElement("textarea");
      feld.value = text;
      feld.setAttribute("readonly", "");
      feld.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
      document.body.appendChild(feld);
      feld.select();
      try {
        feld.setSelectionRange(0, text.length);
      } catch (x) {
        /* nicht überall nötig */
      }
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (x) {
        ok = false;
      }
      feld.remove();
      return ok;
    }

    // Android-App von Home Assistant (WebView mit der Schnittstelle „externalApp“)
    static androidApp() {
      const ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
      return !!window.externalApp || (/Android/i.test(ua) && /Home ?Assistant\//i.test(ua));
    }

    // Die WebView der Android-App kennt navigator.share nicht – dort öffnet ein intent:-Link die Auswahl „Teilen mit …“
    static async teilen(karte, el, e) {
      const titel = e.betreff || e.titel || "";
      const text = PebsWeitergeben.teilText(e);
      if (PebsWeitergeben.androidApp()) {
        const k = encodeURIComponent;
        window.location.href = `intent:#Intent;action=android.intent.action.SEND;type=text/plain;S.android.intent.extra.SUBJECT=${k(titel)};S.android.intent.extra.TEXT=${k(text)};end`;
        return;
      }
      if (navigator.share) {
        try {
          await navigator.share({ title: titel, text });
          return;
        } catch (err) {
          if (err && err.name === "AbortError") return; // Auswahl geschlossen
        }
      }
      const ok = await PebsWeitergeben.kopieren(text);
      PebsWeitergeben.meldung(karte, el, ok ? "Kopiert – in der App einfügen" : "Teilen geht hier nicht", ok);
    }

    static aufgabenDa(karte) {
      const h = karte && karte._hass;
      return !!((h && h.services && h.services.familienaufgaben)
        || (typeof customElements !== "undefined" && customElements.get(PebsWeitergeben.FA_KARTE)));
    }

    // Sprunglink zur Aufgabe auf der Seite mit der Karte von peBs Familienaufgaben (Option „Link“ der Integration)
    static faLink(hass, id) {
      const st = (hass && hass.states) || {};
      let s = st["sensor.familienaufgaben"];
      if (!s) {
        const n = Object.keys(st).find((x) => x.startsWith("sensor.familienaufgaben") && "in_planung" in ((st[x] && st[x].attributes) || {}));
        s = n ? st[n] : null;
      }
      const basis = (s && s.attributes && s.attributes.link) || "/familienaufgaben";
      return `${basis}${basis.includes("?") ? "&" : "?"}aufgabe=${encodeURIComponent(id)}`;
    }

    // Formular von peBs Familienaufgaben vorausgefüllt über dieser Seite (ab Familienaufgaben 1.10.0); ältere Fassungen
    // legen nach Rückfrage direkt an. Abbrechen, Schließen oder die Zurück-Taste legen nichts an.
    static async alsAufgabe(karte, el, e, k) {
      const hass = karte._hass;
      const vorlage = {
        titel: PebsWeitergeben.kuerzen(String(e.aufgabe || e.titel || e.text || "").replace(/\s+/g, " "), 120),
        notiz: PebsWeitergeben.kuerzen(e.notiz || PebsWeitergeben.teilText(e), 5000),
        tags: Array.isArray(e.tags) ? e.tags : e.tags ? [e.tags] : [],
        quelle: e.quelle || "",
        verweis: k,
      };
      const tag = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || "")) ? String(x) : "");
      if (tag(e.frist)) vorlage.frist = tag(e.frist);
      if (tag(e.geplant)) vorlage.geplant = tag(e.geplant);
      const K = typeof customElements !== "undefined" ? customElements.get(PebsWeitergeben.FA_KARTE) : null;
      let r = null;
      el.disabled = true;
      try {
        if (K && typeof K.neueAufgabe === "function") {
          r = await K.neueAufgabe(hass, vorlage); // null = abgebrochen
        } else if (hass && hass.services && hass.services.familienaufgaben && hass.services.familienaufgaben.speichern) {
          // eslint-disable-next-line no-alert
          if (!confirm(`Aufgabe „${vorlage.titel}“ in peBs Familienaufgaben anlegen?`)) return;
          const aufgabe = { titel: vorlage.titel, notiz: vorlage.notiz, tags: vorlage.tags, verweis: k };
          if (vorlage.frist && vorlage.frist >= PebsWeitergeben.heute()) aufgabe.frist = vorlage.frist;
          if (vorlage.geplant && vorlage.geplant >= PebsWeitergeben.heute()) aufgabe.geplant = vorlage.geplant;
          const w = await hass.callWS({ type: "call_service", domain: "familienaufgaben", service: "speichern", service_data: { aufgabe }, return_response: true });
          const a = (w && w.response) || {};
          if (!a.ok || !a.aufgabe) throw new Error(a.fehler || "Speichern ging nicht.");
          r = { id: a.aufgabe.id, titel: a.aufgabe.titel };
          PebsWeitergeben.meldung(karte, el, "Aufgabe angelegt", true);
        } else {
          PebsWeitergeben.meldung(karte, el, "peBs Familienaufgaben fehlt", false);
        }
      } catch (err) {
        PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
      } finally {
        el.disabled = false;
      }
      if (r && r.id) {
        const mitVerweis = !!(hass && hass.services && hass.services.familienaufgaben && hass.services.familienaufgaben.verweise);
        PebsWeitergeben.merken(k, { id: r.id, titel: r.titel || vorlage.titel, link: r.link || PebsWeitergeben.faLink(hass, r.id), verweis: mitVerweis });
        PebsWeitergeben.aktualisieren(karte, k);
        PebsWeitergeben.verweiseLaden(karte, true);
      }
    }

    static heute() {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }

    // Angelegte Aufgaben aus peBs Familienaufgaben (ab 1.13.0): Verweis → { id, titel, status, link } – für alle Karten
    // der Seite zusammen, höchstens einmal je Minute (sofort = nach dem Anlegen); ohne den Dienst bleibt es beim Gerät
    static async verweiseLaden(karte, sofort = false) {
      const hass = karte && karte._hass;
      if (!hass || !hass.services || !hass.services.familienaufgaben || !hass.services.familienaufgaben.verweise) return;
      if (typeof hass.callWS !== "function") return;
      const s = PebsWeitergeben.server || (PebsWeitergeben.server = { zeit: 0, laeuft: null, liste: null });
      if (s.laeuft) {
        if (!sofort) return;
        await s.laeuft;
      }
      if (!sofort && Date.now() - s.zeit < 60000) return;
      const start = Date.now();
      s.zeit = start;
      s.laeuft = (async () => {
        try {
          const w = await hass.callWS({ type: "call_service", domain: "familienaufgaben", service: "verweise", service_data: {}, return_response: true });
          const v = w && w.response && w.response.verweise;
          if (v && typeof v === "object") {
            s.liste = v;
            s.stand = start;
          }
        } catch (x) {
          /* ohne Liste: nur, was dieses Gerät sich gemerkt hat */
        }
      })();
      await s.laeuft;
      s.laeuft = null;
      for (const kk of [...(PebsWeitergeben.karten || [])]) {
        if (!kk.isConnected) PebsWeitergeben.karten.delete(kk);
        else if (kk.shadowRoot && typeof kk.shadowRoot.querySelectorAll === "function") {
          kk.shadowRoot.querySelectorAll("[data-pebs-wg-unten]").forEach((u) => PebsWeitergeben.angelegtZeigen(kk, u.dataset.pebsWgUnten));
        }
      }
    }

    // Aufgabe zu einem Eintrag: aus peBs Familienaufgaben (jedes Gerät), sonst was sich dieses Gerät gemerkt hat
    static angelegt(k) {
      const liste = PebsWeitergeben.server && PebsWeitergeben.server.liste;
      const a = liste && liste[k];
      if (a && a.id) return { id: a.id, titel: a.titel, link: a.link, erledigt: a.status === "erledigt" };
      const g = PebsWeitergeben.gemerkt()[k] || null;
      // mit Verweis angelegt, laut der Liste (geholt nach dem Anlegen) aber nicht mehr da: inzwischen gelöscht
      if (g && (g.verweis || g.server) && liste && (PebsWeitergeben.server.stand || 0) > (g.zeit || 0)) return null;
      return g;
    }

    static angelegtHtml(k) {
      const a = PebsWeitergeben.angelegt(k);
      if (!a || !a.link) return "";
      const esc = PebsWeitergeben.esc;
      return `<span class="pebs-wg-angelegt"><ha-icon icon="mdi:clipboard-check-outline"></ha-icon><span>Als Aufgabe angelegt: <a href="${esc(a.link)}" data-pebs-wg="oeffnen" title="In peBs Familienaufgaben öffnen">${esc(a.titel || "öffnen")}</a>${a.erledigt ? " · erledigt" : ""}</span></span>`;
    }

    // Nur den Hinweis „Als Aufgabe angelegt“ unter einer Leiste erneuern (das Frage-Feld bleibt, wie es ist)
    static angelegtZeigen(karte, k) {
      const w = karte.shadowRoot;
      if (!w || typeof w.querySelectorAll !== "function") return;
      const neu = PebsWeitergeben.angelegtHtml(k);
      w.querySelectorAll(`[data-pebs-wg-unten="${k}"]`).forEach((u) => {
        const alt = u.querySelector(".pebs-wg-angelegt");
        if ((alt ? alt.outerHTML : "") === neu) return;
        if (alt) alt.remove();
        if (neu) u.insertAdjacentHTML("afterbegin", neu);
      });
    }

    // Angelegte Aufgaben je Eintrag auf diesem Gerät (Browser bzw. App) – peBs Familienaufgaben gleicht den Speicher ab,
    // daher nach 20 Sekunden neu lesen
    static gemerkt() {
      if (!PebsWeitergeben.liste || Date.now() - (PebsWeitergeben.listeZeit || 0) > 20000) {
        PebsWeitergeben.listeZeit = Date.now();
        let d = {};
        try {
          d = JSON.parse(window.localStorage.getItem(PebsWeitergeben.SPEICHER) || "{}") || {};
        } catch (x) {
          d = {};
        }
        PebsWeitergeben.liste = d && typeof d === "object" ? d : {};
      }
      return PebsWeitergeben.liste;
    }

    static merken(k, a) {
      PebsWeitergeben.liste = null; // andere Karten haben vielleicht inzwischen etwas gemerkt
      const d = PebsWeitergeben.gemerkt();
      d[k] = { ...a, zeit: Date.now() };
      const alle = Object.entries(d);
      if (alle.length > 300) alle.sort((x, y) => (x[1].zeit || 0) - (y[1].zeit || 0)).slice(0, alle.length - 300).forEach(([n]) => delete d[n]);
      try {
        window.localStorage.setItem(PebsWeitergeben.SPEICHER, JSON.stringify(d));
      } catch (x) {
        /* ohne Speicher nur bis zum Neuladen */
      }
    }

    // Unter den Knöpfen: angelegte Aufgabe, Hinweis nach dem Senden, Frage-Feld, Fragen mit Antworten
    static untenHtml(karte, k, e) {
      const esc = PebsWeitergeben.esc;
      let html = PebsWeitergeben.angelegtHtml(k);
      if (!e || e.fragen === false) return html;
      const h = PebsWeitergeben.hinweise.get(k);
      if (h && Date.now() - h.zeit < 120000) html += `<div class="pebs-wg-klein">${esc(h.text)}</div>`;
      const f = karte.__pebsWgFrage;
      if (f && f.k === k && !f.auf) html += PebsWeitergeben.formularHtml(f, k, e); // „Antworten“: unter der Antwort
      return html + PebsWeitergeben.fragenHtml(karte, k, e);
    }

    // Nach einer Änderung nur die Teile unter den Knöpfen neu zeichnen (die Karte selbst bleibt, wie sie ist)
    static aktualisieren(karte, k) {
      const w = karte.shadowRoot;
      if (!w || typeof w.querySelectorAll !== "function") return;
      const e = karte.__pebsWg && karte.__pebsWg.get(k);
      w.querySelectorAll(`[data-pebs-wg-unten="${k}"]`).forEach((u) => {
        u.innerHTML = PebsWeitergeben.untenHtml(karte, k, e);
      });
    }

    // ---- Claude fragen (über den peBs Assistenten)

    static fragenDa(karte, e) {
      if (!e || e.fragen === false || !e.quelle) return false;
      const h = karte && karte._hass;
      if (!(h && h.services && h.services.pebs_assistent && h.services.pebs_assistent.frage)) return false;
      const c = PebsWeitergeben.fragenCache.get(e.quelle);
      return !(c && c.darf === false);
    }

    static fragenLaden(karte, herkunft, jetzt = false) {
      const hass = karte && karte._hass;
      if (!hass || typeof hass.callWS !== "function") return Promise.resolve();
      let c = PebsWeitergeben.fragenCache.get(herkunft);
      if (!c) {
        c = { zeit: 0, liste: [], darf: true, laedt: null, karten: new Set() };
        PebsWeitergeben.fragenCache.set(herkunft, c);
      }
      c.karten.add(karte);
      if (c.laedt) return c.laedt;
      if (!jetzt && Date.now() - c.zeit < 120000) return Promise.resolve();
      c.laedt = hass.callWS({ type: "pebs_assistent/fragen", herkunft }).then((r) => {
        c.liste = (r && r.fragen) || [];
        c.sofort = !!(r && r.sofort);
        c.naechster = (r && r.naechster_lauf) || "";
        c.darf = true;
      }).catch((err) => {
        if (err && (err.code === "unauthorized" || /unauthori/i.test(String(err.message || err.code || "")))) c.darf = false;
      }).finally(() => {
        c.zeit = Date.now();
        c.laedt = null;
        [...c.karten].forEach((kt) => {
          if (kt.isConnected === false) {
            c.karten.delete(kt);
            return;
          }
          (kt.__pebsWg ? [...kt.__pebsWg.entries()] : []).forEach(([k, e]) => {
            if (e.quelle === herkunft) PebsWeitergeben.aktualisieren(kt, k);
          });
        });
        // Offene Fragen: in einer Minute wieder nachsehen
        clearTimeout(c.uhr);
        if (c.karten.size && c.liste.some((f) => (f.auftraege || []).some((x) => PebsWeitergeben.OFFEN.includes(x.status)))) {
          c.uhr = setTimeout(() => {
            const kt = [...c.karten].find((x) => x.isConnected !== false);
            if (kt) PebsWeitergeben.fragenLaden(kt, herkunft, true);
          }, 60000);
        }
      });
      return c.laedt;
    }

    // auf = Kennung der Antwort von Claude, auf die man antwortet („Antworten“) – das Feld steht dann unter ihr
    static fragenFormular(karte, k, auf = "") {
      const alt = karte.__pebsWgFrage;
      karte.__pebsWgFrage = alt && alt.k === k && (alt.auf || "") === auf ? null : { k, text: "", wann: "sofort", auf };
      if (alt && alt.k !== k) PebsWeitergeben.aktualisieren(karte, alt.k);
      PebsWeitergeben.aktualisieren(karte, k);
      if (karte.__pebsWgFrage) {
        const feld = karte.shadowRoot && karte.shadowRoot.querySelector(`[data-pebs-wg-unten="${k}"] textarea`);
        if (feld) feld.focus();
      }
    }

    static formularHtml(f, k, e) {
      const esc = PebsWeitergeben.esc;
      const c = PebsWeitergeben.fragenCache.get(e.quelle) || {};
      const optionen = [["sofort", c.sofort === false ? "Sofort (ohne Token: beim nächsten Lauf)" : "Sofort"], ["stunden:1", "In 1 Stunde"],
        ["stunden:3", "In 3 Stunden"], ["morgen", "Morgen früh"], ["lauf", "Mit dem nächsten Lauf"]];
      const platz = f.auf ? "Deine Antwort – z. B. „Passt so, ist für mich in Ordnung“"
        : "Frage an Claude zu diesem Eintrag – z. B. „Was ist das?“ oder „Was soll ich tun?“";
      const abhaken = e.erledigen ? " Schreibst du, dass die Sache für dich erledigt oder in Ordnung ist, hakt Claude den Eintrag selbst ab – mit „Rückgängig“ darunter." : "";
      return `<div class="pebs-wg-form${f.auf ? " pebs-wg-antwort" : ""}"><textarea data-pebs-wg-feld="text" rows="2" placeholder="${esc(platz)}">${esc(f.text || "")}</textarea>`
        + `<div class="pebs-wg-zeile"><select data-pebs-wg-feld="wann">${optionen.map(([w, t]) => `<option value="${w}"${w === f.wann ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>`
        + `<button type="button" class="pebs-wg-knopf" data-pebs-wg="senden" data-pebs-wg-k="${k}"><ha-icon icon="mdi:send"></ha-icon><span>Senden</span></button>`
        + `<button type="button" class="pebs-wg-knopf pebs-wg-leise" data-pebs-wg="fragen-zu" data-pebs-wg-k="${k}"><span>Abbrechen</span></button></div>`
        + `<div class="pebs-wg-klein">${f.auf ? "Claude sieht dazu seine Antwort darüber und den Text dieses Eintrags." : "Claude bekommt dazu den Text dieses Eintrags (wie bei „Kopieren“) und kann in peBs Kontoauszüge und Paperless nachsehen – nur lesend."}${abhaken} Beantwortet wird über die Claude-Aufgabe des peBs Assistenten.</div></div>`;
    }

    static async fragenSenden(karte, el, e, k) {
      const f = karte.__pebsWgFrage || {};
      const feld = karte.shadowRoot && karte.shadowRoot.querySelector(`[data-pebs-wg-unten="${k}"] textarea`);
      const text = String((feld && feld.value) || f.text || "").trim();
      if (!text) {
        PebsWeitergeben.meldung(karte, el, "Bitte eine Frage eingeben", false);
        return;
      }
      const [wann, stunden] = String(f.wann || "sofort").split(":");
      if (e.dom) e.text = PebsWeitergeben.bereichText(el, e);
      el.disabled = true;
      try {
        const r = await karte._hass.callWS({
          type: "call_service", domain: "pebs_assistent", service: "frage", return_response: true,
          service_data: {
            herkunft: e.quelle, schluessel: k, titel: PebsWeitergeben.kuerzen(e.titel || "", 160),
            kontext: PebsWeitergeben.kuerzen([e.titel, e.text].filter(Boolean).join("\n\n"), 4000), text, wann,
            ...(stunden ? { stunden: Number(stunden) } : {}), pfad: `${window.location.pathname}${window.location.search}`.slice(0, 300),
            ...(f.auf ? { antwort_auf: f.auf } : {}), ...(e.erledigen ? { erledigen: e.erledigen } : {}),
            ...(PebsWeitergeben.reiterVon(karte) ? { reiter: PebsWeitergeben.reiterVon(karte) } : {}),
          },
        });
        const a = (r && r.response) || {};
        if (!a.ok) throw new Error(a.fehler || "Senden ging nicht.");
        karte.__pebsWgFrage = null;
        PebsWeitergeben.hinweise.set(k, { text: a.hinweis || "Gesendet.", zeit: Date.now() });
        PebsWeitergeben.aktualisieren(karte, k);
        await PebsWeitergeben.fragenLaden(karte, e.quelle, true);
      } catch (err) {
        PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
      } finally {
        el.disabled = false;
      }
    }

    // ---- Fragen an Claude zählen (orange Zahl am Eintrag, am Bereich und am Reiter)

    static reiterVon(karte) {
      try {
        const r = karte && typeof karte.pebsReiter === "function" ? karte.pebsReiter() : "";
        const t = String(r || "").trim();
        return /^[^\s<>"'`\\/?#&]{1,40}$/.test(t) ? t : "";
      } catch (x) {
        return "";
      }
    }

    static claudeWerte(karte) {
      const h = karte && karte._hass;
      const st = h && h.states && h.states[PebsWeitergeben.CLAUDE_SENSOR];
      return (st && st.attributes) || {};
    }

    static claudeOffen(karte, ...eintraege) {
      const s = PebsWeitergeben.claudeWerte(karte).claude_schluessel;
      if (!s || typeof s !== "object") return 0;
      return eintraege.flat(4).filter(Boolean).reduce((n, e) => {
        const k = typeof e === "string" ? e : PebsWeitergeben.schluessel(e);
        return n + (Number(s[k]) || 0);
      }, 0);
    }

    static claudeAnzahl(karte, quelle, ...ids) {
      return PebsWeitergeben.claudeOffen(karte, ids.flat(4).filter((id) => id !== undefined && id !== null && id !== "").map((id) => ({ id: String(id), quelle })));
    }

    static claudeJeReiter(karte, quelle, reiter = [], rest = reiter[0]) {
      const r = PebsWeitergeben.claudeWerte(karte).claude_reiter;
      const q = r && typeof r === "object" && r[quelle] && typeof r[quelle] === "object" ? r[quelle] : {};
      const aus = {};
      reiter.forEach((x) => { aus[x] = 0; });
      Object.entries(q).forEach(([x, n]) => {
        const ziel = Object.prototype.hasOwnProperty.call(aus, x) ? x : rest;
        if (ziel !== undefined) aus[ziel] = (aus[ziel] || 0) + (Number(n) || 0);
      });
      return aus;
    }

    static claudeReiter(karte, quelle, reiter) {
      const r = PebsWeitergeben.claudeWerte(karte).claude_reiter;
      const q = r && typeof r === "object" ? r[quelle] : null;
      if (!q || typeof q !== "object") return 0;
      if (reiter === undefined || reiter === null) return Object.values(q).reduce((n, x) => n + (Number(x) || 0), 0);
      return Number(q[String(reiter)]) || 0;
    }

    static claudeZahl(karte, n, opt = {}) {
      const z = Number(n) || 0;
      if (z <= 0) return "";
      if (karte) PebsWeitergeben.binden(karte);
      const titel = opt.titel || `${z === 1 ? "1 Frage" : `${z} Fragen`} an Claude – offen oder die Antwort noch nicht gesehen`;
      return `<span class="pebs-claude-zahl" title="${PebsWeitergeben.esc(titel)}"><ha-icon icon="mdi:chat-question-outline"></ha-icon>${z > 99 ? "99+" : z}</span>`;
    }

    static claudeNeu(karte, hass) {
      const st = hass && hass.states && hass.states[PebsWeitergeben.CLAUDE_SENSOR];
      if (!karte || karte.__pebsClaudeObj === st) return false;
      karte.__pebsClaudeObj = st;
      const a = (st && st.attributes) || {};
      const stand = JSON.stringify([a.claude_schluessel || null, a.claude_reiter || null]);
      const erst = karte.__pebsClaudeStand === undefined;
      if (karte.__pebsClaudeStand === stand) return false;
      karte.__pebsClaudeStand = stand;
      return !erst;
    }

    static zeitText(iso) {
      if (!iso) return "";
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return "";
      const heute = new Date();
      const uhr = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
      if (d.toDateString() === heute.toDateString()) return `heute ${uhr}`;
      const morgen = new Date(heute.getTime() + 86400000);
      if (d.toDateString() === morgen.toDateString()) return `morgen ${uhr}`;
      return `${d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" })} ${uhr}`;
    }

    static fragenHtml(karte, k, e) {
      const c = PebsWeitergeben.fragenCache.get(e.quelle);
      const f = c && (c.liste || []).find((x) => x.schluessel === k);
      if (!f || !(f.auftraege || []).length) return "";
      const esc = PebsWeitergeben.esc;
      const zt = PebsWeitergeben.zeitText;
      const lauf = `beim nächsten Lauf${c.naechster ? ` (${zt(c.naechster)})` : ""}`;
      const liste = f.auftraege.slice(-5);
      const offenesFeld = karte.__pebsWgFrage && karte.__pebsWgFrage.k === k ? karte.__pebsWgFrage : null;
      return liste.map((x, i) => {
        const stand = {
          geplant: `geplant für ${zt(x.faellig)}`,
          faellig: x.wann === "lauf" || !c.sofort ? `kommt ${lauf} dran` : "Claude wird gestartet …",
          laeuft: `Claude arbeitet daran${x.gestartet ? ` (seit ${zt(x.gestartet)})` : ""}`,
          beantwortet: `beantwortet ${zt(x.beantwortet)}`,
          abgebrochen: "abgebrochen",
          fehler: x.fehler || "nicht beantwortet",
        }[x.status] || x.status;
        const neu = x.status === "beantwortet" && (!x.gelesen || PebsWeitergeben.neuGezeigt.has(x.id));
        if (x.status === "beantwortet" && !x.gelesen && !PebsWeitergeben.neuGezeigt.has(x.id)) {
          PebsWeitergeben.neuGezeigt.add(x.id);
          karte._hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "auftrag", service_data: { aktion: "gelesen", auftrag: x.id } }).catch(() => {});
        }
        const offen = PebsWeitergeben.OFFEN.includes(x.status);
        let html = `<div class="pebs-wg-auftrag${neu ? " pebs-wg-neu" : ""}"><div class="pebs-wg-q"><ha-icon icon="mdi:account-question-outline"></ha-icon><div><div class="pebs-wg-text">${esc(x.text)}</div><div class="pebs-wg-klein">${esc(stand)}${neu ? " · <b>neu</b>" : ""}</div></div></div>`;
        if (x.antwort) {
          const quellen = (x.quellen || []).map((q) => q.titel || (q.paperless_id ? `Paperless #${q.paperless_id}` : "")).filter(Boolean);
          const wg = PebsWeitergeben.knoepfe(karte, {
            id: `antwort:${x.id}`, titel: `Antwort von Claude: ${e.titel || ""}`, fragen: false, quelle: e.quelle, tags: e.tags,
            aufgabe: `${e.titel || ""}: ${String(x.text || "").split("\n")[0]}`, kopieren: x.antwort,
            text: [`Frage (${zt(x.erstellt)}):\n${x.text}`, `Antwort von Claude (${zt(x.beantwortet)}):\n${x.antwort}`, x.erledigt && x.erledigt.ok && !x.erledigt.zurueck ? `Von Claude abgehakt: ${x.erledigt.text}` : "", quellen.length ? `Quellen:\n${quellen.map((q) => `• ${q}`).join("\n")}` : "", `Zum Eintrag:\n${e.text || ""}`].filter(Boolean).join("\n\n"),
          }, { kompakt: true });
          html += `<div class="pebs-wg-a"><ha-icon icon="mdi:robot-outline"></ha-icon><div><div class="pebs-wg-text">${esc(x.antwort)}</div>${quellen.length ? `<div class="pebs-wg-klein">Quellen: ${esc(quellen.join(" · "))}</div>` : ""}${PebsWeitergeben.erledigtHtml(k, x)}${wg}</div></div>`;
        }
        // „Antworten“ nur unter der letzten Antwort – das Feld öffnet sich direkt darunter
        const antworten = i === liste.length - 1 && x.status === "beantwortet" ? `<button type="button" class="pebs-wg-knopf" data-pebs-wg="antworten" data-pebs-wg-k="${k}" data-pebs-wg-q="${esc(x.id)}" title="Claude auf diese Antwort antworten – direkt hier"><ha-icon icon="mdi:reply-outline"></ha-icon><span>Antworten</span></button>` : "";
        html += `<div class="pebs-wg-zeile">${antworten}<button type="button" class="pebs-wg-knopf pebs-wg-leise" data-pebs-wg="frage-weg" data-pebs-wg-k="${k}" data-pebs-wg-q="${esc(x.id)}" data-pebs-wg-aktion="${offen ? "abbrechen" : "entfernen"}"><span>${offen ? "Abbrechen" : "Entfernen"}</span></button></div>`;
        if (offenesFeld && offenesFeld.auf === x.id) html += PebsWeitergeben.formularHtml(offenesFeld, k, e);
        return `${html}</div>`;
      }).join("");
    }

    static async frageWeg(karte, el) {
      const k = el.dataset.pebsWgK;
      const e = karte.__pebsWg && karte.__pebsWg.get(k);
      el.disabled = true;
      try {
        await karte._hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "auftrag", return_response: true, service_data: { aktion: el.dataset.pebsWgAktion, auftrag: el.dataset.pebsWgQ } });
      } catch (err) {
        PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
      }
      if (e) await PebsWeitergeben.fragenLaden(karte, e.quelle, true);
    }

    // Ab Assistent 1.68.0: Claude hat den Eintrag abgehakt (bzw. es ging nicht, bzw. es ist zurückgenommen)
    static erledigtHtml(k, x) {
      const r = x && x.erledigt;
      if (!r || !r.text) return "";
      const esc = PebsWeitergeben.esc;
      const zt = PebsWeitergeben.zeitText;
      if (r.zurueck) return `<div class="pebs-wg-erl pebs-wg-erl-zurueck"><ha-icon icon="mdi:undo-variant"></ha-icon><span>${esc(r.zurueck_text || "Abhaken zurückgenommen")} · ${esc(zt(r.zurueck))}</span></div>`;
      if (!r.ok) return `<div class="pebs-wg-erl pebs-wg-erl-fehler"><ha-icon icon="mdi:alert-circle-outline"></ha-icon><span>Nicht abgehakt: ${esc(r.text)}</span></div>`;
      return `<div class="pebs-wg-erl"><ha-icon icon="mdi:check-circle-outline"></ha-icon><span>${esc(String(r.text).replace(/\.\s*$/, ""))} – von Claude${r.zeit ? `, ${esc(zt(r.zeit))}` : ""}</span>`
        + `<button type="button" class="pebs-wg-knopf pebs-wg-leise" data-pebs-wg="erledigt-zurueck" data-pebs-wg-k="${k}" data-pebs-wg-q="${esc(x.id)}" title="Den Eintrag wieder öffnen"><ha-icon icon="mdi:undo-variant"></ha-icon><span>Rückgängig</span></button></div>`;
    }

    static async erledigtZurueck(karte, el) {
      const k = el.dataset.pebsWgK;
      const e = karte.__pebsWg && karte.__pebsWg.get(k);
      el.disabled = true;
      try {
        const r = await karte._hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "auftrag", return_response: true, service_data: { aktion: "erledigt_zurueck", auftrag: el.dataset.pebsWgQ } });
        const a = (r && r.response) || {};
        if (!a.ok) throw new Error(a.fehler || "Zurücknehmen ging nicht.");
        PebsWeitergeben.hinweise.set(k, { text: a.text || "Zurückgenommen.", zeit: Date.now() });
      } catch (err) {
        PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
      } finally {
        el.disabled = false;
      }
      if (e) await PebsWeitergeben.fragenLaden(karte, e.quelle, true);
    }

    // Kurze Rückmeldung am Knopf (ist er inzwischen neu gezeichnet, am neuen)
    static meldung(karte, el, text, ok = true) {
      const w = karte.shadowRoot;
      if (el && !el.isConnected && w && typeof w.querySelector === "function") {
        el = w.querySelector(`[data-pebs-wg="${el.dataset.pebsWg}"][data-pebs-wg-k="${el.dataset.pebsWgK}"]`) || el;
      }
      if (!el || !el.isConnected) return;
      if (el.__pebsWgVorher === undefined) el.__pebsWgVorher = el.innerHTML;
      el.innerHTML = `<ha-icon icon="${ok ? "mdi:check" : "mdi:alert-circle-outline"}"></ha-icon><span>${PebsWeitergeben.esc(text)}</span>`;
      el.classList.toggle("pebs-wg-ok", !!ok);
      el.classList.toggle("pebs-wg-fehler", !ok);
      clearTimeout(el.__pebsWgUhr);
      el.__pebsWgUhr = setTimeout(() => {
        el.innerHTML = el.__pebsWgVorher;
        el.__pebsWgVorher = undefined;
        el.classList.remove("pebs-wg-ok", "pebs-wg-fehler");
      }, 2500);
    }

    static navigieren(pfad) {
      if (!pfad) return;
      if (/^https?:/i.test(pfad)) {
        window.open(pfad, "_blank", "noopener");
        return;
      }
      window.history.pushState(null, "", pfad);
      window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
    }

    static esc(s) {
      return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }
  }
  PebsWeitergeben.FA_KARTE = "familienaufgaben-karte";
  PebsWeitergeben.SPEICHER = "pebs-weitergeben-aufgaben";
  PebsWeitergeben.OFFEN = ["geplant", "faellig", "laeuft"];
  PebsWeitergeben.liste = null;
  PebsWeitergeben.fragenCache = new Map(); // Herkunft → { zeit, liste, darf, sofort, naechster, laedt, karten, uhr }
  PebsWeitergeben.hinweise = new Map(); // Schlüssel → Hinweis nach dem Senden
  PebsWeitergeben.neuGezeigt = new Set(); // Antworten, die beim Zeigen neu waren (bleiben bis zum Neuladen markiert)
  PebsWeitergeben.CLAUDE_SENSOR = "sensor.pebs_assistent_in_arbeit"; // Zahlen der Fragen an Claude (Assistent ab 1.97.0)
  PebsWeitergeben.STIL = `.pebs-claude-zahl { display:inline-flex; align-items:center; justify-content:center; gap:2px; box-sizing:border-box;
      min-width:20px; height:20px; padding:0 6px 0 4px; margin-inline-start:6px; border-radius:10px; font-size:12px; font-weight:600; line-height:1;
      letter-spacing:0; vertical-align:middle; flex:none; white-space:nowrap; background:var(--accent-color, #ff9800); color:var(--text-accent-color, #fff); }
    .pebs-claude-zahl ha-icon { --mdc-icon-size:13px; width:13px; height:13px; display:inline-flex; flex:none; margin:0; color:inherit; }
    .pebs-wg { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin:8px 0 2px; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf { all:unset; box-sizing:border-box; display:inline-flex; align-items:center; gap:5px; min-height:30px;
      padding:4px 12px; margin:0; border-radius:16px; border:1px solid var(--divider-color, #ddd); font:inherit; font-size:.85rem; line-height:1.2;
      white-space:nowrap; color:var(--primary-color, #03a9f4); background:transparent; cursor:pointer; -webkit-user-select:none; user-select:none; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf ha-icon { --mdc-icon-size:18px; width:18px; height:18px; display:inline-flex; flex:none; margin:0; color:inherit; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf:hover { background:rgba(var(--rgb-primary-color, 3, 169, 244), .08); }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf:focus-visible { outline:2px solid var(--primary-color, #03a9f4); outline-offset:1px; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf[disabled] { opacity:.55; cursor:progress; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf.pebs-wg-ok { color:var(--success-color, #43a047); border-color:currentColor; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf.pebs-wg-fehler { color:var(--error-color, #db4437); border-color:currentColor; white-space:normal; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf.pebs-wg-leise { color:var(--secondary-text-color, #727272); }
    .pebs-wg.pebs-wg-kompakt { margin:6px 0 0; gap:4px; }
    .pebs-wg.pebs-wg-kompakt .pebs-wg-knopf.pebs-wg-knopf { min-height:26px; padding:2px 9px; font-size:.78rem; }
    .pebs-wg.pebs-wg-kompakt .pebs-wg-knopf.pebs-wg-knopf ha-icon { --mdc-icon-size:16px; width:16px; height:16px; }
    .pebs-wg .pebs-wg-unten { flex-basis:100%; min-width:0; display:flex; flex-direction:column; gap:6px; }
    .pebs-wg .pebs-wg-unten:empty { display:none; }
    .pebs-wg .pebs-wg-angelegt { display:flex; align-items:center; gap:6px; font-size:.82rem; color:var(--secondary-text-color, #727272); }
    .pebs-wg .pebs-wg-angelegt ha-icon { --mdc-icon-size:16px; width:16px; height:16px; display:inline-flex; flex:none; margin:0; color:var(--success-color, #43a047); }
    .pebs-wg .pebs-wg-angelegt a { color:var(--primary-color, #03a9f4); cursor:pointer; text-decoration:none; }
    .pebs-wg .pebs-wg-klein { font-size:.78rem; line-height:1.35; color:var(--secondary-text-color, #727272); }
    .pebs-wg .pebs-wg-form { display:flex; flex-direction:column; gap:6px; padding:8px; border:1px solid var(--divider-color, #ddd); border-radius:10px; }
    .pebs-wg .pebs-wg-form textarea { box-sizing:border-box; width:100%; min-height:54px; resize:vertical; margin:0; font:inherit; font-size:.9rem;
      padding:6px 8px; border-radius:8px; border:1px solid var(--divider-color, #ddd); background:var(--card-background-color, #fff); color:var(--primary-text-color, #212121); }
    .pebs-wg .pebs-wg-form select { box-sizing:border-box; max-width:100%; margin:0; font:inherit; font-size:.85rem; padding:4px 6px; border-radius:8px;
      border:1px solid var(--divider-color, #ddd); background:var(--card-background-color, #fff); color:var(--primary-text-color, #212121); }
    .pebs-wg .pebs-wg-zeile { display:flex; flex-wrap:wrap; align-items:center; gap:6px; }
    .pebs-wg .pebs-wg-auftrag { border:1px solid var(--divider-color, #ddd); border-radius:10px; padding:6px 10px; font-size:.88rem; line-height:1.4; }
    .pebs-wg .pebs-wg-auftrag.pebs-wg-neu { border-color:var(--success-color, #43a047); }
    .pebs-wg .pebs-wg-q, .pebs-wg .pebs-wg-a { display:flex; align-items:flex-start; gap:8px; }
    .pebs-wg .pebs-wg-q > div, .pebs-wg .pebs-wg-a > div { min-width:0; flex:1; }
    .pebs-wg .pebs-wg-a { margin-top:6px; padding-top:6px; border-top:1px dashed var(--divider-color, #ddd); }
    .pebs-wg .pebs-wg-q > ha-icon, .pebs-wg .pebs-wg-a > ha-icon { --mdc-icon-size:18px; width:18px; height:18px; display:inline-flex; flex:none; margin:1px 0 0; color:var(--secondary-text-color, #727272); }
    .pebs-wg .pebs-wg-a > ha-icon { color:var(--primary-color, #03a9f4); }
    .pebs-wg .pebs-wg-text { white-space:pre-line; overflow-wrap:anywhere; }
    .pebs-wg .pebs-wg-auftrag .pebs-wg-zeile { margin-top:4px; }
    .pebs-wg .pebs-wg-auftrag .pebs-wg-form.pebs-wg-antwort { margin-top:6px; }
    .pebs-wg .pebs-wg-erl { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin-top:6px; padding:4px 8px; border-radius:8px;
      font-size:.85rem; line-height:1.35; background:rgba(67, 160, 71, .1); }
    .pebs-wg .pebs-wg-erl > span { flex:1; min-width:160px; overflow-wrap:anywhere; }
    .pebs-wg .pebs-wg-erl > ha-icon { --mdc-icon-size:18px; width:18px; height:18px; display:inline-flex; flex:none; margin:0; color:var(--success-color, #43a047); }
    .pebs-wg .pebs-wg-erl.pebs-wg-erl-fehler { background:rgba(219, 68, 55, .08); }
    .pebs-wg .pebs-wg-erl.pebs-wg-erl-fehler > ha-icon { color:var(--error-color, #db4437); }
    .pebs-wg .pebs-wg-erl.pebs-wg-erl-zurueck { background:transparent; padding-left:0; color:var(--secondary-text-color, #727272); }
    .pebs-wg .pebs-wg-erl.pebs-wg-erl-zurueck > ha-icon { color:inherit; }
    @media print { .pebs-wg { display:none !important; } }`;
  // ------------------------------------------------------------------ Ende „Weitergeben“

  // ------------------------------------------------------------------ Verbund (gleich in allen peBs-Karten)
  // peBs-Verbund: Unter jedem Eintrag (Meldung, Hinweis, Aufgabe, Frage …) steht eingeklappt eine Kurzzeile „Dazu in
  // anderen Integrationen: …“ – was die Zentrale im peBs Assistenten (Dienst zusammenhang, ab Assistent 1.69.0) zu
  // diesem Eintrag in den anderen peBs-Integrationen findet: dieselbe Sache dort (mit Stand), Buchungen, Bestellungen,
  // Dokumente, Mails, Claude-Fragen und Aufgaben. Antippen klappt alles auf, „Öffnen“ springt zum Eintrag. Wurde
  // dieselbe Sache woanders erledigt, steht darunter „Erledigt in … am …“. Ohne die Zentrale fehlt die Zeile; findet
  // sie nichts, auch.
  // Karte: PebsVerbund.html(karte, { herkunft, id, schluessel, bezuege }) gibt die Zeile als HTML zurück – herkunft =
  // Domain der Integration, id = Kennung des Eintrags dort, schluessel = Schlüssel aus „Weitergeben“
  // (PebsWeitergeben.schluessel, daran hängen Claude-Fragen und Aufgaben), bezuege = Liste „art:wert“ (buchung:…,
  // vertrag:…, bestellnr:…, vertragsnr:…, paperless:…, mail:…; Beschreibung in docs/verbund.md im Repo
  // peBs-Assistent). Die Kurzzeilen aller gezeigten Einträge holt der Baustein gesammelt mit einem Aufruf kurz nach
  // dem Zeichnen (gemerkt PebsVerbund.MERKEN_MS), das Aufgeklappte beim Antippen. Er zeichnet nur seine eigene Zeile
  // neu – die Karte muss dafür nichts tun. Klicks fängt er an this.shadowRoot ab (Erfassungsphase).
  class PebsVerbund {
    static html(karte, e) {
      if (!karte || !e || !e.herkunft || !e.id || !PebsVerbund.da(karte)) return "";
      const k = PebsVerbund.schluessel(e);
      PebsVerbund.eintraege.set(k, {
        herkunft: String(e.herkunft), id: String(e.id), schluessel: e.schluessel ? String(e.schluessel) : "",
        bezuege: (Array.isArray(e.bezuege) ? e.bezuege : []).map(String).slice(0, 80),
      });
      PebsVerbund.binden(karte);
      PebsVerbund.planen(karte, k);
      return `<div class="pebs-vb" data-pebs-vb="${k}">${PebsVerbund.zeile(k)}</div>`;
    }

    static da(karte) {
      const s = karte && karte._hass && karte._hass.services;
      return !!(s && s.pebs_assistent && s.pebs_assistent.zusammenhang);
    }

    static schluessel(e) {
      const s = `${e.herkunft}|${e.id}`;
      let h = 0x811c9dc5;
      for (let i = 0; i < s.length; i += 1) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
      }
      return `v${h.toString(36)}`;
    }

    // Kurzzeile (zugeklappt) bzw. alles (aufgeklappt)
    static zeile(k) {
      const esc = PebsVerbund.esc;
      const r = PebsVerbund.cache.get(k);
      if (!r || !r.daten) return "";
      const d = r.daten;
      const erledigt = d.erledigt && d.erledigt.text
        ? `<div class="pebs-vb-erledigt"><ha-icon icon="mdi:check-circle-outline"></ha-icon><span>${esc(d.erledigt.text)}</span></div>` : "";
      if (!d.anzahl) return erledigt;
      const auf = PebsVerbund.offen.has(k);
      const kopf = `<div class="pebs-vb-kopf" data-pebs-vb-auf="${k}" role="button" tabindex="0" title="${auf ? "Zuklappen" : "Alles zeigen, was die anderen peBs-Integrationen dazu wissen"}">`
        + `<ha-icon icon="mdi:link-variant"></ha-icon><span><b>Dazu in anderen Integrationen:</b> ${esc(d.kurz || `${d.anzahl} Treffer`)}</span>`
        + `<ha-icon class="pebs-vb-pfeil" icon="mdi:chevron-${auf ? "up" : "down"}"></ha-icon></div>`;
      return kopf + erledigt + (auf ? `<div class="pebs-vb-inhalt">${PebsVerbund.voll(k)}</div>` : "");
    }

    static voll(k) {
      const esc = PebsVerbund.esc;
      const r = PebsVerbund.cache.get(k);
      const v = r && r.voll;
      if (!v) return `<div class="pebs-vb-klein">${r && r.vollFehler ? esc(r.vollFehler) : "Wird geladen …"}</div>`;
      const gruppen = v.gruppen || [];
      if (!gruppen.length) return `<div class="pebs-vb-klein">Nichts mehr gefunden.</div>`;
      return gruppen.map((g) => `<div class="pebs-vb-gruppe"><div class="pebs-vb-gname">${g.icon ? `<ha-icon icon="${esc(g.icon)}"></ha-icon>` : ""}${esc(g.name || g.domain || "")}</div>`
        + (g.treffer || []).map((t) => {
          const stand = t.status_text ? `<span class="pebs-vb-stand${t.status && t.status !== "offen" ? " zu" : ""}">${esc(t.status_text)}</span>` : "";
          const link = t.link && t.link.pfad ? `<a href="#" data-pebs-vb-link="${esc(t.link.pfad)}" title="Dort öffnen">Öffnen</a>` : "";
          return `<div class="pebs-vb-treffer"><div class="pebs-vb-titel">${esc(t.titel || "")}${stand}${link}</div>${t.text ? `<div class="pebs-vb-text">${esc(t.text)}</div>` : ""}</div>`;
        }).join("") + "</div>").join("");
    }

    // Kurzzeilen gesammelt holen: alle Einträge der Karte ohne frische Antwort mit einem Aufruf
    static planen(karte, k) {
      const r = PebsVerbund.cache.get(k);
      if (r && (r.laedt || Date.now() - r.zeit < PebsVerbund.MERKEN_MS)) return;
      PebsVerbund.wartend.add(k);
      PebsVerbund.karteZuletzt = karte;
      clearTimeout(PebsVerbund.uhr);
      PebsVerbund.uhr = setTimeout(() => PebsVerbund.laden(), 80);
    }

    static async laden() {
      const karte = PebsVerbund.karteZuletzt;
      const hass = karte && karte._hass;
      const keys = [...PebsVerbund.wartend].slice(0, 120);
      PebsVerbund.wartend.clear();
      if (!hass || typeof hass.callWS !== "function" || !keys.length) return;
      const liste = keys.map((k) => ({ ref: k, ...PebsVerbund.eintraege.get(k) })).filter((e) => e.herkunft);
      keys.forEach((k) => PebsVerbund.cache.set(k, { ...(PebsVerbund.cache.get(k) || {}), laedt: true, zeit: Date.now() }));
      let antwort = null;
      try {
        const w = await hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "zusammenhang", service_data: { eintraege: liste }, return_response: true });
        antwort = (w && w.response && w.response.eintraege) || {};
      } catch (x) {
        antwort = {};
      }
      keys.forEach((k) => {
        const alt = PebsVerbund.cache.get(k) || {};
        PebsVerbund.cache.set(k, { ...alt, laedt: false, zeit: Date.now(), daten: antwort[k] || { anzahl: 0 }, voll: alt.voll && antwort[k] ? alt.voll : null });
        PebsVerbund.zeichnen(k);
      });
    }

    static async vollLaden(karte, k) {
      const hass = karte && karte._hass;
      const e = PebsVerbund.eintraege.get(k);
      if (!hass || !e) return;
      try {
        const w = await hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "zusammenhang", service_data: { eintraege: [{ ref: k, ...e }], voll: true }, return_response: true });
        const d = w && w.response && w.response.eintraege && w.response.eintraege[k];
        const alt = PebsVerbund.cache.get(k) || {};
        PebsVerbund.cache.set(k, { ...alt, daten: d || alt.daten, voll: d || { gruppen: [] }, vollFehler: "", zeit: Date.now() });
      } catch (x) {
        const alt = PebsVerbund.cache.get(k) || {};
        PebsVerbund.cache.set(k, { ...alt, vollFehler: `Nicht geladen: ${x.message || x}` });
      }
      PebsVerbund.zeichnen(k);
    }

    // nur die eigene Zeile neu zeichnen – in allen Karten, die sie zeigen
    static zeichnen(k) {
      for (const karte of PebsVerbund.karten) {
        const w = karte.shadowRoot;
        if (!w || typeof w.querySelectorAll !== "function") continue;
        w.querySelectorAll(`[data-pebs-vb="${k}"]`).forEach((el) => { el.innerHTML = PebsVerbund.zeile(k); });
      }
    }

    static binden(karte) {
      PebsVerbund.karten.add(karte);
      const w = karte.shadowRoot;
      if (!w || typeof w.addEventListener !== "function") return;
      if (!w.__pebsVbBlatt) {
        try {
          w.__pebsVbBlatt = new CSSStyleSheet();
          w.__pebsVbBlatt.replaceSync(PebsVerbund.STIL);
        } catch (x) {
          w.__pebsVbBlatt = "ohne";
        }
      }
      if (w.__pebsVbBlatt !== "ohne" && Array.isArray(w.adoptedStyleSheets) && !w.adoptedStyleSheets.includes(w.__pebsVbBlatt)) {
        try {
          w.adoptedStyleSheets = [...w.adoptedStyleSheets, w.__pebsVbBlatt];
        } catch (x) {
          /* ohne eigenen Stil */
        }
      }
      if (w.__pebsVbAn) return;
      w.__pebsVbAn = true;
      const handeln = (ev) => {
        const t = ev.target && ev.target.closest ? ev.target : null;
        if (!t) return;
        const link = t.closest("[data-pebs-vb-link]");
        const auf = link ? null : t.closest("[data-pebs-vb-auf]");
        if (!link && !auf) return;
        if (ev.type === "keydown" && ev.key !== "Enter" && ev.key !== " ") return;
        ev.preventDefault();
        ev.stopPropagation();
        if (link) {
          PebsVerbund.navigieren(link.dataset.pebsVbLink);
          return;
        }
        const k = auf.dataset.pebsVbAuf;
        if (PebsVerbund.offen.has(k)) PebsVerbund.offen.delete(k);
        else {
          PebsVerbund.offen.add(k);
          const r = PebsVerbund.cache.get(k);
          if (!r || !r.voll) PebsVerbund.vollLaden(karte, k);
        }
        PebsVerbund.zeichnen(k);
      };
      w.addEventListener("click", handeln, true);
      w.addEventListener("keydown", handeln, true);
    }

    static navigieren(pfad) {
      if (!pfad) return;
      window.history.pushState(null, "", pfad);
      window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
    }

    // nach einer eigenen Antwort (Erledigt, Ignorieren …): Kurzzeilen neu holen
    static vergessen() {
      PebsVerbund.cache.clear();
    }

    static esc(s) {
      return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }
  }
  PebsVerbund.MERKEN_MS = 120000;
  PebsVerbund.eintraege = new Map(); // Schlüssel → { herkunft, id, schluessel, bezuege }
  PebsVerbund.cache = new Map(); // Schlüssel → { zeit, laedt, daten, voll, vollFehler }
  PebsVerbund.offen = new Set();
  PebsVerbund.wartend = new Set();
  PebsVerbund.karten = new Set();
  PebsVerbund.karteZuletzt = null;
  PebsVerbund.uhr = null;
  PebsVerbund.STIL = `.pebs-vb { margin:6px 0 0; font-size:.85rem; line-height:1.35; }
    .pebs-vb:empty { display:none; }
    .pebs-vb .pebs-vb-kopf { display:flex; align-items:flex-start; gap:6px; padding:5px 8px; border-radius:8px; cursor:pointer;
      border:1px dashed var(--divider-color, #ddd); color:var(--secondary-text-color, #727272); -webkit-user-select:none; user-select:none; }
    .pebs-vb .pebs-vb-kopf:hover { background:rgba(var(--rgb-primary-color, 3, 169, 244), .06); }
    .pebs-vb .pebs-vb-kopf:focus-visible { outline:2px solid var(--primary-color, #03a9f4); outline-offset:1px; }
    .pebs-vb .pebs-vb-kopf b { color:var(--primary-text-color, #212121); font-weight:600; }
    .pebs-vb .pebs-vb-kopf > span { flex:1; min-width:0; overflow-wrap:anywhere; }
    .pebs-vb ha-icon { --mdc-icon-size:16px; width:16px; height:16px; display:inline-flex; flex:none; margin:1px 0 0; }
    .pebs-vb .pebs-vb-kopf > ha-icon:first-child { color:var(--primary-color, #03a9f4); }
    .pebs-vb .pebs-vb-erledigt { display:flex; align-items:center; gap:6px; margin:4px 2px 0; color:var(--success-color, #43a047); font-size:.82rem; }
    .pebs-vb .pebs-vb-inhalt { margin:4px 0 0 10px; padding-left:10px; border-left:2px solid var(--divider-color, #ddd); display:flex; flex-direction:column; gap:8px; }
    .pebs-vb .pebs-vb-gname { display:flex; align-items:center; gap:5px; font-weight:600; font-size:.8rem; color:var(--secondary-text-color, #727272);
      text-transform:none; margin-bottom:2px; }
    .pebs-vb .pebs-vb-treffer { padding:3px 0; }
    .pebs-vb .pebs-vb-titel { display:flex; flex-wrap:wrap; align-items:baseline; gap:6px; color:var(--primary-text-color, #212121); overflow-wrap:anywhere; }
    .pebs-vb .pebs-vb-titel a { color:var(--primary-color, #03a9f4); text-decoration:none; font-size:.8rem; cursor:pointer; }
    .pebs-vb .pebs-vb-text { font-size:.8rem; color:var(--secondary-text-color, #727272); white-space:pre-line; overflow-wrap:anywhere; }
    .pebs-vb .pebs-vb-stand { font-size:.72rem; padding:0 6px; border-radius:8px; border:1px solid var(--warning-color, #ffa600); color:var(--warning-color, #ffa600); }
    .pebs-vb .pebs-vb-stand.zu { border-color:var(--success-color, #43a047); color:var(--success-color, #43a047); }
    .pebs-vb .pebs-vb-klein { font-size:.8rem; color:var(--secondary-text-color, #727272); }
    @media print { .pebs-vb { display:none !important; } }`;
  // ------------------------------------------------------------------ Ende „Verbund“

  // ------------------------------------------------------------------ Die Karte
  // ------------------------------------------------------------------ Auf- und Zuklappen (gleich in allen peBs-Karten)
  // Jeder aufklappbare Bereich (<details>) zeigt rechts in seiner Überschrift einen Doppelpfeil als Markierung: nach unten =
  // lässt sich aufklappen, nach oben = ist offen. Die ganze Zeile der Überschrift reagiert auf Tipp und Klick, ein Tipp auf
  // eine offene Überschrift klappt den Bereich wieder zu. Ist ein Bereich offen, steht an seinem Ende die Zeile „Zuklappen“
  // mit Doppelpfeil nach oben – auch sie reagiert auf ganzer Breite. Danach rollt die Überschrift wieder ins Bild, falls sie
  // nach oben hinausgeschoben war. Am Aufbau der Karte ändert sich nichts: Pfeil und Zeile unten sind reine Gestaltung
  // (::after), der Tipp auf die Zeile unten wird an der Wurzel abgefangen; die Karte erfährt das Zuklappen wie gewohnt über
  // „toggle“. Ausnehmen: <details data-pebs-klapp="aus"> (z. B. Menüs, die nur wie ein Aufklapp-Bereich gebaut sind).
  // Einbinden: PebsKlappen.anbinden(shadowRoot) – auch für Fenster mit eigener Wurzel; mehrfaches Anbinden schadet nicht.
  class PebsKlappen {
    static anbinden(wurzel) {
      if (!wurzel) return null;
      let k = PebsKlappen.gebunden.get(wurzel);
      if (!k) {
        k = new PebsKlappen(wurzel);
        PebsKlappen.gebunden.set(wurzel, k);
      }
      return k;
    }

    constructor(wurzel) {
      this.wurzel = wurzel;
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsKlappen.stil());
        wurzel.adoptedStyleSheets = [...(wurzel.adoptedStyleSheets || []), blatt];
      } catch (e) {
        return; // ältere Browser oder Tests ohne echtes DOM: ohne Pfeil und ohne Zeile unten
      }
      if (typeof wurzel.addEventListener !== "function") return;
      wurzel.addEventListener("click", (e) => this.klick(e));
    }

    // Ein Klick, der den Bereich selbst trifft (nicht seinen Inhalt), und zwar in der Zeile ganz unten
    klick(e) {
      const d = e.target;
      if (!d || d.localName !== "details" || !d.open || d.getAttribute("data-pebs-klapp") === "aus") return;
      if (!PebsKlappen.inZeileUnten(d, e.clientY)) return;
      e.preventDefault();
      d.open = false;
      const kopf = d.querySelector(":scope > summary") || d;
      const zeigen = () => {
        const r = kopf.getBoundingClientRect();
        const hoehe = window.innerHeight || document.documentElement.clientHeight;
        if (r.top < 64 || r.bottom > hoehe) kopf.scrollIntoView({ block: "center", behavior: "auto" });
      };
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(zeigen);
      else zeigen();
    }

    static inZeileUnten(d, y) {
      const r = d.getBoundingClientRect();
      let hoehe = 40, rand = 0;
      try {
        const zeile = getComputedStyle(d, "::after"), eigen = getComputedStyle(d);
        const px = (v) => parseFloat(v) || 0;
        hoehe = (px(zeile.height) || 20) + px(zeile.paddingTop) + px(zeile.paddingBottom) + px(zeile.borderTopWidth);
        rand = px(eigen.paddingBottom) + px(eigen.borderBottomWidth);
      } catch (e) {
        /* dann mit den üblichen Maßen */
      }
      return y >= r.bottom - rand - hoehe - 1 && y <= r.bottom;
    }

    static pfeil(pfad) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#8a8a8a" d="${pfad}"/></svg>`;
      return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    }

    static stil() {
      const K = `details:not([data-pebs-klapp="aus"])`;
      const runter = PebsKlappen.pfeil("M16.59,5.59L18,7L12,13L6,7L7.41,5.59L12,10.17L16.59,5.59M16.59,11.59L18,13L12,19L6,13L7.41,11.59L12,16.17L16.59,11.59Z");
      const hoch = PebsKlappen.pfeil("M7.41,18.41L6,17L12,11L18,17L16.59,18.41L12,13.83L7.41,18.41M7.41,12.41L6,11L12,5L18,11L16.59,12.41L12,7.83L7.41,12.41Z");
      return `
        ${K} > summary { cursor: pointer; list-style: none; position: relative; box-sizing: border-box; padding-right: 30px;
          min-height: 28px; -webkit-tap-highlight-color: transparent; }
        ${K} > summary::-webkit-details-marker { display: none; }
        ${K} > summary::marker { content: ""; }
        ${K} > summary::after { content: ""; position: absolute; right: 4px; top: 50%; width: 22px; height: 22px;
          margin: -11px 0 0; padding: 0; border: 0; transform: none; background: ${runter} center / 22px 22px no-repeat; }
        ${K}[open] > summary::after { background-image: ${hoch}; }
        ${K}[open]::after { content: "Zuklappen"; display: block; box-sizing: content-box; height: 20px; line-height: 20px;
          margin: 8px 0 0; padding: 10px 30px 10px 4px; border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
          color: var(--secondary-text-color, #727272); font-size: 13px; font-weight: 400; text-align: left; cursor: pointer;
          background: ${hoch} right 4px center / 22px 22px no-repeat; -webkit-tap-highlight-color: transparent; }
      `;
    }
  }
  PebsKlappen.gebunden = new WeakMap();
  // ------------------------------------------------------------------ Ende „Auf- und Zuklappen“

  // ------------------------------------------------------------------ Fragezeichen und Zahnrad (gleich in allen peBs-Karten)
  // Über der Karte steht rechts außen eine schmale Zeile mit zwei Zeichen: Fragezeichen = Erklärungen (grün umrandet),
  // Zahnrad = Einstellungen (blau umrandet). Nur die Zeichen öffnen (nicht die Zeile, kein Pfeil nach unten); der Bereich
  // geht direkt darunter auf und schiebt die Karte nach unten. Oben und unten hat er je eine Zeile in der Rahmenfarbe mit
  // Pfeil nach oben, die auf ganzer Breite schließt. Die Erklärungen sind nach Abschnitten gegliedert (Balken über die
  // ganze Breite): „Zu den Einstellungen“ (nur solange sie offen sind), „Zum Reiter …“ (nur der gerade offene), „Allgemein“.
  // Muster: peBs FRITZ!Box-Infos 1.14.0 (Wünsche des Nutzers vom 30.12.2026); Stand des Bausteins: 30.12.2026.
  //
  // Einbinden (Karten, die alles neu zeichnen – shadowRoot.innerHTML = …):
  //   direkt nach dem Zeichnen, vor dem Anbinden der Klicks:
  //     PebsLeiste.zeichnen(this, { hilfe: () => [[titel, html], …], einst: () => html, geaendert: bool, neu: () => this._render() });
  //   hilfe  – Abschnitte der Erklärungen; leere fallen weg. Fehlt hilfe, gibt es kein Fragezeichen.
  //   einst  – eigene Einstellungen der Karte als HTML (wird in den blauen Bereich gesetzt). Fehlt einst, zeigt die Karte
  //            das Zahnrad nur, wenn „peBs Menü-Zahlen“ Schalter für sie hat (es fragt dann pebsEinstellungenPlatz() ab).
  //   einstHilfe – Erklärung zu den Einstellungen (HTML), steht bei offenen Einstellungen als erster Abschnitt.
  //   geaendert – oranger Punkt am Zahnrad (nicht gespeicherte Änderungen).
  //   schonen – true: Erklärungen und Einstellungen nur bei Änderung neu setzen, die Einstellungen nie, während darin
  //            getippt wird (für Karten, die nur Teile neu zeichnen und ihre Klicks an der Wurzel abfangen).
  //   neu    – zeichnet die Karte neu, wenn ein Bereich auf- oder zugeht. Fehlt neu (Karten, die ihr Gerüst nur einmal bauen),
  //            zeichnet nur der Baustein seine Zeile und Bereiche neu.
  //   In der Karte außerdem: pebsEinstellungenPlatz() { return PebsLeiste.platz(this); }
  // Der Baustein hält seine Zeile und die beiden Bereiche in einem eigenen Knoten und setzt ihn nach jedem Zeichnen wieder
  // an den Anfang – so überleben die Schalter von „peBs Menü-Zahlen“ das Neuzeichnen. Offen/zu merkt er sich selbst:
  // PebsLeiste.offen(karte, "einst" | "hilfe") und PebsLeiste.oeffnen(karte, name, auf = true, zeichnen = true).
  class PebsLeiste {
    static stand(karte) {
      return (karte._pl ||= { hilfe: false, einst: false, mz: 0, knoten: null, opt: {}, gebunden: false });
    }

    static offen(karte, name) { return !!PebsLeiste.stand(karte)[name === "hilfe" ? "hilfe" : "einst"]; }

    static oeffnen(karte, name, auf = true, zeichnen = true) {
      const p = PebsLeiste.stand(karte), n = name === "hilfe" ? "hilfe" : "einst";
      if (p[n] === !!auf) return;
      p[n] = !!auf;
      if (!zeichnen) return;
      if (typeof p.opt.neu === "function") p.opt.neu(); else PebsLeiste.zeichnen(karte, p.opt); // ohne „neu“ zeichnet nur der Baustein neu
    }

    // Für „peBs Menü-Zahlen“ (ab 2.14.0): Platz für seine Schalter, solange die Einstellungen offen sind
    static platz(karte) {
      const p = PebsLeiste.stand(karte), neu = !PebsLeiste.mzDa(p);
      p.mz = Date.now();
      if (neu && p.knoten) PebsLeiste.leiste(karte); // jetzt ist bekannt, dass es Schalter gibt: Zahnrad zeigen
      return p.einst && p.knoten ? p.knoten.querySelector("#pl-mz") : null;
    }

    static mzDa(p) { return Date.now() - p.mz < 20000; }

    static esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

    static bauen(karte) {
      const p = PebsLeiste.stand(karte);
      if (p.knoten) return p.knoten;
      const k = p.knoten = document.createElement("div");
      k.id = "pl";
      const zu = (name, icon, text) => `<div id="pl-${name}" class="pl pl-${name}" hidden><button type="button" class="pl-zu" data-pl="${name}-zu" title="${text} schließen"><ha-icon icon="${icon}"></ha-icon><span>${text}</span><i class="pl-version"></i><b>▴</b></button><div id="pl-${name}-inhalt" class="pl-inhalt"></div>${name === "einst" ? `<div id="pl-mz" class="pl-inhalt pl-mz"></div>` : ""}<button type="button" class="pl-zu unten" data-pl="${name}-zu" data-unten="1" title="${text} schließen"><b>▴</b>${text} schließen</button></div>`;
      k.innerHTML = `<style>${PebsLeiste.stil()}</style><div id="pl-leiste"></div>${zu("hilfe", "mdi:help-circle-outline", "Erklärungen")}${zu("einst", "mdi:cog-outline", "Einstellungen")}`;
      return k;
    }

    static binden(karte) {
      const p = PebsLeiste.stand(karte), w = karte.shadowRoot;
      if (p.gebunden || !w || typeof w.addEventListener !== "function") return;
      p.gebunden = true;
      w.addEventListener("click", (ev) => {
        const el = (ev.composedPath?.() || []).find((x) => x?.dataset?.pl);
        if (!el || !p.knoten?.contains(el)) return;
        ev.stopPropagation();
        const a = el.dataset.pl;
        if (a === "hilfe") PebsLeiste.oeffnen(karte, "hilfe", !p.hilfe);
        else if (a === "einst") PebsLeiste.oeffnen(karte, "einst", !p.einst);
        else if (a === "hilfe-zu" || a === "einst-zu") {
          PebsLeiste.oeffnen(karte, a.startsWith("hilfe") ? "hilfe" : "einst", false);
          // unten geschlossen: die Zeile mit den Zeichen wieder ins Bild holen (nur so weit wie nötig)
          if (el.dataset.unten) {
            const z = p.knoten.querySelector("#pl-leiste");
            if (typeof PebsPosition !== "undefined" && PebsPosition.zeigen) PebsPosition.zeigen(z);
          }
        }
      }, true);
    }

    static leiste(karte) {
      const p = PebsLeiste.stand(karte), o = p.opt, ziel = p.knoten.querySelector("#pl-leiste");
      const mitHilfe = typeof o.hilfe === "function", mitEinst = typeof o.einst === "function" || PebsLeiste.mzDa(p);
      if (!mitEinst && p.einst) p.einst = false;
      const html = !mitHilfe && !mitEinst ? "" : `<div class="pl-leiste">${mitHilfe ? `<button type="button" class="pl-knopf pl-k-hilfe${p.hilfe ? " an" : ""}" data-pl="hilfe" aria-expanded="${p.hilfe}" aria-label="Erklärungen" title="Erklärungen zu dem, was gerade offen ist"><ha-icon icon="mdi:help-circle-outline"></ha-icon></button>` : ""}${mitEinst ? `<button type="button" class="pl-knopf pl-k-einst${p.einst ? " an" : ""}" data-pl="einst" aria-expanded="${p.einst}" aria-label="Einstellungen" title="Einstellungen${o.geaendert ? " – nicht gespeicherte Änderungen" : ""}"><ha-icon icon="mdi:cog-outline"></ha-icon>${o.geaendert ? `<span class="pl-punkt">•</span>` : ""}</button>` : ""}</div>`;
      if (p.leisteHtml !== html) { ziel.innerHTML = html; p.leisteHtml = html; }
    }

    static zeichnen(karte, opt = {}) {
      const w = karte.shadowRoot;
      if (!w || typeof document === "undefined" || typeof w.insertBefore !== "function") return; // Tests ohne echtes DOM: ohne Zeile
      const p = PebsLeiste.stand(karte);
      p.opt = opt;
      const k = PebsLeiste.bauen(karte);
      PebsLeiste.binden(karte);
      if (w.firstChild !== k) w.insertBefore(k, w.firstChild);
      // Versionsnummer der Karte rechts in der Kopfzeile beider Bereiche (opt.version), statt unten in den Erklärungen
      k.querySelectorAll(".pl-version").forEach((v) => { const nr = opt.version || karte.pebsVersion; const s = nr ? `Version ${nr}` : ""; if (v.textContent !== s) v.textContent = s; });
      PebsLeiste.leiste(karte);
      const teil = (titel, html) => (html ? `<div class="pl-teil"><div class="pl-titel">${titel}</div>${html}</div>` : "");
      const hilfe = k.querySelector("#pl-hilfe"), einst = k.querySelector("#pl-einst");
      // zuerst die Einstellungen: Ihre Erklärung („Zu den Einstellungen“) kann dabei erst entstehen
      einst.hidden = !p.einst;
      const eigen = p.einst && typeof opt.einst === "function" ? opt.einst() || "" : "";
      const ziel = k.querySelector("#pl-einst-inhalt");
      // schonen: Bereich nur bei Änderung neu setzen und nie, während darin getippt wird (Karten, die nur Teile neu zeichnen)
      const aktiv = w.activeElement, tippt = opt.schonen && aktiv && ziel.contains(aktiv) && /^(INPUT|TEXTAREA|SELECT)$/.test(aktiv.tagName);
      if (!(opt.schonen && (tippt || p.einstHtml === eigen))) { ziel.innerHTML = eigen; p.einstHtml = eigen; }
      ziel.hidden = !eigen;
      const hilfeAuf = p.hilfe && typeof opt.hilfe === "function";
      hilfe.hidden = !hilfeAuf;
      const hilfeHtml = hilfeAuf
        ? (p.einst && opt.einstHilfe ? teil("Zu den Einstellungen", typeof opt.einstHilfe === "function" ? opt.einstHilfe() : opt.einstHilfe) : "")
          + (opt.hilfe() || []).filter(Boolean).map(([t, h]) => teil(t, h)).join("")
        : "";
      // schonen: Aufgeklapptes bleibt offen, solange sich der Text nicht ändert
      if (!(opt.schonen && p.hilfeHtml === hilfeHtml)) { k.querySelector("#pl-hilfe-inhalt").innerHTML = hilfeHtml; p.hilfeHtml = hilfeHtml; }
    }

    static stil() {
      const grund = "var(--card-background-color, var(--ha-card-background, #fff))";
      return `
        #pl { display: block; color: var(--primary-text-color); font-size: 14px; }
        .pl-leiste { display: flex; justify-content: flex-end; align-items: center; gap: 2px; min-height: 32px; padding: 0 8px; }
        .pl-knopf { position: relative; flex: none; display: flex; align-items: center; justify-content: center; width: 40px; height: 32px; padding: 0; border: 0; border-radius: 8px; background: none; color: var(--secondary-text-color); cursor: pointer; --mdc-icon-size: 20px; }
        .pl-knopf:hover, .pl-knopf:focus-visible { color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 10%, transparent); outline: none; }
        .pl-knopf.pl-k-einst.an { color: #1976d2; } .pl-knopf.pl-k-hilfe.an { color: var(--success-color, #43a047); }
        .pl-punkt { position: absolute; top: -2px; right: 4px; font-size: 20px; line-height: 1; color: var(--accent-color, #ff9800); }
        .pl { --pl-farbe: #1976d2; --pl-grund: color-mix(in srgb, var(--primary-text-color) 7%, ${grund}); --pl-kopf: color-mix(in srgb, var(--primary-text-color) 28%, ${grund});
          margin: 0 8px 8px; border: 2px solid var(--pl-farbe); border-radius: 12px; overflow: hidden; background: var(--pl-grund); color: var(--primary-text-color); }
        .pl[hidden], .pl-inhalt[hidden] { display: none; }
        .pl-hilfe { --pl-farbe: var(--success-color, #43a047); --pl-grund: color-mix(in srgb, var(--success-color, #43a047) 9%, ${grund}); --pl-kopf: color-mix(in srgb, var(--success-color, #43a047) 46%, ${grund}); }
        .pl-zu { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 26px; margin: 0; padding: 2px 12px; border: 0; border-radius: 0; background: var(--pl-farbe); font: inherit; font-size: 13px; font-weight: 600; color: #fff; cursor: pointer; text-align: left; --mdc-icon-size: 16px; }
        .pl-zu span { flex: 1; min-width: 0; } .pl-zu .pl-version { flex: none; font-style: normal; font-weight: 400; font-size: 12px; opacity: .9; } .pl-zu b { flex: none; font-size: 13px; padding: 0 6px; }
        .pl-zu.unten { justify-content: center; font-weight: 500; } .pl-zu.unten b { padding: 0 6px 0 0; }
        .pl-inhalt { padding: 6px 12px 8px; } .pl-mz:empty { display: none; } .pl-inhalt:not([hidden]) + .pl-mz { border-top: 1px solid var(--divider-color); }
        .pl-titel { margin: 10px -12px 4px; padding: 6px 12px; background: var(--pl-kopf); font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: var(--primary-text-color); }
        .pl-hilfe .pl-inhalt { padding-top: 0; } .pl-hilfe .pl-teil:first-child > .pl-titel { margin-top: 0; }
        .pl-einst #pl-einst-inhalt h3, .pl-einst #pl-einst-inhalt h4 { margin: 14px -12px 8px; padding: 6px 12px; background: var(--pl-kopf); font-size: 13.5px; font-weight: 700; display: flex; align-items: center; gap: 6px; }
        .pl-einst #pl-einst-inhalt > :first-child > h4:first-child, .pl-einst #pl-einst-inhalt > h4:first-child { margin-top: -6px; }
        /* Einstellungen, die die Karte bisher als eigenen Kasten (.einst) in sich zeigte: ohne dessen Rahmen */
        #pl .pl-einst .einst { border: 0; border-radius: 0; padding: 0; margin: 0; background: none; }
        /* Einstellungen, die die Karte bisher als Fenster (.dialog) zeigte: hier ohne Kasten, Schatten und feste Breite */
        #pl .pl-einst .dialog { position: static; width: auto; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; border-radius: 0; box-shadow: none; background: none; overflow: visible; transform: none; animation: none; }
        /* … oder als Kasten in der Kopfzeile (.panel.settings mit eigener Überschrift .p-title) */
        #pl .pl-einst .panel { max-width: none; margin: 0; padding: 0; border: 0; border-radius: 0; box-shadow: none; background: none; }
        #pl .pl-einst .panel > .p-title:first-child { display: none; }
        /* Erklärungen als Zeilen – gleich, wie die Karte ihre zugeklappten Erklärungen baut (details.pebs-hilfe, .hilfe, .erkl …) */
        #pl .pl-hilfe details { margin: 0; padding: 0; border: 0; border-radius: 0; background: none; box-shadow: none; }
        #pl .pl-hilfe details + details { border-top: 1px solid color-mix(in srgb, var(--pl-farbe) 18%, transparent); }
        #pl .pl-hilfe details > summary { display: flex; align-items: center; gap: 6px; margin: 0; padding: 8px 0; font-size: 14px; font-weight: 400; color: var(--primary-text-color); cursor: pointer; list-style: none; }
        #pl .pl-hilfe details > summary::-webkit-details-marker { display: none; }
        #pl .pl-hilfe details > summary ha-icon { --mdc-icon-size: 18px; flex: none; color: var(--secondary-text-color); transform: none; }
        #pl .pl-hilfe details > summary .pebs-hilfe-pfeil, #pl .pl-hilfe details > summary .pfeil, #pl .pl-hilfe details > summary ha-icon[icon^="mdi:chevron"] { display: none; }
        #pl .pl-hilfe details > :not(summary) { font-size: 13.5px; line-height: 1.45; color: var(--primary-text-color); }
        #pl .pl-hilfe details ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; }
        #pl .pl-hilfe details p { margin: 6px 0 0; }
        /* Aufklappbare Zeilen hinterlegt: zugeklappt grau, aufgeklappt oben und unten in der Farbe des Bereichs (hellgrün bzw. hellblau) */
        .pl { --pl-zeile: color-mix(in srgb, var(--primary-text-color) 9%, var(--pl-grund)); --pl-zeile-offen: color-mix(in srgb, var(--pl-farbe) 26%, var(--pl-grund)); }
        #pl .pl details > summary { background-color: var(--pl-zeile); }
        #pl .pl details[open] > summary, #pl .pl details[open]::after { background-color: var(--pl-zeile-offen); }
        #pl .pl details[open]::after { border-top: 0; color: var(--primary-text-color); }
        #pl .pl-hilfe details > summary { margin: 0 -12px; padding: 4px 42px 4px 12px; min-height: 0; }
        #pl .pl-hilfe details > summary::after { right: 12px; }
        #pl .pl-hilfe details[open]::after { margin: 10px -12px 0; padding: 2px 42px 2px 12px; background-position: right 12px center; }
        #pl .pl-einst details[open]::after { padding-top: 2px; padding-bottom: 2px; }
        /* Keine feinen Trennlinien zwischen den Abschnitten der Einstellungen: Die Überschriften-Balken trennen schon */
        #pl .pl-einst #pl-einst-inhalt section { border-top: 0; border-bottom: 0; margin: 0; padding: 0; }
        /* Kein Leerraum vor den Überschriften-Balken: oben direkt unter der Kopfzeile, dazwischen nur 6 px Luft zum Inhalt davor */
        #pl .pl-einst .pl-inhalt { padding-top: 0; }
        #pl .pl-einst #pl-einst-inhalt h3, #pl .pl-einst #pl-einst-inhalt h4 { margin-top: 6px; }
        #pl .pl-einst #pl-einst-inhalt > :first-child > h3:first-child, #pl .pl-einst #pl-einst-inhalt > :first-child > h4:first-child, #pl .pl-einst #pl-einst-inhalt > h3:first-child, #pl .pl-einst #pl-einst-inhalt > h4:first-child { margin-top: 0; }
        #pl .pl-einst #pl-einst-inhalt section > :last-child { margin-bottom: 0; }
        #pl .pl-einst #pl-einst-inhalt hr { display: none; }
        #pl .pl-hilfe details > :not(summary) { margin-top: 8px; }
        @media print { #pl { display: none; } }
      `;
    }
  }
  // ------------------------------------------------------------------ Ende „Fragezeichen und Zahnrad“

  // ------------------------------------------------------------------ Felder im Karten-Editor (gleich in allen peBs-Karten)
  // Macht alle Einstellungen einer Karte im Editor von Home Assistant als Felder änderbar, ohne Code. Karten geben
  // PebsFelder.form([...]) in getConfigForm() zurück, Zeilen einer Entitäten-Karte PebsFelder.element([...]) in getConfigElement()
  // (dort kennt Home Assistant getConfigForm nicht). Lange Listen immer ans Ende, Überschriften und Farben nach oben.
  // Keine Listen in Listen: Home Assistant öffnet je Eintrag ein Fenster, ein zweites darin geht nicht zuverlässig.
  class PebsFelder {
    static feld(name, label, selector, hilfe = "", mehr = {}) { return { name, label, selector, hilfe, ...mehr }; }
    static text(name, label, hilfe, mehr) { return PebsFelder.feld(name, label, { text: {} }, hilfe, mehr); }
    static langtext(name, label, hilfe) { return PebsFelder.feld(name, label, { text: { multiline: true } }, hilfe); }
    static texte(name, label, hilfe) { return PebsFelder.feld(name, label, { text: { multiple: true } }, hilfe); }
    static zahl(name, label, min, max, einheit, hilfe, step = 1) {
      return PebsFelder.feld(name, label, { number: { min, max, step, mode: "box", ...(einheit ? { unit_of_measurement: einheit } : {}) } }, hilfe);
    }
    static schalter(name, label, hilfe) { return PebsFelder.feld(name, label, { boolean: {} }, hilfe); }
    static symbol(name, label) { return PebsFelder.feld(name, label, { icon: {} }); }
    static entitaet(name, label, domain, hilfe, mehr) {
      return PebsFelder.feld(name, label, { entity: domain ? { filter: { domain } } : {} }, hilfe, mehr);
    }
    static wahl(name, label, werte, hilfe, mehr = {}) {
      return PebsFelder.feld(name, label, { select: { mode: "dropdown", options: werte.map(([value, text]) => ({ value: String(value), label: text })), ...mehr } }, hilfe);
    }
    static liste(name, label, titel, zweite, felder, hilfe) {
      const fields = Object.fromEntries(felder.map((f) => [f.name, { label: f.label, selector: f.selector, ...(f.required ? { required: true } : {}) }]));
      return PebsFelder.feld(name, label, { object: { multiple: true, label_field: titel, ...(zweite ? { description_field: zweite } : {}), fields } }, hilfe);
    }
    // Aufklappbare Gruppe; mit name liegen die Werte darin unter diesem Namen, sonst direkt in der Karte
    static gruppe(name, title, icon, schema, offen = false) {
      return { name: name || title, type: "expandable", title, icon, expanded: offen, schema, ...(name ? {} : { flatten: true }) };
    }
    static form(schema) {
      return { schema, computeLabel: (s) => s.label || s.title || s.name, computeHelper: (s) => s.hilfe || "" };
    }
    // Geleerte Felder kommen als undefined – sie sollen den Standard der Karte nicht überschreiben
    static sauber(c) { return Object.fromEntries(Object.entries(c || {}).filter(([, w]) => w !== undefined && w !== null)); }
    static element(schema) {
      if (!customElements.get("pebs-felder-editor")) customElements.define("pebs-felder-editor", class extends HTMLElement {
        set hass(h) { this._h = h; if (this._f) this._f.hass = h; }
        setConfig(c) {
          this._c = c;
          if (!this._f) {
            const f = (this._f = document.createElement("ha-form"));
            Object.assign(f, this.felder);
            f.addEventListener("value-changed", (ev) => {
              ev.stopPropagation();
              this._c = { ...this._c, ...ev.detail.value };
              for (const k of Object.keys(this._c)) if (this._c[k] === undefined) delete this._c[k];
              f.data = this._c;
              this.dispatchEvent(new CustomEvent("config-changed", { detail: { config: this._c }, bubbles: true, composed: true }));
            });
            this.appendChild(f);
          }
          this._f.hass = this._h;
          this._f.data = c;
        }
      });
      const e = document.createElement("pebs-felder-editor");
      e.felder = PebsFelder.form(schema);
      return e;
    }
  }
  // ------------------------------------------------------------------ Ende „Felder im Karten-Editor“

  class KostenKarte extends HTMLElement {
    static getConfigForm() {
      const F = PebsFelder;
      return F.form([
        F.text("titel", "Überschrift", "Leer = „Kostenaufstellung“."),
        F.wahl("ansicht", "Ansicht beim Öffnen", [["gruppen", "Gruppen"], ["kategorien", "Kategorien"]]),
        F.wahl("arten", "Nur diese Arten von Gruppen zeigen", [["fahrzeug", "Fahrzeuge"], ["haus", "Haus"], ["person", "Personen"], ["sonstiges", "Sonstiges"]], "Nichts gewählt = alle.", { multiple: true, mode: "list" }),
        F.texte("gruppen", "Nur diese Gruppen zeigen", "Name wie in der Karte. Leer = alle."),
      ]);
    }

    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      PebsPosition.anbinden(this.shadowRoot);
      PebsKlappen.anbinden(this.shadowRoot); // Doppelpfeil und „Zuklappen“ an jeder aufklappbaren Zeile
      this._mk = new PebsMarkieren(this.shadowRoot, { tips: ".tip" });
      PebsLeeren.anbinden(this.shadowRoot); // ✕ zum Leeren in allen Eingabe- und Suchfeldern
      PebsAz.anbinden(this.shadowRoot); // Auswahllisten von A bis Z
      PebsAktualisieren.anbinden(this.shadowRoot); // animierter Aktualisieren-Knopf
      this._jahr = null; // „2026“ … oder „alle“
      this._ansicht = "gruppen"; // gruppen | kategorien
      this._offen = new Set(); // aufgeklappt: g:<Gruppe>, k:<Gruppe>:<Kategorie>, kk:<Kategorie>, p:<Posten>, ohne, aus, chronik:<Gruppe>
      this._verteilt = false;
      this._suche = "";
      this._form = null; // { art: zuordnen | notiz | eintrag | gruppe, key, werte }
      this._einst = false;
      this._markiert = "";
      this._bestaetigen = "";
      // Mehrfachauswahl (ab 1.5.0): Haken je Posten, Suche in „Ohne Gruppe“ und „Zählt nicht mit“, Leiste unten
      this._wahl = new Set(); // markierte Posten (Schlüssel)
      this._wahlWerte = { gruppe: "", kategorie: "" }; // Leiste unten: Gruppe, Kategorie, Kästchen
      this._wahlFertig = null; // { text, bis } – Rückmeldung in der Leiste nach dem Zuordnen
      this._listenSuche = { ohne: "", aus: "" }; // Suche in der Liste
      this._listen = {}; // beim Darstellen: Liste → wählbare Posten darin (für „Alle markieren“)
      this._gezeigt = new Set(); // beim Darstellen: Posten, die gerade zu sehen sind
      this.shadowRoot.addEventListener("click", (e) => this._klick(e));
      this.shadowRoot.addEventListener("change", (e) => this._aenderung(e));
      this.shadowRoot.addEventListener("input", (e) => this._eingabe(e));
      // Vorschlag oder ✕ am Chip antippen: Fokus bleibt im Suchfeld, die Tastatur bleibt offen
      this.shadowRoot.addEventListener("mousedown", (e) => {
        if (e.target.closest?.(".kvz, .kchip-x")) e.preventDefault();
      });
      this.shadowRoot.addEventListener("keydown", (e) => this._kontoTaste(e));
      this.shadowRoot.addEventListener("pointermove", (e) => this._tipZeigen(e));
      this.shadowRoot.addEventListener("pointerleave", () => this._tipWeg(), true);
    }

    // Rückmeldung beim Speichern (Knopf blinkt, dann ✓ oder ✗)
    get _sp() {
      if (!this.__sp) this.__sp = new PebsSpeichern(this.shadowRoot);
      return this.__sp;
    }

    setConfig(c) {
      this._c = { titel: "Kostenaufstellung", ...PebsFelder.sauber(c) };
      if (["gruppen", "kategorien"].includes(this._c.ansicht)) this._ansicht = this._c.ansicht;
      this._darstellen();
    }

    static getStubConfig() {
      return {};
    }

    getCardSize() {
      return 10;
    }

    getGridOptions() {
      return { columns: "full", rows: "auto", min_columns: 6 };
    }

    set hass(h) {
      const erst = !this._hass;
      this._hass = h;
      if (PebsWeitergeben.claudeNeu(this, h) && !erst && this._d) this._darstellen();
      const dunkel = !!h?.themes?.darkMode;
      if (dunkel !== this._dunkel) {
        this._dunkel = dunkel;
        if (!erst && this._d) this._darstellen();
      }
      if (erst) {
        this._laden();
        this._abonnieren();
      } else if (!this._abo) {
        const s = h.states?.["sensor.pebs_kostenaufstellung"]?.last_updated;
        if (s && s !== this._sensorStand) {
          this._sensorStand = s;
          this._neu();
        }
      }
    }

    connectedCallback() {
      // Sprung aus einer anderen peBs-Karte (z. B. Beleg im peBs Assistent): ?pebs_kosten=dok:…
      if (!this._ortHoerer) this._ortHoerer = () => setTimeout(() => this._sprungLesen(), 0);
      window.addEventListener("location-changed", this._ortHoerer);
      window.addEventListener("popstate", this._ortHoerer);
      this._sprungLesen();
      if (this._hass && !this._abo) this._abonnieren();
      if (!this._ro && typeof ResizeObserver !== "undefined") {
        this._ro = new ResizeObserver(() => {
          const b = this.clientWidth;
          if (Math.abs(b - (this._breite || 0)) > 20) {
            this._breite = b;
            clearTimeout(this._roTimer);
            this._roTimer = setTimeout(() => this._zeichnen(), 150);
          }
        });
        this._ro.observe(this);
      }
    }

    disconnectedCallback() {
      if (this._ortHoerer) {
        window.removeEventListener("location-changed", this._ortHoerer);
        window.removeEventListener("popstate", this._ortHoerer);
      }
      if (this._abo) {
        this._abo.then((weg) => weg && weg()).catch(() => {});
        this._abo = null;
      }
      if (this._ro) {
        this._ro.disconnect();
        this._ro = null;
      }
    }

    _abonnieren() {
      if (this._abo || !this._hass?.connection?.subscribeMessage || !this.isConnected) return;
      this._abo = this._hass.connection.subscribeMessage(() => this._neu(), { type: `${DOMAIN}/abonnieren` });
      this._abo.catch(() => { this._abo = null; });
    }

    _neu() {
      clearTimeout(this._neuTimer);
      this._neuTimer = setTimeout(() => this._laden(true), 800);
    }

    async _dienst(dienst, daten = {}) {
      const r = await this._hass.callWS({ type: "call_service", domain: DOMAIN, service: dienst, service_data: daten, return_response: true });
      return r && r.response;
    }

    // hintergrund: neue Daten von Home Assistant, nicht vom Antippen – dann Markierung nicht zerstören
    async _laden(hintergrund = false) {
      if (!this._hass) return;
      if (!this._hass.services?.[DOMAIN]?.daten) {
        this._fehler = "Die Integration „peBs Kostenaufstellung“ ist nicht eingerichtet (Einstellungen › Geräte & Dienste).";
        this._darstellen();
        return;
      }
      try {
        this._d = await this._dienst("daten");
        this._fehler = null;
      } catch (e) {
        this._fehler = `Daten nicht lesbar: ${e.message || e}`;
      }
      if (this._d && this._wahl.size) {
        // Markierte, die es nicht mehr gibt (oder die nicht mehr wählbar sind), fallen heraus
        const da = new Set((this._d.posten || []).filter((p) => this._waehlbar(p)).map((p) => p.key));
        for (const k of [...this._wahl]) if (!da.has(k)) this._wahl.delete(k);
      }
      if (this._d && !this._jahr) this._jahr = String(new Date().getFullYear());
      if (!hintergrund) this._sprungLesen(false);
      if (hintergrund && this._beschaeftigt()) {
        this._nachholen(true);
        return;
      }
      this._darstellen();
    }

    _nachholen(start = false) {
      if (start) this._wartet = true;
      clearTimeout(this._nachholTimer);
      if (!this._wartet) return;
      if (this._beschaeftigt()) {
        this._nachholTimer = setTimeout(() => this._nachholen(), 2000);
        return;
      }
      this._wartet = false;
      this._darstellen();
    }

    _auswahl() {
      const s = this.shadowRoot.getSelection ? this.shadowRoot.getSelection() : document.getSelection();
      if (!s || s.type !== "Range" || !String(s).trim()) return null;
      const n = s.anchorNode;
      return !n || this.shadowRoot.contains(n) || n === this ? s : null;
    }

    _beschaeftigt() {
      return !!(this._auswahl() || this._mk.belegt());
    }

    _meldung(text, fehler = false) {
      const el = this.shadowRoot.querySelector(".meldung");
      if (!el) return;
      el.textContent = text;
      el.style.display = text ? "block" : "none";
      el.style.color = fehler ? "var(--error-color, #db4437)" : "";
      clearTimeout(this._meldungTimer);
      if (text) this._meldungTimer = setTimeout(() => { el.style.display = "none"; }, fehler ? 9000 : 5000);
    }

    // ------------------------------------------------------------------ Sprung aus anderen Karten
    _sprungLesen(zeichnen = true) {
      const q = new URLSearchParams(location.search);
      const key = (q.get(PARAM) || "").trim().slice(0, 120);
      const gruppe = (q.get(`${PARAM}_gruppe`) || "").trim().slice(0, 60);
      const schluessel = key || gruppe ? location.pathname + location.search : "";
      if (!schluessel || schluessel === this._sprungZuletzt || !this._d) return;
      this._sprungZuletzt = schluessel;
      if (gruppe) {
        this._offen.add(`g:${gruppe}`);
        this._ansicht = "gruppen";
        this._scrollZu = `g:${gruppe}`;
        this._scrollOben = true; // Sprung aus einer anderen Karte
      }
      if (key) {
        const p = (this._d.posten || []).find((x) => x.key === key);
        if (p) {
          this._jahr = (p.monat_fest || p.datum).slice(0, 4);
          this._ansicht = "gruppen";
          this._suche = "";
          this._listenSuche = { ohne: "", aus: "" }; // sonst versteckt die Suche in der Liste den Posten
          if (p.status === "zugeordnet" && p.gruppe) {
            this._offen.add(`g:${p.gruppe}`);
            if (p.betrag === null || p.betrag === undefined) this._offen.add(`chronik:${p.gruppe}`);
            else this._offen.add(`k:${p.gruppe}:${p.kategorie}`);
          } else this._offen.add(p.status === "aus" ? "aus" : "ohne");
          this._offen.add(`p:${key}`);
          this._markiert = key;
          this._scrollZu = `p:${key}`;
          this._scrollOben = true;
        } else {
          // ab 1.7.0: ein Kassenzettel, dessen Artikel einzeln bei Personen zählen – zu den Artikeln springen
          const dok = key.startsWith("dok:") ? key.slice(4) : "";
          const ek = dok ? (this._d.posten || []).find((x) => x.quelle === "einkauf" && x.dok === dok && x.status === "zugeordnet") : null;
          if (ek) {
            this._jahr = ek.datum.slice(0, 4);
            this._ansicht = "gruppen";
            this._suche = "";
            this._offen.add(`g:${ek.gruppe}`);
            this._offen.add(`k:${ek.gruppe}:${ek.kategorie}`);
            this._offen.add(`p:${ek.key}`);
            this._markiert = ek.key;
            this._scrollZu = `p:${ek.key}`;
            this._scrollOben = true;
            this._meldungSpaeter = "Die Artikel dieses Kassenzettels zählen einzeln bei den Personen, für die sie sind (peBs Einkäufe).";
          } else {
            this._meldungSpaeter = "Dieser Beleg steht hier nicht in der Liste – Tanken und Laden zählt seit seinem Start das Fahrtenbuch, ein Kassenzettel zählt über die Artikel für Personen (peBs Einkäufe); sonst gehört er zu keiner Gruppe oder ist älter als das Startdatum.";
          }
        }
      }
      if (zeichnen) this._darstellen();
    }

    // ------------------------------------------------------------------ Ereignisse
    _klick(e) {
      const a = e.target.closest("[data-aktion]");
      if (!a) {
        this._tipWeg();
        return;
      }
      // Wer Text markiert (ziehen, doppelt klicken), will kopieren – Zeilen dann nicht auf- und zuklappen
      if (!a.matches("button, a, input, select, label") && (e.detail > 1 || this._auswahl())) return;
      const [art, wert, extra] = a.dataset.aktion.split("|");
      e.stopPropagation();
      this[`_a_${art}`]?.(wert, extra, a);
    }

    _aenderung(e) {
      const el = e.target;
      if (el.dataset.w !== undefined) {
        // Leiste unten (Markierte): Gruppe, Kategorie, Kästchen
        const f = el.dataset.w;
        const w = this._wahlWerte;
        w[f] = el.type === "checkbox" ? el.checked : el.value;
        if (f === "gruppe" && !this._katGueltig(w.gruppe, w.kategorie)) w.kategorie = "";
        if (f === "gruppe" || f === "kategorie") this._darstellen(); // andere Kategorien bzw. Kästchen
        return;
      }
      if (el.dataset.f === "gruppe" && this._form?.art === "zuordnen" && !this._katGueltig(el.value, this._form.werte.kategorie)) {
        this._form.werte.kategorie = ""; // Kategorie der vorigen Gruppe passt nicht – wieder „automatisch“
      }
      if (el.dataset.fl && this._form) {
        // Liste im Formular (Konten bzw. Kategorien einer Person): Häkchen an = in der Liste
        const liste = new Set(this._form.werte[el.dataset.fl] || []);
        if (el.checked) liste.add(el.value); else liste.delete(el.value);
        this._form.werte[el.dataset.fl] = [...liste];
        return;
      }
      if (el.dataset.f && this._form) {
        this._form.werte[el.dataset.f] = el.type === "checkbox" ? el.checked : el.value;
        if (el.dataset.neu) this._darstellen(); // z. B. andere Gruppe → andere Kategorien
      } else if (el.dataset.ab !== undefined) {
        this._abNeu = el.value;
      } else if (el.dataset.std) {
        this._standardSetzen(el.dataset.std, el.value, el);
      }
    }

    _eingabe(e) {
      const el = e.target;
      if (el.dataset.suche !== undefined) {
        this._suche = el.value;
        clearTimeout(this._sucheTimer);
        this._sucheTimer = setTimeout(() => this._darstellen(), 250);
      } else if (el.dataset.ksuche !== undefined && this._form) {
        this._form.werte.konto_suche = el.value;
        this._kontoAktiv = -1;
        this._kontoNeuZeigen(false);
      } else if (el.dataset.lsuche) {
        // Suche in einer Liste („Ohne Gruppe“, „Zählt nicht mit“) – nur diese Liste, die Seite springt nicht
        this._listenSuche[el.dataset.lsuche] = el.value;
        clearTimeout(this._sucheTimer);
        this._sucheTimer = setTimeout(() => this._darstellen(), 250);
      } else if (el.dataset.f && this._form && el.type !== "checkbox") {
        this._form.werte[el.dataset.f] = el.value;
      }
    }

    _tipZeigen(e) {
      const el = e.target.closest?.("[data-tip]");
      const tip = this.shadowRoot.querySelector(".tip");
      if (!tip) return;
      if (!el || !el.dataset.tip || e.pointerType === "touch") {
        tip.style.display = "none";
        return;
      }
      const karte = this.shadowRoot.querySelector("ha-card").getBoundingClientRect();
      tip.innerHTML = el.dataset.tip;
      tip.style.display = "block";
      const w = tip.offsetWidth;
      let x = e.clientX - karte.left + 12;
      if (x + w > karte.width - 6) x = e.clientX - karte.left - w - 12;
      tip.style.left = `${Math.max(4, x)}px`;
      tip.style.top = `${e.clientY - karte.top + 12}px`;
    }

    _tipWeg() {
      const tip = this.shadowRoot.querySelector(".tip");
      if (tip) tip.style.display = "none";
    }

    // ------------------------------------------------------------------ Daten aufbereiten
    _farben() {
      return this._dunkel ? FARBEN_DUNKEL : FARBEN_HELL;
    }

    _grau() {
      return this._dunkel ? GRAU_DUNKEL : GRAU_HELL;
    }

    _alleGruppen() {
      return this._d?.gruppen || [];
    }

    _gruppen(mitAus = false) {
      let g = this._alleGruppen().filter((x) => mitAus || !x.aus);
      const arten = [].concat(this._c?.arten || []).map(String);
      // ab 1.15.0: eine Karte nur für Fahrzeuge zeigt auch die gemeinsamen Autokosten (z. B. „Parken & Maut“)
      if (arten.length) g = g.filter((x) => arten.includes(x.art) || (x.aufteilen && arten.includes("fahrzeug")));
      const namen = [].concat(this._c?.gruppen || []).map((x) => norm(x));
      if (namen.length) g = g.filter((x) => namen.includes(norm(x.name)) || namen.includes(norm(x.id)));
      return g;
    }

    _gruppe(id) {
      return this._alleGruppen().find((g) => g.id === id) || null;
    }

    _gruppeFarbe(id) {
      const i = this._alleGruppen().findIndex((g) => g.id === id);
      return i >= 0 && i < 8 ? this._farben()[i] : this._grau();
    }

    _kat(id) {
      return (this._d?.kategorien || []).find((k) => k.id === id) || { id, name: id || "Sonstiges", icon: "mdi:tag-outline", arten: [] };
    }

    // Farben der Kategorien einer Gruppe: die 7 größten (über alle Jahre) in fester Reihenfolge, der Rest „Übrige“ grau
    _katFarben(gid) {
      const alle = this._d?.statistik?.gruppen?.[gid]?.jahre?.alle?.kategorien || {};
      const reihe = (this._d?.kategorien || []).map((k) => k.id);
      const groesste = Object.entries(alle).sort((a, b) => b[1] - a[1]).slice(0, 7).map(([k]) => k);
      const geordnet = reihe.filter((k) => groesste.includes(k));
      const f = {};
      geordnet.forEach((k, i) => { f[k] = this._farben()[i]; });
      return (k) => f[k] || this._grau();
    }

    _jahre() {
      return this._d?.statistik?.jahre?.length ? this._d.statistik.jahre : [String(new Date().getFullYear())];
    }

    _periode() {
      const jetzt = heute().slice(0, 7);
      const ab = (this._d?.einstellungen?.ab || "").slice(0, 7) || jetzt;
      const j = this._jahr || jetzt.slice(0, 4);
      if (j === "alle") return { jahr: "alle", von: ab, bis: jetzt, text: `seit ${monatL(ab)}` };
      const von = `${j}-01` < ab ? ab : `${j}-01`;
      const bis = `${j}-12` > jetzt ? jetzt : `${j}-12`;
      return { jahr: j, von, bis, text: j === jetzt.slice(0, 4) ? `${j} bis jetzt` : j };
    }

    _imZeitraum(p) {
      const per = this._periode();
      if (p.zeitraum && ok(p.betrag) && this._fahrzeugPosten(p)) {
        // Beiträge der Fahrzeuge stehen in jedem Jahr, für das sie gelten (ab 1.17.0)
        return per.jahr === "alle" ? p.zeitraum.bis >= per.von : p.zeitraum.von.slice(0, 4) <= per.jahr && p.zeitraum.bis.slice(0, 4) >= per.jahr;
      }
      const m = (p.monat_fest || p.datum || "").slice(0, 7);
      return per.jahr === "alle" ? m >= per.von : m.slice(0, 4) === per.jahr;
    }

    _fahrzeugPosten(p) {
      return p.status === "zugeordnet" && (this._d?.statistik?.aufteilung?.fahrzeuge || []).includes(p.gruppe);
    }

    // Was von einem Beitrag auf den gewählten Zeitraum entfällt – null, wenn alles
    _davon(p) {
      if (!p.zeitraum || !ok(p.betrag) || !this._fahrzeugPosten(p)) return null;
      const per = this._periode();
      const alle = monateZwischen(p.zeitraum.von, p.zeitraum.bis);
      const n = alle.filter((m) => m >= per.von && m <= per.bis).length;
      return n === alle.length ? null : (p.betrag * n) / alle.length;
    }

    // Wonach die Suche schaut: Titel, Verwendungszweck, Notiz, Empfänger, Kategorie (im Konto, hier, Vorschlag), Vertrag,
    // Konto, Gekauftes, Kennzeichen, Gruppe, Betrag („4,00“ und „4.00“) und Datum („12.11.26“, „12.11.2026“)
    _suchText(p) {
      if (!this._suchCache) this._suchCache = new WeakMap(); // je Datenstand (neue Daten = neue Posten)
      let t = this._suchCache.get(p);
      if (t === undefined) {
        const v = p.vorschlag || {};
        const b = ok(p.betrag) ? p.betrag : ok(p.betrag_info) ? p.betrag_info : null;
        t = norm([p.titel, p.unter, p.notiz, p.name, p.gegenpartei, p.zweck, p.kat_konto, p.vertrag_name, p.konto,
          p.bestellung, (p.kennzeichen || []).join(" "), p.kategorie ? this._kat(p.kategorie).name : "",
          this._gruppe(p.gruppe)?.name, v.name, v.gruppe ? this._gruppe(v.gruppe)?.name : "",
          v.kategorie ? this._kat(v.kategorie).name : "", v.grund,
          b !== null ? `${zahlF(b, 2)} ${b.toFixed(2)}` : "", p.datum ? `${datum(p.datum)} ${datumK(p.datum)}` : ""].join(" "));
        this._suchCache.set(p, t);
      }
      return t;
    }

    _passtWorte(p, suche) {
      const s = norm(suche).trim();
      if (!s) return true;
      const text = this._suchText(p);
      return s.split(/\s+/).every((w) => text.includes(w));
    }

    _passtSuche(p) {
      return this._passtWorte(p, this._suche);
    }

    // Suche in einer Liste (ab 1.5.0): „ohne“ bzw. „aus“
    _passtListe(p, liste) {
      return this._passtWorte(p, this._listenSuche[liste] || "");
    }

    // ab 1.14.0: Ansicht für die Fragen an Claude (Baustein „Weitergeben“ schickt sie als Reiter mit) und die orange
    // Zahl je Posten bzw. Gruppe – Schlüssel wie bei PebsWeitergeben.knoepfe; ältere Fragen ohne Reiter bei „Gruppen“
    pebsReiter() {
      return this._ansicht;
    }

    _czReiter() {
      return PebsWeitergeben.claudeJeReiter(this, HERKUNFT, ["gruppen", "kategorien"], "gruppen");
    }

    _cz(...ids) {
      return PebsWeitergeben.claudeZahl(this, PebsWeitergeben.claudeAnzahl(this, HERKUNFT, ...ids));
    }

    _posten(filter) {
      return (this._d?.posten || []).filter((p) => this._imZeitraum(p) && this._passtSuche(p) && filter(p));
    }

    _stat(gid) {
      const per = this._periode();
      return this._d?.statistik?.gruppen?.[gid]?.jahre?.[per.jahr] || null;
    }

    _monatsreihe(gid, verteilt) {
      const g = this._d?.statistik?.gruppen?.[gid];
      return (g && (verteilt ? g.monate_verteilt : g.monate)) || {};
    }

    _monateZeitraum() {
      const per = this._periode();
      let von = per.von;
      if (per.jahr !== "alle") von = `${per.jahr}-01`;
      const bis = per.jahr === "alle" ? per.bis : `${per.jahr}-12` > heute().slice(0, 7) ? heute().slice(0, 7) : `${per.jahr}-12`;
      return monateZwischen(von, bis).slice(-36);
    }

    // ------------------------------------------------------------------ Darstellen
    // ab 1.22.0: Die Einstellungen stehen im blauen Bereich hinter dem Zahnrad über der Karte (Baustein PebsLeiste) –
    // this._einst liest und setzt, ob er offen ist.
    get _einst() { return PebsLeiste.offen(this, "einst"); }
    set _einst(auf) { PebsLeiste.oeffnen(this, "einst", !!auf, false); }
    pebsEinstellungenPlatz() { return PebsLeiste.platz(this); }
    get pebsVersion() { return VERSION; } // steht rechts in der Kopfzeile des grünen und des blauen Bereichs

    _darstellen() {
      if (this._mk.halten(() => this._darstellen())) return;
      const root = this.shadowRoot;
      if (!this._c) return;
      if (this._fehler && !this._d) {
        root.innerHTML = `<style>${STIL}</style><ha-card><div class="lade fehlertext">${esc(this._fehler)}</div></ha-card>`;
        return;
      }
      if (!this._d) {
        root.innerHTML = `<style>${STIL}</style><ha-card><div class="lade">Kostenaufstellung wird geladen …</div></ha-card>`;
        return;
      }
      // Fokus und Schreibmarke eines Felds über das Neuzeichnen retten
      const aktiv = root.activeElement;
      const ds = aktiv?.dataset || {};
      const sel = ds.f ? `[data-f="${CSS.escape(ds.f)}"]` : ds.suche !== undefined ? "[data-suche]" : ds.ab !== undefined ? "[data-ab]"
        : ds.lsuche ? `[data-lsuche="${CSS.escape(ds.lsuche)}"]` : ds.w ? `[data-w="${CSS.escape(ds.w)}"]` : "";
      const fokus = sel ? { sel, a: aktiv.selectionStart, b: aktiv.selectionEnd } : null;
      let inhalt = "";
      this._listen = {};
      this._gezeigt = new Set();
      try {
        this._plTeile = []; /* ab 1.22.0: Erklärungen sammeln, sie stehen hinter dem Fragezeichen */ inhalt = this._inhaltHtml();
      } catch (e) {
        inhalt = `<div class="fehlertext">Darstellung fehlgeschlagen: ${esc(e.message)}</div>`;
      }
      const st = this._d.stand || {};
      PebsFeld.einsetzen(root, `<style>${STIL}</style><ha-card>
        <div class="kopf"><ha-icon icon="mdi:cash-multiple"></ha-icon><div class="t">${esc(this._c.titel)}
          <div class="stand">${st.zeit ? pebsStand(st.zeit) : "noch nicht gelesen"}${st.laeuft ? " · wird gelesen …" : ""}</div></div>
          <button class="rund" data-aktion="aktualisieren" data-pebs-ak="${st.laeuft ? "laeuft" : ""}" title="Belege, Buchungen und Fahrtenbuch jetzt neu lesen" aria-label="Aktualisieren"><ha-icon icon="mdi:refresh"></ha-icon></button>
        </div>
        <div class="meldung" style="display:none"></div>
        <div class="inhalt">${inhalt}</div>
        <div class="tip"></div>
      </ha-card>`, fokus?.sel);
      // ab 1.22.0: Fragezeichen (Erklärungen) und Zahnrad (Einstellungen) über der Karte
      const plHilfe = this._plTeile || [];
      this._plTeile = null;
      PebsLeiste.zeichnen(this, {
        hilfe: () => [[this._ansicht === "kategorien" ? "Zur Ansicht „Kategorien“" : "Zur Ansicht „Gruppen“", plHilfe.filter(([k]) => k !== "allgemein").map((x) => x[1]).join("")], ["Allgemein", this._hilfeAllgemein()]],
        einst: () => { this._plTeile = []; try { const html = this._einstHtml(); this._plEinstHilfe = this._plTeile.map((x) => x[1]).join(""); return html; } finally { this._plTeile = null; } },
        einstHilfe: () => this._plEinstHilfe || "",
        neu: () => this._darstellen(),
      });
      if (fokus) {
        const el = root.querySelector(fokus.sel);
        if (el) {
          PebsFeld.setzen(root, el, fokus.a, fokus.b);
        }
      }
      if (this._meldungSpaeter) {
        this._meldung(this._meldungSpaeter);
        this._meldungSpaeter = "";
      }
      requestAnimationFrame(() => {
        this._zeichnen();
        if (this._scrollZu) {
          const ziel = root.querySelector(`[data-anker="${CSS.escape(this._scrollZu)}"]`);
          const oben = !!this._scrollOben;
          this._scrollZu = "";
          this._scrollOben = false;
          PebsPosition.zeigen(ziel, { oben });
        }
      });
    }

    _inhaltHtml() {
      const d = this._d;
      const teile = [this._hilfeAllgemein()];
      teile.push(this._hinweiseHtml());
      const jahre = this._jahre();
      const per = this._periode();
      teile.push(`<div class="leiste">
        <div class="chips">${jahre.map((j) => `<button class="${per.jahr === j ? "an" : ""}" data-aktion="jahr|${j}">${j}</button>`).join("")}<button class="${per.jahr === "alle" ? "an" : ""}" data-aktion="jahr|alle">Alle</button></div>
        <div class="chips"><button class="${this._ansicht === "gruppen" ? "an" : ""}" data-aktion="ansicht|gruppen"><ha-icon icon="mdi:folder-multiple-outline"></ha-icon>Gruppen${PebsWeitergeben.claudeZahl(this, this._czReiter().gruppen)}</button><button class="${this._ansicht === "kategorien" ? "an" : ""}" data-aktion="ansicht|kategorien"><ha-icon icon="mdi:shape-outline"></ha-icon>Kategorien${PebsWeitergeben.claudeZahl(this, this._czReiter().kategorien)}</button></div>
      </div>
      <div class="leiste"><div class="suche"><input type="search" data-suche placeholder="Suchen (Titel, Empfänger, Notiz …)" value="${esc(this._suche)}" aria-label="Suchen"></div>
        <button class="k haupt" data-aktion="eintragNeu"><ha-icon icon="mdi:plus"></ha-icon>Eintrag</button></div>`);
      if (this._form?.art === "eintrag" && !this._form.key && !this._form.inGruppe) teile.push(this._eintragFormHtml());
      if (!this._gruppen().length) {
        teile.push(`<div class="leer">Noch keine Gruppe – oben rechts im Zahnrad „+ Gruppe“ anlegen.</div>`);
        return teile.join("");
      }
      teile.push(this._ueberblickHtml());
      teile.push(this._ansicht === "kategorien" ? this._kategorienHtml() : this._gruppenHtml());
      teile.push(this._ohneHtml());
      teile.push(this._wahlLeisteHtml()); // zuletzt: braucht, was oben zu sehen ist (this._gezeigt)
      return teile.join("");
    }

    // Hinweise: offene Posten (Sprung in den Assistenten), Quellen
    _hinweiseHtml() {
      const d = this._d;
      const aus = [];
      const offen = (d.posten || []).filter((p) => p.status === "offen" && this._fuerKarte(p));
      if (offen.length) {
        const pa = window.pebsAssistent;
        const imAssistent = pa?.da?.(this._hass);
        aus.push(`<div class="hinweis offen"><ha-icon icon="mdi:scale-balance"></ha-icon><div><div class="t">${offen.length} ${offen.length === 1 ? "Posten" : "Posten"} noch ohne Gruppe</div>
          <div class="klein">Parken, Werkstatt, Leasing, Kfz-Versicherung … – ${imAssistent ? "zuordnen geht gesammelt im peBs Assistent unter „Zu entscheiden“: Zahlungen eines Vertrags oder Empfängers zusammen, ein Knopf je Fahrzeug." : "unten unter „Ohne Gruppe“ zuordnen."} Mehrere auf einmal: in „Ohne Gruppe“ suchen, „Alle markieren“, Gruppe wählen. Tipp: Für Parken & Co. legst du beim Zahnrad fest, wohin es geht, wenn das Fahrzeug nicht erkennbar ist.</div>
          <div class="knoepfe">${imAssistent ? `<button class="k haupt" data-aktion="zumAssistenten"><ha-icon icon="mdi:open-in-app"></ha-icon>Im Assistenten zuordnen</button>` : ""}<button class="k" data-aktion="ohneZeigen"><ha-icon icon="mdi:format-list-bulleted"></ha-icon>Hier ansehen</button></div></div></div>`);
      }
      const st = d.stand || {};
      for (const f of st.fehler || []) aus.push(`<div class="hinweis fehler"><ha-icon icon="mdi:alert-outline"></ha-icon><div>${esc(f)}</div></div>`);
      const q = st.quellen || {};
      if (q.assistent?.alt) aus.push(`<div class="hinweis"><ha-icon icon="mdi:information-outline"></ha-icon><div>Belege aus dem peBs Assistent kommen ab dessen Version 1.45.0 hierher – bitte den Assistenten im Marketplace aktualisieren.</div></div>`);
      if (q.einkaeufe?.alt) aus.push(`<div class="hinweis"><ha-icon icon="mdi:information-outline"></ha-icon><div>Artikel je Person von den Kassenzetteln kommen ab peBs Einkäufe 1.1.0 hierher – bitte peBs Einkäufe im Marketplace aktualisieren.</div></div>`);
      if (st.zeit && !q.konto?.da && !q.assistent?.da && !q.fahrtenbuch?.da) aus.push(`<div class="hinweis"><ha-icon icon="mdi:information-outline"></ha-icon><div>Keine Quelle gefunden: Die Kostenaufstellung liest peBs Assistent, peBs Kontoauszüge und das Fahrtenbuch. Eigene Einträge gehen trotzdem („+ Eintrag“).</div></div>`);
      return aus.join("");
    }

    // Posten, die diese Karte zeigt (Filter der Karte: Arten bzw. Gruppen)
    _fuerKarte(p) {
      const gezeigt = this._gruppen(true).map((g) => g.id);
      if (p.gruppe) return gezeigt.includes(p.gruppe);
      if (!(this._c?.arten?.length || this._c?.gruppen?.length)) return true;
      const v = p.vorschlag || {};
      if (v.gruppe) return gezeigt.includes(v.gruppe);
      const k = this._kat(v.kategorie || p.kategorie);
      return !k.arten?.length || k.arten.some((a) => !this._c.arten?.length || this._c.arten.includes(a));
    }

    // ------------------------------------------------------------------ Überblick
    _ueberblickHtml() {
      const gruppen = this._gruppen();
      const per = this._periode();
      let summe = 0;
      let anzahl = 0;
      let erst = 0;
      for (const g of gruppen) {
        const s = this._stat(g.id);
        if (s) {
          summe += s.summe;
          anzahl += s.anzahl;
          erst += s.erstattungen || 0;
        }
      }
      const n = Math.max(1, monateZwischen(per.von, per.bis).length);
      const offen = (this._d.posten || []).filter((p) => p.status === "offen" && this._fuerKarte(p)).length;
      const kpis = `<div class="kpis">
        <div class="kpi"><div class="l">Ausgaben ${esc(per.text)}</div><div class="w">${eur(summe)}</div><div class="s">${anzahl} Posten${erst ? ` · ${eur(erst)} erstattet` : ""}</div></div>
        <div class="kpi"><div class="l">Ø pro Monat</div><div class="w">${eur(summe / n)}</div><div class="s">${n} ${n === 1 ? "Monat" : "Monate"}</div></div>
        <div class="kpi"><div class="l">Ø pro Jahr</div><div class="w">${eur((summe / n) * 12, 0)}</div><div class="s">hochgerechnet</div></div>
        ${offen ? `<div class="kpi" data-aktion="ohneZeigen" style="cursor:pointer"><div class="l">Ohne Gruppe</div><div class="w" style="color:#f47230">${offen}</div><div class="s">zuordnen</div></div>` : ""}
      </div>`;
      const vergleich = this._vergleichHtml(gruppen);
      const leg = gruppen.map((g) => `<span><i style="background:${this._gruppeFarbe(g.id)}"></i>${esc(g.name)}</span>`).join("");
      const text = this._ueberblickText(gruppen, per, summe, n);
      return `<div class="ueberblick" data-anker="ueberblick">
        ${kpis}
        <h3><ha-icon icon="mdi:chart-bar-stacked"></ha-icon>Je Monat<span class="r"><button class="chip ${this._verteilt ? "an" : ""}" data-aktion="verteilt" title="Jahresbeiträge (Versicherung, Steuer …) anteilig auf ihre Monate">${this._verteilt ? "✓ " : ""}Jahresbeiträge verteilen</button></span></h3>
        <div class="chart" data-chart="gesamt"></div>
        ${gruppen.length > 1 ? `<div class="leg">${leg}</div>` : ""}
        ${vergleich}
        ${this._hilfe("ueberblick", "So funktioniert's", [
          "<b>Zeitraum</b> oben wählen: ein Jahr oder „Alle“ (ab dem Startdatum in den Einstellungen). Ø pro Monat teilt durch die Monate des Zeitraums bis heute.",
          "<b>Je Monat</b>: Säulen je Gruppe; antippen zeigt die Beträge. „Jahresbeiträge verteilen“ legt Versicherung, Kfz-Steuer und andere Jahresbeiträge (bzw. den Zeitraum laut Beleg) anteilig auf ihre Monate – so springt kein Monat nach oben. Die Summen bleiben gleich.",
          "<b>Gesamtkosten je Fahrzeug</b> (neu in 1.15): alles, was ein Auto kostet – seine eigenen Posten, Tanken bzw. Laden und sein Anteil an den gemeinsamen Autokosten (bei zwei Autos je die Hälfte). Mit den beiden Knöpfen nimmst du Tanken & Laden oder den Anteil heraus; das gilt für die Tabelle und die Fahrzeuge darunter, auf allen Geräten. „Ausgaben“ ganz oben und „Je Monat“ zeigen immer alles, jeden Posten einmal.",
"<b>Kosten je 100 km</b> (neu in 1.16): die Gesamtkosten geteilt durch die km, die das Auto im selben Zeitraum gefahren ist – so stehen beide auf demselben Nenner. „€ je 100 km“ schaltet die ganze Tabelle um, dann siehst du auch, was davon auf Leasing, Strom oder Versicherung fällt. Die km kommen vom Tacho-Sensor (in „Gruppe bearbeiten“), aus den Tankungen im Fahrtenbuch und aus deinen Einträgen mit km-Stand. Fehlen Stände für einen Teil des Zeitraums, wird mit dem bekannten Schnitt hochgerechnet; dann steht „ca.“ dabei.",
          "<b>Bei gleicher Kilometerzahl</b> (neu in 1.18): Feste Kosten wie Versicherung und Steuer verteilen sich bei einem viel gefahrenen Auto auf mehr km – deshalb steht beim anderen dazu, was es bei derselben Kilometerzahl kosten würde. Tanken bzw. Laden wächst dabei mit den km, alles andere bleibt gleich. Mehr Verschleiß (Inspektionen, Reifen, Reparaturen) und der Wertverlust sind nicht eingerechnet.",
          "<b>Auf gleichem Nenner</b> (neu in 1.19): die kleine Tabelle darunter stellt beide bei derselben Kilometerzahl gegenüber – alles zusammen, ohne die Raten fürs Auto selbst (Leasing, Finanzierung, Kauf) und nur Laden bzw. Tanken. „Ohne Raten“ ist der fairste Vergleich zwischen einem geleasten und einem bezahlten Auto: Beim bezahlten fehlt der Kaufpreis ja auch. Der Satz darunter nennt, welche Kostenarten das eine Auto teurer machen.",
          "<b>Prognose: Gesamtsumme</b> (neu in 1.20): was jedes Auto über die ganze Zeit kostet – beim Leasing bis zum Vertragsende, beim gekauften bis heute. Alle Raten bzw. der Kaufpreis zählen hier mit, beim gekauften Auto geht sein heutiger Wert ab. Dazu kommen die laufenden Kosten: feste (Versicherung, Steuer, Werkstatt, Anteil) je Monat wie im gewählten Zeitraum, Tanken bzw. Laden je gefahrenem km. Ein ganzes Jahr oder „Alle“ rechnet genauer als ein angefangenes Jahr. Die Angaben stehen in „Gruppe bearbeiten“ (Felder „Prognose …“ und „Heutiger Wert“); jeder geänderte Wert bleibt mit Datum stehen, so siehst du, wie der Wert sinkt. Die Jahressummen oben ändern sich dadurch nicht.",
          "<b>Gruppen / Kategorien</b>: Liste nach Gruppe (Fahrzeug, Haus …) oder quer über alle Gruppen nach Kategorie (z. B. alle Versicherungen).",
        ])}
        ${PebsWeitergeben.knoepfe(this, { id: `kosten:ueberblick:${per.jahr}`, titel: `Kostenaufstellung ${per.text}`, text, quelle: HERKUNFT, tags: ["Finanzen"] }, { kompakt: true })}
      </div>`;
    }

    // ------------------------------------------------------------------ Gesamtkosten je Fahrzeug (ab 1.15.0)
    _vk() {
      return { energie: true, allgemein: true, ...(this._d?.einstellungen?.vollkosten || {}) };
    }

    _energie(k) {
      return !!this._kat(k).energie;
    }

    // Eigene Posten (mit oder ohne Tanken/Laden) und der Anteil an den gemeinsamen Autokosten – null, wenn kein Fahrzeug
    _voll(g) {
      const st = this._d?.statistik || {};
      if (!(st.aufteilung?.fahrzeuge || []).includes(g?.id)) return null;
      const per = this._periode();
      const vk = this._vk();
      const s = this._stat(g.id);
      const a = st.anteil?.jahre?.[per.jahr];
      const kats = Object.entries(s?.kategorien_v || {}); // ab 1.17.0 nach dem Zeitraum, nicht dem Tag der Zahlung
      const energie = kats.filter(([k]) => this._energie(k)).reduce((x, [, v]) => x + v, 0);
      const eigen = (s?.summe_v || 0) - energie;
      const anteil = a?.summe_v || 0;
      const gesamt = eigen + (vk.energie ? energie : 0) + (vk.allgemein ? anteil : 0);
      const n = Math.max(1, s?.monate_n || 0, vk.allgemein ? a?.monate_n || 0 : 0);
      const v = { eigen, energie, anteil, gesamt, n, oe_monat: gesamt / n, oe_jahr: (gesamt / n) * 12, anzahl: s?.anzahl || 0,
        erstattungen: s?.erstattungen || 0, km: s?.km || 0, ca: !!s?.km_geschaetzt, eur_km: null, eur_100: null,
        teiler: st.aufteilung.fahrzeuge.length, vk };
      if (v.km) {
        v.eur_km = gesamt / v.km;
        v.eur_100 = v.eur_km * 100; // ab 1.16.0: der gemeinsame Nenner – gleiche Kosten, km desselben Zeitraums
      }
      return v;
    }

    // Monatsreihe eines Fahrzeugs wie _voll: ohne Tanken/Laden bzw. mit „_anteil“, je nach den beiden Knöpfen
    _vollReihe(gid, verteilt) {
      const vk = this._vk();
      const eigen = this._monatsreihe(gid, verteilt);
      const teil = (vk.allgemein && this._d?.statistik?.anteil?.[verteilt ? "monate_verteilt" : "monate"]) || {};
      const aus = {};
      for (const m of new Set([...Object.keys(eigen), ...Object.keys(teil)])) {
        aus[m] = Object.fromEntries(Object.entries(eigen[m] || {}).filter(([k]) => vk.energie || !this._energie(k)));
        const x = Object.values(teil[m] || {}).reduce((p, q) => p + q, 0);
        if (x) aus[m]._anteil = x;
      }
      return aus;
    }

    // Anteil eines Fahrzeugs je gemeinsamer Gruppe und Kategorie: [{ gid, name, summe, kats: [[Kategorie, Betrag]] }]
    _anteilTeile() {
      const kats = this._d?.statistik?.anteil?.jahre?.[this._periode().jahr]?.kategorien_v || {};
      const nach = {};
      for (const [k, v] of Object.entries(kats)) {
        const [gid, kat] = k.split("|");
        const t = (nach[gid] ||= { gid, name: this._gruppe(gid)?.name || gid, summe: 0, kats: [] });
        t.summe += v;
        t.kats.push([kat, v]);
      }
      return Object.values(nach).sort((x, y) => Math.abs(y.summe) - Math.abs(x.summe));
    }

    _teilerText(n) {
      return n === 1 ? "ganz" : n === 2 ? "je zur Hälfte" : `je zu 1/${n}`;
    }

    _anteilFarbe() {
      return this._farben()[7];
    }

    _vollText(v) {
      const teile = [`eigene Kosten ${eur(v.eigen)}`, `Tanken/Laden ${eur(v.energie)}${v.vk.energie ? "" : " (nicht mitgerechnet)"}`];
      if (v.anteil) teile.push(`Anteil gemeinsame Autokosten ${eur(v.anteil)}${v.vk.allgemein ? "" : " (nicht mitgerechnet)"}`);
      return `${eur(v.gesamt)} (Ø ${eur(v.oe_monat)}/Monat${v.eur_100 ? `, ${this._je100(v)} bei ${v.ca ? "geschätzt " : ""}${zahlF(v.km)} km` : ""}) – ${teile.join(", ")}`;
    }

    _je100(v) {
      return `${v.ca ? "ca. " : ""}${eur(v.eur_100)}/100${NB}km`;
    }

    // Was ein Auto kosten würde, wenn es so viel gefahren wäre wie das meistgefahrene (ab 1.18.0): Tanken bzw. Laden
    // wächst mit den km, alles andere bleibt. Sind die km nur geschätzt, gilt der im Fahrtenbuch gemessene Verbrauch.
    _gleicheKm({ g, v }, km) {
      if (!v.km || !km) return null;
      const gemessen = this._d?.fahrtenbuch?.eur_100?.[g.fahrtenbuch];
      const je100 = v.ca && gemessen ? gemessen : (v.energie / v.km) * 100;
      const fest = v.gesamt - (v.vk.energie ? v.energie : 0);
      const gesamt = fest + (v.vk.energie ? (je100 * km) / 100 : 0);
      return { gesamt, eur_100: (gesamt / km) * 100, je100 };
    }

    // Auf gleichem Nenner (ab 1.19.0): beide bei derselben Kilometerzahl – alles, ohne die Raten fürs Auto selbst, nur
    // Fahren – und woran der Unterschied liegt. a = meistgefahrenes Fahrzeug, x = das andere (mit x.w aus _gleicheKm)
    _nennerHtml(a, x) {
      const km = a.v.km;
      const raten = ["leasing", "anschaffung"];
      const kat = (y, k) => y.s?.kategorien_v?.[k] || 0;
      const summe = (y, liste) => liste.reduce((p, k) => p + kat(y, k), 0);
      const je = (b) => (b / km) * 100;
      const alles = [a.v.eur_100, x.w.eur_100];
      const ohne = [alles[0] - je(summe(a, raten)), alles[1] - je(summe(x, raten))];
      const fahren = [je(a.v.energie), x.w.je100];
      const zeile = (name, [p, q], fett = "") => `<tr class="${fett}"><td>${name}</td><td class="z">${eur(p)}</td><td class="z">${eur(q)}</td></tr>`;
      const mitRaten = summe(a, raten) || summe(x, raten);
      // Wer beim Fahren günstiger ist, und welche Kostenarten ihn insgesamt teurer machen
      const [g, t, gi, ti] = fahren[0] <= fahren[1] ? [a, x, 0, 1] : [x, a, 1, 0];
      const gruende = (this._d.kategorien || []).filter((k) => !k.energie)
        .map((k) => ({ k, d: je(kat(g, k.id) - kat(t, k.id)) })).filter((y) => y.d >= 0.5).sort((p, q) => q.d - p.d).slice(0, 3);
      const teurer = alles[gi] > alles[ti] + 0.005;
      const liste = gruende.map((y) => `${esc(y.k.name)} (+${eur(y.d)})`);
      const aufz = liste.length > 1 ? `${liste.slice(0, -1).join(", ")} und ${liste[liste.length - 1]}` : liste[0] || "";
      const nG = `<b>${esc(g.g.name)}</b>`;
      let text = `Beim Fahren selbst ist ${nG} günstiger: ${eur(fahren[gi])} statt ${eur(fahren[ti])} je 100 km.`;
      if (teurer && aufz) text += ` Insgesamt teurer wird er durch ${aufz}.`;
      if (mitRaten) {
        const d = ohne[0] - ohne[1];
        text += Math.abs(d) < 0.005 ? " Ohne die Raten kosten beide gleich viel." : ` Ohne die Raten fürs Auto selbst wäre <b>${esc((d < 0 ? a : x).g.name)}</b> um <b>${eur(Math.abs(d))}</b> je 100 km günstiger.`;
      }
      return `<div class="nenner"><table class="vergleich"><tr><th>je 100 km bei ${zahlF(km)} km</th><th class="z">${esc(a.g.name)}</th><th class="z">${esc(x.g.name)}</th></tr>
        ${zeile("Alles zusammen", alles)}${mitRaten ? zeile("ohne Leasing, Finanzierung und Kauf", ohne, "summe") : ""}${zeile("nur Laden bzw. Tanken", fahren)}</table>
        <div class="satz">${text}</div></div>`;
    }

    // Endergebnis in einem Satz: was 100 km kosten und welches Auto günstiger ist
    _ergebnisHtml(autos) {
      const mit = autos.filter((x) => x.v.eur_100).sort((a, b) => a.v.eur_100 - b.v.eur_100);
      if (!mit.length) return "";
      const viel = mit.reduce((x, y) => (y.v.km > x.v.km ? y : x));
      const gleich = mit.filter((x) => x !== viel && x.v.km < viel.v.km * 0.95).map((x) => ({ ...x, w: this._gleicheKm(x, viel.v.km) }));
      const kachel = ({ g, v }) => `<div class="kpi erg" style="--gfarbe:${this._gruppeFarbe(g.id)}"><div class="l">${esc(g.name)} – Kosten je 100 km</div><div class="w">${v.ca ? "ca. " : ""}${eur(v.eur_100)}</div><div class="s">${eur(v.gesamt)} ÷ ${v.ca ? "geschätzt " : ""}${zahlF(v.km)} km</div>${gleich.filter((x) => x.g === g).map((x) => `<div class="s gleich">bei ${zahlF(viel.v.km)} km wie ${esc(viel.g.name)}: <b>ca. ${eur(x.w.eur_100)}</b></div>`).join("")}</div>`;
      let satz = "";
      if (mit.length > 1) {
        const [a, b] = [mit[0], mit[mit.length - 1]];
        const diff = b.v.eur_100 - a.v.eur_100;
        satz = diff < 0.005 ? "Beide kosten gleich viel." : `<b>${esc(a.g.name)}</b> ist je 100 km um <b>${eur(diff)}</b> günstiger als ${esc(b.g.name)}${mit.some((x) => x.v.ca) ? " – mit geschätzten km gerechnet" : ""}.`;
      }
      return `<div class="kpis ergebnis">${autos.filter((x) => x.v.eur_100).map(kachel).join("")}</div>${satz ? `<div class="satz">${satz}</div>` : ""}${gleich.map((x) => {
        const d = viel.v.eur_100 - x.w.eur_100;
        return `<div class="satz">Bei gleicher Kilometerzahl (${zahlF(viel.v.km)} km) würde <b>${esc(x.g.name)}</b> insgesamt ca. ${eur(x.w.gesamt, 0)} kosten, also <b>ca. ${eur(x.w.eur_100)}</b> je 100 km – ${Math.abs(d) < 0.005 ? "gleich viel wie" : `${eur(Math.abs(d))} ${d > 0 ? "günstiger" : "teurer"} als`} ${esc(viel.g.name)}.${x.v.vk.energie ? ` <span class="klein">Gerechnet mit ${eur(x.w.je100)} ${x.g.fahrtenbuch === "e" ? "Laden" : "Tanken"} je 100 km, alles andere unverändert (mehr Verschleiß nicht eingerechnet).</span>` : ""}</div>${viel.v.vk.energie ? this._nennerHtml(viel, x) : ""}`;
      }).join("")}`;
    }

    _vollKnoepfe() {
      const vk = this._vk();
      const teilen = !!this._d?.statistik?.anteil;
      const knopf = (k, icon, text) => `<button class="${vk[k] ? "an" : ""}" data-aktion="vollkosten|${k}" aria-pressed="${vk[k] ? "true" : "false"}"><ha-icon icon="${icon}"></ha-icon>${vk[k] ? "✓ " : ""}${text}</button>`;
      return `<div class="chips vk">${knopf("energie", "mdi:ev-station", "Tanken & Laden")}${teilen ? knopf("allgemein", "mdi:call-split", "Anteil Allgemeinkosten") : ""}</div>`;
    }

    // Gesamtkosten der Fahrzeuge nebeneinander: Zeilen = Kostenarten, Spalten = Fahrzeuge
    _vergleichHtml(gruppen) {
      const autos = gruppen.map((g) => ({ g, v: this._voll(g), s: this._stat(g.id) })).filter((x) => x.v && (x.s || x.v.anteil));
      if (!autos.length) return "";
      const vk = this._vk();
      const fin = this._d?.finanzierung || {};
      const zeile = (name, werte, klasse = "") => `<tr class="${klasse}"><td>${name}</td>${werte.map((w) => `<td class="z">${w}</td>`).join("")}</tr>`;
      const kats = (this._d.kategorien || []).filter((k) => autos.some((x) => x.s?.kategorien_v?.[k.id] !== undefined));
      const je100 = !!this._tab100 && autos.some((x) => x.v.km);
      // Betrag einer Zelle: im Zeitraum oder (umgeschaltet) je 100 km
      const w = (x, betrag) => (!je100 ? eur(betrag) : x.v.km ? eur((betrag / x.v.km) * 100) : "–");
      const zeilen = kats.map((k) => zeile(`${esc(k.name)}${k.energie && !vk.energie ? ` <span class="klein">nicht mitgerechnet</span>` : ""}`,
        autos.map((x) => (x.s?.kategorien_v?.[k.id] !== undefined ? w(x, x.s.kategorien_v[k.id]) : "–")), k.energie && !vk.energie ? "ohne" : ""));
      for (const t of this._anteilTeile()) {
        zeilen.push(zeile(`Anteil „${esc(t.name)}“ <span class="klein">${vk.allgemein ? this._teilerText(autos[0].v.teiler) : "nicht mitgerechnet"}</span>`, autos.map((x) => w(x, t.summe)), vk.allgemein ? "" : "ohne"));
      }
      const mitKm = autos.filter((x) => x.v.eur_100);
      const ca = mitKm.filter((x) => x.v.ca);
      return `<h3><ha-icon icon="mdi:car-multiple"></ha-icon>Gesamtkosten je Fahrzeug</h3>${this._vollKnoepfe()}${this._ergebnisHtml(autos)}
        ${mitKm.length ? `<div class="chips vk"><button class="${je100 ? "" : "an"}" data-aktion="tab100|" aria-pressed="${je100 ? "false" : "true"}">€ im Zeitraum</button><button class="${je100 ? "an" : ""}" data-aktion="tab100|1" aria-pressed="${je100 ? "true" : "false"}">€ je 100 km</button></div>` : ""}
        <div class="vergleich-rahmen"><table class="vergleich"><tr><th>${esc(this._periode().text)}</th>${autos.map(({ g }) => `<th class="z"><span class="leg"><span><i style="background:${this._gruppeFarbe(g.id)}"></i>${esc(g.name)}</span></span></th>`).join("")}</tr>
        ${autos.some((x) => x.g.finanzierung) ? zeile("Bezahlung", autos.map((x) => `<span class="klein">${esc(fin[x.g.finanzierung] || "–")}</span>`), "text") : ""}
        ${zeilen.join("")}
        ${zeile(je100 ? "Gesamt je 100 km" : "Gesamt", autos.map((x) => w(x, x.v.gesamt)), "summe")}
        ${je100 ? "" : zeile("Ø pro Monat", autos.map((x) => eur(x.v.oe_monat)))}
        ${mitKm.length ? zeile("Gefahrene km", autos.map((x) => (x.v.km ? `${x.v.ca ? "ca. " : ""}${zahlF(x.v.km)}` : "–"))) : ""}
        ${mitKm.length && !je100 ? zeile("Kosten je 100 km", autos.map((x) => (x.v.eur_100 ? `${x.v.ca ? "ca. " : ""}${eur(x.v.eur_100)}` : "–")), "summe") : ""}
        </table></div>${ca.length ? `<div class="klein">km bei ${esc(ca.map((x) => `${x.g.name}`).join(" und "))} geschätzt: ${ca.map((x) => `${esc(x.g.name)} hat km-Stände erst vom ${datum(this._d.statistik.gruppen[x.g.id].km_von)} bis ${datum(this._d.statistik.gruppen[x.g.id].km_bis)}, der Rest ist mit diesem Schnitt hochgerechnet`).join("; ")}. Ein älterer km-Stand (Werkstattrechnung, TÜV-Bericht) macht es genau:</div>
        <div class="knoepfe">${ca.map((x) => `<button class="k" data-aktion="kmEintrag|${esc(x.g.id)}"><ha-icon icon="mdi:counter"></ha-icon>km-Stand ${esc(x.g.name)} eintragen</button>`).join("")}</div>` : ""}${this._prognoseHtml(autos)}`;
    }

    // Prognose der Gesamtsumme (ab 1.20.0): das Auto selbst (alle Raten bzw. Kaufpreis, abzüglich heutigem Wert) und die
    // laufenden Kosten, hochgerechnet auf die ganze Dauer (feste Kosten je Monat, Tanken/Laden je km)
    _prognoseHtml(autos) {
      const liste = autos.map((x) => {
        const p = this._d?.prognose?.[x.g.id];
        if (!p) return null;
        const { v, s, g } = x;
        const raten = ["leasing", "anschaffung"].reduce((q, k) => q + (s?.kategorien_v?.[k] || 0), 0);
        const energie = v.vk.energie ? v.energie : 0;
        const fest = (v.gesamt - energie - raten) / v.n;
        const gemessen = this._d?.fahrtenbuch?.eur_100?.[g.fahrtenbuch];
        const je100 = v.ca && gemessen ? gemessen : v.km ? (v.energie / v.km) * 100 : null;
        const rest = p.restwert || 0;
        const y = { g, p, rest, selbst: p.eur - rest, fest: p.monate ? fest * p.monate : null, energie: !v.vk.energie ? 0 : je100 !== null && p.km ? (je100 * p.km) / 100 : null };
        y.gesamt = y.fest === null || y.energie === null ? null : y.selbst + y.fest + y.energie;
        y.je100 = y.gesamt !== null && p.km ? (y.gesamt / p.km) * 100 : null;
        return y;
      }).filter(Boolean);
      if (!liste.length) return "";
      const ca = (b) => (b === null || b === undefined ? "–" : eur(b, 0));
      const zeile = (name, f, klasse = "") => `<tr class="${klasse}"><td>${name}</td>${liste.map((y) => `<td class="z">${f(y)}</td>`).join("")}</tr>`;
      const fertig = liste.filter((y) => y.je100 !== null).sort((a, b) => a.je100 - b.je100);
      const [a, b] = [fertig[0], fertig[fertig.length - 1]];
      const satz = fertig.length > 1 ? `Über die ganze Zeit gerechnet ist <b>${esc(a.g.name)}</b> je 100 km um <b>ca. ${eur(b.je100 - a.je100)}</b> günstiger als ${esc(b.g.name)}.` : "";
      const wert = liste.filter((y) => y.p.restwerte?.length).map((y) => {
        const alt = y.p.restwerte.slice(0, -1).reverse().slice(0, 9);
        return `<div class="satz">Heutiger Wert ${esc(y.g.name)}: <b>ca. ${eur(y.p.restwert, 0)}</b> <span class="klein">geschätzt am ${datum(y.p.restwert_am)}${alt.length ? `, vorher ${alt.map(([t, w]) => `${eur(w, 0)} (${datum(t)})`).join(", ")}` : ""}</span></div>`;
      }).join("");
      return `<div class="prognose"><h3><ha-icon icon="mdi:crystal-ball"></ha-icon>Prognose: Gesamtsumme</h3>
        <div class="vergleich-rahmen"><table class="vergleich"><tr><th>über die ganze Zeit</th>${liste.map(({ g }) => `<th class="z"><span class="leg"><span><i style="background:${this._gruppeFarbe(g.id)}"></i>${esc(g.name)}</span></span></th>`).join("")}</tr>
        ${zeile("Zeitraum", (y) => `<span class="klein">${y.p.von ? `${datumK(y.p.von)} bis ${y.p.bis_heute ? "heute" : datumK(y.p.bis)}` : "–"}</span>`, "text")}
        ${zeile("Kilometer", (y) => (y.p.km ? `ca. ${zahlF(y.p.km)}` : "–"))}
        ${zeile("Leasing bzw. Kauf, alle Raten", (y) => eur(y.p.eur, 0))}
        ${liste.some((y) => y.rest) ? zeile("abzüglich heutiger Wert", (y) => (y.rest ? eur(-y.rest, 0) : "–")) : ""}
        ${zeile("Feste laufende Kosten", (y) => ca(y.fest))}
        ${autos[0].v.vk.energie ? zeile("Laden bzw. Tanken", (y) => ca(y.energie)) : ""}
        ${zeile("Gesamtsumme (Prognose)", (y) => (y.gesamt === null ? "–" : `ca. ${eur(y.gesamt, 0)}`), "summe")}
        ${zeile("je 100 km", (y) => (y.je100 === null ? "–" : `ca. ${eur(y.je100)}`), "summe")}
        </table></div>${satz ? `<div class="satz">${satz}</div>` : ""}${wert}
        <div class="klein">Laufende Kosten hochgerechnet mit den Werten aus „${esc(this._periode().text)}“.</div></div>`;
    }

    // Anteil an den gemeinsamen Autokosten als eigene Zeile im Fahrzeug, aufklappbar mit Herkunft
    _anteilHtml(g, v, max) {
      const teile = this._anteilTeile();
      if (!teile.length) return "";
      const auf = this._offen.has(`anteil:${g.id}`);
      const farbe = this._anteilFarbe();
      return `<div class="kat ${auf ? "auf" : ""} ${v.vk.allgemein ? "" : "ohne"}" data-anker="anteil:${esc(g.id)}">
        <div class="katzeile" data-aktion="auf|anteil:${esc(g.id)}" role="button" aria-expanded="${auf ? "true" : "false"}">
          <ha-icon icon="mdi:call-split" style="color:${farbe}"></ha-icon>
          <span class="n">Anteil Allgemeinkosten <span class="klein">(${v.vk.allgemein ? this._teilerText(v.teiler) : "nicht mitgerechnet"})</span></span>
          <span class="b">${eur(v.anteil)}</span><ha-icon class="pfeil" icon="mdi:chevron-down"></ha-icon>
          <div class="balken"><div style="width:${Math.min(100, Math.max(2, (Math.abs(v.anteil) / max) * 100)).toFixed(1)}%;background:${farbe}"></div></div>
        </div>
        ${auf ? `<div class="bereiche">${teile.map((t) => `<div class="br kopf"><ha-icon icon="${esc(this._gruppe(t.gid)?.icon || "mdi:folder-outline")}"></ha-icon><span><button class="link" data-aktion="zuGruppe|${esc(t.gid)}">${esc(t.name)}</button></span><span class="z">${eur(t.summe)}</span></div>
          ${t.kats.map(([k, b]) => `<div class="br"><ha-icon icon="${esc(this._kat(k).icon)}"></ha-icon><span>${esc(this._kat(k).name)} <span class="klein">von ${eur(b * v.teiler)}</span></span><span class="z">${eur(b)}</span></div>`).join("")}`).join("")}</div>` : ""}
      </div>`;
    }

    // Bereiche ohne Kosten im Zeitraum: was bei diesem Fahrzeug noch kommen kann
    _bereicheHtml(g, posten, kats) {
      const per = this._periode();
      const anteil = {};
      for (const t of this._anteilTeile()) for (const [k, b] of t.kats) (anteil[k] ||= []).push(`${eur(b)} über „${t.name}“`);
      const bezahlt = ["abbezahlt", "bezahlt"].includes(g.finanzierung);
      const liste = (this._d.kategorien || []).filter((k) => {
        const nur = k.bereich?.nur;
        if (!k.bereich || kats[k.id] !== undefined) return false;
        if (nur === "leasing") return g.finanzierung === "leasing";
        return !nur || !g.fahrtenbuch || g.fahrtenbuch === nur;
      });
      if (!liste.length) return "";
      const auf = this._offen.has(`leer:${g.id}`);
      const text = (k) => {
        if (k.id === "leasing" && bezahlt) return `${this._d.finanzierung?.[g.finanzierung] || "bezahlt"} – keine Raten mehr`;
        const info = posten.find((p) => p.kategorie === k.id); // Schreiben ohne Betrag, z. B. Steuerbefreiung
        return [anteil[k.id] ? `anteilig ${anteil[k.id].join(", ")}` : "", info ? info.titel : k.bereich.text].filter(Boolean).join(" · ");
      };
      return `<div class="kat ${auf ? "auf" : ""}" data-anker="leer:${esc(g.id)}">
        <div class="katzeile" data-aktion="auf|leer:${esc(g.id)}" role="button" aria-expanded="${auf ? "true" : "false"}"><ha-icon icon="mdi:playlist-check"></ha-icon>
          <span class="n">Ohne eigene Kosten ${esc(per.jahr === "alle" ? "bisher" : per.jahr)} <span class="klein">(${liste.length})</span></span><span class="b"></span><ha-icon class="pfeil" icon="mdi:chevron-down"></ha-icon>
          ${auf ? "" : `<div class="vorschau klein">${esc(liste.map((k) => k.name).join(", "))}</div>`}</div>
        ${auf ? `<div class="bereiche">${liste.map((k) => `<div class="br"><ha-icon icon="${esc(k.icon)}"></ha-icon><span>${esc(k.name)}<div class="klein">${esc(text(k))}</div></span><span class="z">${eur(0)}</span></div>`).join("")}</div>` : ""}
      </div>`;
    }

    _ueberblickText(gruppen, per, summe, n) {
      const zeilen = [`Ausgaben ${per.text}: ${eur(summe)} (Ø ${eur(summe / n)} pro Monat)`];
      for (const g of gruppen) {
        const s = this._stat(g.id);
        const v = this._voll(g);
        if (v) zeilen.push(`Gesamtkosten ${g.name}: ${this._vollText(v)}`);
        if (!s) continue;
        const kats = Object.entries(s.kategorien || {}).slice(0, 4).map(([k, v]) => `${this._kat(k).name} ${eur(v)}`).join(", ");
        zeilen.push(`${g.name}: ${eur(s.summe)} (Ø ${eur(s.oe_monat)}/Monat${!v && s.eur_km ? `, ${zahlF(s.eur_km, 2)} €/km` : ""})${kats ? ` – ${kats}` : ""}`);
      }
      return zeilen.join("\n");
    }

    // ------------------------------------------------------------------ Liste nach Gruppen
    _gruppenHtml() {
      const per = this._periode();
      return this._gruppen().map((g) => {
        const s = this._stat(g.id);
        const auf = this._offen.has(`g:${g.id}`) || (this._suche && this._posten((p) => p.gruppe === g.id && p.status === "zugeordnet").length);
        const v = this._voll(g);
        const w = v || s;
        const zusatz = v ? this._d.finanzierung?.[g.finanzierung] : g.aufteilen && this._d.statistik?.aufteilung?.fahrzeuge?.length
          ? `zählt ${this._teilerText(this._d.statistik.aufteilung.fahrzeuge.length)} bei ${this._d.statistik.aufteilung.fahrzeuge.map((x) => this._gruppe(x)?.name).join(" und ")} mit` : "";
        const unter = [...(s || v?.gesamt ? [`Ø ${eur(w.oe_monat)}/Monat`, `${w.anzahl} Posten`, v?.eur_100 ? this._je100(v) : ""] : ["keine Ausgaben"]), zusatz].filter(Boolean).join(" · ");
        return `<div class="gruppe ${auf ? "auf" : ""}" style="--gfarbe:${this._gruppeFarbe(g.id)}" data-anker="g:${esc(g.id)}">
          <div class="kopfzeile" data-aktion="auf|g:${esc(g.id)}" role="button" aria-expanded="${auf ? "true" : "false"}">
            <div class="sym"><ha-icon icon="${esc(g.icon || "mdi:folder-outline")}"></ha-icon></div>
            <div class="mitte"><div class="n">${esc(g.name)}${this._cz(`kosten:gruppe:${g.id}:${per.jahr}`, this._posten((p) => p.gruppe === g.id).map((p) => `kosten:${p.key}`))}</div><div class="u">${esc(unter)}</div></div>
            <div class="b">${eur(w?.gesamt ?? s?.summe ?? 0)}<small>${esc(per.text)}</small></div>
            <ha-icon class="pfeil" icon="mdi:chevron-double-down"></ha-icon>
          </div>
          ${auf ? `<div class="gruppe-inhalt">${this._gruppeInhaltHtml(g, s)}</div>` : ""}
        </div>`;
      }).join("");
    }

    _gruppeInhaltHtml(g, s) {
      const per = this._periode();
      const farbe = this._katFarben(g.id);
      const posten = this._posten((p) => p.gruppe === g.id && p.status === "zugeordnet");
      const mitBetrag = posten.filter((p) => p.betrag !== null && p.betrag !== undefined);
      const kats = {};
      for (const p of mitBetrag) kats[p.kategorie] = (kats[p.kategorie] || 0) + p.betrag;
      const voll = this._voll(g);
      if (voll && !this._suche) {
        for (const k of Object.keys(kats)) delete kats[k];
        Object.assign(kats, s?.kategorien_v || {}); // dieselben Beträge wie in der Tabelle „Gesamtkosten je Fahrzeug“
      }
      const reihe = Object.entries(kats).sort((a, b) => b[1] - a[1]);
      const max = Math.max(1, ...reihe.map(([, v]) => Math.abs(v)));
      const teile = [];
      if (g.art === "person") teile.push(this._personInfoHtml(g));
      if (voll && (s || voll.anteil)) {
        // Fahrzeug (ab 1.15.0): Gesamtkosten mit Tanken/Laden und dem Anteil an den gemeinsamen Autokosten
        const kachel = (l, w, u, ohne) => `<div class="kpi ${ohne ? "ohne" : ""}"><div class="l">${l}</div><div class="w">${w}</div><div class="s">${u}</div></div>`;
        const nicht = "nicht mitgerechnet";
        teile.push(`${this._vollKnoepfe()}<div class="kpis">
          ${kachel(`Gesamtkosten ${esc(per.text)}`, eur(voll.gesamt), `${voll.anzahl} eigene Posten`)}
          ${kachel("Ø pro Monat", eur(voll.oe_monat), `${voll.n} ${voll.n === 1 ? "Monat" : "Monate"}`)}
          ${kachel("Ø pro Jahr", eur(voll.oe_jahr, 0), "hochgerechnet")}
          ${voll.eur_100 ? kachel("Kosten je 100 km", `${voll.ca ? "ca. " : ""}${eur(voll.eur_100)}`, `${voll.ca ? "geschätzt " : ""}${zahlF(voll.km)} km gefahren`) : ""}
          ${kachel("Eigene Kosten", eur(voll.eigen), voll.erstattungen ? `${eur(voll.erstattungen)} erstattet` : "ohne Tanken & Laden")}
          ${kachel(g.fahrtenbuch === "e" ? "Laden" : g.fahrtenbuch === "v" ? "Tanken" : "Tanken & Laden", eur(voll.energie), voll.vk.energie ? "mitgerechnet" : nicht, !voll.vk.energie)}
          ${voll.anteil ? kachel("Anteil Allgemein", eur(voll.anteil), voll.vk.allgemein ? this._teilerText(voll.teiler) : nicht, !voll.vk.allgemein) : ""}
          ${g.finanzierung ? kachel("Bezahlung", esc({ leasing: "Leasing", laeuft: "Finanzierung" }[g.finanzierung] || "bezahlt"), esc({ leasing: "Raten laufen", laeuft: "Raten laufen", abbezahlt: "wurde finanziert" }[g.finanzierung] || "keine Raten")) : ""}
        </div>
        <div class="chart" data-chart="g:${esc(g.id)}"></div>`);
        const leg = reihe.filter(([k]) => voll.vk.energie || !this._energie(k)).map(([k]) => `<span><i style="background:${farbe(k)}"></i>${esc(this._kat(k).name)}</span>`);
        if (voll.anteil && voll.vk.allgemein) leg.push(`<span><i style="background:${this._anteilFarbe()}"></i>Anteil Allgemeinkosten</span>`);
        if (leg.length > 1) teile.push(`<div class="leg">${leg.join("")}</div>`);
      } else if (s) {
        teile.push(`<div class="kpis">
          <div class="kpi"><div class="l">Summe ${esc(per.text)}</div><div class="w">${eur(s.summe)}</div><div class="s">${s.anzahl} Posten${s.erstattungen ? ` · ${eur(s.erstattungen)} erstattet` : ""}</div></div>
          <div class="kpi"><div class="l">Ø pro Monat</div><div class="w">${eur(s.oe_monat)}</div><div class="s">${s.monate_n} ${s.monate_n === 1 ? "Monat" : "Monate"}</div></div>
          <div class="kpi"><div class="l">Ø pro Jahr</div><div class="w">${eur(s.oe_jahr, 0)}</div><div class="s">hochgerechnet</div></div>
          ${s.eur_km ? `<div class="kpi"><div class="l">Kosten je km</div><div class="w">${zahlF(s.eur_km, 2)}${NB}€</div><div class="s">${zahlF(s.km)} km laut Fahrtenbuch</div></div>` : ""}
        </div>
        <div class="chart" data-chart="g:${esc(g.id)}"></div>`);
        const leg = reihe.map(([k]) => `<span><i style="background:${farbe(k)}"></i>${esc(this._kat(k).name)}</span>`).join("");
        if (reihe.length > 1) teile.push(`<div class="leg">${leg}</div>`);
      }
      if (reihe.length) {
        teile.push(reihe.map(([k, v]) => {
          const auf = this._offen.has(`k:${g.id}:${k}`) || !!this._suche;
          const liste = mitBetrag.filter((p) => p.kategorie === k);
          const ohne = voll && !voll.vk.energie && this._energie(k);
          return `<div class="kat ${auf ? "auf" : ""} ${ohne ? "ohne" : ""}" data-anker="k:${esc(g.id)}:${esc(k)}">
            <div class="katzeile" data-aktion="auf|k:${esc(g.id)}:${esc(k)}" role="button" aria-expanded="${auf ? "true" : "false"}">
              <ha-icon icon="${esc(this._kat(k).icon)}" style="color:${farbe(k)}"></ha-icon>
              <span class="n">${esc(this._kat(k).name)} <span class="klein">(${liste.length}${ohne ? ", nicht mitgerechnet" : ""})</span></span>
              <span class="b">${eur(v)}</span>
              <ha-icon class="pfeil" icon="mdi:chevron-down"></ha-icon>
              <div class="balken"><div style="width:${Math.max(2, (Math.abs(v) / max) * 100).toFixed(1)}%;background:${farbe(k)}"></div></div>
            </div>
            ${auf ? this._listeHtml(liste, `k:${g.id}:${k}`) : ""}
          </div>`;
        }).join(""));
      } else if (!posten.length) {
        teile.push(`<div class="leer">${this._suche ? "Nichts gefunden." : `Keine Ausgaben ${esc(per.jahr === "alle" ? "" : `in ${per.jahr}`)}.`}</div>`);
      }
      if (voll && !this._suche) {
        teile.push(this._anteilHtml(g, voll, max));
        teile.push(this._bereicheHtml(g, posten, kats));
      }
      teile.push(this._chronikHtml(g, posten));
      if (this._form?.art === "eintrag" && this._form.inGruppe === g.id && !this._form.key) teile.push(this._eintragFormHtml());
      if (this._form?.art === "gruppe" && this._form.key === g.id) teile.push(this._gruppeFormHtml());
      teile.push(`<div class="knoepfe">
        <button class="k" data-aktion="eintragNeu|${esc(g.id)}"><ha-icon icon="mdi:plus"></ha-icon>Eintrag</button>
        <button class="k" data-aktion="eintragNeu|${esc(g.id)}|chronik"><ha-icon icon="mdi:history"></ha-icon>Erledigt notieren</button>
        <button class="k" data-aktion="gruppeForm|${esc(g.id)}"><ha-icon icon="mdi:pencil-outline"></ha-icon>Gruppe bearbeiten</button>
      </div>`);
      teile.push(PebsWeitergeben.knoepfe(this, {
        id: `kosten:gruppe:${g.id}:${per.jahr}`, titel: `Kosten ${g.name} ${per.text}`,
        text: this._gruppeText(g, s, reihe, per), quelle: HERKUNFT, tags: [g.art === "fahrzeug" ? "Auto" : g.art === "haus" ? "Haus" : "Finanzen"],
      }, { kompakt: true }));
      return teile.join("");
    }

    _gruppeText(g, s, reihe, per) {
      const v = this._voll(g);
      if (!s && !v?.anteil) return `${g.name} ${per.text}: keine Ausgaben`;
      if (v) {
        const fin = this._d.finanzierung?.[g.finanzierung];
        return [`${g.name} ${per.text}: Gesamtkosten ${this._vollText(v)}`, ...(fin ? [`Bezahlung: ${fin}`] : []),
          ...reihe.map(([k, b]) => `– ${this._kat(k).name}: ${eur(b)}`),
          ...this._anteilTeile().map((t) => `– Anteil „${t.name}“ (${this._teilerText(v.teiler)}): ${eur(t.summe)}`)].join("\n");
      }
      return [`${g.name} ${per.text}: ${eur(s.summe)} (Ø ${eur(s.oe_monat)} pro Monat, ${s.anzahl} Posten${s.eur_km ? `, ${zahlF(s.eur_km, 2)} €/km bei ${zahlF(s.km)} km` : ""})`,
        ...reihe.map(([k, v]) => `– ${this._kat(k).name}: ${eur(v)}`)].join("\n");
    }

    // Chronik: was gemacht wurde (Einträge ohne Betrag, Vertragsschreiben, erledigte Aufgaben aus den Belegen)
    _chronikHtml(g, posten) {
      const eintraege = [];
      for (const p of posten) {
        if (p.betrag === null || p.betrag === undefined) {
          eintraege.push({ datum: p.datum, icon: p.quelle === "hand" ? "mdi:check-circle-outline" : "mdi:file-document-outline", text: p.titel,
            x: [p.km ? `km ${zahlF(p.km)}` : "", p.betrag_info ? `Betrag laut Schreiben ${eur(p.betrag_info)} – zählt über die Abbuchungen` : "", p.notiz || p.unter || ""].filter(Boolean).join(" · "), key: p.key });
        }
        for (const a of p.aufgaben || []) eintraege.push({ datum: a.erledigt, icon: "mdi:check", text: a.text, x: `erledigt – aus „${p.titel}“`, key: p.key });
      }
      if (!eintraege.length) return "";
      eintraege.sort((a, b) => String(b.datum).localeCompare(String(a.datum)));
      const auf = this._offen.has(`chronik:${g.id}`) || !!this._suche;
      const anzeige = auf ? eintraege : eintraege.slice(0, 3);
      return `<div class="kat ${auf ? "auf" : ""}" data-anker="chronik:${esc(g.id)}">
        <div class="katzeile" data-aktion="auf|chronik:${esc(g.id)}" role="button"><ha-icon icon="mdi:history"></ha-icon><span class="n">Was gemacht wurde <span class="klein">(${eintraege.length})</span></span><span class="b"></span><ha-icon class="pfeil" icon="mdi:chevron-down"></ha-icon></div>
        <div class="chronik">${anzeige.map((c) => `<div class="ce"><span class="d">${esc(datumK(c.datum))}</span><ha-icon icon="${c.icon}"></ha-icon><div><button class="link" data-aktion="zeige|${esc(c.key)}">${esc(c.text)}</button>${c.x ? `<div class="x">${esc(c.x)}</div>` : ""}</div></div>`).join("")}
        ${!auf && eintraege.length > 3 ? `<button class="link klein" data-aktion="auf|chronik:${esc(g.id)}" data-pebs-weiter>alle ${eintraege.length} zeigen</button>` : ""}</div>
        ${auf ? this._listeHtml(posten.filter((p) => p.betrag === null || p.betrag === undefined), `chronik:${g.id}`) : ""}
      </div>`;
    }

    // ------------------------------------------------------------------ Liste nach Kategorien (über alle Gruppen)
    _kategorienHtml() {
      const ids = this._gruppen().map((g) => g.id);
      const posten = this._posten((p) => p.status === "zugeordnet" && ids.includes(p.gruppe) && p.betrag !== null && p.betrag !== undefined);
      const kats = {};
      for (const p of posten) kats[p.kategorie] = (kats[p.kategorie] || 0) + p.betrag;
      const reihe = Object.entries(kats).sort((a, b) => b[1] - a[1]);
      if (!reihe.length) return `<div class="leer">${this._suche ? "Nichts gefunden." : "Keine Ausgaben im Zeitraum."}</div>`;
      const max = Math.max(1, ...reihe.map(([, v]) => Math.abs(v)));
      return reihe.map(([k, v]) => {
        const auf = this._offen.has(`kk:${k}`) || !!this._suche;
        const liste = posten.filter((p) => p.kategorie === k);
        const jeGruppe = {};
        liste.forEach((p) => { jeGruppe[p.gruppe] = (jeGruppe[p.gruppe] || 0) + p.betrag; });
        const anteile = Object.entries(jeGruppe).sort((a, b) => b[1] - a[1]).map(([gid, w]) => `${esc(this._gruppe(gid)?.name || "?")} ${esc(eur(w))}`).join(" · ");
        return `<div class="gruppe ${auf ? "auf" : ""}" data-anker="kk:${esc(k)}">
          <div class="kopfzeile" data-aktion="auf|kk:${esc(k)}" role="button" aria-expanded="${auf ? "true" : "false"}">
            <div class="sym" style="background:var(--secondary-background-color, rgba(127,127,127,.12));color:var(--primary-color)"><ha-icon icon="${esc(this._kat(k).icon)}"></ha-icon></div>
            <div class="mitte"><div class="n">${esc(this._kat(k).name)}</div><div class="u">${anteile}</div></div>
            <div class="b">${eur(v)}<small>${liste.length} Posten</small></div>
            <ha-icon class="pfeil" icon="mdi:chevron-double-down"></ha-icon>
          </div>
          <div style="padding:0 12px 6px"><div class="katzeile" style="cursor:default;padding:0"><span></span><div class="balken"><div style="width:${Math.max(2, (Math.abs(v) / max) * 100).toFixed(1)}%;background:var(--primary-color)"></div></div></div></div>
          ${auf ? `<div class="gruppe-inhalt">${this._listeHtml(liste, `kk:${k}`, { stil: "padding-left:0", mitGruppe: true })}</div>` : ""}
        </div>`;
      }).join("");
    }

    // ------------------------------------------------------------------ Ohne Gruppe und ausgeschlossen
    _ohneHtml() {
      const offenAlle = (this._d.posten || []).filter((p) => p.status === "offen" && this._fuerKarte(p) && this._passtSuche(p));
      const ausAlle = (this._d.posten || []).filter((p) => p.status === "aus" && this._fuerKarte(p) && this._passtSuche(p) && this._imZeitraum(p));
      const teile = [];
      // Kopf mit „n markiert“; aufgeklappt: Suche in der Liste, „Alle markieren“, Posten
      const bereich = (id, alle, kopf, inhaltVor = "") => {
        const auf = this._offen.has(id);
        const liste = alle.filter((p) => this._passtListe(p, id));
        const n = alle.filter((p) => this._wahl.has(p.key)).length;
        return `<div class="gruppe ${auf ? "auf" : ""}" ${kopf.farbe ? `style="--gfarbe:${kopf.farbe}"` : ""} data-anker="${id}">
          <div class="kopfzeile" data-aktion="auf|${id}" role="button" aria-expanded="${auf ? "true" : "false"}"><div class="sym" style="background:${kopf.farbe || "var(--secondary-text-color)"}"><ha-icon icon="${kopf.icon}"></ha-icon></div>
            <div class="mitte"><div class="n">${kopf.name}</div><div class="u">${kopf.unter}${n ? ` · ${n} markiert` : ""}</div></div>
            <div class="b">${alle.length}<small>Posten</small></div><ha-icon class="pfeil" icon="mdi:chevron-double-down"></ha-icon></div>
          ${auf ? `<div class="gruppe-inhalt">${this._listeSucheHtml(id, kopf.suche, liste.length, alle.length)}${inhaltVor}
            ${liste.length ? this._listeHtml(liste, id, { stil: "padding-left:0", klasse: kopf.klasse || "" }) : `<div class="leer">Nichts gefunden.</div>`}</div>` : ""}
        </div>`;
      };
      if (offenAlle.length) {
        teile.push(bereich("ohne", offenAlle, { name: "Ohne Gruppe", unter: "noch zu entscheiden – alle Zeiträume", icon: "mdi:help-circle-outline",
          farbe: "#f47230", suche: "In „Ohne Gruppe“ suchen – Name, Text, Kategorie, Betrag …" }, this._hilfeWahl()));
      }
      if (ausAlle.length) {
        teile.push(bereich("aus", ausAlle, { name: "Zählt nicht mit", unter: "von dir oder per Regel ausgeschlossen", icon: "mdi:eye-off-outline",
          suche: "In „Zählt nicht mit“ suchen …", klasse: "aus-liste" }));
      }
      return teile.join("");
    }

    // ------------------------------------------------------------------ Mehrfachauswahl (ab 1.5.0)
    // Wählbar ist alles außer eigenen Einträgen (deren Gruppe ändert „Bearbeiten“)
    _waehlbar(p) {
      return !!p && p.quelle !== "hand";
    }

    _wahlPosten() {
      if (!this._wahl.size) return [];
      return (this._d?.posten || []).filter((p) => this._wahl.has(p.key) && this._waehlbar(p));
    }

    // Gruppen, die für eine Kategorie in Frage kommen – wie die Integration („passend“ in logik._zuordnen_einer): ihre Art
    // gehört zur Kategorie, ohne Personen und ausgeblendete. Ab 1.8.0 bei Parken & Maut auch eine Gruppe „Sonstiges“.
    _kandidaten(kat) {
      const arten = kat?.arten || [];
      return this._alleGruppen().filter((g) => !g.aus && g.art !== "person" && arten.includes(g.art));
    }

    // Standard („wenn die Gruppe nicht erkennbar ist“) für diese Gruppe anbieten: nur, wenn mehrere Gruppen in Frage kommen
    _standardMoeglich(kat, g) {
      if (!kat || !kat.standard || !g) return false;
      const k = this._kandidaten(kat);
      return k.length > 1 && k.some((x) => x.id === g.id);
    }

    _katGueltig(gid, kid) {
      if (!kid) return true;
      const art = this._gruppe(gid)?.art;
      const k = (this._d?.kategorien || []).find((x) => x.id === kid);
      return !!k && (!art || (k.arten || []).includes(art));
    }

    // Suchfeld über einer Liste („Ohne Gruppe“, „Zählt nicht mit“) – filtert nur diese Liste
    _listeSucheHtml(id, platzhalter, n, gesamt) {
      const s = this._listenSuche[id] || "";
      return `<div class="leiste liste-suche"><div class="suche"><input type="search" data-lsuche="${esc(id)}" placeholder="${esc(platzhalter)}" value="${esc(s)}" aria-label="${esc(platzhalter)}"></div>${s.trim() ? `<span class="klein">${n} von ${gesamt}</span>` : ""}</div>`;
    }

    // Eine Liste von Posten – mit „Alle markieren“ obendrüber, sobald zwei darin wählbar sind
    _listeHtml(liste, id, { klasse = "", stil = "", mitGruppe = false } = {}) {
      const keys = liste.filter((p) => this._waehlbar(p)).map((p) => p.key);
      this._listen[id] = keys;
      const treffer = !!(this._listenSuche[id] || "").trim();
      return `<div class="posten-liste ${klasse}"${stil ? ` style="${stil}"` : ""}>${keys.length >= 2 ? this._alleHtml(id, keys, treffer) : ""}${liste.map((p) => this._postenHtml(p, mitGruppe)).join("")}</div>`;
    }

    _alleHtml(id, keys, treffer) {
      const n = keys.filter((k) => this._wahl.has(k)).length;
      const alle = n === keys.length;
      const icon = alle ? "mdi:checkbox-marked" : n ? "mdi:minus-box" : "mdi:checkbox-blank-outline";
      return `<div class="wahl-kopf"><button class="wahl-alle" data-aktion="wahlAlle|${esc(id)}" role="checkbox" aria-checked="${alle ? "true" : n ? "mixed" : "false"}" title="${alle ? "Antippen hebt die Markierung dieser Liste auf" : "Alle Posten dieser Liste markieren"}"><span class="wahl ${n ? "an" : ""}"><ha-icon icon="${icon}"></ha-icon></span><span>Alle ${keys.length}${treffer ? " Treffer" : ""} markieren</span></button>${n && !alle ? `<span class="klein">${n} markiert</span>` : ""}</div>`;
    }

    // Was die Leiste zusätzlich anbietet – nur, wenn es für alle Markierten passt (wie beim einzelnen Zuordnen)
    _wahlOptionen(liste, w) {
      const g = this._gruppe(w.gruppe);
      const aus = { kz: "", vertrag: "", name: "", standard: null };
      if (!g || !liste.length) return aus;
      const gleich = (f) => {
        const erst = String(f(liste[0]) || "");
        return erst && liste.every((p) => norm(f(p) || "") === norm(erst)) ? erst : "";
      };
      if (g.art === "fahrzeug") aus.kz = this._neuesKennzeichenListe(liste);
      if (liste.every((p) => p.quelle === "konto") && gleich((p) => p.vertrag || p.vertrag_name)) aus.vertrag = liste[0].vertrag_name || liste[0].vertrag;
      aus.name = gleich((p) => p.name);
      const kid = w.kategorie || gleich((p) => p.vorschlag?.kategorie || p.kategorie);
      const kat = (this._d?.kategorien || []).find((k) => k.id === kid);
      if (this._standardMoeglich(kat, g)) aus.standard = kat;
      return aus;
    }

    // Leiste unten, solange etwas markiert ist – läuft beim Blättern mit (sticky); danach kurz die Rückmeldung
    _wahlLeisteHtml() {
      const liste = this._wahlPosten();
      if (!liste.length) {
        const f = this._wahlFertig;
        return f && Date.now() < f.bis ? `<div class="wahl-unten fertig" role="status"><ha-icon icon="mdi:check-circle-outline"></ha-icon><span>${esc(f.text)}</span><button class="mini" data-aktion="wahlFertigWeg" title="Schließen" aria-label="Schließen"><ha-icon icon="mdi:close"></ha-icon></button></div>` : "";
      }
      const w = this._wahlWerte;
      const n = liste.length;
      const summe = liste.reduce((a, p) => a + (ok(p.betrag) ? p.betrag : 0), 0);
      const versteckt = liste.filter((p) => !this._gezeigt.has(p.key)).length;
      const g = this._gruppe(w.gruppe);
      const o = this._wahlOptionen(liste, w);
      const haken = [];
      if (o.kz) haken.push(`<label class="haken"><input type="checkbox" data-w="kennzeichen" ${w.kennzeichen !== false ? "checked" : ""}>Kennzeichen ${esc(o.kz)} merken – Zahlungen damit kommen künftig von selbst zu „${esc(g.name)}“</label>`);
      if (o.vertrag) haken.push(`<label class="haken"><input type="checkbox" data-w="regel_vertrag" ${w.regel_vertrag ? "checked" : ""}>für alle Zahlungen des Vertrags „${esc(o.vertrag)}“ – auch künftig</label>`);
      if (o.name) haken.push(`<label class="haken"><input type="checkbox" data-w="regel_name" ${w.regel_name ? "checked" : ""}>für alles von „${esc(o.name)}“ – auch künftig</label>`);
      if (o.standard) haken.push(`<label class="haken"><input type="checkbox" data-w="standard" ${w.standard ? "checked" : ""}>Alles in „${esc(o.standard.name)}“, bei dem die Gruppe nicht erkennbar ist, künftig zu „${esc(g.name)}“</label>`);
      const nichtAus = liste.filter((p) => p.status !== "aus").length;
      const ausHand = liste.filter((p) => p.status === "aus" && p.von === "hand").length;
      const handZu = liste.filter((p) => p.status === "zugeordnet" && p.von === "hand").length;
      const teil = (m) => (m < n ? ` (${m})` : "");
      return `<div class="wahl-unten" role="region" aria-label="Markierte Posten">
        <div class="wl-kopf"><ha-icon icon="mdi:checkbox-multiple-marked-outline"></ha-icon><b>${n} markiert</b><span>· ${eur(summe)}</span>${versteckt ? `<span class="klein">· ${versteckt === n ? "gerade nicht zu sehen" : `davon ${versteckt} gerade nicht zu sehen`}</span>` : ""}
          <button class="k rechts" data-aktion="wahlLeeren"><ha-icon icon="mdi:close"></ha-icon>Markierung aufheben</button></div>
        <div class="feld">
          <label><span>Gruppe</span><select data-pebs-az data-w="gruppe">${this._gruppenOptionen(w.gruppe, "– Gruppe wählen –")}</select></label>
          <label><span>Kategorie</span><select data-pebs-az data-w="kategorie">${this._kategorienOptionen(w.gruppe, w.kategorie, "je Posten automatisch")}</select></label>
        </div>
        ${haken.join("")}
        <div class="knoepfe">
          <button class="k haupt" data-aktion="wahlZuordnen"><ha-icon icon="mdi:folder-arrow-right-outline"></ha-icon>${n} Posten zuordnen</button>
          ${nichtAus ? `<button class="k" data-aktion="wahlAus"><ha-icon icon="mdi:close-circle-outline"></ha-icon>Zählt nicht mit${teil(nichtAus)}</button>` : ""}
          ${ausHand ? `<button class="k" data-aktion="wahlZurueck|aus"><ha-icon icon="mdi:restore"></ha-icon>Wieder mitzählen${teil(ausHand)}</button>` : ""}
          ${handZu ? `<button class="k" data-aktion="wahlZurueck|zu"><ha-icon icon="mdi:auto-fix"></ha-icon>Automatisch${teil(handZu)}</button>` : ""}
        </div>
      </div>`;
    }

    _namenText(namen) {
      const n = (namen || []).filter(Boolean);
      return n.length <= 1 ? n[0] || "" : `${n.slice(0, -1).join(", ")} und ${n[n.length - 1]}`;
    }

    _hilfeWahl() {
      const hk = this._hilfeK("wahl", "So geht's: mehrere auf einmal zuordnen", [
        "<b>Haken</b> vor einem Posten markiert ihn – so viele du willst, auch in den Gruppen und unter „Zählt nicht mit“. Die Zeile selbst antippen klappt wie bisher die Details auf.",
        "<b>Suchen</b>: hier oben in die Liste tippen – es bleiben nur die passenden Posten (Empfänger, Verwendungszweck, Notiz, Kategorie auch aus dem Vorschlag wie „Parken“, Betrag wie „4,00“, Datum wie „12.11.26“). Mehrere Wörter müssen alle passen; das ✕ leert das Feld.",
        "<b>Alle markieren</b> über der Liste markiert alle, die gerade zu sehen sind – nach einer Suche also alle Treffer. Noch einmal antippen hebt die Markierung dieser Liste wieder auf. Bereits Markiertes bleibt markiert, auch wenn die Suche es gerade ausblendet – die Leiste sagt dann „davon … gerade nicht zu sehen“.",
        "<b>Leiste unten</b>: Solange etwas markiert ist, läuft sie beim Blättern mit – Anzahl und Summe, darunter Gruppe und Kategorie wählen, dann „Posten zuordnen“. „Je Posten automatisch“ lässt jedem Posten seine passende Kategorie (Parken, Werkstatt …).",
        "<b>Auch künftig</b>: Haben alle markierten Posten denselben Empfänger bzw. Vertrag, bietet die Leiste „auch künftig“ an – dann kommen auch neue Zahlungen von dort von selbst in die Gruppe (eine Regel, beim Zahnrad wieder löschbar). „Kennzeichen merken“ und „wenn die Gruppe nicht erkennbar ist“ erscheinen ebenso, wenn es für alle passt.",
        "<b>Zählt nicht mit</b>, <b>Wieder mitzählen</b> und <b>Automatisch</b> gehen in der Leiste genauso für alle Markierten auf einmal. „Markierung aufheben“ nimmt alle Haken weg.",
      ]);
      return `<div class="hk-kopf"><span class="klein">Mehrere auf einmal zuordnen</span>${hk.knopf}</div>${hk.text}`;
    }

    // ------------------------------------------------------------------ Ein Posten
    _postenHtml(p, mitGruppe = false) {
      const auf = this._offen.has(`p:${p.key}`);
      const ohneBetrag = p.betrag === null || p.betrag === undefined;
      const betrag = ohneBetrag ? (p.betrag_info ? `(${eur(p.betrag_info)})` : "–") : eur(p.betrag);
      const g = mitGruppe ? this._gruppe(p.gruppe) : null;
      const davon = this._davon(p);
      const unter = [g ? g.name : "", davon !== null ? `davon ${this._periode().jahr === "alle" ? "bis jetzt" : this._periode().jahr}: ${eur(davon)}` : "", p.unter].filter(Boolean).join(" · ");
      // Haken (ab 1.5.0): markieren, um mehrere auf einmal zuzuordnen – eigene Einträge ändert „Bearbeiten“
      const waehlbar = this._waehlbar(p);
      const an = waehlbar && this._wahl.has(p.key);
      this._gezeigt.add(p.key);
      const wahl = waehlbar
        ? `<button class="wahl" data-aktion="wahl|${esc(p.key)}" role="checkbox" aria-checked="${an ? "true" : "false"}" aria-label="${esc(`Markieren: ${p.titel || "Posten"}`)}" title="Markieren – mehrere auf einmal zuordnen"><ha-icon icon="${an ? "mdi:checkbox-marked" : "mdi:checkbox-blank-outline"}"></ha-icon></button>`
        : `<span class="wahl-leer"></span>`;
      return `<div class="posten ${this._markiert === p.key ? "markiert" : ""} ${an ? "gewaehlt" : ""}" data-anker="p:${esc(p.key)}">
        <div class="pzeile" data-aktion="auf|p:${esc(p.key)}" role="button" aria-expanded="${auf ? "true" : "false"}">
          ${wahl}
          <span class="d">${esc(datumK(p.datum))}</span>
          <span class="t"><ha-icon icon="${QUELLE_ICON[p.quelle] || "mdi:circle-small"}"></ha-icon>${esc(p.titel)}${this._cz(`kosten:${p.key}`)}${p.notiz ? `<ha-icon icon="mdi:note-text-outline" title="Notiz"></ha-icon>` : ""}${p.jahr || p.zeitraum ? `<ha-icon icon="mdi:calendar-sync-outline" title="Jahresbeitrag"></ha-icon>` : ""}</span>
          <span class="b ${ohneBetrag ? "info" : p.betrag < 0 ? "minus" : ""}">${esc(betrag)}</span>
          ${unter ? `<span class="u">${esc(unter)}</span>` : ""}
        </div>
        ${auf ? this._detailsHtml(p) : ""}
      </div>`;
    }

    _detailsHtml(p) {
      const z = [];
      const zeile = (l, w) => (w ? `<div class="zeile2"><span>${esc(l)}</span><span>${w}</span></div>` : "");
      const g = this._gruppe(p.gruppe);
      const pa = window.pebsAssistent;
      const links = [];
      if (p.dok && pa?.da?.(this._hass)) links.push(`<button class="link" data-aktion="beleg|${esc(p.dok)}">Beleg im Assistenten öffnen</button>`);
      if ((p.buchungen || []).length) links.push(`<button class="link" data-aktion="konto|${esc(p.key)}">In den Kontoauszügen ansehen</button>`);
      if (p.quelle === "tank" || p.quelle === "laden") links.push(`<button class="link" data-aktion="fahrtenbuch">Im Fahrtenbuch ansehen</button>`);
      // ab 1.7.0: Kassenzettel in peBs Einkäufe (Artikel je Person, aufgeteilte Buchungen, gekürzte Belege)
      const bon = p.bon || p.einkauf_abzug?.bon;
      if (bon && window.pebsEinkaeufe?.da?.(this._hass)) links.push(`<button class="link" data-aktion="einkauf|${esc(bon)}">Kassenzettel ansehen</button>`);
      z.push(zeile("Quelle", `${esc(QUELLE_NAME[p.quelle] || p.quelle)}${links.length ? ` · ${links.join(" · ")}` : ""}`));
      z.push(zeile("Datum", `${esc(datum(p.datum))}${p.bezahlt && p.bezahlt !== p.datum ? ` · bezahlt ${esc(datum(p.bezahlt))}` : ""}${p.status_zahlung && p.quelle === "dok" && !(p.buchungen || []).length ? ` · Zahlung: ${esc(p.status_zahlung)}` : ""}`));
      if (p.betrag !== null && p.betrag !== undefined) {
        const zr = p.zeitraum ? `gilt ${esc(monatL(p.zeitraum.von))} – ${esc(monatL(p.zeitraum.bis))}` : p.jahr ? "Jahresbeitrag – „verteilt“ auf 12 Monate" : "";
        z.push(zeile("Betrag", `<b>${esc(eur(p.betrag))}</b>${p.betrag < 0 ? " (Erstattung)" : ""}${zr ? ` · ${zr}` : ""}`));
      } else if (p.betrag_info) {
        z.push(zeile("Betrag", `${esc(eur(p.betrag_info))} laut Schreiben – zählt nicht hier, sondern über die Abbuchungen`));
      }
      if (p.einkauf_abzug) {
        const ab = p.einkauf_abzug;
        z.push(zeile("Kassenzettel", `ohne ${esc(eur(ab.betrag))} Artikel für ${esc(this._namenText(ab.personen) || "Personen")} – die zählen dort einzeln${ok(ab.vorher) ? ` <span class="klein">(ganz ${esc(eur(ab.vorher))})</span>` : ""}`));
      }
      if (p.quelle === "einkauf") {
        if (p.person) z.push(zeile("Für", `${esc(p.person)}${(p.ek_von || []).length ? ` <span class="klein">(${esc(p.ek_von.map((v) => EK_VON[v] || v).join(", "))})</span>` : ""}`));
        if ((p.artikel || []).length) z.push(zeile("Artikel", p.artikel.map((a) => `${esc(a.name)}${ok(a.betrag) ? ` <span class="klein">${esc(eur(a.betrag))}</span>` : ""}`).join("<br>")));
        if ((p.ek_namen || []).length) z.push(zeile("In peBs Einkäufe", esc(p.ek_namen.join(", "))));
      } else if (p.bon_teil) {
        z.push(zeile("Kassenzettel", `Teil der Kartenzahlung${p.bon_haendler ? ` bei ${esc(p.bon_haendler)}` : ""} – peBs Kontoauszüge hat sie nach den Kategorien der Artikel aufgeteilt`));
      }
      if (p.km) z.push(zeile("km-Stand", esc(zahlF(p.km))));
      if (p.gegenpartei && p.gegenpartei !== p.titel) z.push(zeile("Empfänger", esc(p.gegenpartei)));
      if (p.zweck && p.zweck !== p.unter) z.push(zeile("Verwendungszweck", esc(p.zweck)));
      if (p.konto) z.push(zeile("Konto", esc(p.konto) + (p.umsatzart ? ` · ${esc(p.umsatzart)}` : "")));
      if (p.bestellung) z.push(zeile("Gekauft", esc(p.bestellung)));
      if (p.google) z.push(zeile("Google", esc(p.google)));
      if ((p.belege || []).length) z.push(zeile("Beleg", esc(p.belege.join(", "))));
      if (p.konto_notiz) z.push(zeile("Notiz im Konto", esc(p.konto_notiz)));
      if (p.kat_konto) z.push(zeile("Im Konto", esc(p.kat_konto)));
      if (p.vertrag_name) z.push(zeile("Vertrag", esc(p.vertrag_name)));
      if ((p.kennzeichen || []).length) z.push(zeile("Kennzeichen", esc(p.kennzeichen.join(", "))));
      if (p.status === "zugeordnet" && g) {
        z.push(zeile("Zugeordnet", `${esc(g.name)} · ${esc(this._kat(p.kategorie).name)} <span class="marke ${p.von === "claude" ? "blau" : p.von === "hand" ? "gruen" : ""}">${esc(VON_NAME[p.von] || p.von || "")}</span>`));
      } else if (p.status === "offen") {
        const v = p.vorschlag || {};
        const vg = v.gruppe ? this._gruppe(v.gruppe) : null;
        z.push(zeile("Zuordnung", `<span class="marke orange">noch offen</span>${vg || v.name ? ` Vorschlag: ${esc(vg?.name || v.name)}${v.kategorie ? ` · ${esc(this._kat(v.kategorie).name)}` : ""}` : ""}${v.grund ? ` <span class="klein">(${esc(v.grund)})</span>` : ""}`));
      } else if (p.status === "aus") {
        z.push(zeile("Zuordnung", `<span class="marke">zählt nicht mit</span> <span class="klein">${esc(p.grund || "")}</span>`));
      }
      if (p.notiz) z.push(zeile("Notiz", esc(p.notiz)));
      if ((p.aufgaben || []).length) z.push(zeile("Erledigt", p.aufgaben.map((a) => `✓ ${esc(a.text)} (${esc(datum(a.erledigt))})`).join("<br>")));
      const knoepfe = [];
      if (p.quelle === "hand") {
        knoepfe.push(`<button class="k" data-aktion="eintragForm|${esc(p.key)}"><ha-icon icon="mdi:pencil-outline"></ha-icon>Bearbeiten</button>`);
      } else {
        knoepfe.push(`<button class="k ${p.status === "offen" ? "haupt" : ""}" data-aktion="zuordnenForm|${esc(p.key)}"><ha-icon icon="mdi:folder-arrow-right-outline"></ha-icon>${p.status === "offen" ? "Zuordnen" : "Zuordnung ändern"}</button>`);
        if (p.status === "aus") {
          if (p.von === "hand") knoepfe.push(`<button class="k" data-aktion="zurueck|${esc(p.key)}"><ha-icon icon="mdi:restore"></ha-icon>Wieder mitzählen</button>`);
        } else {
          knoepfe.push(`<button class="k" data-aktion="aus|${esc(p.key)}"><ha-icon icon="mdi:close-circle-outline"></ha-icon>Zählt nicht mit</button>`);
        }
        if (p.von === "hand" && p.status === "zugeordnet") knoepfe.push(`<button class="k" data-aktion="zurueck|${esc(p.key)}"><ha-icon icon="mdi:auto-fix"></ha-icon>Automatisch</button>`);
      }
      knoepfe.push(`<button class="k" data-aktion="notizForm|${esc(p.key)}"><ha-icon icon="mdi:note-edit-outline"></ha-icon>Notiz</button>`);
      let form = "";
      if (this._form?.key === p.key) {
        if (this._form.art === "zuordnen") form = this._zuordnenFormHtml(p);
        else if (this._form.art === "notiz") form = this._notizFormHtml(p);
        else if (this._form.art === "eintrag") form = this._eintragFormHtml();
      }
      const wgText = [`${datum(p.datum)} ${p.titel}${p.betrag !== null && p.betrag !== undefined ? `: ${eur(p.betrag)}` : ""}`, p.unter, g ? `${g.name} · ${this._kat(p.kategorie).name}` : "", p.notiz ? `Notiz: ${p.notiz}` : ""].filter(Boolean).join("\n");
      return `<div class="details">${z.join("")}<div class="knoepfe">${knoepfe.join("")}</div>${form}
        ${PebsWeitergeben.knoepfe(this, { id: `kosten:${p.key}`, titel: `${p.titel}${p.betrag !== null && p.betrag !== undefined ? ` ${eur(p.betrag)}` : ""}`, text: wgText, quelle: HERKUNFT, tags: [g?.art === "fahrzeug" ? "Auto" : g?.art === "haus" ? "Haus" : "Finanzen"] }, { kompakt: true })}
        ${this._verbundHtml(p)}</div>`;
    }

    // ab 1.11.0 (peBs-Verbund): „Dazu in anderen Integrationen“ unter einem aufgeklappten Posten – Buchung, Beleg,
    // Kassenzettel, Vertrag (Bezüge rechnet die Integration, logik.verbund_bezuege); Claude-Fragen über den Schlüssel
    // aus „Weitergeben“
    _verbundHtml(p) {
      if (!p || !p.key || !Array.isArray(p.bezuege) || !p.bezuege.length) return "";
      const schluessel = PebsWeitergeben.schluessel({ quelle: HERKUNFT, id: `kosten:${p.key}` });
      return PebsVerbund.html(this, { herkunft: DOMAIN, id: p.key, schluessel, bezuege: p.bezuege });
    }

    // ------------------------------------------------------------------ Formulare
    _gruppenOptionen(wert, leer = "") {
      const gruppen = this._alleGruppen().filter((g) => !g.aus || g.id === wert);
      return `${leer ? `<option value="">${esc(leer)}</option>` : ""}${gruppen.map((g) => `<option value="${esc(g.id)}" ${g.id === wert ? "selected" : ""}>${esc(g.name)}</option>`).join("")}`;
    }

    _kategorienOptionen(gid, wert, leer = "") {
      const art = this._gruppe(gid)?.art;
      const kats = (this._d?.kategorien || []).filter((k) => !art || (k.arten || []).includes(art));
      return `${leer ? `<option value="">${esc(leer)}</option>` : ""}${kats.map((k) => `<option value="${esc(k.id)}" ${k.id === wert ? "selected" : ""}>${esc(k.name)}</option>`).join("")}`;
    }

    _zuordnenFormHtml(p) {
      const w = this._form.werte;
      const fuerAlle = [];
      if (p.quelle === "konto" && p.vertrag_name) fuerAlle.push(["vertrag", `für alle Zahlungen des Vertrags „${p.vertrag_name}“`]);
      if (p.name) fuerAlle.push(["name", `für alles von „${p.name}“`]);
      return `<div class="form"><h4><ha-icon icon="mdi:folder-arrow-right-outline"></ha-icon>Zuordnen</h4>
        <div class="feld">
          <label><span>Gruppe</span><select data-pebs-az data-f="gruppe" data-neu="1">${this._gruppenOptionen(w.gruppe, "– Gruppe wählen –")}</select></label>
          <label><span>Kategorie</span><select data-pebs-az data-f="kategorie">${this._kategorienOptionen(w.gruppe, w.kategorie, "automatisch")}</select></label>
        </div>
        ${fuerAlle.map(([k, t]) => `<label class="haken"><input type="checkbox" data-f="regel_${k}" ${w[`regel_${k}`] ? "checked" : ""}>${esc(t)} – auch künftig</label>`).join("")}
        ${this._zuordnenExtras(p, w)}
        <div class="knoepfe"><button class="k haupt" data-aktion="zuordnenSpeichern|${esc(p.key)}"><ha-icon icon="mdi:content-save-outline"></ha-icon>Speichern</button><button class="k" data-aktion="formZu">Abbrechen</button></div></div>`;
    }

    /* Kennzeichen merken (eins im Posten, das noch keine Gruppe hat) und Standard der Kategorie (nur, wenn mehrere
       Gruppen für die Kategorie in Frage kommen – _standardMoeglich – und sie einen Standard haben kann, Verträge nicht). */
    _neuesKennzeichen(p) {
      return this._neuesKennzeichenListe([p]);
    }

    // Wie die Integration (logik._neues_kennzeichen): genau ein Kennzeichen in allen Posten, das noch keine Gruppe kennt
    _neuesKennzeichenListe(liste) {
      const kz = [...new Set(liste.flatMap((p) => p.kennzeichen || []))];
      if (kz.length !== 1) return "";
      const bekannt = new Set(this._alleGruppen().flatMap((g) => (g.stichwoerter || []).map(kzKompakt)).filter(Boolean));
      return bekannt.has(kzKompakt(kz[0])) ? "" : kz[0];
    }

    _zuordnenExtras(p, w) {
      const g = this._gruppe(w.gruppe);
      if (!g) return "";
      const teile = [];
      const kz = g.art === "fahrzeug" ? this._neuesKennzeichen(p) : "";
      if (kz) teile.push(`<label class="haken"><input type="checkbox" data-f="kennzeichen" ${w.kennzeichen !== false ? "checked" : ""}>Kennzeichen ${esc(kz)} merken – Zahlungen damit kommen künftig von selbst zu „${esc(g.name)}“</label>`);
      const kid = w.kategorie || p.vorschlag?.kategorie || "";
      const kat = (this._d?.kategorien || []).find((k) => k.id === kid);
      if (this._standardMoeglich(kat, g)) teile.push(`<label class="haken"><input type="checkbox" data-f="standard" ${w.standard ? "checked" : ""}>Alles in „${esc(kat.name)}“, bei dem die Gruppe nicht erkennbar ist, künftig zu „${esc(g.name)}“</label>`);
      return teile.join("");
    }

    _notizFormHtml(p) {
      return `<div class="form"><h4><ha-icon icon="mdi:note-edit-outline"></ha-icon>Notiz</h4>
        <div class="feld"><label class="breit"><span>Notiz zum Posten (leer = entfernen)</span><textarea data-f="text" maxlength="500">${esc(this._form.werte.text || "")}</textarea></label></div>
        <div class="knoepfe"><button class="k haupt" data-aktion="notizSpeichern|${esc(p.key)}"><ha-icon icon="mdi:content-save-outline"></ha-icon>Speichern</button><button class="k" data-aktion="formZu">Abbrechen</button></div></div>`;
    }

    _eintragFormHtml() {
      const w = this._form.werte;
      const neu = !this._form.key;
      const chronik = w.chronik;
      return `<div class="form" data-anker="eintragForm:${esc(this._form.inGruppe || "")}"><h4><ha-icon icon="${chronik ? "mdi:history" : "mdi:plus"}"></ha-icon>${neu ? (chronik ? "Erledigt notieren" : "Neuer Eintrag") : "Eintrag bearbeiten"}</h4>
        <div class="klein">${chronik ? "Ohne Betrag – steht unter „Was gemacht wurde“ (z. B. Radmuttern nachgezogen, Ölstand geprüft)." : "Für Ausgaben ohne Beleg und Buchung (z. B. bar bezahlt) – oder ohne Betrag als Eintrag in der Chronik."}</div>
        <div class="feld">
          <label><span>Datum</span><input type="date" data-f="datum" value="${esc(w.datum || heute())}"></label>
          <label><span>Gruppe</span><select data-pebs-az data-f="gruppe" data-neu="1">${this._gruppenOptionen(w.gruppe, "– Gruppe wählen –")}</select></label>
          <label><span>Kategorie</span><select data-pebs-az data-f="kategorie">${this._kategorienOptionen(w.gruppe, w.kategorie)}</select></label>
          <label class="breit"><span>Was</span><input type="text" data-f="was" maxlength="160" value="${esc(w.was || "")}" placeholder="${chronik ? "z. B. Radmuttern nachgezogen" : "z. B. Scheibenwischer gekauft"}"></label>
          ${chronik ? "" : `<label><span>Betrag (€, leer = nur Chronik)</span><input type="text" inputmode="decimal" data-f="betrag" value="${esc(w.betrag ?? "")}"></label>`}
          ${this._gruppe(w.gruppe)?.art === "fahrzeug" ? `<label><span>km-Stand</span><input type="text" inputmode="numeric" data-f="km" value="${esc(w.km ?? "")}"></label>` : ""}
          <label class="breit"><span>Notiz</span><input type="text" data-f="notiz" maxlength="500" value="${esc(w.notiz || "")}"></label>
        </div>
        ${chronik ? "" : `<label class="haken"><input type="checkbox" data-f="jahr" ${w.jahr ? "checked" : ""}>Jahresbeitrag (im Diagramm auf 12 Monate verteilen)</label>`}
        <div class="knoepfe"><button class="k haupt" data-aktion="eintragSpeichern"><ha-icon icon="mdi:content-save-outline"></ha-icon>Speichern</button>
          ${neu ? "" : `<button class="k rot" data-aktion="eintragLoeschen">${this._bestaetigen === `e:${this._form.key}` ? "Wirklich löschen?" : `<ha-icon icon="mdi:delete-outline"></ha-icon>Löschen`}</button>`}
          <button class="k" data-aktion="formZu">Abbrechen</button></div></div>`;
    }

    _gruppeFormHtml() {
      const w = this._form.werte;
      const neu = !this._form.key;
      const fb = this._d?.fahrtenbuch || {};
      const fbNamen = fb.namen || {};
      return `<div class="form"><h4><ha-icon icon="mdi:folder-edit-outline"></ha-icon>${neu ? "Neue Gruppe" : "Gruppe bearbeiten"}</h4>
        <div class="feld">
          <label><span>Name</span><input type="text" data-f="name" maxlength="40" value="${esc(w.name || "")}" placeholder="z. B. Kombi, Haus, Rechtsstreit, Anna"></label>
          <label><span>Art</span><select data-pebs-az data-f="art" data-neu="1">${Object.entries({ fahrzeug: "Fahrzeug", haus: "Haus & Wohnen", sonstiges: "Sonstiges", person: "Person" }).map(([k, t]) => `<option value="${k}" ${w.art === k ? "selected" : ""}>${t}</option>`).join("")}</select></label>
          <label><span>Symbol (mdi:…)</span><input type="text" data-f="icon" value="${esc(w.icon || "")}" placeholder="mdi:car"></label>
          ${w.art === "fahrzeug" && fb.da ? `<label><span>Fahrzeug im Fahrtenbuch</span><select data-f="fahrtenbuch"><option value="">keins</option><option value="v" ${w.fahrtenbuch === "v" ? "selected" : ""}>${esc(fbNamen.v || "Verbrenner")} (Tankungen)</option><option value="e" ${w.fahrtenbuch === "e" ? "selected" : ""}>${esc(fbNamen.e || "E-Auto")} (Laden)</option></select></label>` : ""}
          ${w.art === "fahrzeug" && !w.aufteilen ? `<label><span>Bezahlung</span><select data-pebs-az data-f="finanzierung"><option value="">keine Angabe</option>${Object.entries(this._d?.finanzierung || {}).map(([k, t]) => `<option value="${k}" ${w.finanzierung === k ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>` : ""}
          ${w.art === "fahrzeug" && !w.aufteilen ? `<label><span>km-Stand-Sensor (für Kosten je 100 km)</span><input type="text" data-f="km_sensor" value="${esc(w.km_sensor || "")}" placeholder="sensor.…"></label>
          <label><span>Prognose: Gesamtsumme aller Raten bzw. Kaufpreis (€ oder Sensor)</span><input type="text" data-f="gesamt_eur" value="${esc(w.gesamt_eur ?? "")}" placeholder="z. B. 20.000"></label>
          <label><span>Prognose: km insgesamt (leer = Tachostand heute; Zahl oder Sensor)</span><input type="text" data-f="gesamt_km" value="${esc(w.gesamt_km ?? "")}" placeholder="z. B. 100.000"></label>
          <label><span>Prognose: ab (Datum oder Sensor)</span><input type="text" data-f="gesamt_von" value="${esc(w.gesamt_von ?? "")}" placeholder="TT.MM.JJJJ"></label>
          <label><span>Prognose: bis (leer = heute)</span><input type="text" data-f="gesamt_bis" value="${esc(w.gesamt_bis ?? "")}" placeholder="TT.MM.JJJJ"></label>
          ${w.finanzierung === "leasing" ? "" : `<label><span>Heutiger Wert, geschätzt (€)</span><input type="text" inputmode="decimal" data-f="restwert" value="${esc(w.restwert ?? "")}"></label>`}` : ""}
          <label class="breit"><span>Stichwörter (Komma) – z. B. Kennzeichen, Vertragsnummer; Posten mit diesem Text gehören hierher</span><input type="text" data-f="stichwoerter" value="${esc(w.stichwoerter || "")}"></label>
          ${this._kontoFeldHtml(w)}
          <label class="breit"><span>Notiz (Claude sieht sie bei der Zuordnung)</span><input type="text" data-f="notiz" maxlength="300" value="${esc(w.notiz || "")}"></label>
        </div>
        ${w.art === "person" ? this._personFormHtml(w) : ""}
        ${["fahrzeug", "sonstiges"].includes(w.art) && !(w.art === "fahrzeug" && w.fahrtenbuch) ? `<label class="haken"><input type="checkbox" data-f="aufteilen" data-neu="1" ${w.aufteilen ? "checked" : ""}>Gemeinsame Autokosten: zu gleichen Teilen bei den Fahrzeugen mitzählen (z. B. Maut, Parken, Automobilclub)</label>` : ""}
        ${neu ? "" : `<label class="haken"><input type="checkbox" data-f="aus" ${w.aus ? "checked" : ""}>Ausblenden (z. B. verkauftes Auto) – bleibt gespeichert</label>`}
        <div class="knoepfe"><button class="k haupt" data-aktion="gruppeSpeichern"><ha-icon icon="mdi:content-save-outline"></ha-icon>Speichern</button>
          ${neu ? "" : `<button class="k rot" data-aktion="gruppeLoeschen">${this._bestaetigen === `g:${this._form.key}` ? "Wirklich löschen? Zuordnungen gehen mit" : `<ha-icon icon="mdi:delete-outline"></ha-icon>Löschen`}</button>`}
          <button class="k" data-aktion="formZu">Abbrechen</button></div></div>`;
    }

    // ------------------------------------------------------------------ Personen (ab 1.3.0)
    // nurKonto: nur Kategorien, die aus einer Buchung kommen können (ab 1.7.0 nicht „Lebensmittel & Getränke“ – die gibt
    // es für eine Person nur vom Kassenzettel)
    _personKategorien(nurKonto = false) {
      return (this._d?.kategorien || []).filter((k) => (k.arten || []).length === 1 && k.arten[0] === "person" && (!nurKonto || k.aus_konto !== false));
    }

    _haushalt() {
      return this._d?.haushalt || [];
    }

    // Wie die Integration: Konten, in deren Namen nur diese Person aus dem Haushalt steht (nicht Gemeinschaftskonten)
    _kontenAuto(name) {
      const wort = (n, text) => !!n && new RegExp(`(^|[^a-z0-9])${norm(n).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z])`).test(norm(text));
      const andere = this._haushalt().filter((h) => norm(h) !== norm(name));
      return (this._d?.konten || []).map((k) => k.name).filter((k) => wort(name, k) && !andere.some((h) => wort(h, k)));
    }

    _personFormHtml(w) {
      const haushalt = this._haushalt();
      const person = w.person || w.name || "";
      const namen = [...new Set([...haushalt, ...(person ? [person] : [])])];
      const konten = (this._d?.konten || []).map((k) => k.name);
      const auto = w.konten_auto !== false;
      const autoListe = this._kontenAuto(person);
      const kats = this._personKategorien(true);
      const gewaehlt = new Set(w.konto_kategorien || []);
      return `<div class="feld">
          <label><span>Person im Haushalt</span><select data-pebs-az data-f="person" data-neu="1">${namen.length ? "" : `<option value="">– keine Personen in Home Assistant –</option>`}${namen.map((n) => `<option value="${esc(n)}" ${n === person ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>
        </div>
        <div class="klein">Belege, die der peBs Assistent dieser Person zuordnet („für ${esc(person || "…")}“), kommen von selbst hierher – mit Arzt, Zahnarzt, Kleidung, Mittagessen &amp; Co. Ebenso die Artikel, die laut peBs Einkäufe für sie sind (Kassenzettel).</div>
        <h4><ha-icon icon="mdi:credit-card-outline"></ha-icon>Konten dieser Person</h4>
        <label class="haken"><input type="checkbox" data-f="konten_auto" data-neu="1" ${auto ? "checked" : ""}>Automatisch: Konten mit nur ihrem Namen${auto ? ` – ${autoListe.length ? esc(autoListe.join(", ")) : "keins gefunden"}` : ""}</label>
        ${auto ? "" : konten.length ? `<div class="wahl-liste">${konten.map((k) => `<label class="haken"><input type="checkbox" data-fl="konten" value="${esc(k)}" ${(w.konten || []).includes(k) ? "checked" : ""}>${esc(k)}</label>`).join("")}</div>` : `<div class="klein">peBs Kontoauszüge meldet keine Konten.</div>`}
        <h4><ha-icon icon="mdi:tag-multiple-outline"></ha-icon>Was von diesen Konten zählt</h4>
        <div class="wahl-liste">${kats.map((k) => `<label class="haken"><input type="checkbox" data-fl="konto_kategorien" value="${esc(k.id)}" ${gewaehlt.has(k.id) ? "checked" : ""}><ha-icon icon="${esc(k.icon)}"></ha-icon>${esc(k.name)}</label>`).join("")}</div>
        <div class="klein">Lebensmittel, Urlaub, Tanken oder Wohnen auf der eigenen Karte gelten meist allen – diese Buchungen zählen nie bei einer Person (Lebensmittel für sie kommen über den Kassenzettel). Gemeinschaftskonten auch nicht: Was von dort für eine Person war, kommt über den Beleg im Assistenten oder den Kassenzettel in peBs Einkäufe.</div>`;
    }

    // Personen im Haushalt (Home Assistant) ohne eigene Gruppe – für die Knöpfe „+ Name“ im Zahnrad
    _personenOhneGruppe() {
      const gruppen = this._alleGruppen();
      return this._haushalt().filter((n) => !gruppen.some((g) => norm(g.name) === norm(n) || (g.art === "person" && norm(g.person || "") === norm(n))));
    }

    _personInfoHtml(g) {
      const kats = this._personKategorien(true);
      const zaehlt = Array.isArray(g.konto_kategorien) ? kats.filter((k) => g.konto_kategorien.includes(k.id)) : kats;
      const konten = g.konten_aktiv || [];
      const ek = this._d?.stand?.quellen?.einkaeufe;
      const woher = [`Belege „für ${esc(g.person || g.name)}“ aus dem peBs Assistent`, ek?.da && !ek?.alt ? "Artikel vom Kassenzettel (peBs Einkäufe)" : "", konten.length ? `vom Konto ${esc(konten.join(", "))}` : ""].filter(Boolean);
      return `<div class="person-info"><ha-icon icon="mdi:account-outline"></ha-icon><div>${woher.length > 1 ? `${woher.slice(0, -1).join(", ")} und ${woher[woher.length - 1]}` : woher[0]}.${konten.length && zaehlt.length < kats.length ? ` Von den Konten zählen nur: ${esc(zaehlt.map((k) => k.name).join(", ") || "nichts")}.` : ""}</div></div>`;
    }

    // ------------------------------------------------------------------ Kategorien aus dem Konto: tippen, Vorschlag antippen
    // Gewählte Kategorien stehen als Chips über dem Suchfeld (werte.konto, Liste – Namen können Kommas enthalten);
    // beim Tippen schlägt die Karte passende Kategorien aus peBs Kontoauszüge vor (daten.kategorien_im_konto).
    _kontoAlle() {
      const gesehen = new Set();
      return (this._d?.kategorien_im_konto || []).filter((k) => {
        const n = kNorm(k);
        if (!n || gesehen.has(n)) return false;
        gesehen.add(n);
        return true;
      });
    }

    _kontoFeldHtml(w) {
      const da = this._kontoAlle().length > 0;
      const platz = (w.art === "person" ? "meist leer – gilt für alle Konten, auch gemeinsame. " : "")
        + (da ? "Tippen zum Suchen, z. B. Park, Leasing, Versicherung" : "Name wie in peBs Kontoauszüge, z. B. Mobilitaet/Parken – mit ↵ übernehmen");
      return `<div class="breit kfeld"><span class="ktitel">Kategorien aus dem Konto, die immer hierher gehören</span>
          <div class="kwahl" data-kwahl>${this._kontoChipsHtml(w.konto)}</div>
          <input type="text" data-f="konto_suche" data-ksuche autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(w.konto_suche || "")}" placeholder="${esc(platz)}" aria-label="Kategorie aus dem Konto suchen">
          <div class="kvor" data-kvor>${this._kontoVorschlaegeHtml()}</div></div>`;
    }

    _kontoChipsHtml(liste) {
      return (Array.isArray(liste) ? liste : []).map((k, i) => {
        const [h, u] = kTeile(k);
        return `<span class="kchip" title="${esc(k)}"><span>${h ? `<span class="kh">${esc(h)} › </span>` : ""}${esc(u)}</span><button type="button" class="kchip-x" data-aktion="kontoWeg|${i}" title="entfernen" aria-label="${esc(k)} entfernen"><ha-icon icon="mdi:close"></ha-icon></button></span>`;
      }).join("");
    }

    // Passende Kategorien: alle getippten Wörter kommen vor; zuerst, wo die Unterkategorie damit anfängt, dann ein Wort
    _kontoTreffer() {
      const w = this._form?.werte || {};
      const woerter = kNorm(w.konto_suche).split(" ").filter(Boolean);
      if (!woerter.length) return { woerter, liste: [], mehr: 0 };
      const gewaehlt = new Set((w.konto || []).map(kNorm));
      const erstes = woerter[0];
      const bewertet = [];
      for (const name of this._kontoAlle()) {
        const n = kNorm(name);
        if (gewaehlt.has(n) || !woerter.every((x) => n.includes(x))) continue;
        const unter = kNorm(kTeile(name)[1]);
        const rang = unter.startsWith(erstes) ? 0 : ` ${n}`.includes(` ${erstes}`) ? 1 : 2;
        bewertet.push({ name, rang });
      }
      bewertet.sort((a, b) => a.rang - b.rang || a.name.localeCompare(b.name, "de"));
      return { woerter, liste: bewertet.slice(0, 8).map((x) => x.name), mehr: Math.max(0, bewertet.length - 8) };
    }

    _kontoVorschlaegeHtml() {
      const w = this._form?.werte || {};
      const text = String(w.konto_suche || "").trim();
      if (!text) return "";
      if (!this._kontoAlle().length) return `<div class="kvhinweis">peBs Kontoauszüge liefert gerade keine Kategorien – den Namen genau wie dort eintragen und mit ↵ übernehmen.</div>`;
      const t = this._kontoTreffer();
      if (!t.liste.length) {
        const schon = (w.konto || []).some((k) => kNorm(k) === kNorm(text));
        return `<div class="kvhinweis">${schon ? "Diese Kategorie ist schon gewählt." : `Keine Kategorie mit „${esc(text)}“ in peBs Kontoauszüge.`}</div>`;
      }
      // Kategorien, die schon eine andere Gruppe hat (dann wäre die Zuordnung nicht eindeutig)
      const bei = {};
      for (const g of this._alleGruppen()) {
        if (g.aus || g.id === this._form?.key) continue;
        for (const k of g.konto || []) (bei[kNorm(k)] = bei[kNorm(k)] || []).push(g.name);
      }
      const aktiv = this._kontoAktiv ?? -1;
      return t.liste.map((name, i) => {
        const [h, u] = kTeile(name);
        const andere = bei[kNorm(name)];
        return `<button type="button" class="kvz${i === aktiv ? " an" : ""}" data-aktion="kontoNimm|${encodeURIComponent(name)}" title="${esc(name)} übernehmen"><ha-icon icon="mdi:plus-circle-outline"></ha-icon><span class="kn">${h ? `<span class="kh">${hervorheben(h, t.woerter)} › </span>` : ""}${hervorheben(u, t.woerter)}</span>${andere ? `<span class="marke orange">schon bei ${esc(andere.join(", "))}</span>` : ""}</button>`;
      }).join("") + (t.mehr ? `<div class="kvhinweis">… und ${zahlF(t.mehr)} weitere – genauer tippen</div>` : "");
    }

    // Nur Chips und Vorschläge neu zeichnen – das Suchfeld bleibt, wie es ist (Fokus, Tastatur, Schreibmarke)
    _kontoNeuZeigen(chips = true) {
      const r = this.shadowRoot;
      if (chips) {
        const c = r.querySelector("[data-kwahl]");
        if (c) c.innerHTML = this._kontoChipsHtml(this._form?.werte?.konto);
      }
      const v = r.querySelector("[data-kvor]");
      if (v) v.innerHTML = this._kontoVorschlaegeHtml();
    }

    // Kategorie übernehmen (true, wenn sie neu dazukam) und das Suchfeld leeren – ohne Namen nur leeren
    _kontoNehmen(name) {
      const w = this._form?.werte;
      if (!w) return false;
      const n = String(name || "").trim();
      w.konto = Array.isArray(w.konto) ? [...w.konto] : [];
      const neu = !!n && !w.konto.some((k) => kNorm(k) === kNorm(n));
      if (neu) w.konto.push(n);
      w.konto_suche = "";
      this._kontoAktiv = -1;
      const feld = this.shadowRoot.querySelector("[data-ksuche]");
      if (feld) feld.value = "";
      this._kontoNeuZeigen();
      return neu;
    }

    _a_kontoNimm(name) {
      let n = "";
      try {
        n = decodeURIComponent(name || "");
      } catch (_e) {
        return;
      }
      this._kontoNehmen(n);
    }

    _a_kontoWeg(i) {
      const w = this._form?.werte;
      if (!w || !Array.isArray(w.konto)) return;
      w.konto = w.konto.filter((_k, j) => j !== Number(i));
      this._kontoNeuZeigen();
    }

    // Tastatur im Suchfeld: ↓/↑ wählt einen Vorschlag, ↵ übernimmt ihn (ohne Auswahl den ersten)
    _kontoTaste(e) {
      const el = e.target;
      if (!el?.dataset || el.dataset.ksuche === undefined || !this._form || e.isComposing) return;
      const t = this._kontoTreffer();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (!t.liste.length) return;
        e.preventDefault();
        const a = this._kontoAktiv ?? -1;
        this._kontoAktiv = e.key === "ArrowDown" ? Math.min(t.liste.length - 1, a + 1) : Math.max(-1, a - 1);
        this._kontoNeuZeigen(false);
      } else if (e.key === "Enter") {
        e.preventDefault();
        const text = String(this._form.werte.konto_suche || "").trim();
        if (t.liste.length) this._kontoNehmen(t.liste[Math.max(0, this._kontoAktiv ?? -1)] || t.liste[0]);
        else if (text && !this._kontoAlle().length) this._kontoNehmen(text); // ohne Liste: so übernehmen, wie getippt
      }
    }

    // ------------------------------------------------------------------ Einstellungen (Zahnrad)
    _einstHtml() {
      const d = this._d;
      const q = d.stand?.quellen || {};
      const gruppen = this._alleGruppen();
      const regeln = d.regeln || [];
      const quelle = (da, text) => `<div class="klein">${da ? "✓" : "–"} ${text}</div>`;
      return `<div class="einst">
        <h4><ha-icon icon="mdi:calendar-start"></ha-icon>Zählen ab</h4>
        <div class="feld"><label><span>Startdatum (Buchungen und Belege ab diesem Tag)</span><input type="date" data-ab value="${esc(this._abNeu || d.einstellungen?.ab || "")}"></label></div>
        <div class="knoepfe"><button class="k" data-aktion="abSpeichern"><ha-icon icon="mdi:content-save-outline"></ha-icon>Speichern</button></div>
        <h4><ha-icon icon="mdi:folder-multiple-outline"></ha-icon>Gruppen</h4>
        <div class="glist">${gruppen.map((g, i) => `<div class="gz ${g.aus ? "aus" : ""}"><ha-icon icon="${esc(g.icon)}" style="color:${this._gruppeFarbe(g.id)}"></ha-icon><span class="n">${esc(g.name)}${g.aus ? " (ausgeblendet)" : ""}${g.fahrtenbuch ? ` <span class="marke">Fahrtenbuch</span>` : ""}</span>
          <button class="mini" data-aktion="schieben|${esc(g.id)}|${i - 1}" ${i ? "" : "disabled"} title="nach oben" aria-label="nach oben"><ha-icon icon="mdi:arrow-up"></ha-icon></button>
          <button class="mini" data-aktion="schieben|${esc(g.id)}|${i + 1}" ${i < gruppen.length - 1 ? "" : "disabled"} title="nach unten" aria-label="nach unten"><ha-icon icon="mdi:arrow-down"></ha-icon></button>
          <button class="mini" data-aktion="gruppeForm|${esc(g.id)}|einst" title="bearbeiten" aria-label="bearbeiten"><ha-icon icon="mdi:pencil-outline"></ha-icon></button></div>`).join("")}</div>
        ${this._form?.art === "gruppe" && (!this._form.key || this._form.ort === "einst") ? this._gruppeFormHtml() : `<div class="knoepfe"><button class="k" data-aktion="gruppeForm"><ha-icon icon="mdi:plus"></ha-icon>Gruppe</button>${this._personenOhneGruppe().map((n) => `<button class="k" data-aktion="personNeu|${esc(n)}"><ha-icon icon="mdi:account-plus-outline"></ha-icon>${esc(n)}</button>`).join("")}</div>`}
        ${this._standardHtml()}
        <h4><ha-icon icon="mdi:filter-check-outline"></ha-icon>Regeln (${regeln.length})</h4>
        ${regeln.length ? `<div class="glist">${[...regeln].reverse().map((r) => {
          const g = this._gruppe(r.gruppe);
          const ziel = r.aus ? "zählt nicht mit" : `${g ? g.name : "?"}${r.kategorie ? ` · ${this._kat(r.kategorie).name}` : ""}`;
          return `<div class="gz"><span class="n">${esc({ vertrag: "Vertrag", name: "Name", text: "Text" }[r.art] || r.art)} „${esc(r.name || r.wert)}“ → ${esc(ziel)}</span><button class="mini" data-aktion="regelLoeschen|${esc(r.id)}" title="Regel löschen" aria-label="Regel löschen">${this._bestaetigen === `r:${r.id}` ? "löschen?" : `<ha-icon icon="mdi:delete-outline"></ha-icon>`}</button></div>`;
        }).join("")}</div>` : `<div class="klein">Noch keine – Regeln entstehen beim Zuordnen („auch künftig“) und für Verträge im Assistenten.</div>`}
        <h4><ha-icon icon="mdi:database-outline"></ha-icon>Quellen</h4>
        ${quelle(q.assistent?.da && !q.assistent?.alt, `peBs Assistent: ${q.assistent?.alt ? "zu alt (ab 1.45.0)" : q.assistent?.da ? `${zahlF(q.assistent.dokumente || 0)} Belege mit Betrag` : "nicht eingerichtet"}`)}
        ${quelle(q.konto?.da, `peBs Kontoauszüge: ${q.konto?.da ? `${zahlF(q.konto.buchungen || 0)} Buchungen aus ${zahlF(q.konto.kategorien || 0)} passenden Kategorien${q.konto.personen_konten ? ` und ${zahlF(q.konto.personen_konten)} ${q.konto.personen_konten === 1 ? "Konto" : "Konten"} von Personen` : ""}` : "nicht eingerichtet"}`)}
        ${quelle(q.fahrtenbuch?.da, `Fahrtenbuch: ${q.fahrtenbuch?.da ? `${zahlF(q.fahrtenbuch.tankungen || 0)} Tankungen, Daten seit ${datum(q.fahrtenbuch.seit)}` : "nicht eingerichtet"}`)}
        ${quelle(q.einkaeufe?.da && !q.einkaeufe?.alt, `peBs Einkäufe: ${q.einkaeufe?.alt ? "zu alt (ab 1.1.0)" : q.einkaeufe?.da ? `${zahlF(q.einkaeufe.bons || 0)} Kassenzettel mit Artikeln für Personen${ok(q.einkaeufe.gelesen) && q.einkaeufe.gelesen > (q.einkaeufe.bons || 0) ? ` (von ${zahlF(q.einkaeufe.gelesen)} gelesenen)` : ""}` : "nicht eingerichtet"}`)}
        ${this._hilfe("einst", "So funktioniert's", [
          "<b>Zählen ab</b>: Ältere Buchungen und Belege bleiben draußen (Standard: 1. Januar des Vorjahrs).",
          "<b>Gruppen</b>: Fahrzeuge, Haus oder alles andere, wofür du Kosten sammeln willst (z. B. ein Rechtsstreit). Fahrzeuge aus dem Fahrtenbuch bekommen Tankungen bzw. Ladekosten von selbst. <b>Stichwörter</b> (Kennzeichen, Vertragsnummer) ordnen Buchungen und Belege mit diesem Text der Gruppe zu – ein Kennzeichen in jeder Schreibweise („AB-CD 123“ = „AB CD 1 23“). Ausgeblendete Gruppen behalten ihre Zuordnungen.",
          "<b>Kategorien aus dem Konto</b> (neu in 1.4): Im Feld einer Gruppe einen Teil des Namens tippen, z. B. „Park“ – darunter erscheinen die passenden Kategorien aus peBs Kontoauszüge. Antippen übernimmt eine als Chip (✕ nimmt sie wieder heraus), ↵ die erste bzw. die mit ↓/↑ gewählte. Buchungen dieser Kategorien kommen zu der Gruppe, wenn weder du, Claude, eine Regel noch ein Stichwort etwas anderes sagen. „schon bei …“ heißt: Eine andere Gruppe hat die Kategorie auch – dann ist die Zuordnung nicht eindeutig. Namen mit Komma (z. B. „KFZ Finanzierung, Leasing“) gehen jetzt auch.",
          "<b>Wenn die Gruppe nicht erkennbar ist</b> (neu in 1.1): je Kategorie ein Standard, z. B. Parken & Maut → ein Auto. Gilt nur, wenn weder Claude noch Regel, Kennzeichen, Name oder Vertrag etwas sagen. Verträge (Leasing, Versicherung, Kfz-Steuer) haben keinen Standard – sie gehören zu genau einem Fahrzeug. Neu in 1.8: Hier steht jede Kategorie, für die mehrere Gruppen in Frage kommen – bei Parken & Maut auch eine eigene Gruppe der Art „Sonstiges“ (z. B. „Parken & Maut“), bei Steuern & Abgaben das Haus und Gruppen „Sonstiges“.",
          `<b>Personen</b> (neu in 1.3): je Person im Haushalt eine Gruppe – angelegt aus den Personen in Home Assistant, weitere über die Knöpfe mit dem Namen neben „+ Gruppe“. Dorthin kommen die Belege, die der peBs Assistent dieser Person zuordnet (dort im Dokument unter „Für“ änderbar), die Buchungen ihrer eigenen Konten (Kreditkarte, PayPal …) – beides nur mit Kategorien für Personen – und (neu in 1.7) die Artikel, die laut peBs Einkäufe für sie sind. Kategorien für Personen: ${esc(this._personKategorien().map((k) => k.name).join(", "))}. An eine Person adressierte Haushaltsrechnungen (Strom, Versicherung des Hauses …) zählen nicht bei ihr, Gemeinschaftskonten auch nicht. Welche Konten und welche Kategorien von dort zählen, stellst du bei der Gruppe ein (Stift); eine einzelne Buchung nimmst du mit „Zählt nicht mit“ heraus.`,
          "<b>Regeln</b> entstehen, wenn du „auch künftig“ ankreuzt oder im Assistenten einen Vertrag zuordnest; sie gelten für alle passenden Posten, auch rückwirkend. Löschen nimmt die Zuordnung zurück.",
        ])}
      </div>`;
    }

    /* Wohin eine Kategorie geht, wenn die Gruppe nicht erkennbar ist – nur, wo mehrere Gruppen in Frage kommen (z. B. zwei
       Autos). Ab 1.8.0 wie die Integration über alle Arten der Kategorie (_kandidaten): bei Parken & Maut also auch eine
       Gruppe „Sonstiges“, bei Steuern & Abgaben Haus und Gruppen „Sonstiges“. Personen nie – dorthin kommt nur, was Beleg
       oder Konto der Person sagen. */
    _standardHtml() {
      const d = this._d;
      const std = d.einstellungen?.standard || {};
      const zeilen = (d.kategorien || []).filter((k) => k.standard).map((k) => {
        const wahl = this._kandidaten(k);
        if (wahl.length < 2) return "";
        return `<label class="stdz"><span><ha-icon icon="${esc(k.icon)}"></ha-icon>${esc(k.name)}</span><select data-pebs-az data-std="${esc(k.id)}"><option value="">selbst entscheiden</option>${wahl.map((g) => `<option value="${esc(g.id)}" ${std[k.id] === g.id ? "selected" : ""}>${esc(g.name)}</option>`).join("")}</select></label>`;
      }).join("");
      if (!zeilen) return "";
      const n = Object.keys(std).length;
      return `<h4><ha-icon icon="mdi:swap-horizontal"></ha-icon>Wenn die Gruppe nicht erkennbar ist${n ? ` (${n})` : ""}</h4>
        <div class="klein">Parkhaus, Waschanlage, Automobilclub … gehören oft zu keinem bestimmten Auto. Hier legst du fest, wohin so etwas geht – sonst fragt der Assistent unter „Zu entscheiden“. Parken & Maut kann auch in eine eigene Gruppe der Art „Sonstiges“. Kennzeichen, Regeln und Claudes Zuordnung gehen immer vor.</div>
        <details class="stdliste" ${n || this._stdOffen ? "open" : ""}><summary>Kategorien</summary><div class="stdgitter">${zeilen}</div></details>`;
    }

    async _standardSetzen(kat, gid, el) {
      try {
        const r = await this._dienst("einstellungen", { standard: { [kat]: gid } });
        if (r?.ok === false) throw new Error(r.fehler || "Nicht gespeichert.");
        this._stdOffen = true;
        this._meldungSpaeter = String(r?.text || "Gespeichert.").trim(); // nach dem Neuzeichnen zeigen
        await this._laden?.();
      } catch (err) {
        if (el) el.value = this._d?.einstellungen?.standard?.[kat] || "";
        this._meldung?.(`Nicht gespeichert: ${err?.message || err}`, true);
      }
    }

    // ------------------------------------------------------------------ Erklärungen
    /* Kleines Fragezeichen am Abschnitt (ab 1.23.0, Wunsch des Nutzers vom 31.12.2026, gleich in allen peBs-Karten mit
       Abschnitts-Erklärungen): Die Erklärung eines einzelnen Abschnitts steht nicht oben hinter dem großen Fragezeichen,
       sondern hinter einem kleinen grünen Fragezeichen rechts in der Überschrift des Abschnitts. Liefert { knopf, text }:
       knopf gehört in die Überschrift, text direkt darunter. Tippen öffnet und schließt ohne Neuzeichnen; was offen ist,
       bleibt beim Neuzeichnen offen (_hkOffen). */
    _hilfeK(key, titel, punkte, nachsatz = "") {
      const liste = (punkte || []).filter(Boolean);
      if (!liste.length && !nachsatz) return { knopf: "", text: "" };
      if (!this._hkOffen) {
        this._hkOffen = new Set();
        (this.shadowRoot || this).addEventListener("click", (ev) => {
          const b = ev.target && ev.target.closest ? ev.target.closest("[data-hk]") : null;
          if (!b) return;
          ev.preventDefault();
          ev.stopPropagation();
          const k = b.dataset.hk, auf = !this._hkOffen.has(k), wurzel = this.shadowRoot || this;
          if (auf) this._hkOffen.add(k); else this._hkOffen.delete(k);
          wurzel.querySelectorAll(".hk-knopf").forEach((x) => {
            if (x.dataset.hk !== k) return;
            x.classList.toggle("an", auf);
            x.setAttribute("aria-expanded", String(auf));
            const i = x.querySelector("ha-icon");
            if (i) i.setAttribute("icon", auf ? "mdi:help-circle" : "mdi:help-circle-outline");
          });
          wurzel.querySelectorAll(".hk-text").forEach((x) => { if (x.dataset.hkText === k) x.hidden = !auf; });
        }, true);
      }
      const auf = this._hkOffen.has(String(key));
      const k = String(key).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
      const knopf = `<button type="button" class="hk-knopf${auf ? " an" : ""}" data-hk="${k}" aria-expanded="${auf}" aria-label="Erklärung: ${titel}" title="Erklärung: ${titel}"><ha-icon icon="${auf ? "mdi:help-circle" : "mdi:help-circle-outline"}"></ha-icon></button>`;
      const text = `<div class="hk-text" data-hk-text="${k}"${auf ? "" : " hidden"}><div class="hk-inhalt"><ul>${liste.map((p) => `<li>${p}</li>`).join("")}</ul>${nachsatz ? `<p>${nachsatz}</p>` : ""}</div><button type="button" class="hk-zu" data-hk="${k}"><ha-icon icon="mdi:chevron-up"></ha-icon>Zuklappen</button></div>`;
      return { knopf, text };
    }

    _hilfe(key, titel, punkte, nachsatz = "") {
      if (!this._hilfeOffen) {
        this._hilfeOffen = new Set();
        const wurzel = this.shadowRoot || this;
        wurzel.addEventListener("click", (ev) => {
          const el = ev.target.closest?.("summary")?.parentElement;
          if (el?.dataset?.hilfe) { if (el.open) this._hilfeOffen.delete(el.dataset.hilfe); else this._hilfeOffen.add(el.dataset.hilfe); }
        }, true);
        wurzel.addEventListener("toggle", (ev) => {
          const el = ev.target;
          if (el?.dataset?.hilfe) { if (el.open) this._hilfeOffen.add(el.dataset.hilfe); else this._hilfeOffen.delete(el.dataset.hilfe); }
        }, true);
      }
      const html = `<details class="pebs-hilfe" data-hilfe="${key}"${this._hilfeOffen.has(key) ? " open" : ""}><summary><ha-icon icon="mdi:help-circle-outline"></ha-icon><span>${titel}</span><ha-icon class="pebs-hilfe-pfeil" icon="mdi:chevron-down"></ha-icon></summary><div class="pebs-hilfe-text"><ul>${punkte.filter(Boolean).map((p) => `<li>${p}</li>`).join("")}</ul>${nachsatz ? `<p>${nachsatz}</p>` : ""}</div></details>`;
      if (this._plTeile) { this._plTeile.push([String(key), html]); return ""; } // ab 1.22.0: hinter das Fragezeichen
      return html;
    }

    _hilfeAllgemein() {
      return this._hilfe("allgemein", "Wichtig zu wissen", [
        "<b>Einstellungen in Feldern (neu in 1.24):</b> Überschrift, Startansicht und welche Gruppen diese Karte zeigt, änderst du so: Dashboard bearbeiten (Stift oben rechts), dann bei der Karte „Bearbeiten“. Alles steht dort in Feldern, ohne Code.",
        "<b>Kleines Fragezeichen am Abschnitt (neu in 1.23):</b> Die Erklärung zu einem einzelnen Abschnitt steht jetzt direkt dort – hinter dem kleinen grünen <b>Fragezeichen</b> rechts in seiner Überschrift (unter „Ohne Gruppe“: „Mehrere auf einmal zuordnen“). Tippen öffnet sie grün umrandet direkt darunter, ein zweiter Tipp oder „Zuklappen“ schließt sie. Das große Fragezeichen über der Karte erklärt weiter die Karte als Ganzes.",
        "<b>Fragezeichen und Zahnrad (neu in 1.22):</b> Alle Erklärungen stehen jetzt hinter dem <b>Fragezeichen</b> rechts über der Karte – immer nur die zu dem, was gerade offen ist, und darunter „Allgemein“. Das <b>Zahnrad</b> daneben öffnet die Einstellungen; dort stehen auch die Schalter „Im Menü mitzählen“. Nur die beiden Zeichen öffnen. Der Bereich geht direkt darunter auf (Erklärungen grün, Einstellungen blau umrandet) und lässt sich oben und unten über die Zeile mit dem Pfeil schließen.",
        "<b>Auf- und Zuklappen (neu in 1.22):</b> Jede aufklappbare Zeile zeigt rechts einen Doppelpfeil und reagiert auf ganzer Breite. Ist sie offen, steht an ihrem Ende die Zeile „Zuklappen“; ein Tipp auf die offene Überschrift schließt sie ebenfalls. Neu in 1.22.1: Aufklappbare Zeilen sind hinterlegt (zugeklappt grau, offen hellgrün bzw. in den Einstellungen hellblau) und schmaler, in den Einstellungen gibt es keine Trennlinien und Leerräume mehr vor den Überschriften, und die Versionsnummer steht rechts in der Kopfzeile neben dem Pfeil.",
        "<b>Gesamtkosten je Fahrzeug (neu in 1.15):</b> Bei jedem Auto stehen die Gesamtkosten – eigene Kosten, Tanken bzw. Laden und der Anteil an den gemeinsamen Autokosten (Maut, Parken, Automobilclub …), aufgeteilt zu gleichen Teilen. Die Knöpfe „Tanken & Laden“ und „Anteil Allgemeinkosten“ rechnen beides mit oder nicht. Welche Gruppen aufgeteilt werden, legst du mit „Gruppe bearbeiten“ fest (Haken „Gemeinsame Autokosten“); die Posten bleiben in ihrer Gruppe und zählen in der Summe oben nur einmal. Unter „Ohne eigene Kosten“ stehen die Bereiche, in denen noch etwas kommen kann (TÜV, Werkstatt, Leasing-Rückgabe …). „Bezahlung“ in „Gruppe bearbeiten“ sagt, ob das Auto geleast, finanziert oder komplett bezahlt ist. Der Wertverlust eines eigenen Autos ist keine Ausgabe und fehlt deshalb – beim Leasing steckt er in der Rate.",
        "<b>Beiträge nach Zeitraum (neu in 1.17):</b> Bei den Gesamtkosten der Fahrzeuge zählen Versicherung, Kfz-Steuer und Automobilclub für die Monate, für die sie gelten – nicht an dem Tag, an dem bezahlt wurde. Der Zeitraum kommt aus dem Buchungstext, aus dem Abstand der Zahlungen (z. B. halbjährlich) oder vom Beleg. Gilt ein Beitrag über den Jahreswechsel, steht er in beiden Jahren mit „davon 2026: …“. „Ausgaben“ ganz oben zählt weiter nach dem Datum, deshalb können die Summen voneinander abweichen.",
        "<b>Fragen an Claude als orange Zahl (neu in 1.14):</b> Hast du über „Claude fragen“ etwas gefragt, steht eine orange Zahl mit Sprechblase am Posten, an seiner Gruppe und an „Gruppen“ bzw. „Kategorien“ (wo du gefragt hast) – genauso links im Menü und oben am Tab. Sie zählt vom Absenden, bis du die Antwort gesehen hast (Posten aufklappen). Grau ist sie, wenn „Fragen an Claude“ im Balken über der Karte nicht mitzählt.",
        "<b>Zuletzt aktualisiert (neu in 1.13):</b> Beim ⟳ steht immer mit Datum und Uhrzeit, wann die Daten zuletzt geholt wurden. Drückst du darauf, dreht es sich, bis es fertig ist – danach steht dort die neue Zeit.",
        "<b>Im peBs Assistenten korrigieren</b> (neu in 1.12): Dort steht unter jedem Dokument „Verarbeitet und weitergeleitet an“. „Zählt nicht zu den Kosten“ nimmt einen Beleg heraus, „Andere Gruppe“ ordnet ihn um; Belege ohne Gruppe lassen sich dort aufnehmen. Rückgängig geht an derselben Stelle.",
        "<b>Nach einem Neustart (neu in 1.11.3):</b> Neu eingelesen wird erst, wenn Home Assistant fertig gestartet ist – ein paar Minuten danach ist alles aktuell. So hält das Einlesen den Start nicht auf.",
        "<b>Dazu in anderen Integrationen (peBs-Verbund, neu in 1.11):</b> Unter jedem aufgeklappten Posten steht zugeklappt, was die anderen peBs-Integrationen dazu wissen – die Buchung samt Verwendungszweck und Hinweisen in peBs Kontoauszüge, den Beleg im peBs Assistenten, den Kassenzettel in peBs Einkäufe, den Vertrag in peBs Versicherungen & Verträge, Claude-Fragen und Aufgaben dazu; „Öffnen“ springt hin. Auch unter „Kosten zuordnen“ im Assistenten steht die Zeile. Umgekehrt zeigen die anderen bei einer Buchung, einem Beleg oder Vertrag „Kosten: Gruppe · Kategorie“ (oder „noch ohne Gruppe“) mit Sprung hierher. Die Kostenaufstellung liest dafür nur.",
        "<b>Claude antworten (neu in 1.10):</b> Hast du Claude über „Claude fragen“ zu einem Eintrag gefragt, steht unter der letzten Antwort <b>Antworten</b>. Das Feld öffnet sich genau dort; deine Antwort geht als weitere Frage zum selben Eintrag, und Claude sieht dazu seine Antwort davor.",
        "Hier stehen alle Ausgaben je <b>Gruppe</b> (Fahrzeug, Haus …) und <b>Kategorie</b> (Benzin, Laden, Leasing, Versicherung, Kfz-Steuer, Werkstatt, Reifen, TÜV, Handwerker …) – mit Summen, Ø pro Monat und Jahr und bei Fahrzeugen den Kosten je 100 km.",
        "<b>Woher:</b> Belege aus dem peBs Assistent (Rechnungen), Buchungen aus peBs Kontoauszüge, Tankungen und Ladekosten aus dem Fahrtenbuch – dazu eigene Einträge. Die Kostenaufstellung liest nur, sie ändert dort nichts.",
        "<b>Einmal gezählt:</b> Rechnung und Abbuchung derselben Zahlung sind ein Posten (Zahlungsabgleich des Assistenten; sonst gleicher Betrag, höchstens 14 Tage auseinander, ähnlicher Name). Tank- und Ladebuchungen zählen, seit es das Fahrtenbuch gibt, nur dort; davor kommen sie aus dem Konto (Tanken zum Verbrenner, Laden zum E-Auto). Ein Kassenzettel und seine Kartenzahlung sind ebenfalls ein Posten – auch wenn peBs Kontoauszüge die Zahlung nach den Kategorien der Artikel aufgeteilt hat.",
        "<b>Zuordnung:</b> Claude ordnet neue Belege bei der Auswertung im Assistenten zu. Dazu Regeln, Stichwörter der Gruppen (auch Kennzeichen), der Name der Gruppe im Vertrag („Leasing XY“), die Kategorie im Konto und der Standard je Kategorie. Was typisch für eine Gruppe ist, aber unklar bleibt (z. B. Parken bei zwei Autos), steht im Assistenten unter „Zu entscheiden“ – Zahlungen eines Vertrags oder Empfängers zusammen, mit einem Knopf je passender Gruppe (Fahrzeuge, bei Parken auch eine Gruppe „Sonstiges“).",
        "<b>Details zum Zuordnen</b> (neu in 1.2): Im Assistenten zeigt jeder Eintrag unter „Kosten zuordnen“ seine Zahlungen einzeln – Datum, Betrag, ganzer Verwendungszweck, Konto, Kategorie, Vertrag, gekaufte Artikel – mit Knöpfen je Zahlung (nur diese) und „In den Kontoauszügen ansehen“. „Alle → …“ ordnet alle Zahlungen des Eintrags zu. Hier in der Karte stehen dieselben Angaben in den Details eines Postens.",
        "<b>Kennzeichen lernen</b> (neu in 1.1): Steht in einer Zahlung genau ein Kennzeichen (Kfz-Versicherung, Kfz-Steuer), merkt sich die Gruppe es beim Zuordnen – alle anderen Zahlungen damit kommen dann von selbst richtig.",
        "<b>Schreiben zu Verträgen</b> (Beitragsrechnung, Bescheid), deren Zahlungen als Abbuchungen kommen, zählen nicht doppelt: Sie stehen ohne Betrag unter „Was gemacht wurde“.",
        "<b>Antippen</b>: Gruppe → Kategorien → Posten mit Quelle, Zuordnung, Notiz, Links zum Beleg und zu den Kontoauszügen. „Zuordnung ändern“ geht immer; „auch künftig“ macht eine Regel daraus. „Zählt nicht mit“ nimmt einen Posten heraus.",
        "<b>Mehrere auf einmal</b> (neu in 1.5): Vor jedem Posten steht ein Haken, über jeder Liste „Alle markieren“. In „Ohne Gruppe“ und „Zählt nicht mit“ gibt es dazu eine eigene Suche – tippen, „Alle markieren“, und unten in der mitlaufenden Leiste Gruppe wählen und zuordnen (auch „Zählt nicht mit“ für alle). Mehr dazu in „Ohne Gruppe“ unter „So geht's“.",
        "<b>Erledigt notieren</b> (in jeder Gruppe): Einträge ohne Betrag, etwa „Radmuttern nachgezogen“ mit km-Stand. Erledigte Aufgaben aus Belegen stehen dort von selbst.",
        "<b>Kassenzettel</b> (neu in 1.7): Artikel, die laut peBs Einkäufe für eine bestimmte Person sind, zählen in deren Gruppe – je Kassenzettel und Kategorie ein Posten mit allen Artikeln (Drogerie & Friseur, Kleidung & Schuhe, Lebensmittel & Getränke …). Was für die Familie ist, bleibt draußen. Steht derselbe Kassenzettel hier schon als Beleg oder Buchung, zählt der nur noch ohne diese Artikel („ohne … Artikel für …“ in den Details); gehen alle Artikel an Personen, verschwindet er ganz. Ordnet der Assistent den Beleg selbst einer Person zu, zählen bei ihr nur die Artikel, die laut Kassenzettel für sie sind – der Rest ist für alle (von dir zugeordnet bleibt er bei ihr). Für wen ein Artikel ist, änderst du in peBs Einkäufe („Kassenzettel ansehen“) – hier geht „Zuordnung ändern“ oder „Zählt nicht mit“ wie bei jedem Posten.",
        "<b>Parken in einer eigenen Gruppe</b> (neu in 1.8): Eine Gruppe der Art „Sonstiges“ kann alles Parken sammeln. Was du ihr zuordnest, hat dort die Kategorie „Parken & Maut“ statt „Sonstiges“, und bei Parkzahlungen steht sie neben den Autos zur Wahl. Soll alles Parken ohne erkennbares Auto von selbst dorthin, wähle sie beim Zahnrad unter „Wenn die Gruppe nicht erkennbar ist“ bei „Parken & Maut“ – oder setze beim Zuordnen den Haken „Alles in „Parken & Maut“ … künftig zu …“. Ein Kennzeichen in der Zahlung, eine Regel oder Claude gehen weiter vor. Gibt es nur ein Auto, geht Parken nicht mehr von selbst dorthin, sondern wird gefragt, bis ein Standard gesetzt ist.",
        "<b>Datei beim Zuordnen (neu in 1.9):</b> Unter „Zu entscheiden“ im peBs Assistenten („Kosten zuordnen“) zeigt „Dokument anzeigen“ den Beleg einer Zahlung gleich im Eintrag – bei mehreren Zahlungen je Zahlung in den Details. Das ist der Beleg selbst, der Kassenzettel, der Tankbeleg aus dem Fahrtenbuch oder die Rechnung, die der Assistent an die Buchung gehängt hat. Hat eine Zahlung keinen, sucht „Beleg suchen“ (ab Assistent 1.53) in Paperless nach dem Betrag und Nummern aus dem Buchungstext.",
        "<b>Auswahllisten von A bis Z (neu in 1.21):</b> Auswahllisten mit Namen – zum Beispiel Personen, Kategorien, Konten oder Gruppen – sind alphabetisch sortiert, ebenso die Vorschläge, die beim Tippen in einem Feld erscheinen. Umlaute stehen bei ihrem Grundbuchstaben (Ä bei A), Groß- und Kleinschreibung spielt keine Rolle. Einträge wie „alle“, „automatisch“ oder „bitte wählen“ bleiben oben, ein Eintrag zum Neuanlegen bleibt unten. Listen mit eigener Reihenfolge – Zeiträume, Jahre, Sortierung, Zustand, Einheiten – bleiben, wie sie sind.",
        "<b>✕ zum Leeren:</b> Steht in einem Such- oder Eingabefeld etwas, zeigt es rechts ein ✕ – in Suchfeldern immer, in den anderen Feldern, während du darin schreibst (am Rechner auch beim Darüberfahren). Ein Tipp darauf leert das Feld; ein Suchfeld leert sich, ohne dass die Tastatur aufgeht. Strg+Z holt den Text gleich danach zurück. Datum und Uhrzeit haben kein ✕.",
        "<b>Ansicht bleibt stehen (neu in 1.6):</b> Was du antippst, bleibt an seiner Stelle auf dem Bildschirm – auch wenn die Karte neu zeichnet oder kurz lädt. Verschwindet es (etwa weil es erledigt ist), rückt das Nächste an seinen Platz. Aufgeklapptes rollt nur so weit ins Bild, dass sein Anfang zu sehen ist – nie mehr von selbst ganz nach oben. Sobald du selbst rollst, hält die Karte nichts mehr fest.",
      ]);
    }

    // ------------------------------------------------------------------ Diagramme (nach dem Aufbau, wenn die Breite bekannt ist)
    _zeichnen() {
      const d = this._d;
      if (!d) return;
      const monate = this._monateZeitraum();
      const labels = monate.map((m) => monatK(m));
      const tipLabels = monate.map((m) => monatL(m));
      const breite = (el) => Math.max(260, el.clientWidth || this.clientWidth - 40);
      const gesamt = this.shadowRoot.querySelector('.chart[data-chart="gesamt"]');
      if (gesamt) {
        const reihen = this._gruppen().map((g) => {
          const r = this._monatsreihe(g.id, this._verteilt);
          return { name: g.name, farbe: this._gruppeFarbe(g.id), werte: monate.map((m) => Object.values(r[m] || {}).reduce((a, b) => a + b, 0)) };
        }).filter((r) => r.werte.some((v) => Math.abs(v) > 0.004));
        gesamt.innerHTML = saeulen({ breite: breite(gesamt), hoehe: 190, labels, tipLabels, reihen, titel: "Ausgaben je Monat und Gruppe" });
      }
      for (const el of this.shadowRoot.querySelectorAll('.chart[data-chart^="g:"]')) {
        const gid = el.dataset.chart.slice(2);
        const voll = (d.statistik?.aufteilung?.fahrzeuge || []).includes(gid);
        const r = voll ? this._vollReihe(gid, true) : this._monatsreihe(gid, this._verteilt);
        const farbe = this._katFarben(gid);
        const kats = [...new Set(monate.flatMap((m) => Object.keys(r[m] || {})))];
        const reihe = (d.kategorien || []).map((k) => k.id).filter((k) => kats.includes(k));
        const reihen = reihe.map((k) => ({ name: this._kat(k).name, farbe: farbe(k), werte: monate.map((m) => (r[m] || {})[k] || 0) }));
        if (kats.includes("_anteil")) reihen.push({ name: "Anteil Allgemeinkosten", farbe: this._anteilFarbe(), werte: monate.map((m) => (r[m] || {})._anteil || 0) });
        el.innerHTML = saeulen({ breite: breite(el), hoehe: 170, labels, tipLabels, reihen, titel: `Ausgaben je Monat – ${this._gruppe(gid)?.name || ""}` });
      }
    }

    // ------------------------------------------------------------------ Aktionen (data-aktion="name|wert|extra")
    _a_jahr(j) {
      this._jahr = j;
      this._darstellen();
    }

    _a_ansicht(a) {
      this._ansicht = a;
      this._darstellen();
    }

    async _a_vollkosten(k, _x, knopf) {
      return this._speichern(knopf, "einstellungen", { vollkosten: { [k]: !this._vk()[k] } });
    }

    _a_tab100(an) {
      this._tab100 = !!an;
      this._darstellen();
    }

    // km-Stand nachtragen: Eintrag ohne Betrag in der Chronik des Fahrzeugs
    // Angaben für die Prognose im Formular der Gruppe: Zahlen und Tage in deutscher Schreibweise (ab 1.20.0)
    _prognoseFelder(g) {
      const z = (x) => (typeof x === "number" ? zahlF(x, Number.isInteger(x) ? 0 : 2) : x || "");
      const t = (x) => (/^\d{4}-\d\d-\d\d$/.test(x || "") ? datum(x) : x || "");
      const rest = g.restwerte?.length ? g.restwerte[g.restwerte.length - 1][1] : "";
      return { gesamt_eur: z(g.gesamt_eur), gesamt_km: z(g.gesamt_km), gesamt_von: t(g.gesamt_von), gesamt_bis: t(g.gesamt_bis), restwert: z(rest) };
    }

    _a_kmEintrag(gid) {
      this._form = { art: "eintrag", key: "", inGruppe: gid, werte: { datum: heute(), gruppe: gid, kategorie: "sonstiges", was: "km-Stand abgelesen", betrag: "", km: "", notiz: "", jahr: false, chronik: true } };
      this._offen.add(`g:${gid}`);
      this._scrollZu = `eintragForm:${gid}`;
      this._darstellen();
    }

    _a_zuGruppe(gid) {
      this._offen.add(`g:${gid}`);
      this._scrollZu = `g:${gid}`;
      this._scrollOben = false;
      this._darstellen();
    }

    _a_verteilt() {
      this._verteilt = !this._verteilt;
      this._darstellen();
    }

    _a_auf(key) {
      if (this._offen.has(key)) this._offen.delete(key);
      else this._offen.add(key);
      if (key.startsWith("p:") && this._markiert && key !== `p:${this._markiert}`) this._markiert = "";
      this._darstellen();
    }

    _a_einst() {
      this._einst = !this._einst;
      this._darstellen();
    }

    _a_ohneZeigen() {
      this._offen.add("ohne");
      this._scrollZu = "ohne";
      this._scrollOben = false;
      this._darstellen();
    }

    _a_zeige(key) {
      this._offen.add(`p:${key}`);
      this._darstellen();
    }

    async _a_aktualisieren(_w, _x, knopf) {
      return PebsAktualisieren.anbinden(this.shadowRoot).aktualisieren(knopf, async () => {
        try {
          const r = await this._dienst("aktualisieren");
          await this._laden();
          if (r && r.ok === false) return r.fehler || "nicht aktualisiert";
          return true;
        } catch (e) {
          return String(e.message || e);
        }
      });
    }

    async _a_zumAssistenten() {
      const ok1 = await window.pebsAssistent?.oeffnen?.(this._hass, { ansicht: "entscheiden", ziel: DOMAIN, gruppe: "zuordnen",
        titel: "Kosten zuordnen", zurueckText: "Zurück zur Kostenaufstellung", herkunft: HERKUNFT });
      if (!ok1) this._a_ohneZeigen();
    }

    async _a_beleg(dok) {
      const ok1 = await window.pebsAssistent?.oeffnen?.(this._hass, { ansicht: "dokument", dokument: dok, zurueckText: "Zurück zur Kostenaufstellung", herkunft: HERKUNFT });
      if (!ok1) this._meldung("Der peBs Assistent ist auf keinem Dashboard zu finden.", true);
    }

    async _a_einkauf(bon) {
      const ok1 = await window.pebsEinkaeufe?.oeffnen?.(this._hass, { bon });
      if (!ok1) this._meldung("Die Karte von peBs Einkäufe ist auf keinem Dashboard zu finden.", true);
    }

    async _orte() {
      if (this._orteCache && Date.now() - this._orteCache.zeit < 5 * 60000) return this._orteCache.wert;
      const wert = await this._hass.callWS({ type: `${DOMAIN}/ort` });
      this._orteCache = { zeit: Date.now(), wert };
      return wert;
    }

    async _a_konto(key) {
      const p = (this._d.posten || []).find((x) => x.key === key);
      let ort;
      try { ort = await this._orte(); } catch (_e) { ort = null; }
      const pfad = ort?.konto?.pfad;
      if (!p || !pfadOk(pfad)) {
        this._meldung("Die Karte von peBs Kontoauszüge ist auf keinem Dashboard zu finden.", true);
        return;
      }
      const suche = (p.name || p.titel || "").split(/\s+/).slice(0, 3).join(" ");
      navigieren(`${pfad}?pebs_suche=${encodeURIComponent(suche)}`);
    }

    async _a_fahrtenbuch() {
      let ort;
      try { ort = await this._orte(); } catch (_e) { ort = null; }
      if (pfadOk(ort?.fahrtenbuch?.pfad)) navigieren(ort.fahrtenbuch.pfad);
      else this._meldung("Die Karte des Fahrtenbuchs ist auf keinem Dashboard zu finden.", true);
    }

    _a_formZu() {
      this._form = null;
      this._bestaetigen = "";
      this._darstellen();
    }

    _a_zuordnenForm(key) {
      const p = (this._d.posten || []).find((x) => x.key === key);
      if (!p) return;
      const v = p.vorschlag || {};
      this._form = { art: "zuordnen", key, werte: { gruppe: p.gruppe || v.gruppe || "", kategorie: p.status === "zugeordnet" ? p.kategorie : v.kategorie || "" } };
      this._offen.add(`p:${key}`);
      this._darstellen();
    }

    _a_notizForm(key) {
      const p = (this._d.posten || []).find((x) => x.key === key);
      this._form = { art: "notiz", key, werte: { text: p?.notiz || "" } };
      this._offen.add(`p:${key}`);
      this._darstellen();
    }

    _a_eintragNeu(gid, art) {
      const g = gid ? this._gruppe(gid) : this._gruppen()[0];
      this._form = { art: "eintrag", key: "", inGruppe: gid || "", werte: { datum: heute(), gruppe: g?.id || "", kategorie: art === "chronik" ? "" : "", chronik: art === "chronik" } };
      if (gid) this._offen.add(`g:${gid}`);
      this._darstellen();
    }

    _a_eintragForm(key) {
      const p = (this._d.posten || []).find((x) => x.key === key);
      if (!p) return;
      this._form = { art: "eintrag", key, werte: { datum: p.datum, gruppe: p.gruppe || "", kategorie: p.kategorie || "", was: p.titel,
        betrag: p.betrag !== null && p.betrag !== undefined ? String(p.betrag).replace(".", ",") : "", km: p.km ?? "", notiz: p.notiz || "", jahr: !!p.jahr } };
      this._offen.add(`p:${key}`);
      this._darstellen();
    }

    _a_gruppeForm(gid, ort) {
      const g = gid ? this._gruppe(gid) : null;
      const pk = this._personKategorien(true).map((k) => k.id);
      this._form = { art: "gruppe", key: gid || "", ort: ort || (gid ? "gruppe" : "einst"), werte: g ? { name: g.name, art: g.art, icon: g.icon, fahrtenbuch: g.fahrtenbuch || "",
        stichwoerter: (g.stichwoerter || []).join(", "), konto: [...(g.konto || [])], konto_suche: "", notiz: g.notiz || "", aus: !!g.aus,
        km_sensor: g.km_sensor || "", ...this._prognoseFelder(g), finanzierung: g.finanzierung || "", aufteilen: !!g.aufteilen,
        person: g.person || g.name, konten_auto: g.konten_auto !== false, konten: [...(g.konten_auto === false ? g.konten || [] : g.konten_aktiv || [])],
        konto_kategorien: Array.isArray(g.konto_kategorien) ? [...g.konto_kategorien] : pk }
        : { name: "", art: "fahrzeug", icon: "", fahrtenbuch: "", stichwoerter: "", konto: [], konto_suche: "", notiz: "", person: "", konten_auto: true, konten: [], konto_kategorien: pk } };
      this._kontoAktiv = -1;
      if (!gid || ort === "einst") this._einst = true;
      this._darstellen();
    }

    // Speichern über einen Dienst: Knopf blinkt, danach ✓ oder ✗ mit Grund
    async _speichern(knopf, dienst, daten, danach) {
      return this._sp.speichern(knopf, async () => {
        let r;
        try {
          r = await this._dienst(dienst, daten);
        } catch (e) {
          return String(e.message || e);
        }
        if (r && r.ok === false) return r.fehler || "Nicht gespeichert.";
        if (danach) danach(r);
        if (r?.text) this._meldungSpaeter = String(r.text).trim(); // nach dem Neuzeichnen zeigen, sonst ist sie gleich weg
        await this._laden();
        return true;
      });
    }

    async _a_zuordnenSpeichern(key, _x, knopf) {
      const w = this._form?.werte || {};
      if (!w.gruppe) return this._sp.speichern(knopf, async () => "Bitte eine Gruppe wählen.");
      const p = (this._d.posten || []).find((x) => x.key === key) || {};
      const regel = w.regel_vertrag ? "vertrag" : w.regel_name ? "name" : "";
      const extra = { ...(w.kennzeichen !== false && this._neuesKennzeichen(p) ? { kennzeichen: true } : {}), ...(w.standard ? { standard: true } : {}) };
      return this._speichern(knopf, "zuordnen", { key, gruppe: w.gruppe, kategorie: w.kategorie || "", ...(regel ? { regel } : {}), ...extra }, () => {
        this._form = null;
        this._offen.add(`g:${w.gruppe}`);
        if (p.status === "offen") this._markiert = key;
      });
    }

    async _a_notizSpeichern(key, _x, knopf) {
      return this._speichern(knopf, "notiz", { key, text: this._form?.werte?.text || "" }, () => { this._form = null; });
    }

    async _a_aus(key, _x, knopf) {
      return this._speichern(knopf, "zuordnen", { key, aus: true });
    }

    async _a_zurueck(key, _x, knopf) {
      return this._speichern(knopf, "zuordnen", { key, zurueck: true });
    }

    // ------------------------------------------------------------------ Mehrere auf einmal (ab 1.5.0)
    _a_wahl(key) {
      if (this._wahl.has(key)) this._wahl.delete(key);
      else this._wahl.add(key);
      this._wahlFertig = null;
      this._darstellen();
    }

    // „Alle markieren“ einer Liste: alle zu sehenden markieren – sind schon alle markiert, die Markierung aufheben
    _a_wahlAlle(id) {
      const keys = this._listen[id] || [];
      if (!keys.length) return;
      const alle = keys.every((k) => this._wahl.has(k));
      for (const k of keys) {
        if (alle) this._wahl.delete(k);
        else this._wahl.add(k);
      }
      this._wahlFertig = null;
      this._darstellen();
    }

    _a_wahlLeeren() {
      this._wahl.clear();
      this._darstellen();
    }

    _a_wahlFertigWeg() {
      this._wahlFertig = null;
      this.shadowRoot.querySelector(".wahl-unten.fertig")?.remove();
    }

    // Nach dem Speichern: Haken weg, Leiste zeigt kurz, was passiert ist (dort schaut man gerade hin)
    _wahlErledigt(keys, r) {
      this._wahl.clear();
      this._wahlWerte = { gruppe: "", kategorie: "" };
      if (this._form && keys.includes(this._form.key)) this._form = null;
      const bis = Date.now() + 6000;
      this._wahlFertig = { text: String(r?.text || "Gespeichert.").trim(), bis };
      clearTimeout(this._fertigTimer);
      this._fertigTimer = setTimeout(() => {
        if (this._wahlFertig?.bis === bis) this._a_wahlFertigWeg();
      }, 6100);
    }

    async _a_wahlZuordnen(_w, _x, knopf) {
      const liste = this._wahlPosten();
      if (!liste.length) return null;
      const w = this._wahlWerte;
      if (!this._gruppe(w.gruppe)) return this._sp.speichern(knopf, async () => "Bitte eine Gruppe wählen.");
      const o = this._wahlOptionen(liste, w);
      const regel = o.vertrag && w.regel_vertrag ? "vertrag" : o.name && w.regel_name ? "name" : "";
      const keys = liste.map((p) => p.key);
      const daten = { keys, gruppe: w.gruppe, kategorie: w.kategorie || "", ...(regel ? { regel } : {}),
        ...(o.kz && w.kennzeichen !== false ? { kennzeichen: true } : {}), ...(o.standard && w.standard ? { standard: true } : {}) };
      return this._speichern(knopf, "zuordnen", daten, (r) => this._wahlErledigt(keys, r));
    }

    async _a_wahlAus(_w, _x, knopf) {
      const keys = this._wahlPosten().filter((p) => p.status !== "aus").map((p) => p.key);
      if (!keys.length) return null;
      return this._speichern(knopf, "zuordnen", { keys, aus: true }, (r) => this._wahlErledigt(keys, r));
    }

    // art „aus“: von dir Ausgeschlossene wieder mitzählen; „zu“: von dir Zugeordnete wieder automatisch
    async _a_wahlZurueck(art, _x, knopf) {
      const keys = this._wahlPosten().filter((p) => p.von === "hand" && (art === "aus" ? p.status === "aus" : p.status === "zugeordnet")).map((p) => p.key);
      if (!keys.length) return null;
      return this._speichern(knopf, "zuordnen", { keys, zurueck: true }, (r) => this._wahlErledigt(keys, r));
    }

    async _a_eintragSpeichern(_w, _x, knopf) {
      const w = { ...(this._form?.werte || {}) };
      const daten = { datum: w.datum || heute(), gruppe: w.gruppe, kategorie: w.kategorie || "", was: (w.was || "").trim(), notiz: (w.notiz || "").trim(), jahr: !!w.jahr };
      if (this._form?.key) daten.id = this._form.key.replace(/^hand:/, "");
      if (!w.chronik && String(w.betrag ?? "").trim()) {
        const b = zahlLesen(w.betrag);
        if (b === null || Number.isNaN(b)) return this._sp.speichern(knopf, async () => "Betrag bitte als Zahl, z. B. 49,90.");
        daten.betrag = b;
      } else daten.betrag = null;
      if (String(w.km ?? "").trim()) {
        const km = zahlLesen(w.km, true);
        if (km === null || Number.isNaN(km)) return this._sp.speichern(knopf, async () => "km-Stand bitte als Zahl.");
        daten.km = km;
      }
      return this._speichern(knopf, "eintrag", daten, (r) => {
        this._form = null;
        if (r?.key) {
          this._markiert = r.key;
          this._offen.add(`g:${daten.gruppe}`);
          if (daten.betrag === null) this._offen.add(`chronik:${daten.gruppe}`);
        }
      });
    }

    async _a_eintragLoeschen(_w, _x, knopf) {
      const key = this._form?.key;
      if (!key) return null;
      if (this._bestaetigen !== `e:${key}`) {
        this._bestaetigen = `e:${key}`;
        this._darstellen();
        return null;
      }
      this._bestaetigen = "";
      return this._speichern(knopf, "eintrag", { id: key.replace(/^hand:/, ""), loeschen: true }, () => { this._form = null; });
    }

    async _a_gruppeSpeichern(_w, _x, knopf) {
      const w = this._form?.werte || {};
      // Noch Getipptes im Kategorien-Feld: genau der Name einer Kategorie (ganz oder die Unterkategorie, nur eine) →
      // übernehmen; schon gewählt → nur leeren; sonst erst einen Vorschlag antippen lassen (nichts raten)
      const rest = String(w.konto_suche || "").trim();
      if (rest) {
        const alle = this._kontoAlle();
        const r = kNorm(rest);
        const passt = (k) => kNorm(k) === r || kNorm(kTeile(k)[1]) === r;
        const gleich = alle.filter(passt);
        if (!alle.length) this._kontoNehmen(rest); // ohne Liste aus peBs Kontoauszüge: so, wie getippt
        else if ((w.konto || []).some(passt)) this._kontoNehmen("");
        else if (gleich.length === 1) this._kontoNehmen(gleich[0]);
        else return this._sp.speichern(knopf, async () => `„${rest}“ ist noch nicht übernommen – bitte einen Vorschlag antippen oder das Suchfeld leeren.`);
      }
      const daten = { name: (w.name || "").trim(), art: w.art || "sonstiges", icon: (w.icon || "").trim(), fahrtenbuch: w.art === "fahrzeug" ? w.fahrtenbuch || "" : "",
        stichwoerter: w.stichwoerter || "", konto: Array.isArray(w.konto) ? [...w.konto] : String(w.konto || ""), notiz: w.notiz || "", aus: !!w.aus,
        finanzierung: w.art === "fahrzeug" ? w.finanzierung || "" : "", ...(w.art === "fahrzeug" ? { km_sensor: (w.km_sensor || "").trim(), ...Object.fromEntries(["gesamt_eur", "gesamt_km", "gesamt_von", "gesamt_bis", ...(w.finanzierung === "leasing" ? [] : ["restwert"])].filter((k) => w[k] !== undefined).map((k) => [k, String(w[k]).trim()])) } : {}), aufteilen: ["fahrzeug", "sonstiges"].includes(w.art) && !!w.aufteilen };
      if (w.art === "person") {
        // Person (ab 1.3.0): Name im Haushalt, Konten (automatisch oder gewählt), Kategorien aus den Konten (alle = null)
        const alle = this._personKategorien(true).map((k) => k.id);
        const kats = (w.konto_kategorien || []).filter((k) => alle.includes(k));
        Object.assign(daten, { person: (w.person || w.name || "").trim(), konten_auto: w.konten_auto !== false,
          konten: w.konten_auto !== false ? [] : [...(w.konten || [])],
          konto_kategorien: alle.every((k) => kats.includes(k)) ? null : kats });
      }
      if (this._form?.key) daten.id = this._form.key;
      return this._speichern(knopf, "gruppe", daten, () => { this._form = null; });
    }

    // Zahnrad › „+ Person“: Gruppe für eine Person im Haushalt, ohne Formular (Konten automatisch, alle Kategorien)
    async _a_personNeu(name, _x, knopf) {
      if (!name) return null;
      return this._speichern(knopf, "gruppe", { name, art: "person", person: name }, () => { this._einst = true; });
    }

    async _a_gruppeLoeschen(_w, _x, knopf) {
      const gid = this._form?.key;
      if (!gid) return null;
      if (this._bestaetigen !== `g:${gid}`) {
        this._bestaetigen = `g:${gid}`;
        this._darstellen();
        return null;
      }
      this._bestaetigen = "";
      return this._speichern(knopf, "gruppe", { id: gid, loeschen: true }, () => { this._form = null; });
    }

    async _a_schieben(gid, nach, knopf) {
      return this._speichern(knopf, "gruppe", { id: gid, nach: Number(nach) });
    }

    async _a_regelLoeschen(rid, _x, knopf) {
      if (this._bestaetigen !== `r:${rid}`) {
        this._bestaetigen = `r:${rid}`;
        this._darstellen();
        return null;
      }
      this._bestaetigen = "";
      return this._speichern(knopf, "regel", { id: rid, loeschen: true });
    }

    async _a_abSpeichern(_w, _x, knopf) {
      const ab = this._abNeu || this.shadowRoot.querySelector("[data-ab]")?.value || "";
      return this._speichern(knopf, "einstellungen", { ab }, () => { this._abNeu = ""; });
    }
  }

  customElements.define(TAG, KostenKarte);

  // Sprung aus anderen peBs-Karten (z. B. peBs Assistent: Chip am Beleg) – false, wenn die Karte auf keinem Dashboard steht
  window.pebsKosten = Object.assign(window.pebsKosten || {}, {
    version: VERSION,
    da(hass) { return !!(hass && hass.services && hass.services[DOMAIN]); },
    async ort(hass) {
      const c = this._ortCache;
      if (c && Date.now() - c.zeit < 5 * 60000) return c.wert;
      const wert = await hass.callWS({ type: `${DOMAIN}/ort` });
      this._ortCache = { zeit: Date.now(), wert };
      return wert;
    },
    async oeffnen(hass, auftrag = {}) {
      if (!this.da(hass)) return false;
      let ort;
      try { ort = await this.ort(hass); } catch (_err) { return false; }
      if (!ort || !pfadOk(ort.pfad)) return false;
      const q = new URLSearchParams();
      const key = auftrag.key || (auftrag.dokument ? `dok:${auftrag.dokument}` : "");
      if (key) q.set(PARAM, String(key).slice(0, 120));
      if (auftrag.gruppe) q.set(`${PARAM}_gruppe`, String(auftrag.gruppe).slice(0, 60));
      navigieren(`${ort.pfad}${q.toString() ? `?${q.toString()}` : ""}`);
      return true;
    },
  });

  window.customCards = window.customCards || [];
  if (!window.customCards.some((c) => c.type === TAG)) {
    window.customCards.push({ type: TAG, name: "peBs Kostenaufstellung", description: "Ausgaben je Gruppe (Fahrzeuge, Haus …) und Kategorie mit Summen, Ø pro Monat, Diagrammen und Kosten je km", preview: false, documentationURL: "https://github.com/bryce2071/peBs-ha-kostenaufstellung" });
  }
  console.info(`%c peBs Kostenaufstellung ${VERSION} `, "background:#00897b;color:#fff;border-radius:3px");
})();
