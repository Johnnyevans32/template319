# syntax=docker/dockerfile:1

ARG NODE_IMAGE=node:24-alpine

# ---- deps: full dependency tree + generated Prisma client -------------------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
# The postinstall hook runs `prisma generate`, which needs the schema.
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci && npm cache clean --force

# ---- build: compile TypeScript ----------------------------------------------
FROM deps AS build
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build

# ---- migrate: one-shot job that applies Prisma migrations -------------------
# Carries the Prisma CLI (a dev dependency), which the runtime image does not.
FROM deps AS migrate
ENV NODE_ENV=production
USER node
CMD ["npx", "--no-install", "prisma", "migrate", "deploy"]

# ---- prod-deps: runtime dependencies only -----------------------------------
FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
# --ignore-scripts: postinstall would call the Prisma CLI, which is not
# installed here; the generated client comes from the build stage.
# --omit=optional: `prisma` and `typescript` are optional peers of
# @prisma/client ("devOptional" in the lockfile) and are only dropped when
# optional packages are omitted as well; the runtime needs neither.
RUN npm ci --omit=dev --omit=optional --ignore-scripts && npm cache clean --force

# ---- runtime ----------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    PORT=3000
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "--enable-source-maps", "dist/main.js"]
