# Audiveris 5.11.0 (open-source sheet music reader) behind a small job server.
# Everything is downloaded from the official GitHub sources and checked against pinned SHA-256 hashes,
# so the image can only ever contain these exact files.
FROM ubuntu:24.04

ARG AUDIVERIS_VERSION=5.11.0
ARG AUDIVERIS_SHA256=f20113aaa33b3149ec8d6a09b2a7963360e65fafd92d69389987a85bbc3ec7a3
ARG TESSDATA_COMMIT=ced78752cc61322fb554c280d13360b35b8684e4
ARG TESSDATA_SHA256=daa0c97d651c19fba3b25e81317cd697e9908c8208090c94c3905381c23fc047

ENV DEBIAN_FRONTEND=noninteractive

# Runtime libraries Audiveris lists as dependencies (minus desktop integration), Python for the job server,
# and fonts so Java can render text when it reads lyrics.
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl python3 fontconfig fonts-dejavu-core \
      libasound2t64 libbsd0 libmd0 libx11-6 libxau6 libxcb1 libxdmcp6 libxext6 libxi6 libxrender1 libxtst6 zlib1g \
 && curl -fsSL -o /tmp/audiveris.deb \
      "https://github.com/Audiveris/audiveris/releases/download/${AUDIVERIS_VERSION}/Audiveris-${AUDIVERIS_VERSION}-ubuntu24.04-x86_64.deb" \
 && echo "${AUDIVERIS_SHA256}  /tmp/audiveris.deb" | sha256sum -c - \
 && dpkg-deb -x /tmp/audiveris.deb / \
 && mkdir -p /opt/tessdata \
 && curl -fsSL -o /opt/tessdata/eng.traineddata \
      "https://raw.githubusercontent.com/tesseract-ocr/tessdata/${TESSDATA_COMMIT}/eng.traineddata" \
 && echo "${TESSDATA_SHA256}  /opt/tessdata/eng.traineddata" | sha256sum -c - \
 && sed -i 's/^java-options=-Xmx8G$/java-options=-Xmx3G/' /opt/audiveris/lib/app/Audiveris.cfg \
 && grep -qx 'java-options=-Xmx3G' /opt/audiveris/lib/app/Audiveris.cfg \
 && apt-get purge -y curl && apt-get autoremove -y \
 && rm -rf /var/lib/apt/lists/* /tmp/audiveris.deb

# sun.java2d.uiScale: at startup Audiveris asks GTK for the screen's HiDPI scale unless a scale is already set,
# and there is no GTK (or screen) here, so without it Java stops with "Unable to load library 'gtk-3'".
ENV TESSDATA_PREFIX=/opt/tessdata \
    JAVA_TOOL_OPTIONS="-Djava.awt.headless=true -Dsun.java2d.uiScale=1" \
    AUDIVERIS=/opt/audiveris/bin/Audiveris \
    WORKDIR=/work \
    PORT=8080

COPY container/server.py /app/server.py
RUN useradd --create-home converter && mkdir -p /work && chown converter /work
USER converter
EXPOSE 8080
CMD ["python3", "-u", "/app/server.py"]
