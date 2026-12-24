/**
 * Counts unique visitors without storing who they are: a hash of the IP address and browser with
 * a random salt. The salt changes daily and old ones are deleted, so ids can't be traced back or
 * linked across days.
 */
export async function visitorId(db: D1Database, day: string, ip: string, userAgent: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${await saltFor(db, day)}|${ip}|${userAgent}`),
  );
  return hex(new Uint8Array(digest)).slice(0, 16);
}

async function saltFor(db: D1Database, day: string): Promise<string> {
  const read = () => db.prepare("SELECT salt FROM salts WHERE day = ?").bind(day).first<string>("salt");
  const existing = await read();
  if (existing) return existing;
  // Two first visitors can race here: only one insert wins, and both read the winner.
  await db.batch([
    db
      .prepare("INSERT OR IGNORE INTO salts (day, salt) VALUES (?, ?)")
      .bind(day, hex(crypto.getRandomValues(new Uint8Array(32)))),
    db.prepare("DELETE FROM salts WHERE day < ?").bind(day),
  ]);
  const salt = await read();
  if (!salt) throw new Error(`No salt for ${day}`);
  return salt;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
