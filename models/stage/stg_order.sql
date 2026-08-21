-- Stage: rename and type only. One row per order landed so far.
with source as (
    select * from {{ ref('incoming_events') }}
    where record_type = 'order'
)

select
    source_file || ':' || cast(row_num as varchar) as record_key,
    source_file,
    row_num,
    order_id,
    customer_id,
    order_date,
    amount
from source
