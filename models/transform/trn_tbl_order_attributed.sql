-- Transform: attribute every order to the region that was effective ON
-- order_date -- a point-in-time join against the full recomputed history,
-- never "the customer's current region". Recomputed from every order and
-- every region change landed so far, so a late or restated region change
-- re-attributes exactly the orders that fall in the window it touched.
{{ config(unique_key='order_id') }}

with orders as (
    select
        order_id,
        customer_id,
        order_date,
        amount
    from {{ ref('stg_order') }}
),

region_history as (
    select
        customer_id,
        region,
        valid_from,
        valid_to
    from {{ ref('trn_tbl_customer_region_history') }}
),

attributed as (
    select
        orders.order_id,
        orders.customer_id,
        orders.order_date,
        orders.amount,
        region_history.region as region_as_of_order,
        region_history.valid_from as region_valid_from
    from orders
    inner join region_history
        on
            orders.customer_id = region_history.customer_id
            and orders.order_date >= region_history.valid_from
            and (orders.order_date < region_history.valid_to or region_history.valid_to is null)
)

select
    order_id,
    customer_id,
    order_date,
    amount,
    region_as_of_order,
    region_valid_from
from attributed
