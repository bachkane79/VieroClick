FROM node:22-alpine AS base

# registry.npmjs.org is effectively unreachable from containers on this Docker
# host, while the host itself reaches it fine (5.5MB in 2.1s). Measured from
# inside a container: a 20KB metadata request took 6s, large tarballs never
# completed, and `pnpm install` died after downloading 110 of 521 packages with
# ECONNRESET / "aborted due to timeout". `npm install -g pnpm` alone took 40
# minutes. It is specific to the Cloudflare-fronted npmjs path — deb.debian.org
# pulled 2MB in 13s over the same container network.
#
# npmmirror is a read-only mirror of npmjs and measured 2MB in 2.8s here. This
# does NOT weaken package verification: --frozen-lockfile checks every package
# against the integrity hash already recorded in pnpm-lock.yaml, so a mirror
# serving altered bytes fails the install rather than poisoning the image.
ENV NPM_CONFIG_REGISTRY=https://registry.npmmirror.com \
    NPM_CONFIG_FETCH_RETRIES=5 \
    NPM_CONFIG_FETCH_RETRY_MAXTIMEOUT=120000 \
    NPM_CONFIG_FETCH_TIMEOUT=600000

# Pin the version the repo declares. Installing bare `pnpm` gets the latest,
# which then has to call the registry to verify the `packageManager`-pinned
# 11.6.0 before it will run — one more round-trip that failed the build with
# "Refusing to run pnpm@11.6.0: its signature could not be verified".
RUN npm install -g pnpm@11.6.0

FROM base AS deps
WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/web/package.json ./apps/web/
COPY packages/db/package.json ./packages/db/
COPY packages/types/package.json ./packages/types/
COPY packages/validators/package.json ./packages/validators/
COPY packages/ui/package.json ./packages/ui/
COPY packages/config/package.json ./packages/config/
# --registry passed explicitly: pnpm ignores the NPM_CONFIG_REGISTRY env var set
# in the base stage (npm honours it — `npm install -g pnpm` went from 2376s to
# 5.3s), so without this flag pnpm still fetched all 521 packages from npmjs at
# 10-14s each and died on the last one.
RUN pnpm install --frozen-lockfile --network-concurrency=8 \
      --registry=https://registry.npmmirror.com

FROM base AS builder
WORKDIR /app
# Bring the full installed tree (root + per-package node_modules with pnpm symlinks),
# then overlay the source. node_modules is .dockerignore'd so the source copy won't clobber it.
COPY --from=deps /app ./
COPY . .
ENV NEXT_TELEMETRY_DISABLED 1
# Next.js loads the auth config while collecting page data. Use an ephemeral
# build secret and let Compose supply the real secret when the server starts.
RUN AUTH_SECRET="$(node -p "require('node:crypto').randomBytes(32).toString('hex')")" \
      pnpm --filter @vieroc/web build

FROM base AS runner
WORKDIR /app
ENV NODE_ENV production
ENV NEXT_TELEMETRY_DISABLED 1
COPY --from=builder /app/apps/web/.next/standalone ./
COPY --from=builder /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder /app/apps/web/public ./apps/web/public

EXPOSE 3000
ENV PORT 3000
CMD ["node", "apps/web/server.js"]
