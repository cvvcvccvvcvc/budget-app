import { randomUUID } from "node:crypto";
import { createReadStream, readdirSync } from "node:fs";
import { extname, join } from "node:path";
import fastifyCookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import {
  categoryColorHeader,
  journalVersionHeader,
  legacyExpenseTitle,
  pushSchema,
} from "../shared/model.ts";
import type { Head, WireSnapshot } from "../shared/model.ts";
import { passwordChecker } from "./auth.ts";
import { digest, openStore } from "./store.ts";

interface Config {
  origin: string;
  database: string;
  staticRoot?: string;
  passwordHash: string;
  sessionSecret: string;
  release: string;
  proxy?: boolean;
}

const sessionAge = 60 * 60 * 24 * 90;
const loginSchema = z.strictObject({ password: z.string().min(1).max(256) });
const now = () => Math.floor(Date.now() / 1000);
const mime = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".woff2", "font/woff2"],
  [".png", "image/png"],
  [".webmanifest", "application/manifest+json"],
]);

export async function makeApp(config: Config) {
  const origin = new URL(config.origin);
  const secure = origin.protocol === "https:";
  if (
    origin.origin !== config.origin ||
    (!secure && !["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname))
  ) {
    throw new Error("BUDGET_ORIGIN must be an HTTPS origin or loopback");
  }
  if (config.sessionSecret.length < 32) throw new Error("Invalid BUDGET_SESSION_SECRET");

  const checkPassword = passwordChecker(config.passwordHash);
  const store = openStore(config.database);
  const app = Fastify({
    trustProxy: config.proxy ? (_address, hop) => hop === 0 : false,
    bodyLimit: 16 * 1024 * 1024,
  });
  const cookie = secure ? "__Host-budget" : "budget-dev";
  const cookieOptions = { secure, httpOnly: true, sameSite: "lax" as const, path: "/" };
  app.addHook("onClose", () => store.close());

  await app.register(fastifyCookie, { secret: config.sessionSecret });
  await app.register(rateLimit, { global: false });

  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header(
      "Content-Security-Policy",
      "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; style-src 'self'; object-src 'none'",
    );
    if (request.url.startsWith("/api/")) {
      reply.header("Cache-Control", "no-store");
      if (request.method !== "GET" && request.headers.origin !== config.origin) {
        return reply.code(403).send({ error: "Недопустимый источник" });
      }
    }
  });

  function session(request: FastifyRequest) {
    const value = request.cookies[cookie];
    if (!value) return;
    const unsigned = request.unsignCookie(value);
    if (unsigned.valid && unsigned.value && store.sessionExists(unsigned.value, now()))
      return unsigned.value;
  }

  app.post(
    "/api/session",
    { config: { rateLimit: { max: 8, timeWindow: "15 minutes" } } },
    async (request, reply) => {
      const body = loginSchema.safeParse(request.body);
      if (!body.success || !(await checkPassword(body.data.password))) {
        return reply.code(401).send({ error: "Неверный пароль" });
      }
      const previous = session(request);
      if (previous) store.removeSession(previous);
      const id = randomUUID();
      store.addSession(id, now() + sessionAge, now());
      return reply
        .setCookie(cookie, id, { ...cookieOptions, signed: true, maxAge: sessionAge })
        .code(204)
        .send();
    },
  );

  app.delete("/api/session", async (request, reply) => {
    const id = session(request);
    if (id) store.removeSession(id);
    return reply.clearCookie(cookie, cookieOptions).code(204).send();
  });

  function wireHead(
    request: FastifyRequest,
    head: Head,
  ): Omit<Head, "snapshot"> & { snapshot: WireSnapshot } {
    const version = request.headers[journalVersionHeader];
    if (version === "3") return head;
    const expenses = Object.fromEntries(
      Object.entries(head.snapshot.expenses)
        .filter(([, expense]) => version === "2" || !expense.large)
        .map(([id, expense]) => [
          id,
          expense.title ? expense : { ...expense, title: legacyExpenseTitle },
        ]),
    );
    if (version === "2") {
      const budgets = Object.fromEntries(
        Object.entries(head.snapshot.budgets).map(([id, budget]) => [
          id,
          { ...budget, kind: "soft" as const },
        ]),
      );
      return { ...head, snapshot: { ...head.snapshot, schemaVersion: 2, expenses, budgets } };
    }
    const categories =
      request.headers[categoryColorHeader] === "1"
        ? head.snapshot.categories
        : Object.fromEntries(
            Object.values(head.snapshot.categories).map(({ id, name, archived }) => [
              id,
              { id, name, archived },
            ]),
          );
    return { ...head, snapshot: { schemaVersion: 1, categories, expenses } };
  }

  app.get("/api/sync", async (request, reply) => {
    if (!session(request)) return reply.code(401).send();
    return wireHead(request, store.head());
  });

  // Preserve the request bytes for durable idempotency, including across restarts.
  await app.register(async (sync) => {
    sync.removeContentTypeParser("application/json");
    sync.addContentTypeParser("application/json", { parseAs: "string" }, (_request, body, done) => {
      done(null, body);
    });
    sync.put("/api/sync", async (request, reply) => {
      if (!session(request)) return reply.code(401).send();
      if (typeof request.body !== "string") return reply.code(400).send();
      let json: unknown;
      try {
        json = JSON.parse(request.body);
      } catch {
        return reply.code(400).send();
      }
      const incoming = pushSchema.safeParse(json);
      if (!incoming.success) return reply.code(422).send();
      const result = store.push(incoming.data, digest(request.body));
      if (result.status === 422)
        return reply.code(422).send("body" in result ? result.body : undefined);
      return reply.code(result.status).send(wireHead(request, result.body));
    });
  });

  app.get("/healthz", async (_, reply) => {
    reply.header("Cache-Control", "no-store");
    return {
      status: store.db.prepare("SELECT 1 FROM sync_state WHERE singleton = 1").get()
        ? "ok"
        : "error",
      release: config.release,
    };
  });

  const root = config.staticRoot;
  if (root) {
    const assets = readdirSync(join(root, "assets")).map((name) => "assets/" + name);
    const files = [
      "index.html",
      "sw.js",
      "manifest.webmanifest",
      "apple-touch-icon.png",
      "icon-192.png",
      "icon-512.png",
      ...assets,
    ];
    for (const file of files) {
      const type = mime.get(extname(file));
      if (!type) throw new Error(`Unsupported build asset: ${file}`);
      for (const route of file === "index.html" ? ["/", "/index.html"] : ["/" + file]) {
        app.get(route, (_, reply) => {
          return reply
            .type(type)
            .header(
              "Cache-Control",
              file.startsWith("assets/") ? "public, max-age=31536000, immutable" : "no-cache",
            )
            .send(createReadStream(join(root, file)));
        });
      }
    }
  }
  return app;
}
