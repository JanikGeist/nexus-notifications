import {
  InternalServerErrorException,
  NotFoundException,
} from "@nestjs/common";
import { fakeServiceTokens } from "@nexusofconstructs/authz/testing";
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
  const tokens = fakeServiceTokens();

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      NEXUS_USER_INTERNAL_URL: "http://nexus-user-web:80",
    };
    service = new UserResolverService(tokens);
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

    it("sends a Bearer service token", async () => {
      const spy = mockFetch(200, {
        id: "u-1",
        email: "a@example.com",
        username: "alice",
      });

      await service.resolveById("u-1");

      const [, options] = spy.mock.calls[0]! as Parameters<typeof fetch>;
      expect(
        (options?.headers as Record<string, string>)["authorization"],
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
      expect(tokens.audienceOf(options?.headers)).toBe("nexus-user");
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
      expect(tokens.audienceOf(options?.headers)).toBe("nexus-user");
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

    it("looks each user up once, so nobody is notified twice", async () => {
      const fetchSpy = jest.spyOn(global, "fetch").mockImplementation(
        async (url) =>
          ({
            ok: true,
            status: 200,
            json: () =>
              Promise.resolve({
                id: String(url).split("/").pop(),
                email: "a@example.com",
                username: "alice",
              }),
          }) as Response,
      );

      const result = await service.resolveByIds(["u-1", "u-2", "u-1"]);

      expect(result.map((r) => r.userId)).toEqual(["u-1", "u-2"]);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });
  });
});
