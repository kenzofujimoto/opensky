# Kenzo fork: OpenCode Go and spoken replies

This fork of Opensky 0.9.19 adds two things for personal use. Everything else
still comes from [saadkamal/opensky](https://github.com/saadkamal/opensky), and
the MIT license stays the same. A new upstream release is not installed
automatically: updates point at `kenzofujimoto/opensky`.

## OpenCode Go plan

Use the **OpenCode Go plan** option during setup, or **Settings → Switch AI →
OpenCode Go**. Paste the personal API key from the
[OpenCode Console](https://opencode.ai/console) (it starts with `oc_sk_`).

- Requests go to `https://opencode.ai/inference/go/openai/v1/chat/completions`.
- Every request carries a random `x-opencode-session` ID that stays the same
  for one conversation, and an `Opensky/0.9.19` user agent. OpenCode Go
  requires both.
- The model list comes from `https://opencode.ai/inference/go/v1/models` and
  keeps only models that accept images and support tools. The default is
  `deepseek-v4.1-flash` (DeepSeek V4.1 Flash 1214). `deepseek-v4-pro` is text
  only and is hidden because Opensky needs to see the screen.
- **Settings → Your AI** reads `https://opencode.ai/inference/go/v1/usage`
  and shows how much of the 5-hour, weekly and monthly Go allowance was used.
- Usage counts against the workspace's Go plan, not the pay-as-you-go balance.
  If **Use balance** is on in the Console, it takes over after a Go limit is
  reached; keep it off to stay inside the plan.
- `OPENCODE_API_KEY` can supply the key from the environment instead.
- Voice is turned into text on this computer by the packaged Whisper server,
  like DeepSeek and OpenRouter text models. Go models accept text and images,
  not raw audio, so only the transcript and the screenshot are sent.
- A setup previously saved as **Your own server** with the OpenCode Go address
  is moved to this connection on first start, including its key.

## Spoken replies

**Settings → Voice → Speak replies** is on by default. After a final reply is
shown, Opensky cleans markdown, links and code out of the text, splits it into
sentences and asks Microsoft Edge's free online voices to read them in order.

- Voices: Francisca (default), Antonio and Thalita, all pt-BR. Speed: slower,
  normal (default) or faster.
- The first sentence starts playing while the rest is still being generated.
- A new reply, closing the reply, opening Settings, a new task or Stop cancels
  the rest. Live conversations, streaming partial replies and quick local
  commands are never spoken.
- No key is needed and no voice model runs on this computer. Reply text is
  sent to Microsoft. The service is unofficial and can break; when it fails,
  the reply stays on screen and nothing blocks.

## OpenRouter

OpenRouter is already built into Opensky: choose **Use an API key** or
**Settings → Switch AI → API key**, paste an `sk-or-` key and pick a model
that sees images. On OpenRouter, `deepseek/deepseek-v4.1-flash-1214` accepts
text, images and tools. OpenRouter is billed per use from the account's
credits.

## Development

```sh
npm install
npm test
npm start
```

The fork's own tests are `test/opencode.test.js` and `test/tts.test.js`.
