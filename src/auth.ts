const YEAR = 365 * 24 * 60 * 60;

async function digest(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** Comparing hashes takes the same time however much of the text is right. */
async function isSame(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  return a.reduce((difference, byte, index) => difference | (byte ^ (b[index] ?? 0)), 0) === 0;
}

/** What the cookie holds: proves the browser knew the token, without storing the token. */
async function sessionFor(token: string): Promise<string> {
  return [...(await digest(`session:${token}`))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const cookie = (value: string, maxAge: number) =>
  `session=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; Secure; SameSite=Strict`;

/** Accepts the token itself (Home Assistant, scripts) or the dashboard's login cookie. */
export async function isAuthorized(request: Request, token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const authorization = request.headers.get("authorization");
  if (authorization !== null) return isSame(authorization, `Bearer ${token}`);
  const session = /(?:^|;\s*)session=([^;]*)/.exec(request.headers.get("cookie") ?? "")?.[1];
  return session !== undefined && isSame(session, await sessionFor(token));
}

export async function login(request: Request, token: string | undefined): Promise<Response> {
  if (!token || !(await isSame((await request.text()).trim(), token)))
    return new Response("Unauthorized", { status: 401 });
  return new Response(null, {
    status: 204,
    headers: { "set-cookie": cookie(await sessionFor(token), YEAR) },
  });
}

export function logout(): Response {
  return new Response(null, { status: 204, headers: { "set-cookie": cookie("", 0) } });
}
