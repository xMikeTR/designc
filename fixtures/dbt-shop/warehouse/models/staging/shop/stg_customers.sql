{{ config(materialized='table') }}
select
    id as customer_id,
    email,
    segment
from {{ source( 'shop_raw' , 'customers' ) }}
