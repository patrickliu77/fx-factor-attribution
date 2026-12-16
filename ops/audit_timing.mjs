// Local browser acceptance for the daily model checks, price comparison and history slider.
// As in audit_frontend.mjs, FXDASH_STATIC_FIXTURE optionally serves a local export.
import assert from "node:assert/strict";
import {mkdir, readFile} from "node:fs/promises";
import path from "node:path";
import {staticFixture} from "./browser_static.mjs";
import {blendAt} from "../src/fxdash/web/static/timing.js";

// Compare the in-browser identity to an independent calculation on daily errors.
const a = [10,-2,-7,15], b = [-2,10,-7,-8];
const loss = w => Math.sqrt(a.reduce((sum,e,i) => sum+((1-w)*e+w*b[i])**2,0)/a.length);
const demo = {fixed:loss(0), other:loss(1), blend:loss(.5), fixed_residual:a.at(-1),
  residual:(a.at(-1)+b.at(-1))/2, observed:-20};
for(let i=0;i<=100;i++) {
  const w=i/100, point=blendAt(demo,w);
  assert.ok(Math.abs(point.rmse-loss(w))<1e-10);
  assert.ok(Math.abs(point.error-((1-w)*a.at(-1)+w*b.at(-1)))<1e-10);
}
const {chromium} = await import(process.env.FXDASH_PLAYWRIGHT || "playwright");
const base = process.argv[2]?.replace(/\/$/, "");
const out = process.argv[3];
if (!base || !out) throw Error("Pass dashboard URL and a screenshot directory");
await mkdir(out,{recursive:true});
const browser = await chromium.launch({headless:true});
const layouts = [["zh",1440,"light"],["en",1366,"dark"],["zh",390,"dark"],["en",360,"light"]];
const errors = [];
let views = 0;
try {
  for (const [lang,width,theme] of layouts) {
    const context = await browser.newContext({viewport:{width,height:950}});
    await staticFixture(context,base);
    await context.addInitScript(([l,t]) => {
      localStorage.setItem("fxdash.lang",l);
      localStorage.setItem("fxdash.theme",t);
    },[lang,theme]);
    const page = await context.newPage();
    page.on("pageerror",err => errors.push(err.message));
    page.on("response",r => {
      if (r.status() >= 400 && !new URL(r.url()).pathname.endsWith("/build.json")) errors.push(r.status());
    });
    const capture = async key => {
      await page.evaluate(()=> document.fonts.ready);
      const overflow = await page.evaluate(()=> document.documentElement.scrollWidth-innerWidth);
      assert.ok(overflow<=1, JSON.stringify({lang,width,key,overflow}));
      await page.screenshot({path:path.join(out,[key,lang,width,theme].join("-")+".png")});
    };
    const done = () => page.locator(".comparison:not([aria-busy]) .compare-row").first().waitFor();
    await page.goto(base+"/#/fx");
    await done();
    await page.locator("[data-chart] canvas").last().waitFor();
    assert.equal(await page.locator(".compare-row").count(),6);
    assert.equal(await page.locator(".compare-notice").innerText(),"");
    assert.equal(await page.locator(".compare-reset").isVisible(),false);
    if (await page.locator("#tape").isVisible()) {
      assert.equal((await page.locator("#tape").boundingBox()).height,width>760?30:27);
    }
    const identities = () => page.locator(".compare-row").evaluateAll(rows=>rows.map(x=>x.dataset.line));
    await page.locator('[data-sort="pair"]').click();
    const ordered = await identities();
    assert.deepEqual(ordered,[...ordered].sort());
    await page.locator('[data-sort="pair"]').click();
    assert.deepEqual(await identities(),ordered.reverse());
    await page.locator('[data-sort="change"]').click();
    const changes = await page.locator(".compare-row").evaluateAll(rows=>rows.map(x=>parseFloat(x.children[2].textContent)));
    assert.deepEqual(changes,[...changes].sort((a,b)=>b-a));
    const read = page.locator('[aria-controls="fx-read"]');
    await read.click();
    assert.equal(await page.locator("#fx-read").isVisible(),true);
    await read.click();
    assert.equal(await page.locator("#fx-read").isVisible(),false);
    await capture("market");
    // Read the same aligned dates with the cursor and keyboard, without reordering.
    const plot = page.locator(".compare-plot");
    const dates = await plot.evaluate(el => window.echarts.getInstanceByDom(el).getOption().xAxis[0].data);
    const watchDate = () => page.locator(".compare-header time").getAttribute("datetime");
    const latestRows = await page.locator(".compare-row").allTextContents();
    await plot.press("Home");
    assert.equal(await watchDate(),dates[0]);
    for (const value of await page.locator(".compare-row").evaluateAll(rows=>rows.map(r=>r.children[2].textContent))) {
      assert.equal(value,"0.00%");
    }
    await plot.press("ArrowRight");
    assert.equal(await watchDate(),dates[1]);
    await plot.press("Escape");
    assert.equal(await watchDate(),dates.at(-1));
    assert.deepEqual(await page.locator(".compare-row").allTextContents(),latestRows);
    await page.locator('[data-scale="index"]').click();
    const axisAt = () => plot.evaluate(el => window.echarts.getInstanceByDom(el).getOption().yAxis[0].axisLabel.formatter(105));
    assert.equal(await axisAt(),"105");
    await page.locator('[data-scale="percent"]').click();
    assert.equal(await axisAt(),"5%");
    const daily = page.locator(".daily-table tbody tr");
    await page.locator('[data-layout="table"]').click();
    assert.equal(await daily.count(),6);
    const amounts = () => daily.evaluateAll(rows => rows.map(r => Math.abs(parseFloat(r.cells[4].textContent))));
    const abs = await amounts();
    assert.deepEqual(abs,[...abs].sort((x,y)=>y-x));
    await page.locator('[data-daily-sort="residual"]').click();
    assert.deepEqual(await amounts(),abs.reverse());
    await capture("daily-table");
    await page.reload();
    await daily.last().waitFor();
    assert.equal(await page.locator(".cards").isVisible(),false);
    await page.locator('[data-layout="cards"]').click();
    await page.locator("[data-chart] canvas").last().waitFor();
    await done();
    for (const range of (width===1440?["5d","1m","ytd","1y","5y","max","6m"]:["1m"])) {
      await page.locator('[data-horizon="'+range+'"]').click();
      await done();
      const chart = await page.evaluate(() => {
        const options = window.echarts.getInstanceByDom(document.querySelector(".compare-plot")).getOption();
        return options.series.map((s,i) => {
          const row = document.querySelectorAll(".compare-row")[i];
          return [s.data.length,s.data[0],s.data.at(-1)-100,parseFloat(row.children[2].textContent)];
        });
      });
      assert.equal(chart.length,6);
      for(const [n,start,delta,shown] of chart) {
        assert.ok(n===chart[0][0] && n>=2);
        assert.equal(start,100);
        assert.ok(Math.abs(delta-shown)<.0051);
      }
    }
    const mxn = page.locator('[data-line="USDMXN"]');
    await mxn.click();
    assert.equal(await mxn.getAttribute("aria-pressed"),"true");
    await page.locator('[data-sort="last"]').click();
    assert.equal(await mxn.getAttribute("aria-pressed"),"true");
    await page.locator('[data-line=""]').click();
    assert.equal(await mxn.getAttribute("aria-pressed"),"false");
    await page.goto(base+"/#/checks");
    await page.locator(".forest-row").first().waitFor();
    await capture("checks");
    const data = await page.evaluate(async staticMode =>
      (await fetch("api/research/timing"+(staticMode?".json":""))).json(), !!process.env.FXDASH_STATIC_FIXTURE);
    assert.equal(data.available,true);
    assert.ok(!JSON.stringify(data).includes("input_sha256"));
    const arms = await page.locator("#study-arm option").evaluateAll(nodes => nodes.map(x=>x.value));
    assert.equal(arms.length,12);
    assert.ok(arms.includes("shrink") && arms.includes("lag_external"));
    for (const arm of width===1440?arms:["lag1","blend"]) {
      await page.selectOption("#study-arm",arm);
      const periods = await page.locator("[data-epoch]").evaluateAll(nodes=>nodes.map(x=>x.dataset.epoch));
      for (const period of width===1440?periods:["all","latest"]) {
        await page.locator('[data-epoch="'+period+'"]').click();
        const shown = await page.locator(".forest-row").evaluateAll(rows=>rows.map(x=>
          [x.dataset.studyPair,...[1,2,4].map(i=>Number(x.children[i].textContent))]));
        assert.equal(shown.length,6);
        for (const [pair,fixed,candidate,delta] of shown) {
          const d = data.pairs[pair];
          const r = arm==="blend"?d.clocks.periods[period]:d.periods[period];
          const a = arm==="blend"?r.fixed:r.metrics.base.rmse;
          const b = arm==="blend"?r.blend:r.metrics[arm].rmse;
          assert.ok(Math.abs(fixed-a)<.0051 && Math.abs(candidate-b)<.0051 && Math.abs(delta-(b-a))<.0051);
        }
        views++;
      }
    }
    await page.locator('[data-epoch="all"]').click();
    await page.locator('[data-study-pair="USDMXN"]').click();
    assert.equal(await page.locator(".study-detail h3").innerText(),"USD/MXN");
    const total = await page.locator(".reconciliation dd").allTextContents();
    const actual = parseFloat(total.pop());
    assert.ok(Math.abs(total.reduce((a,b)=>a+parseFloat(b),0)-actual)<.05);
    assert.ok(Math.abs(actual-data.pairs.USDMXN.clocks.periods.all.observed)<.0051);
    await page.selectOption("#study-arm","lag1");
    await page.locator('[data-epoch="all"]').click();
    await page.locator('[data-study-pair="USDMXN"]').click();
    await page.locator('[data-lag="shrink"][data-span-key="all"]').click();
    assert.equal(await page.inputValue("#study-arm"),"shrink");
    const shrink = data.pairs.USDMXN.periods.all.metrics.shrink;
    assert.equal(Number(await page.locator('[data-study-pair="USDMXN"] span').nth(1).innerText()),
      Number(shrink.rmse.toFixed(2)));
    await capture("lag-controls");
    await page.goto(base+"/#/checks/blend/USDMXN");
    const weight = page.locator("#mix-weight");
    await weight.waitFor({timeout:8000});
    const sample = data.pairs.USDMXN.clocks.periods.all;
    const table = await page.locator(".forest").innerText();
    for(const [w,score,error] of [[0,sample.fixed,sample.fixed_residual],[50,sample.blend,sample.residual],
      [100,sample.other,2*sample.residual-sample.fixed_residual]]) {
      await weight.fill(String(w));
      const [fit,residual,rmse] = (await page.locator(".mix-result td").allTextContents()).map(Number);
      assert.ok(Math.abs(fit+residual-sample.observed)<.011);
      assert.ok(Math.abs(error-residual)<.0051 && Math.abs(score-rmse)<.0051);
    }
    assert.equal(await page.locator(".forest").innerText(),table);
    await page.locator("[data-equal]").click();
    assert.equal(await weight.inputValue(),"50");
    await capture("mix");
    if(width===1440) {
      const downloading = page.waitForEvent("download");
      await page.locator(".study-export").click();
      const download = await downloading;
      const csv = await readFile(await download.path(),"utf8");
      assert.equal(csv.trim().split(/\r?\n/).length,7);
      assert.ok(csv.includes("blend,all,USDMXN"));
      assert.ok(!csv.includes("input_sha256"));
    }
    await page.locator(".study-detail a").click();
    await page.locator('[data-research="contribution"] canvas').waitFor();
    await capture("history");
    const last = Number(await page.locator("#history-range").getAttribute("max"));
    assert.equal(last,251);
    await page.locator('[data-step="-1"]').click();
    assert.equal(await page.inputValue("#history-date"),String(last-1));
    await page.selectOption("#history-date","0");
    assert.ok(await page.locator('[data-step="-1"]').isDisabled());
    const slider = page.locator("#history-range");
    await slider.press("ArrowRight");
    assert.equal(await page.inputValue("#history-date"),"1");
    await page.locator('[data-step="end"]').click();
    assert.equal(await slider.inputValue(),String(last));
    await context.close();
  }
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({layouts:layouts.length,views,errors}));
} finally {
  await browser.close();
}
