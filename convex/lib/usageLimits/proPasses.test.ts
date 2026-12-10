import { expect, test } from "vitest";
import {
  applyProPassGrant,
  attachProPassUser,
  createProPass,
  DEFAULT_PRO_PASS_DAYS,
  existingDataAccess,
  extendProPass,
  findActiveProPass,
  hasProAccess,
  planKey,
  planProPassGrant,
  proAccessSource,
  revokeProPass,
  type Access,
} from "./index";

const now = Date.UTC(2026, 0, 1);
const day = 24 * 60 * 60 * 1000;
const email = "friend@example.test";
const grantedBy = "user_test_admin";
const userId = "user_test_friend";

test("an email-only grant before signup lasts 365 days", () => {
  const grant = applyProPassGrant([], { email: " Friend@Example.TEST ", grantedBy, now });

  expect(DEFAULT_PRO_PASS_DAYS).toBe(365);
  expect(grant).toMatchObject({
    action: "create",
    previous: null,
    pass: { email, userId: null, grantedAt: now, durationDays: 365, expiresAt: now + 365 * day },
  });
});

test("an email-only pass requires verified email and matches only its account after binding", () => {
  const pass = createProPass({ email, grantedBy, now });
  const identity = { userId, email: " Friend@Example.TEST " };
  const verified = { ...identity, emailVerified: true };

  expect(findActiveProPass([pass], identity, now)).toBeNull();
  expect(findActiveProPass([pass], { ...identity, emailVerified: false }, now)).toBeNull();
  expect(findActiveProPass([pass], verified, now)).toBe(pass);
  expect(findActiveProPass([pass], verified, pass.expiresAt)).toBeNull();
  expect(findActiveProPass([revokeProPass(pass, now)], verified, now)).toBeNull();

  const bound = attachProPassUser(pass, verified, now);
  expect(findActiveProPass([bound], { userId }, now)).toBe(bound);
  expect(findActiveProPass([bound], { ...verified, userId: "user_test_other" }, now)).toBeNull();
});

test("renewing extends an active pass and regrants a revoked pass from the new date", () => {
  const pass = createProPass({ id: "pass_test", userId, grantedBy, now });
  const nextDay = now + day;
  const extended = applyProPassGrant([pass], { userId, grantedBy, now: nextDay, durationDays: 30 });
  expect(extended).toMatchObject({
    action: "extend",
    previous: pass,
    pass: { id: pass.id, expiresAt: pass.expiresAt + 30 * day, durationDays: 395, lastExtendedAt: nextDay },
  });

  const revoked = revokeProPass(extended.pass, nextDay, "Tester access ended");
  expect(revoked).toMatchObject({ revokedAt: nextDay, revokedReason: "Tester access ended" });
  expect(revokeProPass(revoked, nextDay + day)).toBe(revoked);
  expect(() => extendProPass(revoked, 30, nextDay)).toThrow(expect.objectContaining({ code: "revoked" }));

  const regrantAt = nextDay + day;
  const regranted = applyProPassGrant([revoked], { userId, grantedBy, now: regrantAt });
  expect(regranted).toMatchObject({
    action: "regrant",
    previous: revoked,
    pass: { id: pass.id, userId, expiresAt: regrantAt + 365 * day, revokedAt: null, revokedReason: null },
  });
});

test("grant planning refuses an email-only grant when that email already has a live linked pass", () => {
  const pass = createProPass({ email, userId, grantedBy, now });

  expect(() => planProPassGrant([pass], { email }, now))
    .toThrow(expect.objectContaining({ code: "email_linked" }));
  // A caller naming an account plans against that account's passes only.
  expect(planProPassGrant([pass], { email, userId: "user_test_other", userEmailVerified: true }, now))
    .toEqual({ action: "create" });
});

const activePass = createProPass({ userId, grantedBy, now });
const expiredPass = { ...activePass, expiresAt: now };
const revokedPass = revokeProPass(activePass, now);

test.each<{ label: string; access: Access; source: "admin" | "pro" | "pass" | "free"; pro: boolean }>([
  { label: "active pass", access: { proPass: activePass }, source: "pass", pro: true },
  { label: "expired pass", access: { proPass: expiredPass }, source: "free", pro: false },
  { label: "revoked pass alongside a future expiry", access: { proPass: revokedPass, proExpiresAt: now + day }, source: "free", pro: false },
  { label: "future expiry alone", access: { proExpiresAt: now + day }, source: "pass", pro: true },
  { label: "past expiry alone", access: { proExpiresAt: now - day }, source: "free", pro: false },
  { label: "admin with a revoked pass", access: { isAdmin: true, isPro: false, proPass: revokedPass }, source: "admin", pro: true },
  { label: "site Pro with an expired pass", access: { isPro: true, proPass: expiredPass }, source: "pro", pro: true },
])("$label resolves to $source and keeps existing data accessible", ({ access, source, pro }) => {
  expect(hasProAccess(access, now)).toBe(pro);
  expect(planKey(access, now)).toBe(pro ? "pro" : "free");
  expect(proAccessSource(access, now)).toBe(source);
  expect(existingDataAccess(access)).toEqual({ read: true, export: true, edit: true, delete: true });
});
