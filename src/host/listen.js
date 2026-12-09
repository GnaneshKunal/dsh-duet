/**
 * Speech-to-text in the cloud, through OpenRouter, for when local Parakeet
 * is not good enough: people talking nearby, accents, names. Microsoft
 * MAI-Transcribe 2.5 kept to the speaker's own words with loud cafe chatter
 * in the background, run after run, where Parakeet lost words and NVIDIA
 * Nemotron (built to write down every speaker) mixed the other voices in. It
 * costs about $0.10 an hour, and takes a list of words to expect, which fixes
 * the names any recogniser gets wrong.
 */

const OPENROUTER_STT = 'https://openrouter.ai/api/v1/audio/transcriptions'
export const DEFAULT_CLOUD_LISTENER = 'microsoft/mai-transcribe-2.5'

/** At most this many words to expect, each at most this long. */
const MAX_TERMS = 100
const MAX_TERM = 60

/** Words to expect from a comma- or newline-separated list, cleaned up. */
export function parseTerms(value) {
  if (typeof value !== 'string') return []
  const seen = new Set()
  const terms = []
  for (const raw of value.split(/[,\n]/)) {
    const term = raw.trim().slice(0, MAX_TERM)
    if (term.length === 0 || seen.has(term.toLowerCase())) continue
    seen.add(term.toLowerCase())
    terms.push(term)
    if (terms.length >= MAX_TERMS) break
  }
  return terms
}

/**
 * @param {{ key: () => Promise<string | undefined>, model?: string, logger: { warn: (s: string) => void } }} options
 */
export function createCloudListener({ key, model = DEFAULT_CLOUD_LISTENER, logger }) {
  return {
    model,
    /** True when an OpenRouter key is set. */
    async available() {
      return (await key()) !== undefined
    },
    /**
     * The text of a WAV recording, or undefined when the cloud could not
     * answer, so the caller can fall back to a local recogniser.
     */
    async transcribe(wav, { terms = [] } = {}) {
      const apiKey = await key()
      if (apiKey === undefined) return undefined
      try {
        const response = await fetch(OPENROUTER_STT, {
          method: 'POST',
          headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            model,
            input_audio: { data: wav.toString('base64'), format: 'wav' },
            ...(terms.length > 0 ? { keyterms: terms } : {}),
          }),
          signal: AbortSignal.timeout(20_000),
        })
        const body = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(`${response.status} ${body?.error?.message?.slice(0, 160) ?? ''}`.trim())
        return typeof body.text === 'string' ? body.text.trim() : ''
      } catch (error) {
        logger.warn(`duet: cloud speech-to-text failed, using the local one (${error instanceof Error ? error.message : error})`)
        return undefined
      }
    },
  }
}
