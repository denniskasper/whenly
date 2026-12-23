/** The fields of a submitted form. A repeated field holds a list. */
export type FormFields = Record<string, unknown>

/** Every text entered in a field, without surrounding spaces. */
export function texts(field: unknown): string[] {
  const values: unknown[] = Array.isArray(field) ? field : [field]
  // Browsers send a line break as two characters, but count it as one towards a limit.
  return values.map((value) => (typeof value === 'string' ? value.replaceAll('\r\n', '\n').trim() : ''))
}

export function firstText(field: unknown): string {
  return texts(field)[0] ?? ''
}

/** Tells someone to shorten what they entered. */
export function tooLong(what: string, text: string, limit: number): string {
  const count = (length: number) => length.toLocaleString('en-GB')
  return `Shorten ${what} to ${count(limit)} characters. It has ${count(text.length)}.`
}
