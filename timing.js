// This view compares stored errors from the same dates. It never refits the model.
const arms = {
  lag1: ["Add t−1 factors", "加入 t−1 因子"],
  lag_external: ["Add external t−1 factors", "只加外部因子的 t−1 项"],
  shrink: ["Shrink t−1 coefficients", "收缩 t−1 系数"],
  lag2: ["Add t−1 and t−2", "加入 t−1 和 t−2"],
  lag5: ["Add t−1, t−2 and mean of t−3…5", "再加入 t−3 至 t−5 的均值"],
  own: ["Add own return at t−1", "加入自身 t−1 收益"],
  prior: ["Use only t−1 factors", "仅用 t−1 因子"],
  basket: ["FX baskets only", "仅用外汇组合"],
  external: ["External factors only", "仅用外部因子"],
  bounded: ["Cap extreme peer moves", "限制其他货币的极端变动"],
  intercept: ["Include the intercept", "计入截距"],
  blend: ["Average two close alignments", "两种收盘对齐方式等权组合"],
};
const periods = {
  all:["Since 2012", "2012 年至今"], early:["2012–17","2012–17"], middle:["2018–22","2018–22"],
  recent:["2023–25","2023–25"], latest:["Since 2026","2026 年起"], screen:["Shock screen","排除极端日"],
};
const blocks = {
  current:["Aligned factors", "当期对齐因子"], lag1:["Factors at t−1","t−1 因子"],
  lag2:["Factors at t−2","t−2 因子"], lag35:["Mean of t−3…5","t−3 至 t−5 均值"],
  own:["Own return at t−1","自身 t−1 收益"], alpha:["Intercept","截距"], residual:["Residual","残差"],
};
const num = (v,n=2) => Number.isFinite(v) ? v.toFixed(n) : "—";
const signed = v => (v>0 ? "+" : "") + num(v);
const pct = v => Number.isFinite(v) ? num(100*v,1)+"%" : "—";
// An interval narrowly above/below zero should not print a zero endpoint.
const edge = x => x && Math.abs(x)<.005 ? x.toPrecision(2) : num(x);
const band = ci => ci ? "[" + edge(ci[0]) + ", " + edge(ci[1]) + "]" : "—";
const pairName = p => p.slice(0,3)+"/"+p.slice(3);

export function timingRows(data, arm, period) {
  const rows = [];
  for (const [pair, info] of Object.entries(data.pairs)) {
    if (arm === "blend") {
      const r = info.clocks?.periods[period];
      if (r) rows.push({pair, span:r, base:r.fixed, candidate:r.blend, delta:r.delta, interval:r.interval});
    } else {
      const r = info.periods[period];
      const metric = r?.metrics[arm];
      if (metric) rows.push({pair, span:r, base:r.metrics.base.rmse, candidate:metric.rmse,
        delta:metric.delta, interval:metric.interval, metric});
    }
  }
  return rows;
}

// The three matched RMSEs determine the quadratic loss for any fixed weight.
// E[(eA-eB)²] = 2 E[eA²] + 2 E[eB²] - 4 E[((eA+eB)/2)²].
// Residuals and scores in the report are already in bp, rounded to 6 decimals.
export function blendAt(s, w) {
  const a = s.fixed ** 2, b = s.other ** 2;
  const disagreement = 2*a + 2*b - 4*s.blend**2;
  const mse = (1-w)*a + w*b - w*(1-w)*disagreement;
  const error = s.fixed_residual + 2*w*(s.residual - s.fixed_residual);
  return {fitted:s.observed-error, error, rmse:Math.sqrt(Math.max(0,mse))};
}

function exportScores(data, state, rows) {
  const header = ["as_of","window","arm","period","pair","start","end","n","base_rmse_bp",
    "candidate_rmse_bp","delta_bp","low_bp","high_bp","block","draws","base_mae_bp","candidate_mae_bp",
    "base_skill_vs_zero","candidate_skill_vs_zero"];
  const lines = rows.map(r => [data.as_of,data.window,state.arm,state.period,r.pair,r.span.start,r.span.end,
    r.span.n,r.base,r.candidate,r.delta,r.interval?.[0],r.interval?.[1],data.block,data.draws,
    r.span.metrics?.base.mae,r.metric?.mae,r.span.metrics?.base.skill,r.metric?.skill].join(","));
  const blob = new Blob([[header.join(","),...lines].join("\r\n")],{type:"text/csv;charset=utf-8"});
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `fx-${state.arm}-${state.period}-${data.as_of}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

export function bindTiming(view, data, state, {zh, esc, t}) {
  const el = view.querySelector("#timing");
  const L = (en,cn) => zh ? cn : en;
  const text = entry => L(...entry);
  if (!data.available) {
    el.innerHTML = `<p class="empty">${L("No verified study matches this data snapshot. Daily attribution is still available.",
      "当前数据版本还没有通过校验的检验报告。每日归因仍可查看。")}</p>`;
    return;
  }

  const variants = Object.entries(arms).filter(([key]) => timingRows(data,key,"all").length);
  if (!variants.some(([key])=>key===state.arm)) state.arm="lag1";

  function context() {
    if (state.arm === "lag_external") return L(
      "Keep all current factors. Add one lag of rates, VIX and any pair-specific external factors. The FX baskets enter only once.",
      "保留全部当期因子，给利差、VIX 和该货币的其他外部因子增加一期滞后。两个外汇组合只用当期值。");
    if (state.arm === "shrink") return L(
      "Use the same dates and inputs as the full t−1 test. Only the added lag coefficients receive an L2 penalty. The penalty is fixed at 1 on training MSE after standardising within each window.",
      "与全量 t−1 实验使用相同日期和输入。在每个训练窗口内标准化，最小化训练均方误差加滞后系数的平方和。惩罚系数固定为 1，当期系数与截距不受惩罚。");
    if (state.arm === "blend") return L(
      "The test uses a fixed 50/50 split. Each alignment is fitted separately on the same dates. FX baskets stay at t.",
      "下表固定为 50/50。两种时点用相同日期分别回归，外汇组合都留在当期。");
    if (state.arm === "bounded") return L(
      "Each peer is capped at six times its prior 126-observation median absolute return divided by 0.67449, when available. The target is unchanged.",
      "在有足够历史时，其他货币的绝对收益上限为前 126 个观测绝对收益中位数的 6 / 0.67449 倍。目标收益保持原值。");
    if (state.arm === "prior") return L(
      "This control drops all current factors. The data vintage still contains revisions and cannot establish real-time predictability.",
      "该对照去掉全部当期因子。数据仍可能包含事后修订，不能据此判断实时预测能力。");
    if (state.arm === "intercept") return L(
      "The baseline fits an intercept and keeps it in the residual. This variant moves that same intercept into the explained return.",
      "基准拟合截距并把它留在残差中。对照方案把同一个截距计入已解释收益。");
    if (["external","basket"].includes(state.arm)) return L(
      "FX baskets use contemporaneous returns on other pairs. Removing a group refits every remaining coefficient, so the error change is not a causal effect.",
      "外汇组合使用其他货币对的同期收益。移除一组因子后，其余系数全部重估，误差变化无法识别因果效应。");
    return L(
      "Lags follow close alignment. A US observation already shifted one session reaches back two sessions under t−1. The current factors remain in the model.",
      "先对齐收盘，再加滞后。已后移一天的美国数据在 t−1 项中回看两个观测期。模型仍保留当期因子。");
  }

  function lagTable(row) {
    const menu={lag1:L("All factors","全部因子"),lag_external:L("External","外部滞后"),shrink:L("Shrunk","收缩滞后")};
    if (!row || !Object.hasOwn(menu,state.arm)) return "";
    const spans=data.pairs[row.pair].periods;
    if (!spans.all.metrics.shrink) return "";
    const eras={all:L("All","全部"),early:"12–17",middle:"18–22",recent:"23–25",latest:"26+"};
    const keys=Object.keys(eras).filter(key=>spans[key]);
    return `<div class="lag-history">
      <h4>${pairName(row.pair)} · ${L("Adding t−1 by period","分期加入 t−1")}<span>Δ RMSE · bp</span></h4>
      <table><thead><tr><th>${L("Lag set","滞后项")}</th>${keys.map(key=>`<th>${eras[key]}</th>`).join("")}</tr></thead>
        <tbody>${Object.entries(menu).map(([arm,label])=>`<tr><th scope="row">${label}</th>${keys.map(key=>{
          const delta=spans[key].metrics[arm].delta;
          const title=text(arms[arm])+" · "+text(periods[key])+" · "+signed(delta)+" bp";
          return `<td><button type="button" data-lag="${arm}" data-span-key="${key}" title="${esc(title)}"
            aria-label="${esc(title)}" aria-pressed="${state.arm===arm && state.period===key}"
            class="${delta<0?'improved':''}">${signed(delta)}</button></td>`;
        }).join("")}</tr>`).join("")}</tbody></table>
    </div>`;
  }

  function mixer(row) {
    const s = row.span, clocks = data.pairs[row.pair].clocks;
    const day = n => n === 0 ? "t" : "t−"+n;
    const timing = c => c.usd_close === c.foreign ? day(c.foreign) : day(c.usd_close)+" / "+day(c.foreign);
    const curve = Array.from({length:101}, (_,i) => blendAt(s,i/100).rmse);
    const low = Math.min(...curve), high = Math.max(...curve);
    const y = value => 5 + 60*(high-value)/Math.max(.01,high-low);
    const path = curve.map((v,i) => (i?"L":"M")+(i*3)+" "+y(v).toFixed(2)).join(" ");
    const labels = ["A · "+timing(clocks.fixed), "B · "+timing(clocks.other)];
    const statCells = result => `<td>${signed(result.fitted)}</td><td>${signed(result.error)}</td><td>${num(result.rmse)}</td>`;
    const html = `<details class="mix" ${state.showMix ? "open" : ""}>
      <summary>${pairName(row.pair)} · ${L("How weights affect RMSE","组合权重与 RMSE")}</summary>
      <div class="mix-grid">
        <div class="mix-controls">
          <div class="mix-head"><label for="mix-weight">${L("Weight on B","B 的权重")} <b></b></label>
            <button type="button" data-equal>${L("Reset to 50/50","恢复等权")}</button></div>
          <div class="mix-curve" aria-hidden="true">
            <span>${num(high)}</span><span>${num(low)}</span>
            <svg viewBox="0 0 300 70" preserveAspectRatio="none">
              <path class="mix-guide" d="M0 5H300M0 65H300M150 5V65"></path>
              <path class="mix-loss" d="${path}"></path>
            </svg><i></i>
          </div>
          <input id="mix-weight" type="range" min="0" max="100" step="1" value="${state.weight}">
          <div class="mix-scale"><span>100% A</span><span>50/50</span><span>100% B</span></div>
        </div>
        <div class="mix-results">
          <div class="mix-head"><span>${s.end} · ${L("Actual","实际收益")} <b>${signed(s.observed)} bp</b></span>
            <span>RMSE · ${s.n} ${L("days","天")}</span></div>
          <table><thead><tr><th>${L("External data","外部因子")}</th><th>${L("Explained","解释值")}</th>
            <th>${L("Error","残差")}</th><th>RMSE</th></tr></thead>
            <tbody>${labels.map((label,i)=>`<tr><th>${label}</th>${statCells(blendAt(s,i))}</tr>`).join("")}
            <tr class="mix-result" aria-live="polite"></tr></tbody>
          </table>
        </div>
      </div>
      <p class="study-note">${L("Each day, weight the two explained returns, then subtract the result from the actual return. RMSE is the square root of the mean of the squared daily errors. All values in bp.",
        "每天先将两组解释值按权重相加，用实际收益减去它，得到当天的残差。把所有天的残差分别平方，再取平均、开平方，就是 RMSE。单位均为 bp。")}
        ${clocks.fixed.usd_close!==clocks.fixed.foreign ? L("Split dates denote US / foreign inputs.","分列的时点依次为美国和海外数据。") : ""}</p>
    </details>`;
    return {html, bind() {
      const box = el.querySelector(".mix"), input = box.querySelector("input");
      function update() {
        state.weight = input.valueAsNumber;
        const value = blendAt(s,state.weight/100);
        box.querySelector("label b").textContent = state.weight+"%";
        input.setAttribute("aria-valuetext",state.weight+"% B");
        const marker = box.querySelector(".mix-curve i");
        marker.style.left = state.weight+"%";
        marker.style.top = y(value.rmse)*100/70+"%";
        box.querySelector(".mix-result").innerHTML =
          `<th>${100-state.weight}/${state.weight}</th>${statCells(value)}`;
      }
      box.ontoggle = () => { if (box.isConnected) state.showMix = box.open; };
      input.oninput = update;
      box.querySelector("[data-equal]").onclick = () => { input.value = "50"; update(); };
      update();
    }};
  }

  function detail(row) {
    const info = data.pairs[row.pair], s = row.span;
    const blended = state.arm === "blend";
    const parts = blended ? {...s.contributions, residual:s.residual} : s.parts[state.arm];
    const actual = blended ? s.observed : s.observed_bp;
    const stats = blended ? [
      [L("Fixed close","原始时点"),num(s.fixed)], [L("Other close","备选时点"),num(s.other)],
      [L("Equal blend","等权组合"),num(s.blend)],
    ] : [
      [L("MAE, bp","MAE，bp"),num(s.metrics.base.mae)+" → "+num(row.metric.mae)],
      [L("Squared error saved vs zero","相对零收益减少的平方误差"),pct(s.metrics.base.skill)+" → "+pct(row.metric.skill)],
      [state.arm==="shrink" ? L("Rank loss after penalty","惩罚后仍秩不足的窗口") : L("Rank-deficient fits","秩不足窗口"),row.metric.rank_loss],
    ];
    const clocks = x => "(" + x.usd_close+", "+x.foreign + ")";
    const ac = info.periods.all;
    const stress = info.periods.screen;
    return `<section class="study-detail">
      <header><h3>${pairName(row.pair)}</h3><a class="study-link" href="#/research/${row.pair}">${L("Factor history","因子历史")} ↗</a></header>
      <p class="study-dates">${s.start} – ${s.end} &nbsp; n = ${s.n}</p>
      <dl>${stats.map(([k,v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
      <p class="study-note">${blended
        ? L("Lag in FX sessions (US, foreign)", "时点偏移（美国，海外），单位为外汇观测期") + " " + clocks(info.clocks.fixed)+" → "+clocks(info.clocks.other)
        : L("Rows with a carried baseline quote","基准因子沿用旧报价的观测数") + " " + s.stale_rows}</p>
      <h4>${L("Last matched return","最后一个可比日")} <span>${s.end}</span></h4>
      <dl class="reconciliation">${Object.entries(parts).map(([name,value]) =>
        `<div><dt>${blocks[name] ? text(blocks[name]) : esc(t("factor."+name))}</dt><dd>${signed(value)}</dd></div>`).join("")}
        <div class="sum"><dt>${L("Observed","实际收益")}</dt><dd>${signed(actual)} bp</dd></div>
      </dl>
      <p class="study-note">${L("Fit through","训练截至")} ${s.trained_through}</p>
      ${stress ? `<div class="study-contrast"><h4>${L("Shock sensitivity","极端日敏感性")}</h4>
        <p>${L("Return autocorrelation at lag 1","收益一阶自相关")} <b>${num(ac.target_ac1)} → ${num(stress.target_ac1)}</b></p>
        <p>${L("Baseline RMSE","基准 RMSE")} <b>${num(ac.metrics.base.rmse)} → ${num(stress.metrics.base.rmse)}</b></p>
        <div class="study-note">${L("Since 2012, before and after exclusion. Different samples.",
          "2012 年以来，排除极端日前后。两组样本不同。")}</div></div>` : ""}
    </section>`;
  }

  function paint(focus) {
    const blended = state.arm === "blend";
    if (blended && state.period === "screen") state.period = "all";
    const rows = timingRows(data,state.arm,state.period);
    const current = rows.find(r => r.pair === state.pair) || rows[0];
    if (current) state.pair = current.pair;
    const extent = Math.max(.1,...rows.flatMap(r => [r.delta,...(r.interval||[])]).map(Math.abs));
    const limit = Number((extent*1.08).toPrecision(2));
    const x = value => 50+50*value/limit;
    const m = rows.filter(r => r.delta < 0).length;
    const f = data.forward;
    const mix = blended && current && Number.isFinite(current.span.fixed_residual) ? mixer(current) : null;
    el.innerHTML = `<section class="study-controls">
      <label>${L("Test","对照方案")}
        <select id="study-arm">${variants.map(([key,names]) =>
          `<option value="${key}" ${state.arm===key?"selected":""}>${text(names)}</option>`).join("")}</select>
      </label>
      <div class="ctl study-period" role="group" aria-label="${L("Evaluation dates","检验区间")}">
        ${Object.entries(periods).filter(([key]) => !(blended && key === "screen")).map(([key,names]) =>
        `<button type="button" data-epoch="${key}" aria-pressed="${state.period===key}">${text(names)}</button>`).join("")}
      </div>
      <button type="button" class="study-export" ${rows.length?"":"disabled"}>↓ CSV</button>
    </section>
    ${mix?.html || ""}
    <div class="study-layout">
      <section class="study-main">
        <header><h2>${L("Reconstruction RMSE · bp", "重构 RMSE · bp")}</h2>
          <span>${L("Lower RMSE", "误差降低")} <b>${m} / ${rows.length}</b></span></header>
        <p class="study-note">${context()}</p>
        ${state.period === "screen" ? `<p class="study-warning">${L("Training and scoring exclude extreme dates and the next five observations. This filter uses observed returns.",
          "训练和评分均排除极端日及之后五个观测。筛选使用了已实现收益。")}</p>` : ""}
        ${rows.length ? `<div class="forest">
          <div class="forest-grid forest-header"><span>${L("Pair","货币对")}</span><span>${L("Base","基准")}</span><span>${L("Test","对照")}</span>
            <span class="forest-axis"><i>−${limit}</i><i>0</i><i>+${limit}</i></span><span>Δ bp</span></div>
          ${rows.map(r => `<button class="forest-grid forest-row" type="button" data-study-pair="${r.pair}" aria-pressed="${r===current}">
            <strong>${pairName(r.pair)}</strong><span>${num(r.base)}</span><span>${num(r.candidate)}</span>
            <span class="forest-scale" style="--effect:var(--${r.delta < 0 ? "up" : "down"})">
              ${r.interval ? `<i class="forest-ci" style="left:${x(r.interval[0])}%;width:${x(r.interval[1])-x(r.interval[0])}%"></i>` : ""}
              <b style="left:${x(r.delta)}%"></b>
            </span><span>${signed(r.delta)}</span></button>`).join("")}
          </div>
          <div class="forest-legend"><span>← ${L("Lower error","误差降低")}</span>
            <span>${L("Higher error","误差增大")} →</span></div>
          <div class="study-finding" role="status"><strong>${pairName(current.pair)} &nbsp; Δ ${signed(current.delta)} bp</strong>
            <span>95% &nbsp; ${band(current.interval)}</span>
            <p>${!current.interval ? L("Too few observations for an interval.","样本不足，无法给出区间。")
              : current.interval[0] <= 0 && current.interval[1] >= 0 ?
                L("The interval includes zero. There is no clear separation here.","区间包含零，当前样本无法明确区分两者。")
              : L("This interval excludes zero in this historical comparison. A new sample is needed to confirm the result.",
                "该历史对照的区间未覆盖零。仍需新样本验证结果。")}</p></div>`
          : `<p class="empty">${L("No matched observations.","本期没有可比样本。")}</p>`}
        ${lagTable(current)}
        <details class="study-method"><summary>${L("Interval calculation","区间计算方法")}</summary><p class="study-note">${zh
          ? `点为对照减基准的 RMSE，横线为 95% 描述性区间。对同一组误差按 ${data.block} 个观测成块配对抽样 ${data.draws} 次。未重新拟合或校正多重比较。`
          : `Dots show test minus baseline RMSE. Lines show descriptive 95% intervals from ${data.draws} paired draws of ${data.block}-observation blocks. No refitting or multiple-testing correction.`}</p></details>
      </section>
      ${current ? detail(current) : ""}
    </div>
    <div class="study-lower">
      <section>
        ${data.quarantine?.length ? `<h3>${L("Excluded quotes","已隔离报价")} <small>${data.quarantine.length}</small></h3>
          ${data.quarantine.map(e => `<div class="study-event"><time>${e.date}</time><span>${pairName(e.pair)}</span>
            <span>${e.reason==="cross_check" ? L("Source discrepancy","跨源异常") : L("Invalid bar","日线异常")}</span></div>`).join("")}
          <p class="study-note">${zh ? `共停用 ${data.excluded_returns} 笔涉及异常报价的收益。各货币篮子也排除这些收益，原始报价保留备查。`
            : `${data.excluded_returns} affected returns excluded from the model and peer baskets. Original quotes retained.`}</p>` : ""}
        <h3>${L("Extreme observations","极端观测")} <small>|r| ≥ ${data.threshold_bp} bp</small></h3>
        <p class="study-note">${L("Retained unless the shock screen is selected.", "以下波动保留在主样本中，仅在极端日检验时排除。")}</p>
        ${data.events.map(e => `<div class="study-event"><time>${e.date}</time><span>${pairName(e.pair)}</span><b>${signed(e.bp)} bp</b></div>`).join("") || "—"}
      </section>
      <section><h3>${L("How to read this study","检验口径")}</h3>
        <p>${L("Each fit uses the preceding eligible observations. Current realised factors explain the next return. Revisions and reporting lags prevent a trading interpretation.",
          "每次只用此前合格的观测拟合，再用当期已实现因子重构收益。历史修订与发布时间差异使其无法直接解释为交易预测。")}</p>
        <p>${L("All lag variants use the same six consecutive complete rows for eligibility. Provisional rows are excluded. A positive score against zero indicates lower squared error than assigning zero to every return.",
          "滞后实验要求当日和此前五行连续完整，排除待确认记录。相对零收益的分数为正，表示平方误差低于每天都填零的基准。")}</p>
        <a class="study-link" href="#/methodology">${L("Model specification","模型方法")} ↗</a>
        ${f ? `<div class="forward"><h4>USD/MXN · ${L("Forward check","后续样本验证")} <b>${f.n} / ${f.target}</b></h4>
        <progress max="${f.target}" value="${f.n}" aria-label="USD/MXN"></progress>
        <p class="study-note">${f.n===f.target
          ? L("Original and blended RMSE","原始与组合 RMSE") + " " +num(f.fixed)+" → "+num(f.blend)+" bp"
          : L("The close blend was proposed after seeing these data. Count each new confirmed close once from ",
            "时点组合来自事后探索。从以下日期起，每次仅记录最新确认日的首份结果，满额后显示评分。")+f.start}</p></div>` : ""}
      </section>
    </div>`;
    mix?.bind();
    el.querySelector(".study-export").onclick = () => exportScores(data,state,rows);
    if (focus) el.querySelector(focus)?.focus({preventScroll:true});
  }
  el.addEventListener("change", e => {
    if (e.target.id !== "study-arm") return;
    state.arm = e.target.value;
    paint("#study-arm");
  });
  el.addEventListener("click", e => {
    const button = e.target.closest("button");
    if (button?.dataset.lag) {
      state.arm = button.dataset.lag;
      state.period = button.dataset.spanKey;
      paint(`[data-lag="${state.arm}"][data-span-key="${state.period}"]`);
    } else if (button?.dataset.epoch) {
      state.period = button.dataset.epoch;
      paint(`[data-epoch="${state.period}"]`);
    } else if (button?.dataset.studyPair) {
      state.pair = button.dataset.studyPair;
      paint(`[data-study-pair="${state.pair}"]`);
    }
  });
  paint();
}
