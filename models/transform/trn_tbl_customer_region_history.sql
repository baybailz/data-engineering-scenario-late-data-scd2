-- Transform: hand-rolled SCD2 over every region-change record landed so
-- far, not just the ones from the latest file. That is what makes late
-- data self-repairing: a row that arrives today with an effective_date from
-- three days ago slots into the sequence by effective_date, not by arrival
-- order, and every validity range downstream of it is recomputed.
--
-- Two changes for the same customer can share an effective_date -- a
-- restatement of an earlier change, not a new one -- so the row with the
-- latest received_at wins and the older one is dropped before the
-- sequence is built.
{{ config(unique_key=['customer_id', 'valid_from']) }}

with region_changes as (
    select
        customer_id,
        region,
        city,
        effective_date,
        received_at,
        source_file
    from {{ ref('stg_customer_region_change') }}
),

ranked_by_recency as (
    select
        region_changes.*,
        row_number() over (
            partition by region_changes.customer_id, region_changes.effective_date
            order by region_changes.received_at desc
        ) as recency_rank
    from region_changes
),

deduped_changes as (
    -- Same customer, same effective_date: keep only the latest received_at.
    select
        customer_id,
        region,
        city,
        effective_date,
        received_at,
        source_file
    from ranked_by_recency
    where recency_rank = 1
),

sequenced as (
    select
        customer_id,
        region,
        city,
        effective_date as valid_from,
        received_at as change_received_at,
        source_file,
        lead(effective_date) over (
            partition by customer_id
            order by effective_date
        ) as valid_to
    from deduped_changes
)

select
    customer_id,
    region,
    city,
    valid_from,
    valid_to,
    valid_to is null as is_current,
    change_received_at,
    source_file
from sequenced
