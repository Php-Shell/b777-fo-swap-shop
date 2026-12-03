# Oracle Cloud Always Free backend

This guide runs the existing Docker backend on an Oracle Cloud Always Free VM and keeps Netlify as the public frontend.

> Oracle’s Always Free tier requires an account, email/phone verification, and usually a payment card for identity verification. Free resources are limited to your home region, and Ampere A1 capacity is not always available. Check Oracle’s current Always Free terms before signing up.

## What to create

- **Instance shape:** Ampere A1 Flex
- **Recommended size:** 2 OCPU / 12 GB RAM (stay within the 4 OCPU / 24 GB Always Free allowance)
- **Image:** Ubuntu 24.04 or 22.04, **aarch64/ARM64**
- **Boot volume:** 50 GB (well within the 200 GB Always Free block storage allowance)
- **Public IPv4:** yes
- **Open ports:** 22, 80, 443

The OCR process peaked around 900 MB RSS locally, so the 1 GB AMD micro instances are not a good fit. If Ampere A1 says “out of capacity,” try:
- another availability domain,
- 1 OCPU / 6 GB,
- another home region during signup (home region cannot be changed later).

## 1. Create the Oracle account and VM

1. Sign up at <https://signup.oraclecloud.com/>. Choose the region closest to you as your **home region**.
2. Open the Oracle Cloud Console.
3. **Compute → Instances → Create instance**.
4. Name it `b777-swap-backend`.
5. Image: **Canonical Ubuntu 24.04** for **aarch64** (ARM).
6. Shape: **Ampere → VM.Standard.A1.Flex**, 2 OCPU, 12 GB RAM.
7. Boot volume: 50 GB.
8. Networking: create/select a VCN with a public subnet, and assign a public IPv4 address.
9. Add your SSH public key.
10. Create the instance and note its **public IP address**.

## 2. Open ports 80 and 443

### Oracle VCN security list

**Networking → Virtual Cloud Networks → your VCN → Security Lists → Default Security List**

Add ingress rules for:
- TCP, source `0.0.0.0/0`, destination port `80`
- TCP, source `0.0.0.0/0`, destination port `443`

Keep SSH port 22 restricted to your IP if possible.

### Ubuntu firewall

SSH into the VM and allow the ports:

```sh
sudo apt-get update
sudo apt-get install -y iptables-persistent
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save
```

If your image already uses UFW, also run:

```sh
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
```

## 3. Install Docker

```sh
sudo apt-get update
sudo apt-get install -y ca-certificates curl git
curl -fsSL https://get.docker.com | sudo sh
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
newgrp docker
docker version
```

## 4. Get the private repository onto the VM

Create a read-only GitHub deploy key on the VM:

```sh
ssh-keygen -t ed25519 -C "b777-oracle-vps" -f ~/.ssh/b777_deploy -N ""
cat ~/.ssh/b777_deploy.pub
```

Add that public key at:

**GitHub repo → Settings → Deploy keys → Add deploy key**

Use a read-only key. Then:

```sh
cat >> ~/.ssh/config <<'CONFIG'
Host github.com
  HostName github.com
  User git
  IdentityFile ~/.ssh/b777_deploy
  IdentitiesOnly yes
CONFIG
chmod 600 ~/.ssh/config

git clone git@github.com:Php-Shell/b777-fo-swap-shop.git
cd b777-fo-swap-shop
```

## 5. Configure HTTPS

Use either a domain you own or a free `sslip.io` DNS name based on the VM’s public IP.

Example if the public IP is `140.238.12.34`:

```text
140.238.12.34.sslip.io
```

`sslip.io` resolves that hostname to `140.238.12.34`, and Caddy obtains a Let’s Encrypt certificate automatically. This requires ports 80 and 443 to be reachable.

If using your own domain, create a DNS A record pointing to the public IP.

Copy the environment file:

```sh
cp deploy/oracle/env.example .env
```

Edit `.env`:

```sh
nano .env
```

Set:

- `DOMAIN` — e.g. `140.238.12.34.sslip.io`
- `SESSION_SECRET` — generate with `openssl rand -base64 48`
- `INITIAL_ADMIN_USERNAME`
- `INITIAL_ADMIN_PASSWORD`
- Keep `DEMO_MODE=false`
- Keep `WHATSAPP_ENABLED=false` until authorization/member notice exists

## 6. Start the backend

```sh
docker compose -f deploy/oracle/docker-compose.yml up -d --build
docker compose -f deploy/oracle/docker-compose.yml ps
docker compose -f deploy/oracle/docker-compose.yml logs -f app
```

The first build is large: it installs PaddleOCR/OpenCV, prefetches models, and installs Chromium. On a 2 OCPU ARM VM this can take a while.

Verify:

```sh
curl https://YOUR_DOMAIN/api/health
```

## 7. Connect Netlify

In Netlify:

**Site configuration → Environment variables → Add variable**

```text
BACKEND_URL=https://YOUR_DOMAIN
```

Set it for all deploy contexts with scope `runtime`, then trigger a Netlify deploy.

Open:

<https://b777-fo-swap-shop.netlify.app>

Sign in with the admin credentials from `.env`, change the password under **My roster → My account**, and create invitation codes under **Review & connection → Crew accounts & invitations**.

## Updates

After future pushes to GitHub:

```sh
cd ~/b777-fo-swap-shop
./deploy/oracle/update.sh
```

This pulls `main` and rebuilds/restarts the Docker stack. Netlify continues to auto-deploy the frontend from GitHub.

## Cost

Always Free resources are $0 within Oracle’s limits, subject to eligibility, capacity, and account verification. Extra block storage, reserved public IPs, traffic beyond the allowance, or paid shapes can incur charges. Caddy/Let’s Encrypt and `sslip.io` are free; Netlify remains free.

## Troubleshooting

- **Caddy cannot get a certificate:** check the VCN security list and Ubuntu firewall allow 80/443, and confirm `DOMAIN` resolves to the VM’s public IP.
- **Ampere out of capacity:** try another availability domain or 1 OCPU/6 GB. The AMD 1 GB micro is too small for OCR.
- **Disk permission errors:** the Docker entrypoint runs as root, fixes `/data` ownership, then drops to the `node` user. Check `docker compose ... logs app`.
- **`/api/health` fails:** inspect `docker compose ... logs app` and `worker`.
