{# {{ ref('not_a_real_model') }} is only a comment #}
{% set statuses = ['placed', 'shipped'] %}
select
    c.segment,
    {% for s in statuses -%}
    count(case when o.status = '{{ s }}' then 1 end) as {{ s }}_orders{{ "," if not loop.last }}
    {% endfor %}
from {{ ref('stg_orders') }} as o
join {{ ref("stg_customers") }} c using (customer_id)
{% if target.name == 'prod' %}
join {{ ref('stg_contacts') }} ct on ct.customer_id = c.customer_id
{% endif %}
{% raw %}-- {{ ref('inside_raw') }}{% endraw %}
group by 1
