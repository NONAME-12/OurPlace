// The chat carries text, links and emoji only (decision of 14 December):
// no photos, files, voice notes or video circles.
const LINK = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+\.[^\s<>"']+)/giu
// Punctuation that closes a sentence is not part of the address.
const TAIL = /[.,!?:;…»)\]}'"]+$/u
export function linkify(text: string) {
  const out: (string | { href: string; label: string })[] = []
  for (const part of text.split(LINK)) {
    if (!part) continue
    if (!/^(https?:\/\/|www\.)/i.test(part)) {
      out.push(part)
      continue
    }
    const tail = part.match(TAIL)?.[0] || ''
    const label = tail ? part.slice(0, -tail.length) : part
    try {
      const url = new URL(/^www\./i.test(label) ? 'https://' + label : label)
      if (url.username || url.password || !/^https?:$/.test(url.protocol)) throw Error()
      out.push({ href: url.href, label })
    } catch {
      out.push(label)
    }
    if (tail) out.push(tail)
  }
  return out
}
// One to three emoji and nothing else are shown large, like in messengers.
const EMOJI_ONLY =
  /^(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\s]|\u200d|\ufe0f|\u20e3)+$/u
export function bigEmoji(text: string) {
  const t = text.trim()
  if (!t || !EMOJI_ONLY.test(t) || !/\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(t))
    return false
  const count =
    typeof Intl.Segmenter === 'function'
      ? [...new Intl.Segmenter('ru', { granularity: 'grapheme' }).segment(t.replace(/\s/g, ''))].length
      : Math.ceil([...t.replace(/\s/g, '')].length / 2)
  return count <= 3
}
