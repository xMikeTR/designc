select order_id, total_amount from {{ ref('shop_analytics', 'orders') }}
