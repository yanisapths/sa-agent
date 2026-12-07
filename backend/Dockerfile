FROM oven/bun:1-slim
# python3 runs scripts/testcase-extractor.py and scripts/write_files.py.
RUN apt-get update && apt-get install -y --no-install-recommends python3 ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json bun.lockb* bun.lock* ./
RUN bun install --frozen-lockfile --production
COPY . .
ENV NODE_ENV=production HOST=0.0.0.0
# Cloud Run injects PORT (8080); config.ts reads it.
CMD ["bun", "run", "express.ts"]
