-- SEO Board D1 Query Optimization Indexes
-- Purely additive indexes to speed up freshness lookups and active-project filtering
-- while reducing D1 rows scanned per request.

CREATE INDEX IF NOT EXISTS idx_daily_metrics_source_date ON daily_metrics (source, date);
CREATE INDEX IF NOT EXISTS idx_projects_active_demo ON projects (is_active, is_demo);
