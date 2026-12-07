.PHONY: help dev build lint type-check test-unit test-smoke storybook notion-sync notion-seed content-build

help:
	@echo "Available commands for aquila-blog:"
	@echo "  make dev           - Start Next.js development server"
	@echo "  make build         - Build static GitHub Pages export (out/)"
	@echo "  make lint          - Run Next.js linting"
	@echo "  make type-check    - Run TypeScript type checking"
	@echo "  make test-unit     - Run Playwright unit tests"
	@echo "  make test-smoke    - Run Playwright smoke E2E tests"
	@echo "  make storybook     - Start Storybook dev server"
	@echo "  make notion-sync   - Sync Published posts and profile from Notion into content/"
	@echo "  make notion-seed   - Seed Notion database from local content/posts/ snapshot"
	@echo "  make content-build - Generate sitemap, robots, RSS, JSON Feed, llms, search chunks, OG PNG, and Mermaid cache"

dev:
	yarn dev

build:
	yarn build

lint:
	yarn lint

type-check:
	yarn type-check

test-unit:
	yarn test:unit

test-smoke:
	yarn test:e2e:smoke

storybook:
	yarn storybook

notion-sync:
	yarn notion:sync

notion-seed:
	yarn notion:seed

content-build:
	yarn content:build
