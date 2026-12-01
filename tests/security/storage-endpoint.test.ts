import test from "node:test";
import assert from "node:assert/strict";
import { signObjectRequest } from "../../features/integrations/storage/s3";

const meta = { key: "docs/a.pdf", contentType: "application/pdf", byteSize: 10, checksumSha256: "a".repeat(64) };
const env = { S3_BUCKET_NAME: "bucket", S3_REGION: "us-east-1", S3_ACCESS_KEY_ID: "AKIATEST", S3_SECRET_ACCESS_KEY: "secret", S3_ENDPOINT: "https://s3.example.com", S3_FORCE_PATH_STYLE: "true" };

function withEnv(extra: Record<string, string | undefined>, run: () => void) {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  for (const [k, v] of Object.entries(extra)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  try { run(); } finally { process.env = saved; }
}

test("without S3_INTERNAL_ENDPOINT every request uses the public endpoint", () => withEnv({ S3_INTERNAL_ENDPOINT: undefined }, () => {
  assert.equal(new URL(signObjectRequest("HEAD", meta, 120, new Date(), "internal").url).host, new URL(signObjectRequest("PUT", meta).url).host);
  assert.match(signObjectRequest("HEAD", meta, 120, new Date(), "internal").url, /example\.com/);
}));

test("S3_INTERNAL_ENDPOINT carries server-side verification; browser PUT and GET stay public", () => withEnv({ S3_INTERNAL_ENDPOINT: "http://127.0.0.1:8333" }, () => {
  const head = new URL(signObjectRequest("HEAD", meta, 120, new Date(), "internal").url);
  assert.equal(head.host, "127.0.0.1:8333");
  assert.equal(head.protocol, "http:");
  assert.match(signObjectRequest("PUT", meta).url, /^https:\/\/[^/]*example\.com\//);
  assert.match(signObjectRequest("GET", meta, 300).url, /^https:\/\/[^/]*example\.com\//);
}));

test("a non-loopback http internal endpoint is refused", () => withEnv({ S3_INTERNAL_ENDPOINT: "http://10.0.0.5:8333" }, () => {
  assert.throws(() => signObjectRequest("HEAD", meta, 120, new Date(), "internal"), /S3_INTERNAL_ENDPOINT must use HTTPS/);
}));

test("S3_PUBLIC_ENDPOINT signs browser PUT/GET for the public host; verification goes to S3_ENDPOINT", () => withEnv({ S3_INTERNAL_ENDPOINT: undefined, S3_ENDPOINT: "http://127.0.0.1:8333", S3_PUBLIC_ENDPOINT: "https://s3-public.example.com" }, () => {
  for (const method of ["PUT", "GET"] as const) {
    const url = new URL(signObjectRequest(method, meta).url);
    assert.equal(url.host, "s3-public.example.com", `${method} is sent to the public host`);
  }
  const head = new URL(signObjectRequest("HEAD", meta, 120, new Date(), "internal").url);
  assert.equal(head.host, "127.0.0.1:8333");
  assert.equal(head.protocol, "http:");
}));

test("each signature is bound to the host it is sent to", () => {
  const at = new Date("2026-12-01T00:00:00Z");
  let viaPublic = "", viaServer = "";
  withEnv({ S3_INTERNAL_ENDPOINT: undefined, S3_ENDPOINT: "http://127.0.0.1:8333", S3_PUBLIC_ENDPOINT: "https://s3-public.example.com" }, () => { viaPublic = new URL(signObjectRequest("PUT", meta, 600, at).url).searchParams.get("X-Amz-Signature")!; });
  withEnv({ S3_INTERNAL_ENDPOINT: undefined, S3_ENDPOINT: "https://s3-public.example.com", S3_PUBLIC_ENDPOINT: undefined }, () => { viaServer = new URL(signObjectRequest("PUT", meta, 600, at).url).searchParams.get("X-Amz-Signature")!; });
  assert.equal(viaPublic, viaServer, "a public-host signature equals the one made when that host is S3_ENDPOINT");
});

test("a non-loopback http S3_PUBLIC_ENDPOINT is refused", () => withEnv({ S3_PUBLIC_ENDPOINT: "http://s3-public.example.com" }, () => {
  assert.throws(() => signObjectRequest("PUT", meta), /S3_PUBLIC_ENDPOINT must use HTTPS/);
}));
