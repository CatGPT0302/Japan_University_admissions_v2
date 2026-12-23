# Build from the repository root: docker build -f v3/Dockerfile -t admissions .
FROM node:22-slim AS web
WORKDIR /web
COPY v3/web/package.json v3/web/package-lock.json ./
RUN npm ci
COPY v3/web ./
# Drafts must never end up in the public files.
RUN rm -f public/preview.json public/review.json && npm run build

FROM python:3.12-slim
WORKDIR /app
COPY v3/requirements.txt v3/requirements.txt
RUN pip install --no-cache-dir -r v3/requirements.txt
COPY v3 v3
RUN rm -rf v3/web v3/local
COPY --from=web /web/dist v3/web/dist
RUN useradd -m app && mkdir /data && chown app /data
USER app
ENV V3_LOCAL=/data HOST=0.0.0.0 PORT=8000 PYTHONUNBUFFERED=1
VOLUME /data
EXPOSE 8000
CMD ["python", "-m", "v3.server"]
