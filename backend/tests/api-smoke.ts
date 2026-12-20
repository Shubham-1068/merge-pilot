import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { createHmac } from 'node:crypto';

const probe = createServer();
await new Promise((resolve, reject) => {
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', resolve);
});
const address = probe.address();
if (!address || typeof address === 'string') throw new Error('Could not reserve an API test port.');
const port = address.port;
await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));

const child = spawn(process.execPath, ['dist/src/api/server.js'], {
  cwd: process.cwd(),
  env: {
    ...process.env,
    PORT: String(port),
    GITHUB_MAINTAINER_LOGINS: 'integration-user',
    GITHUB_WEBHOOK_SECRET: 'smoke-secret',
    DATABASE_URL: process.env.DATABASE_URL ?? 'postgres://queue:queue@localhost:5432/prqueue',
    REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
child.stdout?.setEncoding('utf8').on('data', chunk => { output += chunk; });
child.stderr?.setEncoding('utf8').on('data', chunk => { output += chunk; });

try {
  let health;
  for (let attempt = 0; attempt < 30; attempt++) {
    if (child.exitCode !== null) throw new Error(`API exited before becoming ready:\n${output}`);
    try {
      health = await fetch(`http://127.0.0.1:${port}/health`, {
        signal: AbortSignal.timeout(1000),
      });
      if (health.ok) break;
    } catch {
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  }
  if (!health?.ok) throw new Error(`API health endpoint did not become ready:\n${output}`);

  const specificationResponse = await fetch(`http://127.0.0.1:${port}/docs/json`);
  if (!specificationResponse.ok) throw new Error(`OpenAPI returned ${specificationResponse.status}.`);
  const specification = await specificationResponse.json();
  if (!specification.components?.securitySchemes?.BearerAuth) {
    throw new Error('OpenAPI does not declare BearerAuth.');
  }
  if (!specification.paths?.['/repos']?.get?.security?.some(rule => rule.BearerAuth)) {
    throw new Error('GET /repos is not documented as maintainer-protected.');
  }
  if (!specification.paths?.['/prs/{id}/merge']?.post?.security?.some(rule => rule.BearerAuth)) {
    throw new Error('POST /prs/{id}/merge is missing its maintainer auth contract.');
  }

  const protectedResponse = await fetch(`http://127.0.0.1:${port}/repos`);
  if (protectedResponse.status !== 401) {
    throw new Error(`GET /repos without credentials returned ${protectedResponse.status}, expected 401.`);
  }
  const rawBody = '{"action": "opened"}';
  const signature = `sha256=${createHmac('sha256', 'smoke-secret').update('{"action":"opened"}').digest('hex')}`;
  const webhookResponse = await fetch(`http://127.0.0.1:${port}/webhooks/github`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-GitHub-Delivery': 'smoke-delivery',
      'X-GitHub-Event': 'pull_request',
      'X-Hub-Signature-256': signature,
    },
    body: rawBody,
  });
  if (webhookResponse.status !== 401) {
    throw new Error(`Webhook with a signature for different raw bytes returned ${webhookResponse.status}, expected 401.`);
  }
  console.log('API smoke passed: health, OpenAPI auth contract, protected-route rejection, and raw webhook signatures.');
} finally {
  child.kill('SIGTERM');
  await Promise.race([
    new Promise(resolve => child.once('exit', resolve)),
    new Promise(resolve => setTimeout(resolve, 3000)),
  ]);
  if (child.exitCode === null) child.kill('SIGKILL');
}
