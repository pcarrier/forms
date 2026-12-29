import std/[json, monotimes, tables, times]

proc frequencies(words: seq[string]): Table[string, int] =
  for word in words:
    inc result.mgetOrPut(word, 0)

proc powers(samples, coefficients: seq[float64]): seq[float64] =
  for k in coefficients:
    var a, b = 0.0
    for x in samples:
      let c = k * b - a + x
      a = b
      b = c
    result.add(b * b + a * a - (a * b) * k)

# Only the calculation is timed. Exchange one job and result per line.
template measure(job: untyped) =
  let start = getMonoTime()
  let answer = job
  let ms = (getMonoTime() - start).inNanoseconds.float64 / 1e6
  echo %*{"ms": ms, "result": answer}
  stdout.flushFile()

for line in stdin.lines:
  let input = parseJson(line)
  if input.hasKey("words"):
    let words = input["words"].to(seq[string])
    measure frequencies(words)
  else:
    let samples = input["samples"].to(seq[float64])
    let coefficients = input["coefficients"].to(seq[float64])
    measure powers(samples, coefficients)
