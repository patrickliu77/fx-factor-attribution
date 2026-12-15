// Price comparison uses a shared calendar. A missing print never becomes a flat return.
import {sparkObservation, tokens} from "./charts.js";

const ranges = ["5d", "1m", "6m", "ytd", "1y", "5y", "max"];

export function alignPrices(rows) {
  const valid = rows.filter(row => sparkObservation(row));
  if (!valid.length) return null;
  const maps = valid.map(row => new Map(row.dates.map((d, i) => [d, row.values[i]])));
  const dates = valid[0].dates.filter(day => maps.every(prices => prices.has(day)));
  if (dates.length < 2) return null;
  const lines = valid.map((row, i) => {
    const first = maps[i].get(dates[0]);
    const last = maps[i].get(dates.at(-1));
    const prices = dates.map(d => 100 * (maps[i].get(d) / first));
    return {pair: row.pair, last, digits: row.digits, prices, change: prices.at(-1) - 100};
  });
  return {dates, lines};
}

export function comparisonShell({esc, t, zh}, state) {
  return `<section class="comparison" aria-labelledby="compare-title">
    <header class="compare-top">
      <h1 id="compare-title">${zh ? "美元相对走势" : "Dollar performance"}</h1>
      <button type="button" class="compare-reset" data-line="" hidden>${zh ? "显示全部" : "Show all"} ×</button>
      <div class="ranges compare-ranges" role="group" aria-label="${zh ? "比较区间" : "Comparison period"}">
        ${ranges.map(key => `<button type="button" data-horizon="${key}" aria-pressed="${key===state.range}">${esc(t("range."+key))}</button>`).join("")}
      </div>
    </header>
    <div class="compare-grid">
      <div class="compare-figure">
        <div class="compare-plot" role="img" aria-label="${zh ? "美元兑各币种价格指数，起始值 100" : "Dollar prices rebased to 100"}"></div>
        <div class="compare-notice" role="status"></div>
      </div>
      <div class="compare-quotes"></div>
    </div>
  </section>`;
}

function option(data, state, helpers) {
  const {esc, label, fmtPct} = helpers;
  const C = tokens();
  const longRange = Date.parse(data.dates.at(-1)) - Date.parse(data.dates[0]) > 300 * 86400000;
  const cs = getComputedStyle(document.documentElement);
  const color = pair => cs.getPropertyValue("--" + pair).trim() || C.accent;
  return {
    animation: false,
    grid: {left: 42, right: 28, top: 14, bottom: 30},
    tooltip: {
      trigger: "axis", confine: true, backgroundColor: C.panel, borderColor: C.line, borderWidth: 1,
      textStyle: {color: C.text, fontFamily: C.mono, fontSize: 12}, transitionDuration: 0,
      formatter: points => `<strong>${esc(points[0].axisValue)}</strong>` +
        [...points].sort((a,b) => b.data-a.data).map(p =>
          `<div class="compare-tip">${p.marker} ${esc(p.seriesName)} <b>${fmtPct(p.data-100)}</b></div>`).join(""),
    },
    xAxis: {
      type: "category", boundaryGap: false, data: data.dates, axisTick: {show: false}, axisLine: {show:false},
      axisLabel: {color: C.axis, fontFamily: C.mono, fontSize: 11, hideOverlap: true,
        interval: Math.max(0,Math.ceil((data.dates.length-1)/(innerWidth<760 ? 4 : 7))-1),
        showMinLabel: true, showMaxLabel: true, margin: 13,
        formatter: day => longRange ? day.slice(0,7) : day.slice(5)},
      axisPointer: {lineStyle: {color:C.axis, type:"dashed"}},
    },
    yAxis: {
      type: "value", scale: true, splitNumber: 5, axisLine: {show:false}, axisTick: {show:false},
      splitLine: {lineStyle: {color:C.grid}},
      axisLabel: {color:C.axis, fontFamily:C.mono, fontSize:11, hideOverlap:true},
    },
    series: data.lines.map((line,i) => {
      const focus = state.pair === line.pair, fade = state.pair && !focus;
      const hue = color(line.pair);
      return {
        type:"line", name:label(line.pair), data:line.prices, showSymbol:false, z:focus ? 8 : 3,
        itemStyle: {color:hue}, lineStyle: {color:hue, width:focus ? 2.7 : 1.8, opacity:fade ? .16 : 1},
        emphasis: {focus: "series"},
        markPoint: {silent:true, symbol:"circle", symbolSize:fade ? 0 : 6, label:{show:false},
          data:[{coord:[data.dates.length-1,line.prices.at(-1)]}]},
        markLine: i ? undefined : {silent:true, symbol:"none", label:{show:false},
          lineStyle:{color:C.axis, type:"dashed", opacity:.65}, data:[{yAxis:100}]},
      };
    }),
  };
}

export function bindComparison(view, pairs, state, load, helpers) {
  const {zh, label, esc, mount, fmtLevel, fmtPct, dirColor} = helpers;
  const root = view.querySelector(".comparison");
  const plot = root.querySelector(".compare-plot"), quotes = root.querySelector(".compare-quotes");
  const notice = root.querySelector(".compare-notice");
  const reset = root.querySelector(".compare-reset");
  let generation = 0, chart, data;
  function highlight() {
    if (state.pair && !data.lines.some(x => x.pair === state.pair)) state.pair = null;
    reset.hidden = !state.pair;
    const options = option(data,state,helpers);
    if (chart) chart.setOption(options,true);
    else chart = mount(plot,options,"normalized");
    for (const button of quotes.querySelectorAll("[data-line]")) {
      button.setAttribute("aria-pressed", String(button.dataset.line === (state.pair || "")));
    }
  }
  async function update() {
    const ticket = ++generation;
    const range = state.range;
    root.setAttribute("aria-busy", "true");
    notice.textContent = zh ? "正在对齐报价…" : "Aligning closes…";
    if (chart) chart.clear();
    quotes.replaceChildren();
    const rows = await Promise.all(pairs.map(pair => load(pair,range).catch(() => null)));
    if (!root.isConnected || ticket !== generation) return;
    root.removeAttribute("aria-busy");
    data = alignPrices(rows);
    if (!data) {
      notice.textContent = zh ? "没有足够的共同报价日。" : "Too few shared observations.";
      reset.hidden = true;
      return;
    }
    notice.textContent = data.lines.length < pairs.length ? (zh ? "部分行情缺失。" : "Some pairs missing.") : "";
    drawQuotes();
  }
  function drawQuotes() {
    const {lines} = data;
    const {key, direction} = state.sort;
    lines.sort((a,b) => direction * (key === "pair" ? a.pair.localeCompare(b.pair) : a[key]-b[key])
      || a.pair.localeCompare(b.pair));
    const column = (field, title) => {
      const arrow = key !== field ? "" : direction === 1 ? "↑" : "↓";
      return `<button type="button" data-sort="${field}">${title}<i>${arrow}</i></button>`;
    };
    const low = Math.min(0,...lines.map(x => x.change));
    const span = Math.max(.0001,Math.max(0,...lines.map(x => x.change))-low);
    quotes.innerHTML = `<div class="compare-header compare-cols">
      ${column("pair",zh?"货币对":"Pair")}${column("last",zh?"期末汇价":"Close")}${column("change",zh?"区间涨跌":"Change")}
    </div>${lines.map(x => `<button type="button" class="compare-row compare-cols" data-line="${esc(x.pair)}">
      <span><i style="background:var(--${esc(x.pair)})"></i>${esc(label(x.pair))}</span>
      <span>${fmtLevel(x.last, x.digits)}</span>
      <span style="color:${dirColor(x.change)}">${fmtPct(x.change)}</span>
      <span class="compare-bar" style="--zero:${-100*low/span}%"><b style="background:var(--${esc(x.pair)});margin-left:${100*(Math.min(0,x.change)-low)/span}%;width:${100*Math.abs(x.change)/span}%"></b></span>
    </button>`).join("")}`;
    highlight();
  }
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
    } else if (button?.dataset.horizon) {
      state.range = button.dataset.horizon;
      root.querySelectorAll("[data-horizon]").forEach(b => b.setAttribute("aria-pressed",String(b === button)));
      update();
    }
  });
  update();
}
