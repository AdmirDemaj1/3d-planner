import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PASSWORD,
  type TestContext,
  WEB_ORIGIN,
  createTestApp,
  login,
  refresh,
  refreshCookie,
  register,
  uniqueEmail,
} from "./support/test-app.js";

describe("auth (integration, real Postgres)", () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  describe("register and sign in", () => {
    it("registers a shopper and sets an httpOnly refresh cookie scoped to /v1/auth", async () => {
      const email = uniqueEmail();
      const res = await ctx.http
        .post("/v1/auth/register")
        .send({ email: `  ${email.toUpperCase()} `, password: PASSWORD, name: "Sara" })
        .expect(201);

      expect(res.body.user).toMatchObject({
        email,
        name: "Sara",
        roles: ["shopper"],
        vendor: null,
      });
      expect(res.body.expiresIn).toBe(900);
      const cookie = (res.headers["set-cookie"] as unknown as string[]).find((c) =>
        c.startsWith("hc_rt="),
      )!;
      expect(cookie).toMatch(/HttpOnly/);
      expect(cookie).toMatch(/Path=\/v1\/auth/);
      expect(cookie).toMatch(/SameSite=Lax/);

      const user = await ctx.prisma.user.findUniqueOrThrow({ where: { email } });
      expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    });

    it("rejects a duplicate email with 409", async () => {
      const { email } = await register(ctx);
      const res = await ctx.http
        .post("/v1/auth/register")
        .send({ email, password: PASSWORD, name: "X" })
        .expect(409);
      expect(res.body.error.code).toBe("CONFLICT");
    });

    it("rejects short passwords with VALIDATION_FAILED", async () => {
      const res = await ctx.http
        .post("/v1/auth/register")
        .send({ email: uniqueEmail(), password: "short", name: "X" })
        .expect(400);
      expect(res.body.error.code).toBe("VALIDATION_FAILED");
      expect(res.body.error.details[0].field).toBe("password");
    });

    it("signs in with the right password only, with the same message for unknown emails", async () => {
      const { email } = await register(ctx);
      const wrong = await ctx.http
        .post("/v1/auth/login")
        .send({ email, password: "wrong password!" })
        .expect(401);
      const unknown = await ctx.http
        .post("/v1/auth/login")
        .send({ email: uniqueEmail(), password: "wrong password!" })
        .expect(401);
      expect(wrong.body.error.message).toBe(unknown.body.error.message);
      await login(ctx, email);
    });
  });

  describe("access tokens", () => {
    it("GET /v1/me needs a valid bearer token", async () => {
      const { token, email } = await register(ctx);
      await ctx.http.get("/v1/me").expect(401);
      await ctx.http.get("/v1/me").set("Authorization", "Bearer not-a-jwt").expect(401);
      const me = await ctx.http.get("/v1/me").set("Authorization", `Bearer ${token}`).expect(200);
      expect(me.body.email).toBe(email);
    });

    it("PATCH /v1/me updates name and locale but never roles", async () => {
      const { token } = await register(ctx);
      const res = await ctx.http
        .patch("/v1/me")
        .set("Authorization", `Bearer ${token}`)
        .send({ name: "New Name", locale: "ar" })
        .expect(200);
      expect(res.body).toMatchObject({ name: "New Name", locale: "ar" });
      await ctx.http
        .patch("/v1/me")
        .set("Authorization", `Bearer ${token}`)
        .send({ roles: ["admin"] })
        .expect(400);
    });
  });

  describe("refresh token rotation", () => {
    it("rotates the cookie on every refresh", async () => {
      const session = await register(ctx);
      const res = await refresh(ctx, session.cookie);
      expect(res.status).toBe(200);
      expect(res.body.accessToken).toBeTruthy();
      expect(refreshCookie(res)).not.toBe(session.cookie);
    });

    it("rotation overlap: an immediate replay (e.g. aborted response) gets a fresh token, family kept", async () => {
      const session = await register(ctx);
      const first = await refresh(ctx, session.cookie);
      const newCookie = refreshCookie(first);
      const replay = await refresh(ctx, session.cookie);
      expect(replay.status).toBe(200);
      expect(refreshCookie(replay)).not.toBe(newCookie);
      expect((await refresh(ctx, newCookie)).status).toBe(200);
      expect((await refresh(ctx, refreshCookie(replay))).status).toBe(200);
    });

    it("revokes the whole family when a rotated token is replayed later (theft detection)", async () => {
      const session = await register(ctx);
      const first = await refresh(ctx, session.cookie);
      const newCookie = refreshCookie(first);

      // Pretend the original token was rotated a minute ago.
      await ctx.prisma.refreshToken.updateMany({
        where: { userId: session.userId, usedAt: { not: null } },
        data: { usedAt: new Date(Date.now() - 60_000) },
      });
      expect((await refresh(ctx, session.cookie)).status).toBe(401);
      expect((await refresh(ctx, newCookie)).status).toBe(401);

      const audit = await ctx.prisma.auditLog.findFirst({
        where: { entityId: session.userId, action: "auth.refresh_reuse_detected" },
      });
      expect(audit).not.toBeNull();
    });

    it("refuses cookie refresh from an untrusted origin (CSRF)", async () => {
      const session = await register(ctx);
      await ctx.http
        .post("/v1/auth/refresh")
        .set("Cookie", session.cookie)
        .set("Origin", "https://evil.example")
        .expect(403);
    });

    it("logout revokes the session", async () => {
      const session = await register(ctx);
      await ctx.http
        .post("/v1/auth/logout")
        .set("Cookie", session.cookie)
        .set("Origin", WEB_ORIGIN)
        .expect(204);
      expect((await refresh(ctx, session.cookie)).status).toBe(401);
    });
  });

  describe("password reset", () => {
    it("is silent for unknown emails", async () => {
      const email = uniqueEmail();
      await ctx.http.post("/v1/auth/password/forgot").send({ email }).expect(202);
      expect(ctx.mail.lastTo(email)).toBeUndefined();
    });

    it("emails a single-use link that sets a new password and signs out everywhere", async () => {
      const session = await register(ctx);
      await ctx.http
        .post("/v1/auth/password/forgot")
        .send({ email: session.email, locale: "ar" })
        .expect(202);
      const mail = ctx.mail.lastTo(session.email)!;
      expect(mail.html).toContain('dir="rtl"');
      expect(mail.text).toContain("/ar/reset-password?token=");
      const token = ctx.mail.tokenFor(session.email);

      const newPassword = "a brand new passphrase";
      await ctx.http
        .post("/v1/auth/password/reset")
        .send({ token, password: newPassword })
        .expect(204);
      await ctx.http
        .post("/v1/auth/password/reset")
        .send({ token, password: newPassword })
        .expect(401);

      await ctx.http
        .post("/v1/auth/login")
        .send({ email: session.email, password: PASSWORD })
        .expect(401);
      await login(ctx, session.email, newPassword);
      expect((await refresh(ctx, session.cookie)).status).toBe(401);
    });

    it("rejects expired links", async () => {
      const session = await register(ctx);
      await ctx.http.post("/v1/auth/password/forgot").send({ email: session.email }).expect(202);
      const token = ctx.mail.tokenFor(session.email);
      await ctx.prisma.passwordResetToken.updateMany({
        where: { userId: session.userId },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await ctx.http
        .post("/v1/auth/password/reset")
        .send({ token, password: "another passphrase!" })
        .expect(401);
    });
  });

  describe("OAuth (Google ID token)", () => {
    it("lists enabled providers", async () => {
      const res = await ctx.http.get("/v1/auth/providers").expect(200);
      expect(res.body).toEqual({ google: { clientId: "test-google-client-id" }, apple: null });
    });

    it("creates an account on first sign-in and reuses it after", async () => {
      const email = uniqueEmail("google");
      const idToken = await ctx.oauthKeys.googleIdToken({ sub: `g-${email}`, email });
      const first = await ctx.http
        .post("/v1/auth/oauth/google")
        .send({ idToken, name: "G User" })
        .expect(200);
      expect(first.body.user).toMatchObject({ email, hasPassword: false, roles: ["shopper"] });
      const again = await ctx.http.post("/v1/auth/oauth/google").send({ idToken }).expect(200);
      expect(again.body.user.id).toBe(first.body.user.id);
    });

    it("links to an existing password account with the same verified email", async () => {
      const session = await register(ctx);
      const idToken = await ctx.oauthKeys.googleIdToken({
        sub: `g-${session.email}`,
        email: session.email,
      });
      const res = await ctx.http.post("/v1/auth/oauth/google").send({ idToken }).expect(200);
      expect(res.body.user.id).toBe(session.userId);
    });

    it("rejects unverified emails, wrong audiences and disabled providers", async () => {
      const email = uniqueEmail();
      const unverified = await ctx.oauthKeys.googleIdToken({
        sub: "x1",
        email,
        email_verified: false,
      });
      await ctx.http.post("/v1/auth/oauth/google").send({ idToken: unverified }).expect(401);
      const wrongAud = await ctx.oauthKeys.googleIdToken({ sub: "x2", email, aud: "someone-else" });
      await ctx.http.post("/v1/auth/oauth/google").send({ idToken: wrongAud }).expect(401);
      await ctx.http.post("/v1/auth/oauth/apple").send({ idToken: wrongAud }).expect(404);
      await ctx.http.post("/v1/auth/oauth/github").send({ idToken: wrongAud }).expect(400);
    });
  });
});
