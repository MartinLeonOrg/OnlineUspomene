import { createRemoteJWKSet, jwtVerify } from 'jose';
const keys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
export async function verifyGoogleToken(token, env) {
  const { payload: p } = await jwtVerify(token, keys, {
    issuer: ['https://accounts.google.com', 'accounts.google.com'],
    audience: env.GOOGLE_CLIENT_ID,
    algorithms: ['RS256'],
    requiredClaims: ['sub', 'iat', 'exp', 'email'],
    maxTokenAge: '10m',
  });
  if (
    typeof p.sub !== 'string' ||
    !p.sub ||
    typeof p.email !== 'string' ||
    !p.email.trim() ||
    p.email_verified !== true ||
    (p.azp && p.azp !== env.GOOGLE_CLIENT_ID)
  )
    throw new Error('Invalid identity');
  return {
    googleId: p.sub,
    email: p.email.trim().toLowerCase(),
    nonce: p.nonce,
  };
}
