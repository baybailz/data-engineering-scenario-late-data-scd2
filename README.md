# Events arrive late and out of order. History still comes out right.

Customers move between sales regions. A daily feed reports the moves, but a region
change can arrive days after it took effect, and a later file can correct an earlier
one. Every order has to land in the region that was true on its own order date, not
whatever region the customer sits in today, and a late row must repair exactly the
history it touches.

**[Live demo →](https://baybailz.github.io/data-engineering-scenario-late-data-scd2/)**
— a presentation and a working console. Land the next day dispatches a GitHub Actions
workflow that runs the real pipeline and publishes the result back to the page.

## The hard part

Day 4 lands a region change for customer C-104: effective day 2, three days late.
Orders placed on day 2 and day 3 were attributed to the wrong region until this row
arrived. Day 6 lands a second row for the *same* customer and the *same*
effective_date, with a different region — a correction to the correction, not a new
change.

| Region change | effective_date | received_at | Meaning |
|---|---|---|---|
| C-104 → Central | day 2 | day 4 | late: three days after it took effect |
| C-104 → South | day 2 | day 6 | restatement: same window, corrected value |

Same effective_date, later received_at wins. The transform layer rebuilds the whole
customer's SCD2 history from every landed change, ordered by effective_date, every
run — so a late or restated row just slots into the sequence and every validity range
after it recomputes. Nothing detects lateness and branches; the window functions make
it a non-event.

## How it works

1. **Land one day.** `scripts/run.py` stages the next `incoming/day_NN.csv` — one file
   carries both feeds, region changes and orders, tagged by `record_type`.
2. **Stage.** `stg_customer_region_change` and `stg_order` split the landed rows back
   into the two feeds, typed and renamed.
3. **Build SCD2.** `trn_tbl_customer_region_history` dedupes same-effective-date rows
   by `received_at`, then sequences what remains into `valid_from` / `valid_to`
   windows with a window function.
4. **Attribute point-in-time.** `trn_tbl_order_attributed` joins every order to the
   region window that contains its `order_date` — never the customer's current
   region.
5. **Publish.** `dim_customer_region` (SCD2) and `fact_order` (region as of order
   date) are incremental, delete+insert on `customer_id`: a repair replaces exactly
   the rows for the customer it touched. `dm_revenue_by_region_day` reads the result.

Hand-rolled SCD2 over a full change feed, not a dbt snapshot: the source here reports
*changes with a date attached*, so replaying all of them by effective_date is simpler
and deterministic, and it handles late data by construction. A snapshot fits the day
the source instead reports current-state-only and dbt has to diff two runs to find
what moved — worth knowing both, since which one applies depends entirely on what the
upstream feed gives you.

## Layout

```
incoming/day_NN.csv        region changes + orders for one day, tagged by record_type
scripts/run.py              land the next day file
scripts/scenario.py         headline numbers, log rows, the hard-part JSON
models/stage/                stg_customer_region_change · stg_order
models/transform/            trn_tbl_customer_region_history (SCD2) · trn_tbl_order_attributed
models/conformed/            dim_customer_region (SCD2) · dim_customer · fact_order
models/datamart/             dm_revenue_by_region_day
tests/                       no overlapping validity ranges · exactly one current row per customer
docs/                        the presentation and console, published by Pages
```

## Run it

Locally, free, about a minute per day:

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
export DBT_PROFILES_DIR=.
.venv/bin/python scripts/run.py --action load_next     # stage day_01.csv
.venv/bin/dbt build --select tag:scenario               # models + tests
```

Repeat to land the remaining days one at a time; `--action reset` (with
`--full-refresh`) starts over. Those are the same commands the GitHub Actions
workflow runs.
