# build.mjs does the building, so that it works without make too. The page is
# bundled into web/dist, which the Go binary embeds, so it comes first.

PREFIX ?= /usr/local

.PHONY: build web server install linux npm npm-publish app app-package test check dev dev-local clean

build:
	node build.mjs

web:
	node build.mjs web

server:
	node build.mjs server

# Copies what `make build` made. It does not build, so running it with sudo
# leaves no root-owned files in the checkout.
install:
	@test -f bin/treeglance || (echo "bin/treeglance is missing, run make build first" >&2; exit 2)
	install -d "$(DESTDIR)$(PREFIX)/bin"
	install -m 0755 bin/treeglance "$(DESTDIR)$(PREFIX)/bin/treeglance"

# The server runs linux/amd64; ship a static binary.
linux: web
	GOOS=linux GOARCH=amd64 CGO_ENABLED=0 node build.mjs server bin/treeglance-linux-amd64

# npm packages for `npx treeglance`: see npm/build.mjs. Publishing is manual.
npm: web
	@test -n "$(VERSION)" || (echo "usage: make npm VERSION=x.y.z" >&2; exit 2)
	node npm/build.mjs $(VERSION)

npm-publish:
	for package in bin/npm/*-*; do npm publish --access public "$$package" || exit 1; done
	npm publish bin/npm/treeglance

# The desktop app, with the page, the program and git inside it: see
# desktop/README.md. `npm ci` in desktop/ comes first; it brings Electron.
app:
	node desktop/scripts/build.mjs

# What people download: a .dmg and a .zip in desktop/out.
app-package:
	node desktop/scripts/build.mjs package

test:
	go test ./...
	node --test 'web/src/**/*.test.ts' 'npm/**/*.test.cjs' 'desktop/src/**/*.test.ts'

# The app's code is checked where Electron is installed, which its types come from.
check:
	gofmt -l . | (! grep .)
	go vet ./...
	npx tsc -p .
	test ! -d desktop/node_modules || npx tsc -p desktop

# Serves assets from disk so `esbuild --watch` output is picked up without rebuilding Go.
dev: web
	npx esbuild web/src/main.ts --bundle --sourcemap --target=es2022 --outfile=web/dist/app.js --watch=forever &
	GITHUB_TOKEN=$$(gh auth token) go run ./cmd/treeglance serve -listen 127.0.0.1:8080 -web-dir web/dist -cache-dir /tmp/treeglance-cache

# The opening page, and whatever is opened from it. -listen keeps it apart from a Tree Glance that is installed.
dev-local: web
	npx esbuild web/src/main.ts --bundle --sourcemap --target=es2022 --outfile=web/dist/app.js --watch=forever &
	go run ./cmd/treeglance home -web-dir web/dist -open=false -listen 127.0.0.1:3752

clean:
	rm -rf bin web/dist/*.js web/dist/*.map web/dist/*.css web/dist/*.html web/dist/*.svg
