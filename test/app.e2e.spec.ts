import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { mockDeep } from "jest-mock-extended";
import request = require("supertest");
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { PrismaService } from "../src/prisma/prisma.service";
import { OIDC_CONFIG } from "@nexusofconstructs/authz";
import {
  createTestOidc,
  type TestOidc,
} from "@nexusofconstructs/authz/testing";

let IDENTITY: Record<string, string>;
let oidc: TestOidc;

// Signed by a local test issuer, verified for real by the guard (TKT-126).
beforeAll(async () => {
  oidc = await createTestOidc();
  IDENTITY = await oidc.headers({
    userId: "11111111-1111-4111-8111-111111111111",
    email: "u@example.com",
    username: "u",
    roles: ["ROLE_USER"],
  });
});

// Boots the real app through configureApp(), so the error filter and the
// validation pipe are the ones production runs.
describe("HTTP pipeline (e2e)", () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(mockDeep<PrismaService>())
      .overrideProvider(OIDC_CONFIG)
      .useValue(oidc.config)
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it("serves /health without auth", async () => {
    await request(app.getHttpServer()).get("/health").expect(200);
  });

  it("401s without identity headers, as a Problem Details body", async () => {
    const res = await request(app.getHttpServer())
      .get("/")
      .set("X-Forwarded-Prefix", "/api/notifications")
      .expect(401)
      .expect("Content-Type", /^application\/problem\+json/);
    expect(res.body).toEqual({
      type: "about:blank",
      title: "Unauthorized",
      status: 401,
      detail: "Missing access token",
      instance: "/api/notifications/",
    });
  });

  it("400s an unknown body field, naming it in errors", async () => {
    const res = await request(app.getHttpServer())
      .post("/push-subscription")
      .set(IDENTITY)
      .send({ bogus: 1 })
      .expect(400)
      .expect("Content-Type", /^application\/problem\+json/);
    expect(res.body).toMatchObject({ status: 400, title: "Bad Request" });
    expect(res.body.errors).toContainEqual({
      field: "bogus",
      message: "property bogus should not exist",
    });
  });

  // redis is refused by the DTO already (no TLD); the others pass it and are
  // refused by PushEndpointValidator, which proves it is wired into the app.
  it.each([
    ["https://redis:6379/", "endpoint must be a URL address"],
    ["https://127.0.0.1/", "Push endpoint must be a public address"],
    ["https://10.0.0.1/", "Push endpoint must be a public address"],
    ["https://[::1]/", "Push endpoint must be a public address"],
  ])(
    "400s a push subscription to the internal endpoint %s",
    async (endpoint, detail) => {
      const res = await request(app.getHttpServer())
        .post("/push-subscription")
        .set(IDENTITY)
        .send({ endpoint, p256dh: "key", auth: "auth" })
        .expect(400)
        .expect("Content-Type", /^application\/problem\+json/);
      expect(res.body).toMatchObject({
        status: 400,
        title: "Bad Request",
        detail,
      });
    },
  );

  it.each([{ limit: 101 }, { page: 1001 }])(
    "400s an unbounded list query %j",
    async (query) => {
      await request(app.getHttpServer())
        .get("/")
        .query(query)
        .set(IDENTITY)
        .expect(400);
    },
  );

  it("404s an unknown route as a Problem Details body", async () => {
    const res = await request(app.getHttpServer())
      .get("/no/such/route")
      .set(IDENTITY)
      .expect(404)
      .expect("Content-Type", /^application\/problem\+json/);
    expect(res.body).toMatchObject({ status: 404, title: "Not Found" });
  });
});
