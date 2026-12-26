const natural = [0, 2, 4, 5, 7, 9, 11]
const sharps = [3, 0, 4, 1, 5, 2, 6]
function signature(letter: number, fifths: number) {
  const order = sharps.indexOf(letter)
  return order < fifths ? 1 : order >= 7 + fifths ? -1 : 0
}

export function spell(pitch: number, fifths: number) {
  // Prefer a key diatonic spelling, including E#, B#, Cb and Fb.
  for (let letter = 0; letter < 7; letter++) {
    const alter = signature(letter, fifths)
    const diff = pitch - natural[letter] - alter
    if (diff % 12 === 0) return { line: (diff / 12) * 7 + letter, alter, key: alter }
  }
  const pc = pitch % 12
  const flat = fifths < 0 || (fifths === 0 && (pc === 3 || pc === 10))
  const alter = natural.includes(pc) ? 0 : flat ? -1 : 1
  const letter = natural.indexOf(pc - alter)
  return { line: Math.floor(pitch / 12) * 7 + letter, alter, key: signature(letter, fifths) }
}
