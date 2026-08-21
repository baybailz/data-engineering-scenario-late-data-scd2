-- Datamart: what BI reads. Revenue by the region effective on order_date,
-- not by whatever region a customer sits in today.
select
    fact_order.region_as_of_order as region,
    fact_order.order_date,
    count(*) as orders,
    sum(fact_order.amount) as revenue
from {{ ref('fact_order') }}
group by fact_order.region_as_of_order, fact_order.order_date
order by fact_order.order_date, fact_order.region_as_of_order
