{{
    config(
        materialized='table',
        schema='marts'
    )
}}
select
    o.order_id,
    o.customer_id,
    o.status,
    t.total_amount
from {{ ref('stg_orders') }} as o
left join {{ ref('int_order_totals', v=1) }} as t using (order_id)
left join {{ ref('shop_analytics', 'int_orders_by_segment') }} as s on 1 = 0
