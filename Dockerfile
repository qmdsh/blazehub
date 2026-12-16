# 构建阶段
FROM golang:1.24-alpine AS builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -o /out/blazehub-server ./cmd/server

# 运行阶段
FROM alpine:3.20
RUN apk add --no-cache ca-certificates tzdata && mkdir -p /app/web /app/data/artifacts /app/data/media
WORKDIR /app
COPY --from=builder /out/blazehub-server ./blazehub-server
COPY web ./web
# 镜像内置脱敏后的示例配置；数据库地址/密码等由 docker-compose 通过 BLAZEHUB_* 环境变量覆盖
COPY config.example.json ./config.json
EXPOSE 8787
ENV BLAZEHUB_LISTEN=0.0.0.0 \
    BLAZEHUB_PORT=8787 \
    BLAZEHUB_DATA_DIR=/app/data
CMD ["./blazehub-server", "-config", "/app/config.json"]
