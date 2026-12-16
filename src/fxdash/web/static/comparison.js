// Price comparison uses a shared calendar. A missing print never becomes a flat return.
import {shortDate, sparkObservation, tokens} from "./charts.js";

const ranges = ["5d", "1m", "6m", "ytd", "1y", "5y", "max"];

// Apply the horizon *after* intersecting calendars. In particular, a missing
// midweek quote must not turn a five-session comparison into four returns.
function windowStart(dates, range) {
  if (range === "5d") return dates.length - 6;
  if (range === "max") return 0;
  const [year, month, day] = dates.at(-1).split("-").map(Number);
  if (range === "ytd") return dates.findLastIndex(date => date < year+"-01-01");
  const months = {"1m":1, "6m":6, "1y":12, "5y":60}[range];
  const target = new Date(Date.UTC(year, month - 1 - months, 1));
  target.setUTCDate(Math.min(day, new Date(Date.UTC(year, month - months, 0)).getUTCDate()));
  const anchor = target.toISOString().slice(0,10);
  return dates.findLastIndex(date => date <= anchor);
}

function recentRows(rows) {
  const usable = rows.filter(row => sparkObservation(row));
  const latest = Math.max(...usable.map(row => Date.parse(row.dates.at(-1))));
  return usable.filter(row => latest - Date.parse(row.dates.at(-1)) <= 7*86400000);
}

export function alignPrices(rows, range = "max") {
  const valid = recentRows(rows);
  if (!valid.length) return null;
  const maps = valid.map(row => new Map(row.dates.map((d, i) => [d, row.values[i]])));
  const shared = valid[0].dates.filter(day => maps.every(prices => prices.has(day)));
  if (shared.length < 2) return null;
  const start = windowStart(shared,range);
  const dates = shared.slice(Math.max(start,0));
  const lines = valid.map((row, i) => {
    const first = maps[i].get(dates[0]);
    const closes = dates.map(d => maps[i].get(d));
    const prices = closes.map(value => 100 * (value / first));
    return {pair: row.pair, last: closes.at(-1), digits: row.digits, closes, prices, change: prices.at(-1) - 100};
  });
  return {dates, lines, partial:start < 0};
}

export async function comparisonPrices(rows, range, load) {
  const valid = recentRows(rows);
  const result = alignPrices(valid,range);
  if (!valid.length || range === "max" || (result && !result.partial)) return result;
  // Fetch longer histories only when the individual price windows lack a
  // shared base close. Keep a clearly marked partial view if offline.
  const full = await Promise.all(valid.map(row => load(row.pair,"max").catch(() => null)));
  if (full.some((row,i) => !sparkObservation(row) || row.pair !== valid[i].pair ||
      row.dates.at(-1) !== valid[i].dates.at(-1))) return result;
  return alignPrices(full,range);
}

export function comparisonShell({esc, t, zh}, state) {
  return `<section class="comparison" aria-labelledby="compare-title">
    <header class="compare-top">
      <h1 id="compare-title">${zh ? "美元相对走势" : "Dollar performance"}</h1>
      <button type="button" class="compare-reset" data-line="" hidden>${zh ? "显示全部" : "Show all"} ×</button>
      <div class="compare-scale" role="group" aria-label="${zh ? "纵轴单位" : "Chart scale"}">
        <button type="button" data-scale="percent" aria-pressed="${!state.index}" title="${zh ? "区间涨跌幅" : "Percentage return"}">%</button>
        <button type="button" data-scale="index" aria-pressed="${!!state.index}" title="${zh ? "起点为 100" : "Rebase to 100"}">100</button>
      </div>
      <div class="ranges compare-ranges" role="group" aria-label="${zh ? "比较区间" : "Comparison period"}">
        ${ranges.map(key => `<button type="button" data-horizon="${key}" aria-pressed="${key===state.range}">${esc(t("range."+key))}</button>`).join("")}
      </div>
    </header>
    <div class="compare-grid">
      <div class="compare-figure">
        <div class="compare-plot" tabindex="0" role="group" aria-labelledby="compare-title" aria-describedby="compare-keys"></div>
        <span id="compare-keys" class="chart-access">${zh ? "方向键逐日查看收盘价和区间涨跌，按 Esc 返回期末。" : "Use left and right arrows to inspect closes and returns. Escape returns to the last close."}</span>
        <span class="chart-access compare-spoken" aria-live="polite"></span>
        <div class="compare-notice" role="status"></div>
      </div>
      <div class="compare-quotes"></div>
    </div>
  </section>`;
}

function option(data, state, helpers, width) {
  const {label, zh} = helpers;
  const C = tokens();
  const longRange = Date.parse(data.dates.at(-1)) - Date.parse(data.dates[0]) > 300 * 86400000;
  const cs = getComputedStyle(document.documentElement);
  const color = pair => cs.getPropertyValue("--" + pair).trim() || C.accent;
  const narrow = width < 480;
  const count = Math.max(2, Math.min(8, Math.floor((width-88)/(longRange ? 91 : 74))));
  const step = (data.dates.length-1)/count;
  return {
    animation: false,
    grid: {left:narrow ? 38 : 48, right:narrow ? 40 : 57, top:16, bottom:34},
    // The watchlist reads out the cursor. A six-row tooltip would obscure the lines.
    tooltip: {trigger:"axis", showContent:false, transitionDuration:0},
    axisPointer: {animation:false, snap:true},
    xAxis: {
      type:"category", boundaryGap:false, data:data.dates, axisTick:{show:false}, axisLine:{show:false},
      axisLabel: {color:C.axis, fontFamily:C.mono, fontSize:11, hideOverlap:true, margin:12,
        interval: i => i === Math.round(Math.round(i/step)*step),
        showMinLabel:true, showMaxLabel:true,
        formatter: day => longRange ? day.slice(0,7) : zh ? day.slice(5).replace("-","/") : shortDate(day)},
      axisPointer: {show:true, lineStyle:{color:C.mute,type:"dashed"}, label:{show:true,margin:6,
        fontFamily:C.mono,fontSize:11,color:C.panel,backgroundColor:C.text,padding:[5,7]}},
    },
    yAxis: {
      type:"value", scale:true, splitNumber:5, axisLine:{show:false}, axisTick:{show:false},
      splitLine:{lineStyle:{color:C.grid}},
      axisLabel:{color:C.axis, fontFamily:C.mono, fontSize:11, hideOverlap:true,
        formatter: v => state.index ? String(v) : Number((v-100).toFixed(3))+"%"},
    },
    series: data.lines.map((line,i) => {
      const focus = state.pair === line.pair, fade = state.pair && !focus;
      const hue = color(line.pair);
      return {
        type:"line", name:label(line.pair), data:line.prices, showSymbol:false, z:focus ? 8 : 3,
        itemStyle:{color:hue}, lineStyle:{color:hue, width:focus ? 2.6 : 1.8, opacity:fade ? .13 : 1},
        emphasis:{focus:"series", scale:false},
        endLabel:{show:!fade, formatter:line.pair.slice(-3), color:hue, fontWeight:600,
          fontSize:11, fontFamily:C.mono, distance:narrow ? 6 : 12, backgroundColor:C.panel, padding:[2,2]},
        labelLayout:{moveOverlap:"shiftY"},
        markPoint:{silent:true, symbol:"circle", symbolSize:fade ? 0 : 5, label:{show:false},
          data:[{coord:[data.dates.length-1,line.prices.at(-1)]}]},
        markLine:i ? undefined : {silent:true, symbol:"none", label:{show:false},
          lineStyle:{color:C.axis, type:"dashed", opacity:.7}, data:[{yAxis:100}]},
      };
    }),
  };
}

// Preserve each pixel column's extrema even on all-history views.
function trend(values) {
  const low = Math.min(...values), span = Math.max(...values) - low;
  const xy = i => (i*90/(values.length-1)).toFixed(1)+","+
    (span ? 23-(values[i]-low)*21/span : 12.5).toFixed(1);
  const points = [xy(0)];
  const stride = Math.max(1, Math.ceil(values.length/90));
  for (let i=1; i<values.length-1; i+=stride) {
    let hi=i, lo=i;
    for (let k=i+1; k<Math.min(i+stride,values.length-1); k++) {
      if (values[k]>values[hi]) hi=k;
      if (values[k]<values[lo]) lo=k;
    }
    points.push(xy(Math.min(hi,lo)));
    if (hi!==lo) points.push(xy(Math.max(hi,lo)));
  }
  points.push(xy(values.length-1));
  return '<svg viewBox="0 0 90 25" preserveAspectRatio="none" aria-hidden="true"><polyline points="'+points.join(" ")+'"/></svg>';
}

export function bindComparison(view, pairs, state, load, helpers) {
  const {zh, t, label, esc, mount, fmtLevel, fmtPct, dirColor} = helpers;
  const root = view.querySelector(".comparison");
  const plot = root.querySelector(".compare-plot"), quotes = root.querySelector(".compare-quotes");
  const notice = root.querySelector(".compare-notice"), reset = root.querySelector(".compare-reset");
  let generation = 0, chart, data, plotWidth, cursor = null, rows = [];

  // During inspection keep the order stable so values never move between rows.
  function inspect(index) {
    if (!data || index === cursor) return;
    cursor = index;
    const i = index ?? data.dates.length-1;
    const day = data.dates[i];
    const stamp = quotes.querySelector("time");
    stamp.dateTime = stamp.textContent = day;
    quotes.classList.toggle("inspecting", index != null);
    rows.forEach((row,k) => {
      const line = data.lines[k], change = line.prices[i]-100;
      row.children[1].textContent = fmtLevel(line.closes[i],line.digits);
      row.children[2].style.color = dirColor(change);
      row.children[2].textContent = fmtPct(change);
      row.lastElementChild.style.setProperty("--cursor",100*i/(data.dates.length-1)+"%");
    });
  }
  function release() {
    if (cursor == null) return;
    chart.dispatchAction({type:"hideTip"});
    inspect(null);
  }
  function listen() {
    chart.on("updateAxisPointer", e => {
      if (!data) return;
      const axis = e.axesInfo?.find(x => x.axisDim === "x");
      const i = axis?.value;
      inspect(Number.isInteger(i) && data.dates[i] ? i : null);
    });
    plot.addEventListener("pointerleave", e => { if (e.pointerType !== "touch") release(); });
    plot.addEventListener("blur", release);
    plot.addEventListener("keydown", e => {
      if (!data) return;
      const last = data.dates.length-1;
      const next = {ArrowLeft:(cursor ?? last)-1, ArrowRight:(cursor ?? last)+1, Home:0, End:last}[e.key];
      if (next == null) return;
      e.preventDefault();
      const i = Math.min(last, Math.max(0,next));
      chart.dispatchAction({type:"showTip",seriesIndex:0,dataIndex:i});
      inspect(i);
      root.querySelector(".compare-spoken").textContent = data.dates[i]+" "+rows.map(row =>
        row.children[0].textContent+" "+row.children[1].textContent+" "+row.children[2].textContent).join(", ");
    });
  }
  function highlight() {
    release();
    if (state.pair && !data.lines.some(x => x.pair === state.pair)) state.pair = null;
    reset.hidden = !state.pair;
    plotWidth = plot.clientWidth;
    const options = option(data,state,helpers,plotWidth);
    if (chart) chart.setOption(options,true);
    else {
      chart = mount(plot,options,"normalized");
      listen();
    }
    for (const button of rows) {
      button.setAttribute("aria-pressed", String(button.dataset.line === state.pair));
    }
  }
  async function update() {
    const ticket = ++generation;
    const range = state.range;
    root.setAttribute("aria-busy", "true");
    notice.textContent = zh ? "正在对齐报价…" : "Aligning closes…";
    data = null;
    rows = [];
    cursor = null;
    if (chart) chart.clear();
    quotes.replaceChildren();
    const series = await Promise.all(pairs.map(pair => load(pair,range).catch(() => null)));
    if (!root.isConnected || ticket !== generation) return;
    const aligned = await comparisonPrices(series,range,load);
    if (!root.isConnected || ticket !== generation) return;
    root.removeAttribute("aria-busy");
    data = aligned;
    if (!data) {
      notice.textContent = zh ? "没有足够的共同报价日。" : "Too few shared observations.";
      reset.hidden = true;
      return;
    }
    const notes = [];
    if (data.lines.length < pairs.length) notes.push(zh ? "部分行情缺失。" : "Some pairs missing.");
    if (data.partial) notes.push((zh ? "可用行情始于 " : "Available from ")+data.dates[0]);
    notice.textContent = notes.join(" ");
    const active = root.querySelector('[data-horizon="'+range+'"]');
    active.title = data.dates[0]+" – "+data.dates.at(-1);
    drawQuotes();
  }
  function drawQuotes() {
    release();
    const {lines} = data;
    const {key, direction} = state.sort;
    lines.sort((a,b) => direction * (key === "pair" ? a.pair.localeCompare(b.pair) : a[key]-b[key])
      || a.pair.localeCompare(b.pair));
    const column = (field,title) => {
      const arrow = key !== field ? "" : direction === 1 ? "↑" : "↓";
      return `<button type="button" data-sort="${field}">${title}<i>${arrow}</i></button>`;
    };
    const end = data.dates.at(-1);
    quotes.innerHTML = `<div class="compare-header compare-cols">
      ${column("pair",zh?"货币对":"Pair")}${column("last",zh?"收盘价":"Close")}${column("change",zh?"涨跌幅":"Change")}
      <time datetime="${end}">${end}</time>
    </div>${lines.map(x => `<button type="button" class="compare-row compare-cols" data-line="${esc(x.pair)}" style="--pair:var(--${esc(x.pair)})">
      <span><i></i>${esc(label(x.pair))}</span>
      <span>${fmtLevel(x.last,x.digits)}</span>
      <span style="color:${dirColor(x.change)}">${fmtPct(x.change)}</span>
      <span class="compare-trend" title="${esc(t("range."+state.range))}">${trend(x.prices)}</span>
    </button>`).join("")}`;
    rows = [...quotes.querySelectorAll(".compare-row")];
    rows.forEach((row,seriesIndex) => {
      const preview = type => {
        if (!state.pair && chart && !chart.isDisposed()) chart.dispatchAction({type,seriesIndex});
      };
      row.onpointerenter = e => { if (e.pointerType === "mouse") preview("highlight"); };
      row.onpointerleave = () => preview("downplay");
      row.onfocus = () => { if (row.matches(":focus-visible")) preview("highlight"); };
      row.onblur = () => preview("downplay");
    });
    highlight();
  }
  root.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    if (cursor != null) release();
    else if (state.pair && data) reset.click();
  });
  root.addEventListener("click", e => {
    const button = e.target.closest("button");
    if (button?.dataset.sort && data) {
      const key = button.dataset.sort;
      const direction = key === state.sort.key ? -state.sort.direction : key === "pair" ? 1 : -1;
      state.sort = {key,direction};
      drawQuotes();
      quotes.querySelector(`[data-sort="${key}"]`).focus({preventScroll:true});
    } else if (button?.hasAttribute("data-line") && data) {
      const previous = state.pair;
      state.pair = state.pair === button.dataset.line ? null : button.dataset.line || null;
      highlight();
      if (button === reset) quotes.querySelector(`[data-line="${previous}"]`)?.focus({preventScroll:true});
    } else if (button?.dataset.scale) {
      state.index = button.dataset.scale === "index";
      root.querySelectorAll("[data-scale]").forEach(b => b.setAttribute("aria-pressed",String(b === button)));
      if (data) highlight();
    } else if (button?.dataset.horizon && (!data || button.dataset.horizon !== state.range)) {
      state.range = button.dataset.horizon;
      root.querySelectorAll("[data-horizon]").forEach(b => b.setAttribute("aria-pressed",String(b === button)));
      update();
    }
  });
  update();
  return () => {
    if (data && plot.clientWidth !== plotWidth) highlight();
  };
}
