const test = require("node:test");
const assert = require("node:assert/strict");
const {
  Speaker,
  cleanForSpeech,
  splitSentences,
  voiceId,
  rateValue,
  voices,
  rates,
  defaultVoice,
} = require("../app/tts");
const { setOption } = require("../app/options");

test("speech drops code, links and markdown marks but keeps the words", () => {
  const text = [
    "## Resposta",
    "",
    "Veja o **[site](https://example.com/page)** e leia `app/bar.js`.",
    "- Primeiro item",
    "1. Segundo item",
    "```js",
    "const segredo = 42;",
    "```",
    "Fim https://example.com/outro agora.",
  ].join("\n");
  const spoken = cleanForSpeech(text);
  assert.equal(
    spoken,
    "Resposta Veja o site e leia app/bar.js. Primeiro item Segundo item Fim agora.",
  );
  assert.equal(cleanForSpeech(null), "");
  assert.equal(cleanForSpeech("  "), "");
  assert.equal(cleanForSpeech("a".repeat(50), 20).length <= 20, true);
});

test("sentences split at punctuation, not decimals, and long ones wrap at spaces", () => {
  assert.deepEqual(
    splitSentences("A versão 4.1 saiu! Você viu? Sim... Ótimo."),
    ["A versão 4.1 saiu!", "Você viu?", "Sim...", "Ótimo."],
  );
  const long = "palavra ".repeat(20).trim() + ".";
  const parts = splitSentences(long, 40);
  assert(parts.length > 1);
  assert(parts.every((part) => part.length <= 40));
  assert.equal(parts.join(" "), long);
  assert.deepEqual(splitSentences(""), []);
});

test("Speaker sends ordered audio pieces for each sentence and a final mark", async () => {
  const made = [];
  const sent = [];
  const speaker = new Speaker({
    synth: async (text, options) => {
      made.push([text, options]);
      return Buffer.from("mp3:" + text);
    },
    send: (data) => sent.push(data),
  });
  await speaker.speak("Primeira frase. Segunda frase!", {
    voice: voices[1].id,
    rate: "+15%",
  });
  assert.deepEqual(
    made.map(([text]) => text),
    ["Primeira frase.", "Segunda frase!"],
  );
  assert.equal(made[0][1].voice, voices[1].id);
  assert.equal(made[0][1].rate, "+15%");
  assert.deepEqual(
    sent.map((data) =>
      data.audio ? Buffer.from(data.audio, "base64").toString() : "done",
    ),
    ["mp3:Primeira frase.", "mp3:Segunda frase!", "done"],
  );
});

test("a new reply or Stop cancels the rest of the old speech", async () => {
  const gate = Promise.withResolvers();
  const made = [];
  const sent = [];
  const speaker = new Speaker({
    synth: async (text, options, signal) => {
      made.push(text);
      if (text === "Dois.") await gate.promise;
      return signal?.aborted ? Buffer.alloc(0) : Buffer.from("mp3:" + text);
    },
    send: (data) => sent.push(data),
  });
  const first = speaker.speak("Um. Dois. Três.");
  await new Promise((resolve) => setTimeout(resolve, 5));
  const second = speaker.speak("Nova.");
  gate.resolve();
  await Promise.all([first, second]);
  const texts = sent.map((data) =>
    data.audio ? Buffer.from(data.audio, "base64").toString() : "done",
  );
  assert.deepEqual(texts, ["mp3:Um.", "mp3:Nova.", "done"]);
  assert.equal(made.includes("Três."), false);
});

test("a failed sentence stops the speech quietly and reports the cause", async () => {
  const errors = [];
  const sent = [];
  const speaker = new Speaker({
    synth: async (text) => {
      if (text === "Falha.") throw Error("offline");
      return Buffer.from("mp3:" + text);
    },
    send: (data) => sent.push(data),
    onError: (error) => errors.push(error.message),
  });
  await speaker.speak("Primeira. Falha. Última.");
  assert.deepEqual(errors, ["offline"]);
  assert.deepEqual(
    sent.map((data) => Buffer.from(data.audio, "base64").toString()),
    ["mp3:Primeira."],
  );
});

test("voice and speed settings accept only supported choices", () => {
  assert.equal(voiceId("unknown"), defaultVoice);
  assert.equal(voiceId(voices[2].id), voices[2].id);
  assert.equal(rateValue("+99%"), "");
  assert.equal(rateValue("+15%"), "+15%");
  for (const rate of rates) {
    assert.equal(setOption({}, "ttsRate", rate).ttsRate, rate);
  }
  assert.throws(() => setOption({}, "ttsVoice", "voice-not-here"));
  assert.throws(() => setOption({}, "ttsRate", "+40%"));
  assert.equal(setOption({}, "speakReplies", false).speakReplies, false);
  assert.throws(() => setOption({}, "speakReplies", "yes"));
});
