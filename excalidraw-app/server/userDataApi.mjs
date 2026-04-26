import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const EXCALIDRAW_MIME_TYPE = "application/vnd.excalidraw+json";
const SESSION_COOKIE_NAME = "excalidraw_session";
const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;
const MAX_JSON_BODY_BYTES =
  Number(process.env.EXCALIDRAW_USER_DATA_MAX_BYTES) || 50 * 1024 * 1024;

const serverDir = path.dirname(fileURLToPath(import.meta.url));
const defaultDataDir = path.resolve(serverDir, "../server-data");

const emptyDb = () => ({
  users: {},
  sessions: {},
  drawings: {},
});

const sanitizeUsername = (username) => username.trim();

const normalizeUsername = (username) =>
  sanitizeUsername(username).toLowerCase();

const validateUsername = (username) => {
  if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) {
    return "Username must be 3-40 characters: letters, numbers, dots, underscores, or dashes.";
  }
  return null;
};

const validatePassword = (password) => {
  if (typeof password !== "string" || password.length < 4) {
    return "Password must be at least 4 characters.";
  }
  if (password.length > 256) {
    return "Password is too long.";
  }
  return null;
};

const normalizeDrawingName = (name) => {
  const trimmed = String(name || "").trim();
  return (trimmed || "Untitled").slice(0, 120);
};

const safeFilename = (name) => {
  const normalized = normalizeDrawingName(name)
    .replace(/[/\\?%*:|"<>]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  return normalized || "Untitled";
};

const contentDisposition = (kind, filename) => {
  const fallback = safeFilename(filename).replace(/[^\x20-\x7e]/g, "_");
  const encoded = encodeURIComponent(filename);
  return `${kind}; filename="${fallback}.excalidraw"; filename*=UTF-8''${encoded}.excalidraw`;
};

const parseCookies = (cookieHeader = "") => {
  const cookies = {};
  for (const cookie of cookieHeader.split(";")) {
    const index = cookie.indexOf("=");
    if (index === -1) {
      continue;
    }
    const key = cookie.slice(0, index).trim();
    const value = cookie.slice(index + 1).trim();
    if (key) {
      cookies[key] = decodeURIComponent(value);
    }
  }
  return cookies;
};

const sessionCookie = (sessionId) => {
  const expires = new Date(
    Date.now() + SESSION_MAX_AGE_SECONDS * 1000,
  ).toUTCString();
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(
    sessionId,
  )}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE_SECONDS}; Expires=${expires}`;
};

const expiredSessionCookie = () =>
  `${SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;

const jsonResponse = (res, status, payload, headers = {}) => {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...headers,
  });
  res.end(JSON.stringify(payload));
};

const emptyResponse = (res, status, headers = {}) => {
  res.writeHead(status, headers);
  res.end();
};

const errorResponse = (res, status, message) => {
  jsonResponse(res, status, { error: message });
};

const readBody = async (req, maxBytes = MAX_JSON_BODY_BYTES) => {
  const chunks = [];
  let size = 0;

  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) {
      throw Object.assign(new Error("Request body is too large."), {
        statusCode: 413,
      });
    }
    chunks.push(chunk);
  }

  return Buffer.concat(chunks).toString("utf8");
};

const readJsonBody = async (req) => {
  const body = await readBody(req, 1024 * 1024);
  try {
    return JSON.parse(body || "{}");
  } catch (error) {
    throw Object.assign(new Error("Invalid JSON request body."), {
      statusCode: 400,
    });
  }
};

const createPasswordHash = (password) => {
  const salt = crypto.randomBytes(16).toString("base64url");
  const iterations = 100000;
  const hash = crypto
    .pbkdf2Sync(password, salt, iterations, 32, "sha256")
    .toString("base64url");

  return `${iterations}:${salt}:${hash}`;
};

const verifyPassword = (password, storedHash) => {
  const [iterations, salt, hash] = storedHash.split(":");
  if (!iterations || !salt || !hash) {
    return false;
  }

  const computed = crypto
    .pbkdf2Sync(password, salt, Number(iterations), 32, "sha256")
    .toString("base64url");

  return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(computed));
};

const publicUser = (user) => ({
  username: user.username,
  createdAt: user.createdAt,
  lastActiveDrawingId: user.lastActiveDrawingId || null,
});

const createSession = (db, username) => {
  const sessionId = crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  db.sessions[sessionId] = {
    username,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + SESSION_MAX_AGE_SECONDS * 1000).toISOString(),
  };
  return sessionId;
};

const getSession = (req, db) => {
  const cookies = parseCookies(req.headers.cookie);
  const sessionId = cookies[SESSION_COOKIE_NAME];
  if (!sessionId || !db.sessions[sessionId]) {
    return null;
  }

  const session = db.sessions[sessionId];
  if (Date.parse(session.expiresAt) <= Date.now()) {
    delete db.sessions[sessionId];
    return null;
  }

  const user = db.users[normalizeUsername(session.username)];
  if (!user) {
    delete db.sessions[sessionId];
    return null;
  }

  return { sessionId, session, user };
};

const validateSceneJson = (sceneJson) => {
  let parsed;
  try {
    parsed = JSON.parse(sceneJson);
  } catch (error) {
    return "Saved drawing must be valid JSON.";
  }

  if (
    !parsed ||
    parsed.type !== "excalidraw" ||
    !Array.isArray(parsed.elements)
  ) {
    return "Saved drawing must be an Excalidraw file.";
  }

  return null;
};

export const createUserDataApiHandler = (opts = {}) => {
  const dataDir = path.resolve(
    opts.dataDir || process.env.EXCALIDRAW_USER_DATA_DIR || defaultDataDir,
  );
  const dbPath = path.join(dataDir, "db.json");
  const drawingsDir = path.join(dataDir, "drawings");
  let writeQueue = Promise.resolve();

  const ensureDataDir = async () => {
    await fs.mkdir(drawingsDir, { recursive: true });
  };

  const loadDb = async () => {
    await ensureDataDir();
    try {
      const raw = await fs.readFile(dbPath, "utf8");
      const db = JSON.parse(raw);
      return {
        ...emptyDb(),
        ...db,
        users: db.users || {},
        sessions: db.sessions || {},
        drawings: db.drawings || {},
      };
    } catch (error) {
      if (error.code === "ENOENT") {
        return emptyDb();
      }
      throw error;
    }
  };

  const saveDb = async (db) => {
    await ensureDataDir();
    const tempPath = `${dbPath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tempPath, JSON.stringify(db, null, 2));
    await fs.rename(tempPath, dbPath);
  };

  const updateDb = async (updater) => {
    const next = writeQueue.then(async () => {
      const db = await loadDb();
      const result = await updater(db);
      await saveDb(db);
      return result;
    });
    writeQueue = next.catch(() => {});
    return next;
  };

  const requireUser = async (req, res) => {
    const db = await loadDb();
    const auth = getSession(req, db);
    if (!auth) {
      errorResponse(res, 401, "Sign in to use server drawings.");
      return null;
    }
    return { db, ...auth };
  };

  const listUserDrawings = (db, username) =>
    Object.values(db.drawings)
      .filter((drawing) => drawing.username === username)
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

  return async function userDataApiHandler(req, res, next) {
    try {
      const url = new URL(
        req.url || "/",
        `http://${req.headers.host || "localhost"}`,
      );
      const pathname = url.pathname;

      if (!pathname.startsWith("/api/")) {
        next?.();
        return;
      }

      if (req.method === "OPTIONS") {
        emptyResponse(res, 204, {
          "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
          "access-control-allow-headers": "content-type",
        });
        return;
      }

      if (pathname === "/api/signup" && req.method === "POST") {
        const { username = "", password = "" } = await readJsonBody(req);
        const cleanUsername = sanitizeUsername(username);
        const usernameError = validateUsername(cleanUsername);
        const passwordError = validatePassword(password);
        if (usernameError || passwordError) {
          errorResponse(res, 400, usernameError || passwordError);
          return;
        }

        const result = await updateDb((db) => {
          const key = normalizeUsername(cleanUsername);
          if (db.users[key]) {
            return { error: "Username is already taken." };
          }

          const user = {
            username: cleanUsername,
            passwordHash: createPasswordHash(password),
            createdAt: new Date().toISOString(),
          };
          db.users[key] = user;
          const sessionId = createSession(db, user.username);
          return { user: publicUser(user), sessionId };
        });

        if (result.error) {
          errorResponse(res, 409, result.error);
          return;
        }

        jsonResponse(
          res,
          201,
          { user: result.user },
          {
            "set-cookie": sessionCookie(result.sessionId),
          },
        );
        return;
      }

      if (pathname === "/api/login" && req.method === "POST") {
        const { username = "", password = "" } = await readJsonBody(req);
        const result = await updateDb((db) => {
          const user = db.users[normalizeUsername(username)];
          if (!user || !verifyPassword(password, user.passwordHash)) {
            return { error: "Invalid username or password." };
          }

          const sessionId = createSession(db, user.username);
          return { user: publicUser(user), sessionId };
        });

        if (result.error) {
          errorResponse(res, 401, result.error);
          return;
        }

        jsonResponse(
          res,
          200,
          { user: result.user },
          {
            "set-cookie": sessionCookie(result.sessionId),
          },
        );
        return;
      }

      if (pathname === "/api/logout" && req.method === "POST") {
        const cookies = parseCookies(req.headers.cookie);
        const sessionId = cookies[SESSION_COOKIE_NAME];
        if (sessionId) {
          await updateDb((db) => {
            delete db.sessions[sessionId];
          });
        }
        jsonResponse(
          res,
          200,
          { ok: true },
          {
            "set-cookie": expiredSessionCookie(),
          },
        );
        return;
      }

      if (pathname === "/api/me" && req.method === "GET") {
        const db = await loadDb();
        const auth = getSession(req, db);
        jsonResponse(res, 200, {
          user: auth ? publicUser(auth.user) : null,
        });
        return;
      }

      if (pathname === "/api/drawings" && req.method === "GET") {
        const auth = await requireUser(req, res);
        if (!auth) {
          return;
        }
        jsonResponse(res, 200, {
          drawings: listUserDrawings(auth.db, auth.user.username),
        });
        return;
      }

      if (pathname === "/api/drawings" && req.method === "POST") {
        const auth = await requireUser(req, res);
        if (!auth) {
          return;
        }

        const sceneJson = await readBody(req);
        const sceneError = validateSceneJson(sceneJson);
        if (sceneError) {
          errorResponse(res, 400, sceneError);
          return;
        }

        const now = new Date().toISOString();
        const id = crypto.randomUUID();
        const name = normalizeDrawingName(url.searchParams.get("name"));
        const drawingPath = path.join(drawingsDir, `${id}.excalidraw`);
        await fs.writeFile(drawingPath, sceneJson);

        const drawing = await updateDb((db) => {
          db.drawings[id] = {
            id,
            username: auth.user.username,
            name,
            createdAt: now,
            updatedAt: now,
            sizeBytes: Buffer.byteLength(sceneJson),
          };
          const user = db.users[normalizeUsername(auth.user.username)];
          if (user) {
            user.lastActiveDrawingId = id;
          }
          return db.drawings[id];
        });

        jsonResponse(res, 201, { drawing });
        return;
      }

      const drawingMatch = pathname.match(
        /^\/api\/drawings\/([a-f0-9-]+)(?:\/(download))?$/,
      );

      if (drawingMatch) {
        const [, id, action] = drawingMatch;
        const auth = await requireUser(req, res);
        if (!auth) {
          return;
        }

        const drawing = auth.db.drawings[id];
        if (!drawing || drawing.username !== auth.user.username) {
          errorResponse(res, 404, "Drawing not found.");
          return;
        }

        const drawingPath = path.join(drawingsDir, `${id}.excalidraw`);

        if (req.method === "GET") {
          if (!action) {
            await updateDb((db) => {
              const user = db.users[normalizeUsername(auth.user.username)];
              if (user) {
                user.lastActiveDrawingId = id;
              }
            });
          }

          const stat = await fs.stat(drawingPath);
          res.writeHead(200, {
            "content-type": `${EXCALIDRAW_MIME_TYPE}; charset=utf-8`,
            "content-length": stat.size,
            "cache-control": "no-store",
            "content-disposition": contentDisposition(
              action === "download" ? "attachment" : "inline",
              drawing.name,
            ),
          });
          createReadStream(drawingPath).pipe(res);
          return;
        }

        if (req.method === "PUT" && !action) {
          const sceneJson = await readBody(req);
          const sceneError = validateSceneJson(sceneJson);
          if (sceneError) {
            errorResponse(res, 400, sceneError);
            return;
          }

          const name = normalizeDrawingName(
            url.searchParams.get("name") || drawing.name,
          );
          const now = new Date().toISOString();

          const result = await updateDb(async (db) => {
            const latestDrawing = db.drawings[id];
            if (
              !latestDrawing ||
              latestDrawing.username !== auth.user.username
            ) {
              return { error: "Drawing not found." };
            }

            await fs.writeFile(drawingPath, sceneJson);
            db.drawings[id] = {
              ...latestDrawing,
              name,
              updatedAt: now,
              sizeBytes: Buffer.byteLength(sceneJson),
            };
            const user = db.users[normalizeUsername(auth.user.username)];
            if (user) {
              user.lastActiveDrawingId = id;
            }

            return { drawing: db.drawings[id] };
          });

          if (result.error) {
            errorResponse(res, 404, result.error);
            return;
          }

          jsonResponse(res, 200, { drawing: result.drawing });
          return;
        }

        if (req.method === "DELETE") {
          await fs.rm(drawingPath, { force: true });
          await updateDb((db) => {
            delete db.drawings[id];
            const user = db.users[normalizeUsername(auth.user.username)];
            if (user?.lastActiveDrawingId === id) {
              user.lastActiveDrawingId = null;
            }
          });
          jsonResponse(res, 200, { ok: true });
          return;
        }
      }

      errorResponse(res, 404, "API route not found.");
    } catch (error) {
      const statusCode = error.statusCode || 500;
      if (statusCode >= 500) {
        console.error(error);
      }
      errorResponse(res, statusCode, error.message || "Server error.");
    }
  };
};
