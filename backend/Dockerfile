FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends redis-server && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
EXPOSE 8000
# ponytail: Redis lives in the container (cache + run lock only; Postgres on Neon is the source of truth)
CMD redis-server --daemonize yes --save "" && uvicorn main:app --host 0.0.0.0 --port 8000
