# Buddy: the Roborock Buddy Card as a standalone app. Unofficial; not made by or affiliated with Roborock.
FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY server.py buddy_auth.py buddy_notify.py buddy_sched.py ./
COPY web/index.html web/app.js web/roborock-buddy-card.js web/manifest.webmanifest web/sw.js web/offline.html ./web/
COPY web/icons ./web/icons
ENV DATA=/data HOME=/data PORT=8797 BIND=0.0.0.0 PYTHONUNBUFFERED=1
USER 568:568
VOLUME /data
HEALTHCHECK --interval=60s --timeout=10s --start-period=30s --retries=3 \
  CMD python -c "import os,urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:%s/healthz' % os.environ.get('PORT','8797'), timeout=5).status == 200 else 1)"
CMD ["python", "/app/server.py"]
