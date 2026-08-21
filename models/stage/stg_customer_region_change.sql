-- Stage: rename and type only. One row per region-change record landed so
-- far, out of order and possibly late; no business logic lives here.
with source as (
    select * from {{ ref('incoming_events') }}
    where record_type = 'region_change'
)

select
    source_file || ':' || cast(row_num as varchar) as record_key,
    source_file,
    row_num,
    customer_id,
    region,
    city,
    effective_date,
    received_at
from source
