# OCI Always Free deployment guide

A Mumbai Always Free AMD Micro fallback was provisioned on 2 December 2026 after A1 requests for 2 OCPUs / 12 GB and 1 OCPU / 6 GB both failed with out-of-capacity errors. Docker services and the private provider databases are installed; production messaging is disabled. For a replacement host, use this guide after confirming the Console eligibility labels. Do not upgrade the account, buy capacity or accept paid resources without owner authorisation.

Verified on 2 December 2026 against https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm:

- A1 Flex free allowance: first 1,500 OCPU-hours and 9,000 GB-hours/month, described by Oracle as equivalent to **2 OCPUs and 12 GB RAM** for Always Free tenancies.
- Use the tenancy home region. Available capacity is not guaranteed.
- Combined Always Free boot/block volume allowance: 200 GB; a 50 GB boot disk consumes part of it. Check existing tenancy usage first.
- Ubuntu is an eligible image choice; use supported 64-bit Ubuntu LTS. A1 is ARM64.
- Idle free instances can be reclaimed; independent encrypted backups are required.

## Create the instance

1. Confirm no existing resources have already consumed these allowances.
2. Choose an Always Free-eligible Ubuntu LTS image and VM.Standard.A1.Flex, at most 2 OCPUs / 12 GB for this deployment, within remaining allowance.
3. Select a 50 GB eligible boot volume in the home region. Do not add a paid performance tier, backup product, load balancer, NAT gateway or extra database.
4. Add the owner's SSH public key. Keep SSH ingress restricted to the operator's address where possible. No inbound WhatsApp/agent/provider/database ports are needed.
5. Confirm the final pricing/eligibility screen shows the intended free resources before creating. If it does not, stop rather than assume zero cost.
6. If capacity is unavailable, try another allowed availability domain or wait. Continue local Docker tests. The identical files can move to an existing compatible VPS; no paid purchase is authorised.

## Install

Upload only the agent source folder, not the portal .env, private exports or node_modules:

```bash
scp -r zenith-whatsapp-agent ubuntu@SERVER_IP:/home/ubuntu/
ssh ubuntu@SERVER_IP
cd /home/ubuntu/zenith-whatsapp-agent
# If SSH uses a nonstandard port, preserve it explicitly:
sudo SSH_PORT=22 bash scripts/setup-server.sh
```

The idempotent installer verifies Ubuntu/architecture, installs Docker from its official apt repository, enables Docker, sets Asia/Kolkata, preserves firewall rules and the SSH port, prepares protected configuration, validates Compose, and starts only after the portal URL has been configured. It never deletes persistent volumes or overwrites chosen credentials. Review existing host policies before running on a shared server.

Edit .env locally, configure the portal server's matching WHATSAPP_AGENT_TOKEN, apply the new Supabase migration through the authorised project, and run:

```bash
sudo bash scripts/deploy.sh
```

After this, routine control is inside Zenith's WhatsApp Management page. Licence activation may require the one-time SSH-tunnel manager visit described in README. Complete secondary-number testing and explicit production approval before outreach.

## Security and portability

Evolution Go, the provider database and webhook listener are private. Published diagnostic/manager ports bind only 127.0.0.1. Docker-published ports can bypass UFW, so never change these bindings to 0.0.0.0 merely to make QR setup convenient. All agent-to-portal traffic uses authenticated HTTPS. There is no Supabase service-role key on this host.

The owner selected `REPLY_MODE=guided`: no AI account/key or AI billing is needed. Evolution's self-hosted community activation is free (https://docs.evolutionfoundation.com.br/licensing). OCI eligibility and remaining free allowances must still be checked; infrastructure cost is not guaranteed. The scripts do not create paid monitoring. If optional AI mode is ever requested, approve its provider and spending limit separately before enabling it.

Keep encrypted backups off the VM. A reboot/crash restarts containers through restart policies; a reclaimed/lost VM requires restoring onto another host. A WhatsApp logout may require re-pairing. A failed app deployment can restore the previous agent image without erasing volumes. See README for commands.

Official installation reference used: https://docs.docker.com/engine/install/ubuntu/.

## AMD Micro fallback

When A1 capacity is unavailable, VM.Standard.E2.1.Micro is another Always Free shape. Select an AMD64-compatible Ubuntu image, verify remaining free storage and compute allowance, and retain the same private network/SSH controls. The deployed fallback uses Ubuntu 24.04 Minimal, the default boot disk, 2 GB host swap, and the optional memory/database settings documented in README and `.env.example`. Validate secondary-number load before production approval; the smaller machine has limited CPU and memory.
