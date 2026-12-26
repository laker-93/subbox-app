# --- Builder stage
FROM node:23-alpine AS builder
WORKDIR /app

# Copy package.json first to cache node_modules
COPY package.json pnpm-lock.yaml .
# pnpm applies these during install (package.json pnpm.patchedDependencies), so they
# must be here before it: better-sqlite3-multiple-ciphers' binding.gyp patch (#367).
COPY patches ./patches

RUN npm install -g pnpm@10.32.1

RUN pnpm install --ignore-scripts

# Copy code and build with cached modules
COPY . .
ARG BUILD_MODE=production

# Password for the public `demo` trial account, baked into the bundle at build time
# so the landing page can offer a one-click demo. Kept out of the repo's env files
# because this repo is public; supplied from a repository secret instead. Left empty,
# the demo button simply doesn't render. Only the built assets are copied into the
# final stage, so this never reaches the runtime image's environment.
ARG VITE_DEMO_PASSWORD=""
ENV VITE_DEMO_PASSWORD=$VITE_DEMO_PASSWORD

# The Beat This! model the web player finds an upload's beats with (~83 MB, checked against its
# hash; already there if models/ came with the context). The build stops if it can't be had, so a
# release never quietly ships without it.
RUN node scripts/beats/fetch-model.mjs

# Node's own heap limit on a machine with 8 GB is ~2 GB, and this build needs more.
RUN export NODE_OPTIONS=--max-old-space-size=4096; \
    if [ "$BUILD_MODE" = "production" ]; then \
      pnpm run build:web; \
    else \
      pnpm run build:web:${BUILD_MODE}; \
    fi

# Compressed once here, not by nginx on every request (gzip_static in ng.conf.template): the two
# wasm files the beats use are ~61 MB, ~17 MB compressed.
RUN gzip -k -9 out/web/assets/*.wasm

# --- Production stage
FROM nginxinc/nginx-unprivileged:alpine-slim

COPY --chown=nginx:nginx --from=builder /app/out/web /usr/share/nginx/html

# Serving the bundle to a browser conveys the program under the GPL-3.0, so the
# licence text and the §5(a) modification record have to be served with it. The
# web build emits both into out/web already (scripts/vite-plugin-licence-files.ts);
# copying them again here keeps the published image correct even if that build
# step is ever changed or dropped.
COPY --chown=nginx:nginx LICENSE NOTICE /usr/share/nginx/html/

COPY --chown=nginx:nginx ./settings.js.template /etc/nginx/templates/settings.js.template
COPY --chown=nginx:nginx ng.conf.template /etc/nginx/templates/default.conf.template

ENV SERVER_LOCK=false SERVER_NAME="" SERVER_TYPE="" SERVER_URL="" REMOTE_URL=""
ENV LEGACY_AUTHENTICATION="" ANALYTICS_DISABLED="" PUBLIC_PATH="/"

EXPOSE 9180
CMD ["nginx", "-g", "daemon off;"]
