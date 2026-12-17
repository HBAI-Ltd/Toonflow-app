FROM oven/bun:1.4.5 AS builder
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile && bun run build:server \
    && cp -R "$(bun apps/server/scripts/stageModules.ts)" /app/delivery

FROM oven/bun:1.4.5

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates ffmpeg \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/build/server ./build/server
COPY --from=builder /app/build/web ./build/web
COPY --from=builder /app/build/mcp ./build/mcp
COPY --from=builder /app/build/nodes ./build/nodes
COPY --from=builder /app/build/tools ./build/tools
COPY --from=builder /app/build/ext ./build/ext
COPY --from=builder /app/build/skills ./build/skills
COPY --from=builder /app/delivery ./build/multiTenant

RUN mkdir -p data/workspaces/myProject \
    && chown -R bun:bun data

ENV NODE_ENV=production
ENV TOONFLOW_DATA_DIR=/app/data

USER bun
EXPOSE 3000

CMD ["bun", "build/server/index.js"]
