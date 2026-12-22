# Deploying to a VPS with Docker and Caddy

This runs the app as one Docker container with a persistent volume, behind Caddy, which handles HTTPS automatically.

## Constraints to know first

- **Run exactly one instance.** The database is a single SQLite file, and login rate limiting and lockout are kept in memory. Do not scale to several containers or servers.
- **The data volume is the only copy of your data.** Back it up off the server (step 6).
- **Cloudflare Workers/Pages cannot host this app.** Use Cloudflare for DNS only, or as a proxy in front of the VPS.

## 1. Prepare the server

Any Linux VPS with 1 GB RAM or more works (Ubuntu 24.04 LTS assumed).

The database holds personal data (national ID numbers, phone numbers, field photos) in plain SQLite. Encrypt the disk it lives on: pick a provider that encrypts volumes at rest, or put `/var/lib/docker` on a LUKS-encrypted volume. Restrict SSH to key-based logins.

```bash
# install Docker Engine + compose plugin: https://docs.docker.com/engine/install/ubuntu/
sudo ufw allow OpenSSH && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw enable
```

Point a DNS `A` record (for example `volunteers.example.sa`) at the server's IP. In Cloudflare, keep the record **DNS only (grey cloud)** for the first deployment. See "Using Cloudflare proxy" below before turning the proxy on.

## 2. Get the code

```bash
git clone https://gitlab.com/jalal.tr/volunteer-management.git /opt/volunteers
cd /opt/volunteers
```

The repo is private, so use a deploy key or a fine-grained token with read-only access.

## 3. Configure

Create `/opt/volunteers/.env` (never commit it; `chmod 600 .env`):

```bash
BOOTSTRAP_ADMIN_USERNAME=<your admin username>
BOOTSTRAP_ADMIN_PASSWORD=<12+ chars, upper+lower+digit+symbol>
TRUST_PROXY=1
SEED_DEMO_DATA=false
```

Wrap the password in double quotes if it contains `#`: an unquoted `#` starts a comment in `.env`, so the rest of the password would be cut off.

The server refuses to start if either bootstrap value contains `CHANGE_ME`. The admin must change the password on first login.

**`SEED_DEMO_DATA=false` must be set before the first start.** Otherwise the server fills an empty database with demo data (fake opportunities, volunteers, hours and closing reports). That data is not removed afterwards. If a fresh install was started without it, delete the volume (`docker compose down -v`, only before any real data exists) and start again.

Create `/opt/volunteers/Caddyfile`:

```
volunteers.example.sa {
    encode zstd gzip
    reverse_proxy app:3000
}
```

Caddy sends the original `Host` and the `X-Forwarded-*` headers, which is what `TRUST_PROXY=1` and the origin check expect.

Create `/opt/volunteers/docker-compose.yml`:

```yaml
services:
  app:
    build: .
    restart: unless-stopped
    env_file: .env
    environment:
      TRUST_PROXY: "1"
    volumes:
      - app-data:/app/data
    expose:
      - "3000"

  caddy:
    image: caddy:2
    restart: unless-stopped
    depends_on:
      - app
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy-data:/data
      - caddy-config:/config

volumes:
  app-data:
  caddy-data:
  caddy-config:
```

The app port is not published to the host, so it is reachable only through Caddy.

## 4. Start and verify

```bash
docker compose up -d --build
docker compose ps                      # app should become "healthy"
curl -fsS https://volunteers.example.sa/api/health
docker compose logs app | grep -E "bootstrap|config|backup"
```

Expected: a `[bootstrap] Created initial admin account` line on first start and an automatic backup at startup. There must be **no** `[config] Proxy headers ... TRUST_PROXY is not set` warning.

Log in as the bootstrap admin and change the password. The opportunities list should be empty; if you see sample opportunities, demo data was seeded (see the `SEED_DEMO_DATA` note above).

## 5. After the first login

Remove `BOOTSTRAP_ADMIN_USERNAME` and `BOOTSTRAP_ADMIN_PASSWORD` from `.env`, then run `docker compose up -d`. They are ignored once a user exists, and this keeps the initial password off disk. Keep `SEED_DEMO_DATA=false`.

## 6. Backups (do not skip)

The app writes a consistent backup every 24 hours into the volume, keeping 14. These are on the **same disk**, so copy them off the server and encrypt them, because they contain personal data.

Example daily job with `rclone` (configure a remote first with `rclone config`) and `age` encryption:

```bash
# /etc/cron.daily/volunteers-backup  (chmod +x)
#!/bin/sh
set -e
SRC=$(docker volume inspect opt_app-data -f '{{ .Mountpoint }}')/backups
LATEST=$(ls -1t "$SRC"/registry-*.db | head -1)
age -r <your-age-public-key> -o /tmp/registry-latest.db.age "$LATEST"
rclone copyto /tmp/registry-latest.db.age remote:volunteers-backups/registry-$(date +%F).db.age
rm /tmp/registry-latest.db.age
```

The volume name is `<project folder>_app-data`. Confirm it with `docker volume ls`. Keep the age private key somewhere other than this server.

## 7. Rehearse a restore

Do this once on a test machine before going live.

```bash
docker compose stop app
# replace the contents of the volume's registry.db* files with the decrypted backup
docker compose up -d app
```

Then check `/api/health`, log in, and confirm the data. Details are in the README's restore section.

## 8. Monitoring

The container healthcheck only restarts the app; nobody is told. Add an external uptime monitor (UptimeRobot, Better Stack, Healthchecks.io or your own) that requests `https://volunteers.example.sa/api/health` every few minutes and alerts by email or SMS. `/api/health` also fails when the database is unreachable.

Also watch free disk space on the server: backups and the database share the volume, and SQLite stops writing when the disk is full.

## 9. Updating

```bash
cd /opt/volunteers && git pull && docker compose up -d --build
```

The brief restart is expected. Do the update outside working hours.

## Using Cloudflare proxy (optional)

If you turn on the orange cloud, requests pass through two proxies (Cloudflare, then Caddy). Then:

- Set the SSL/TLS mode to **Full (strict)**.
- Set `TRUST_PROXY=2` in `.env` and in `docker-compose.yml`.
- Allow only Cloudflare IP ranges on ports 80/443 in the firewall. Otherwise anyone can reach the server directly and send fake `X-Forwarded-For` headers, which defeats the login rate limit.

If you are unsure, stay on DNS only.

## Checklist before go-live

- [ ] `https://…/api/health` returns OK and the container is healthy
- [ ] No `TRUST_PROXY is not set` warning in the logs
- [ ] `SEED_DEMO_DATA=false` was set before the first start, and no sample opportunities appear
- [ ] Bootstrap password changed, bootstrap variables removed
- [ ] Off-server encrypted backup ran at least once and a restore was rehearsed
- [ ] Only ports 22, 80 and 443 are open
- [ ] Server disk is encrypted at rest
- [ ] External uptime monitor on `/api/health` sends alerts
- [ ] Privacy and personal-data (PDPL) review done for the volunteer data
