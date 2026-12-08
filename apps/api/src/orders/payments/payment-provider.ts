import { Injectable } from "@nestjs/common";

/**
 * Payment providers plug into checkout through this interface (ADR 0010). Online payments are
 * deferred, so only "pay on delivery" exists. A card provider (e.g. Stripe) would return
 * `{ paymentStatus: "pending", redirectUrl }` here and confirm the payment later via a webhook.
 */
export interface PaymentStart {
  paymentStatus: "pending" | "paid";
  /** Where to send the shopper to pay online (hosted checkout), if any. */
  redirectUrl?: string;
}

export interface PaymentProvider {
  readonly method: string;
  /** True for online payments; false when money is collected outside the platform. */
  readonly online: boolean;
  start(order: {
    id: string;
    number: string;
    totalMinor: number;
    currency: string;
  }): Promise<PaymentStart>;
}

/** Cash or card collected by the courier on delivery. Marked paid when the order is delivered. */
@Injectable()
export class PayOnDeliveryProvider implements PaymentProvider {
  readonly method = "pay_on_delivery";
  readonly online = false;

  async start(): Promise<PaymentStart> {
    return { paymentStatus: "pending" };
  }
}

/** Registry of enabled providers, keyed by method id. */
@Injectable()
export class PaymentProviders {
  private readonly providers: Map<string, PaymentProvider>;

  constructor(payOnDelivery: PayOnDeliveryProvider) {
    this.providers = new Map([[payOnDelivery.method, payOnDelivery]]);
  }

  get(method: string): PaymentProvider | undefined {
    return this.providers.get(method);
  }

  list(): PaymentProvider[] {
    return [...this.providers.values()];
  }
}
