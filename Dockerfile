FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY ml-service/requirements.txt ml-service/requirements.txt
RUN python3 -m venv /opt/venv \
 && /opt/venv/bin/pip install --no-cache-dir -r ml-service/requirements.txt

COPY backend/package.json backend/package.json
RUN cd backend && npm install --omit=dev --no-fund --no-audit

COPY . .

ENV PORT=7860 \
    ML_URL=http://127.0.0.1:8000
EXPOSE 7860

CMD ["sh", "-c", "cd /app/ml-service && /opt/venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000 & cd /app/backend && exec node sniffy-mongo.js"]
