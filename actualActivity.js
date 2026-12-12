/* SML Group - Actual Activity (hierarchy report) */
const SHEET = "https://docs.google.com/spreadsheets/d/e/2PACX-1vTOdQ33IqaCOXKXhjzPMB9e35fajKZfN7n6AOn5Citte64Fu9KXz4hWh1GK52848y-1YIm7vnp9tArr/pub?single=true&output=csv&gid=";
const ACTIVITY_GID = "1745453083", MAPPING_GID = "46064045";
const TARGET = { visit: 2, call: 50 };      // per staff per month
const MAX_BACKDATE_DAYS = 92;               // older/future visit dates fall back to entry date
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;" }[c]));
const clean = s => (s || "").replace(/\s+/g, " ").trim();
const empId = s => (s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^VFO/, "VF0");
const nameKey = s => (s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/(.)\1+/g, "$1");
const title = s => clean(s).toLowerCase().replace(/\b\w/g, c => c.toUpperCase());

/* CSV parser that handles quoted commas and line breaks */
function parseCSV(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c !== '"') cell += c; else if (text[i+1] === '"') { cell += '"'; i++; } else q = false; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.slice(1);
}

/* dd/mm/yyyy (also - . and 2-digit year) */
function parseDate(s) {
  const m = (s || "").replace(/\s/g, "").match(/^(\d{1,2})\D+(\d{1,2})\D+(\d{4}|\d{2})$/);
  if (!m) return null;
  const d = +m[1], mo = +m[2] - 1, y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
  const dt = new Date(y, mo, d);
  return dt.getDate() === d && dt.getMonth() === mo && dt.getFullYear() === y ? dt : null;
}

function buildMapping(rows) {
  const byCode = {}, byName = {}, roster = {};
  rows.forEach(r => {
    const [name, code, um, dm, rm, tm] = r.slice(0, 6).map(clean);
    if (code && tm.toUpperCase() !== "RENJITH") {
      const b = { name, code, um, dm, rm, tm };
      byCode[code] = b;
      name.split("+").forEach(n => byName[nameKey(n)] = b);
    }
    const id = empId(r[10]);
    if (id.startsWith("V")) roster[id] = {
      id, name: clean(r[11]), branch: title(r[12]), code: clean(r[9]) === "HO" ? "HO" : clean(r[9]),
      um: clean(r[13]), active: clean(r[14]).toUpperCase() === "ACTIVE"
    };
  });
  return { byCode, byName, roster };
}

function pathFor(id, code, branchName, map) {
  const s = map.roster[id];
  if (s) return ["TM: Renjith", s.um ? "UM: " + title(s.um) : "Direct to Renjith", `${s.branch} (${s.code})`];
  const b = map.byCode[code] || map.byName[nameKey(branchName)];
  if (!b) return ["Not mapped", title(branchName) || "Blank branch"];
  return [
    b.tm ? "TM: " + title(b.tm) : "TM not assigned",
    b.dm ? "DM: " + title(b.dm) : b.rm ? "RM: " + title(b.rm) : "DM not assigned",
    b.um ? "UM: " + title(b.um) : "UM not assigned",
    `${title(b.name)} (${b.code})`
  ];
}

function buildActivity(rows, map) {
  const list = [], issues = [];
  rows.forEach((r, i) => {
    const emp = clean(r[3]), branch = clean(r[2]), raw = clean(r[6]).toLowerCase();
    const issue = what => issues.push([i + 2, emp, branch, clean(r[1]), what]);
    if (!emp && !raw) return;
    if (emp.toUpperCase() === "TEST") return issue("Test entry, excluded");
    const type = raw.startsWith("visit") ? "v" : raw.startsWith("call") ? "c" : /^refer/.test(raw) ? "r" : null;
    if (!type) return issue(`Unknown activity type "${raw}", excluded`);
    const entered = parseDate((r[0] || "").split(" ")[0]);
    let date = parseDate(r[1]);
    const age = date && entered ? (entered - date) / 864e5 : 0;
    if (!date || (entered && (age < -1 || age > MAX_BACKDATE_DAYS))) {
      if (!entered) return issue("No usable date, excluded");
      date = entered; issue("Invalid visit date, entry date used");
    }
    const id = empId(r[4]) || nameKey(emp), code = clean(r[24]);
    const path = pathFor(id, code, branch, map);
    if (path[0] === "Not mapped") issue(`Branch not in mapping (code ${code || "blank"})`);
    list.push({ date, info: [r[9], r[19], r[20], r[21]].map(clean), y: date.getFullYear(), m: date.getMonth(), type, id, emp: map.roster[id]?.name || emp, path });
  });
  return { list, issues };
}

let MAP, DATA, TM = "";

async function load() {
  $("status").textContent = "Loading data…";
  try {
    const get = async gid => {
      const res = await fetch(SHEET + gid, { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return parseCSV(await res.text());
    };
    const [a, m] = await Promise.all([get(ACTIVITY_GID), get(MAPPING_GID)]);
    MAP = buildMapping(m);
    DATA = buildActivity(a, MAP);
    if (!DATA.list.length) throw new Error("no activity rows");
    fillYears();
    $("status").textContent = "Data loaded " + new Date().toLocaleString("en-IN");
  } catch (e) {
    $("status").textContent = `Could not load the sheet (${e.message}). Check the connection and press Refresh.`;
  }
}

const options = (el, items, keep) => {
  el.innerHTML = items.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join("");
  if (items.some(([v]) => String(v) === keep)) el.value = keep;
};

function fillYears() {
  const years = [...new Set(DATA.list.map(a => a.y))].sort((a, b) => b - a);
  options($("year"), years.map(y => [y, y]), $("year").value);
  fillMonths();
}
function fillMonths() {
  const count = {};
  DATA.list.filter(a => a.y == $("year").value).forEach(a => count[a.m] = (count[a.m] || 0) + 1);
  const ms = Object.keys(count).map(Number).sort((a, b) => b - a);
  options($("month"), ms.map(m => [m, `${MONTHS[m]} (${count[m]})`]), $("month").value);
  fillTM();
}
const period = () => DATA.list.filter(a => a.y == $("year").value && a.m == $("month").value);

function fillTM() {
  const tms = new Set(DATA.list.map(a => a.path[0]));
  if (!tms.has(TM)) TM = "";
  $("tms").innerHTML = ["", ...[...tms].sort()].map(t => `<button data-tm="${esc(t)}">${esc(t.replace("TM: ", "") || "All")}</button>`).join("");
  render();
}

/* One record per staff per branch for the selected period */
function staffRows() {
  const out = {}, tm = TM;
  const add = (path, id, name) => out[path.join("|") + id] ||= { path, id, name, v: 0, c: 0, r: 0, log: [] };
  period().forEach(a => { const x = add(a.path, a.id, a.emp); x[a.type]++; x.log.push(a); });
  // show zero-activity active staff (roster) and branches with no entries
  Object.values(MAP.roster).filter(s => s.active).forEach(s => add(pathFor(s.id, s.code, s.branch, MAP), s.id, s.name));
  const rows = Object.values(out);
  const seen = new Set(rows.map(x => x.path.join("|")));
  Object.values(MAP.byCode).forEach(b => {
    const path = pathFor("", b.code, b.name, MAP);
    if (!seen.has(path.join("|"))) rows.push({ path, empty: true, v: 0, c: 0, r: 0 });
  });
  return rows.filter(x => !tm || x.path[0] === tm);
}

const totals = rows => rows.reduce((t, x) => {
  t.v += x.v; t.c += x.c; t.r += x.r;
  if (x.v + x.c + x.r) t.ids.add(x.id);
  return t;
}, { v: 0, c: 0, r: 0, ids: new Set() });

const badges = t => `<span class="b ${t.v ? "v" : ""}">V: ${t.v}</span><span class="b ${t.c ? "c" : ""}">C: ${t.c}</span>${t.r ? `<span class="b">R: ${t.r}</span>` : ""}`;
const groupBy = (rows, fn) => {
  const g = {};
  rows.forEach(x => (g[fn(x)] ||= []).push(x));
  return Object.entries(g).sort((a, b) => a[0].localeCompare(b[0]));
};
const levels = p => ({ dm: p.length === 4 ? p[1] : "", um: p.length === 4 ? p[2] : p.length === 3 ? p[1] : "", branch: p[p.length - 1] });
const TYPE = { v: "Visit", c: "Call", r: "Reference" };

function staffBlock(x) {
  const log = x.log.sort((a, b) => a.date - b.date).map(a =>
    `<tr><td>${a.date.toLocaleDateString("en-GB")}</td><td>${TYPE[a.type]}</td>${a.info.map(c => `<td>${esc(c)}</td>`).join("")}</tr>`).join("");
  const head = `<span>${esc(x.name)} <small>${esc(x.id)}</small></span><span>${badges(x)}</span>`;
  if (!log) return `<div class="staff none">${head}</div>`;
  return `<details><summary class="staff">${head}</summary><div class="log"><table><tr><th>Date</th><th>Type</th><th>Customer</th><th>Product</th><th>Status</th><th>Remarks</th></tr>${log}</table></div></details>`;
}

function branchBlock([name, rows]) {
  const staff = rows.filter(x => !x.empty).sort((a, b) => a.name.localeCompare(b.name));
  return `<div class="branch"><div class="bhead"><span>${esc(name)}</span><span>${badges(totals(rows))}</span></div>${
    staff.map(staffBlock).join("") || '<div class="staff none">No activity this month</div>'}</div>`;
}

function tmSection([tm, rows]) {
  const dms = groupBy(rows, x => levels(x.path).dm || tm).map(([dm, g]) =>
    `<div class="card"><div class="head dm"><span>${esc(dm)}</span><span>${badges(totals(g))}</span></div>${
      groupBy(g, x => levels(x.path).um || levels(x.path).branch).map(([um, u]) =>
        `<div class="staff"><span>${esc(um)}</span><span>${badges(totals(u))}</span></div>`).join("")}</div>`).join("");
  const ums = groupBy(rows, x => levels(x.path).um || tm).map(([um, g]) =>
    `<div class="card"><div class="head um"><span>${esc(um)}</span><span>${badges(totals(g))}</span></div>${
      groupBy(g, x => levels(x.path).branch).map(branchBlock).join("")}</div>`).join("");
  return `<section class="tm"><h2><span>${esc(tm)}</span><span>${badges(totals(rows))}</span></h2><h3>District management</h3><div class="grid">${dms}</div><h3>Unit management and tagged staff</h3><div class="grid">${ums}</div></section>`;
}

function render() {
  const rows = staffRows(), t = totals(rows);
  $("summary").innerHTML = [["Visits", t.v], ["Calls", t.c], ["References", t.r], ["Active staff", t.ids.size]]
    .map(([l, n]) => `<div>${l}<b>${n}</b></div>`).join("");
  $("tree").innerHTML = groupBy(rows, x => x.path[0]).map(tmSection).join("");
  [...$("tms").children].forEach(b => b.classList.toggle("on", b.dataset.tm === TM));
  const is = DATA.issues;
  $("checks").innerHTML = `<summary>Data checks: ${is.length} issues (all periods)</summary><div class="log"><table><tr><th>Sheet row</th><th>Employee</th><th>Branch</th><th>Date typed</th><th>Issue</th></tr>${is.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</table></div>`;
  $("expand").textContent = "Show all entries";
}

function exportCSV() {
  if (!DATA) return;
  const y = $("year").value, m = MONTHS[$("month").value];
  const q = s => `"${String(s).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
  const pct = (n, d) => Math.round(n / d * 100) + "%";
  const lines = [["Year","Month","TM","DM/RM","UM","Branch","Employee","ID","Visit Target","Visits","Visit %","Call Target","Calls","Call %","References"]];
  staffRows().filter(x => !x.empty).sort((a, b) => a.path.join().localeCompare(b.path.join()) || a.name.localeCompare(b.name)).forEach(x => {
    const p = x.path, strip = s => (s || "").replace(/^(TM|DM|RM|UM): /, "");
    const renjith = p[0] === "TM: Renjith";
    const [tm, dm, um] = p[0] === "Not mapped" ? ["Not mapped", "", ""] : renjith ? [p[0], "", p[1]] : p;
    lines.push([y, m, strip(tm), dm.startsWith("RM") ? dm : strip(dm), strip(um), p[p.length - 1], x.name, x.id,
      TARGET.visit, x.v, pct(x.v, TARGET.visit), TARGET.call, x.c, pct(x.c, TARGET.call), x.r]);
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + lines.map(l => l.map(q).join(",")).join("\r\n")], { type: "text/csv" }));
  a.download = `SML_Activity_${m}_${y}.csv`;
  a.click();
}

document.addEventListener("DOMContentLoaded", () => {
  const launch = $("actualActivityBtn");   // button on the main portal page
  if (launch) launch.onclick = () => window.open("actualactivity.htm", "SML_Activity", "width=1300,height=900,resizable=yes,scrollbars=yes");
  if (!$("year")) return;
  $("year").onchange = () => DATA && fillMonths();
  $("month").onchange = () => DATA && render();
  $("tms").onclick = e => { if (e.target.dataset.tm !== undefined) { TM = e.target.dataset.tm; render(); } };
  $("refresh").onclick = load;
  $("export").onclick = exportCSV;
  $("expand").onclick = e => {
    const open = e.target.textContent === "Show all entries";
    $("tree").querySelectorAll("details").forEach(d => d.open = open);
    e.target.textContent = open ? "Hide entries" : "Show all entries";
  };
  load();
});
