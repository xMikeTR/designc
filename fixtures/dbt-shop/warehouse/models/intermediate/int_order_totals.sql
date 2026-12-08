with lines as (
    select * from {{ ref('stg_order_lines') }}
)
select order_id, sum(amount) as total_amount
from lines
group by 1
