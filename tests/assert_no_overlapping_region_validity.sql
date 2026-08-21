-- A customer's SCD2 history must never have two ranges that overlap: the
-- next row's valid_from must equal this row's valid_to (or this row must
-- be the current one, with no valid_to at all).
with ordered as (
    select
        customer_id,
        valid_from,
        valid_to,
        lead(valid_from) over (partition by customer_id order by valid_from) as next_valid_from
    from {{ ref('dim_customer_region') }}
)

select
    customer_id,
    valid_from,
    valid_to,
    next_valid_from
from ordered
where
    next_valid_from is not null
    and next_valid_from is distinct from valid_to
