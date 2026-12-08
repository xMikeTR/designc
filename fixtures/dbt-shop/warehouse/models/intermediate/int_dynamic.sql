{% set upstream = var('upstream_model', 'stg_orders') %}
select * from {{ ref(upstream) }}
union all
select * from {{ ref('stg_' ~ 'customers') }}
