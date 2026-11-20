import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  getAdmin: vi.fn(),
  getSsr: vi.fn(),
  from: vi.fn(),
  verificationSelect: vi.fn(),
  verificationEq: vi.fn(),
  verificationResult: vi.fn(),
  update: vi.fn(),
  profileEq: vi.fn(),
  profileSelect: vi.fn(),
  profileResult: vi.fn(),
}));
vi.mock("@/lib/server/auth-server", () => ({ getCurrentUser: mocks.getCurrentUser }));
vi.mock("@/lib/supabase-admin", () => ({ getSupabaseAdminClient: mocks.getAdmin }));
vi.mock("@/lib/server/supabase-server", () => ({ getSupabaseServerClient: mocks.getSsr }));

import { setRoleCreator } from "@/lib/server/profile-server";
import { KYC_STATUS } from "@/lib/kyc/kyc-status";

const actor = "current-user";
const dbError = { message: "database unavailable" };

describe("trusted Creator role transition", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getCurrentUser.mockResolvedValue({ id: actor, email: "self@example.test" });
    mocks.getAdmin.mockReturnValue({ from: mocks.from });
    mocks.getSsr.mockImplementation(() => {
      throw new Error("role transition must not use SSR client");
    });
    mocks.from.mockImplementation((table) => {
      if (table === "creator_verifications") return { select: mocks.verificationSelect };
      if (table === "profiles") return { update: mocks.update };
      throw new Error("Unexpected table");
    });
    mocks.verificationSelect.mockReturnValue({ eq: mocks.verificationEq });
    mocks.verificationEq.mockReturnValue({ maybeSingle: mocks.verificationResult });
    mocks.verificationResult.mockResolvedValue({
      data: { status: KYC_STATUS.APPROVED },
      error: null,
    });
    mocks.update.mockReturnValue({ eq: mocks.profileEq });
    mocks.profileEq.mockReturnValue({ select: mocks.profileSelect });
    mocks.profileSelect.mockReturnValue({ maybeSingle: mocks.profileResult });
    mocks.profileResult.mockResolvedValue({ data: { id: actor }, error: null });
  });

  it("grants only the authenticated, approved user and verifies the actual written row", async () => {
    expect(await setRoleCreator(actor)).toBe(true);
    expect(mocks.verificationEq).toHaveBeenCalledWith("user_id", actor);
    expect(mocks.update).toHaveBeenCalledWith({ role: "creator" });
    expect(mocks.profileEq).toHaveBeenCalledWith("id", actor);
    expect(mocks.profileSelect).toHaveBeenCalledWith("id");
    expect(mocks.profileResult).toHaveBeenCalledOnce();
    expect(mocks.getSsr).not.toHaveBeenCalled();
  });

  it("rejects anonymous callers before creating a privileged client", async () => {
    mocks.getCurrentUser.mockResolvedValue(null);
    expect(await setRoleCreator(actor)).toBe(false);
    expect(mocks.getAdmin).not.toHaveBeenCalled();
  });

  it.each(["other-user", ""])(
    "rejects mismatched target %j before privileged access",
    async (target) => {
      expect(await setRoleCreator(target)).toBe(false);
      expect(mocks.getAdmin).not.toHaveBeenCalled();
    }
  );

  it("does not trust user-editable approval metadata", async () => {
    mocks.getCurrentUser.mockResolvedValue({
      id: actor,
      user_metadata: { role: "creator", status: "approved" },
    });
    mocks.verificationResult.mockResolvedValue({ data: null, error: null });
    expect(await setRoleCreator(actor)).toBe(false);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it.each(Object.values(KYC_STATUS).filter((status) => status !== KYC_STATUS.APPROVED))(
    "denies the non-approved KYC state %s without any profile write",
    async (status) => {
      mocks.verificationResult.mockResolvedValue({ data: { status }, error: null });
      expect(await setRoleCreator(actor)).toBe(false);
      expect(mocks.update).not.toHaveBeenCalled();
    }
  );

  it.each([null, "rejected", "APPROVED", "unknown"])(
    "denies missing or unsupported KYC state %j",
    async (status) => {
      mocks.verificationResult.mockResolvedValue({
        data: status === null ? null : { status },
        error: null,
      });
      expect(await setRoleCreator(actor)).toBe(false);
      expect(mocks.update).not.toHaveBeenCalled();
    }
  );

  it("denies KYC query errors even if an approved row accompanies the error", async () => {
    mocks.verificationResult.mockResolvedValue({ data: { status: "approved" }, error: dbError });
    expect(await setRoleCreator(actor)).toBe(false);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it.each([null, { id: "someone-else" }, {}])(
    "rejects unconfirmed profile writes %j",
    async (data) => {
      mocks.profileResult.mockResolvedValue({ data, error: null });
      expect(await setRoleCreator(actor)).toBe(false);
    }
  );

  it("denies write errors even when a matching row is returned", async () => {
    mocks.profileResult.mockResolvedValue({ data: { id: actor }, error: dbError });
    expect(await setRoleCreator(actor)).toBe(false);
  });

  it.each(["auth", "admin", "verification", "update"])(
    "fails closed on thrown %s errors",
    async (step) => {
      if (step === "auth") mocks.getCurrentUser.mockRejectedValue(new Error("auth failed"));
      if (step === "admin")
        mocks.getAdmin.mockImplementation(() => {
          throw new Error("admin unavailable");
        });
      if (step === "verification")
        mocks.verificationResult.mockRejectedValue(new Error("verification query failed"));
      if (step === "update") mocks.profileResult.mockRejectedValue(new Error("write failed"));
      expect(await setRoleCreator(actor)).toBe(false);
      if (step !== "update") expect(mocks.update).not.toHaveBeenCalled();
    }
  );
});
