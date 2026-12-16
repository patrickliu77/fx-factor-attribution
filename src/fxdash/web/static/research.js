// Research views read saved coefficients and contributions; no model fitting here.
import { getLang, t } from './i18n.js';
import { tokens } from './charts.js';
import { periodSummary, periodCsv } from './period.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const copy = (en, zh) => getLang() === 'zh' ? zh : en;
const factorLabel = key => {
  const name = t('factor.'+key);
  return name === 'factor.'+key ? key : name;
};
const signedBP = x => {
  if (!Number.isFinite(x)) return '–';
  const rounded = Number(x.toFixed(1));
  return (rounded>0?'+':'')+rounded.toFixed(1);
};
const bp = x => signedBP(x == null ? null : x*1e4);
const unit = f => f === 'dVIX' ? copy('VIX point','VIX 点') : f.startsWith('d')
  ? copy('yield percentage point','收益率百分点') : copy('log return','对数收益');

export function researchHtml(data, label, controls, comparison = null, pairs = []) {
  if (!data.dates.length) return `<p class="empty">${copy('No observations for this selection.','当前选择没有观测。')}</p>`;
  const last = data.dates.length - 1;
  const panel = (key,title,note) => `<section class="research-panel"><h2 class="sec">${title}</h2><p class="stack-note">${note}</p><div class="research-chart" data-research="${key}"></div></section>`;
  return `<article class="research">
    <div class="between"><a class="card__research" href="#/attribution">← ${copy('Attribution','归因')}</a>
      <a class="study-link" href="#/checks">${copy("Test the lag assumptions","检验滞后假设")} ↗</a></div>
    <header class="headrow"><div class="research-identity">
      <h1 class="page">${esc(label)}</h1>
      <select id="research-pair" aria-label="${copy('Currency pair','货币对')}">${
        pairs.map(p=>`<option value="${esc(p)}" ${p===data.pair?'selected':''}>${esc(p.slice(0,3)+'/'+p.slice(3))}</option>`).join('')}</select>
      </div>${controls}</header>
    <section class="research-panel daily-history">
      <header>
        <div class="history-preset" role="group" aria-label="${copy('Observations','观测数')}">
          ${[1,5,21,63,0].map(n=>`<button type="button" data-span="${n}">${n ? n+copy('D','日') : copy('All','全部')}</button>`).join('')}
        </div>
        <div class="history-nav">
          <div class="history-dates">
          <select id="history-from" aria-label="${copy('First observation','首个观测日')}">${
            data.dates.map((d,i)=>`<option value="${i}">${esc(d)}</option>`).reverse().join('')}</select>
          <span aria-hidden="true">–</span>
          <select id="history-date" aria-label="${copy('Last observation','最后观测日')}">${
            data.dates.map((d,i)=>`<option value="${i}" ${last===i?'selected':''}>${esc(d)}</option>`).reverse().join('')}</select>
          </div>
          <div class="history-actions">
          <div class="history-move">
            <button type="button" data-step="-1" aria-label="${copy('Previous close','上一交易日')}">←</button>
            <button type="button" data-step="1" aria-label="${copy('Next close','下一交易日')}">→</button>
          </div>
          <button type="button" data-step="final" title="${copy('End at the last confirmed observation','以最近确认日为终点')}" aria-label="${copy('End at the last confirmed observation','以最近确认日为终点')}">${copy('Confirmed','最近确认')}</button>
          <button type="button" data-step="end">${copy('Latest','最新')}</button>
          <button type="button" class="period-export" aria-label="${copy('Download daily contributions as CSV','导出逐日贡献 CSV')}">↓ CSV</button>
          </div>
        </div>
      </header>
      ${returnTimeline(data)}
      <div class="research-facts" aria-live="polite"></div>
      <div class="history-plots">
        <div class="history-path" hidden>
          <h2 class="sec"><span class="path-title">${copy('Cumulative return','累计收益')}</span> <small>${copy('log bp','对数基点')}</small></h2>
          <div class="research-chart" data-research="path"></div>
        </div>
        <div class="history-bars">
          <h2 class="sec"><span class="period-title"></span> <small>${copy('log bp','对数基点')}</small></h2>
          <div class="research-chart" data-research="contribution"></div>
        </div>
      </div>
      <div class="history-source"></div>
      <details class="period-check" hidden>
        <summary>${copy('Daily errors on confirmed observations','已确认观测的逐日误差')}</summary>
        <div></div>
      </details>
    </section>
    ${comparisonHtml(comparison, data.pair)}
    <section class="research-panel"><div class="between"><h2 class="sec">${copy('Sensitivity through time','敏感度如何变化')}</h2><label class="research-select">${copy('Factor','因子')} <select id="beta-factor">${data.factors.map(f=>`<option value="${esc(f)}">${esc(f)} (${unit(f)})</option>`).join('')}</select></label></div>
    <p class="stack-note">${copy('Original coefficient β: log FX return per one factor unit. Units differ across factors, so coefficient sizes cannot be compared directly. Each estimate uses a window ending on the preceding observation.','原量纲系数 β：因子每变动一个单位所对应的汇率对数收益。各因子单位不同，系数大小不能直接横向比较。每次估计的窗口截至前一个观测。')}</p><div class="research-chart" data-research="beta"></div></section>
    ${panel('fit',copy('Fit inside the training window','训练窗口内的拟合'),copy('Full model and a separate refit excluding dollar and carry. These are in-sample R² values.','全模型与剔除美元、套息后单独重拟合的 R²。两个指标均为样本内拟合程度。'))}
    ${panel('residual',copy('Residual history','残差历史'),copy('Daily residual z scores use the preceding 126 observations. Reference lines at ±2 are only one part of the narrative trigger.','每日残差 z 分数使用此前 126 个观测缩放。±2 参考线只是新闻触发条件的一部分。'))}
    ${data.selected ? panel('selection',copy('Lasso selection history','Lasso 因子选择历史'),copy('A coloured cell indicates selection before the OLS refit. Empty columns indicate abstention.','有色格表示 OLS 重拟合前选中了该因子，整列空白表示该日选择集为空。')) : `<p class="stack-note">${copy('Choose Lasso above to inspect factor selection history.','切换到 Lasso 可查看因子选择历史。')}</p>`}
  </article>`;
}

function comparisonHtml(report, pair) {
  const row = report?.pairs?.find(r => r.pair === pair);
  const title = copy('Compare saved models','已保存模型比较');
  if (!row?.available) return `<section class="research-panel"><h2 class="sec">${title}</h2><p class="stack-note">${copy('Comparison unavailable. All three models and matched final observations are required.','比较暂不可用，需要三种模型及其共有的已确认观测。')}</p></section>`;
  const number = v => v == null ? 'n/a' : v.toFixed(2);
  const sample = (s, name) => {
    const maximum = Math.max(s.zero_mae_bp, ...s.models.map(m=>m.mae_bp), 1);
    return `<div class="comparison-sample"><h3>${name}</h3><p class="hint">${esc(s.start)} ${copy('to','至')} ${esc(s.end)} · n = ${s.observations}</p>
      <div class="comparison-table"><div class="comparison-row comparison-head"><span>${copy('Model','模型')}</span><span>MAE bp</span><span>RMSE bp</span><span>${copy('Factor Δ vs OLS','因子分配差异')}</span></div>${s.models.map(m=>`<div class="comparison-row"><span>${esc(m.model === 'lasso' ? 'post-Lasso' : m.model.toUpperCase())}</span><span>${number(m.mae_bp)}<i class="comparison-bar" style="width:${m.mae_bp / maximum * 100}%"></i></span><span>${number(m.rmse_bp)}</span><span>${number(m.allocation_l1_vs_ols_bp)}</span></div>`).join('')}</div>
      <p class="hint">${copy('Zero-contribution reference','零贡献参照')} MAE ${number(s.zero_mae_bp)} bp · RMSE ${number(s.zero_rmse_bp)} bp</p>
      ${s.models.filter(m=>m.selection).map(m=>`<p class="hint">Lasso ${copy('selection changes between retained observations','保留观测之间的选集变动率')}: ${number(m.selection.switch_fraction == null ? null : m.selection.switch_fraction*100)}% · ${copy('empty selections','空集比例')} ${number(m.selection.empty_fraction*100)}%</p>`).join('')}
    </div>`;
  };
  return `<section class="research-panel"><h2 class="sec">${title}</h2>
    <p class="stack-note">${copy('Same final dates, same training window. MAE and RMSE measure residual size using realised factors. Lower values mean closer reconstruction on this sample. Lasso also has a wider factor menu.','使用相同的已确认日期和训练窗口。MAE、RMSE 衡量使用当日实际因子后的残差大小，数值较低表示在这组样本中还原波动更接近。Lasso 的候选因子范围也更宽。')}</p>
    ${sample(row.samples.recent,copy('Latest 252 matched observations','最近 252 个共有观测'))}
    <details><summary>${copy('Full matched history and definitions','完整共有历史与定义')}</summary>${sample(row.samples.all,copy('Full matched history','完整共有历史'))}
      <p class="stack-note">${copy('Allocation difference is the daily sum of absolute factor-contribution differences from OLS, averaged across dates. Selection changes include gaps between retained dates. The zero reference sets every contribution to zero. This is contemporaneous attribution with historical data, so it does not establish forecast performance or causality.','因子分配差异为每日各因子贡献相对 OLS 的绝对差之和，再对日期取平均。选集变动率包含保留日期之间的间隔。零贡献参照把所有贡献设为零。本页使用历史数据评估同期归因，预测能力与因果关系需要独立检验。')}</p>
    </details></section>`;
}

function returnTimeline(data) {
  const n = data.dates.length;
  const max = Math.max(1e-8,...data.y.filter(Number.isFinite).map(Math.abs));
  const step = 1000/Math.max(1,n-1);
  const bars = data.y.map((v,i) => {
    if (!Number.isFinite(v)) return '';
    const size = 26*Math.abs(v)/max;
    return `<rect x="${i*step-step*.35}" y="${v>0?27-size:27}" width="${step*.7}" height="${size}"
      fill="var(--${v>0?'up':'down'})"/>`;
  }).join('');
  return `<div class="history-timeline">
    <div class="history-track">
      <i class="history-band"></i>
      <svg viewBox="0 0 1000 54" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 27H1000" stroke="var(--line-2)"/>${bars}
      </svg>
      <input id="history-range" type="range" min="0" max="${n-1}" value="${n-1}" aria-label="${copy('Browse closes','浏览交易日')}">
    </div>
    <div class="between"><span>${esc(data.dates[0])}</span>
      <span class="history-count"></span><span>${esc(data.dates[n-1])}</span></div>
  </div>`;
}

function carriedLabel(flag) {
  const [key,leg] = flag.split(".");
  if (leg) {
    const tenor = key === "d2Y_DIFF" ? copy("short","短端") : copy("long","长端");
    return copy((leg==="us"?"US ":"foreign ")+tenor+" yield",(leg==="us"?"美国":"海外")+tenor+"利率");
  }
  return factorLabel(key);
}

function scoreHtml(score) {
  const values = [
    [copy("Final observations","确认观测数"), score.n],
    ["MAE",score.mae.toFixed(2)+" bp"],
    ["RMSE",score.rmse.toFixed(2)+" bp"],
    [copy("Zero-return RMSE","零收益基准 RMSE"),score.zero.toFixed(2)+" bp"],
    [copy("Squared error reduction","平方误差降幅"),score.skill==null?"–":(100*score.skill).toFixed(1)+"%"],
  ];
  return `<dl>${values.map(([k,v])=>`<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
    <p>${copy("1 − Σ residual² / Σ return². Negative values mean that zero contributions gave smaller squared errors. This compares same-day reconstructions.",
      "1 − Σ 残差² / Σ 收益²。负值表示把贡献全部设为零时，平方误差更小。这里只评估同期收益还原效果。")}</p>`;
}

export function bindHistory(view, data, start, selection, onChange) {
  const box = view.querySelector('.daily-history');
  const slider = box.querySelector('#history-range'), date = box.querySelector('#history-date');
  const from = box.querySelector('#history-from'), band = box.querySelector('.history-band');
  const plots = box.querySelector('.history-plots'), path = box.querySelector('.history-path');
  const details = box.querySelector('.period-check'), download = box.querySelector('.period-export');
  const last = data.dates.length-1;
  const final = data.provisional.lastIndexOf(false);
  const facts = box.querySelector('.research-facts');
  const info = box.querySelector('.history-source');
  let current;
  const update = index => {
    const i = Math.max(0,Math.min(last,index));
    const size = selection.size;
    let first = size === 0 ? 0 : Math.max(0,i-size+1);
    if (size == null) {
      first = data.dates.findIndex(d=>d>=selection.from);
      if (first < 0 || first > i) first=i;
      selection.from = data.dates[first];
    }
    slider.value = date.value = String(i);
    from.value = String(first);
    slider.setAttribute('aria-valuetext',data.dates[i]);
    const extent = Math.max(1,last);
    band.hidden = i === first;
    band.style.left = 100*first/extent+"%";
    band.style.width = 100*(i-first)/extent+"%";
    for (const b of box.querySelectorAll('[data-step]')) {
      b.disabled = ({'-1':i===0,'1':i===last,end:i===last,final:final<0 || i===final})[b.dataset.step];
    }
    box.querySelectorAll('[data-span]').forEach(b=>{
      b.setAttribute("aria-pressed",String(size===Number(b.dataset.span)));
      b.disabled=Number(b.dataset.span)>data.dates.length;
    });
    const count=i-first+1;
    box.querySelector('.history-count').textContent = count+copy(count===1?" observation":" observations"," 个观测")+
      (size>count?copy(" · shorter history"," · 历史不足"):"");
    current=periodSummary(data,first,i);
    download.disabled = !current;
    plots.hidden = !current;
    details.hidden = !current?.score;
    if (!current) {
      facts.textContent = copy("Incomplete or inconsistent contributions in this range.","所选区间存在缺失或无法加总的贡献值。");
      info.replaceChildren();
      onChange(i,null);
      return;
    }
    const s=current;
    const pct=Number((Math.expm1(s.actual)*100).toFixed(2));
    const returnLabel=s.covered?copy('Return','收益')+' · '+(pct>0?'+':'')+pct.toFixed(2)+'%':copy('Saved returns','归因日收益');
    const fields = [[returnLabel,s.actual],[copy('Dollar & carry','美元与套息'),s.systematic],
      [copy('External','外部因子'),s.external],[copy('Residual','残差'),s.residual]];
    facts.innerHTML=fields.map(([name,value])=>`<span>${name} <b>${bp(value)} <small>bp</small></b></span>`).join('');
    const notes=[];
    if (s.skipped.length) {
      const message=copy('Saved dates only. No attribution on ','仅汇总已归因日。以下报价日没有归因记录 ');
      notes.push(`<span class="pending-count">${message}${s.skipped.map(esc).join(', ')}</span>`);
    }
    if (s.unverified.length || !data.quote_coverage) {
      notes.push(copy('Quote coverage unverified.','尚未核对完整报价。'));
    }
    if (s.provisional) notes.push(`<span class="pending-count">${s.provisional} ${copy('provisional','个待确认')}</span>`);
    if (s.carriedDays) {
      const flags=new Set(s.rows.flatMap(r=>r.flags));
      notes.push(count===1 ? copy('Carried inputs · ','沿用前值 · ')+[...flags].map(f=>esc(carriedLabel(f))).join(copy(', ','、')) :
        s.carriedDays+copy(s.carriedDays===1?' day with carried inputs':' days with carried inputs',' 日沿用部分前值'));
    }
    if (count===1 && i===last && s.provisional) notes.push(copy('Latest close awaits the next observation.','最新收盘待下一条观测确认。'));
    info.innerHTML=notes.map(item=>`<span>${item}</span>`).join('');
    if(s.score) details.querySelector('div').innerHTML=scoreHtml(s.score);
    path.hidden=count===1;
    box.querySelector('.path-title').textContent=s.covered?copy('Cumulative return','累计收益'):copy('Cumulative on saved dates','归因日累计收益');
    plots.classList.toggle('is-period',count>1);
    box.querySelector('.period-title').textContent=count===1?copy('Daily contributions','单日贡献'):copy('Factor totals','因子合计');
    onChange(i,s);
  };
  slider.oninput = date.onchange = e => update(Number(e.target.value));
  from.onchange = () => {
    selection.size=null;
    selection.from=data.dates[Number(from.value)];
    update(Math.max(Number(from.value),Number(date.value)));
  };
  for (const b of box.querySelectorAll('[data-step]')) {
    b.onclick = () => update(b.dataset.step==='end' ? last : b.dataset.step==='final' ? final :
      Number(date.value)+Number(b.dataset.step));
  }
  for (const b of box.querySelectorAll('[data-span]')) b.onclick = () => {
    selection.size = Number(b.dataset.span);
    update(Number(date.value));
  };
  download.onclick=()=>{
    if (!current) return;
    const link=document.createElement("a");
    link.href=URL.createObjectURL(new Blob([periodCsv(data,current)],{type:"text/csv;charset=utf-8"}));
    link.download=[data.pair,data.model,data.window,data.dates[current.first],data.dates[current.last]].join("-")+".csv";
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  };
  update(start);
}

export function historyOptions(data, summary) {
  if (!summary) return {};
  const C=tokens();
  const slim=window.innerWidth<=490;
  const font=getComputedStyle(document.documentElement).getPropertyValue('--display');
  const base = {animation:false, textStyle:{color:C.text,fontFamily:C.mono}};
  const tip={confine:true,transitionDuration:0,backgroundColor:C.panel,borderColor:C.line,textStyle:{color:C.text,fontSize:12}};
  const axis={type:'value',axisLabel:{hideOverlap:true,color:C.axis,fontSize:11},splitLine:{lineStyle:{color:C.grid}}};
  const signed = data.factors.map(f=>({name:f,value:summary.contributions[f]}));
  signed.push({name:copy('Residual','残差'),value:summary.residual});
  const options = {
    contribution:{...base,grid:{left:getLang()==='zh'?79:slim?102:115,right:slim?54:66,top:12,bottom:30},
      tooltip:{...tip,trigger:'item',formatter:p=>`${esc(factorLabel(p.name))} · ${signedBP(p.value)} bp`},
      xAxis:{...axis,splitNumber:slim?2:4},
      yAxis:['left','right'].map(position=>({type:'category',position,data:signed.map(s=>s.name),inverse:true,
        axisLabel:{color:position==='left'?C.mute:C.text,fontSize:slim?11:12,interval:0,
          fontFamily:position==='left'?font:C.mono,
          formatter:(name,i)=>position==='left'?factorLabel(name):bp(signed[i].value)},
        axisTick:{show:false},axisLine:{show:false}})),
      series:[{type:'bar',barMaxWidth:15,data:signed.map((s,i)=>({name:s.name,value:s.value*1e4,
        itemStyle:{color:i===signed.length-1?C.res:data.factor_groups.systematic.includes(s.name)?C.sys:C.exo}}))}]},
  };
  if (summary.rows.length>1) {
    const {dates,actual,explained,residual}=summary.trail;
    const series = (name,values,color,style='solid') => ({type:'line',name,data:values,showSymbol:false,
      symbolSize:5,lineStyle:{width:style==='solid'?2:1.6,color,type:style},itemStyle:{color}});
    options.path={...base,
      grid:{left:54,right:28,top:46,bottom:30},
      legend:{left:0,top:0,itemHeight:8,itemWidth:16,textStyle:{fontFamily:font,color:C.text,fontSize:12}},
      tooltip:{...tip,trigger:'axis',valueFormatter:v=>signedBP(v)+' bp'},
      xAxis:{type:'category',data:dates,boundaryGap:false,axisTick:{show:false},axisLine:{show:false},
        axisLabel:{fontSize:11,color:C.axis,hideOverlap:true,formatter:s=>s.slice(5),showMinLabel:true,showMaxLabel:true}},
      yAxis:{...axis,splitNumber:5},
      series:[series(copy('Actual','实际'),actual,C.sys),
        series(copy('Explained','解释值'),explained,C.exo),series(copy('Residual','残差'),residual,C.res,'dashed')],
    };
  }
  return options;
}

export function researchOptions(data, factor) {
  const C = tokens();
  const base = {
    animation:false,
    textStyle:{color:C.text,fontFamily:C.mono},
    grid:{left:64,right:24,top:20,bottom:68,containLabel:false},
    tooltip:{trigger:'axis',confine:true,transitionDuration:0,backgroundColor:C.panel,borderColor:C.line,textStyle:{color:C.text,fontSize:12}},
    xAxis:{type:'category',data:data.dates,boundaryGap:false,axisLabel:{color:C.mute,formatter:s=>s.slice(2)},axisLine:{lineStyle:{color:C.line}}},
    yAxis:{type:'value',scale:true,axisLabel:{color:C.mute},splitLine:{lineStyle:{color:C.grid}}},
    dataZoom:[{type:'slider',height:18,bottom:8,borderColor:C.line,textStyle:{color:C.mute}}],
  };
  const line = (name,values,color) => ({name,type:'line',data:values,showSymbol:false,connectNulls:false,lineStyle:{color,width:1.8},itemStyle:{color}});
  const options = {
    beta:{...base,series:[line(factor,data.betas[factor],C.accent)]},
    fit:{...base,legend:{top:0,textStyle:{color:C.mute}},grid:{...base.grid,top:40},series:[line(copy('Full model','全模型'),data.r2_full,C.sys),line(copy('External variables only','仅外部变量'),data.r2_exog,C.exo)]},
    residual:{...base,series:[{...line('z',data.residual_z,C.res),markLine:{silent:true,symbol:'none',lineStyle:{color:C.mute,type:'dashed'},data:[{yAxis:2},{yAxis:-2}]}}]},
  };
  if(data.selected){
    const cells=data.factors.flatMap((f,i)=>data.selected[f].map((v,j)=>[j,i,v]));
    options.selection={...base,grid:{left:132,right:30,top:20,bottom:76},
      xAxis:{...base.xAxis,boundaryGap:true},
      yAxis:{type:'category',data:data.factors,inverse:true,axisLabel:{color:C.mute,fontSize:11}},
      visualMap:{show:false,min:0,max:1,inRange:{color:[C.panel,C.accent]}},
      tooltip:{...base.tooltip,trigger:'item',formatter:p=>`${esc(data.dates[p.value[0]])}<br>${esc(data.factors[p.value[1]])}: ${p.value[2] ? copy('selected','选中') : copy('not selected','未选中')}`},
      series:[{type:'heatmap',data:cells,progressive:0}]};
  }
  return options;
}
