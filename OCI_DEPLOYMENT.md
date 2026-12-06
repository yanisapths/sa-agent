# Strictly free deployment

This deployment uses only quota-bounded free resources:

- one OCI **Always Free** Ampere A1 VM for the Bun backend and Caddy;
- Vercel Hobby for the Next.js frontend;
- Supabase Free for authentication, PostgreSQL, and Storage;
- no Chroma, Ollama, managed load balancer, paid domain, or paid fallback.

Free tiers are not an availability guarantee. A provider can pause or reclaim a
resource, and its terms can change. This setup fails closed when a quota is
exhausted; it does not automatically add paid capacity.

## 1. OCI cost guardrails

Choose the home region carefully: Always Free compute can only be created
there, and capacity is not guaranteed. In the OCI Console, create only
resources carrying the **Always Free-eligible** label.

Create one compute instance with:

- Ubuntu ARM64;
- shape `VM.Standard.A1.Flex`;
- no more than the Always Free allowance displayed by the Console (Oracle
  currently documents 2 OCPUs and 12 GB RAM for a Free Tier tenancy);
- a 50 GB boot volume, with no paid performance or extra volumes;
- a public subnet and the instance's ephemeral public IPv4 address.

Do not create a reserved public IP, NAT gateway, load balancer, paid block
volume, managed database, or any trial-only resource. Do not select a shape
merely because promotional credits make its current price appear as zero.

Allow inbound traffic:

- TCP 22 only from your own public IP;
- TCP 80 and 443 from the internet.

The VM also needs outbound HTTPS for package installation and external APIs.
Keep the account within the Console's Always Free limits before promotional
credits expire. Oracle may reclaim idle Always Free instances, so retain
off-VM backups.

## 2. Prepare the ARM64 VM

Connect over SSH and install Docker from Ubuntu's repository:

```bash
sudo apt update
sudo apt install -y docker.io docker-compose-v2 git curl
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
```

Sign out and reconnect so the Docker group applies. Confirm the architecture:

```bash
uname -m
docker version
docker compose version
```

`uname -m` must print `aarch64`.

Clone the repository at the path expected by the systemd unit:

```bash
sudo mkdir -p /opt/sa-agent /opt/sa-agent-workspaces
sudo chown -R "$USER":"$USER" /opt/sa-agent /opt/sa-agent-workspaces
git clone <repository-url> /opt/sa-agent
cd /opt/sa-agent
cp deploy/.env.example deploy/.env
cp backend/.env.example backend/.env
```

The image is built locally on ARM64. Do not add a paid container registry.

## 3. Free hostname and TLS

Take the VM's ephemeral public IP and replace dots with hyphens. For
`203.0.113.10`, use:

```dotenv
BACKEND_DOMAIN=api.203-0-113-10.sslip.io
SA_WORKSPACES_DIR=/opt/sa-agent-workspaces
```

Put those values in `deploy/.env`. `sslip.io` resolves the embedded IP without
an account, and Caddy obtains a public TLS certificate. If the VM is deleted
and recreated, its ephemeral IP and hostname can change; update Vercel,
Supabase redirects, and backend CORS at the same time.

Ports 80 and 443 must be reachable for certificate issuance. Only Caddy is
published; the backend remains private on the Compose network.

## 4. Supabase Free

Create a Free project. In the Supabase SQL editor, run every file in
`backend/sql/`:

```text
allowed-emails.sql
rate-limit.sql
products.sql
products-connections.sql
workspaces.sql
chats.sql
vault.sql
artifacts.sql
```

Create private Storage buckets named `vault` and `artifacts`. The `core`
bucket and HITL sound files are optional. Enable Google Auth, disable auth
providers you do not use, and add:

```text
https://<vercel-project>.vercel.app/login
```

to Supabase's redirect allowlist. Add each invited user's lowercase email to
`public.allowed_emails`.

Set these backend values in `backend/.env`:

```dotenv
PORT=8080
HOST=0.0.0.0
NODE_ENV=production
CORS_ORIGIN=https://<vercel-project>.vercel.app
WORKSPACE_ALLOWED_ROOTS=/workspaces

SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<server-only-service-role-key>
SUPABASE_VAULT_BUCKET=vault
SUPABASE_ARTIFACTS_BUCKET=artifacts

LANGSMITH_TRACING=false
```

Also configure the application's read-only `DATABASE_URL` and a model provider
that you are entitled to use at no charge. Provider inference is outside the
hosting free tiers. Do not configure a paid fallback.

For the vector-free deployment:

- leave all `CHROMA_*` values unset;
- do not configure index collections on a product;
- leave `OLLAMA_*` unset;
- do not run any `ingest:*` command.

`VAULT_DEV_TOKEN` and `VAULT_DEFAULT_USER_ID` must be absent, not merely copied
from local development. Never expose the Supabase service-role key to the
frontend or commit either `.env` file.

## 5. Deploy the backend

From `/opt/sa-agent`:

```bash
chmod +x deploy/deploy.sh deploy/backup.sh
./deploy/deploy.sh
curl "https://${BACKEND_DOMAIN}/health"
```

To pull a later fast-forward update before rebuilding:

```bash
./deploy/deploy.sh --pull
```

Install automatic startup:

```bash
sudo cp deploy/sa-agent.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now sa-agent
sudo systemctl status sa-agent
```

Useful diagnostics:

```bash
docker compose -f deploy/compose.yaml ps
docker compose -f deploy/compose.yaml logs -f --tail=200 backend caddy
```

Run one backend replica only. Active streams, pending HITL approvals, and
LangGraph checkpoints are process-local and are lost on restart.

## 6. Deploy the frontend to Vercel Hobby

Import the Git repository into an individual Vercel Hobby account and set the
Root Directory to `frontend`. Configure:

```dotenv
NEXT_PUBLIC_AGENT_API=https://<backend-hostname>
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key>
```

Deploy, then replace `CORS_ORIGIN` with the exact production `*.vercel.app`
origin and redeploy the backend. Preview URLs are not automatically allowed;
add a preview origin and Supabase redirect explicitly before using that
preview for authenticated testing.

Hobby usage is capped. If a limit is reached, let Vercel pause the affected
feature; do not attach a paid plan or on-demand usage.

## 7. Verification

Check the complete flow:

```bash
curl -fsS "https://${BACKEND_DOMAIN}/health"
curl -i -X OPTIONS "https://${BACKEND_DOMAIN}/chat" \
  -H "Origin: https://<vercel-project>.vercel.app" \
  -H "Access-Control-Request-Method: POST"
curl -N --http2 "https://${BACKEND_DOMAIN}/chat"
```

The authenticated chat request should stream immediately and emit an SSE
comment at least every 20 seconds while work is quiet. In the browser, verify
Google sign-in, a chat turn, vault upload, artifact retrieval, and a workspace
under `/workspaces`.

Reboot the VM and confirm:

```bash
sudo reboot
# reconnect
docker compose -f /opt/sa-agent/deploy/compose.yaml ps
curl -fsS "https://${BACKEND_DOMAIN}/health"
```

Finally inspect all three provider consoles. OCI resources must show Always
Free eligibility, Vercel must remain Hobby, and Supabase must remain Free.

## 8. Backup and recovery

Create a consistent backend state/workspace archive:

```bash
cd /opt/sa-agent
./deploy/backup.sh
```

The script briefly stops the backend, archives the `.sa` volume and workspace
directory, and starts it again. Copy the resulting archives from
`~/sa-agent-backups` to your own computer. Backups left only on an OCI VM do
not survive reclamation.

Separately export the Supabase database and download Storage objects. A
database dump does not contain Storage file bytes, and the Free plan should
not be treated as having a recoverable automatic backup.

To restore backend state, stop the backend, extract the `sa-state` archive into
the Compose `sa_state` volume using the backend image, restore workspaces to
`SA_WORKSPACES_DIR`, and start the backend. Test restoration periodically in a
temporary directory; an untested archive is not a recovery plan.

## Free-tier failure modes

- OCI can lack A1 capacity or reclaim an idle Free Tier VM.
- Vercel can pause Hobby features after quota exhaustion.
- Supabase can pause an inactive Free project and enforces database, Storage,
  and egress quotas.
- `sslip.io` and certificate authorities are external free dependencies.
- A free model provider can reduce or remove its quota.
- Chroma Cloud writes stop on December 7, 2026 and reads stop on December 22,
  2026; it is deliberately not part of this deployment.
