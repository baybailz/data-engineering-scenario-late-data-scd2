-- Every customer has exactly one current region row (valid_to is null).
-- Anything other than 1 means either a customer with no current row at
-- all, or a late row that split a range without closing the one before it.
select
    customer_id,
    count(*) as current_rows
from {{ ref('dim_customer_region') }}
where is_current
group by customer_id
having count(*) <> 1
