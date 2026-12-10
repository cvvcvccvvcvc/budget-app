import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
const parameters = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, parameters, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return `${salt.toString("hex")}:${key.toString("hex")}`;
}

export function passwordChecker(passwordHash: string) {
  if (!/^[a-f0-9]{32}:[a-f0-9]{128}$/u.test(passwordHash))
    throw new Error("Invalid BUDGET_PASSWORD_HASH");
  const [salt, digest] = passwordHash.split(":").map((part) => Buffer.from(part, "hex"));
  return async (password: string) => timingSafeEqual(await derive(password, salt), digest);
}
