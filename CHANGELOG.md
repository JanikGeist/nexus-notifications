# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.7.3] - 2027-01-02

### Fixed

- A message that fails, for example because the database is briefly down, is tried again after a minute instead of at once. Before, an outage of a few seconds could use up all attempts, and the work was left undone (nexus-messaging 1.1.0)

## [1.7.2] - 2027-01-02

### Fixed

- A message that keeps failing is parked after 6 deliveries on RabbitMQ 4.3 and later too (nexus-messaging 1.0.2), instead of being redelivered forever

### Changed

- Updated NestJS to 11.2.16, class-validator to 0.15, Prettier and the test tools
- The integration tests run on MySQL 8.4.13.1 and RabbitMQ 4.4

## [1.7.1] - 2027-01-01

### Changed

- The shared libraries come from npmjs.com as `@nexusofconstructs/*` 1.0.1 (authz, http, messaging, config, testing) instead of `@janikgeist/nexus-*` on GitHub Packages: `npm ci` and the Docker build need no token, so `.npmrc`, the `npm_token` build secret and the Dependabot registry token are gone (TKT-138)
- The shared workflows are pinned to nexus-packages v1.0.1

## [1.7.0] - 2026-12-03

### Added

- New, read, unread and deleted notifications are published to the user's live stream (nexus-realtime topic `notifications:<user>`), so the bell in every open tab updates at once; the old per-service stream stays for one more release

### Changed

- Every outbound delivery call (Mailgun, ntfy, Web Push, Discord, photo fetches from nexus-files) gives up after 10 seconds, so a channel that never answers can't hold up other notifications
- A failed queued send is retried after 30 seconds instead of at once, and a redelivered send no longer notifies recipients it already reached
- Web Push counts as sent when any of the user's devices accepted it; one failing device no longer fails the delivery
- The nightly purge of expired notifications deletes in chunks of 1,000
- **Breaking:** `recipientUserIds` takes at most 100 users (`400` over HTTP, parked on the queue); duplicate ids are notified once
- The expiry purge, the per-channel rate limit and the user cleanup use indexes instead of scanning all notifications; three redundant indexes are dropped
- Container memory limit lowered from 256 to 192 MiB, with the V8 heap capped at 144 MiB (`NODE_OPTIONS`), and the connection pool set explicitly (`connection_limit=3`, `pool_timeout=10` in the `DATABASE_URL` of `.env.example`) so it no longer depends on the host's CPU count

### Fixed

- Push subscriptions the push service reports as gone (404/410) are deleted instead of being retried forever
- Web Push failure logs name the subscription id instead of the endpoint URL

## [1.6.0] - 2026-12-02

### Changed

- Broker messages are handled once: a consumer's database changes and the record that it handled the message commit in one transaction, and at most two are handled at a time
- Releases are built once in CI and deployed by image digest: the VPS no longer builds, the migration runs before the swap, and a failed smoke test rolls back to the previous release (also by hand with the Rollback workflow)

## [1.5.1] - 2026-12-01

### Security

- Updated body-parser, multer and @nestjs/platform-express to fix denial-of-service advisories

## [1.5.0] - 2026-10-18

### Added

- Published under the Apache License 2.0, with NOTICE, SECURITY.md, CONTRIBUTING.md, a README and this changelog

### Changed

- Calls to other services use Keycloak service-account tokens with one audience per target, instead of a shared HMAC secret
- NestJS 11 on Express 5
- The container runs as a non-root user with tini, a healthcheck and no capabilities; migrations run once as a one-off container, not on start
- Joins `nexus-edge` and its own backend network instead of the flat `nexus-net`
- CI runs the shared workflows from nexus-packages, with a blocking dependency audit

### Fixed

- The notification list is bounded (limit at most 100, page at most 1000)

### Security

- Every user request is authenticated by verifying the Keycloak access token Traefik passes on (`X-Auth-Request-Access-Token`) against the realm's keys, instead of trusting the forwarded headers
- Web Push and Discord webhook requests connect only to the public address that was checked, so a host can't switch to an internal address between the check and the request (DNS rebinding); webhook calls are https only and never follow a redirect

## [1.4.1] - 2026-10-09

### Added

- Refuse Web Push endpoints that aren't public

## [1.4.0] - 2026-10-08

### Added

- RFC 9457 Problem Details for every error

### Changed

- Lint, format and tsconfig from the shared preset

## [1.3.0] - 2026-10-06

### Added

- Click URL for browser notifications
- Action buttons on ntfy pushes, never stored

### Changed

- Nexus-mcp may send notifications

## [1.2.0] - 2026-10-01

### Added

- Consume notifications.send from RabbitMQ
- Clean up a deleted user's data on user.user.deleted

## [1.1.4] - 2026-09-30

### Added

- Drop nexus-plants from ALLOWED_CALLERS example
- Drop nexus-devices from ALLOWED_CALLERS example
- Stop resolving the role hierarchy from retired nexus-auth

## [1.1.3] - 2026-09-29

### Added

- Allow nexus-realtime to send notifications

### Changed

- Allow nexus-vacations as a delegation caller
- Use @janikgeist/nexus-authz

## [1.1.2] - 2026-07-09

### Added

- Allow nexus-todos as a delegation caller
- Add ntfy phone push notification channel

## [1.1.1] - 2026-06-14

### Added

- Expose OpenAPI spec via @nestjs/swagger

## [1.1.0] - 2026-06-12

### Added

- Read OAuth2 Proxy forward-auth identity headers

### Changed

- Run prettier format check on PRs

## [1.0.3] - 2026-04-28

### Added

- Attach plant photo to Discord and email dry alerts

## [1.0.2] - 2026-04-26

### Fixed

- Resolve typecheck and test failures

## [1.0.1] - 2026-04-26

### Fixed

- Resolve CI lint failures

## [1.0.0] - 2026-04-26

### Added

- Initial release

[Unreleased]: https://github.com/JanikGeist/nexus-notifications/compare/v1.7.3...HEAD
[1.7.3]: https://github.com/JanikGeist/nexus-notifications/compare/v1.7.2...v1.7.3
[1.7.2]: https://github.com/JanikGeist/nexus-notifications/compare/v1.7.1...v1.7.2
[1.7.1]: https://github.com/JanikGeist/nexus-notifications/compare/v1.7.0...v1.7.1
[1.7.0]: https://github.com/JanikGeist/nexus-notifications/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/JanikGeist/nexus-notifications/compare/v1.5.1...v1.6.0
[1.5.1]: https://github.com/JanikGeist/nexus-notifications/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/JanikGeist/nexus-notifications/compare/v1.4.1...v1.5.0
[1.4.1]: https://github.com/JanikGeist/nexus-notifications/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/JanikGeist/nexus-notifications/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/JanikGeist/nexus-notifications/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/JanikGeist/nexus-notifications/compare/v1.1.4...v1.2.0
[1.1.4]: https://github.com/JanikGeist/nexus-notifications/compare/v1.1.3...v1.1.4
[1.1.3]: https://github.com/JanikGeist/nexus-notifications/compare/v1.1.2...v1.1.3
[1.1.2]: https://github.com/JanikGeist/nexus-notifications/compare/v1.1.1...v1.1.2
[1.1.1]: https://github.com/JanikGeist/nexus-notifications/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/JanikGeist/nexus-notifications/compare/v1.0.3...v1.1.0
[1.0.3]: https://github.com/JanikGeist/nexus-notifications/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/JanikGeist/nexus-notifications/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/JanikGeist/nexus-notifications/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/JanikGeist/nexus-notifications/releases/tag/v1.0.0
