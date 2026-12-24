# Oracle Always Free production deployment — The Apex Voyager India

## Purpose and status

This runbook self-hosts the existing Next.js 16 / Node.js 24 application on one Oracle Cloud Infrastructure (OCI) Ampere A1 VM. MongoDB Atlas remains the production database. It does not create a paid load balancer, container registry, managed database, paid scheduler, or external build service.

The repository changes only prepare the application for self-hosting. They do not create an OCI account/VM, transfer environment secrets, open OCI network rules, change DNS, or move production traffic.

## Zero-cost guardrails

Create resources only in the tenancy's **home region** and only when the OCI Console explicitly shows **Always Free-eligible**.

Target:
- Shape: `VM.Standard.A1.Flex`
- OCPUs: `2` total
- Memory: `12 GB` total
- Image: Ubuntu 24.04 ARM64 (AArch64), marked Always Free-eligible
- Boot volume: default 50 GB; it counts against the 200 GB combined Always Free boot/block volume allowance
- Public IP: one ephemeral public IPv4 for the VM; do not create a load balancer or NAT gateway
- Do not provision additional compute, paid block storage, a paid public load balancer, Container Instances, Autonomous Database, or paid services.
- Do not upgrade the tenancy to Pay As You Go for this deployment.

OCI documents 1,500 OCPU-hours and 9,000 GB-hours per month for A1 on an Always Free tenancy (equivalent to 2 OCPUs and 12 GB when kept running all month), 200 GB combined boot/block volume storage, and 10 TB/month outbound data transfer. Always Free resources are available in the home region and continue after the Free Trial for eligible resources. Outbound transfer beyond the allowance and non-free resources can be charged on a paid tenancy; remain within the Always Free resource labels and limits.

The VM can be reclaimed as idle if, over a 7-day period, CPU (95th percentile) and network use are each below 20%, and memory use is below 20% for A1. This is an OCI policy risk; do not rely on artificial traffic or processes to evade it. Review actual usage periodically.

## 1. Create the VM in OCI Console

1. Open **Compute → Instances → Create instance** in the tenancy's home region.
2. Name it `theapexvoyager-prod`.
3. Select the Ubuntu 24.04 ARM64 image and confirm the image/shape is labelled **Always Free-eligible**.
4. Select `VM.Standard.A1.Flex`, set **2 OCPUs** and **12 GB memory**. Check the estimated cost before creating; it must show zero for the selected eligible resources.
5. Keep the default 50 GB boot volume. Do not add block volumes.
6. In networking, use a public subnet and assign one ephemeral public IPv4 address. Do not add a load balancer or NAT gateway.
7. Add your SSH public key. Do not upload or share your private SSH key.
8. Create the instance only after the Summary shows the intended Always Free resources and no paid line items.

If OCI reports out of host capacity, do not switch to a paid shape or upgrade. Try another availability domain within the home region if available, or retry later.

## 2. OCI network ingress

In the VM's subnet security list or attached Network Security Group, add only these TCP ingress rules:
- Port 22 (SSH): source should be your current public IP with `/32`, not `0.0.0.0/0`, where practical.
- Port 80 (HTTP): `0.0.0.0/0` and `::/0` if IPv6 is configured.
- Port 443 (HTTPS): `0.0.0.0/0` and `::/0` if IPv6 is configured.

Do not expose application port 3000 to the public internet. The app listens on loopback and Nginx proxies 80/443 to it.

## 3. Bootstrap the Ubuntu VM

Connect using the VM's public IPv4 and the Ubuntu image's default user (usually `ubuntu`):

```bash
ssh -i /path/to/private-key ubuntu@YOUR_VM_PUBLIC_IP
```

Clone the public repository and install the OS/runtime prerequisites:

```bash
sudo apt-get update
sudo apt-get install -y git
git clone https://github.com/gittuthakur/theapexvoyager.git
cd theapexvoyager
sudo bash deploy/oracle/bootstrap-ubuntu-arm64.sh
sudo -u apexvoyager git clone https://github.com/gittuthakur/theapexvoyager.git /opt/theapexvoyager/app
```

The bootstrap installs Node.js 24, Nginx, cron, UFW and Certbot, creates the unprivileged `apexvoyager` account, sets Asia/Kolkata time, and allows SSH/HTTP/HTTPS in the host firewall.

## 4. Configure production environment secrets

Create the server-only environment file at `/etc/theapexvoyager/app.env`. It must be readable by the application group and must never be committed to Git:

```bash
sudo nano /etc/theapexvoyager/app.env
sudo chown root:apexvoyager /etc/theapexvoyager/app.env
sudo chmod 0640 /etc/theapexvoyager/app.env
```

Transfer the **existing production** values from the current deployment/secret manager. Do not send credentials in chat, GitHub issues, pull requests or screenshots.

At minimum, production needs:
- `MONGODB_URI`: existing production MongoDB Atlas URI (do not create a new DB or replace it with a test URI).
- `CRON_SECRET`: the same strong random secret used by the existing cron endpoints.
- `NEXT_PUBLIC_SITE_URL=https://www.theapexvoyager.in`
- `NEXT_PUBLIC_WHATSAPP_NUMBER`: public business WhatsApp number.
- Existing admin authentication, SMTP/email, Meta/WhatsApp webhook and Cloud API values, Google Places key, quote secret, Google Ads webhook key and other production variables that are currently enabled/needed.
- Keep feature flags in their current safe state. Do not turn on WhatsApp generative AI, booking creation, Cashfree production, Hotelbeds production or other integrations just because the app has moved hosts.

The file is read as a Node environment file during build and by systemd/cron at runtime. Use one `KEY=value` entry per line; quote values containing spaces or special dotenv syntax. Keep all private values server-side; never prefix secrets with `NEXT_PUBLIC_`.

### MongoDB Atlas network access

Before the app can connect, add the Oracle VM's public IPv4 address as a single `/32` entry in the existing Atlas project's Network Access list. Do not use `0.0.0.0/0` as a shortcut. Leave the current Vercel access entry in place until cutover is verified.

## 5. Install application service, Nginx and cron

From the repository root:

```bash
sudo bash deploy/oracle/install-config.sh
sudo bash deploy/oracle/deploy.sh
```

The deploy script builds the standalone server on the ARM64 VM, copies the public and static assets into the standalone folder, restarts systemd, and checks the local HTTP response.

The app's cron routes are retained and scheduled as follows (Asia/Kolkata):
- WhatsApp follow-up checks: every 30 minutes (POST).
- Stays refresh: daily at 08:30 (GET).
- Lead analysis: daily at 10:00 (GET).
- Agent-team snapshot: daily at 10:30 (GET).

The runner loads `CRON_SECRET` from the protected environment file and does not put the bearer secret in cron command arguments or log response bodies.

## 6. Test on the VM before DNS cutover

Run:

```bash
sudo systemctl status theapexvoyager --no-pager
sudo nginx -t
curl -I http://127.0.0.1:3000/
sudo journalctl -u theapexvoyager -n 100 --no-pager
```

Also test via `http://YOUR_VM_PUBLIC_IP` after allowing port 80. Confirm:
- Home page, destinations, regions, journeys and mobile layout load.
- Existing MongoDB catalogue appears (not empty or test data).
- Admin login, CRM read/write, lead enquiry capture and booking enquiry paths work.
- Meta/WhatsApp webhook signature verification works against the production hostname after cutover.
- Google Ads conversion event and Meta lead ingestion are checked.
- Cron endpoints reject requests without the bearer secret; follow-up runs do not duplicate messages.
- Email, image proxy and external provider feature gates behave as expected.

Do not switch DNS until the site and business-critical write flows have passed these tests.

## 7. Add HTTPS after DNS points to the VM

At the domain DNS provider, create/update:
- Apex/root `@`: A record → the VM's public IPv4.
- `www`: A record → the same VM public IPv4.

Lower TTL to 300 seconds if supported. Remove/replace the existing Vercel A/CNAME records only at the approved cutover. Once both names resolve to the VM:

```bash
sudo certbot --nginx -d theapexvoyager.in -d www.theapexvoyager.in --redirect
```

Certbot uses Let's Encrypt. Verify HTTPS and renewals:

```bash
sudo certbot renew --dry-run
```

Keep the old Vercel DNS values and project available for rollback until the new production site is confirmed.

## 8. Routine deployment and rollback

After a future code change is merged to `main`:

```bash
cd /opt/theapexvoyager/app
sudo bash deploy/oracle/deploy.sh
```

To inspect logs:

```bash
sudo journalctl -u theapexvoyager -f
sudo tail -f /var/log/theapexvoyager-cron.log
```

For rollback, check out the last known-good Git commit in `/opt/theapexvoyager/app`, rebuild with the same environment file, and restart the service. For DNS rollback, restore the saved Vercel A/CNAME records.

## What is not automatic

This runbook is intentionally explicit about steps that require the owner:
- Accepting Oracle terms and creating the Always Free instance.
- Keeping the private SSH key private and connecting to the VM.
- Supplying existing production secrets and approving Atlas IP access.
- Approving the domain DNS cutover.

No payment method is used by these scripts. Do not select Pay As You Go or create resources that are not visibly Always Free-eligible.
