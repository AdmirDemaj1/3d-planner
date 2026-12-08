"use client";

import { type ReactNode, useEffect } from "react";
import { refreshSession } from "@/lib/auth/session";

/** Restores the session from the refresh cookie once per page load. */
export function AuthProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    void refreshSession();
  }, []);
  return children;
}
