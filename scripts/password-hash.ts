import { text } from "node:stream/consumers";
import { hashPassword } from "../src/server/auth.ts";

const password = (await text(process.stdin)).replace(/\r?\n$/u, "");
if (password.length < 12 || password.length > 256) throw new Error("Введите от 12 до 256 символов");
console.log(await hashPassword(password));
