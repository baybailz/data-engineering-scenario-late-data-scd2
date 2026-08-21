/* Console tabs for this scenario.
   tabs:    [{key, label, count()}]  in display order
   render:  {key: () => html}        S.tablePanel / S.incomingPanel are generic
   afterRun(action) -> tab key to show when a run finishes (optional)
   toast(action, before, after) -> message after a run (optional) */
'use strict';

// scripts/scenario.py computes, at build time, exactly which customers and
// orders this run's repair touched (by diffing this run's fact_order against
// the tables.json the previous run published) and writes the ids into the
// log entry. Read them back here to mark exactly the rows that moved.
function lastEntry(){ return (S.D.logs?.history||[]).slice(-1)[0]; }
function changedCustomers(){ return new Set(lastEntry()?.changed_customer_ids||[]); }
function changedOrders(){ return new Set(lastEntry()?.reattributed_order_ids||[]); }

window.PANELS = {
  tabs: [
    {key:'incoming', label:'incoming/day_NN.csv', count:()=>S.D.next?.name?S.D.next.rows.length:0},
    {key:'dim_customer_region', label:'dim_customer_region', count:()=>(S.D.tables.dim_customer_region||[]).length},
    {key:'fact_order', label:'fact_order', count:()=>(S.D.tables.fact_order||[]).length},
    {key:'dm_revenue_by_region_day', label:'dm_revenue_by_region_day', count:()=>(S.D.tables.dm_revenue_by_region_day||[]).length},
  ],
  render: {
    incoming: () => S.incomingPanel(),
    dim_customer_region: () => {
      const changed = changedCustomers();
      return S.tablePanel('dim_customer_region', 'SCD2 history · rows for a customer this run touched are highlighted', {
        rowClass: r => changed.has(r.customer_id) ? 'rowimp' : '',
        cell: (c,v,r) => {
          if(c==='is_current') return v ? S.badge('current','b-new',S.ICO.check) : S.esc(S.fmtCell(v));
          if(c==='valid_to' && v==null) return '<span class="mono faded">open</span>';
          return S.esc(S.fmtCell(v));
        },
      });
    },
    fact_order: () => {
      const moved = changedOrders();
      return S.tablePanel('fact_order', 'region_as_of_order is a point-in-time join, not the customer’s current region', {
        rowClass: r => moved.has(r.order_id) ? 'rowdup' : '',
        cell: (c,v,r) => {
          if(c==='region_as_of_order'){
            return `${S.esc(v)}${moved.has(r.order_id)?' <span class="badge b-dup">'+S.ICO.copy+'re-attributed</span>':''}`;
          }
          return S.esc(S.fmtCell(v));
        },
      });
    },
    dm_revenue_by_region_day: () => S.tablePanel('dm_revenue_by_region_day',
      'revenue grouped by the region effective on order_date'),
  },
  afterRun: action => action===S.CFG.actions.reset ? 'incoming' : 'dim_customer_region',
  toast: (action, before, after) => {
    if (action===S.CFG.actions.reset) return 'Demo reset ↺';
    const parts=[];
    const add=(n,w)=>{ if(n>0) parts.push(`<b>${n}</b> ${w}`); };
    add((after.orders_reattributed_last_run??0), 'orders re-attributed');
    add(Math.max(0,(after.region_history_rows??0)-(before.region_history_rows??0)), 'new region rows');
    add(Math.max(0,(after.orders_total??0)-(before.orders_total??0)), 'new orders');
    return parts.length ? parts.join(' · ') : 'Load complete';
  },
};
