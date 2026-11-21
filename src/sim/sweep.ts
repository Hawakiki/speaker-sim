/** fMin ~ fMax 로그 간격 주파수 [Hz] (양 끝 포함). */
export function logFrequencies(fMin = 10, fMax = 20000, pointsPerOctave = 48): Float64Array {
  const n = Math.max(2, Math.round(Math.log2(fMax / fMin) * pointsPerOctave) + 1)
  const f = new Float64Array(n)
  const ratio = fMax / fMin
  for (let i = 0; i < n; i++) f[i] = fMin * ratio ** (i / (n - 1))
  return f
}
