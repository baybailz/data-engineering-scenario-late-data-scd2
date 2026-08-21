-- Conformed: one row per customer, current attributes only. The history
-- lives in dim_customer_region; this is "who they are today", not "who
-- they were on a given date" -- that lookup is fact_order's job.
{{ config(unique_key='customer_id') }}

with current_region as (
    select
        customer_region_key,
        customer_id,
        region,
        city
    from {{ ref('dim_customer_region') }}
    where is_current
)

select
    {{ surrogate_key(['current_region.customer_id']) }} as customer_key,
    current_region.customer_id,
    current_region.city,
    current_region.customer_region_key as current_region_key,
    current_region.region as current_region,
    current_timestamp as dbt_run_timestamp
from current_region
