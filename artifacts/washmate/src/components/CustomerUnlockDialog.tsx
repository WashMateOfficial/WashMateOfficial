import { useEffect, useState } from 'react';
import { trackEvent } from '@/lib/analytics';
import { Check, CreditCard, LoaderCircle, LockKeyhole, X } from 'lucide-react';
import {
  confirmCustomerUnlock,
  type CustomerUnlockStatus,
  useStartCustomerUnlockPayment,
} from '@/hooks/use-customer-unlock';

interface CustomerUnlockDialogProps {
  status: CustomerUnlockStatus;
  onCancel: () => void;
  onUnlocked: () => void;
  refreshStatus: () => Promise<boolean>;
}

export function CustomerUnlockDialog({
  status,
  onCancel,
  onUnlocked,
  refreshStatus,
}: CustomerUnlockDialogProps) {
  const startPayment = useStartCustomerUnlockPayment();
  const [message, setMessage] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [isPending, setIsPending] = useState(
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('customer_unlock_return'),
  );

  const amount = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: status.currency.toUpperCase(),
  }).format(status.amountCents / 100);

  const handleCheckAgain = async () => {
    if (isChecking) return;
    setIsChecking(true);
    setMessage(null);
    try {
      const result = await confirmCustomerUnlock();
      if (!result.unlocked) throw new Error('Payment is not confirmed yet.');
      const unlocked = await refreshStatus();
      if (!unlocked) throw new Error('Payment is still being verified. Please check again shortly.');
      trackEvent('unlock_payment_confirmed', { amount_cents: 299, currency: 'usd', provider: 'square' });
      onUnlocked();
    } catch (error) {
      setIsPending(true);
      setMessage(error instanceof Error ? error.message : 'Payment is still being verified. Please check again.');
    } finally {
      setIsChecking(false);
    }
  };

  useEffect(() => {
    if (status.unlocked) onUnlocked();
  }, [status.unlocked, onUnlocked]);

  useEffect(() => {
    if (!isPending) return;
    void handleCheckAgain();
    // Run once when the customer returns from Square checkout.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleContinue = () => {
    if (startPayment.isPending) return;
    setMessage(null);
    startPayment.mutate(undefined, {
      onSuccess: (result) => {
        if ('unlocked' in result && result.unlocked) {
          onUnlocked();
          return;
        }
        if ('checkoutUrl' in result) {
          trackEvent('unlock_checkout_started', { amount_cents: 299, currency: 'usd', provider: 'square' });
          window.location.assign(result.checkoutUrl);
        }
      },
      onError: (error) => setMessage(error.message),
    });
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-background/80 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="customer-unlock-title"
        className="w-full max-w-lg max-h-[calc(100vh-2rem)] overflow-y-auto bg-card rounded-3xl shadow-2xl border border-border"
        data-testid="dialog-customer-unlock"
      >
        <div className="p-6 border-b border-border flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <LockKeyhole className="w-5 h-5" />
            </div>
            <div>
              <h2 id="customer-unlock-title" className="text-2xl font-display font-bold text-foreground">
                Unlock pickup requests
              </h2>
              <p className="text-sm text-muted-foreground mt-1">A one-time customer account unlock.</p>
            </div>
          </div>
          <button type="button" onClick={onCancel} aria-label="Close payment" className="p-2 rounded-lg text-muted-foreground hover:bg-secondary">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6">
          <div className="rounded-2xl bg-secondary/50 border border-border p-4 mb-5">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="font-bold text-foreground">WashMate customer unlock</div>
                <div className="text-sm text-muted-foreground">Pay once, then request pickups anytime.</div>
              </div>
              <div className="text-2xl font-display font-bold text-foreground" data-testid="text-unlock-price">{amount}</div>
            </div>
          </div>

          <ul className="space-y-2 mb-6 text-sm text-foreground">
            <li className="flex gap-2"><Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" /> One-time charge — no monthly subscription</li>
            <li className="flex gap-2"><Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" /> Laundry and order fees are separate and shown before each order</li>
            <li className="flex gap-2"><CreditCard className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" /> Secure checkout powered by Square</li>
          </ul>

          {message && (
            <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="status" data-testid="status-unlock-payment">
              {message}
            </div>
          )}

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onCancel}
              disabled={startPayment.isPending || isChecking}
              className="px-5 py-3 rounded-xl font-semibold text-muted-foreground hover:bg-secondary disabled:opacity-50"
              data-testid="button-cancel-unlock"
            >
              Not now
            </button>
            {isPending ? (
              <button
                type="button"
                onClick={handleCheckAgain}
                disabled={isChecking}
                className="px-6 py-3 rounded-xl font-bold bg-primary text-primary-foreground disabled:opacity-50 flex items-center justify-center gap-2"
                data-testid="button-check-unlock-payment"
              >
                {isChecking && <LoaderCircle className="w-4 h-4 animate-spin" />}
                {isChecking ? 'Checking…' : 'Check payment status'}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleContinue}
                disabled={startPayment.isPending}
                className="px-6 py-3 rounded-xl font-bold bg-primary text-primary-foreground shadow-lg shadow-primary/25 disabled:opacity-50 flex items-center justify-center gap-2"
                data-testid="button-start-unlock-payment"
              >
                {startPayment.isPending && <LoaderCircle className="w-4 h-4 animate-spin" />}
                {startPayment.isPending ? 'Preparing payment…' : `Continue — ${amount} once`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
