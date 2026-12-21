// Optional environment variable:
// - OAUTH_ALLOWED_HOSTS: comma-separated list of permitted Worker hostnames
//   for redirect_uri / retry redirects (e.g. "visions-cms-proxy.fabiansalas1233.workers.dev").

var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

var BASE_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff"
};

var CLEAR_STATE_COOKIE = "decap_state=; HttpOnly; Secure; SameSite=Lax; Path=/callback; Max-Age=0";

function safeJson(value) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
__name(safeJson, "safeJson");

function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const ab = enc.encode(String(a));
  const bb = enc.encode(String(b));
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}
__name(timingSafeEqual, "timingSafeEqual");

function isAllowedHost(url, env) {
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(host)) return false;
  if (env?.OAUTH_ALLOWED_HOSTS) {
    const allowed = String(env.OAUTH_ALLOWED_HOSTS)
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean);
    return allowed.includes(host);
  }
  return true;
}
__name(isAllowedHost, "isAllowedHost");

// src/oauth.ts
var OAuthClient = class {
  static {
    __name(this, "OAuthClient");
  }
  constructor(config) {
    this.clientConfig = config;
  }
  authorizeURL(options) {
    const { clientConfig } = this;
    const { tokenHost, authorizePath } = clientConfig.target;
    const { redirect_uri, scope, state } = options;
    const target = new URL(authorizePath, tokenHost);
    target.searchParams.set("response_type", "code");
    target.searchParams.set("client_id", clientConfig.id || "");
    target.searchParams.set("redirect_uri", redirect_uri);
    target.searchParams.set("scope", scope);
    target.searchParams.set("state", state);
    return target.href;
  }
  async getToken(options) {
    const { clientConfig } = this;
    const { tokenHost, tokenPath } = clientConfig.target;
    const { code, redirect_uri } = options;
    const response = await fetch(`${tokenHost}${tokenPath}`, {
      method: "POST",
      signal: AbortSignal.timeout(8000),
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        client_id: clientConfig.id,
        client_secret: clientConfig.secret,
        code,
        redirect_uri,
        grant_type: "authorization_code"
      })
    });
    if (!response.ok) return null;
    const ct = response.headers.get("Content-Type") || "";
    if (!ct.includes("application/json")) return null;
    const json = await response.json();
    return typeof json?.access_token === "string" && json.access_token ? json.access_token : null;
  }
};

// src/index.ts
function randomHex(bytes) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf).map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(randomHex, "randomHex");

var createOAuth = /* @__PURE__ */ __name((env) => {
  return new OAuthClient({
    id: env.GITHUB_OAUTH_ID,
    secret: env.GITHUB_OAUTH_SECRET,
    target: {
      tokenHost: "https://github.com",
      tokenPath: "/login/oauth/access_token",
      authorizePath: "/login/oauth/authorize"
    }
  });
}, "createOAuth");

var handleAuth = /* @__PURE__ */ __name(async (url, env) => {
  if (!isAllowedHost(url, env)) {
    return new Response("Invalid host", { status: 403, headers: BASE_HEADERS });
  }
  const provider = url.searchParams.get("provider");
  if (provider !== "github") {
    return new Response("Invalid provider", { status: 400, headers: BASE_HEADERS });
  }
  if (!env?.GITHUB_OAUTH_ID || !env?.GITHUB_OAUTH_SECRET) {
    return new Response("OAuth proxy misconfigured", { status: 503, headers: BASE_HEADERS });
  }
  const repoIsPrivate = env.GITHUB_REPO_PRIVATE === "1" || env.GITHUB_REPO_PRIVATE === "true";
  const repoScope = repoIsPrivate ? "repo" : "public_repo";
  const oauth2 = createOAuth(env);
  // The state is also stored in a cookie so the callback can check that the
  // login it finishes is the one this browser started. A retry (see
  // handleCallback) is marked with a leading "r".
  const state = (url.searchParams.get("retry") === "1" ? "r" : "") + randomHex(16);
  const authorizationUri = oauth2.authorizeURL({
    redirect_uri: `https://${url.hostname}/callback?provider=github`,
    scope: repoScope,
    state
  });
  return new Response(null, {
    headers: {
      ...BASE_HEADERS,
      location: authorizationUri,
      "Set-Cookie": `decap_state=${state}; HttpOnly; Secure; SameSite=Lax; Path=/callback; Max-Age=600`
    },
    status: 302
  });
}, "handleAuth");

// The only pages allowed to receive the GitHub token: the CMS at /admin/ on
// these origins. Any other page that opens the login popup gets nothing.
var ALLOWED_ORIGINS = ["https://thepanthervision.com", "https://www.thepanthervision.com"];

var callbackScriptResponse = /* @__PURE__ */ __name((status, content) => {
  const safeStatus = status === "success" ? "success" : "error";
  const nonce = randomHex(16);
  const payload = safeJson(`authorization:github:${safeStatus}:${JSON.stringify(content)}`);
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Authorizing Decap</title>
  <script nonce="${nonce}">
    const allowed = ${safeJson(ALLOWED_ORIGINS)};
    const payload = ${payload};
    if (window.opener) {
      const receiveMessage = (message) => {
        if (!allowed.includes(message.origin)) return;
        window.opener.postMessage(payload, message.origin);
        window.removeEventListener("message", receiveMessage, false);
      };
      window.addEventListener("message", receiveMessage, false);
      allowed.forEach((origin) => window.opener.postMessage("authorizing:github", origin));
    }
  <\/script>
</head>
<body>
  <p>Authorizing Decap...</p>
</body>
</html>`;
  return new Response(html, {
    headers: {
      ...BASE_HEADERS,
      "Content-Type": "text/html; charset=utf-8",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      "Set-Cookie": CLEAR_STATE_COOKIE
    }
  });
}, "callbackScriptResponse");

var handleCallback = /* @__PURE__ */ __name(async (url, env, request) => {
  if (!isAllowedHost(url, env)) {
    return new Response("Invalid host", {
      status: 403,
      headers: { ...BASE_HEADERS, "Referrer-Policy": "no-referrer", "Set-Cookie": CLEAR_STATE_COOKIE }
    });
  }
  const provider = url.searchParams.get("provider");
  if (provider !== "github") {
    return new Response("Invalid provider", {
      status: 400,
      headers: { ...BASE_HEADERS, "Referrer-Policy": "no-referrer", "Set-Cookie": CLEAR_STATE_COOKIE }
    });
  }
  const state = url.searchParams.get("state") || "";
  const cookieMatch = (request.headers.get("Cookie") || "").match(/(?:^|;\s*)decap_state=([^;]+)/);
  const cookieState = cookieMatch ? cookieMatch[1] : "";
  if (!state || !cookieState || !timingSafeEqual(cookieState, state)) {
    // /auth used to answer with a 301, which browsers cache, so an editor's
    // browser can replay an old redirect that has no matching cookie. Start
    // the login again once; if the retry fails too, stop.
    if (state.startsWith("r")) {
      return new Response("Invalid state", {
        status: 400,
        headers: { ...BASE_HEADERS, "Referrer-Policy": "no-referrer", "Set-Cookie": CLEAR_STATE_COOKIE }
      });
    }
    return new Response(null, {
      headers: {
        ...BASE_HEADERS,
        "Referrer-Policy": "no-referrer",
        "Set-Cookie": CLEAR_STATE_COOKIE,
        location: `https://${url.hostname}/auth?provider=github&retry=1`
      },
      status: 302
    });
  }
  const code = url.searchParams.get("code");
  if (!code) {
    return new Response("Missing code", {
      status: 400,
      headers: { ...BASE_HEADERS, "Referrer-Policy": "no-referrer", "Set-Cookie": CLEAR_STATE_COOKIE }
    });
  }
  if (!env?.GITHUB_OAUTH_ID || !env?.GITHUB_OAUTH_SECRET) {
    return callbackScriptResponse("error", { message: "OAuth proxy misconfigured" });
  }
  const oauth2 = createOAuth(env);
  const accessToken = await oauth2.getToken({
    code,
    redirect_uri: `https://${url.hostname}/callback?provider=github`
  });
  if (!accessToken) {
    return callbackScriptResponse("error", { message: "GitHub did not return a token" });
  }
  return callbackScriptResponse("success", { token: accessToken });
}, "handleCallback");

var index_default = {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      if (url.pathname === "/health") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return new Response("Method not allowed", {
            status: 405,
            headers: { ...BASE_HEADERS, Allow: "GET, HEAD" }
          });
        }
        const bindings = {
          GITHUB_OAUTH_ID: Boolean(env?.GITHUB_OAUTH_ID),
          GITHUB_OAUTH_SECRET: Boolean(env?.GITHUB_OAUTH_SECRET),
          OAUTH_ALLOWED_HOSTS: Boolean(env?.OAUTH_ALLOWED_HOSTS),
          GITHUB_REPO_PRIVATE: env?.GITHUB_REPO_PRIVATE !== undefined
        };
        const ok = bindings.GITHUB_OAUTH_ID && bindings.GITHUB_OAUTH_SECRET;
        return new Response(JSON.stringify({ ok, bindings }), {
          status: ok ? 200 : 503,
          headers: { ...BASE_HEADERS, "Content-Type": "application/json; charset=utf-8" }
        });
      }
      if (url.pathname === "/auth" || url.pathname === "/callback") {
        if (request.method !== "GET") {
          return new Response("Method not allowed", {
            status: 405,
            headers: { ...BASE_HEADERS, Allow: "GET" }
          });
        }
        return url.pathname === "/auth"
          ? await handleAuth(url, env)
          : await handleCallback(url, env, request);
      }
      return new Response("Hello \u{1F44B}", { headers: BASE_HEADERS });
    } catch (err) {
      console.error("visions-cms-proxy error", err?.name || "Error");
      return new Response("OAuth proxy error", { status: 502, headers: BASE_HEADERS });
    }
  }
};

export {
  index_default as default
};
