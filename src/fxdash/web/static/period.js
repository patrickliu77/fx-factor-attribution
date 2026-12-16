// Operate on saved returns only. Every row uses its own rolling fit, in log units.
// A missing observation is never replaced with zero, even for a Lasso fit.
const BP = 10000;
const tolerance = 1e-9;

export function periodSummary(data, first, last) {
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 0 ||
      first > last || last >= data.dates.length) return null;
  const factors = data.factors;
  const contributions = Object.fromEntries(factors.map(f => [f,0]));
  const trail = {dates:[], actual:[], explained:[], residual:[]};
  const carried = new Map((data.stale_events ?? []).map(e => [e.date,e.flags]));
  const rows = [];
  const within = d => d>=data.dates[first] && d<=data.dates[last];
  const coverage = data.quote_coverage;
  const skipped = (coverage?.skipped || []).filter(within);
  const unverified = (coverage?.unverified || []).filter(within);
  const covered = Boolean(coverage && !skipped.length && !unverified.length);
  let actual = 0, systematic = 0, external = 0, residual = 0;
  let loss = 0, zero = 0, absolute = 0, n = 0, carriedDays = 0;
  for (let i=first; i<=last; i++) {
    const date = data.dates[i], y = data.y[i], e = data.residual[i];
    const sys = data.systematic[i], exo = data.exogenous[i], pending = data.provisional[i];
    const parts = factors.map(f => data.contributions[f]?.[i]);
    if (typeof pending !== "boolean" || ![y,e,sys,exo,...parts].every(Number.isFinite) ||
        (i>first && date<=data.dates[i-1]) ||
        Math.abs(y-sys-exo-e)>tolerance ||
        Math.abs(y-parts.reduce((s,c)=>s+c,0)-e)>tolerance) return null;
    actual += y;
    residual += e;
    systematic += sys;
    external += exo;
    factors.forEach((f,j) => { contributions[f] += parts[j]; });
    const flags = carried.get(date) || [];
    if (flags.length) carriedDays++;
    if (!pending) {
      n++;
      loss += e*e;
      absolute += Math.abs(e);
      zero += y*y;
    }
    trail.dates.push(date);
    trail.actual.push(actual*BP);
    trail.explained.push((systematic+external)*BP);
    trail.residual.push(residual*BP);
    const omitted = skipped.filter(d=>i>first && d>data.dates[i-1] && d<date);
    rows.push({date,y,sys,exo,e,parts,pending,flags,omitted});
  }
  const score = n>=2 ? {
    n, rmse:BP*Math.sqrt(loss/n), zero:BP*Math.sqrt(zero/n),
    mae:BP*absolute/n, skill:zero>0 ? 1-loss/zero : null,
  } : null;
  return {first,last,rows,trail,covered,skipped,unverified,actual,systematic,external,residual,contributions,
    provisional:rows.length-n,carriedDays,score};
}

// Numeric cells preserve full precision. Restrict text cells to the data
// contract's vocabulary and prevent spreadsheet formula interpretation.
function cell(value) {
  if (typeof value === "number") return String(value);
  const s = String(value);
  const safe = /^[\s=+@-]/.test(s) ? "'"+s : s;
  return /[",\r\n]/.test(safe) ? '"'+safe.replaceAll('"','""')+'"' : safe;
}

export function periodCsv(data, summary) {
  const header = ["date","pair","model","window","provisional","carried_inputs","skipped_quotes_before","quote_check","return_log_bp",
    "dollar_carry_bp","external_bp","explained_bp","residual_bp",
    ...data.factors.map(f=>f+"_bp"),"cum_return_bp","cum_explained_bp","cum_residual_bp"];
  const {rows,trail} = summary;
  const lines = rows.map(({date,y,sys,exo,e,parts,pending,flags,omitted},i)=>[
    date,data.pair,data.model,data.window,Number(pending),flags.join("|"),omitted.join("|"),
    !data.quote_coverage ? "unknown" : summary.unverified.includes(date) ? "unverified" : "matched",y*BP,
    sys*BP,exo*BP,(sys+exo)*BP,e*BP,...parts.map(v=>v*BP),
    trail.actual[i],trail.explained[i],trail.residual[i],
  ]);
  return [header,...lines].map(row => row.map(cell).join(",")).join("\r\n")+"\r\n";
}
