/** Effective roles carried in access tokens (plan section 2: shopper / vendor_staff / vendor_admin / admin). */
export const ROLES = ["shopper", "vendor_staff", "vendor_admin", "admin"] as const;
export type Role = (typeof ROLES)[number];

/** A role also grants the roles listed here (vendor admins can do everything staff can). */
const IMPLIES: Partial<Record<Role, readonly Role[]>> = {
  vendor_admin: ["vendor_staff"],
};

export function expandRoles(roles: readonly Role[]): Set<Role> {
  const out = new Set<Role>();
  for (const role of roles) {
    out.add(role);
    for (const implied of IMPLIES[role] ?? []) out.add(implied);
  }
  return out;
}

export function hasAnyRole(userRoles: readonly Role[], required: readonly Role[]): boolean {
  if (required.length === 0) return true;
  const effective = expandRoles(userRoles);
  return required.some((r) => effective.has(r));
}

/** The authenticated principal attached to each request by AuthGuard. */
export interface AuthUser {
  id: string;
  roles: Role[];
  /** Approved vendor the user works for, if any. */
  vendorId: string | null;
}
