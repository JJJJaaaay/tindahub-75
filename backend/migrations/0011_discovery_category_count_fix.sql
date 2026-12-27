-- Keep discovery count consistent with public_store_products: inactive categories are ignored
-- for category filtering (products remain listed as uncategorised when no category filter is used).

CREATE OR REPLACE FUNCTION public_store_product_count(
  p_q text DEFAULT NULL, p_category text DEFAULT NULL, p_min numeric DEFAULT NULL,
  p_max numeric DEFAULT NULL, p_store text DEFAULT NULL
) RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH base AS (
    SELECT p.id, min(v.selling_price) AS min_price, max(v.selling_price) AS max_price
    FROM products p
    JOIN product_variants v ON v.product_id = p.id AND v.tenant_id = p.tenant_id AND v.active
    JOIN stores s ON s.tenant_id = p.tenant_id AND s.is_published
    JOIN tenants t ON t.id = p.tenant_id AND t.status = 'active'
    JOIN merchant_verifications mv ON mv.tenant_id = t.id AND mv.status = 'approved'
    JOIN subscriptions sub ON sub.tenant_id = t.id AND sub.status = 'active' AND sub.period_end >= current_date
    LEFT JOIN categories c ON c.tenant_id = p.tenant_id AND c.id = p.category_id AND c.active
    WHERE p.status = 'active'
      AND (p_q IS NULL OR p.name ILIKE '%' || p_q || '%' OR p.description ILIKE '%' || p_q || '%')
      AND (p_category IS NULL OR c.slug = p_category)
      AND (p_store IS NULL OR t.slug = lower(p_store))
    GROUP BY p.id
    HAVING (p_min IS NULL OR max(v.selling_price) >= p_min)
       AND (p_max IS NULL OR min(v.selling_price) <= p_max)
  )
  SELECT count(*) FROM base
$$;
