/* Slides for this scenario. Each slide: {id, kicker, render() -> html}.
   S exposes shell helpers and the live data (S.D), config (S.CFG).
   Two extra JSON files this scenario writes (docs/data/hard_part.json,
   docs/data/attribution_check.json) are not part of the shell's D object,
   so they are fetched here directly and cached in EXTRA. */
'use strict';
const m = t => `<span class="mono">${t}</span>`;

const REGION_COLOR = {East:'var(--accent)', West:'var(--dup)', Central:'var(--warn)', South:'var(--good)'};

const EXTRA = {hard_part: null, attribution_check: null};
function ensureExtra(){
  const now = Date.now();
  if (ensureExtra._t && now - ensureExtra._t < 1500) return;
  ensureExtra._t = now;
  Promise.all([
    fetch(`data/hard_part.json?t=${now}`, {cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null),
    fetch(`data/attribution_check.json?t=${now}`, {cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null),
  ]).then(([hp, ac]) => {
    const changed = JSON.stringify(hp) !== JSON.stringify(EXTRA.hard_part) ||
                    JSON.stringify(ac) !== JSON.stringify(EXTRA.attribution_check);
    EXTRA.hard_part = hp; EXTRA.attribution_check = ac;
    if (changed && typeof render === 'function') render();
  });
}
ensureExtra();

// A validity range as a positioned bar segment over a fixed day-1..day-7
// scale (day 7 stands for "today", so an open range gets a visible tail).
function timelineBar(ranges){
  const scaleStart=1, scaleEnd=7;
  const dayOf = s => Number(s.slice(8,10));
  const segs = ranges.map(r=>{
    const from=dayOf(r.valid_from), to=r.valid_to?dayOf(r.valid_to):scaleEnd;
    const left=(from-scaleStart)/(scaleEnd-scaleStart)*100, width=(to-from)/(scaleEnd-scaleStart)*100;
    const label = r.valid_to ? `Jan ${from}–${to}` : `Jan ${from}–open`;
    return `<div style="position:absolute;left:${left}%;width:${width}%;top:0;bottom:0;
      background:${REGION_COLOR[r.region]||'var(--ink3)'};border-radius:8px;display:flex;
      align-items:center;justify-content:center;color:var(--on-accent);font-size:11.5px;
      font-weight:700;overflow:hidden;white-space:nowrap;box-shadow:inset 0 0 0 1px rgba(0,0,0,.08)">
      ${S.esc(r.region)}<span style="opacity:.75;margin-left:6px;font-weight:600">${label}</span></div>`;
  }).join('');
  return `<div style="position:relative;height:40px;background:var(--surface2);
    border:1px solid var(--border);border-radius:10px">${segs}</div>`;
}

window.SLIDES = [
  {id:'title', kicker:'SCENARIO', render(){
    const {esc} = S;
    return `<div class="titleslide">
      <div class="kicker">Scenario walkthrough</div>
      <h2>Events arrive late and out of order.<br>History still comes out right.</h2>
      <div class="stackchips">
        <span class="schip hot">python</span><span class="schip hot">dbt</span>
        <span class="schip">duckdb</span><span class="schip">github actions</span>
        <span class="schip">scd2</span>
      </div>
      <p class="lead">Customers move between sales regions. A daily feed reports the moves, but a
        region change can arrive days after it actually took effect, and a later file can correct
        an earlier one. Every order has to land in the region that was true on its own order date,
        and a late row has to repair exactly the history it touches, nothing more.</p>
      <div class="byline">${esc(S.CFG.author)}</div>
    </div>`;}},

  {id:'assumptions', kicker:'ASSUMPTIONS & STRATEGY', render(){
    return `<h2>Assumptions &amp; strategy</h2>
      <div class="ptsec">What I assumed</div>
      <ul class="pointlist">
        <li><span class="pt">1</span><span><b>effective_date, not received_at, is truth.</b> A row
          that lands on day 4 but says "effective day 2" changes what day 2 looked like, retroactively.</span></li>
        <li><span class="pt">2</span><span><b>Two rows can share an effective_date.</b> That is a
          restatement of the same change, not a second one. ${m('received_at')} breaks the tie.</span></li>
        <li><span class="pt">3</span><span><b>Orders never move dates.</b> Only the region history
          is late; ${m('order_date')} is fixed the moment an order is placed.</span></li>
        <li><span class="pt">4</span><span><b>One file, two feeds.</b> Region changes and orders
          arrive in the same daily file, distinguished by ${m('record_type')} -- no coordination
          needed between two drops that are supposed to land together.</span></li>
      </ul>
      <div class="ptsec">How it is built</div>
      <ul class="pointlist">
        <li><span class="pt">1</span><span><b>Hand-rolled SCD2, not a dbt snapshot.</b>
          ${m('trn_tbl_customer_region_history')} rebuilds the full sequence from every landed
          change with window functions ordered by effective_date, every run. Snapshots diff
          "current state" between two runs -- exactly what a source that reports current state
          gives you, but not what this feed gives: it reports changes with a date attached, so
          replaying all of them is simpler and deterministic. A snapshot is the right tool the day
          the source stops sending history and starts sending current-state-only.</span></li>
        <li><span class="pt">2</span><span><b>Point-in-time join, not "current region".</b>
          ${m('fact_order')} joins each order to the region row whose validity window contains
          ${m('order_date')}. Joining to "the customer's region today" is the bug this whole
          pipeline exists to avoid.</span></li>
        <li><span class="pt">3</span><span><b>Late data repairs by construction.</b> The transform
          layer recomputes every run from all landed data, so a late or restated row just slots
          into the sequence by date. Nothing detects lateness and branches; the window functions
          make it a non-event.</span></li>
        <li><span class="pt">4</span><span><b>Incremental where it publishes.</b>
          ${m('dim_customer_region')} and ${m('fact_order')} are incremental, delete+insert on
          ${m('customer_id')}: a repair replaces exactly the rows for the customers it touched.
          Reset passes ${m('--full-refresh')}.</span></li>
      </ul>`;}},

  {id:'arch', kicker:'THE ARCHITECTURE', render(){
    return `<h2>The architecture</h2>
      <p class="lead">Land the next day dispatches a GitHub Actions workflow: Python lands one
        day's file, dbt rebuilds history and re-attributes orders, results are committed back as
        JSON. A real pipeline, driven from a web page.</p>
      <div class="diagram" style="position:relative">
        ${S.isNarrow()?S.archFlow():S.svgArch()}
        ${S.isNarrow()?'':`<button class="zoombtn" id="archZoomBtn">${S.archZoom?'&#8854; full picture':'&#8853; zoom to pipeline'}</button>`}
      </div>`;}},

  {id:'lineage', kicker:'DBT LINEAGE', render(){
    return `<h2>dbt lineage</h2>
      <p class="lead">Read from the dbt manifest after the last build, so the picture can never
        drift from the project. Two transform models do all the work: one rebuilds region history,
        one attributes orders against it.</p>
      <div class="diagram" style="margin:38px 0 26px">${S.isNarrow()?S.dagFlow():S.svgDag()}</div>
      ${S.dagLegend()}`;}},

  {id:'code', kicker:'THE CODE', render(){
    const files = S.D.models?.files || [];
    const lines = files.reduce((a,f)=>a+f.sql.split('\n').length,0);
    return `<h2>The code</h2>
      <p class="lead">${files.length} files, ~${Math.round(lines/10)*10} lines. Press ▶ on a
        model to see its rows from the last run.
        ${m('trn_tbl_customer_region_history')} is the one worth opening first.</p>
      ${S.ideHtml()}`;}},

  {id:'result', kicker:'THE RESULT', render(){
    const rows = S.D.tables.dim_customer_region || [];
    if (!rows.length) return `<h2>The result</h2><p class="lead">No data yet. Land day 1.</p>`;
    const sorted = [...rows].sort((a,b)=> a.customer_id<b.customer_id?-1:a.customer_id>b.customer_id?1:
      (a.valid_from<b.valid_from?-1:1));
    const body = sorted.map(r=>`<tr${r.is_current?'':' class="rowdup"'}>
        <td class="mono">${S.esc(r.customer_id)}</td>
        <td><b>${S.esc(r.region)}</b></td><td>${S.esc(r.city)}</td>
        <td class="mono faded">${S.esc(r.valid_from)}</td>
        <td class="mono faded">${r.valid_to?S.esc(r.valid_to):'open'}</td>
        <td>${r.is_current?S.badge('current','b-new',S.ICO.check):S.badge('closed','b-dup')}</td>
      </tr>`).join('');
    return `<h2>The result</h2>
      <p class="lead">${m('select * from dim_customer_region order by customer_id, valid_from')}
        -- the full SCD2 history, after every day landed so far.</p>
      <div class="verdicts scrollbox"><table><thead><tr>
        <th>Customer</th><th>Region</th><th>City</th><th>Valid from</th><th>Valid to</th><th>Status</th>
      </tr></thead><tbody>${body}</tbody></table></div>`;}},

  {id:'timeline', kicker:'THE HARD PART · ONE CUSTOMER', render(){
    ensureExtra();
    const hp = EXTRA.hard_part;
    if (!hp || !hp.before) return `<h2>The hard part: one customer's timeline</h2>
      <p class="lead">Not published yet (<span class="mono">docs/data/hard_part.json</span>).
        Land day 4 to see it.</p>`;
    const regionAt = (ranges, dateStr) => (ranges.find(r =>
      dateStr >= r.valid_from && (!r.valid_to || dateStr < r.valid_to)) || {}).region || '?';
    const orderList = hp.orders_moved.map(o=>
      `<li><span class="mono">${S.esc(o.order_id)}</span> · ${S.esc(o.order_date)} ·
        $${Number(o.amount).toFixed(2)} <span class="faded">${S.esc(regionAt(hp.before,o.order_date))}</span>
        &rarr; <b>${S.esc(regionAt(hp.after,o.order_date))}</b></li>`).join('');
    return `<h2>The hard part: ${S.esc(hp.customer_id)}'s timeline</h2>
      <p class="lead">Day 4 lands a region change effective day 2. It splits an open-ended range
        that already existed and re-attributes every order that fell inside the new boundary.</p>
      <div class="ptsec">Before day 4</div>
      ${timelineBar(hp.before)}
      <div class="ptsec" style="margin-top:22px">After day 4</div>
      ${timelineBar(hp.after)}
      <div class="ptsec" style="margin-top:22px">Orders re-attributed</div>
      <ul class="pointlist">${orderList}</ul>`;}},

  {id:'wrong', kicker:'THE HARD PART · WHAT WOULD GO WRONG', render(){
    ensureExtra();
    const ac = EXTRA.attribution_check;
    if (!ac || !ac.rows.length) return `<h2>What would go wrong</h2>
      <p class="lead">Not published yet (<span class="mono">docs/data/attribution_check.json</span>).</p>`;
    const rows = ac.rows.map(r=>`<tr${r.wrong?' class="rowdup"':''}>
        <td class="mono">${S.esc(r.order_id)}</td><td class="mono faded">${S.esc(r.customer_id)}</td>
        <td class="mono faded">${S.esc(r.order_date)}</td>
        <td>${S.esc(r.region_current)}</td><td><b>${S.esc(r.region_as_of_order)}</b></td>
        <td>${r.wrong?S.badge('wrong','b-dup',S.ICO.copy):S.badge('correct','b-new',S.ICO.check)}</td>
      </tr>`).join('');
    return `<h2>What would go wrong</h2>
      <p class="lead">Every order, joined two ways: to the customer's <b>current</b> region
        (${m("dim_customer.current_region")}), and to the region <b>effective on order_date</b>
        (${m('fact_order.region_as_of_order')}). They disagree for
        <b>${ac.wrong_count}</b> order${ac.wrong_count===1?'':'s'} -- every order placed before a
        customer's most recent real region change. That mistake exists even with no late data at
        all; it is why the join is point-in-time by default, not an exception for stale rows.</p>
      <div class="verdicts scrollbox"><table><thead><tr>
        <th>Order</th><th>Customer</th><th>Order date</th><th>Current region</th>
        <th>Region as of order</th><th>Naive join</th>
      </tr></thead><tbody>${rows}</tbody></table></div>`;}},
];
