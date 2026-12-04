# CampusPath API (Python standard library + persistent C++ engine over JSON Lines) for Render / any Docker host.
#
#   docker build -t campuspath-api .
#   docker run --rm -p 8000:8000 -e CORS_ALLOW_ORIGINS=http://localhost:5173 campuspath-api
#
# Stage 1 compiles the engine with its own CMake configuration (C++17, -static; two parallel jobs to stay within the
# memory of small build machines) and runs its tests (unit tests and the real-data checks against data/processed).
# Stage 2 is a slim Python runtime with the static engine binary; backend/server.py starts the engine once
# (engine/build/campuspath_engine --data data/processed --serve) and keeps it running, exactly as in local development.

FROM debian:bookworm-slim AS engine
RUN apt-get update \
 && apt-get install -y --no-install-recommends g++ cmake ninja-build \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY engine/ engine/
COPY data/processed/ data/processed/
RUN cmake -S engine -B engine/build -G Ninja -DCMAKE_BUILD_TYPE=Release \
 && cmake --build engine/build -j 2 \
 && ctest --test-dir engine/build --output-on-failure

FROM python:3.12-slim
# tini: PID 1 that forwards SIGTERM to the server (which then closes the engine) and reaps the engine process
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini \
 && rm -rf /var/lib/apt/lists/*
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOST=0.0.0.0 \
    PORT=8000
WORKDIR /app
COPY backend/ backend/
COPY contracts/ contracts/
COPY data/processed/ data/processed/
COPY --from=engine /src/engine/build/campuspath_engine engine/build/campuspath_engine
RUN useradd --system --no-create-home --uid 10001 campuspath \
 && chown -R campuspath /app
USER campuspath
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/api/health' % os.environ.get('PORT', '8000'), timeout=4)"
ENTRYPOINT ["/usr/bin/tini", "--"]
# HOST and PORT come from the environment (Render sets PORT)
CMD ["python", "backend/server.py"]
