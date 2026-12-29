const { randomBytes } = require("node:crypto");
const { WhisperGateway } = require("./vercel");
const { refusal, serviceError } = require("./chat-stream");

const base = "https://opencode.ai/inference/go";
const modelsUrl = base + "/v1/models";
const usageUrl = base + "/v1/usage";
const endpoint = base + "/openai/v1/chat/completions";
// OpenCode Go asks clients to identify themselves instead of using a generic
// library name, and to keep one session ID per conversation for routing and
// prompt caching.
const userAgent =
  "Opensky/0.9.19 (fork; https://github.com/kenzofujimoto/opensky)";
const defaultModel = "deepseek-v4.1-flash";
const subscriptionMessage =
  "OpenCode Go needs an active Go plan. Check your subscription in the OpenCode Console.";

function newSession() {
  return "ses_" + randomBytes(12).toString("hex");
}

function headers(key, session) {
  return {
    ...(key ? { Authorization: "Bearer " + key } : {}),
    "User-Agent": userAgent,
    ...(session ? { "x-opencode-session": session } : {}),
  };
}

// Only models that can see a screenshot and call tools are useful to Opensky.
function visionModels(data) {
  if (!Array.isArray(data)) return [];
  return data
    .filter(
      (m) =>
        m &&
        typeof m.id === "string" &&
        m.id &&
        m.type === "chat" &&
        Array.isArray(m.modalities?.input) &&
        m.modalities.input.some((kind) => kind.startsWith("image/")) &&
        m.capabilities?.tools?.supported === true,
    )
    .map((m) => ({
      id: m.id,
      name: typeof m.name === "string" && m.name ? m.name : m.id,
      featured: m.go?.featured === true,
      limit: Number.isFinite(m.go?.monthly_usage?.go)
        ? m.go.monthly_usage.go
        : 0,
    }))
    .sort(
      (a, b) =>
        Number(b.featured) - Number(a.featured) ||
        b.limit - a.limit ||
        a.id.localeCompare(b.id),
    )
    .map(({ id, name }) => ({ id, name }));
}

async function models(request = fetch) {
  const response = await request(modelsUrl, {
    headers: headers(),
    signal: AbortSignal.timeout(12000),
    redirect: "error",
  }).catch(() => {
    throw Error("Could not reach OpenCode Go. Check your network and DNS.");
  });
  if (!response.ok) throw serviceError("OpenCode Go", response.status);
  const data = await response.json().catch(() => null);
  const list = visionModels(data?.data);
  if (!list.length) throw Error("OpenCode Go listed no models that can see.");
  return list;
}

// The same key used for Go requests also reads the plan's 5-hour, weekly and
// monthly meters. A null answer means the meters could not be read now.
async function usage(key, request = fetch) {
  if (!key) return null;
  const response = await request(usageUrl, {
    headers: headers(key),
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  }).catch(() => null);
  if (!response?.ok) {
    response?.body?.cancel?.().catch(() => {});
    return null;
  }
  const data = await response.json().catch(() => null);
  const meters = {};
  for (const name of ["rolling", "weekly", "monthly"]) {
    const meter = data?.usage?.[name];
    meters[name] = {
      status: meter?.status === "rate-limited" ? "rate-limited" : "ok",
      percent: Number.isFinite(meter?.percent)
        ? Math.max(0, Math.min(100, Math.round(meter.percent)))
        : 0,
      resetsAt: typeof meter?.resetsAt === "string" ? meter.resetsAt : "",
    };
  }
  return meters;
}

async function checkKey(key, request = fetch) {
  if (!key) throw Error("Check your OpenCode Go API key.");
  let response;
  try {
    response = await request(usageUrl, {
      headers: headers(key),
      signal: AbortSignal.timeout(10000),
      redirect: "error",
    });
  } catch {
    throw Error("Could not reach OpenCode Go. Check your network and DNS.");
  }
  const { status } = response;
  if (status === 200) {
    response.body?.cancel?.().catch(() => {});
    return true;
  }
  const info =
    status === 401 || status === 403 || status === 400
      ? await refusal(response, AbortSignal.timeout(2000)).catch(() => ({}))
      : {};
  if (status === 401) throw Error("Check your OpenCode Go API key.");
  if (status === 403) throw Error(subscriptionMessage);
  if (status === 402 || status === 429) throw serviceError("OpenCode Go", 429);
  if (status >= 500) throw serviceError("OpenCode Go", status);
  if (status === 400) {
    const reason = `${info.code ?? ""} ${info.reason ?? ""}`;
    if (/missing_session_id|x-opencode-session/i.test(reason))
      throw Error(
        "OpenCode Go refused the request because the session id was missing.",
      );
    throw Error("Check your OpenCode Go API key.");
  }
  throw serviceError("OpenCode Go", status);
}

// Go models take text and pictures, so voice stays on this computer and is
// transcribed by the packaged Whisper server before anything is sent.
class OpenCodeGo extends WhisperGateway {
  static label = "OpenCode Go";

  constructor(key, callbacks, request = fetch) {
    super(key, callbacks, request);
    this.endpoint = endpoint;
    this.session = newSession();
  }

  send(url, init) {
    return this.request(url, {
      ...init,
      headers: {
        ...init.headers,
        "User-Agent": userAgent,
        "x-opencode-session": this.session,
      },
    });
  }

  async refused(res, signal, label) {
    if (res.status === 403) {
      const { reason, type, code } = await refusal(res, signal).catch(
        () => ({}),
      );
      if (
        /go subscription|entitlement|go plan/i.test(
          `${type ?? ""} ${code ?? ""} ${reason ?? ""}`,
        )
      )
        return Error(subscriptionMessage);
    }
    if (res.status === 400) {
      const { reason, code } = await refusal(res, signal).catch(() => ({}));
      if (
        /missing_session_id|x-opencode-session/i.test(
          `${code ?? ""} ${reason ?? ""}`,
        )
      )
        return Error(
          "OpenCode Go refused the request because the session id was missing.",
        );
    }
    return serviceError(label, res.status);
  }
}

module.exports = {
  OpenCodeGo,
  models,
  usage,
  checkKey,
  newSession,
  visionModels,
  defaultModel,
  subscriptionMessage,
  endpoints: { base, modelsUrl, usageUrl, endpoint, userAgent },
};
