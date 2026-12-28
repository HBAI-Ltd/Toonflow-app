FROM oven/bun:1.4.5 AS whisper
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl cmake g++ make
WORKDIR /whisper
COPY apps/server/scripts/buildWhisper.ts /buildWhisper.ts
RUN bun /buildWhisper.ts /whisper

# Vite 和多租户模块只产出通用资源，跨架构构建时避免在 QEMU 下运行打包器。
FROM --platform=$BUILDPLATFORM oven/bun:1.4.5 AS assets
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile
RUN bun apps/server/scripts/buildStandalone.ts --assets-only

# 服务端会复制原生依赖，必须使用目标平台的安装结果。
FROM oven/bun:1.4.5 AS builder
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile
COPY --from=assets /app/build ./build
RUN bun apps/server/scripts/build.ts \
    && cp -R "$(bun apps/server/scripts/stageModules.ts)" /app/delivery

FROM oven/bun:1.4.5

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates ffmpeg fonts-noto-cjk \
    && rm -rf /var/lib/apt/lists/*

COPY --from=whisper /whisper/build/bin/whisper-cli /usr/local/bin/whisper-cli
COPY --from=whisper /whisper/LICENSE /usr/local/share/doc/whisper.cpp/LICENSE
COPY --from=builder /app/build/server ./build/server
COPY --from=builder /app/build/web ./build/web
COPY --from=builder /app/build/mcp ./build/mcp
COPY --from=builder /app/build/nodes ./build/nodes
COPY --from=builder /app/build/tools ./build/tools
COPY --from=builder /app/build/ext ./build/ext
COPY --from=builder /app/build/panel ./build/panel
COPY --from=builder /app/build/skills ./build/skills
COPY --from=builder /app/delivery ./build/multiTenant

RUN mkdir -p data/workspaces/myProject \
    && chmod -R a+rX build/multiTenant \
    && chown -R bun:bun data

ENV NODE_ENV=production
ENV TOONFLOW_DATA_DIR=/app/data

USER bun
EXPOSE 3000

CMD ["bun", "build/server/index.js"]
