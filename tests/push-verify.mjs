import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, generateKeyPairSync, hkdfSync, randomBytes, verify } from 'node:crypto';

const decode = text => Buffer.from(text, 'base64url');
const parse = text => JSON.parse(decode(text).toString('utf8'));

function verifyAuthorization(header, origin, publicKey) {
  // Verify RFC 8292 using a separate copy of the public key.
  assert.match(header ?? '', /^vapid\s/i);
  const params = Object.fromEntries(header.replace(/^vapid\s+/i, '').split(/\s*,\s*/).map(p => p.split('=')));
  const { x, y } = publicKey.export({ format: 'jwk' });
  const expected = Buffer.concat([Buffer.of(4), decode(x), decode(y)]);
  assert.deepEqual(decode(params.k), expected, 'Wrong subscription signing key');
  assert.match(params.t, /^[\w-]+\.[\w-]+\.[\w-]+$/);
  const [head, claims, sig] = params.t.split('.');
  assert.equal(parse(head).alg, 'ES256');
  assert.equal(decode(sig).length, 64);
  assert.ok(verify('sha256', Buffer.from(head + '.' + claims),
    { key: publicKey, dsaEncoding: 'ieee-p1363' }, decode(sig)), 'Invalid VAPID signature');
  const { aud, exp, sub } = parse(claims);
  assert.equal(aud, origin);
  const now = Math.floor(Date.now() / 1000);
  assert.ok(Number.isSafeInteger(exp) && exp > now && exp <= now + 86400, 'Invalid VAPID expiration');
  assert.match(sub, /^(https:\/\/|mailto:).+/);
  return expected;
}

function decrypt(record, receiver, auth, signingPoint) {
  // RFC 8291 sections 3.4 and 4. A Web Push message is exactly one record.
  assert.ok(record.length >= 86 + 17, 'Truncated Web Push message');
  const salt = record.subarray(0, 16);
  assert.ok(record.readUInt32BE(16) > record.length - 86, 'Record size is too small');
  assert.equal(record[20], 65);
  const sender = record.subarray(21, 86);
  assert.equal(sender[0], 4);
  assert.notDeepEqual(sender, signingPoint, 'Reuse of the VAPID key for encryption');
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), receiver.getPublicKey(), sender]);
  const ikm = hkdfSync('sha256', receiver.computeSecret(sender), auth, info, 32);
  const key = hkdfSync('sha256', ikm, salt, 'Content-Encoding: aes128gcm\0', 16);
  const nonce = hkdfSync('sha256', ikm, salt, 'Content-Encoding: nonce\0', 12);
  const aes = createDecipheriv('aes-128-gcm', key, nonce);
  aes.setAuthTag(record.subarray(-16));
  const plain = Buffer.concat([aes.update(record.subarray(86, -16)), aes.final()]);
  let delimiter = plain.length - 1;
  while (plain[delimiter] === 0) delimiter--;
  assert.equal(plain[delimiter], 2, 'Missing final record delimiter');
  return new TextDecoder('utf-8', { fatal: true }).decode(plain.subarray(0, delimiter));
}

export async function verifyWebPush(sendPush) {
  const receiver = createECDH('prime256v1');
  const auth = randomBytes(16);
  const endpoint = 'https://fcm.googleapis.com/fcm/send/' + randomBytes(48).toString('base64url');
  const subscription = {
    endpoint, expirationTime: null,
    keys: { p256dh: receiver.generateKeys().toString('base64url'), auth: auth.toString('base64url') }
  };
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const vapid = privateKey.export({ format: 'jwk' });
  const payload = { title: 'Washer finished', body: 'Cold wash · ready to empty!', tag: 'finish-123', url: '/' };
  const requests = [];
  const fakeFetch = async (url, init) => {
    requests.push(new Request(url, init));
    return new Response(null, { status: 201 });
  };
  await sendPush(subscription, structuredClone(payload), vapid, fakeFetch);
  assert.equal(requests.length, 1, 'Expected exactly one push request');
  const [request] = requests;
  assert.equal(request.url, endpoint);
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.get('content-encoding'), 'aes128gcm');
  assert.match(request.headers.get('ttl') ?? '', /^[1-9]\d*$/);
  const signingPoint = verifyAuthorization(request.headers.get('authorization'), new URL(endpoint).origin, publicKey);
  const plaintext = decrypt(Buffer.from(await request.arrayBuffer()), receiver, auth, signingPoint);
  assert.deepEqual(JSON.parse(plaintext), payload);
}
