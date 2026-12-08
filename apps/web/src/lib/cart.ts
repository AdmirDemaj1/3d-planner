"use client";

import { create } from "zustand";
import { type ApiFailure, type Schemas, toFailure } from "./api";
import { api } from "./auth/session";

export type Cart = Schemas["CartDto"];
export type CartLine = Schemas["CartLineDto"];

interface CartState {
  cart: Cart | null;
  loading: boolean;
}

/**
 * Client cart state mirroring the API. Guests are identified by the API's httpOnly cookie;
 * signed-in requests carry the bearer token, and the API merges a guest cart on the first call.
 */
export const useCart = create<CartState>(() => ({ cart: null, loading: false }));

type CartCall = Promise<{ data?: Cart; error?: unknown; response: Response }>;

async function run(call: () => CartCall): Promise<ApiFailure | null> {
  try {
    const { data, error, response } = await call();
    if (data) {
      useCart.setState({ cart: data });
      return null;
    }
    return toFailure(error, response);
  } catch {
    return toFailure(null);
  }
}

export async function loadCart(): Promise<void> {
  useCart.setState({ loading: true });
  await run(() => api.GET("/v1/cart"));
  useCart.setState({ loading: false });
}

export function addToCart(variantId: string, quantity: number): Promise<ApiFailure | null> {
  return run(() => api.POST("/v1/cart/items", { body: { variantId, quantity } }));
}

export function setCartQuantity(variantId: string, quantity: number): Promise<ApiFailure | null> {
  return run(() =>
    api.PATCH("/v1/cart/items/{variantId}", {
      params: { path: { variantId } },
      body: { quantity },
    }),
  );
}

export function removeFromCart(variantId: string): Promise<ApiFailure | null> {
  return run(() => api.DELETE("/v1/cart/items/{variantId}", { params: { path: { variantId } } }));
}

/** Available units for an OUT_OF_STOCK failure, if the API reported them. */
export function availableFrom(failure: ApiFailure | null): number | null {
  const d = failure?.details as { available?: number } | undefined;
  return failure?.code === "OUT_OF_STOCK" && typeof d?.available === "number" ? d.available : null;
}
