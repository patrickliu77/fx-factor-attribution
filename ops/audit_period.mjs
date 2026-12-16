// Check the saved dataset and the user-facing controls in a real browser.
// Pass a base URL and output directory. FXDASH_STATIC_FIXTURE serves a local build.
import assert from "node:assert/strict";
import {mkdir, readFile} from "node:fs/promises";
import path from "node:path";
import {staticFixture} from "./browser_static.mjs";
import {periodSummary,periodCsv} from "../src/fxdash/web/static/period.js";

const {chromium}=await import(process.env.FXDASH_PLAYWRIGHT || "playwright");
const base=process.argv[2]?.replace(/\/$/,""), out=process.argv[3];
if (!base || !out) throw Error("Pass a dashboard URL and screenshot directory");
const fixture=process.env.FXDASH_STATIC_FIXTURE;
await mkdir(out,{recursive:true});
const api=async (route,query={})=>{
  const entries=Object.entries(query);
  if (fixture) {
    const suffix=entries.sort().map(([k,v])=>"."+k+"-"+v).join("");
    return JSON.parse(await readFile(path.join(fixture,"api",route+suffix+".json"),"utf8"));
  }
  const res=await fetch(base+"/api/"+route+"?"+new URLSearchParams(entries));
  assert.ok(res.ok,route);
  return res.json();
};
const meta=await api("meta");
const sum=values=>values.reduce((s,v)=>s+v,0);
const rms=values=>Math.sqrt(sum(values.map(x=>x*x))/values.length)*1e4;
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} vs ${b}`);
let comparisons=0, ranges=0, savedRows=0, gaps=0;
for(const pair of meta.pairs) {
  const prices=await api("market/series/"+pair,{range:"max"});
  const five=await api("market/series/"+pair,{range:"5d"});
  assert.deepEqual(five.dates,prices.dates.slice(-6));
  close(five.chg_pct,(prices.values.at(-1)/prices.values.at(-6)-1)*100);
  for(const model of meta.models) for(const window of meta.windows) {
    const d=await api("pairs/"+pair+"/series",{model,window,observations:252});
    assert.equal(d.pair,pair);
    assert.equal(d.model,model);
    assert.equal(d.window,window);
    comparisons++;
    savedRows+=d.dates.length;
    for (const length of [1,5,21,63,d.dates.length]) {
      const last=d.dates.length-1, first=Math.max(last-length+1,0);
      const s=periodSummary(d,first,last);
      assert.ok(s,`${pair} ${model} ${window} ${length}`);
      const returns=d.y.slice(first), errors=d.residual.slice(first);
      const closed=(_,i)=>!d.provisional[first+i];
      close(s.actual,sum(returns));
      close(s.actual,sum(Object.values(s.contributions))+s.residual);
      close(s.trail.explained.at(-1),1e4*(sum(returns)-sum(errors)));
      close(s.trail.residual.at(-1),1e4*sum(errors));
      assert.equal(s.provisional,returns.length-returns.filter(closed).length);
      if (returns.filter(closed).length>=2) {
        close(s.score.rmse,rms(errors.filter(closed)));
        close(s.score.zero,rms(returns.filter(closed)));
      } else assert.equal(s.score,null);
      if (s.covered) {
        const a=prices.dates.indexOf(d.dates[first]), b=prices.dates.indexOf(d.dates[last]);
        assert.ok(a>0 && b-a+1===returns.length);
        close(Math.expm1(s.actual),prices.values[b]/prices.values[a-1]-1);
      } else gaps++;
      const csv=periodCsv(d,s).trim().split(/\r?\n/);
      assert.equal(csv.length,returns.length+1);
      close(Number(csv.at(-1).split(",").at(-1)),1e4*sum(errors));
      ranges++;
    }
  }
}

const errors=[];
const browser=await chromium.launch({headless:true});
try {
  for(const [lang,width,theme] of [["en",1440,"light"],["zh",1280,"dark"],["en",320,"light"],["zh",390,"dark"]]) {
    const context=await browser.newContext({viewport:{width,height:950},reducedMotion:"reduce"});
    await staticFixture(context,base);
    await context.addInitScript(([l,t])=>{
      localStorage.setItem("fxdash.lang",l);
      localStorage.setItem("fxdash.theme",t);
    },[lang,theme]);
    const p=await context.newPage();
    p.on("pageerror",e=>errors.push(e.message));
    p.on("response",r=>{if (r.status()>=400 && !r.url().endsWith("/build.json")) errors.push(r.status());});
    const shot=async name=>{
      await p.evaluate(()=>document.fonts.ready);
      const over=await p.evaluate(()=>{
        const controls=[...document.querySelectorAll(".daily-history header :is(button,select)")];
        return controls.filter((el,i)=>controls.slice(i+1).some(o=>{
          const a=el.getBoundingClientRect(), b=o.getBoundingClientRect();
          return Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 &&
            Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1;
        })).map(el=>el.outerHTML.slice(0,72));
      });
      assert.deepEqual(over,[]);
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await p.screenshot({path:path.join(out,`${name}-${lang}-${width}.png`)});
    };
    const active=()=>p.locator('#view:not([aria-busy]) [data-research="contribution"] canvas').waitFor();
    await p.goto(base+"/#/research/USDMXN/21");
    await active();
    assert.equal(await p.locator(".history-preset [aria-pressed=true]").getAttribute("data-span"),"21");
    const d=await api("pairs/USDMXN/series",{window:126,model:"ols",observations:252});
    const n=d.dates.length;
    const period=periodSummary(d,n-21,n-1);
    assert.equal(await p.inputValue("#history-from"),String(n-21));
    await shot("period");
    await p.locator(".period-check summary").click();
    const values=await p.locator(".period-check dd").allTextContents();
    assert.equal(+values[0],period.score.n);
    assert.equal(parseFloat(values[2]),Number(period.score.rmse.toFixed(2)));
    const saving=p.waitForEvent("download");
    await p.locator(".period-export").click();
    const download=await saving;
    const csv=await readFile(await download.path(),"utf8");
    assert.equal(csv,periodCsv(d,period));
    await p.locator('[data-span="1"]').click();
    assert.equal(await p.locator(".history-path").isVisible(),false);
    await shot("day");
    await p.locator('[data-span="5"]').click();
    const final=d.provisional.lastIndexOf(false);
    if (final<n-1) await p.locator('[data-step="final"]').click();
    assert.equal(await p.inputValue("#history-date"),String(final));
    assert.equal(await p.inputValue("#history-from"),String(final-4));
    await p.selectOption("#history-from",String(final-10));
    await p.locator('[data-step="-1"]').click();
    assert.equal(await p.inputValue("#history-from"),String(final-10));
    await p.locator('[data-span="0"]').click();
    assert.equal(await p.inputValue("#history-from"),"0");
    await p.locator('[data-step="end"]').click();
    for (const day of d.quote_coverage?.skipped || [])
      assert.ok((await p.locator(".history-source").innerText()).includes(day));
    await p.locator('[data-span="63"]').click();
    await p.locator('[data-ctl=model] [data-v=lasso]').click();
    await p.locator('[data-research=selection] canvas').waitFor();
    await p.selectOption("#research-pair","USDJPY");
    await p.waitForURL("**/#/research/USDJPY");
    await p.locator(".research-identity h1",{hasText:"USD/JPY"}).waitFor();
    await active();
    assert.equal(await p.locator(".history-preset [aria-pressed=true]").getAttribute("data-span"),"63");
    await shot("lasso");
    await p.goto(base+"/#/attribution");
    await p.locator('#periodctl [data-days="5"]').click();
    await p.locator('.attrrow a[href="#/research/USDMXN/5"]').click();
    await active();
    assert.equal(await p.locator(".history-preset [aria-pressed=true]").getAttribute("data-span"),"5");
    assert.equal(await p.locator('[data-ctl=model] [aria-pressed=true]').getAttribute("data-v"),"lasso");
    await p.goto(base+"/#/checks/shrink/USDMXN");
    await p.locator('[data-lag="shrink"][data-span-key="all"][aria-pressed=true]').waitFor();
    assert.equal(await p.inputValue("#study-arm"),"shrink");
    assert.equal(await p.locator(".study-detail h3").innerText(),"USD/MXN");
    await shot("shrink");
    await context.close();
  }
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({comparisons,savedRows,ranges,gaps,errors}));
} finally {await browser.close();}
