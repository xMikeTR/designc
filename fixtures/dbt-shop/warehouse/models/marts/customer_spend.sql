select c.customer_id, sum(o.total_amount) as spend
from {{ ref('stg_customers') }} c
join {{ ref('orders', v=2) }} o using (customer_id)
group by 1
