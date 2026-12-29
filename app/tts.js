const { EdgeTTS } = require("node-edge-tts");

// Microsoft Edge's online read-aloud voices. They are free, need no key and
// keep all speech processing off this computer. The service is not an official
// public API, so a network failure only stays quiet and never blocks a reply.
const voices = [
  { id: "pt-BR-FranciscaNeural", name: "Francisca" },
  { id: "pt-BR-AntonioNeural", name: "Antonio" },
  { id: "pt-BR-ThalitaMultilingualNeural", name: "Thalita" },
];
const rates = ["-15%", "", "+15%"];
const defaultVoice = voices[0].id;
const defaultRate = "";
const maxSpokenLength = 1800;

const voiceId = (value) =>
  voices.some((voice) => voice.id === value) ? value : defaultVoice;
const rateValue = (value) => (rates.includes(value) ? value : defaultRate);

// Keep the words worth hearing. Code, links, tables and markdown marks would
// otherwise be read aloud as punctuation.
function cleanForSpeech(text, limit = maxSpokenLength) {
  if (typeof text !== "string") return "";
  let out = text
    .replace(/\r\n?/g, "\n")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/~~~[\s\S]*?~~~/g, " ")
    .replace(/`([^`\n]*)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/[^\s<>"')]+/g, " ")
    .replace(/^[^\S\n]*#{1,6}[^\S\n]+/gm, "")
    .replace(/^[^\S\n]*>[^\S\n]?/gm, "")
    .replace(/^[^\S\n]*(?:[-*•]|\d{1,2}[.)])[^\S\n]+/gm, "")
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, " ")
    .replace(/\|/g, " ")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,;:!?]|$)/g, "$1$2")
    .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,;:!?]|$)/g, "$1$2")
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (out.length > limit) {
    const cut = out.lastIndexOf(" ", limit);
    out = out.slice(0, cut > limit * 0.6 ? cut : limit).trim();
  }
  return out;
}

// Short pieces let the first sentence start playing while the rest is still
// being synthesized. Punctuation only ends a sentence before a space or at the
// end, so decimals and file names stay whole.
function splitSentences(text, maxLength = 220) {
  if (typeof text !== "string") return [];
  const chars = [...text];
  const pieces = [];
  let start = 0;
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (/[.!?…]/.test(c)) {
      let end = i;
      while (end + 1 < chars.length && /[.!?…]/.test(chars[end + 1])) end++;
      if (end + 1 >= chars.length || /\s/.test(chars[end + 1])) {
        pieces.push(chars.slice(start, end + 1).join(""));
        start = end + 1;
        i = end;
      }
    } else if (c === "\n") {
      pieces.push(chars.slice(start, i).join(""));
      start = i + 1;
    }
  }
  if (start < chars.length) pieces.push(chars.slice(start).join(""));
  const sentences = [];
  for (const raw of pieces) {
    let sentence = raw.replace(/\s+/g, " ").trim();
    while (sentence.length > maxLength) {
      let cut = sentence.lastIndexOf(" ", maxLength);
      if (cut < maxLength * 0.5) cut = maxLength;
      sentences.push(sentence.slice(0, cut).trim());
      sentence = sentence.slice(cut).trim();
    }
    if (sentence) sentences.push(sentence);
  }
  return sentences;
}

async function synthesize(
  text,
  { voice = defaultVoice, rate = "", signal } = {},
) {
  const chosen = voiceId(voice);
  const audio = new EdgeTTS({
    voice: chosen,
    lang: chosen.split("-").slice(0, 2).join("-"),
    outputFormat: "audio-24khz-48kbitrate-mono-mp3",
    saveSubtitles: false,
    rate: rateValue(rate) || "default",
    timeout: 20000,
  });
  const chunks = [];
  for await (const chunk of audio.streamAudio(text)) {
    if (signal?.aborted) return Buffer.alloc(0);
    if (Buffer.isBuffer(chunk)) chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// Synthesizes one sentence at a time in order. A new reply or Stop cancels the
// rest, including a sentence still being fetched.
class Speaker {
  constructor({
    synth = synthesize,
    send = () => {},
    onError = () => {},
  } = {}) {
    this.synth = synth;
    this.send = send;
    this.onError = onError;
    this.run = 0;
    this.abort = null;
  }
  stop() {
    this.run++;
    this.abort?.abort();
    this.abort = null;
  }
  async speak(text, { voice, rate } = {}) {
    this.stop();
    const run = this.run;
    const abort = (this.abort = new AbortController());
    const sentences = splitSentences(cleanForSpeech(text));
    let sent = 0;
    for (const sentence of sentences) {
      if (run !== this.run || abort.signal.aborted) return;
      let audio;
      try {
        audio = await this.synth(
          sentence,
          { voice: voiceId(voice), rate: rateValue(rate) },
          abort.signal,
        );
      } catch (error) {
        this.onError(error);
        return;
      }
      if (run !== this.run || abort.signal.aborted) return;
      if (!audio?.length) continue;
      this.send({ id: run, audio: audio.toString("base64") });
      sent++;
    }
    if (sent && run === this.run) this.send({ id: run, done: true });
  }
}

module.exports = {
  Speaker,
  synthesize,
  cleanForSpeech,
  splitSentences,
  voices,
  rates,
  defaultVoice,
  defaultRate,
  voiceId,
  rateValue,
};
