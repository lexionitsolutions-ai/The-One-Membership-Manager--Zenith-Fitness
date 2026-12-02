#!/usr/bin/env python3
from pathlib import Path
import secrets
import uuid
root = Path(__file__).resolve().parent.parent
p = root / '.env'
if not p.exists():
    p.write_text((root / '.env.example').read_text(encoding='utf-8'), encoding='utf-8')
s = p.read_text(encoding='utf-8')
for marker in ['GENERATE_PORTAL_INTEGRATION_SECRET', 'GENERATE_EVOLUTION_ADMIN_SECRET',
               'GENERATE_INSTANCE_SECRET', 'GENERATE_HEX_DATABASE_PASSWORD', 'GENERATE_PRIVATE_WEBHOOK_SECRET']:
    s = s.replace(marker, secrets.token_hex(32))
s = s.replace('GENERATE_INSTANCE_UUID', str(uuid.uuid4()))
p.write_text(s, encoding='utf-8')
p.chmod(0o600)
print('Environment prepared. Edit configuration locally; no secrets were printed.')
