import http from "node:http";

const HOST = process.env.CHROME_BRIDGE_HOST || "127.0.0.1";
const PORT = Number(process.env.CHROME_BRIDGE_PORT || 9223);
const CDP_URL = process.env.CHROME_CDP_URL || "http://127.0.0.1:9222";

let selectedTarget = null;

function logStage(stage, outcome, method = "") {
  console.error(JSON.stringify({ time: new Date().toISOString(), stage, outcome, method }));
}

function resetBrowserConnection() {
  selectedTarget = null;
}

async function cdpTargets() {
  try {
    const response = await fetch(`${CDP_URL}/json/list`, { signal: AbortSignal.timeout(2000) });
    if (!response.ok) throw new Error(`Chrome target list failed: HTTP ${response.status}`);
    const targets = await response.json();
    return targets.filter((target) => target.type === "page" && target.webSocketDebuggerUrl);
  } catch (error) {
    logStage("tab-discovery", "failed");
    throw error;
  }
}

async function createTarget(url) {
  const response = await fetch(`${CDP_URL}/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
  if (!response.ok) throw new Error(`Chrome new tab failed: HTTP ${response.status}`);
  const target = await response.json();
  if (target.type !== "page" || !target.webSocketDebuggerUrl) throw new Error("Chrome did not return a usable page tab.");
  return target;
}

function cdpRequest(target, method, params = {}, timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    const requestId = 1;
    let settled = false;
    let opened = false;
    const timer = setTimeout(() => {
      logStage(opened ? "command-response" : "chrome-connect", "timeout", method);
      finish(new Error(`Chrome CDP request timed out: ${method} (${opened ? 'response' : 'connect'})`));
    }, timeoutMs);
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.close(); } catch {}
      if (error) reject(error);
      else resolve(value);
    };
    socket.addEventListener("open", () => {
      opened = true;
      try {
        socket.send(JSON.stringify({ id: requestId, method, params }));
      } catch (error) {
        logStage("command-send", "failed", method);
        finish(error);
      }
    });
    socket.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch (error) {
        finish(error);
        return;
      }
      if (message.id !== requestId) return;
      if (message.error) {
        finish(new Error(message.error.message || `Chrome CDP request failed: ${method}`));
        return;
      }
      finish(null, message.result || {});
    });
    socket.addEventListener("error", () => {
      if (!settled) logStage(opened ? "command-response" : "chrome-connect", "socket-error", method);
      finish(new Error(`Chrome CDP connection failed: ${method}`));
    });
    socket.addEventListener("close", () => {
      if (!settled) logStage(opened ? "command-response" : "chrome-connect", "closed", method);
      finish(new Error(`Chrome CDP connection closed before response: ${method}`));
    });
  });
}

const lifeReloadChecks = new Set();

async function browserHealth() {
  const targets = await cdpTargets();
  const serviceTargets = targets.filter((target) => {
    const host = new URL(target.url || 'about:blank').hostname;
    return host === 'rent.e-bukken.app' || /(^|\.)realnetpro\.com$/i.test(host);
  });
  const checks = await Promise.all(serviceTargets.map(async (target) => {
    const host = new URL(target.url).hostname;
    try {
      const result = await cdpRequest(target, 'Runtime.evaluate', {
        expression: 'document.readyState', returnByValue: true, awaitPromise: false,
      }, 3000);
      const ready = result.result?.value;
      if (result.exceptionDetails || !['interactive', 'complete'].includes(ready)) {
        throw new Error('Chrome page is not ready.');
      }
      return { host, ok: true };
    } catch (error) {
      return { host, ok: false, error: error.message };
    }
  }));
  return { ok: checks.length > 0 && checks.every((check) => check.ok), checks };
}

async function tabsPayload() {
  const openTargets = await cdpTargets();
  if (!selectedTarget || !openTargets.some((target) => target.id === selectedTarget.id)) {
    selectedTarget = openTargets[0] || null;
  }
  const tabs = openTargets.map((target, offset) => ({
    id: target.id,
    index: offset + 1,
    title: target.title || "",
    url: target.url || "",
  }));
  return {
    tabs,
    activeIndex: selectedTarget ? openTargets.findIndex((target) => target.id === selectedTarget.id) + 1 : null,
  };
}

function resolveTarget(openTargets, { id, index } = {}) {
  if (id) {
    return openTargets.find((target) => target.id === String(id)) || null;
  }
  if (index) return openTargets[Number(index) - 1] || null;
  return null;
}

async function activate(reference) {
  const openTargets = await cdpTargets();
  const target = resolveTarget(openTargets, reference);
  if (!target) throw new Error(`Chrome tab ${reference?.id || reference?.index || ""} was not found.`);
  selectedTarget = target;
  await cdpRequest(target, "Page.bringToFront");
  return {
    id: target.id,
    activeIndex: openTargets.findIndex((item) => item.id === target.id) + 1,
    url: target.url || "",
  };
}

async function navigate(reference, targetUrl, bringToFront = true) {
  const openTargets = await cdpTargets();
  const url = new URL(String(targetUrl || ""));
  if (!/^https?:$/.test(url.protocol)) throw new Error("Only HTTP(S) URLs can be opened in the dedicated Chrome.");
  const explicitTarget = Boolean(reference?.id || reference?.index);
  const target = resolveTarget(openTargets, reference) || (explicitTarget ? null : selectedTarget || openTargets[0] || null);
  if (!target) throw new Error("The requested Chrome tab no longer exists. Navigation was cancelled.");
  const currentUrl = new URL(target.url || "about:blank");
  const isSystemTab = ["127.0.0.1", "localhost"].includes(currentUrl.hostname);
  const isExternalDestination = !["127.0.0.1", "localhost"].includes(url.hostname);
  if (isSystemTab && isExternalDestination) {
    throw new Error("The system tab cannot be replaced with an external service.");
  }
  if (reference.reload === true) {
    if (!reference.id || currentUrl.hostname !== "rent.e-bukken.app" || currentUrl.href !== url.href) {
      throw new Error("Only the original e-Seikatsu tab can be reloaded.");
    }
    logStage("eseikatsu-reload", "started");
    try {
      await cdpRequest(target, "Page.reload", {}, 5000);
    } catch (error) {
      logStage("eseikatsu-reload", "failed");
      throw error;
    }
    lifeReloadChecks.add(target.id);
    logStage("eseikatsu-reload", "accepted");
    return { id: target.id, reloaded: true };
  }
  const result = target.url === url.href
    ? {}
    : await cdpRequest(target, "Page.navigate", { url: url.href });
  if (bringToFront) {
    selectedTarget = target;
    await cdpRequest(target, "Page.bringToFront");
  }
  if (result.errorText) throw new Error(result.errorText);
  const activeIndex = (await cdpTargets()).findIndex((item) => item.id === target.id) + 1;
  return { id: target.id, activeIndex: activeIndex > 0 ? activeIndex : null, url: url.href, activated: Boolean(bringToFront) };
}

async function openNewTab(targetUrl) {
  const url = new URL(String(targetUrl || ""));
  if (!/^https?:$/.test(url.protocol)) throw new Error("Only HTTP(S) URLs can be opened in the dedicated Chrome.");
  const target = await createTarget(url.href);
  selectedTarget = target;
  await cdpRequest(target, "Page.bringToFront");
  const activeIndex = (await cdpTargets()).findIndex((item) => item.id === target.id) + 1;
  return { id: target.id, activeIndex: activeIndex > 0 ? activeIndex : null, url: url.href };
}

async function prepareServiceTabs({ systemUrl = "", realproUrl = "https://www.realnetpro.com/", eSeikatsuUrl = "https://rent.e-bukken.app/login" } = {}) {
  let openTargets = await cdpTargets();
  const created = [];
  const ensureTarget = async (role, targetUrl, predicate) => {
    if (!targetUrl) return null;
    let target = openTargets.find(predicate);
    if (!target) {
      target = await createTarget(targetUrl);
      openTargets = [...openTargets, target];
      created.push(role);
    }
    return target;
  };

  await ensureTarget("system", systemUrl, (target) => /^https?:\/\/127\.0\.0\.1:\d+\/(?:index\.html)?(?:[?#].*)?$/.test(target.url || ""));
  await ensureTarget("realpro", realproUrl, (target) => /(^|\.)realnetpro\.com$/i.test(new URL(target.url || "about:blank").hostname));
  await ensureTarget("eSeikatsu", eSeikatsuUrl, (target) => new URL(target.url || "about:blank").hostname === "rent.e-bukken.app");

  const systemTarget = openTargets.find((target) => /^https?:\/\/127\.0\.0\.1:\d+\/(?:index\.html)?(?:[?#].*)?$/.test(target.url || ""));
  if (systemTarget) {
    selectedTarget = systemTarget;
    await cdpRequest(systemTarget, "Page.bringToFront");
  }
  const refreshed = await cdpTargets();
  return {
    ok: true,
    created,
    tabs: refreshed.map((target, index) => ({ id: target.id, index: index + 1, title: target.title || "", url: target.url || "" })),
  };
}

async function evaluate(script, reference = {}, timeoutMs = 30_000) {
  const openTargets = await cdpTargets();
  const explicitTarget = Boolean(reference?.id || reference?.index);
  const target = resolveTarget(openTargets, reference)
    || (explicitTarget ? null : selectedTarget && openTargets.find((item) => item.id === selectedTarget.id))
    || (explicitTarget ? null : openTargets[0])
    || null;
  if (explicitTarget && !target) {
    logStage("tab-discovery", "target-missing");
    throw new Error("The requested Chrome tab no longer exists. Evaluation was cancelled.");
  }
  if (!target) throw new Error("No Chrome tab is open.");
  if (reference.expectedHost) {
    const actualHost = new URL(target.url || "about:blank").hostname;
    if (actualHost !== reference.expectedHost) {
      throw new Error("The Chrome tab changed sites. Evaluation was cancelled.");
    }
  }
  const result = await cdpRequest(target, "Runtime.evaluate", {
    expression: `window.eval(${JSON.stringify(String(script || ""))})`,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
  }, timeoutMs);
  if (result.exceptionDetails) {
    logStage("command-response", "evaluation-error", "Runtime.evaluate");
    throw new Error(result.exceptionDetails.exception?.description || "Chrome script evaluation failed.");
  }
  const value = result.result?.value;
  if (value === undefined || value === null) return "";
  return typeof value === "string" ? value : JSON.stringify(value);
}

async function evaluateWithReadRetry(body) {
  const afterReload = body.expectedHost === "rent.e-bukken.app" && lifeReloadChecks.has(body.id);
  try {
    const result = await evaluate(body.script, body);
    if (afterReload) {
      lifeReloadChecks.delete(body.id);
      logStage("eseikatsu-after-reload", "responded");
    }
    return result;
  } catch (error) {
    if (afterReload) {
      lifeReloadChecks.delete(body.id);
      logStage("eseikatsu-after-reload", "failed");
    }
    if (body.readOnly !== true || !body.id || !body.expectedHost
        || !error.message.startsWith("Chrome CDP request timed out: Runtime.evaluate")) throw error;
    const state = await evaluate("document.readyState", body, 3000);
    if (!["interactive", "complete"].includes(state)) throw error;
    return evaluate(body.script, body);
  }
}

function sendJson(response, status, payload) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 5_000_000) throw new Error("Request body is too large.");
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url || "/", `http://${request.headers.host}`);
    if (request.method === "GET" && url.pathname === "/identity") {
      sendJson(response, 200, { ok: true, pid: process.pid, cdpUrl: CDP_URL });
      return;
    }
    if (request.method === "GET" && url.pathname === "/health") {
      sendJson(response, 200, await browserHealth());
      return;
    }
    if (request.method === "GET" && url.pathname === "/status") {
      const payload = await tabsPayload();
      sendJson(response, 200, {
        ok: true,
        cdpUrl: CDP_URL,
        tabCount: payload.tabs.length,
        activeIndex: payload.activeIndex,
      });
      return;
    }
    if (request.method === "GET" && url.pathname === "/tabs") {
      sendJson(response, 200, await tabsPayload());
      return;
    }
    if (request.method === "POST" && url.pathname === "/reconnect") {
      resetBrowserConnection();
      const payload = await tabsPayload();
      sendJson(response, 200, {
        ok: true,
        cdpUrl: CDP_URL,
        tabCount: payload.tabs.length,
        activeIndex: payload.activeIndex,
      });
      return;
    }
    if (request.method === "POST" && url.pathname === "/activate") {
      const body = await readJson(request);
      sendJson(response, 200, await activate(body));
      return;
    }
    if (request.method === "POST" && url.pathname === "/navigate") {
      const body = await readJson(request);
      sendJson(response, 200, await navigate(body, body.url, body.activate !== false));
      return;
    }
    if (request.method === "POST" && url.pathname === "/new") {
      const body = await readJson(request);
      sendJson(response, 200, await openNewTab(body.url));
      return;
    }
    if (request.method === "POST" && url.pathname === "/prepare") {
      const body = await readJson(request);
      sendJson(response, 200, await prepareServiceTabs(body));
      return;
    }
    if (request.method === "POST" && url.pathname === "/eval") {
      const body = await readJson(request);
      sendJson(response, 200, { result: await evaluateWithReadRetry(body) });
      return;
    }
    sendJson(response, 404, { error: "Not found" });
  } catch (error) {
    sendJson(response, 500, {
      error: "Chrome bridge error.",
      detail: error.message,
    });
  }
});

server.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});

server.listen(PORT, HOST, () => {
  console.log(`Chrome bridge: http://${HOST}:${PORT} -> ${CDP_URL}`);
});
