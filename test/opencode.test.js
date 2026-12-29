const test = require("node:test");
const assert = require("node:assert/strict");
const {
  OpenCodeGo,
  models,
  usage,
  checkKey,
  visionModels,
  endpoints,
} = require("../app/opencode");
const {
  migrateOpenCode,
  readKey,
  saveConfig,
  defaults,
} = require("../app/providers");

const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(text),
  decryptString: (data) => data.toString(),
};

test("only OpenCode Go models that see images and call tools are offered", () => {
  const list = visionModels([
    {
      id: "text-only",
      type: "chat",
      modalities: { input: ["text"] },
      capabilities: { tools: { supported: true } },
    },
    {
      id: "no-tools",
      type: "chat",
      modalities: { input: ["text", "image/png"] },
      capabilities: { tools: { supported: false } },
    },
    {
      id: "second",
      name: "Second Vision",
      type: "chat",
      modalities: { input: ["text", "image/png"] },
      capabilities: { tools: { supported: true } },
      go: { featured: false, monthly_usage: { go: 20 } },
    },
    {
      id: "first",
      name: "First Vision",
      type: "chat",
      modalities: { input: ["text", "image/jpeg"] },
      capabilities: { tools: { supported: true } },
      go: { featured: true, monthly_usage: { go: 100 } },
    },
    { id: "embedding", type: "embedding" },
  ]);
  assert.deepEqual(list, [
    { id: "first", name: "First Vision" },
    { id: "second", name: "Second Vision" },
  ]);
  assert.deepEqual(visionModels(null), []);
});

test("models reads the Go catalogue with this client's user agent", async () => {
  let seen;
  const list = await models(async (url, init) => {
    seen = { url, init };
    return Response.json({
      data: [
        {
          id: "deepseek-v4.1-flash",
          name: "DeepSeek V4.1 Flash 1214",
          type: "chat",
          modalities: { input: ["text", "image/png"] },
          capabilities: { tools: { supported: true } },
          go: { featured: true, monthly_usage: { go: 100 } },
        },
      ],
    });
  });
  assert.equal(seen.url, endpoints.modelsUrl);
  assert.match(seen.init.headers["User-Agent"], /^Opensky\//);
  assert.deepEqual(list, [
    { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash 1214" },
  ]);
});

test("requests carry a stable OpenCode session id and keep the key private", async () => {
  const calls = [];
  const request = async (url, init) => {
    calls.push({ url, init });
    return Response.json({});
  };
  const client = new OpenCodeGo("oc_sk_test", {}, request);
  assert.equal(
    client.endpoint,
    "https://opencode.ai/inference/go/openai/v1/chat/completions",
  );
  const init = {
    method: "POST",
    headers: {
      Authorization: "Bearer oc_sk_test",
      "Content-Type": "application/json",
    },
    body: "{}",
  };
  await client.send(client.endpoint, init);
  await client.send(client.endpoint, init);
  assert.equal(calls.length, 2);
  for (const { url, init: sent } of calls) {
    assert.equal(url, endpoints.endpoint);
    assert.match(sent.headers["x-opencode-session"], /^ses_[0-9a-f]{24}$/);
    assert.match(sent.headers["User-Agent"], /^Opensky\//);
    assert.equal(sent.headers.Authorization, "Bearer oc_sk_test");
    assert.equal(sent.headers["Content-Type"], "application/json");
  }
  assert.equal(
    calls[0].init.headers["x-opencode-session"],
    calls[1].init.headers["x-opencode-session"],
  );
  const other = new OpenCodeGo("oc_sk_test", {}, request);
  await other.send(other.endpoint, init);
  assert.notEqual(
    calls[0].init.headers["x-opencode-session"],
    calls[2].init.headers["x-opencode-session"],
  );
});

test("voice is transcribed on this computer and never sent to OpenCode Go", async () => {
  const sent = [];
  const answers = [];
  const client = new OpenCodeGo(
    "oc_sk_test",
    {
      model: "deepseek-v4.1-flash",
      preferences: "",
      language: "en",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,AA==",
      act: async () => {},
      done: (text) => answers.push(text),
      error: assert.fail,
    },
    async (url, init) => {
      if (url === "http://127.0.0.1:8178/inference") {
        assert.equal(await init.body.get("file").text(), "audio");
        return Response.json({ text: "What is on screen?" });
      }
      sent.push(JSON.parse(init.body));
      return Response.json({
        choices: [{ message: { content: "A blue window." } }],
      });
    },
  );
  assert.equal(client.rate, 16000);
  await client.ask(null, "data:audio/wav;base64,YXVkaW8=");
  assert.deepEqual(answers, ["A blue window."]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].messages.at(-1).content[0].text, "What is on screen");
  assert.doesNotMatch(JSON.stringify(sent[0]), /input_audio|YXVkaW8=/);
});

test("usage returns the three plan meters and needs the key", async () => {
  let seen;
  const meters = await usage("oc_sk_test", async (url, init) => {
    seen = { url, init };
    return Response.json({
      usage: {
        rolling: {
          status: "ok",
          percent: 30,
          resetsAt: "2026-11-21T15:00:00.000Z",
        },
        weekly: {
          status: "rate-limited",
          percent: 100.4,
          resetsAt: "2026-11-23T00:00:00.000Z",
        },
        monthly: {
          status: "ok",
          percent: 48,
          resetsAt: "2026-12-01T00:00:00.000Z",
        },
      },
    });
  });
  assert.equal(seen.url, endpoints.usageUrl);
  assert.equal(seen.init.headers.Authorization, "Bearer oc_sk_test");
  assert.deepEqual(meters, {
    rolling: {
      status: "ok",
      percent: 30,
      resetsAt: "2026-11-21T15:00:00.000Z",
    },
    weekly: {
      status: "rate-limited",
      percent: 100,
      resetsAt: "2026-11-23T00:00:00.000Z",
    },
    monthly: {
      status: "ok",
      percent: 48,
      resetsAt: "2026-12-01T00:00:00.000Z",
    },
  });
  assert.equal(
    await usage("", async () => {
      throw Error("no request");
    }),
    null,
  );
  assert.equal(
    await usage("oc_sk_test", async () => new Response("", { status: 503 })),
    null,
  );
});

test("key check explains a bad key, an inactive plan and missing session support", async () => {
  assert.equal(
    await checkKey("oc_sk_ok", async () => new Response("{}", { status: 200 })),
    true,
  );
  await assert.rejects(
    checkKey("oc_sk_bad", async () =>
      Response.json({ error: { message: "invalid" } }, { status: 401 }),
    ),
    /Check your OpenCode Go API key/,
  );
  await assert.rejects(
    checkKey("oc_sk_noplan", async () =>
      Response.json(
        {
          type: "error",
          error: {
            type: "EntitlementError",
            message: "OpenCode Go subscription required.",
          },
        },
        { status: 403 },
      ),
    ),
    /active Go plan/,
  );
  await assert.rejects(
    checkKey("oc_sk_limit", async () => new Response("", { status: 429 })),
    /rate limit|limit reached/i,
  );
  await assert.rejects(
    checkKey("oc_sk_old", async () =>
      Response.json(
        {
          error: { code: "missing_session_id", message: "missing_session_id" },
        },
        { status: 400 },
      ),
    ),
    /session id was missing/,
  );
});

test("the saved own-server OpenCode setup moves to the Go connection", () => {
  const root = "https://opencode.ai/zen/go/v1";
  const config = {
    provider: "custom",
    customBaseUrl: root,
    customSecret: Buffer.from(root + "\n" + "oc_sk_saved").toString("base64"),
    models: { custom: "deepseek-v4.1-flash" },
  };
  const migrated = migrateOpenCode(config, storage);
  assert.equal(migrated.provider, "opencode");
  assert.equal(migrated.models.opencode, "deepseek-v4.1-flash");
  assert.equal(readKey("opencode", migrated, storage), "oc_sk_saved");
  for (const base of ["https://example.com/v1", undefined]) {
    const other = { ...config, customBaseUrl: base };
    assert.equal(migrateOpenCode(other, storage), other);
  }
  assert.equal(
    migrateOpenCode(config, { isEncryptionAvailable: () => false }),
    config,
  );
});

test("the OpenCode Go connection saves a key and uses its default model", () => {
  const saved = saveConfig(
    {},
    {
      provider: "opencode",
      model: defaults.opencode,
      key: "oc_sk_new",
      preferences: "",
    },
    storage,
    {},
  );
  assert.equal(saved.provider, "opencode");
  assert.equal(saved.models.opencode, "deepseek-v4.1-flash");
  assert.equal(readKey("opencode", saved, storage, {}), "oc_sk_new");
});
