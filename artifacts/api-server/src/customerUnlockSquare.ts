import type { CustomerUnlockRepository, UnlockUser } from "./customerUnlock";
import { createSquareCustomerUnlockLink } from "./squareClient";

export class CustomerUnlockSquareService {
  constructor(private readonly repository: CustomerUnlockRepository) {}

  private assertCustomer(user: UnlockUser | undefined): asserts user is UnlockUser {
    if (!user || user.role !== "customer") throw new Error("CUSTOMER_ONLY");
  }

  async status(userId: string): Promise<boolean> {
    const user = await this.repository.get(userId);
    this.assertCustomer(user);
    return Boolean(user.customerUnlockedAt);
  }

  async payment(userId: string, redirectUrl: string): Promise<{ unlocked: true } | { checkoutUrl: string }> {
    return this.repository.withLock(userId, async (initial, update) => {
      this.assertCustomer(initial);
      if (initial.customerUnlockedAt) return { unlocked: true };
      const checkout = await createSquareCustomerUnlockLink({
        userId,
        redirectUrl,
        existingOrderId: initial.customerUnlockPaymentIntentId ?? undefined,
      });
      if (initial.customerUnlockPaymentIntentId !== checkout.squareOrderId) {
        await update({ customerUnlockPaymentIntentId: checkout.squareOrderId });
      }
      return { checkoutUrl: checkout.checkoutUrl };
    });
  }

  async confirm(userId: string): Promise<{ unlocked: true }> {
    const user = await this.repository.get(userId);
    this.assertCustomer(user);
    if (!user.customerUnlockedAt) throw new Error("PAYMENT_NOT_SUCCEEDED");
    return { unlocked: true };
  }
}
