-- Conformed: the customer-region SCD2 dimension. Incremental on customer_id
-- so a repeated run replaces exactly the customers whose history the
-- transform layer recomputed differently -- everyone runs through the
-- transform each build, but a customer nothing changed for gets back byte-
-- identical rows, so only the affected customer's rows actually move. A
-- reset passes --full-refresh to rebuild from scratch.
{{ config(unique_key='customer_id') }}

with region_history as (
    select
        customer_id,
        region,
        city,
        valid_from,
        valid_to,
        is_current
    from {{ ref('trn_tbl_customer_region_history') }}
)

select
    {{ surrogate_key(['region_history.customer_id', 'region_history.valid_from']) }} as customer_region_key,
    region_history.customer_id,
    region_history.region,
    region_history.city,
    region_history.valid_from,
    region_history.valid_to,
    region_history.is_current,
    current_timestamp as dbt_run_timestamp
from region_history
