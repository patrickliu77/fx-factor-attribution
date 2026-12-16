// Reader-facing account of the implemented model. Equations use local MathJax.
// Figures share their source with the standalone SVGs linked from the README.
import { getLang } from './i18n.js';
import { methodologyFigure } from './methodology-figures.js';

function figure(name, lang, number, caption) {
  const open = lang === 'zh' ? '查看完整图' : 'Open full figure';
  const scroll = lang === 'zh' ? '可横向滚动查看图示' : 'Scrollable diagram';
  return `<figure class="method-figure">
    <div class="method-figure__scroll" tabindex="0" role="region" aria-label="${scroll}">${methodologyFigure(name, lang)}</div>
    <figcaption><span class="method-figure__number">${number}</span><span>${caption}</span>
      <a href="figures/${name}-${lang}.svg" target="_blank" rel="noopener">${open} ↗</a></figcaption>
  </figure>`;
}

function en() {
  return String.raw`<article class="method" lang="en">
<p class="method__back"><a href="#/attribution">← Attribution</a></p>
<header class="method__intro">
  <p class="method__eyebrow">Research notes / Methodology</p>
  <h1>Reading a daily FX move</h1>
  <p class="lede">The dashboard splits a currency's daily return into factor contributions and a residual. This page follows the calculation from market observations to attribution, news context and the daily briefing.</p>
  <p class="method__meta">Six USD pairs <span>Daily log returns</span><span>Default: OLS, 126 days</span></p>
  <p class="method__meta">Calculation revision · 2026-12-14.fx-quality-asof</p>
</header>

<section class="method__section">
<h2><span>01</span> The return we measure</h2>
<p>All six pairs use USD/XXX quotes: EUR, JPY, CAD, NOK, AUD and MXN. A rise means a stronger dollar. EUR/USD and AUD/USD feeds are inverted before returns are calculated.</p>
<p>\[ y_t = \ln(P_t/P_{t-1}) \]</p>
<p>Attribution describes a completed trading day. The factors are aligned to the same market event time as that return. Multiplying a log return by 10,000 gives the basis point units used in the attribution tables. This closely approximates the percentage price change for small moves.</p>
${figure('pipeline','en','01','Each estimator produces a separate daily record. The three coloured groups are the contribution categories used on the FX page.')}
</section>

<section class="method__section">
<h2><span>02</span> Building the factor panel</h2>
<p>The dollar factor measures the return shared with other currencies. For pair \(p\), it takes the equal weighted mean of available returns from the other five pairs:</p>
<p>\[ D_t^{(-p)}=\frac{1}{|A_{p,t}|}\sum_{q\in A_{p,t}} y_t^{(q)}, \qquad A_{p,t}=\{q:q\ne p,\ y_t^{(q)}\text{ available}\}. \]</p>
<p>With all five observations present, the denominator is five. Carry takes the mean return of a fixed low yield group, JPY and EUR, less the mean return of a high yield group, MXN and AUD. The explained pair is removed from its group. The calculation uses available observations within each group.</p>
<p>Every pair also uses changes in short and long US minus foreign yield differentials and the daily change in VIX. The remaining baseline factors are specific to each pair:</p>
<div class="tblwrap"><table><caption>Baseline additions and matched yield maturities</caption>
<thead><tr><th scope="col">Pair</th><th scope="col">Additional factors</th><th scope="col">Short / long</th></tr></thead>
<tbody><tr><td>USD/EUR</td><td>Common core only</td><td>2Y / 10Y</td></tr>
<tr><td>USD/JPY</td><td>Gold</td><td>2Y / 10Y</td></tr>
<tr><td>USD/CAD</td><td>WTI crude</td><td>2Y / 10Y</td></tr>
<tr><td>USD/NOK</td><td>Brent crude</td><td>3Y / 10Y</td></tr>
<tr><td>USD/AUD</td><td>Copper, gold</td><td>2Y / 10Y</td></tr>
<tr><td>USD/MXN</td><td>EMB return</td><td>1Y / derived long yield</td></tr></tbody></table></div>
<p>Lasso can also select <code>HY_EXCESS</code>, the adjusted log return of HYG less IEI, and <code>dHY_OAS</code>, the change in the US high yield spread. AUD adds only HY_EXCESS. The candidate menu contains at most eight factors.</p>
<p>The two yield legs are aligned separately, subtracted, then differenced over time. Norway's short leg is matched to US 3Y; Mexico's CETES short leg is matched to US 1Y. Mexico's long yield is derived from an official bond price, coupon and remaining maturity series and checked against an official monthly series. Commodity and ETF inputs use log returns; yield, VIX and spread inputs use differences.</p>
</section>

<section class="method__section">
<h2><span>03</span> Fitting the coefficients</h2>
<p>Each day's coefficients use the previous 63, 126 or 252 trading observations. For day \(t\), the window is \([t-w,t-1]\). Keeping that day's move outside the fit prevents a large observation from changing the coefficients used to account for it.</p>
${figure('timeline','en','02','The window length controls how much history informs the coefficient. The contribution itself uses the factor move on day t.')}
<p>Within the window, each factor is centred and divided by its standard deviation; the FX return is centred too. After fitting, the slopes are converted back to the factor's original units. OLS uses the baseline set. Ridge uses the same set with a penalty that shrinks the coefficients. Lasso uses the candidate menu to select columns, then OLS estimates new slopes on the retained columns.</p>
${figure('lasso','en','03','The retained variables here are illustrative. The selection and the refit use the same historical window.')}
<p>Ridge and Lasso each choose their penalty using three forward time series splits within the window. They search a 25 point logarithmic grid, initially from \(10^{-4}\) to \(10^4\), with expansion at a boundary. Penalties are reselected every 21 trading observations; coefficients are refitted daily. Each estimator retains its own contribution series.</p>
<p>Each split learns the factor means, standard deviations and return mean from its training fold. Validation observations use those same values. The final daily fit then uses the full historical window.</p>
<details class="method__detail"><summary>Estimation equations</summary>
<p>Let \(Z\) be the standardised factor matrix and \(y_c\) the centred return. The solvers use:</p>
<p>\[ \begin{aligned}
\hat b_{\mathrm{OLS}}&=\arg\min_b\|y_c-Zb\|_2^2,\\
\hat b_{\mathrm{Ridge}}&=(Z^\top Z+\lambda I)^{-1}Z^\top y_c,\\
\hat b_{\mathrm{Lasso}}&=\arg\min_b\left\{\frac{1}{2n}\|y_c-Zb\|_2^2+\lambda\|b\|_1\right\}.
\end{aligned} \]</p>
<p>For Lasso, \(S=\{i:\hat b_i\ne0\}\) supplies the columns for an unpenalised OLS refit. In every case, the final coefficient in original units is \(\beta_i=b_i/\sigma_i\). An empty selection gives zero factor contributions and assigns the entire daily return to the residual.</p>
</details>
</section>

<section class="method__section">
<h2><span>04</span> From coefficients to contributions</h2>
<p>\[ c_{i,t}=\beta_{i,t}x_{i,t},\qquad r_t=y_t-\sum_i c_{i,t}. \]</p>
<p>A positive contribution points towards dollar strength; a negative contribution points towards dollar weakness. Opposing contributions can offset one another. The fitted intercept is included in the residual. The accounting identity closes by construction, so closure alone tells us nothing about the model's explanatory power.</p>
<p>The FX page groups dollar and carry as systematic, all remaining factors as exogenous, and the remainder as residual. The Attribution page separates the exogenous group into rates, risk and commodities. Choose 1, 5 or 21 trading observations to change the return period; the training window is a separate setting. Period totals include any provisional observations and carry a note when those are present. Open a pair to inspect individual contributions, coefficient history, training fit and residual z scores. Lasso also shows its selection history.</p>
<p><code>r2_full</code> describes the fit inside the training window. <code>r2_exog</code> comes from refitting that estimator after removing dollar and carry. It measures the fit of the external variables on their own. Both are sample fit statistics; neither measures the fraction of a particular day's move explained.</p>
<p>The FX card's three percentages use absolute contribution sizes as their denominator. Read their signs alongside the percentages. A small net move can contain sizeable contributions in opposite directions.</p>
</section>

<section class="method__section">
<h2><span>05</span> Comparing the estimates</h2>
<p>OLS at 126 days is the default for the FX page and the news trigger. The agreement badge compares its three contribution groups with Ridge and with the OLS refit after Lasso selection. For each comparison, the absolute differences are added and divided by the pair's median absolute OLS residual over the preceding 252 trading records.</p>
<p>A distance state starts after two consecutive days above the pair's trailing 95th percentile and ends after two consecutive days back below the threshold. Ridge divergence and Lasso reselection can appear together. Lasso abstention is shown separately with the length of the current run; those dates are excluded from the Lasso distance quantile sample. Insufficient history is reported as unavailable.</p>
<p>Agreement describes sensitivity to the estimator. A stable allocation can still omit relevant variables. The badge leaves the system health colour unchanged.</p>
<p>The research page compares saved OLS, Ridge and post-Lasso results on dates that are final and available for all three. It shows residual MAE and RMSE, absolute factor-allocation differences from OLS, and Lasso selection changes for the latest 252 shared observations and full shared history. Smaller residuals indicate closer reconstruction on those dates. Realised factors and revised historical data enter this comparison, so it does not establish forecast performance. Lasso also uses a wider factor menu.</p>
<p><a href="#/checks">Model checks ↗</a> compares aligned OLS with extra lags. Each rolling fit ends before the return being explained. The inputs can include realised same-day factors, quotes carried through a holiday and later revisions. A strong fit alone cannot establish causality or a tradable forecast.</p>
<p>A close more than 1% beyond the reported daily range or a reviewed suspect quote is quarantined. Both returns using it leave the model and baskets. The FX calendar stays intact. External data use the latest observation on or before each session, followed by the pair's offset. <a href="#/checks/blend/USDMXN">USD/MXN weighting example ↗</a></p>
<details class="method__detail"><summary>What does adding yesterday's factors change?</summary>
<p>\[ y_t = \widehat\beta^\top x_t + \widehat\gamma^\top x_{t-1} + r_t. \]</p>
<p>The timing study aligns the raw series first. Where a US close already enters one FX session late, the additional lag reaches back two sessions. The two-day test adds a second lag, and the five-day test also adds the mean of lags three through five. Every variant including the baseline requires six consecutive complete, confirmed observations. Each fit uses the preceding 126 eligible rows. This replay uses one saved input vintage, so the baseline can differ from previously frozen results.</p>
<p>We compare root mean squared errors in log basis points on the same dates. The score \(1-\sum_t r_t^2/\sum_t y_t^2\) uses zero as a reference. A negative number indicates greater loss than the reference. Paired 21-observation blocks of saved errors give descriptive intervals without refitting or adjusting for repeated comparisons.</p>
<p>The separate close-time study averages signed contributions from two regressions on shared confirmed dates. The alternative uses no delay when both legs were delayed and one session for both legs otherwise. The FX baskets keep the current date. The USD/MXN comparison was developed after inspecting the data. Its forward check records the first result for the latest newly confirmed close on each full live run, up to 126 distinct closes. The comparison cannot change the production settings.</p>
</details>
<details class="method__detail"><summary>PCA and model health</summary>
<p>PCA is retained as a check on market structure. Open the folded PCA view on the Attribution page to see how concentrated the six currencies' common variation is, and how closely dollar and carry follow it. This view uses the selected training window, independently of the regression model and return period.</p>
<p>For the largest eigenvalue of the standardised return correlation matrix, the PC1 variance share is \(\lambda_1/\sum_j\lambda_j\). It measures concentration inside the historical window. It does not measure the fraction of today's return explained.</p>
<p>Rolling PCA tracks the common structure of the six currency returns. The monitor records the absolute correlation between PC1 and dollar, the absolute correlation between PC2 and carry, and the projection \(R^2\) of carry onto the span of PC2 and PC3. Their reference thresholds in the current implementation are 0.9, 0.6 and 0.5 respectively. The older PC2 correlation flag is still recorded.</p>
<p>The projection measures how closely carry lies within that two dimensional space as the individual components rotate. PCA supplies monitoring statistics. The named dollar, carry and market factors supply the attribution.</p>
<p>The PCA eigensystem comes from the return correlation matrix. Component scores and projections use centred, standardised returns so that they share the eigensystem's units.</p>
<p>These monitoring baskets use the full panel. Single-pair attribution uses target-excluded baskets. All three diagnostics come from the currency returns themselves, so independent evidence is still needed for economic interpretations. The monitor does not perform PCA regression on external factors or change their daily contributions. Ridge and post-Lasso retain their respective shrinkage and selection roles.</p>
<p>Model health checks compare rolling fit with the pair's own history and the other pairs. A separate heartbeat records when the pipeline last completed successfully. These checks help distinguish a change in fit from a missed run.</p>
</details>
</section>

<section class="method__section">
<h2><span>06</span> Residuals and the news note</h2>
<p>The residual is scaled by its own standard deviation over the preceding 126 trading records:</p>
<p>\[ z_t=\frac{r_t}{\mathrm{sd}(r_{t-126},\ldots,r_{t-1})}. \]</p>
<p>The narrative trigger requires both \(|z_t|\ge2\) and \(|r_t|\ge50\) bp. At most three pairs are selected on a date, ranked by absolute z score. The absolute floor limits writeups of small moves during quiet periods.</p>
<p>Google News RSS supplies reporting around the trigger date. Gemini receives those sources, the daily attribution, recent fit and residual statistics, and any previous note for that pair. It writes about the reporting, the model's coverage of the event, and observations that could help assess the explanation. Publication dates and event dates are treated separately.</p>
<p>Six checks cover retrieved source IDs, source dates, exact numeric strings, causal claims, directional forecasts and matching citations in English and Chinese. Failed drafts are kept for review. These checks can catch formal errors; assessing whether the reporting supports the interpretation still requires judgment.</p>
<p>The residual belongs to the currency and trading day. News links provide context for that observation. A story's individual contribution remains unmeasured.</p>
<p>The daily headline feed is available independently of narrative triggers. The local service caches it for 30 minutes. The public site captures it when the page is built and displays the fetch time.</p>
<p>A separate panel starts from the two largest factor contributions and retrieves factor-related reporting alongside a currency-context search. It retains exclusion reasons for explicit quote pages and unrelated institutional-name matches. These links are reading leads, with no new causal judgment. News publication dates have day precision; observation timestamps record the actual retrieval time.</p>
<p>Matching links and similar headlines are grouped to reduce repeat coverage. A flagged currency day shares one model explanation across its stories. The News page initially shows four headlines, with more reporting and screening details available on demand. Grouping can miss paraphrased duplicates; several publisher names do not establish independent confirmation.</p>
</section>

<section class="method__section">
<h2><span>07</span> From saved evidence to a briefing</h2>
<p>A dated briefing combines saved attribution with the reporting available when its input packet was collected. Code prints the figures and factor definitions. Gemini can add source-linked context for up to three large currency moves. The notes are checked before publication; rejected commentary leaves a numeric summary. Free-form AI forecasts remain withheld.</p>
${figure('delivery','en','04','One saved edition supplies the text, recording and email. A public-file check comes before campaign submission; inbox receipt is a separate check.')}
<p>The morning task starts preparing at 08:50 America/New_York and targets publication at 09:00 on weekdays. A separate catch-up task checks after late login and can prepare that day's edition after 09:05. Both need the computer awake, signed in and online. Catch-up evidence keeps its actual observation time and its own label. GitHub Pages serves the saved snapshot while the computer is off.</p>
<p>The News page and email lead with a short market recap: the dollar's broad direction, up to two standout percentage moves and a point to watch. One substantial model gap or short checked news item may add context. The original figures, factor contributions and residuals remain in Details and sources. Code derives the recap from the frozen edition without another language-model call. Azure reads the same recap, usually in about half a minute to a minute. Text remains available if speech generation fails.</p>
<details class="method__detail"><summary>Inputs, publication checks and retries</summary>
<p>The scheduled entries first check saved dates for all six pairs. If inputs are missing or old, they can request the existing live task with a bounded retry budget. An eligible saved packet or edition is reused. Generation claims prevent repeated model calls after interruption; a publication retry uses the same text and input hashes.</p>
<p>New packets also retain the official BLS and BEA release schedules as observed. Times are shown in New York time. Coverage is limited to these US sources and includes no consensus forecasts or released figures. Missing sources remain labelled. An empty snapshot cannot establish that no releases are scheduled. Old editions are not rewritten when a later calendar arrives.</p>
<p>Recordings have their own version, hash, transcript and generation time. Azure requires separate operator credentials and quota; installed Windows voices remain a local option. Failed Azure requests never silently fall back to Windows speech. A successful file is reused. Failed synthesis permits at most two attempts per language, edition and audio version, with a fifteen-minute cooldown.</p>
<p>A Git push starts deployment. A later check compares the actual public edition, text, calendar context and both MP3 hashes with the saved version. The News archive exposes the latest twenty saved editions and keeps sources and run details in expandable sections. These observations describe what was checked at that time; they cannot prove that the host is still running.</p>
</details>
<details class="method__detail"><summary>Email subscriptions and delivery limits</summary>
<p>The subscription button opens a Brevo-hosted form in the selected language. A reader joins its list only after confirming by email. Brevo stores subscriber addresses and provides unsubscribe links. Keys, addresses and private sender settings are excluded from the public site and repository.</p>
<p>The local task submits saved briefing text and an audio link after the public-file check passes. A persistent claim limits submission to one campaign per language and New York date. An ambiguous provider response needs manual review before another send. Past missed days are not sent as a backlog.</p>
<p>The target is 09:00 New York time, with same-day catch-up after late login. Generation, deployment and mail queues can delay arrival. A provider's accepted or delivered status alone cannot confirm inbox receipt. Delivery acceptance checks actual saved evidence without requiring a fixed-hour arrival or a consecutive-day streak. Inbox arrival, playable audio and unsubscribe each need their own real-world check.</p>
</details>
</section>

<section class="method__section">
<h2><span>08</span> Sources and data revisions</h2>
<p>Prices and ETF series come from Yahoo Finance. FRED supplies US yields, VIX and credit spreads. Foreign yield series use the official sources below.</p>
${sources('en')}
<p>Acquisition tries the online source, the last successful cache, then a supplied local file. Fallbacks and missing observations are logged. Alignment is fixed by pair; joining and differencing take place on that pair's date index. The history begins in January 2010, with the first attribution appearing after the selected training window.</p>
<p>The latest panel row is provisional until later data confirms it. Publication delays, including RBA releases, can leave additional provisional rows. Local holidays can produce stale values with no later replacement. These cases have separate flags. Regular runs freeze completed history and record provisional replacements when source dates advance.</p>
<p>The published page is a snapshot. Its build time, the pipeline's last successful run and the narrative's last run are shown separately so the age of each stage remains visible.</p>
</section>
</article>`;
}

function sources(lang) {
  const zh = lang === 'zh';
  const rows = [
    ['EUR','Deutsche Bundesbank','https://www.bundesbank.de/en/statistics'],
    ['JPY',zh?'日本财务省':'Japan Ministry of Finance','https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/'],
    ['CAD','Bank of Canada Valet','https://www.bankofcanada.ca/valet/docs'],
    ['NOK','Norges Bank','https://www.norges-bank.no/en/topics/Statistics/'],
    ['AUD','Reserve Bank of Australia, F2','https://www.rba.gov.au/statistics/tables/'],
    ['MXN','Banxico SIE','https://www.banxico.org.mx/SieInternet/'],
  ];
  return `<div class="tblwrap"><table><caption>${zh?'外国收益率官方来源':'Official foreign yield sources'}</caption><thead><tr><th scope="col">${zh?'货币':'Currency'}</th><th scope="col">${zh?'发布机构':'Publisher'}</th></tr></thead><tbody>${rows.map(([p,n,u])=>`<tr><td>${p}</td><td><a href="${u}" target="_blank" rel="noopener">${n} ↗</a></td></tr>`).join('')}</tbody></table></div>`;
}

function zh() {
  return String.raw`<article class="method" lang="zh-CN">
<p class="method__back"><a href="#/attribution">← 归因</a></p>
<header class="method__intro">
  <p class="method__eyebrow">研究说明 / Methodology</p>
  <h1>一天的汇率变动，如何分解</h1>
  <p class="lede">仪表盘将每日汇率收益拆成各因子贡献与残差。这一页从市场数据开始，说明归因如何计算、新闻如何提供背景，以及每日简报怎样生成与发送。</p>
  <p class="method__meta">六组美元汇率 <span>日对数收益</span><span>默认：OLS，126 日</span></p>
  <p class="method__meta">计算版本 · 2026-12-14.fx-quality-asof</p>
</header>

<section class="method__section">
<h2><span>01</span> 收益的定义</h2>
<p>六组汇率统一使用 USD/XXX 报价，涵盖 EUR、JPY、CAD、NOK、AUD 和 MXN。数值上涨表示美元走强。原始 EUR/USD 与 AUD/USD 序列在计算收益前先取倒数。</p>
<p>\[ y_t=\ln(P_t/P_{t-1}) \]</p>
<p>归因针对已经结束的交易日，因子与汇率按有效市场时间对齐。归因表把对数收益乘以 10,000，以基点展示；变动较小时，这个数与价格涨跌幅换算的基点接近。</p>
${figure('pipeline','zh','01','每种估计量分别生成每日记录。底部三种颜色对应 FX 页的三组归因。')}
</section>

<section class="method__section">
<h2><span>02</span> 因子从哪里来</h2>
<p>美元因子衡量单个货币对与其他货币共享的变动。对货币对 \(p\)，从其余五对中取当日有观测值的收益，计算等权均值：</p>
<p>\[ D_t^{(-p)}=\frac{1}{|A_{p,t}|}\sum_{q\in A_{p,t}}y_t^{(q)},\qquad A_{p,t}=\{q:q\ne p,\ y_t^{(q)}\text{ available}\}. \]</p>
<p>五对数据齐全时，分母就是五。套息因子使用固定分组：低息组为 JPY 与 EUR，高息组为 MXN 与 AUD。两组各自剔除被解释的货币对，再用组内可得收益的均值作低减高。</p>
<p>所有货币对都加入短端、长端的美外利差变动，以及 VIX 的日变动。基础模型另外使用以下变量：</p>
<div class="tblwrap"><table><caption>各货币对的附加因子与期限匹配</caption>
<thead><tr><th scope="col">货币对</th><th scope="col">附加因子</th><th scope="col">短端 / 长端</th></tr></thead>
<tbody><tr><td>USD/EUR</td><td>仅使用公共基础因子</td><td>2Y / 10Y</td></tr>
<tr><td>USD/JPY</td><td>黄金</td><td>2Y / 10Y</td></tr>
<tr><td>USD/CAD</td><td>WTI 原油</td><td>2Y / 10Y</td></tr>
<tr><td>USD/NOK</td><td>Brent 原油</td><td>3Y / 10Y</td></tr>
<tr><td>USD/AUD</td><td>铜、黄金</td><td>2Y / 10Y</td></tr>
<tr><td>USD/MXN</td><td>EMB 收益</td><td>1Y / 派生长端收益率</td></tr></tbody></table></div>
<p>Lasso 的候选菜单还包含 <code>HY_EXCESS</code>，即 HYG 与 IEI 调整后收盘价的对数收益之差，以及美国高收益债利差变动 <code>dHY_OAS</code>。AUD 只增加 HY_EXCESS。每个货币对的候选因子最多八个。</p>
<p>利差的两条腿分别对齐，先算美国收益率减外国收益率，再计算时间差分。挪威短端使用 3Y，与美国 3Y 匹配；墨西哥短端使用一年期 CETES，与美国 1Y 匹配。墨西哥长端从官方债券价格、票息和剩余期限序列反推，并用官方月频数据核验。商品与 ETF 使用对数收益，利率、VIX 和利差使用一阶差分。</p>
</section>

<section class="method__section">
<h2><span>03</span> 用此前的窗口估计系数</h2>
<p>每天使用此前 63、126 或 252 个交易观测重新拟合。对 \(t\) 日，窗口为 \([t-w,t-1]\)。当天的大幅变动因此不会改变用来解释它的那组系数。</p>
${figure('timeline','zh','02','窗口长度决定系数参考多少历史。当天贡献使用 t 日的因子变动。')}
<p>窗口内，各因子减去自身均值并除以标准差，汇率收益也去均值。拟合结束后，将斜率换回原量纲。OLS 保留基础因子集；Ridge 在同一因子集上加入收缩惩罚；Lasso 从候选菜单选择列，再用 OLS 对保留列重新估计斜率。</p>
${figure('lasso','zh','03','图中的保留变量仅作示意。变量选择与重拟合使用同一个历史窗口。')}
<p>Ridge 与 Lasso 分别在窗口内进行三折顺时交叉验证，选择惩罚强度。初始搜索网格含 25 个对数间隔点，范围为 \(10^{-4}\) 至 \(10^4\)，命中边界时扩展。惩罚参数每 21 个交易观测重选一次，系数每日重拟合。每条模型路径分别保留自己的贡献序列。</p>
<p>每一折的因子均值、标准差与收益均值均由该折训练数据计算，验证数据沿用这些数值。选定惩罚参数后，再用完整历史窗口进行当天的最终拟合。</p>
<details class="method__detail"><summary>估计公式</summary>
<p>记标准化因子矩阵为 \(Z\)，去均值收益为 \(y_c\)，三种求解方式为：</p>
<p>\[ \begin{aligned}
\hat b_{\mathrm{OLS}}&=\arg\min_b\|y_c-Zb\|_2^2,\\
\hat b_{\mathrm{Ridge}}&=(Z^\top Z+\lambda I)^{-1}Z^\top y_c,\\
\hat b_{\mathrm{Lasso}}&=\arg\min_b\left\{\frac{1}{2n}\|y_c-Zb\|_2^2+\lambda\|b\|_1\right\}.
\end{aligned} \]</p>
<p>Lasso 的非零系数给出集合 \(S=\{i:\hat b_i\ne0\}\)，再在 \(Z_S\) 上进行无惩罚 OLS 重拟合。最终系数统一按 \(\beta_i=b_i/\sigma_i\) 换回原量纲。若 Lasso 选择集为空，因子贡献全部为零，当日收益全部计入残差。</p>
</details>
</section>

<section class="method__section">
<h2><span>04</span> 从系数到贡献</h2>
<p>\[ c_{i,t}=\beta_{i,t}x_{i,t},\qquad r_t=y_t-\sum_i c_{i,t}. \]</p>
<p>正贡献对应美元走强，负贡献对应美元走弱，不同因子可以相互抵消。拟合中的隐含截距并入残差。恒等式按定义闭合，模型解释力需要另外评估。</p>
<p>FX 页把美元与套息贡献归为系统性贡献，其余因子归为外生贡献，剩余部分为残差。Attribution 页将外生部分细分为利率、风险和商品。收益区间可选 1、5、21 个交易观测，训练窗口单独设置。区间内的 provisional 观测参与加总，并在页面注明。点击货币对可查看逐因子贡献、系数历史、训练拟合和残差 z 分数，Lasso 另有因子选择历史。</p>
<p><code>r2_full</code> 是训练窗口内的全模型拟合优度。<code>r2_exog</code> 在去掉美元与套息因子后，用同一种估计方法重新拟合，衡量外部变量独立使用时的拟合程度。两个指标描述样本内拟合情况，单日贡献则由系数与当天因子变动计算。</p>
<p>FX 卡片上的三组百分比按贡献绝对值占比绘制，阅读时需要同时看正负号。净变动较小的一天，也可能包含彼此抵消的大额贡献。</p>
</section>

<section class="method__section">
<h2><span>05</span> 不同估计方法下，结果相差多少</h2>
<p>FX 页和新闻触发器默认使用 126 日 OLS。稳健性徽标将它的三组归因分别与 Ridge、Lasso 后 OLS 重拟合结果比较。每次比较把三组贡献的绝对差相加，再除以该货币对此前 252 个交易记录中 OLS 残差绝对值的中位数。</p>
<p>距离连续两天超过自身历史滚动 95 分位时进入偏离状态，连续两天回到阈值内时退出。Ridge 偏离与 Lasso 换因子可以并列。Lasso 选择集为空时单列“弃权”，附当前连续天数；这些日期从 Lasso 距离的分位样本中剔除。历史不足时显示不可用。</p>
<p>一致性反映归因对估计方法的敏感程度。三路接近时，共同遗漏的变量仍可能影响结果。徽标独立展示，不改变系统健康状态的颜色。</p>
<p>研究页在三种模型共同拥有的已确认日期上比较 OLS、Ridge 与 post-Lasso。最近 252 个共有观测和完整共有历史分别列出残差 MAE、RMSE、相对 OLS 的因子分配差异，以及 Lasso 选集变动率。残差较小表示在这些日期还原波动更接近。比较使用当日实际因子和经过修订的历史数据，预测能力仍需独立检验。Lasso 还使用了更宽的候选因子菜单。</p>
<p><a href="#/checks">模型检验 ↗</a> 将对齐后的 OLS 与加入滞后项的模型比较。训练窗口在目标日之前结束，但因子可能包含当日已实现的变动、假日沿用的报价和后续修订。拟合程度无法证明因果关系或可交易的预测能力。</p>
<p>收盘价超出日线区间超过 1%，或经交叉核查存在疑点时，模型和货币篮子会同时排除用到该报价的两笔收益，保留原交易日历。外部因子先匹配截至当日最近的观测，再应用各币种的偏移。<a href="#/checks/blend/USDMXN">USD/MXN 权重示例 ↗</a></p>
<details class="method__detail"><summary>加入昨天的因子会怎样？</summary>
<p>\[ y_t = \widehat\beta^\top x_t + \widehat\gamma^\top x_{t-1}+ r_t. \]</p>
<p>先对齐行情时点，再向前取滞后项。原本后移一期的美国收盘数据，在第一阶滞后中实际回看两期。二阶实验再加入前两期的值，五阶实验进一步加入第三至第五期均值。基准与各对照均要求连续六行完整且已确认，每次用此前 126 个合格观测估计。检验使用单一存档版本重算，因此可能与历史已冻结的结果不同。</p>
<p>在相同日期上比较残差的均方根误差，单位为对数基点。分数 \(1-\sum_t r_t^2/\sum_t y_t^2\) 以零收益为基准，负值表示误差比每天都填零更大。区间来自对两组既有误差同步抽取连续 21 个观测的样本块，未在每次抽样中重新拟合，也未校正多重比较。</p>
<p>时点组合单独使用两种对齐方式都已确认的共同日期，分别拟合后将带符号贡献等权平均。如果原来两边均后移一期，备选两边均不后移，否则两边均后移一期。外汇组合仍用当期数据。USD/MXN 的组合方案来自事后探索。后续观察仅在每次完整实时任务中记录最新确认日的首份结果，满 126 个不同日期后公布比较，不会自动切换模型。</p>
</details>
<details class="method__detail"><summary>PCA 与模型健康检查</summary>
<p>保留 PCA 的目的是检查市场共同结构。归因页的折叠区域展示六个货币的变化有多集中，以及美元、套息篮子与这种结构是否贴合。这里沿用所选训练窗口，回归模型与收益区间不会改变 PCA。</p>
<p>标准化收益相关矩阵的最大特征值为 \(\lambda_1\)，PC1 的方差占比为 \(\lambda_1/\sum_j\lambda_j\)。它描述历史窗口内面板变化的集中程度，不能当作当天收益的解释份额。</p>
<p>滚动 PCA 用于观察六组货币收益的共同结构。当前监控记录 PC1 与美元因子的绝对相关、PC2 与套息因子的绝对相关，以及套息因子在 PC2、PC3 张成空间上的投影 \(R^2\)。代码中的参考阈值依次为 0.9、0.6 和 0.5。旧的 PC2 相关告警仍保留在记录中。</p>
<p>投影指标观察套息因子与整个二维空间的接近程度，可减少单个主成分旋转带来的干扰。PCA 输出监控统计量；归因使用显式构造的美元、套息和市场因子。</p>
<p>PCA 的特征向量来自收益相关矩阵，主成分得分与投影均使用去均值、标准化后的收益，保持计算量纲一致。</p>
<p>监测使用全篮子美元与套息序列，单币归因使用排除目标货币的篮子。三项诊断都从货币收益自身提取，经济解读仍需独立证据。本项目不把外部因子先做 PCA 再回归，也不让 PCA 改动日度贡献。Ridge 负责系数收缩，post-Lasso 负责变量筛选。</p>
<p>模型健康检查将滚动拟合程度与自身历史及其他货币对比较。运行心跳则记录管线最近一次成功完成的时间。结合两者，可以分辨拟合关系变化与任务漏跑。</p>
</details>
</section>

<section class="method__section">
<h2><span>06</span> 从异常残差到新闻短评</h2>
<p>残差用此前 126 个交易记录的标准差缩放：</p>
<p>\[ z_t=\frac{r_t}{\mathrm{sd}(r_{t-126},\ldots,r_{t-1})}. \]</p>
<p>新闻短评要求同时满足 \(|z_t|\ge2\) 与 \(|r_t|\ge50\) bp。同一天按 z 分数绝对值排序，最多选择三个货币对。绝对下限用于控制平静时期小幅变动触发的短评数量。</p>
<p>Google News RSS 提供触发日期附近的报道。Gemini 收到检索来源、当日归因、近期拟合与残差统计，以及该货币对此前的短评，再说明报道内容、模型对事件的覆盖情况和可继续核验的观测。报道发布日期与事件发生日期分别处理。</p>
<p>六项检查核对来源 ID、来源日期、数字字面值、因果断言、方向预测及中英引用集合。未通过的稿件仍保留完整记录。这些检查能拦截形式错误，报道是否足以支持解释还需要判断。</p>
<p>残差属于某个货币对的某个交易日。新闻链接提供这一观测的背景，单篇报道对应的贡献没有可用测量。</p>
<p>每日头条独立于短评触发器。本地服务缓存 30 分钟，公开站在构建时抓取快照，页面标明抓取时间。</p>
<p>另一个面板从贡献绝对值最大的两个因子出发，分别检索因子报道与货币背景。报价页面、机构同名造成的无关投资报道会留下排除原因。链接提供阅读线索，尚未加入新的因果判断。新闻发布日期仅精确到日，抓取时间记录程序实际看到报道的时刻。</p>
<p>相同链接与相近标题会被归组，减少重复报道。同一货币对、同一异常日的新闻共享一份模型解读。News 页默认展示四条头条，其余报道与筛选细节按需展开。改写后的重复报道仍可能漏过筛选，多家媒体名称也无法单独证明来源相互独立。</p>
</section>

<section class="method__section">
<h2><span>07</span> 从保存的证据到每日简报</h2>
<p>每期简报使用已保存归因，以及采集输入时实际看到的报道。数字与因子定义由代码生成，Gemini 为最多三个大幅波动货币对补充带来源的背景。短评通过检查后才发布，未通过时仍可保留数字摘要。自由生成的 AI 预测暂不发布。</p>
${figure('delivery','zh','04','文字、录音与邮件使用同一期保存稿。发送邮件前先核对公开文件，收件箱到账还需要单独检查。')}
<p>晨报任务在美东工作日 08:50 开始准备，目标为 09:00 发布。晚登录时，独立补发任务会检查输入，并可在 09:05 后生成当天简报。两条流程都要求电脑开机、用户已登录且网络可用。补发保留实际采集时间和专用标签。电脑关机时，GitHub Pages 继续展示此前发布的快照。</p>
<p>News 页和邮件先给一段简短复盘，交代美元整体方向、最多两个主要涨跌幅和后续关注点。明显的模型解释缺口或简短的已检查新闻可以补充背景。原始数字、因子贡献和残差保留在“详情与来源”中。代码从当期存档生成复盘，不再调用语言模型，Azure 朗读同一份内容，通常约半分钟到一分钟。语音生成失败时，文字仍可阅读。</p>
<details class="method__detail"><summary>输入、发布核对与重试</summary>
<p>调度入口先检查六个货币对的归因日期。输入缺失或过旧时，可以在限定重试次数内请求现有 live 任务。已有合格输入包或稿件时优先复用。持久保存的生成声明防止中断后重复调用模型，发布重试沿用原正文与输入哈希。</p>
<p>新输入包还保存实际读取到的 BLS 与 BEA 官方发布日历，时间统一显示为美东时间。日历只覆盖这两个美国来源，不含市场预期或实际发布值。来源缺失会注明，空快照不能说明当天没有发布安排。后来的日历不会被写回旧稿。</p>
<p>录音分别保存版本、哈希、口播稿和生成时间。Azure 需要运营者单独配置凭据与额度，Windows 本地语音仍可选择。Azure 请求失败后不会自动换成 Windows 声音。成功文件直接复用，失败录音按语言、稿件和语音版本最多尝试两次，间隔至少十五分钟。</p>
<p>Git 推送触发部署，之后另行核对实际公开的稿件、文字、日历背景与两种语言的 MP3 哈希。News 档案提供最近二十期已保存简报，来源与运行细节按需展开。这些记录说明当时检查到了什么，无法证明主机此刻仍在运行。</p>
</details>
<details class="method__detail"><summary>邮箱订阅与送达限制</summary>
<p>订阅按钮打开当前语言的 Brevo 托管表单，读者点击确认邮件后才加入相应名单。Brevo 保存邮箱地址并提供退订链接，公开网站与仓库不包含密钥、订阅者地址或私有发件设置。</p>
<p>公开文件核对通过后，本地任务提交已保存简报的文字与语音链接。持久记录将同一美东日期、同一语言限制为一份发送活动。服务商响应不明确时，需要人工核查后再决定是否发送。过去错过的日期不会积攒成一批旧邮件。</p>
<p>目标发送时间为美东 09:00，晚登录可以补发当天简报。生成、部署和邮件队列都会带来延迟。服务商显示接受或投递成功，仍不能代替收件箱验收。交付验收检查实际保存的证据，不要求固定时刻到账或连续多天达标。实际收信、音频播放和退订分别需要验证。</p>
</details>
</section>

<section class="method__section">
<h2><span>08</span> 数据来源与修订</h2>
<p>汇率、商品和 ETF 序列来自 Yahoo Finance，美国收益率、VIX 与信用利差来自 FRED。外国收益率使用以下官方来源。</p>
${sources('zh')}
<p>取数依次尝试线上源、上次成功缓存和用户提供的本地文件，回退与缺失记录进入日志。对齐偏移按货币对冻结，拼接与差分在各自日期索引上完成。原始历史从 2010 年 1 月开始，首条归因还需积累相应长度的训练窗口。</p>
<p>面板末行暂记 provisional，等待后续数据确认。RBA 等发布滞后来源还可能留下额外的 provisional 行。当地假日则可能形成没有后续替代值的 stale 观测，两类标记分别保留。正常运行冻结已完成历史，输入源日期前进时记录 provisional 覆盖审计。</p>
<p>公开页面展示构建时的快照。页面构建时间、管线最近成功时间与叙事最近运行时间分别列出，便于检查各阶段的数据年龄。</p>
</section>
</article>`;
}

export function methodologyHtml() {
  return getLang() === 'zh' ? zh() : en();
}
