.PHONY: install start stop dev build test lint typecheck migrate

install:
	npm install

start:
	docker compose up -d

stop:
	docker compose down

dev:
	npm run start:dev

build:
	npm run build

test:
	npm test

lint:
	npm run lint:check

typecheck:
	npm run typecheck

migrate:
	npm run prisma:migrate
