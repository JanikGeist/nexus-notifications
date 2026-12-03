# nexus-notifications

Notifications for [Nexus of Constructs](https://nexusofconstructs.de): an in-app
inbox with a live stream, and delivery to the channels each user turns on:
browser push (Web Push/VAPID), email (Mailgun), a Discord webhook and phone push
through a self-hosted [ntfy](https://ntfy.sh) server.
NestJS + Prisma (MySQL), served behind Traefik at `/api/notifications`.

## How it fits the platform

Nexus of Constructs is a set of independent services behind one sign-in.
Traefik routes `/api/notifications/*` here only after oauth2-proxy has checked
the browser session, and passes the user's Keycloak access token on as
`X-Auth-Request-Access-Token`. This service verifies that token against the
realm's JWKS (`ForwardedIdentityGuard` from `@janikgeist/nexus-authz`) and scopes
every query to its `sub`.

Other services don't deliver anything themselves; they ask this one to:

- **`notifications.send` command** over RabbitMQ (queue `notifications.send`),
  the usual way. The sender is the broker user that stamped the message, checked
  against `ALLOWED_CALLERS`.
- **`POST /internal/notifications`** with a Keycloak service token, when the
  caller needs the result right away.

The service stores the notification, pushes it to the user's open tabs, and
sends it on every channel the user enabled. Email
attachments are read from [nexus-files](https://github.com/JanikGeist/nexus-files),
email addresses come from [nexus-user](https://github.com/JanikGeist/nexus-user-service).
`user.user.deleted` (queue `notifications.user-cleanup`) removes a deleted user's
notifications, settings and push subscriptions.

Infrastructure (Traefik, Keycloak, MySQL, RabbitMQ, ntfy, networks) comes from
[nexus-infra](https://github.com/JanikGeist/nexus-infra), the shared libraries
from [nexus-packages](https://github.com/JanikGeist/nexus-packages).

## Features

- **Inbox** (`/api/notifications`): list, read/unread, bulk actions, delete.
  Notifications expire after `NOTIFICATION_TTL_DAYS` (checked nightly).
- **Live stream** (`/api/notifications/stream`): Server-Sent Events with new
  notifications for the signed-in user.
- **Channel settings** (`/api/notifications/settings`, `/channels`): on/off
  and configuration per user and channel, e.g. a Discord webhook URL or an ntfy topic.
- **Browser push:** `/vapid-public-key` and `/push-subscription` register a
  browser's Web Push subscription.
- **Email:** sent through Mailgun, with a signed one-click unsubscribe link
  (`/unsubscribe/email`).
- **Admin** (`/api/notifications/admin/notifications`, `ROLE_ADMIN` only): send a
  notification to users.

Errors are RFC 9457 Problem Details (`application/problem+json`).

## Run locally

Start [nexus-infra](https://github.com/JanikGeist/nexus-infra) first (see its
README): it creates the Docker networks, MySQL with this service's database,
RabbitMQ, ntfy and Keycloak. Then:

```bash
cp .env.example .env    # passwords from the nexus-infra .env
make -C ../nexus-infra keycloak-service-secret SERVICE=nexus-notifications   # → OIDC_CLIENT_SECRET in .env
npx web-push generate-vapid-keys   # → VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY, for browser push
docker compose build    # needs ~/.npm-token, see below
docker compose run --rm --no-deps nexus-notifications npx prisma migrate deploy   # the container doesn't migrate on start
docker compose up -d
curl http://nexus.localhost/api/notifications/health
```

The `@janikgeist/*` packages are installed from GitHub Packages, which needs a
token even for reading: a classic personal access token with only
`read:packages`, in `~/.npm-token` for the Docker build and in
`NODE_AUTH_TOKEN` for `npm ci`.

## Tests

```bash
npm ci
npm run lint:check && npm run typecheck && npm run format:check && npm test
```

The same checks run in CI on every pull request. These tests need no database,
broker or mail provider.

```bash
npm run test:integration
```

The integration suites in `test/integration` need Docker: they start MySQL and
RabbitMQ (the production images) with
[`@janikgeist/nexus-testing`](https://github.com/JanikGeist/nexus-packages/tree/main/packages/testing)
and run the real app against them. The delivery channels record what they would
send, and nexus-user's recipient lookup is a stand-in. They check that every
route refuses another user's notifications, channel settings and push
subscriptions and never shows them (a new route without an entry in
`ownership.int-spec.ts` fails), that the event stream only carries the caller's
own notifications, that the migrations apply as a production service user and
match `schema.prisma`, and the messaging paths: `notifications.send` from an
allowed service, a parked command from any other, and the user cleanup. CI runs
them in their own job.

## Configuration

Environment variables (see `.env.example`):

| Variable                                                              | Purpose                                                                                 |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `PORT`                                                                | HTTP port (default `3000`)                                                              |
| `DATABASE_URL`                                                        | MySQL connection string for the `nexus_notifications` schema                            |
| `OIDC_ISSUER`                                                         | Keycloak realm issuer the access tokens carry                                           |
| `OIDC_JWKS_URL`                                                       | Where the realm's signing keys are fetched (in-network)                                 |
| `OIDC_CLIENT_SECRET`                                                  | This service's Keycloak client secret, for its calls to nexus-user and nexus-files      |
| `ALLOWED_CALLERS`                                                     | Services allowed on `/internal/*` and to send `notifications.send`; empty denies all    |
| `AMQP_URL`                                                            | RabbitMQ connection as broker user `notifications`                                      |
| `NEXUS_USER_INTERNAL_URL`                                             | nexus-user's address in the Docker network                                              |
| `REALTIME_URL`                                                        | nexus-realtime's address, for live inbox updates (default `http://nexus-realtime:3000`) |
| `FILES_URL`                                                           | nexus-files' address, for email attachments (default `http://nexus-files:3000`)         |
| `MAILGUN_API_KEY`, `MAILGUN_DOMAIN`, `MAILGUN_FROM`, `MAILGUN_REGION` | Email delivery (`MAILGUN_REGION=eu` for EU domains)                                     |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`              | Web Push keys and contact                                                               |
| `NTFY_BASE_URL`, `NTFY_TOKEN`                                         | The ntfy server and a publish token with write access to the `nexus_*` topics           |
| `UNSUBSCRIBE_SECRET`                                                  | Signs the email unsubscribe links                                                       |
| `NOTIFICATION_TTL_DAYS`                                               | Days a notification is kept (default `30`)                                              |
| `PUBLIC_BASE_URL`                                                     | Base URL for links in emails, no trailing slash                                         |

## License

[Apache License 2.0](LICENSE), see also [NOTICE](NOTICE). Provided as is,
without support. Contributions are not accepted
([CONTRIBUTING.md](CONTRIBUTING.md)); security issues go through
[SECURITY.md](SECURITY.md).
