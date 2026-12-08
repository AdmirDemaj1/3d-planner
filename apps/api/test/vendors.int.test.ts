import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PDF_BYTES,
  type SignedIn,
  type TestContext,
  apply,
  createAdmin,
  createTestApp,
  login,
  refresh,
  register,
  uniqueEmail,
} from "./support/test-app.js";

const auth = (s: SignedIn) => ({ Authorization: `Bearer ${s.token}` });

describe("vendor onboarding and RBAC (integration, real Postgres)", () => {
  let ctx: TestContext;
  let admin: SignedIn;

  beforeAll(async () => {
    ctx = await createTestApp();
    admin = await createAdmin(ctx);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  /** Applies, approves, and returns a fresh vendor-admin session. */
  async function approvedVendor(): Promise<{ owner: SignedIn; vendorId: string }> {
    const applicant = await register(ctx, uniqueEmail("owner"));
    const applied = await apply(ctx, applicant.token).expect(201);
    await ctx.http
      .post(`/v1/admin/vendors/${applied.body.id}/approve`)
      .set(auth(admin))
      .expect(200);
    return { owner: await login(ctx, applicant.email), vendorId: applied.body.id };
  }

  describe("role checks (Sprint 1 acceptance: shoppers get 403)", () => {
    it("anonymous users get 401 on protected routes", async () => {
      await ctx.http.get("/v1/admin/vendors").expect(401);
      await ctx.http.get("/v1/vendor").expect(401);
      await ctx.http.post("/v1/vendor-applications").expect(401);
    });

    it("shoppers get 403 on vendor and admin routes", async () => {
      const shopper = await register(ctx);
      for (const path of [
        "/v1/admin/vendors",
        "/v1/admin/audit-logs",
        "/v1/vendor",
        "/v1/vendor/members",
      ]) {
        const res = await ctx.http.get(path).set(auth(shopper)).expect(403);
        expect(res.body.error.code).toBe("FORBIDDEN");
      }
    });

    it("a forged role claim is rejected (token signature)", async () => {
      const shopper = await register(ctx);
      const [header, payload, signature] = shopper.token.split(".");
      const claims = JSON.parse(Buffer.from(payload!, "base64url").toString());
      const forged = Buffer.from(JSON.stringify({ ...claims, roles: ["admin"] })).toString(
        "base64url",
      );
      await ctx.http
        .get("/v1/admin/vendors")
        .set("Authorization", `Bearer ${header}.${forged}.${signature}`)
        .expect(401);
    });
  });

  describe("application", () => {
    it("requires a licence file of an allowed type", async () => {
      const user = await register(ctx);
      await ctx.http
        .post("/v1/vendor-applications")
        .set(auth(user))
        .field("legalName", "No File LLC")
        .field("country", "AE")
        .field("tradeLicenceNumber", "1")
        .field("payoutCountry", "AE")
        .field("contactPhone", "+971501234567")
        .expect(400);
      const res = await apply(
        ctx,
        user.token,
        Buffer.from("just text, not a document"),
        "licence.pdf",
      ).expect(415);
      expect(res.body.error.code).toBe("UNSUPPORTED_MEDIA_TYPE");
    });

    it("validates company fields", async () => {
      const user = await register(ctx);
      const res = await ctx.http
        .post("/v1/vendor-applications")
        .set(auth(user))
        .field("legalName", "X LLC")
        .field("country", "ZZ")
        .field("tradeLicenceNumber", "1")
        .field("payoutCountry", "AE")
        .field("contactPhone", "not a phone")
        .attach("tradeLicence", PDF_BYTES, "licence.pdf")
        .expect(400);
      const fields = res.body.error.details.map((d: { field: string }) => d.field).sort();
      expect(fields).toEqual(["contactPhone", "country"]);
    });

    it("creates a pending vendor; the applicant is not yet a vendor and cannot apply twice", async () => {
      const user = await register(ctx);
      const res = await apply(ctx, user.token).expect(201);
      expect(res.body).toMatchObject({
        status: "pending",
        country: "AE",
        legalName: "Desert Oak Furniture LLC",
      });

      const me = await ctx.http.get("/v1/me").set(auth(user)).expect(200);
      expect(me.body.vendor).toMatchObject({ status: "pending", role: "vendor_admin" });
      expect(me.body.roles).toEqual(["shopper"]);

      await ctx.http.get("/v1/vendor").set(auth(user)).expect(403);
      await apply(ctx, user.token).expect(409);

      const stored = [...ctx.storage.objects.values()].at(-1)!;
      expect(stored.contentType).toBe("application/pdf");
    });
  });

  describe("admin review", () => {
    it("lists pending applications and serves the licence file", async () => {
      const user = await register(ctx);
      const applied = await apply(ctx, user.token).expect(201);

      const list = await ctx.http
        .get("/v1/admin/vendors?status=pending&pageSize=100")
        .set(auth(admin))
        .expect(200);
      expect(list.body.items.map((v: { id: string }) => v.id)).toContain(applied.body.id);

      const detail = await ctx.http
        .get(`/v1/admin/vendors/${applied.body.id}`)
        .set(auth(admin))
        .expect(200);
      expect(detail.body.applicant).toMatchObject({ id: user.userId, email: user.email });

      const file = await ctx.http
        .get(`/v1/admin/vendors/${applied.body.id}/trade-licence`)
        .set(auth(admin))
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(file.headers["content-type"]).toBe("application/pdf");
      expect(Buffer.compare(file.body as Buffer, PDF_BYTES)).toBe(0);

      await ctx.http
        .get(`/v1/admin/vendors/${applied.body.id}/trade-licence`)
        .set(auth(user))
        .expect(403);
    });

    it("approval grants vendor_admin on the next refresh and notifies the applicant", async () => {
      const applicant = await register(ctx, uniqueEmail("owner"));
      const applied = await apply(ctx, applicant.token).expect(201);
      const approved = await ctx.http
        .post(`/v1/admin/vendors/${applied.body.id}/approve`)
        .set(auth(admin))
        .expect(200);
      expect(approved.body.status).toBe("approved");
      expect(ctx.mail.lastTo(applicant.email)?.subject).toMatch(/approved/);

      const refreshed = await refresh(ctx, applicant.cookie);
      expect(refreshed.status).toBe(200);
      expect(refreshed.body.user.roles).toEqual(["shopper", "vendor_admin"]);
      const portal = await ctx.http
        .get("/v1/vendor")
        .set("Authorization", `Bearer ${refreshed.body.accessToken}`)
        .expect(200);
      expect(portal.body).toMatchObject({
        id: applied.body.id,
        myRole: "vendor_admin",
        status: "approved",
      });

      await ctx.http
        .post(`/v1/admin/vendors/${applied.body.id}/reject`)
        .set(auth(admin))
        .send({ reason: "too late" })
        .expect(409);
    });

    it("rejection keeps the vendor for the record and lets the applicant re-apply", async () => {
      const applicant = await register(ctx);
      const applied = await apply(ctx, applicant.token).expect(201);
      await ctx.http
        .post(`/v1/admin/vendors/${applied.body.id}/reject`)
        .set(auth(admin))
        .send({})
        .expect(400);
      const rejected = await ctx.http
        .post(`/v1/admin/vendors/${applied.body.id}/reject`)
        .set(auth(admin))
        .send({ reason: "Licence is expired" })
        .expect(200);
      expect(rejected.body).toMatchObject({
        status: "rejected",
        rejectionReason: "Licence is expired",
      });

      const me = await ctx.http.get("/v1/me").set(auth(applicant)).expect(200);
      expect(me.body.vendor).toMatchObject({
        status: "rejected",
        rejectionReason: "Licence is expired",
      });

      const again = await apply(ctx, applicant.token).expect(201);
      expect(again.body.id).not.toBe(applied.body.id);
      await ctx.http.get(`/v1/admin/vendors/${applied.body.id}`).set(auth(admin)).expect(200);
    });

    it("suspension takes effect immediately, even with an unexpired access token", async () => {
      const { owner, vendorId } = await approvedVendor();
      await ctx.http.get("/v1/vendor").set(auth(owner)).expect(200);
      await ctx.http
        .post(`/v1/admin/vendors/${vendorId}/suspend`)
        .set(auth(admin))
        .send({ reason: "Policy review" })
        .expect(200);
      await ctx.http.get("/v1/vendor").set(auth(owner)).expect(403);

      await ctx.http.post(`/v1/admin/vendors/${vendorId}/approve`).set(auth(admin)).expect(200);
      await ctx.http.get("/v1/vendor").set(auth(owner)).expect(200);
    });

    it("records decisions in the audit log without personal data", async () => {
      const { vendorId } = await approvedVendor();
      const res = await ctx.http
        .get(`/v1/admin/audit-logs?entityType=vendor&entityId=${vendorId}`)
        .set(auth(admin))
        .expect(200);
      const actions = res.body.map((e: { action: string }) => e.action);
      expect(actions).toEqual(expect.arrayContaining(["vendor.applied", "vendor.approved"]));
      expect(JSON.stringify(res.body)).not.toMatch(/@example\.com/);
    });
  });

  describe("vendor staff", () => {
    it("vendor admins invite staff; staff join after accepting and can sign in to the portal", async () => {
      const { owner, vendorId } = await approvedVendor();
      const staffEmail = uniqueEmail("staff");

      const inv = await ctx.http
        .post("/v1/vendor/invitations")
        .set(auth(owner))
        .send({ email: staffEmail.toUpperCase(), role: "vendor_staff" })
        .expect(201);
      expect(inv.body.email).toBe(staffEmail);
      const token = ctx.mail.tokenFor(staffEmail);

      // Someone else cannot use the link.
      const stranger = await register(ctx);
      await ctx.http
        .post("/v1/vendor-invitations/accept")
        .set(auth(stranger))
        .send({ token })
        .expect(403);

      const staff = await register(ctx, staffEmail, "Staff Member");
      await ctx.http
        .post("/v1/vendor-invitations/accept")
        .set(auth(staff))
        .send({ token })
        .expect(204);
      await ctx.http
        .post("/v1/vendor-invitations/accept")
        .set(auth(staff))
        .send({ token })
        .expect(401);

      const staffSession = await login(ctx, staffEmail);
      const portal = await ctx.http.get("/v1/vendor").set(auth(staffSession)).expect(200);
      expect(portal.body).toMatchObject({ id: vendorId, myRole: "vendor_staff" });

      const members = await ctx.http.get("/v1/vendor/members").set(auth(staffSession)).expect(200);
      expect(members.body.map((m: { role: string }) => m.role).sort()).toEqual([
        "vendor_admin",
        "vendor_staff",
      ]);

      // Staff cannot manage the team.
      await ctx.http.get("/v1/vendor/invitations").set(auth(staffSession)).expect(403);
      await ctx.http
        .post("/v1/vendor/invitations")
        .set(auth(staffSession))
        .send({ email: uniqueEmail(), role: "vendor_staff" })
        .expect(403);
    });

    it("vendors only see their own team", async () => {
      const a = await approvedVendor();
      const b = await approvedVendor();
      const membersA = await ctx.http.get("/v1/vendor/members").set(auth(a.owner)).expect(200);
      const membersB = await ctx.http.get("/v1/vendor/members").set(auth(b.owner)).expect(200);
      expect(membersA.body.map((m: { userId: string }) => m.userId)).toEqual([a.owner.userId]);
      expect(membersB.body.map((m: { userId: string }) => m.userId)).toEqual([b.owner.userId]);
    });

    it("revoked invitations cannot be accepted, and members of another vendor cannot be invited", async () => {
      const { owner } = await approvedVendor();
      const other = await approvedVendor();
      const email = uniqueEmail("revoked");
      const inv = await ctx.http
        .post("/v1/vendor/invitations")
        .set(auth(owner))
        .send({ email, role: "vendor_staff" })
        .expect(201);
      const token = ctx.mail.tokenFor(email);
      await ctx.http.delete(`/v1/vendor/invitations/${inv.body.id}`).set(auth(owner)).expect(204);
      const user = await register(ctx, email);
      await ctx.http
        .post("/v1/vendor-invitations/accept")
        .set(auth(user))
        .send({ token })
        .expect(401);

      await ctx.http
        .post("/v1/vendor/invitations")
        .set(auth(owner))
        .send({ email: other.owner.email, role: "vendor_staff" })
        .expect(409);
    });
  });
});
