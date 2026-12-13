.PHONY: help dev build lint format format-check type-check test-scripts test-unit test-smoke verify storybook notion-sync notion-seed content-build hooks clean

help:
	@echo "Available commands for aquila-blog:"
	@echo "  make dev           - Start Next.js development server"
	@echo "  make build         - Build static GitHub Pages export (out/)"
	@echo "  make lint          - Run ESLint across src, scripts, packages, tests, and e2e"
	@echo "  make format        - Format files with Prettier"
	@echo "  make format-check  - Check Prettier formatting"
	@echo "  make type-check    - Run TypeScript type checking"
	@echo "  make test-scripts  - Run repository boundary, security, and script tests"
	@echo "  make test-unit     - Run Playwright unit tests"
	@echo "  make test-smoke    - Run Playwright smoke E2E tests"
	@echo "  make verify        - Run full local/CI verification gate"
	@echo "  make storybook     - Start Storybook dev server"
	@echo "  make notion-sync   - Sync Published posts and profile from Notion into content/"
	@echo "  make notion-seed   - Seed Notion database from local content/posts/ snapshot"
	@echo "  make content-build - Generate sitemap, robots, RSS, JSON Feed, llms, search chunks, OG PNG, and Mermaid cache"
	@echo "  make hooks         - Configure git core.hooksPath to .githooks"
	@echo "  make clean         - Remove build outputs and local sync/OG/Mermaid caches"

dev:
	yarn dev

build:
	yarn build

lint:
	yarn lint

format:
	yarn format

format-check:
	yarn format:check

type-check:
	yarn type-check

test-scripts:
	yarn test:scripts

test-unit:
	yarn test:unit

test-smoke:
	yarn test:e2e:smoke

verify:
	yarn verify

storybook:
	yarn storybook

notion-sync:
	yarn notion:sync

notion-seed:
	yarn notion:seed

content-build:
	yarn content:build

hooks:
	yarn hooks:install

clean:
	rm -rf .next out .cache/notion-sync .cache/og-images-cache.json content/mermaid-svg-cache.json
