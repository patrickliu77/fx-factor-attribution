// SPA: News, FX and Attribution, with pair research and methodology routes.
// Attribution numbers all come from contract-derived values via /api; this layer
// recomputes nothing (SPEC_web §6).
//
// The "share" in News and Attribution is not a causal measure; it is an explicitly
// stated allocation rule (see the top of web/newsfeed.py). Page copy must follow
// that definition and never phrase it as "caused".
import { t, getLang, setLang } from "./i18n.js";
import * as CH from "./charts.js";
import { comparisonShell, bindComparison } from "./comparison.js";
import { bindTiming } from "./timing.js";
import { methodologyHtml } from "./methodology.js";
import { researchHtml, researchOptions, bindHistory } from "./research.js";
import { structureShell, structureHtml, structureOptions } from "./structure.js";
import { rankedContributions, residualFlag } from "./presentation.js";
import { driversHtml } from "./context.js";
import { briefingBoardHtml, bindBriefingBoard, refreshBriefingStatus } from "./briefing-board.js";
import { distinctSummary, pairNewsDaysHtml, bindPairNewsDays } from "./pair-news.js";
import {runtimeHtml, runtimeState} from './runtime-status.js';
import {subscriptionHtml, bindSubscription, calendarHtml} from './briefing-extras.js';
import {briefingOperationsHtml, bindBriefingOperations, refreshBriefingOperations} from './brief-operations.js';

/* global echarts */

const PAIR_LABEL = {
  USDEUR: "USD/EUR", USDJPY: "USD/JPY", USDCAD: "USD/CAD",
  USDNOK: "USD/NOK", USDAUD: "USD/AUD", USDMXN: "USD/MXN",
};
const PAIR_ORDER = ["USDNOK", "USDCAD", "USDJPY", "USDAUD", "USDMXN", "USDEUR"];
const RANGES = ["1d", "5d", "1m", "6m", "ytd", "1y", "5y", "max"];
const MODEL_ORDER = ["ols", "ridge", "lasso"];

const state = {
  window: Number(localStorage.getItem("fxdash.window")) || 126,
  model: localStorage.getItem("fxdash.model") || "ols",
  period: 5,
  bucket: null,
  meta: null,
  quotes: null,
  pendingQuotes: null,
  quoteRefreshFailed: false,
  ranges: {},
  dailyLayout: localStorage.getItem("fxdash.dailyLayout") === "table" ? "table" : "cards",
  dailySort: {key:"residual", direction:-1},
  compare: {range:"6m", pair:null, sort:{key:"change",direction:-1}},
  checks: {arm:"lag1", period:"all", pair:"USDNOK", weight:50, showMix:false},
  historyDate: {},
  openPair: null,
  focusPair: null,
  openStory: null,
  openExplain: null,
  pairNewsViews: {},
  openHeadline: null,
  helpOpen: false,
  opinionsOpen: false,
  pulse: null,
};
const charts = new Map();
let resizeComparison = null;
const priceRequests = new Map();
const priceDates = new Map();
let renderGeneration = 0;
let runtimeRequest = 0;
let pulseRequest = 0;
let tapeRequest = 0;
let shownContext = null;
let viewFeedback = null;
let scrollAnchorStyle = null;

/* ------------------------------------------------------------------ utils */
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Static build or live server. A static build (fxdash.web.build) ships build.json
// next to index.html and every API response as a file under api/; the live server
// has neither. Cache a successful detection; temporary failures are retried by
// later API requests, so one source serves both. All URLs in
// this file are relative for the same reason: the live server sits at the root,
// the published site sits under a project path.
const build = { mode: "unknown", info: null };
let buildRequest = null;
let headerMode = null;
let headerRequest = null;
async function detectBuild() {
  if (build.mode !== "unknown") return;
  if (!buildRequest) {
    buildRequest = (async () => {
      try {
        const res = await fetch("build.json", { cache: "no-store" });
        if (build.mode !== "unknown") return;
        if (res.status === 404) { build.mode = "live"; return; }
        if (!res.ok) throw new Error();
        const info = await res.json();
        if (!info || typeof info !== "object" || Array.isArray(info)) throw new Error();
        build.info = info;
        build.mode = "static";
      } catch {
        throw Object.assign(new Error(getLang() === "zh"
          ? "页面信息暂不可用，可以重试。"
          : "Site information is temporarily unavailable. You can retry."), { retryBuild: true });
      }
    })().finally(() => { buildRequest = null; });
  }
  return buildRequest;
}
// File name for one API request in a static build: drop the leading slash, append
// the query parameters sorted by key as ".key-value", then ".json". The same rule
// is implemented in web/build.py; static hosting ignores query strings, so the
// parameters have to live in the name.
function staticPath(path) {
  const [p, qs] = path.split("?");
  const params = qs
    ? qs.split("&").map((kv) => kv.split("=")).sort((a, b) => a[0].localeCompare(b[0]))
    : [];
  return "api" + p + params.map(([k, v]) => `.${k}-${v}`).join("") + ".json";
}
async function api(path) {
  await detectBuild();
  const url = build.mode === "static" ? staticPath(path) : "api" + path;
  let res;
  try { res = await fetch(url, { headers: { accept: "application/json" } }); }
  catch { throw Object.assign(new Error("request_failed"), {retryable: true}); }
  if (!res.ok) throw Object.assign(new Error("response_failed"), {
    status: res.status, retryable: res.status >= 500 || [408, 429].includes(res.status),
  });
  try { return await res.json(); }
  catch { throw Object.assign(new Error("response_unreadable"), {retryable: true}); }
}

// Ages are computed here, in the browser, from timestamps, never read from a file.
// A number computed at write time freezes the moment its writer dies, which is
// exactly the failure a heartbeat exists to catch. Pipeline stamps are naive local
// time on the machine that runs the pipeline; that machine also builds the page, so
// build.json carries its UTC offset and naive stamps are read in it. On the live
// server the browser is on the same machine, so its own zone is the right one.
const OFFSET_RE = /(Z|[+-]\d\d:?\d\d)$/;
function parseStamp(text) {
  if (!text) return null;
  let s = String(text).trim().replace(" ", "T").replace(/(\.\d{3})\d+/, "$1");
  if (!OFFSET_RE.test(s) && build.mode === "static" && build.info && build.info.tz_offset) {
    s += build.info.tz_offset;
  }
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : ms;
}
const ageHours = (text) => {
  const ms = parseStamp(text);
  return ms == null ? null : (Date.now() - ms) / 3.6e6;
};
const stateOf = (age, warn, crit) =>
  age == null || age < 0 ? "red" : age > crit ? "red" : age > warn ? "yellow" : "green";
const HEARTBEAT_DEFAULTS = { warn: 26, crit: 72 };
// "2026-09-04T20:45:03-05:00" -> "2026-09-04 20:45 UTC-05:00"; shown in the stamp's
// own zone rather than converted, so two readers in two zones see the same text
function stampLabel(text) {
  const m = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d)(?::\d\d)?(?:\.\d+)?(Z|[+-]\d\d:\d\d)?$/
    .exec(String(text || "").trim());
  if (!m) return text || "";
  return `${m[1]} ${m[2]}${m[3] ? " UTC" + (m[3] === "Z" ? "" : m[3]) : ""}`;
}
const label = (p) => PAIR_LABEL[p] || p;
const fmtLevel = (v, d) => v == null ? "n/a"
  : Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtBp = (v) => v == null ? "n/a" : (v > 0 ? "+" : "") + Math.round(v);
const fmtBp1 = (v) => !Number.isFinite(v) ? "n/a" : (v > 0 ? "+" : "") + v.toFixed(1);
const fmtPct = (v) => v == null ? "n/a" : (v > 0 ? "+" : "") + v.toFixed(2) + "%";
const fmtShare = (v) => v == null ? "n/a" : Math.round(v * 100) + "%";
const dirColor = (d) => d > 0 ? "var(--up)" : d < 0 ? "var(--down)" : "var(--mute)";
const arrow = (d) => d > 0 ? "↑" : d < 0 ? "↓" : "→";

function longDate(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(getLang() === "zh" ? "zh-CN" : "en-US", {
    weekday: "long", year: "numeric", month: "long", day: "numeric", timeZone: "UTC",
  });
}
const mean = (xs) => {
  const v = xs.filter((x) => x != null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

function disposeCharts() {
  resizeComparison = null;
  charts.forEach(c => c.dispose());
  charts.clear();
  priceDates.clear();
}
function mount(el, option, key) {
  if (!el) return null;
  const c = echarts.init(el, null, { renderer: "canvas" });
  c.setOption(option);
  charts.set(key, c);
  return c;
}

function focusedControl() {
  const element = document.activeElement;
  if (element?.matches('#beta-factor')) return {kind: "factor"};
  if (element?.matches('[data-card]')) return {kind: "card", value: element.dataset.card};
  if (element?.matches('a[href]')) return {kind: "link", value: element.getAttribute('href')};
  if (element?.matches('[data-lang]')) return {kind: "lang", value: element.dataset.lang};
  if (element?.matches('#periodctl button')) return {kind: "period", value: element.dataset.days};
  const range = element?.closest('[data-ranges]');
  if (range && element.matches('button[data-r]')) return {kind: "range", pair: range.dataset.ranges, value: element.dataset.r};
  const group = element?.closest('[data-ctl]');
  return group && element.matches('button[data-v]') ? {kind: group.dataset.ctl, value: element.dataset.v} : null;
}

function holdScrollAnchor() {
  if (scrollAnchorStyle !== null) return;
  scrollAnchorStyle = document.documentElement.style.overflowAnchor;
  document.documentElement.style.overflowAnchor = "none";
}

function releaseScrollAnchor(isCurrent) {
  requestAnimationFrame(() => {
    if (!isCurrent() || document.getElementById("view")?.hasAttribute("aria-busy") || scrollAnchorStyle === null) return;
    // Resolve the feedback's layout change while native anchoring is disabled.
    document.documentElement.getBoundingClientRect();
    document.documentElement.style.overflowAnchor = scrollAnchorStyle;
    scrollAnchorStyle = null;
  });
}

function restoreControl(context, isCurrent) {
  if (!context.restore) return;
  requestAnimationFrame(() => {
    if (!isCurrent() || shownContext !== context) return;
    const control = context.restore.control;
    const selector = !control ? null : control.kind === "view" ? '#view'
      : control.kind === "range" ? `[data-ranges="${CSS.escape(control.pair)}"] [data-r="${CSS.escape(control.value)}"]`
      : control.kind === "factor" ? '#beta-factor'
      : control.kind === "card" ? `[data-card="${CSS.escape(control.value)}"]`
      : control.kind === "link" ? `a[href="${CSS.escape(control.value)}"]`
      : control.kind === "lang" ? `[data-lang="${CSS.escape(control.value)}"]`
      : control.kind === "period" ? `#periodctl [data-days="${CSS.escape(control.value)}"]`
      : `[data-ctl="${CSS.escape(control.kind)}"] [data-v="${CSS.escape(control.value)}"]`;
    const target = selector ? document.querySelector(selector) : null;
    const focusTarget = target || (context.restore.focusOnly ? document.querySelector('#view') : null);
    if (focusTarget && (!document.activeElement || document.activeElement === document.body)) focusTarget.focus({preventScroll: true});
    if (context.restore.focusOnly) return;
    document.querySelectorAll('.table-scroll,.matrix-scroll').forEach((node, index) => {
      const scroll = context.restore.scrolls[index];
      if (scroll) { node.scrollLeft = scroll.left; node.scrollTop = scroll.top; }
    });
    window.scrollTo({left: context.restore.x, top: context.restore.y, behavior: "instant"});
  });
}

function quoteSignature(data) {
  return JSON.stringify(data?.available ? [data.session_date, data.trading_day,
    (data.items || []).map(item => [item.pair || item.code || item.label, item.date, item.last, item.prev, item.chg_pct])]
    : null);
}

function acceptQuotes(data) {
  state.quotes = data?.available ? data : null;
  if (quoteSignature(state.pendingQuotes) === quoteSignature(data)) state.pendingQuotes = null;
  paintTape(data);
}

function syncNotices() {
  const host = document.getElementById("updates");
  if (!host) return;
  let notices = host.querySelector("#frontend-notices");
  if (!notices) {
    notices = document.createElement("div");
    notices.id = "frontend-notices";
    host.append(notices);
  }
  const quoteUpdate = build.mode === "live" && state.pendingQuotes && document.querySelector('#view [data-card]');
  notices.innerHTML = (viewFeedback ? `<div class="view-feedback" role="${viewFeedback.kind === "error" ? "alert" : "status"}">
    <span>${esc(viewFeedback.text)}</span>${viewFeedback.retry ? `<button class="btn" type="button" data-view-retry${viewFeedback.build ? " data-build-retry" : ""}>${esc(t("view.retry"))}</button>` : ""}</div>` : "")
    + (quoteUpdate ? `<div class="quote-update" role="status"><span>${esc(t("quotes.available"))}</span>
      <button class="btn" type="button" data-quotes-refresh>${esc(t("quotes.refresh"))}</button></div>` : "");
  if (!notices.children.length) { notices.remove(); return; }
  const retry = viewFeedback?.retry;
  notices.querySelector('[data-view-retry]')?.addEventListener("click", () => retry?.());
  notices.querySelector('[data-quotes-refresh]')?.addEventListener("click", () => {
    if (state.pendingQuotes) render({quoteSnapshot: state.pendingQuotes, control: {kind: "view"}});
  });
}

function commitView(view, html, context, quotes) {
  if (shownContext?.route === context.route && !(context.page === "fx" && state.focusPair)) {
    const active = document.activeElement;
    const fallback = !active || active === document.body || active.matches('[data-view-retry],[data-quotes-refresh]') ? context.control : null;
    context.restore = {control: focusedControl() || fallback, x: scrollX, y: scrollY,
      scrolls: [...view.querySelectorAll('.table-scroll,.matrix-scroll')].map(node => ({left:node.scrollLeft,top:node.scrollTop})),
      factor: view.querySelector('#beta-factor')?.value};
  } else if (context.control && !(context.page === "fx" && state.focusPair)) {
    context.restore = {control: focusedControl() || context.control, focusOnly: true};
  }
  view.querySelectorAll('audio').forEach(player => player.pause());
  disposeCharts();
  view.innerHTML = html;
  shownContext = context;
  document.body.dataset.page = context.page;
  document.title = context.title;
  renderNav(context.route);
  renderFooter();
  if (quotes !== undefined) acceptQuotes(quotes);
  else if (state.pendingQuotes && !view.querySelector('[data-card]')) acceptQuotes(state.pendingQuotes);
  if (viewFeedback?.kind === "loading") viewFeedback = null;
  syncDates();
  view.removeAttribute("aria-busy");
  syncNotices();
  restoreControl(context, () => context.generation === renderGeneration);
  releaseScrollAnchor(() => context.generation === renderGeneration);
}

function pageHeading({title, meta = "", className = ""}) {
  return `<header class="page-heading ${className}">
    <div class="page-heading__copy"><h1 class="page">${esc(title)}</h1></div>
    ${meta ? `<div class="page-heading__meta">${meta}</div>` : ""}
  </header>`;
}

function syncDates() {
  // A quote refresh and an attribution run can finish on different sessions.
  const asOf = state.runtime?.runtime?.attribution_as_of;
  document.querySelectorAll("[data-as-of]").forEach(node => {
    node.classList.toggle("same-date", !!asOf && node.dataset.asOf === asOf);
  });
}

function marketStamp(date) {
  return `<div class="page-heading__stamp" data-as-of="${esc(date || "")}"><span>${esc(t("page.data.through"))}</span>
    ${date ? `<time datetime="${esc(date)}">${esc(longDate(date))}</time>` : `<span>${esc(t("page.data.unavailable"))}</span>`}</div>`;
}

/* Transmission channels are derived from the event kind; no economics is invented out of thin air */
const CHANNEL_RULES = [
  [/interven|currency operation|fx operation/i, ["FX intervention", "Not in the factor set"]],
  [/rate decision|policy|central bank|hike|cut|boj|fed|ecb/i, ["Rate differential"]],
  [/inflation|cpi|price index/i, ["Rate differential"]],
  [/oil|crude|commodity|copper|gold|metal/i, ["Terms of trade"]],
  [/risk|equity|volatility|selloff|credit/i, ["Risk appetite"]],
  [/employment|payroll|growth|gdp/i, ["Rate differential", "Risk appetite"]],
];
function channels(eventKind) {
  const hits = [];
  for (const [re, tags] of CHANNEL_RULES) {
    if (re.test(eventKind || "")) tags.forEach((x) => hits.includes(x) || hits.push(x));
  }
  return hits.length ? hits : ["Channel not classified"];
}

/* ------------------------------------------------------------------ ticker tape */
async function renderTape() {
  const request = ++tapeRequest;
  let data;
  try { data = await api("/market/ticker"); } catch (e) { data = null; }
  if (request !== tapeRequest) return;
  const wasOffline = state.quoteRefreshFailed;
  state.quoteRefreshFailed = !data?.available && !!state.quotes;
  if (state.quoteRefreshFailed) markQuoteFailure();
  if (build.mode === "live" && data?.available && document.querySelector('#view [data-card]')
      && quoteSignature(data) !== quoteSignature(state.quotes)) {
    state.pendingQuotes = data;
    if (wasOffline) paintTape(state.quotes);
    syncNotices();
    return;
  }
  if (data?.available) { state.pendingQuotes = null; acceptQuotes(data); }
  else if (!state.quotes) paintTape(null);
  syncNotices();
}

// Keep the saved card snapshot and any pending quote update intact during an
// outage, but stop the moving strip and show the date of the saved snapshot.
function markQuoteFailure() {
  const tape = document.getElementById("tape");
  const session = document.getElementById("session");
  if (!tape || !session) return;
  tape.hidden = true;
  session.classList.remove("same-date");
  session.removeAttribute("data-as-of");
  session.classList.add("quote-offline");
  session.hidden = false;
  session.textContent = t("quotes.offline") + " · " + (state.quotes?.session_date || "—");
}

function paintTape(data) {
  if (state.quoteRefreshFailed) return markQuoteFailure();
  const tape = document.getElementById("tape");
  const session = document.getElementById("session");
  session.classList.remove("quote-offline");

  if (data && data.available && data.session_date) {
    session.dataset.asOf = data.session_date;
    syncDates();
    session.innerHTML = `<i></i>${esc(t("tape.session"))} ${
      esc(CH.shortDate(data.session_date)).toUpperCase()}`;
    session.hidden = false;
  } else {
    session.hidden = true;
  }

  // On non-trading days the whole tape is hidden (user request)
  if (!data || !data.available || !data.trading_day || !data.items.length) {
    tape.hidden = true;
    return;
  }
  const items = data.items.map((q) => `<span class="tape__item" title="${
    esc(q.label)} close ${esc(q.date)}">
      <span class="tape__name">${esc(q.label)}</span>
      <span class="tape__px">${fmtLevel(q.last, q.digits)}</span>
      <span class="tape__chg" style="color:${dirColor(q.direction)}">${
        fmtPct(q.chg_pct)} ${arrow(q.direction)}</span></span>`).join("");
  const lane = `<span class="tape__lane">${items}</span>`;
  tape.innerHTML = `<div class="tape__rail">${lane}${
    lane.replace('class="tape__lane"', 'class="tape__lane" aria-hidden="true"')}</div>`;
  tape.style.setProperty("--tape-dur", Math.max(40, data.items.length * 5.5) + "s");
  tape.hidden = false;
}

// A retry can identify a static build after startup hid these header elements.
// Refresh them once for the resolved mode, sharing work across rapid navigation.
async function refreshResolvedHeader() {
  if (build.mode === "unknown" || headerMode === build.mode) return;
  if (!headerRequest) {
    const mode = build.mode;
    headerRequest = Promise.all([renderTape(), renderPulse()]).then(() => {
      renderBuilt();
      headerMode = mode;
    }).finally(() => { headerRequest = null; });
  }
  return headerRequest;
}

/* ------------------------------------------------------------------ pulse */
// Two chips live permanently in the header and nowhere else (2026-09-04 ruling):
// NARRATIVE, the narrative layer's heartbeat, and in a static build BUILT, the
// heartbeat of the publish step. The narrative layer dying silently for three days
// with no visible sign on the page is the most dangerous failure mode of an
// unattended system; a published page that quietly stopped being rebuilt is the
// same failure one layer up, so it gets its own chip. The full three-heartbeat
// panel is on the News page.
// Ages are computed in the browser from the timestamps (see parseStamp). Colour is
// judged on last_run only (did it run). last_published (was a commentary written)
// is decided by the market; five quiet days are a normal state, and judging colour
// on it would mean alarming every day.
async function renderPulse() {
  const request = ++pulseRequest;
  const el = document.getElementById("pulse");
  let s = state.pulse;
  if (build.mode === "live" || !s) {
    try { s = await api("/narrative/status"); } catch (e) { s = null; }
  }
  if (request !== pulseRequest) return;
  if (!s) {
    el.dataset.state = "red";
    el.innerHTML = `<i></i>${esc(t("pulse.label"))} ${esc(t("pulse.unreachable"))}`;
    el.title = t("pulse.unreachable");
    el.hidden = false;
    state.pulse = null;
    return;
  }
  const warn = s.warn_hours || HEARTBEAT_DEFAULTS.warn;
  const crit = s.crit_hours || HEARTBEAT_DEFAULTS.crit;
  const age = ageHours(s.last_run);
  state.pulse = { ...s, age_hours: age, state: stateOf(age, warn, crit) };
  el.dataset.state = state.pulse.state;
  el.innerHTML = `<i></i>${esc(t("pulse.label"))} ${esc(ageText(age))}`;
  el.title = (s.reasons || []).join("; ") || t("pulse.ok");
  el.hidden = false;
}

// BUILT: when this page was generated. Static builds only; the live server has no
// build step and the chip stays hidden.
function renderBuilt() {
  const el = document.getElementById("built");
  if (!el) return;
  if (build.mode !== "static" || !build.info) { el.hidden = true; return; }
  const age = ageHours(build.info.built_at);
  const warn = (state.pulse && state.pulse.warn_hours) || HEARTBEAT_DEFAULTS.warn;
  const crit = (state.pulse && state.pulse.crit_hours) || HEARTBEAT_DEFAULTS.crit;
  el.dataset.state = stateOf(age, warn, crit);
  el.innerHTML = `<i></i>${esc(t("pulse.build.label"))} ${esc(ageText(age))}`;
  el.title = t("pulse.build.tip", { at: stampLabel(build.info.built_at) });
  el.hidden = false;
}

function ageText(h) {
  if (h == null) return t("pulse.never");
  if (h < 0) return t("pulse.clock");
  return h < 1 ? `${Math.round(h * 60)}m` : h < 48 ? `${Math.round(h)}h`
    : `${Math.round(h / 24)}d`;
}

// The three heartbeats, one row each, none a substitute for another: if the
// pipeline or the narrative layer dies, the page keeps being rebuilt on schedule
// and the third row stays green; if the build dies, the first two keep looking
// fresh on a page nobody is refreshing. Every age is computed in the browser.
function healthPanel() {
  const s = state.pulse;
  const p = state.runtime || state.pipeline || {};
  const lastLive = p.runtime?.last_success_at ?? p.heartbeat?.last_live_success ?? p.last_live_success;
  const reasons = Array.isArray(p.reasons) ? p.reasons : [];
  const warn = (s && s.warn_hours) || HEARTBEAT_DEFAULTS.warn;
  const crit = (s && s.crit_hours) || HEARTBEAT_DEFAULTS.crit;
  const dot = (st) => `<i style="background:var(--${
    st === "green" ? "up" : st === "yellow" ? "res" : st === "red" ? "down" : "mute"})"></i>`;
  const stampText = (v) => v ? stampLabel(v) : t("pulse.never");
  const row = (label, stamp, note, forcedState=null) => {
    const age = ageHours(stamp);
    return `<div class="health__row">${dot(forcedState || stateOf(age, warn, crit))}
      ${esc(label)} <b>${esc(stampText(stamp))}</b>
      <span>${esc(t("pulse.age"))} ${esc(ageText(age))}</span>
      ${note ? `<span>${esc(note)}</span>` : ""}
    </div>`;
  };
  const buildRow = build.mode === "static" && build.info
    ? row(t("pulse.build"), build.info.built_at, t("pulse.build.note"))
    : `<div class="health__row">${dot("none")} ${esc(t("pulse.build"))}
        <span>${esc(t("pulse.build.live"))}</span></div>`;
  return `<div class="health">
    ${row(t("pulse.pipeline"), lastLive,
      reasons.join("; "), runtimeState(state.runtime).tone)}
    ${s ? row(t("pulse.label"), s.last_run,
      `${t("pulse.thresholds", { warn, crit })}, ${s.days_on_record} ${t("pulse.days")}`)
      : `<div class="health__row">${dot("red")} ${esc(t("pulse.label"))}
          <span>${esc(t("pulse.unreachable"))}</span></div>`}
    ${buildRow}
    ${s ? `<div class="health__row health__row--quiet">
      ${esc(t("pulse.published"))}
      <b>${esc(s.last_published ? s.last_published.slice(0, 10) : t("pulse.nonepub"))}</b>
      <span>${esc(t("pulse.pubnote"))}</span>
    </div>` : ""}
    ${s && (s.reasons || []).length
      ? `<div class="health__row">${s.reasons.map(esc).join("; ")}</div>` : ""}
    <div class="health__row health__row--quiet">${esc(t("pulse.three"))}</div>
  </div>`;
}

/* ------------------------------------------------------------------ theme */
const getTheme = () => {
  try { return localStorage.getItem("fxdash.theme") || "light"; } catch (e) { return "light"; }
};
function applyTheme(theme) {
  document.documentElement.setAttribute("data-theme", theme);
  try { localStorage.setItem("fxdash.theme", theme); } catch (e) { /* private mode */ }
}
function renderThemeButton() {
  const btn = document.getElementById("themebtn");
  const dark = getTheme() !== "light";
  btn.innerHTML = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    ${dark ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>'
      : '<path d="M20.8 14.1A9 9 0 0 1 9.9 3.2a8 8 0 0 0 10.9 10.9Z"/>'}
  </svg>`;
  btn.title = dark ? t("theme.light") : t("theme.dark");
  btn.setAttribute("aria-label", btn.title);
  btn.onclick = () => { applyTheme(dark ? "light" : "dark"); renderThemeButton(); paintTape(state.quotes); render(); };
}

/* ------------------------------------------------------------------ top bar */
function renderNav(route) {
  const nav = document.getElementById("nav");
  const links = [["#/fx", t("nav.fx")], ["#/attribution", t("nav.attribution")],
    ["#/checks", t("nav.checks")], ["#/news", t("nav.news")], ["#/methodology", t("nav.methods")]];
  const section = route.startsWith("/research/") ? "/attribution" : route;
  nav.innerHTML = links.map(([href, text]) => {
    const active = section.startsWith(href.slice(1));
    return `<a href="${href}"${active ? ' aria-current="page"' : ""}>${esc(text)}</a>`;
  }).join("");

  const seg = document.getElementById("langseg");
  const lang = getLang();
  seg.innerHTML = [["en", "EN"], ["zh", "中"]].map(([v, n]) =>
    `<button type="button" data-lang="${v}" aria-pressed="${v === lang}">${n}</button>`).join("");
  seg.querySelectorAll("button").forEach((b) => {
    b.onclick = () => { setLang(b.dataset.lang); render({control: {kind: "lang", value: b.dataset.lang}}); };
  });
  renderThemeButton();
}

// Permanent footer, plain text and no dialog (2026-09-04 ruling): research
// project, not advice, model-written prose can be wrong, updated once an evening,
// sources on the methodology page. Re-rendered with the language.
function renderFooter() {
  const el = document.getElementById("foot");
  if (!el) return;
  el.innerHTML = `<p>${esc(t("foot.body"))} <a href="#/methodology">${
    esc(t("foot.methodology"))}</a></p>`;
}

function controls(selection = state) {
  const meta = state.meta || {};
  const models = (meta.models || MODEL_ORDER).slice()
    .sort((a, b) => MODEL_ORDER.indexOf(a) - MODEL_ORDER.indexOf(b));
  const windows = meta.windows || [63, 126, 252];
  const seg = (name, opts, current) => `<div class="ctl" data-ctl="${name}">` +
    opts.map((v) => `<button type="button" data-v="${v}" aria-pressed="${
      String(v) === String(current)}">${esc(String(v).toUpperCase())}</button>`).join("") + "</div>";
  return `<div class="ctlrow">
    <div class="ctlgroup"><span class="lbl">${esc(t("ctl.model"))}</span>${seg("model", models, selection.model)}</div>
    <div class="ctlgroup"><span class="lbl">${esc(t("ctl.window"))}</span>${seg("window", windows, selection.window)}</div>
  </div>`;
}

function bindControls(root) {
  root.querySelectorAll("[data-ctl]").forEach((box) => {
    const name = box.dataset.ctl;
    box.querySelectorAll("button").forEach((b) => {
      b.onclick = (ev) => {
        ev.stopPropagation();
        const v = b.dataset.v;
        if (name === "model") { state.model = v; localStorage.setItem("fxdash.model", v); }
        else { state.window = Number(v); localStorage.setItem("fxdash.window", v); }
        render({control: {kind: name, value: v}});
      };
    });
  });
}

/* ------------------------------------------------------------------ news blocks */
function metaLine(item, dir) {
  const bits = [];
  if (item.published) bits.push(`<span>${esc(item.published)}</span>`);
  if (item.source) bits.push(`<span>${esc(item.source)}</span>`);
  if (dir) bits.push(`<span style="color:${
    dir.includes("up") ? "var(--up)" : dir.includes("down") ? "var(--down)" : "var(--mute)"
  }">${esc(dir.toUpperCase())}</span>`);
  return `<div class="metaline">${bits.join("")}</div>`;
}

// Explain appears only on items that a commentary has cited (2026-09-02 ruling):
// a button that gives every item the same sentence on most days should not be
// shown permanently. Its content is the relevant passage of the commentary that
// cited it, plus that day's figures, not a restatement of internal system state.
function hasExplain(ctx) {
  return !!(ctx && (ctx.event_kind || (ctx.why_unexplained || {}).en || (ctx.why_unexplained || {}).zh));
}

function explainBlock(ctx, heading, {showDay = true} = {}) {
  if (!hasExplain(ctx)) return "";
  const lang = getLang();
  const prose = (ctx.why_unexplained || {})[lang]
    || (ctx.why_unexplained || {}).en || "";
  const day = [
    ctx.date,
    ctx.residual_bp == null ? "" : `${t("res")} ${fmtBp1(ctx.residual_bp)} bp`,
    ctx.residual_z == null ? "" : `z ${ctx.residual_z.toFixed(2)}`,
  ].filter(Boolean).join("  ");
  const tags = channels(ctx.event_kind || "")
    .map((c) => `<span class="chip">${esc(c)}</span>`).join("");
  const notes = [ctx.coverage_check || "", ctx.continuity_check || ""].filter(Boolean);
  return `<div class="explain">
    <div class="explain__k">${esc(heading)}</div>
    ${showDay ? `<div class="explain__day">${esc(day)}</div>` : ""}
    ${prose ? `<div class="explain__t">${esc(prose)}</div>` : ""}
    ${notes.length ? `<div class="explain__t dim">${esc(notes.join(" "))}</div>` : ""}
    <div class="chips">${tags}</div></div>`;
}

function actions(item, key, openKey, ctx) {
  const open = openKey === key;
  return `<div class="actions">
      <a class="btn" href="${esc(item.url)}" target="_blank" rel="noopener">${
        esc(t("news.readfull"))} ↗</a>
      ${hasExplain(ctx) ? `<button class="btn" type="button" data-explain="${
        esc(key)}" aria-pressed="${open}">${esc(t("news.explain"))}</button>` : ""}
    </div>`;
}

/* ------------------------------------------------------------------ News */
// Expand and collapse always mutate the DOM **in place**, never a full render():
// a full repaint flashes Loading first, then disposes and rebuilds every chart
// (the user explicitly rejected that behaviour). A full render is reserved for
// route, language, theme and model/window changes, where the data really changed.
function bindExplainButtons(scope, htmlOf) {
  scope.querySelectorAll("[data-explain]").forEach((b) => {
    b.onclick = (ev) => {
      ev.stopPropagation();
      const k = b.dataset.explain;
      const host = b.closest(".expand") || b.closest(".pairnews__item");
      if (!host) return;
      const existing = host.querySelector(".explain");
      const wasOpen = !!existing;
      scope.querySelectorAll(".explain").forEach((node) => node.remove());
      state.openExplain = null;
      scope.querySelectorAll("[data-explain]").forEach((x) =>
        x.setAttribute("aria-pressed", "false"));
      if (!wasOpen) {
        state.openExplain = k;
        b.setAttribute("aria-pressed", "true");
        host.insertAdjacentHTML("beforeend", htmlOf(k));
      }
    };
  });
}

// The evidence line keeps only the date and the pair (2026-09-02 ruling): a
// residual printed beside each story reads as if that story contributed that many
// bp on its own, which uses layout to re-imply the causality that check 4 forbids
// in the prose. The day's residual is shown once on the flagged-day heading row
// and once in the sidebar list.
function evidenceLine(e) {
  return t("news.evline", { pair: label(e.pair), date: e.date });
}

function storyExpandHtml(s, key) {
  const summary = distinctSummary(s);
  return `<div class="expand">
    <div class="expand__top">
      <div class="expand__text">
        ${metaLine(s, (s.latest && s.latest.y_bp != null)
          ? (s.latest.y_bp > 0 ? "usd up" : "usd down") : null)}
        ${summary ? `<div class="summary">${esc(summary)}</div>` : ""}
        ${(s.evidence || []).map((e) =>
          `<div class="hint">${esc(evidenceLine(e))}</div>`).join("")}
        ${eventSourcesHtml(s)}
      </div>
      ${actions(s, key, state.openExplain, (s.context || {})[(s.pairs || [])[0]])}
    </div>
    ${state.openExplain === key
      ? explainBlock((s.context || {})[(s.pairs || [])[0]], t("explain.head"))
      : ""}
  </div>`;
}

function storyRowHtml(s, key, ordinal) {
  const open = state.openStory === key;
  const tags = (s.pairs || []).map((p) =>
    `<span class="ptag">${esc(label(p))}</span>`).join("");
  const lat = s.latest || {};
  return `<div class="story">
    <button class="storyrow" type="button" data-story="${esc(key)}" aria-expanded="${open}">
      <div class="body">
        <div class="title">${esc(s.title)}</div>
        <div class="storymeta"><div class="pairtags">${tags}</div><time>${esc(lat.date || '')}</time></div>
      </div>
      <span class="news-row-toggle" aria-hidden="true">+</span>
    </button>
    ${open ? storyExpandHtml(s, key) : ""}
  </div>`;
}

function eventSourcesHtml(item) {
  const sources = (item.duplicates || []).filter(s => /^https?:\/\//i.test(s.url || ''));
  if (!sources.length) return '';
  return `<details class="event-sources"><summary>${esc(t('news.relatedsources'))} (${sources.length})</summary>${sources.map(s => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}<small>${esc(s.source || '')} · ${esc(s.published || '')} ↗</small></a>`).join('')}</details>`;
}

function compactNews(rows, limit) {
  if (rows.length <= limit) return rows.join('');
  return rows.slice(0,limit).join('') + `<details class="news-more"><summary>${esc(t('news.moreevents'))} (${rows.length-limit})</summary>${rows.slice(limit).join('')}</details>`;
}

function flaggedGroupsHtml(stories) {
  const groups = new Map();
  stories.forEach(s => {
    const key = `${s.latest?.date || s.published || ''}:${(s.pairs || []).slice().sort().join(',')}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  });
  let ordinal = 0;
  return compactNews([...groups.values()].map(items => {
    const rows = items.map(s => storyRowHtml(s, 's:'+s.url, ++ordinal));
    return rows[0] + (rows.length>1 ? `<details class="news-more news-coverage"><summary>${esc(t('news.sameflag'))} (${rows.length-1})</summary><p class="stack-note">${esc(t('news.sameflagnote'))}</p>${rows.slice(1).join('')}</details>` : '');
  }), 5);
}

function headlineExpandHtml(h, key) {
  const summary = distinctSummary(h);
  return `<div class="expand">
    <div class="expand__top">
      <div class="expand__text">
        ${metaLine(h, h.direction)}
        ${summary ? `<div class="summary">${esc(summary)}</div>` : ""}
        ${eventSourcesHtml(h)}
      </div>
      ${actions(h, key, state.openExplain, null)}
    </div>
  </div>`;
}

async function pageNews(view, isCurrent, context) {
  // The pipeline heartbeat for the health panel rides on the same overview request
  // the FX page makes (canonical window and model), so a static build has the file
  const win = (state.meta && state.meta.default_window) || 126;
  const model = (state.meta && state.meta.default_model) || "ols";
  const [news, overview, operations] = await Promise.all([
    api("/news"),
    api(`/overview?window=${win}&model=${model}`).catch(() => null),
    api('/briefing/operations').catch(() => null),
  ]);
  if (!isCurrent()) return;
  state.pipeline = overview ? overview.status_digest : null;
  const pairs = (state.meta.pairs || []).slice()
    .sort((a, b) => PAIR_ORDER.indexOf(a) - PAIR_ORDER.indexOf(b));
  const stories = news.week.items;
  const fb = news.fallback;
  const fbStories = fb ? fb.items : [];

  // Exception rule (2026-09-02 ruling 4): a source cited by that day's commentary
  // is always kept whatever its kind, because it is part of the commentary's
  // evidence chain; only uncited opinion pieces go into the fold (by construction
  // the current list is entirely cited).
  const keepInline = (st) => st.cited || st.kind !== "opinion";
  // Flagged-day list for the sidebar and the heading row: each pair-day appears
  // once, and these are the only two slots where the day's residual is shown
  // (heading row + sidebar); it no longer appears on the list rows.
  const flaggedRows = [];
  const seenFlag = new Set();
  [...stories, ...fbStories].forEach((st) => (st.evidence || []).forEach((e) => {
    const k = e.date + e.pair;
    if (!seenFlag.has(k)) { seenFlag.add(k); flaggedRows.push(e); }
  }));
  flaggedRows.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const flaggedOpinions = [...stories, ...fbStories].filter((st) => !keepInline(st));

  const byKey = new Map();
  stories.forEach((s) => byKey.set("s:" + s.url, s));
  fbStories.forEach((s) => byKey.set("f:" + s.url, s));

  // With no story inside the week window, fall back to the most recent flagged
  // day, but **always with its date**, never passing it off as this week
  const inlineStories = stories.filter(keepInline);
  const storyRows = inlineStories.length
    ? flaggedGroupsHtml(inlineStories)
    : `<p class="empty">${esc(t("news.emptyweek"))}</p>` + (fb ? `
      <details class="archive">
        <summary>${esc(t("news.fallback.title", { date: fb.date }))}</summary>
        <div class="between">
          <h2 class="sec">${esc(t("news.fallback.title", { date: fb.date }))}</h2>
          <div class="hint nowrap">${esc(flaggedRows
            .filter((e) => e.date === fb.date)
            .map((e) => t("news.dayres", {
              pair: label(e.pair), bp: fmtBp1(e.residual_bp),
              z: e.residual_z == null ? "n/a" : e.residual_z.toFixed(2),
            })).join("; "))}</div>
        </div>
        <p class="stack-note">${esc(t("news.fallback.note"))}</p>
        <div class="col">${fbStories.filter(keepInline).map((s, i) =>
          storyRowHtml(s, "f:" + s.url, i + 1)).join("")}</div>
      </details>` : "");

  const heads = news.today.items;
  const earlier = (news.earlier && news.earlier.items) || [];
  const opinions = [
    ...(((news.opinions || {}).items) || []),
    ...flaggedOpinions.map((st) => ({
      url: st.url, title: st.title, source: st.source,
      published: (st.latest || {}).date || st.published, pairs: st.pairs,
    })),
  ];
  // Headlines are a snapshot taken at fetched_at, whether the server fetched them
  // under its TTL or the build did it once in the evening; the page says when
  // rather than calling them live (2026-09-04 ruling, honest downgrade)
  const isFetched = news.today.mode === "fetched";
  const fetchedAt = news.today.fetched_at ? stampLabel(news.today.fetched_at) : "";
  const headlineRow = (h, key, groupDate=null) => {
    const open = state.openHeadline === key;
    const chips = (h.pairs || []).map((p) =>
      `<span class="ptag">${esc(label(p))}</span>`).join("");
    return `<div class="hline">
      <button class="hrow" type="button" data-headline="${esc(key)}" aria-expanded="${open}">
        <div class="hcontent"><div class="t">${esc(h.title)}</div>
          <div class="hmeta"><span class="src">${esc(h.source || '')}</span>${h.published && h.published!==groupDate ? `<time class="when">${esc(h.published)}</time>` : ''}${chips ? `<span class="hchips">${chips}</span>` : ''}</div></div>
        <span class="news-row-toggle" aria-hidden="true">+</span>
      </button>
      ${open ? headlineExpandHtml(h, key) : ""}
    </div>`;
  };
  // The empty state distinguishes the cause: the feeds could not be read; they
  // were read but nothing carries today's date; or nothing was fetched at all
  const emptyMsg = (news.today.errors || []).length ? t("news.feedfail")
    : isFetched ? t("news.notodayyet") : t("news.empty");
  const headRows = heads.length
    ? compactNews(heads.map((h, i) => headlineRow(h, "h:" + i, news.today.date)), 4)
    : `<p class="empty">${esc(emptyMsg)}</p>`;
  const earlierRows = earlier.map((h, i) => headlineRow(h, "e:" + i)).join("");
  const opinionRows = opinions.map((h, i) => headlineRow(h, "o:" + i)).join("");

  const minis = pairs.map((p) => `<button class="mini" type="button" data-mini="${p}" aria-describedby="mini-note">
      <div class="mini__head">
        <div class="mini__name">${esc(label(p))}</div>
        <div class="mini__chg" data-chg="${p}"></div>
      </div>
      <div class="mini__px" data-px="${p}"></div>
      <div class="mini__spark" data-spark="${p}" aria-hidden="true"></div>
      <div class="mini__basis"><span data-mini-basis>${esc(t("mini.pending"))}</span><span class="mini__date" data-mini-date hidden></span></div>
    </button>`).join("");

  commitView(view, `
    ${pageHeading({title: t("news.page.title"), className: "headrow news-header",
      meta: marketStamp(news.as_of) + subscriptionHtml(news.subscription)})}
    <div class="news">
      <section class="news__main">
        ${briefingBoardHtml(news.briefing, news.briefing_archive, build)}
        ${briefingOperationsHtml(operations)}
        <section class="news-headlines col gap14">
          <div class="between news-section-head"><h2 class="sec">${esc(t('news.today.plain'))}</h2><time>${esc(news.today.date || '')}</time></div>
          <div class="col">${headRows}</div>
          <div class="news-tools">
          ${earlier.length ? `<details class="news-more"><summary>${esc(t("news.earlier"))} (${earlier.length})</summary><div class="col gap14">
            <div class="col">${earlierRows}</div>
            <p class="stack-note">${esc(t("news.earliernote"))}</p>
          </div></details>` : ""}
          ${opinions.length ? `
          <button class="opfold" type="button" id="opfold" aria-expanded="${state.opinionsOpen}">
            <i>${state.opinionsOpen ? "\u25be" : "\u25b8"}</i>
            ${esc(t("news.opinions"))} (${opinions.length})
          </button>
          <div class="col" id="opbody" ${state.opinionsOpen ? "" : "hidden"}>
            ${opinionRows}
            <p class="stack-note">${esc(t("news.opinionsnote"))}</p>
          </div>` : ""}
          <details class="news-guide news-feed-details"><summary>${esc(t('news.feed.details'))}</summary>
            ${fetchedAt ? `<p class="stack-note">${esc(t('news.fetchedat',{time:fetchedAt}))}</p>` : ''}
            ${isFetched ? `<p class="stack-note">${esc(t('news.fetchednote'))}</p>` : ''}
          </details></div>
        </section>
        <section class="news-flagged col gap14">
          <h2 class="sec">${esc(t('news.week.title'))}</h2>
          <div class="col">${storyRows}</div>
          <details class="news-guide"><summary>${esc(t('news.readingguide'))}</summary>
            ${news.week_start ? `<p class="stack-note">${esc(t('news.week.window',{start:news.week_start,end:news.week_end}))}</p>` : ''}
            <p class="stack-note">${esc(t('news.week.blurb'))}</p><p class="stack-note">${esc(t('news.groupingnote'))}</p>
          </details>
        </section>
        ${driversHtml(news.drivers)}
      </section>
      <aside class="news__side">
        <div class="col gap14">
          <h3 class="side">${esc(t("news.side.pairs"))}</h3>
          <p class="mini-board__asof" data-mini-asof>${esc(t("mini.pending"))}</p>
          <div class="minigrid">${minis}</div>
          <details class="mini-guide"><summary>${esc(t("mini.guide"))}</summary><p class="mini-board__note" id="mini-note">${esc(t("mini.note"))}</p></details>
        </div>
        ${news.briefing?.calendar ? '' : calendarHtml(news.release_calendar)}
        <details class="news-guide news-residual-details"><summary>${esc(t('news.residual.details'))}</summary><div class="col gap14">
          ${flaggedRows.length ? flaggedRows.slice(0, 6).map((e) => `
            <div class="between hint"><span>${esc(e.date)} ${esc(label(e.pair))}</span>
              <span style="color:${(e.residual_bp || 0) > 0 ? "var(--up)" : "var(--down)"}">${
                fmtBp1(e.residual_bp)} bp</span></div>`).join("")
            : `<p class="empty">${esc(t("news.side.noflag"))}</p>`}
          <p class="stack-note">${esc(t("news.side.note"))}</p>
        </div></details>
        <details class="news-guide"><summary>${esc(t('news.systemdetails'))}</summary>${healthPanel()}</details>
      </aside>
    </div>`, context);

  bindBriefingBoard(view, news.briefing, news.briefing_archive, build);
  bindBriefingOperations(view, operations);
  bindSubscription(view);
  const explainHtmlFor = (k) => {
    const s = byKey.get(k);                    // headlines have no Explain button; a miss is empty
    if (!s) return "";
    return explainBlock((s.context || {})[(s.pairs || [])[0]], t("explain.head"));
  };

  view.querySelectorAll("[data-story]").forEach((b) => {
    b.onclick = () => {
      const key = b.dataset.story;
      const wasOpen = state.openStory === key;
      view.querySelectorAll(".story > .expand").forEach((n) => n.remove());
      view.querySelectorAll("[data-story]").forEach((x) =>
        x.setAttribute("aria-expanded", "false"));
      state.openStory = null;
      state.openExplain = null;
      if (!wasOpen) {
        state.openStory = key;
        b.setAttribute("aria-expanded", "true");
        b.insertAdjacentHTML("afterend", storyExpandHtml(byKey.get(key), key));
        bindExplainButtons(b.parentElement, explainHtmlFor);
      }
    };
  });
  const headlineByKey = (key) =>
    (key[0] === "o" ? opinions : key[0] === "e" ? earlier : heads)[Number(key.slice(2))];
  const fold = view.querySelector("#opfold");
  if (fold) {
    fold.onclick = () => {
      state.opinionsOpen = !state.opinionsOpen;
      const body = view.querySelector("#opbody");
      body.hidden = !state.opinionsOpen;
      fold.setAttribute("aria-expanded", String(state.opinionsOpen));
      fold.querySelector("i").textContent = state.opinionsOpen ? "\u25be" : "\u25b8";
    };
  }
  view.querySelectorAll("[data-headline]").forEach((b) => {
    b.onclick = () => {
      const key = b.dataset.headline;
      const wasOpen = state.openHeadline === key;
      view.querySelectorAll(".hline > .expand").forEach((n) => n.remove());
      view.querySelectorAll("[data-headline]").forEach((x) =>
        x.setAttribute("aria-expanded", "false"));
      state.openHeadline = null;
      state.openExplain = null;
      if (!wasOpen) {
        state.openHeadline = key;
        b.setAttribute("aria-expanded", "true");
        b.insertAdjacentHTML("afterend", headlineExpandHtml(headlineByKey(key), key));
        bindExplainButtons(b.parentElement, explainHtmlFor);
      }
    };
  });
  // After a full repaint (language or theme switch) that arrives with a block
  // already expanded, Explain has to be rebound too
  bindExplainButtons(view, explainHtmlFor);
  view.querySelectorAll("[data-mini]").forEach((b) => {
    b.onclick = () => {
      state.openPair = b.dataset.mini;
      state.focusPair = b.dataset.mini;
      state.openExplain = null;
      location.hash = "#/fx";
    };
  });

  const miniAsOf = view.querySelector("[data-mini-asof]");
  const miniCards = [...view.querySelectorAll("[data-mini]")];
  await Promise.all(pairs.map(async (p) => {
    const card = miniCards.find((el) => el.dataset.mini === p);
    const q = (state.quotes && state.quotes.items.find((x) => x.pair === p)) || null;
    const chg = card.querySelector(`[data-chg="${p}"]`);
    const px = card.querySelector(`[data-px="${p}"]`);
    const basis = card.querySelector("[data-mini-basis]");
    const date = card.querySelector("[data-mini-date]");
    if (q) {
      chg.textContent = t("mini.daily") + " " + fmtPct(q.chg_pct);
      chg.style.color = dirColor(q.direction);
      px.textContent = fmtLevel(q.last, q.digits);
      date.textContent = q.date || t("mini.nodate");
      card.dataset.quoteDate = q.date || "";
    } else {
      chg.textContent = t("mini.daily") + " n/a";
      px.textContent = "n/a";
      date.textContent = t("mini.nodate");
    }
    try {
      const data = await api(`/market/series/${p}?range=5d`);
      if (!card.isConnected) return;
      const observed = CH.sparkObservation(data);
      if (observed) {
        chg.textContent = t("mini.daily") + " " + fmtPct(observed.changePct);
        chg.style.color = dirColor(observed.direction);
        px.textContent = fmtLevel(observed.last, data.digits ?? 4);
        date.textContent = observed.date;
        card.dataset.quoteDate = observed.date;
        const description = t("mini.description", { pair: label(p), price: px.textContent,
          change: fmtPct(observed.changePct), date: observed.date, previous: observed.previousDate,
          start: observed.startDate, count: observed.count });
        card.setAttribute("aria-label", description);
        card.title = description;
        basis.textContent = t("mini.points", { count: observed.count });
        mount(card.querySelector(`[data-spark="${p}"]`), CH.sparkOption(data), "spark:" + p);
        return;
      }
    } catch (e) { /* Keep the dated quote fallback; never imply a missing chart is flat. */ }
    basis.textContent = t("mini.unavailable");
  }));
  if (!miniAsOf.isConnected) return;
  const dates = miniCards.map((card) => card.dataset.quoteDate || "");
  const sameDate = dates.length > 0 && dates.every((date) => date && date === dates[0]);
  miniAsOf.textContent = sameDate ? t("mini.asof", { date: dates[0] })
    : dates.some(Boolean) ? "" : t("mini.nodate");
  miniAsOf.hidden = !sameDate && dates.some(Boolean);
  miniCards.forEach((card) => { card.querySelector("[data-mini-date]").hidden = sameDate; });
}

/* ------------------------------------------------------------------ FX */
function composeRead(daily) {
  const movers = (daily.facts && daily.facts.movers) || [];
  if (!movers.length) return t("read.unavailable");
  const top = movers[0];
  const parts = [
    t("read.lead", { pair: label(top.pair), move: fmtBp1(top.y == null ? null : top.y * 1e4) + " bp (" + t("return.log") + ")" }),
    t("read.split", {
      pair: label(top.pair),
      sys: fmtBp1(top.systematic == null ? null : top.systematic * 1e4),
      exo: fmtBp1(top.exogenous == null ? null : top.exogenous * 1e4),
      res: fmtBp1(top.residual == null ? null : top.residual * 1e4),
    }),
  ];
  const widest = movers.slice().sort((a, b) =>
    Math.abs(b.residual_z || 0) - Math.abs(a.residual_z || 0))[0];
  parts.push(widest && Math.abs(widest.residual_z || 0) >= 1.5
    ? t("read.residual", { pair: label(widest.pair), z: widest.residual_z.toFixed(2) })
    : t("read.quiet"));
  return parts.join(" ");
}

// Robustness chips: all three agree / Ridge diverges / Lasso reselects / Lasso
// abstains. When Ridge and Lasso cross the line at the same time both chips are
// shown side by side, never merged (2026-09-03 ruling 5).
// A chip is not an alert and does not feed the status colour; with too little
// data nothing is rendered, rather than faking agreement.
function robustnessTip(st) {
  const num = (v) => (v == null ? "n/a" : v.toFixed(2));
  return t("robust.tip", { r: num(st.d_ridge_n1), l: num(st.d_lasso_n1) });
}

function robustnessChips(st) {
  if (!st || !st.available) return "";
  const tip = robustnessTip(st);
  if (st.agree) {
    return `<span class="rchip rchip--ok" title="${esc(t("robust.agree"))} · ${esc(tip)}">${esc(t("robust.agree"))}</span>`;
  }
  return (st.states || []).map((k) => {
    if (k === "ridge_diverge") {
      return `<span class="rchip rchip--ridge" title="${esc(tip)}">${esc(t("robust.ridge"))}</span>`;
    }
    if (k === "lasso_reselect") {
      return `<span class="rchip rchip--lasso" title="${esc(tip)}">${esc(t("robust.lasso"))}</span>`;
    }
    const run = st.abstain_run_days > 1 ? ` ${st.abstain_run_days}d` : "";
    return `<span class="rchip rchip--abstain" title="${esc(tip)}">${esc(t("robust.abstain"))}${esc(run)}</span>`;
  }).join("");
}

function meterOf(row) {
  const values = [row?.systematic, row?.exogenous, row?.residual];
  if (!values.every(Number.isFinite)) return {state: "unavailable", shares: [null, null, null]};
  const sizes = values.map(Math.abs), total = sizes.reduce((sum, value) => sum + value, 0);
  if (!Number.isFinite(total)) return {state: "unavailable", shares: [null, null, null]};
  return total > 0 ? {state: "available", shares: sizes.map(value => value / total)}
    : {state: "empty", shares: [null, null, null]};
}

function leadingFactorsHtml(values, scale = 1) {
  const factors = rankedContributions(values);
  return `<div class="leading-factors"><span>${esc(t("drivers.leading"))}</span>${
    factors.length ? factors.map(([key, value]) => {
      const name = t("factor." + key);
      return `<span>${esc(name === "factor." + key ? key : name)} <b>${fmtBp1(value * scale)} bp</b></span>`;
    }).join("") : `<span>${esc(t("drivers.empty"))}</span>`}</div>`;
}

function layoutControl(layout) {
  const button = (mode, path) => {
    const name = esc(t("fx."+mode));
    return `<button type="button" data-layout="${mode}" aria-label="${name}" title="${name}" aria-pressed="${layout===mode}">
      <svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="${path}"/></svg>
    </button>`;
  };
  return `<div class="layout-switch" role="group" aria-label="${esc(t("fx.layout"))}">
    ${button("cards","M2 2h5.5v5.5H2z M10.5 2H16v5.5h-5.5z M2 10.5h5.5V16H2z M10.5 10.5H16V16h-5.5z")}
    ${button("table","M1 3h3m2 0h11M1 9h3m2 0h11M1 15h3m2 0h11")}
  </div>`;
}

// Each column keeps its sign. Rank contributions by magnitude so a large
// negative surprise is as easy to find as a large positive one.
function dailyTable(rows, sharedProvisional) {
  const {key, direction} = state.dailySort;
  const groups = ["systematic","exogenous","residual"];
  const magnitude = groups.includes(key);
  const field = row => magnitude && Number.isFinite(row[key]) ? Math.abs(row[key]) : row[key];
  const sorted = rows.slice().sort((a,b) => {
    if (key === "pair") return direction*a.pair.localeCompare(b.pair);
    const x = field(a), y = field(b);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return Number.isFinite(y)-Number.isFinite(x);
    return direction*(x-y) || a.pair.localeCompare(b.pair);
  });
  const column = (name, title, short) => {
    const active = name === key;
    const order = active ? direction===1 ? "ascending" : "descending" : "none";
    const full = active && groups.includes(name) ? "|"+title+"|" : title;
    const tip = groups.includes(name) ? title+" · "+t("fx.absolute") : title;
    return `<th scope="col" aria-sort="${order}"><button type="button" data-daily-sort="${name}" title="${esc(tip)}" aria-label="${esc(tip)}">
      <span>${esc(full)}</span><span>${esc(short||title)}</span>${active ? direction===1 ? " ↑" : " ↓" : ""}
    </button></th>`;
  };
  const max = Math.max(0,...rows.flatMap(row => groups.map(g => Number.isFinite(row[g]) ? Math.abs(row[g]) : 0)));
  const cell = v => Number.isFinite(v) ? fmtBp1(v*1e4) : "—";
  const bar = v => {
    const w = Number.isFinite(v) && max ? 50*Math.abs(v)/max : 0;
    return `<td><span class="daily-value"><span aria-hidden="true"><i style="width:${w}%;${v<0?"right":"left"}:50%;background:${dirColor(v)}"></i></span>${cell(v)}</span></td>`;
  };
  const body = sorted.map(row => {
    const top = rankedContributions(row.contributions)[0];
    return `<tr>
      <th scope="row"><a href="#/research/${esc(row.pair)}"><i style="background:var(--${esc(row.pair)})"></i>${esc(label(row.pair))}<span aria-hidden="true">↗</span></a>
        ${row.provisional && !sharedProvisional ? `<small>${esc(t("quote.provisional"))}</small>` : ""}
      </th>
      <td style="color:${dirColor(row.y)}">${cell(row.y)}</td>
      ${groups.map(group => bar(row[group])).join("")}
      <td>${Number.isFinite(row.r2_full) ? row.r2_full.toFixed(3) : "—"}</td>
      <td>${top ? `<span>${esc(t("factor."+top[0]) === "factor."+top[0] ? top[0] : t("factor."+top[0]))}</span> ${cell(top[1])}` : "—"}</td>
    </tr>`;
  }).join("");
  return `<table class="daily-table" aria-label="${esc(t("fx.breakdown"))} · ${esc(t("return.log"))} bp">
    <thead><tr>${column("pair",t("attr.pair"))}${column("y",t("attr.move")+" (bp)","bp")}
    ${column("systematic",t("sys"),t("fx.shortSys"))}${column("exogenous",t("exo"),t("fx.shortExo"))}
    ${column("residual",t("res"),t("fx.shortRes"))}${column("r2_full",t("fx.fit"))}
    <th scope="col">${esc(t("fx.driver"))}</th></tr></thead><tbody>${body}</tbody>
  </table>`;
}

function cardHtml(pair, row, counts, robust, quotes = state.quotes, sharedProvisional = false) {
  const q = (quotes && quotes.items.find((x) => x.pair === pair)) || null;
  const agreed = robust?.available && robust.agree;
  const comparison = agreed ? t("robust.agree")+" · "+robustnessTip(robust) : "";
  const meter = meterOf(row), [ms, me, mr] = meter.shares;
  const open = state.openPair === pair;
  const n = counts[pair] || 0;
  const range = state.ranges[pair] || "6m";
  return `<div class="card" role="button" tabindex="0" data-card="${pair}"
    aria-expanded="${open}">
    <div class="card__head">
      <div class="card__name" ${agreed ? `title="${esc(comparison)}"` : ""}><i style="background:var(--${pair})"></i>${esc(label(pair))}</div>
      ${agreed ? "" : robustnessChips(robust)}
      ${residualFlag(row) ? `<span class="rchip rchip--residual">${esc(t("residual.large"))}</span>` : ""}
      ${row?.provisional && !sharedProvisional ? `<span class="tag">${esc(t("quote.provisional"))}</span>` : ""}
      ${n ? `<div class="card__news">${n} ${esc(t("fx.stories"))}</div>` : ""}
    </div>
    <div class="card__px">
      <div class="card__last">${q ? fmtLevel(q.last, q.digits) : "n/a"}</div>
      <div class="card__chg" style="color:${dirColor(row?.y || 0)}">${
        fmtBp1(row?.y == null ? null : row.y * 1e4)} bp <small>${esc(t("return.log"))}</small></div>
    </div>
    <div class="card__basis"><span title="${esc(t("price.daily"))}">1D ${q ? fmtPct(q.chg_pct) : "n/a"}</span>
      <span>${esc(t("fx.fit"))} ${row && row.r2_full != null ? row.r2_full.toFixed(3) : "n/a"}</span></div>
    <div class="plot">
      <div class="plot__main">
        <div class="plot__box" data-chart="${pair}"></div>
        <div class="plot__x" data-xaxis="${pair}"></div>
      </div>
      <div class="plot__axis" data-yaxis="${pair}"></div>
    </div>
    <div class="ranges" data-ranges="${pair}" role="group" aria-label="${esc(t("fx.price.range", {pair: label(pair)}))}">
      ${RANGES.map((r) =>
      `<button type="button" data-r="${r}" aria-pressed="${r === range}">${
        esc(t("range." + r))}</button>`).join("")}</div>
    <div class="col gap12 card__attribution">
      <div class="meter" data-meter-state="${meter.state}">${["systematic", "exogenous", "residual"].map((group, index) =>
        meter.shares[index] > 0 ? `<i class="meter__segment meter__segment--${group}" style="flex-grow:${meter.shares[index]};flex-basis:0"></i>` : "").join("")}</div>
      ${meter.state !== "available" ? `<p class="meter-note">${esc(t("meter." + meter.state))}</p>` : ""}
      <div class="split">
        <div><i class="split__swatch--systematic"></i>${esc(t("sys"))} <b>${fmtBp1(row?.systematic == null ? null : row.systematic * 1e4)} bp</b> <small>(${fmtShare(ms)})</small></div>
        <div><i class="split__swatch--exogenous"></i>${esc(t("exo"))} <b>${fmtBp1(row?.exogenous == null ? null : row.exogenous * 1e4)} bp</b> <small>(${fmtShare(me)})</small></div>
        <div><i class="split__swatch--residual"></i>${esc(t("res"))} <b>${fmtBp1(row?.residual == null ? null : row.residual * 1e4)} bp</b> <small>(${fmtShare(mr)})</small></div>
      </div>
    </div>
    ${leadingFactorsHtml(row?.contributions, 1e4)}
    <a class="card__research" href="#/research/${pair}">${esc(t("research.open"))} ↗</a>
  </div>`;
}

function pairNewsHtml(pair, feed) {
  const items = feed.items || [];
  const body = pairNewsDaysHtml(pair, feed, {esc, t, label, fmtBp1, metaLine, hasExplain, explainBlock,
    dayState: state.pairNewsViews[pair]});
  const headlines = feed.headlines || [];
  const todayBlock = headlines.length ? `
    <div class="pairnews__today">
      <div class="between"><h3 class="side">${esc(t("news.recent"))}</h3>
        ${feed.headlines_fetched_at ? `<span class="tag">${esc(t("news.fetchedat",
          { time: stampLabel(feed.headlines_fetched_at) }))}</span>` : ""}</div>
      ${headlines.map((h) => `<a class="headline" href="${esc(h.url)}"
          target="_blank" rel="noopener">
        <span class="when">${esc(h.published || "")}</span>
        <span class="t">${esc(h.title)}</span>
        <span class="src">${esc(h.source || "")} ↗</span></a>`).join("")}
    </div>` : "";
  return `<div class="pairnews">
    <div class="pairnews__head">
      <h2 class="sec">${esc(t("fx.newsmoving", { pair: label(pair) }))}</h2>
      <div class="hint">${feed.count ?? items.length} ${esc(t("fx.storiesweek"))}</div>
    </div>
    <div class="col">${body}</div>
    ${todayBlock}
  </div>`;
}

function helpGridHtml() {
  return `<div class="helpgrid">
    <p class="stack-note helpgrid__note">${esc(t("fx.absolute"))}</p>
    <div>
      <div class="k" style="color:var(--sys)">${esc(t("sys")).toUpperCase()}</div>
      <div class="t">${esc(t("legend.sys"))}</div></div>
    <div>
      <div class="k" style="color:var(--exo)">${esc(t("exo")).toUpperCase()}</div>
      <div class="t">${esc(t("legend.exo"))}</div></div>
    <div>
      <div class="k" style="color:var(--res)">${esc(t("res")).toUpperCase()}</div>
      <div class="t">${esc(t("legend.res"))}</div></div>
    <div>
      <div class="k" style="color:var(--b-rates)">${esc(t("ctl.window"))} 63 / 126 / 252</div>
      <div class="t">${esc(t("legend.window"))}</div></div>
    <div>
      <div class="k" style="color:var(--b-risk)">${esc(t("ctl.model"))} OLS / RIDGE / LASSO</div>
      <div class="t">${esc(t("legend.model"))}</div></div>
  </div>`;
}

function pairRowAnchor(view, pair) {
  const cards = [...view.querySelectorAll(".cards > [data-card]")];
  const index = cards.findIndex(card => card.dataset.card === pair);
  if (index < 0) return null;
  // Layout coordinates ignore the reveal animation's visual translation.
  const top = cards[index].offsetTop;
  let end = index;
  while (end + 1 < cards.length && Math.abs(cards[end + 1].offsetTop - top) < 1) end++;
  return cards[end];
}

function repositionPairPanel() {
  if (document.body.dataset.page !== "fx" || !state.openPair) return;
  const view = document.getElementById("view"), panel = view.querySelector(".pairnews");
  if (!panel) return;
  const focused = panel.contains(document.activeElement) ? document.activeElement : null;
  // Remove only the detail panel while measuring the current CSS grid. Its old
  // position must not force a partial row after a viewport breakpoint changes.
  panel.remove();
  const anchor = pairRowAnchor(view, state.openPair);
  if (anchor) {
    anchor.after(panel);
    focused?.focus({preventScroll: true});
  }
}

async function pageFX(view, isCurrent, context) {
  // The FX page is pinned to the canonical basis OLS@126 (2026-09-02 user ruling:
  // the switches stay on Attribution only)
  const win = (state.meta && state.meta.default_window) || 126;
  const model = (state.meta && state.meta.default_model) || "ols";
  const qs = `?window=${win}&model=${model}`;
  const [overview, daily, attribution] = await Promise.all([
    api("/overview" + qs), api("/narrative/daily" + qs), api("/attribution/weekly" + qs),
  ]);
  if (!isCurrent()) return;
  const counts = attribution.story_counts || {};
  const byPair = {};
  overview.pairs.forEach((p) => { byPair[p.pair] = p; });
  const pairs = PAIR_ORDER.filter((p) => byPair[p]).length
    ? PAIR_ORDER.filter((p) => byPair[p]) : overview.pairs.map((p) => p.pair);

  let feed = null, feedPair;
  do {
    feedPair = state.openPair;
    feed = null;
    if (feedPair) {
      try { feed = await api(`/pairs/${feedPair}/news`); }
      catch (e) { feed = { items: [] }; }
    }
    if (!isCurrent()) return;
  } while (feedPair !== state.openPair);
  if (!isCurrent()) return;

  const robust = overview.robustness || {};
  const quotes = context.quoteSnapshot;
  const sharedProvisional = pairs.length > 0 && pairs.every(p => byPair[p]?.provisional);
  if (state.focusPair) state.dailyLayout = "cards";
  const asTable = state.dailyLayout === "table";
  const table = () => dailyTable(pairs.map(pair => byPair[pair]),sharedProvisional);
  const grid = pairs.map(p => cardHtml(p, byPair[p], counts, robust[p], quotes, sharedProvisional));
  const helpers = {esc,t,zh:getLang()==="zh",label,fmtLevel,fmtPct,dirColor,mount};
  // Only share identical price requests within this render, never across snapshots.
  const requests = new Map();
  const load = (pair,range) => {
    const path = `/market/series/${pair}?range=${range}`;
    if (!requests.has(path)) requests.set(path,api(path).then(row => {
      if (!CH.sparkObservation(row)) requests.delete(path);
      return row;
    }).catch(err => { requests.delete(path); throw err; }));
    return requests.get(path);
  };

  commitView(view, `
    <div class="fx-layout">
      ${comparisonShell(helpers,state.compare)}
      <div class="fx-section">
        <h2>${esc(t("fx.breakdown"))}</h2>
        <time class="fx-model" data-as-of="${esc(overview.as_of || "")}">${esc(overview.as_of || t("page.data.unavailable"))}</time>
        <span class="fx-model" title="${esc(t("page.fx.basis", {model: model.toUpperCase(), window: win}))}">${esc(model.toUpperCase())} · ${esc(win)}</span>
        ${sharedProvisional ? `<span class="fx-preview">${esc(t("quote.provisional"))}</span>` : ""}
        <div class="fx-tools">
          <button type="button" aria-controls="fx-read" aria-expanded="false">${esc(t("read.title"))}</button>
          <a href="#/attribution">${esc(t("fx.all"))} ↗</a>
        </div>
        ${layoutControl(state.dailyLayout)}
      </div>
      <section id="fx-read" hidden>
        <p class="read__body">${esc(composeRead(daily))}</p>
        <div class="read__note">${esc(t("read.note"))}</div>
      </section>
      <div class="daily-list" ${asTable ? "" : "hidden"}>${asTable ? table() : ""}</div>
      <div class="cards" ${asTable ? "hidden" : ""}>${grid.join("")}</div>
      <div class="helpwrap">
        <button class="helpbtn" type="button" id="helpbtn" aria-pressed="${state.helpOpen}">
          <i>?</i>${esc(t("legend.open"))}</button>
        ${state.helpOpen ? helpGridHtml() : ""}
      </div>
    </div>`, context, quotes);

  // Expand, legend and Explain all add and remove DOM in place, never a full
  // render(): a full repaint flashes Loading and disposes and rebuilds all six
  // price charts (the user explicitly rejected that behaviour)
  function bindPairPanel(pair) {
    bindPairNewsDays(view.querySelector(".pairnews"), t, (saved) => {
      state.pairNewsViews[pair] = saved;
    });
  }
  let panelRequest = 0;
  async function openPairPanel(pair) {
    const request = ++panelRequest;
    view.querySelectorAll(".pairnews").forEach((n) => n.remove());
    view.querySelectorAll("[data-card]").forEach((c) =>
      c.setAttribute("aria-expanded", String(!!pair && c.dataset.card === pair)));
    if (!pair) return;
    let f;
    try { f = await api(`/pairs/${pair}/news`); } catch (e) { f = { items: [] }; }
    if (shownContext !== context || request !== panelRequest || state.openPair !== pair) return;
    const anchor = pairRowAnchor(view, pair);
    if (!anchor) return;
    anchor.insertAdjacentHTML("afterend", pairNewsHtml(pair, f));
    bindPairPanel(pair);
  }
  if (state.openPair && feed) {
    pairRowAnchor(view, state.openPair)?.insertAdjacentHTML("afterend", pairNewsHtml(state.openPair, feed));
  }

  const readToggle = view.querySelector('[aria-controls="fx-read"]');
  readToggle.onclick = () => {
    const read = view.querySelector("#fx-read");
    read.hidden = !read.hidden;
    readToggle.setAttribute("aria-expanded", String(!read.hidden));
  };
  view.querySelector("#helpbtn").onclick = () => {
    state.helpOpen = !state.helpOpen;
    const btn = view.querySelector("#helpbtn");
    btn.setAttribute("aria-pressed", String(state.helpOpen));
    const grid = view.querySelector(".helpgrid");
    if (grid) grid.remove();
    if (state.helpOpen) btn.insertAdjacentHTML("afterend", helpGridHtml());
  };
  const toggleCard = (c, ev) => {
    // The plot area belongs to the chart's own interactions; a click on the chart
    // is not a toggle (flashing the panel away on a chart click is too abrupt)
    if (ev.target.closest("[data-ranges]") || ev.target.closest(".actions")
      || ev.target.closest(".plot") || ev.target.closest("a")) return;
    const p = c.dataset.card;
    state.openPair = state.openPair === p ? null : p;
    state.openExplain = null;
    openPairPanel(state.openPair);
  };
  view.querySelectorAll("[data-card]").forEach((c) => {
    c.onclick = (ev) => toggleCard(c, ev);
    c.onkeydown = (ev) => {
      if (ev.target !== c) return;
      if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); toggleCard(c, ev); }
    };
  });
  view.querySelectorAll("[data-ranges]").forEach((box) => {
    const pair = box.dataset.ranges;
    box.querySelectorAll("button").forEach((b) => {
      b.onclick = (ev) => {
        ev.stopPropagation();
        state.ranges[pair] = b.dataset.r;
        box.querySelectorAll("button").forEach((x) =>
          x.setAttribute("aria-pressed", String(x === b)));
        drawPrice(pair,load);
      };
    });
  });
  // After a full repaint that arrives with a panel already expanded (model,
  // window or language switch), day analysis buttons have to be rebound too
  bindPairPanel(state.openPair);
  resizeComparison = bindComparison(view,pairs,state.compare,load,helpers);
  const cards = view.querySelector(".cards"), list = view.querySelector(".daily-list");
  let drawn = false;
  function showCards() {
    if (!drawn) {
      pairs.forEach(pair => drawPrice(pair,load));
      drawn = true;
    } else {
      for (const pair of pairs) {
        charts.get("px:"+pair)?.resize();
        renderPriceLabels(pair);
      }
    }
    repositionPairPanel();
  }
  if (!asTable) showCards();
  const switcher = view.querySelector(".layout-switch");
  switcher.onclick = e => {
    const choice = e.target.closest("[data-layout]");
    if (!choice || choice.dataset.layout === state.dailyLayout) return;
    state.dailyLayout = choice.dataset.layout;
    try { localStorage.setItem("fxdash.dailyLayout",state.dailyLayout); } catch { /* session only */ }
    switcher.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed",String(b===choice)));
    cards.hidden = state.dailyLayout==="table";
    list.hidden = !cards.hidden;
    if (cards.hidden) list.innerHTML = table();
    else showCards();
  };
  list.onclick = e => {
    const key = e.target.closest("[data-daily-sort]")?.dataset.dailySort;
    if (!key) return;
    const direction = key===state.dailySort.key ? -state.dailySort.direction : key==="pair" ? 1 : -1;
    state.dailySort = {key,direction};
    list.innerHTML = table();
    list.querySelector(`[data-daily-sort="${key}"]`).focus({preventScroll:true});
  };
  const focusPair = state.focusPair;
  state.focusPair = null;
  if (focusPair) requestAnimationFrame(() => {
    const card = view.querySelector(`[data-card="${focusPair}"]`);
    if (!isCurrent() || !card?.isConnected || state.openPair !== focusPair) return;
    card.focus({preventScroll: true});
    card.scrollIntoView({block: "start"});
  });
}

function renderPriceLabels(pair) {
  const box = document.querySelector(`[data-chart="${pair}"]`);
  const axis = document.querySelector(`[data-xaxis="${pair}"]`);
  const dates = priceDates.get(pair);
  if (!box || !axis || !dates) return;
  const count = Math.max(2, Math.min(6, Math.floor(box.clientWidth / 80) + 1));
  axis.innerHTML = CH.xLabels(dates, count).map(value => `<span>${esc(value)}</span>`).join("");
}

async function drawPrice(pair, load) {
  const box = document.querySelector(`[data-chart="${pair}"]`);
  const yaxis = document.querySelector(`[data-yaxis="${pair}"]`);
  const xaxis = document.querySelector(`[data-xaxis="${pair}"]`);
  if (!box) return;
  const request = (priceRequests.get(pair) || 0) + 1;
  priceRequests.set(pair, request);
  const range = state.ranges[pair] || "6m";
  let data;
  try { data = await load(pair,range); }
  catch (e) { data = { available: false, reason: "no_cache" }; }
  // A slower earlier range, or a chart from a previous page, must not dispose
  // the current chart or replace the latest selection with its old response.
  if (!box.isConnected || priceRequests.get(pair) !== request) return;

  const old = charts.get("px:" + pair);
  if (old) { old.dispose(); charts.delete("px:" + pair); }
  priceDates.delete(pair);
  box.innerHTML = "";
  if (yaxis) yaxis.innerHTML = "";
  if (xaxis) xaxis.innerHTML = "";

  if (!data.available) {
    const msg = data.reason === "intraday_pending" ? t("chart.intraday")
      : data.reason === "too_short" ? t("chart.short") : t("chart.nocache");
    box.innerHTML = `<p class="plot__msg">${esc(msg)}</p>`;
    return;
  }
  // Ticks and the plot's min/max come from the same function, so they align exactly
  const scale = CH.priceScale(data.values);
  if (yaxis) yaxis.innerHTML = scale.ticks.map((v) => `<span>${esc(v)}</span>`).join("");
  priceDates.set(pair, data.dates);
  renderPriceLabels(pair);
  mount(box, CH.priceOption(data, scale), "px:" + pair);
}

/* ------------------------------------------------------------------ Attribution */
function divergingRow(row, order, half) {
  const segs = order.map((k) => ({
    key: k,
    value: k === "residual" ? row.residual_bp : (row.buckets || {})[k] || 0,
  })).filter((s) => s.value);
  let neg = 0, pos = 0;
  const html = segs.map((s) => {
    const w = (Math.abs(s.value) / (half * 2)) * 100;
    let left;
    if (s.value < 0) { neg += Math.abs(s.value); left = 50 - (neg / (half * 2)) * 100; }
    else { left = 50 + (pos / (half * 2)) * 100; pos += s.value; }
    return `<i style="left:${left}%;width:${w}%;background:var(--b-${s.key})"
      title="${esc(t("bucket."+s.key))} ${fmtBp1(s.value)} bp"></i>`;
  }).join("");
  return `<div class="diverge"><div class="diverge__zero"></div>${html}</div>`;
}

async function pageAttribution(view, isCurrent, context) {
  const qs = `?window=${context.window}&model=${context.model}${context.period === 5 ? "" : "&days=" + context.period}`;
  const data = await api("/attribution/weekly" + qs);
  if (!isCurrent()) return;
  const order = data.bucket_order;
  const rows = data.pairs.slice()
    .sort((a, b) => PAIR_ORDER.indexOf(a.pair) - PAIR_ORDER.indexOf(b.pair));

  let half = 1;
  rows.forEach((r) => {
    let neg = 0, pos = 0;
    order.forEach((k) => {
      const v = k === "residual" ? r.residual_bp : (r.buckets || {})[k] || 0;
      if (v < 0) neg += -v; else pos += v;
    });
    half = Math.max(half, neg, pos);
  });
  half = Math.ceil(half / 20) * 20;

  const bucketName = k => t("bucket."+k) === "bucket."+k ? data.bucket_labels[k] : t("bucket."+k);
  const legend = order.map(k =>
    `<button type="button" data-bucket="${esc(k)}" aria-pressed="false"><i style="background:var(--b-${k})"></i>${esc(bucketName(k))}</button>`).join("");

  const robust = data.robustness || {};
  const allAgree = rows.length > 0 && rows.every(r => robust[r.pair]?.available && robust[r.pair].agree);
  const consensus = allAgree ? `<details class="attr-consensus">
    <summary>${esc(t("attr.robust"))} · ${esc(t("robust.agree"))}</summary>
    <p>${esc(t("robust.units"))}</p>
    <table><thead><tr><th>${esc(t("attr.pair"))}</th><th>Ridge</th><th>Post-Lasso</th></tr></thead>
      <tbody>${rows.map(({pair}) => `<tr><th>${esc(label(pair))}</th>${["d_ridge_n1","d_lasso_n1"].map(k =>
        `<td>${robust[pair][k]?.toFixed(2) ?? "—"}</td>`).join("")}</tr>`).join("")}</tbody>
    </table>
  </details>` : "";
  const body = rows.map((r) => `<div class="attrrow">
      <div class="name"><a href="#/research/${r.pair}"><i style="background:var(--${r.pair})"></i>${esc(label(r.pair))} ↗</a></div>
      <div class="num r" style="color:${dirColor(r.y_bp)}">${fmtBp1(r.y_bp)}</div>
      ${divergingRow(r, order, half)}
      <div class="num r attrresidual" data-label="${esc(t("res"))}">${fmtBp1(r.residual_bp)}</div>
      ${allAgree ? "" : `<div class="rcell">${robustnessChips(robust[r.pair]) || '<span class="hint">n/a</span>'}</div>`}
      ${leadingFactorsHtml(r.contributions_bp)}
    </div>`).join("");

  const m = data.matrix;
  // Column order matches the rest of the site, not the backend's alphabetical order
  const colOrder = PAIR_ORDER.filter((p) => m.pairs.includes(p));
  const colIndex = colOrder.map((p) => m.pairs.indexOf(p));
  // The residual is a property of the trading day, not of a single story
  // (2026-09-02 ruling): the cells carry only the cited mark, and the residual is
  // shown once per "date + pair" on the group's residual row
  const gridCols = `grid-template-columns:minmax(240px,1.2fr) repeat(${
    colOrder.length}, minmax(0,1fr))`;
  const groups = m.groups || [];
  const matrixHtml = groups.length ? groups.map((g) => `
    <div class="matgroup">
      <div class="matgroup__head">${esc(g.date)}</div>
      <div class="matrix" style="${gridCols}">
        <div></div>
        ${colOrder.map((p) => `<div class="colhead">${esc(label(p))}</div>`).join("")}
        <div class="rowhead dim">${esc(t("attr.dayresidual"))}</div>
        ${colOrder.map((p) => {
          const r = (g.residuals || {})[p];
          if (!r) return '<div class="cell"></div>';
          return `<div class="cell cell--res" title="${esc(
            t("attr.restip", { date: g.date, pair: label(p) }))}">${
            fmtBp1(r.residual_bp)} bp<span>z ${
            r.residual_z == null ? "n/a" : r.residual_z.toFixed(2)}</span></div>`;
        }).join("")}
        ${g.rows.map((row) => `<div class="rowhead" title="${esc(row.title)}">${
          esc(row.title)}</div>` +
          colIndex.map((idx) => {
            const c = row.cells[idx];
            return c && c.cited
              ? '<div class="cell cell--hit">\u2713</div>'
              : '<div class="cell"></div>';
          }).join("")).join("")}
      </div>
    </div>`).join("") : `<p class="empty">${esc(t("attr.nomatrix"))}</p>`;
  const matrixCards = groups.map(g=>`<details class="matrix-card"><summary>${esc(g.date)} · ${Object.keys(g.residuals || {}).map(p=>esc(label(p))).join(', ')}</summary>
    ${Object.entries(g.residuals || {}).map(([p,r])=>`<p class="hint">${esc(label(p))} ${esc(t("attr.dayresidual"))} ${fmtBp1(r.residual_bp)} bp · z ${r.residual_z == null ? 'n/a' : r.residual_z.toFixed(2)}</p>`).join('')}
    ${g.rows.map(r=>`<a href="${esc(/^https?:\/\//i.test(r.url) ? r.url : '#')}" target="_blank" rel="noopener">${esc(r.title)}<small>${esc(r.source || '')} · ${(r.cited_pairs || []).map(p=>esc(label(p))).join(', ')} ↗</small></a>`).join('')}</details>`).join('');

  commitView(view, `<article class="attribution-page">
    ${pageHeading({title: t("attr.title"), className: "attr-intro",
      meta: `<div class="dateline">${esc(t("attr.period", {
        start: rows[0] ? rows[0].start : "", end: rows[0] ? rows[0].end : "" }))} <span>${esc(t("return.log"))} bp</span></div>`})}
    <div class="col gap24">
      <div class="attr-toolbar">
      <div class="ctlrow"><span class="lbl">${esc(t("attr.horizon"))}</span>
        <div class="ctl" id="periodctl">${[1,5,21].map(d => `<button type="button" data-days="${d}" aria-pressed="${context.period === d}">${esc(t("period."+d))}</button>`).join("")}</div>
      </div>
      <div class="ctlrow attr-options">${controls(context)}
        <a class="study-link" href="#/checks">${esc(t("nav.checks"))} ↗</a>
        <a class="method-link" href="#/methodology">${esc(t("attr.methodology"))} ↗</a>
      </div>
      </div>
      <div class="attr-notes"><details><summary>${esc(t("attr.reading"))}</summary>
        <p class="stack-note">${esc(t("attr.blurb"))} ${esc(t("attr.basis"))}</p>
      </details>${rows.some(r=>r.contains_provisional) ? `<span class="hint">${esc(t("attr.provisional"))}</span>` : ""}
        ${consensus}
      </div>
      <div class="legend" role="group" aria-label="${esc(t("attr.decomp"))}">${legend}</div>
      ${allAgree ? "" : `<div class="hint attr-badge-basis">${esc(t("attr.robust"))}</div>`}
      <div class="table-scroll" tabindex="0" role="region" aria-label="${esc(t("attr.title"))}"><div class="col attrtable${allAgree ? " shared-status" : ""}">
        <div class="attrhead"><div>${esc(t("attr.pair"))}</div>
          <div class="r">${esc(t("attr.move"))}</div>
          <div class="decomp-label">${esc(t("attr.decomp"))}</div>
          <div class="r">${esc(t("res"))}</div>
          ${allAgree ? "" : `<div>${esc(t("attr.robust"))}</div>`}</div>
        ${body}
        <div class="attrscale"><div></div><div></div>
          <div class="axis"><span>${-half} bp</span><span>0</span><span>+${half} bp</span></div>
          <div></div>${allAgree ? "" : "<div></div>"}</div>
      </div></div>
      <div class="col gap16">
        <div class="between">
          <h2 class="sec">${esc(t("attr.matrix"))}</h2>
          <div class="hint">${esc(t("attr.matrixnote"))}</div>
        </div>
        <div class="matrix-scroll" tabindex="0" role="region" aria-label="${esc(t("attr.matrix"))}">${matrixHtml}</div>
        <div class="matrix-mobile">${matrixCards || `<p class="empty">${esc(t("attr.nomatrix"))}</p>`}</div>
      </div>
      ${structureShell()}
    </div></article>`, context);
  bindControls(view);
  // Keep the zero, scale and totals fixed when isolating a contribution.
  const keys = view.querySelectorAll("[data-bucket]");
  function showBucket(key) {
    state.bucket = key;
    keys.forEach(b => b.setAttribute("aria-pressed",String(b.dataset.bucket===key)));
    view.querySelector(".decomp-label").textContent = key ? bucketName(key)+" (bp)" : t("attr.decomp");
    view.querySelectorAll(".attrrow").forEach((el,i) => {
      el.querySelector(".diverge").outerHTML = divergingRow(rows[i],key ? [key] : order,half);
      el.querySelector(".leading-factors").hidden = !!key;
      if (key) {
        const amount = key==="residual" ? rows[i].residual_bp : rows[i].buckets?.[key];
        const detail = document.createElement("b");
        detail.className = "bucket-detail";
        detail.style[amount<0?"left":"right"] = "calc(50% + 8px)";
        detail.textContent = fmtBp1(amount)+" bp";
        el.querySelector(".diverge").append(detail);
      }
    });
  }
  keys.forEach(b => b.onclick = () => showBucket(state.bucket===b.dataset.bucket ? null : b.dataset.bucket));
  if (order.includes(state.bucket)) showBucket(state.bucket);
  view.querySelectorAll("#periodctl button").forEach(b=>b.onclick=()=>{state.period=Number(b.dataset.days);render({control:{kind:"period",value:b.dataset.days}});});
  const structure = view.querySelector("#market-structure");
  const selectedWindow = context.window;
  let structureData = null, loadingStructure = false;
  structure.addEventListener("toggle", async () => {
    if (!structure.open || loadingStructure) return;
    if (!structureData) {
      loadingStructure = true;
      try { structureData = await api(`/pca?window=${selectedWindow}`); }
      catch { structureData = {available:false}; }
      finally { loadingStructure = false; }
      if (!structure.isConnected) return;
      structure.querySelector(".structure__body").innerHTML = structureHtml(structureData);
    }
    if (!structure.open || !structure.isConnected) return;
    for (const [key, option] of Object.entries(structureOptions(structureData))) {
      const id = "structure:" + key;
      if (charts.has(id)) charts.get(id).resize();
      else mount(structure.querySelector(`[data-structure="${key}"]`), option, id);
    }
  });
}

async function pageResearch(view, pair, isCurrent, context) {
  if (!state.meta.pairs.includes(pair)) throw new Error("Unknown currency pair");
  const [data, comparison] = await Promise.all([
    api(`/pairs/${pair}/series?window=${context.window}&model=${context.model}&observations=252`),
    api(`/research/comparison?window=${context.window}`).catch(() => null),
  ]);
  if (!isCurrent()) return;
  commitView(view, researchHtml(data, label(pair), controls(context), comparison), context);
  bindControls(view);
  if (!data.dates.length) return;
  const factorSelect = view.querySelector('#beta-factor');
  if ([...factorSelect.options].some(option => option.value === context.restore?.factor)) factorSelect.value = context.restore.factor;
  let index = data.dates.indexOf(state.historyDate[pair]);
  if (index < 0) index = data.dates.length-1;
  const draw = key => {
    const options = researchOptions(data,factorSelect.value,index);
    if (key) {
      charts.get("research:"+key)?.setOption(options[key],true);
      return;
    }
    for (const [id, option] of Object.entries(options))
      mount(view.querySelector(`[data-research="${id}"]`), option, "research:"+id);
  };
  factorSelect.onchange = () => draw("beta");
  draw();
  bindHistory(view,data,index,i => {
    index = i;
    state.historyDate[pair] = i === data.dates.length-1 ? null : data.dates[i];
    draw("contribution");
  });
}

async function pageChecks(view,isCurrent,context) {
  let data;
  try { data = await api("/research/timing"); }
  catch (error) {
    // Older running servers and pre-study static archives lack this route.
    if (error.status !== 404) throw error;
    if (!isCurrent()) return;
    const localUpgrade = build.mode === "live" && location.origin === "http://127.0.0.1:8321";
    commitView(view, `${pageHeading({title:t("nav.checks")})}
      <p>${esc(t("checks.missing"))}</p>
      ${localUpgrade ? `<a class="study-link" href="http://127.0.0.1:8322/#/checks">${esc(t("checks.upgrade"))} ↗</a>` : ""}`,context);
    return;
  }
  if (!isCurrent()) return;
  const demo = context.route.match(/^\/checks\/blend\/(USD[A-Z]{3})$/);
  if (demo && shownContext?.route !== context.route && data.pairs?.[demo[1]]?.clocks) {
    Object.assign(state.checks, {arm:"blend", period:"all", pair:demo[1], weight:50, showMix:true});
  }
  const meta = data.available ? marketStamp(data.as_of) +
    `<p class="page-heading__basis">OLS / ${data.window} · ${esc(t("checks.basis"))}</p>` : "";
  commitView(view,`${pageHeading({title:t("nav.checks"),meta})}<article id="timing"></article>`,context);
  bindTiming(view,data,state.checks,{zh:getLang()==="zh",esc,t});
}

/* ------------------------------------------------------------- Methodology */
let mathjaxLoading = null;
function ensureMathJax() {
  if (window.MathJax && window.MathJax.typesetPromise) return Promise.resolve();
  if (!mathjaxLoading) {
    window.MathJax = {
      tex: { inlineMath: [["\\(", "\\)"]], displayMath: [["\\[", "\\]"]] },
      svg: { fontCache: "global" },
      startup: { typeset: false },
    };
    mathjaxLoading = new Promise((resolve, reject) => {
      const sc = document.createElement("script");
      sc.src = "vendor/tex-svg.js";
      sc.onload = resolve;
      sc.onerror = reject;
      document.head.appendChild(sc);
    });
  }
  return mathjaxLoading;
}

async function pageMethodology(view, isCurrent, context) {
  commitView(view, methodologyHtml(), context);
  try {
    await ensureMathJax();
    if (shownContext !== context) return;
    await window.MathJax.startup.promise;
    if (shownContext !== context) return;
    await window.MathJax.typesetPromise([view]);
  } catch (e) {
    // If MathJax fails, keep the raw TeX text: readable, just not pretty. A
    // rendering failure must never blank the page.
  }
}

/* ------------------------------------------------------------------ router */
async function render(options = {}) {
  const generation = ++renderGeneration;
  const isCurrent = () => generation === renderGeneration;
  const view = document.getElementById("view");
  const route = (location.hash || "#/fx").slice(1);
  const page = route.startsWith("/news") ? "news" : route.startsWith("/attribution") ? "attribution"
    : route.startsWith("/checks") ? "checks"
    : route.startsWith("/research/") ? "research" : route.startsWith("/methodology") ? "methodology" : "fx";
  const pageTitle = page === "fx" ? t("page.fx.title") : page === "news" ? t("news.page.title")
    : page === "checks" ? t("nav.checks")
    : page === "attribution" ? t("attr.title") : page === "methodology" ? t("page.methodology.title") : label(route.split("/")[2]);
  const context = {generation, route, page, title: `${pageTitle} | FX Dashboard`, model:state.model, window:state.window,
    period:state.period, control:options.control, quoteSnapshot:options.quoteSnapshot || state.quotes,
    acceptingQuotes:!!options.quoteSnapshot};
  const loadingText = () => t("view.updating") + (["attribution", "research"].includes(page)
    ? ` ${context.model.toUpperCase()} / ${context.window}${page === "attribution" ? " / " + t("period." + context.period) : ""}.` : "")
    + (shownContext ? " " + t("view.previous") : "");
  holdScrollAnchor();
  view.setAttribute("aria-busy", "true");
  if (!shownContext) {
    document.body.dataset.page = page;
    document.title = context.title;
    renderNav(route);
    renderFooter();
    view.innerHTML = `<div class="empty loading-view" role="status" aria-busy="true">
      <p class="loading-view__label">${esc(t("loading"))}</p>
      <div class="skeleton" aria-hidden="true"></div><div class="skeleton" aria-hidden="true"></div></div>`;
  }
  viewFeedback = shownContext ? {kind: "loading", text: loadingText()} : null;
  syncNotices();
  try {
    await renderRuntime();
    if (!isCurrent()) return;
    if (!state.meta) {
      const meta = await api("/meta");
      if (!isCurrent()) return;
      state.meta = meta;
    }
    await refreshResolvedHeader();
    if (!isCurrent()) return;
    if (!context.acceptingQuotes && !view.querySelector('[data-card]')) context.quoteSnapshot = state.quotes;
    if (state.meta.windows && !state.meta.windows.includes(state.window)) {
      state.window = state.meta.default_window || state.meta.windows[0];
    }
    if (state.meta.models && !state.meta.models.includes(state.model)) {
      state.model = state.meta.default_model || state.meta.models[0];
    }
    context.model = state.model;
    context.window = state.window;
    if (viewFeedback) { viewFeedback.text = loadingText(); syncNotices(); }
    if (route.startsWith("/news")) await pageNews(view, isCurrent, context);
    else if (route.startsWith("/checks")) await pageChecks(view,isCurrent,context);
    else if (route.startsWith("/attribution")) await pageAttribution(view, isCurrent, context);
    else if (route.startsWith("/methodology")) await pageMethodology(view, isCurrent, context);
    else if (route.startsWith("/research/")) await pageResearch(view, route.split("/")[2], isCurrent, context);
    else await pageFX(view, isCurrent, context);
    if (!isCurrent()) return;
    viewFeedback = null;
    view.removeAttribute("aria-busy");
    syncNotices();
    releaseScrollAnchor(isCurrent);
  } catch (err) {
    if (!isCurrent()) return;
    const retryable = err.retryBuild || err.retryable !== false;
    const text = t(err.retryBuild ? "view.build.failed" : retryable ? "view.request.failed" : "view.selection.failed");
    const retry = retryable ? () => {
      if (isCurrent()) render({control: context.control || {kind: "view"}, quoteSnapshot: context.acceptingQuotes ? state.pendingQuotes || context.quoteSnapshot : undefined});
    } : null;
    if (shownContext) {
      viewFeedback = {kind: "error", text: text + " " + t("view.previous"), retry, build: !!err.retryBuild};
    } else {
      viewFeedback = null;
      view.innerHTML = `<div class="empty view-error" role="alert"><p>${esc(text)}</p>${retry ? `<button class="btn" type="button" data-view-retry${err.retryBuild ? " data-build-retry" : ""}>${esc(t("view.retry"))}</button>` : ""}</div>`;
      view.querySelector('[data-view-retry]')?.addEventListener("click", retry);
    }
    view.removeAttribute("aria-busy");
    syncNotices();
    releaseScrollAnchor(isCurrent);
  }
}

let resizeTimer;
function refreshHealth() {
  const health=document.querySelector('.health');
  if (health) health.outerHTML=healthPanel();
  renderBuilt();
}
async function renderRuntime() {
  const el=document.getElementById('runtime-status');
  if (!el) return;
  const request=++runtimeRequest;
  let data=state.runtime;
  if (build.mode==='live' || !state.runtime) {
    try { data=await api('/status'); } catch { data=null; }
  }
  if (request!==runtimeRequest) return;
  state.runtime=data;
  const open=el.querySelector('details')?.open;
  el.innerHTML=runtimeHtml(state.runtime,build);
  el.querySelector('details').open=!!open;
  el.hidden=false;
  syncDates();
  syncNotices();
}
window.addEventListener("click", event => {
  const details = document.querySelector("#runtime-status [open]");
  if (details && !details.contains(event.target)) details.open = false;
});
window.addEventListener("keydown", event => {
  const details = document.querySelector("#runtime-status [open]");
  if (event.key === "Escape" && details) {
    details.open = false;
    details.querySelector("summary").focus();
  }
});
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    repositionPairPanel();
    charts.forEach((c) => { if (c.getDom().clientWidth) c.resize(); });
    resizeComparison?.();
    for (const pair of priceDates.keys()) renderPriceLabels(pair);
  }, 140);
});
window.addEventListener("hashchange", render);

(async function start() {
  try { await detectBuild(); } catch { /* The route shows a retryable error. */ }
  const initialHeaderMode = build.mode;
  setLang(getLang());
  applyTheme(getTheme());
  await renderTape();
  await renderPulse();
  renderBuilt();
  headerMode = initialHeaderMode;
  await render();
  // Every five minutes: the live server may have new quotes and a new heartbeat
  // file; a static build has neither, so only the ages are recomputed there
  setInterval(() => {
    refreshBriefingStatus();
    refreshBriefingOperations();
    renderRuntime().then(refreshHealth);
    if (build.mode === "live") renderTape();
    renderPulse().then(refreshHealth);
  }, 5 * 60 * 1000);
})();
