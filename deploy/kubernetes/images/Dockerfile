# syntax=docker/dockerfile:1
# Multi-platform index. The final installs must run on TARGETPLATFORM for better-sqlite3.
ARG NODE_IMAGE=node:22-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS manifests
WORKDIR /source
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@9.15.9
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY platform/services/shared/package.json platform/services/shared/
COPY platform/services/mod-source-modrinth/package.json platform/services/mod-source-modrinth/
COPY platform/services/mcctl-api/package.json platform/services/mcctl-api/
COPY platform/services/mcctl-console/package.json platform/services/mcctl-console/

FROM manifests AS common
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY platform/services/shared/ platform/services/shared/
RUN pnpm --filter @minecraft-docker/shared build

FROM common AS api-build
COPY platform/services/mod-source-modrinth/ platform/services/mod-source-modrinth/
COPY platform/services/mcctl-api/ platform/services/mcctl-api/
RUN pnpm --filter @minecraft-docker/mod-source-modrinth build && \
    pnpm --filter @minecraft-docker/mcctl-api build

FROM common AS console-build
COPY platform/services/mcctl-console/ platform/services/mcctl-console/
WORKDIR /source/platform/services/mcctl-console
RUN pnpm build && \
    cp "$(find .next/standalone -path '*/node_modules' -prune -o -name server.js -print -quit)" server.js && \
    rm -rf .next/cache .next/standalone

# Keep the workspace symlinks intact. Only the dependency manifests invalidate these layers.
FROM ${NODE_IMAGE} AS runtime-dependencies
WORKDIR /source
COPY --from=manifests /usr/local/lib/node_modules/pnpm /opt/pnpm
COPY --from=manifests /source/ ./

FROM runtime-dependencies AS api-dependencies
RUN node /opt/pnpm/bin/pnpm.cjs --filter @minecraft-docker/mcctl-api... install --prod --frozen-lockfile

FROM runtime-dependencies AS console-dependencies
RUN node /opt/pnpm/bin/pnpm.cjs --filter @minecraft-docker/mcctl-console... install --prod --frozen-lockfile

FROM eclipse-temurin:25-jre@sha256:daac5882d913911e9e6a8636545b89fa774963a97a2f18f57825d288246ff15a AS bluemap

# Pinned BlueMap CLI release. Bump both values together; verify the checksum
# against the GitHub release asset before changing.
ARG BLUEMAP_VERSION=5.22
ARG BLUEMAP_SHA256=a2289d649f6a83e04cf222abcd3d4f2df4e32e61147015f921c05066f63eefb7

ADD "https://github.com/BlueMap-Minecraft/BlueMap/releases/download/v${BLUEMAP_VERSION}/bluemap-${BLUEMAP_VERSION}-cli.jar" \
    /opt/bluemap/bluemap-cli.jar
# Make the dir traversable and the jar world-readable so the image can run as a
# non-root host user (--user $(id -u):$(id -g)).
RUN echo "${BLUEMAP_SHA256}  /opt/bluemap/bluemap-cli.jar" | sha256sum -c - \
    && chmod 755 /opt/bluemap \
    && chmod 644 /opt/bluemap/bluemap-cli.jar

FROM ${NODE_IMAGE} AS api
COPY --from=bluemap /opt/java/openjdk/ /opt/java/openjdk/
COPY --from=bluemap /opt/bluemap/ /opt/bluemap/
ENV PATH="/opt/java/openjdk/bin:${PATH}"
WORKDIR /source/platform/services/mcctl-api
COPY --from=api-dependencies /source/ /source/
COPY --from=api-build /source/platform/services/shared/dist/ ../shared/dist/
COPY --from=api-build /source/platform/services/mod-source-modrinth/dist/ ../mod-source-modrinth/dist/
COPY --from=api-build /source/platform/services/mcctl-api/dist/ dist/
ENV NODE_ENV=production HOST=0.0.0.0 PORT=5001
USER 1000:1000
EXPOSE 5001
CMD ["node","dist/index.js"]

FROM ${NODE_IMAGE} AS console
WORKDIR /source/platform/services/mcctl-console
# SWC is needed during next build only. Exclude both glibc and musl binaries.
COPY --from=console-dependencies --exclude=node_modules/.pnpm/@next+swc-* /source/ /source/
COPY --from=console-build /source/platform/services/shared/dist/ ../shared/dist/
COPY --from=console-build /source/platform/services/mcctl-console/bin/ bin/
COPY --from=console-build /source/platform/services/mcctl-console/public/ public/
COPY --from=console-build /source/platform/services/mcctl-console/.next/ .next/
COPY --from=console-build /source/platform/services/mcctl-console/server.js ./
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=5000
USER 1000:1000
EXPOSE 5000
CMD ["node","server.js"]
