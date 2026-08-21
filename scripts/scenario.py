"""Scenario hooks for export_json.py.

summary(con, ctx) -> dict merged into summary.json (headline numbers)
history(con, ctx) -> dict: one cell per pipeline step key in scenario.json,
                     plus anything else the console's log row wants.
ctx has: action, loaded, queue, next_file, passed, failed, cfg

The interesting number here is "how many orders got re-attributed to a
different region by this run". dim_customer_region and fact_order are both
fully recomputed from all landed data on every build (delete+insert by
customer_id), so the only way to see what changed is to diff against the
tables.json this same script wrote last run -- there is no other record of
"before".
"""

import json
from pathlib import Path

import duckdb

ROOT = Path(__file__).resolve().parents[1]
TABLES_FILE = ROOT / "docs" / "data" / "tables.json"
DB = ROOT / "scenario.duckdb"


def _previous_regions() -> dict[str, str]:
    """order_id -> region name as of the last published run, or {} if none yet.

    Compares the region *name*, not region_key: a restatement (day_06) hands
    the same validity window a different region value without opening a new
    window, so region_key -- which identifies the (customer, valid_from) row,
    not its content -- does not change even though the order's attribution
    did. The name is what "re-attributed" means to a reader of the page."""
    if not TABLES_FILE.exists():
        return {}
    try:
        prev = json.loads(TABLES_FILE.read_text())
    except (ValueError, OSError):
        return {}
    return {row["order_id"]: row.get("region_as_of_order") for row in prev.get("fact_order", [])}


def _reattributed(con) -> tuple[int, set[str]]:
    prev_regions = _previous_regions()
    if not prev_regions:
        return 0, set()
    cur = con.execute("select order_id, region_as_of_order from main.fact_order").fetchall()
    changed = {order_id for order_id, region in cur
               if order_id in prev_regions and prev_regions[order_id] != region}
    return len(changed), changed


def summary(con, ctx) -> dict:
    customers = con.execute("select count(*) from main.dim_customer").fetchone()[0]
    region_rows = con.execute("select count(*) from main.dim_customer_region").fetchone()[0]
    orders = con.execute("select count(*) from main.fact_order").fetchone()[0]
    reattributed, _ = _reattributed(con)
    return {"customers_total": customers, "region_history_rows": region_rows,
            "orders_total": orders, "orders_reattributed_last_run": reattributed}


def _region_change_context(con, source_file: str) -> list[dict]:
    """Every region-change row this file carried, with whether it was late
    (effective_date before the day the file itself landed) and whether it
    is a restatement of an effective_date another, earlier file already set."""
    rows = con.execute(
        "select customer_id, region, effective_date, received_at "
        "from main.stg_customer_region_change where source_file = ? "
        "order by customer_id", [source_file]).fetchall()
    out = []
    try:
        nominal_day = int(source_file.split("_")[1])
    except (IndexError, ValueError):
        nominal_day = None
    for customer_id, region, effective_date, received_at in rows:
        is_late = nominal_day is not None and effective_date.day < nominal_day
        prior = con.execute(
            "select count(*) from main.stg_customer_region_change "
            "where customer_id = ? and effective_date = ? and source_file <> ?",
            [customer_id, effective_date, source_file]).fetchone()[0]
        out.append({"customer_id": customer_id, "region": region,
                    "effective_date": str(effective_date), "effective_day": effective_date.day,
                    "is_late": is_late, "is_restatement": prior > 0})
    return out


def history(con, ctx) -> dict:
    last = ctx["loaded"][-1] if ctx["action"] != "reset" and ctx["loaded"] else None
    total_customers = con.execute("select count(*) from main.dim_customer").fetchone()[0]

    if ctx["action"] == "reset":
        return {"python": "reset · queue cleared", "dbt": "—",
                "out": f"dim_customer_region → {total_customers} customers",
                "loaded_file": None, "reattributed": 0,
                "reattributed_order_ids": [], "changed_customer_ids": []}

    if not last:
        return {"python": "nothing left to load", "dbt": "—", "out": "—",
                "loaded_file": None, "reattributed": 0,
                "reattributed_order_ids": [], "changed_customer_ids": []}

    n_region = con.execute(
        "select count(*) from main.stg_customer_region_change where source_file = ?",
        [last]).fetchone()[0]
    n_orders = con.execute(
        "select count(*) from main.stg_order where source_file = ?", [last]).fetchone()[0]
    python = f"loaded {last}.csv · {n_region} region change(s), {n_orders} order(s)"

    dbt = (f"dbt build --select {ctx['cfg']['dbt_select']} · PASS={ctx['passed']}"
           if ctx["passed"] else "—")

    reattributed, changed_order_ids = _reattributed(con)
    changes = _region_change_context(con, last)
    late_or_restated = [c for c in changes if c["is_late"] or c["is_restatement"]]
    if late_or_restated:
        parts = []
        for c in late_or_restated:
            kind = "late restatement" if c["is_restatement"] else "late change"
            parts.append(f"{kind} for {c['customer_id']} effective day {c['effective_day']}")
        out = f"{last}.csv · {'; '.join(parts)} · {reattributed} orders re-attributed"
    elif changes:
        parts = [f"on-time region change for {c['customer_id']}" for c in changes]
        out = f"{last}.csv · {'; '.join(parts)}"
    else:
        out = f"{last}.csv · orders only, no region changes"

    changed_customer_ids = sorted({c["customer_id"] for c in changes})
    if changed_order_ids:
        rows = con.execute(
            "select distinct customer_id from main.fact_order where order_id in ("
            + ",".join("?" for _ in changed_order_ids) + ")", list(changed_order_ids)).fetchall()
        changed_customer_ids = sorted(set(changed_customer_ids) | {r[0] for r in rows})

    return {"python": python, "dbt": dbt, "out": out, "loaded_file": last,
            "reattributed": reattributed,
            "reattributed_order_ids": sorted(changed_order_ids),
            "changed_customer_ids": changed_customer_ids}


def _scd2_for_customer(con, customer_id: str, exclude_file: str | None = None) -> list[dict]:
    """Rebuild the same window-function SCD2 that trn_tbl_customer_region_history
    runs, restricted to one customer and (optionally) with one file's rows
    excluded -- used to show what the timeline looked like before a file
    that has since been loaded."""
    exclude_sql = "and source_file <> ?" if exclude_file else ""
    params = [customer_id] + ([exclude_file] if exclude_file else [])
    rows = con.execute(f"""
        with region_changes as (
            select customer_id, region, effective_date, received_at
            from main.stg_customer_region_change
            where customer_id = ? {exclude_sql}
        ),
        ranked as (
            select region_changes.*, row_number() over (
                partition by region_changes.customer_id, region_changes.effective_date
                order by region_changes.received_at desc
            ) as recency_rank
            from region_changes
        ),
        deduped as (select * from ranked where recency_rank = 1),
        sequenced as (
            select
                region,
                effective_date as valid_from,
                lead(effective_date) over (order by effective_date) as valid_to
            from deduped
        )
        select region, valid_from, valid_to from sequenced order by valid_from
    """, params).fetchall()
    return [{"region": r, "valid_from": str(vf), "valid_to": str(vt) if vt else None}
            for r, vf, vt in rows]


def _build_hard_part(con) -> dict:
    """The day_04 story, frozen at the moment it happens: C-104's timeline
    before and after the late row, and which orders it re-attributes.
    Computed straight from the landed data, not made up."""
    before = _scd2_for_customer(con, "C-104", exclude_file="day_04")
    after = _scd2_for_customer(con, "C-104")
    orders = con.execute("""
        select order_id, order_date, amount from main.stg_order
        where customer_id = 'C-104' and order_date < date '2024-01-04'
        order by order_date, order_id
    """).fetchall()
    return {"customer_id": "C-104", "before": before, "after": after,
            "orders_moved": [{"order_id": o, "order_date": str(d), "amount": float(a)}
                              for o, d, a in orders]}


def _build_attribution_check(con) -> dict:
    """Live, every run: what "join to the customer's current region" would
    have said about each order versus what the point-in-time join actually
    says. They disagree for any order placed before the customer's most
    recent real region change -- the mistake this pipeline exists to avoid,
    independent of any late data at all."""
    rows = con.execute("""
        select
            fact_order.order_id,
            fact_order.customer_id,
            fact_order.order_date,
            dim_customer.current_region,
            fact_order.region_as_of_order
        from main.fact_order
        inner join main.dim_customer on fact_order.customer_id = dim_customer.customer_id
        order by fact_order.order_date, fact_order.order_id
    """).fetchall()
    out = [{"order_id": o, "customer_id": c, "order_date": str(d),
            "region_current": rc, "region_as_of_order": rao, "wrong": rc != rao}
           for o, c, d, rc, rao in rows]
    return {"rows": out, "wrong_count": sum(1 for r in out if r["wrong"])}


def extra(ctx) -> dict:
    if not DB.exists():
        return {}
    con = duckdb.connect(str(DB), read_only=True)
    try:
        payload = {"attribution_check.json": _build_attribution_check(con)}
        if ctx["action"] == "reset":
            payload["hard_part.json"] = {}
        elif ctx["loaded"] and ctx["loaded"][-1] == "day_04":
            payload["hard_part.json"] = _build_hard_part(con)
        return payload
    finally:
        con.close()
