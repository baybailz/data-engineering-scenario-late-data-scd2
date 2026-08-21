-- Conformed: one row per order, carrying the region that was effective ON
-- order_date -- never the customer's current region. Incremental on
-- customer_id, same reasoning as dim_customer_region: every order is
-- rejoined each build, so a repaired region window re-attributes exactly
-- the orders that fall inside it.
{{ config(unique_key='customer_id') }}

with order_attributed as (
    select
        order_id,
        customer_id,
        order_date,
        amount,
        region_as_of_order,
        region_valid_from
    from {{ ref('trn_tbl_order_attributed') }}
),

customer as (
    select
        customer_key,
        customer_id
    from {{ ref('dim_customer') }}
)

select
    {{ surrogate_key(['order_attributed.order_id']) }} as order_key,
    order_attributed.order_id,
    customer.customer_key,
    order_attributed.customer_id,
    {{ surrogate_key(['order_attributed.customer_id', 'order_attributed.region_valid_from']) }} as region_key,
    order_attributed.region_as_of_order,
    order_attributed.order_date,
    order_attributed.amount,
    current_timestamp as dbt_run_timestamp
from order_attributed
inner join customer on order_attributed.customer_id = customer.customer_id
