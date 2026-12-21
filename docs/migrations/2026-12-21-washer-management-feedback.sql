-- WashMate washer management and order feedback.
-- Apply through the project's controlled database migration process before deploying API code.
CREATE TABLE IF NOT EXISTS order_feedback (
  id serial PRIMARY KEY,
  order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  author_id varchar NOT NULL REFERENCES users(id),
  author_role text NOT NULL CHECK (author_role IN ('customer', 'washer')),
  kind text NOT NULL CHECK (kind IN ('progress_note', 'feedback', 'complaint')),
  rating integer CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
  message text NOT NULL CHECK (char_length(message) BETWEEN 1 AND 4000),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  admin_note text,
  resolved_by varchar REFERENCES users(id),
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_feedback_order_created_idx ON order_feedback(order_id, created_at);
CREATE INDEX IF NOT EXISTS order_feedback_status_created_idx ON order_feedback(status, created_at);

CREATE TABLE IF NOT EXISTS washer_admin_controls (
  washer_id varchar PRIMARY KEY REFERENCES users(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  reason text,
  updated_by varchar NOT NULL REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS washer_admin_controls_status_idx ON washer_admin_controls(status);

-- These tables are accessed through the authenticated API server only.
-- Keep direct client/PostgREST access denied unless explicit policies are designed.
ALTER TABLE order_feedback ENABLE ROW LEVEL SECURITY;
ALTER TABLE washer_admin_controls ENABLE ROW LEVEL SECURITY;
