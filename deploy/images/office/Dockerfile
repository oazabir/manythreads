# syntax=docker/dockerfile:1
# The Office converter (PLAN P41-05, P4-12; docs/deploy.md "Office previews"): LibreOffice without a window, behind a small server (server.py) that turns one
# Word, Excel, PowerPoint or OpenDocument file into PDF. Optional and off by default. It holds no secret and needs no network; the chart gives it no way out.
# Build:  docker build -t manythreads/office:<tag> deploy/images/office      (tools/devbox/deploy.sh does this when office.enabled is true in values-live.yaml)
# Test:   bash deploy/images/office/test.sh  (on the devbox, not in CI; the image is large)
# The base is pinned by digest (python:3.12-slim, multi-arch index; Debian). Licences: NOTICE.
FROM python:3.12-slim@sha256:5e2bdb1b0d542d5039cffb8181c65930093949194a65c365dfb1b0fe13a4fa5b

# Fonts: Liberation (Arial, Times, Courier), Carlito and Caladea (Calibri, Cambria) keep the same widths, so lines break where they do in Office.
# Noto covers the other scripts (core: Arabic, Hebrew, Indic and more; cjk: Chinese, Japanese, Korean).
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui libreoffice-draw-nogui \
      fonts-liberation2 fonts-dejavu-core fonts-crosextra-carlito fonts-crosextra-caladea fonts-noto-core fonts-noto-cjk \
 && rm -rf /var/lib/apt/lists/* /usr/share/doc/* /usr/share/man/*

# uid 1000: the chart runs the pod as 1000 (runAsNonRoot).
RUN useradd --uid 1000 --create-home --shell /usr/sbin/nologin office
WORKDIR /app
COPY server.py registrymodifications.xcu NOTICE /app/
USER office
ENV HOME=/tmp SAL_USE_VCLPLUGIN=svp PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
EXPOSE 8000
CMD ["python", "/app/server.py"]
