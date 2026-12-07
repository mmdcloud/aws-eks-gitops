# Stage 1: Build
FROM golang:1.22-alpine AS builder

WORKDIR /app
COPY main.go .
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-w -s" -o server main.go

# Stage 2: Minimal Distroless Runtime
FROM gcr.io/distroless/static:nonroot

WORKDIR /
COPY --from=builder /app/server /server

USER 65532:65532
EXPOSE 8080

ENTRYPOINT ["/server"]

