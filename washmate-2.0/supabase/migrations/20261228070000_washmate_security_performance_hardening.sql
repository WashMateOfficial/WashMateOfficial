-- WashMate database security and FK-index hardening.
-- Safe for staging and production after the same migration is reviewed.

-- This is a SECURITY DEFINER event-trigger function, not an application RPC.
-- The event trigger itself continues to invoke it; API client roles do not need EXECUTE.
REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;

-- Evaluate auth.uid() once per statement instead of once per row.
DROP POLICY IF EXISTS "Washers can read their own order broadcasts" ON public.washer_order_broadcasts;
CREATE POLICY "Washers can read their own order broadcasts"
  ON public.washer_order_broadcasts
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = washer_id);

DROP POLICY IF EXISTS "Washers manage their own push tokens" ON public.washer_push_tokens;
CREATE POLICY "Washers manage their own push tokens"
  ON public.washer_push_tokens
  FOR ALL
  TO authenticated
  USING ((SELECT auth.uid()) = washer_id)
  WITH CHECK ((SELECT auth.uid()) = washer_id);

-- Index the foreign-key columns flagged by Supabase's performance advisor.
CREATE INDEX IF NOT EXISTS idx_contractor_earning_events_actor_id
  ON public.contractor_earning_events (actor_id);
CREATE INDEX IF NOT EXISTS idx_contractor_earnings_adjustment_of
  ON public.contractor_earnings (adjustment_of);
CREATE INDEX IF NOT EXISTS idx_contractor_payout_batch_events_actor_id
  ON public.contractor_payout_batch_events (actor_id);
CREATE INDEX IF NOT EXISTS idx_contractor_payout_batches_approved_by
  ON public.contractor_payout_batches (approved_by);
CREATE INDEX IF NOT EXISTS idx_contractor_payout_batches_created_by
  ON public.contractor_payout_batches (created_by);
CREATE INDEX IF NOT EXISTS idx_customer_complaints_customer_id
  ON public.customer_complaints (customer_id);
CREATE INDEX IF NOT EXISTS idx_customer_complaints_recorded_by
  ON public.customer_complaints (recorded_by);
CREATE INDEX IF NOT EXISTS idx_customer_complaints_reviewed_by
  ON public.customer_complaints (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_washer_applications_partner_laundromat_id
  ON public.washer_applications (partner_laundromat_id);
CREATE INDEX IF NOT EXISTS idx_washer_applications_provisional_clearance_approved_by
  ON public.washer_applications (provisional_clearance_approved_by);
CREATE INDEX IF NOT EXISTS idx_washer_applications_provisional_identity_reviewed_by
  ON public.washer_applications (provisional_identity_reviewed_by);
CREATE INDEX IF NOT EXISTS idx_washer_applications_reviewed_by
  ON public.washer_applications (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_washer_daily_workload_overrides_created_by
  ON public.washer_daily_workload_overrides (created_by);
CREATE INDEX IF NOT EXISTS idx_washer_point_ledger_recorded_by
  ON public.washer_point_ledger (recorded_by);
CREATE INDEX IF NOT EXISTS idx_washer_reviews_moderated_by
  ON public.washer_reviews (moderated_by);
