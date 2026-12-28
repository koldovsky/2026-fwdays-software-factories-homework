# Egress proxy for the sandbox: the only way out of the internal network that agent containers run on.
# It allows HTTPS (CONNECT to port 443) to the domains in /etc/squid/allowlist/allowlist.txt and denies
# everything else. The orchestrator mounts that folder read-only and records the allowlist hash on every run.
FROM debian:bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends squid \
 && rm -rf /var/lib/apt/lists/*

COPY squid.conf /etc/squid/squid.conf

# Squid runs as the unprivileged proxy user from the start, so the container needs no capabilities.
USER proxy
EXPOSE 3128
ENTRYPOINT ["squid", "-N", "-f", "/etc/squid/squid.conf"]
