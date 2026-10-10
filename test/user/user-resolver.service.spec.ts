import {
  InternalServerErrorException,
  NotFoundException,
} from "@nestjs/common";
import {
  DelegationTokenService,
  resolveAuthzOptions,
} from "@janikgeist/nexus-authz";
import { UserResolverService } from "../../src/user/user-resolver.service";

const originalEnv = process.env;

function mockFetch(status: number, body: unknown) {
  return jest.spyOn(global, "fetch").mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as Response);
}

describe("UserResolverService", () => {
  let service: UserResolverService;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      INTERNAL_JWT_SECRET: "test-secret-at-least-32-bytes-long!!",
      INTERNAL_JWT_ISSUER: "http://auth.localhost",
      NEXUS_USER_INTERNAL_URL: "http://nexus-user-web:80",
    };
    service = new UserResolverService(
      new DelegationTokenService(
        resolveAuthzOptions({ serviceName: "nexus-notifications" }),
      ),
    );
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  describe("resolveById", () => {
    it("returns a RecipientContext for a known user", async () => {
      mockFetch(200, { id: "u-1", email: "a@example.com", username: "alice" });

      const result = await service.resolveById("u-1");

      expect(result).toEqual({
        userId: "u-1",
        email: "a@example.com",
        username: "alice",
      });
    });

    it("calls the correct nexus-user endpoint", async () => {
      const spy = mockFetch(200, {
        id: "u-1",
        email: "a@example.com",
        username: "alice",
      });

      await service.resolveById("u-1");

      const [url] = spy.mock.calls[0]! as Parameters<typeof fetch>;
      expect(String(url)).toBe("http://nexus-user-web:80/internal/users/u-1");
    });

    it("sends a Bearer delegation JWT", async () => {
      const spy = mockFetch(200, {
        id: "u-1",
        email: "a@example.com",
        username: "alice",
      });

      await service.resolveById("u-1");

      const [, options] = spy.mock.calls[0]! as Parameters<typeof fetch>;
      expect(
        (options?.headers as Record<string, string>)["Authorization"],
      ).toMatch(/^Bearer /);
    });

    it("addresses the token to nexus-user", async () => {
      const spy = mockFetch(200, {
        id: "u-1",
        email: "a@example.com",
        username: "alice",
      });

      await service.resolveById("u-1");

      const [, options] = spy.mock.calls[0]! as Parameters<typeof fetch>;
      const token = (options?.headers as Record<string, string>)[
        "Authorization"
      ]!.slice(7);
      const payload = JSON.parse(
        Buffer.from(token.split(".")[1]!, "base64url").toString(),
      ) as { aud: string };
      expect(payload.aud).toBe("nexus-user");
    });

    it("throws NotFoundException when nexus-user returns 404", async () => {
      mockFetch(404, {});
      await expect(service.resolveById("unknown")).rejects.toThrow(
        NotFoundException,
      );
    });

    it("throws InternalServerErrorException on non-404 error response", async () => {
      mockFetch(503, {});
      await expect(service.resolveById("u-1")).rejects.toThrow(
        InternalServerErrorException,
      );
    });
  });

  describe("resolveByRole", () => {
    it("addresses the token to nexus-user", async () => {
      const spy = mockFetch(200, []);

      await service.resolveByRole("ROLE_USER");

      const [, options] = spy.mock.calls[0]! as Parameters<typeof fetch>;
      const token = (options?.headers as Record<string, string>)[
        "Authorization"
      ]!.slice(7);
      const payload = JSON.parse(
        Buffer.from(token.split(".")[1]!, "base64url").toString(),
      ) as { aud: string };
      expect(payload.aud).toBe("nexus-user");
    });

    it("returns a list of RecipientContexts for a role", async () => {
      mockFetch(200, [
        { id: "u-1", email: "a@example.com", username: "alice" },
        { id: "u-2", email: "b@example.com", username: "bob" },
      ]);

      const result = await service.resolveByRole("ROLE_ADMIN");

      expect(result).toEqual([
        { userId: "u-1", email: "a@example.com", username: "alice" },
        { userId: "u-2", email: "b@example.com", username: "bob" },
      ]);
    });

    it("asks nexus-user for the role as-is, in a single call", async () => {
      const spy = mockFetch(200, []);

      await service.resolveByRole("ROLE_USER");

      expect(spy).toHaveBeenCalledTimes(1);
      const [url] = spy.mock.calls[0]! as Parameters<typeof fetch>;
      expect(String(url)).toBe(
        "http://nexus-user-web:80/internal/users/by-role?roles=ROLE_USER",
      );
    });

    it("never calls the retired nexus-auth", async () => {
      const spy = mockFetch(200, []);

      await service.resolveByRole("ROLE_USER");

      for (const [url] of spy.mock.calls as Parameters<typeof fetch>[]) {
        expect(String(url)).not.toContain("nexus-auth");
      }
    });

    it("throws InternalServerErrorException on error response", async () => {
      mockFetch(500, {});
      await expect(service.resolveByRole("ROLE_USER")).rejects.toThrow(
        InternalServerErrorException,
      );
    });
  });

  describe("resolveByIds", () => {
    it("resolves each user individually", async () => {
      jest
        .spyOn(global, "fetch")
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              id: "u-1",
              email: "a@example.com",
              username: "alice",
            }),
        } as Response)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              id: "u-2",
              email: "b@example.com",
              username: "bob",
            }),
        } as Response);

      const result = await service.resolveByIds(["u-1", "u-2"]);

      expect(result).toHaveLength(2);
      expect(result[0]!.userId).toBe("u-1");
      expect(result[1]!.userId).toBe("u-2");
    });
  });
});
