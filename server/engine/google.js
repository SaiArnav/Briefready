/**
 * Google sign-in (OAuth 2.0 authorization-code flow).
 * Active only when GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set
 * (create them in Google Cloud Console > APIs & Services > Credentials,
 * type "Web application", redirect URI: <your-domain>/api/auth/google/callback).
 * Without them the button reports that Google login is not configured yet.
 */
function googleConfig(env = process.env) {
  const clientId = env.GOOGLE_CLIENT_ID || '';
  const clientSecret = env.GOOGLE_CLIENT_SECRET || '';
  return { clientId, clientSecret, configured: Boolean(clientId && clientSecret) };
}

function redirectUri(req, env = process.env) {
  if (env.GOOGLE_REDIRECT_URI) return env.GOOGLE_REDIRECT_URI;
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  return `${proto}://${req.get('host')}/api/auth/google/callback`;
}

function buildAuthUrl({ clientId, redirect, state }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirect,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

async function exchangeCode({ code, clientId, clientSecret, redirect }, fetchImpl = fetch) {
  const res = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirect,
      grant_type: 'authorization_code',
    }).toString(),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || 'Google token exchange failed.');
  }
  return data.access_token;
}

async function fetchProfile(accessToken, fetchImpl = fetch) {
  const res = await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = await res.json();
  if (!res.ok || !data.email) throw new Error('Could not read your Google profile.');
  return { email: String(data.email).toLowerCase(), name: data.name || data.email.split('@')[0], sub: data.sub };
}

module.exports = { googleConfig, redirectUri, buildAuthUrl, exchangeCode, fetchProfile };
