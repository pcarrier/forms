# frozen_string_literal: true

# Reference implementations for cruby.mjs. The same CRuby process serves all runs.
require "json"
abort "This benchmark needs CRuby" unless RUBY_ENGINE == "ruby"

def factorial(n)
  result = 1
  while n > 1
    result *= n
    n -= 1
  end
  result
end

def fibonacci(n)
  n > 1 ? fibonacci(n - 1) + fibonacci(n - 2) : n
end

MASK = (1 << 64) - 1

def prng
  x = 1
  Array.new(10) do
    x ^= x >> 12
    x ^= (x << 25) & MASK
    x ^= x >> 27
    (x * 2_685_821_657_736_338_717) & MASK
  end
end

SIZE = 128
CELLS = SIZE * SIZE
SCALE = 4
PIXELS = SIZE * SCALE

def square(i)
  row, x = i.divmod(SIZE)
  west = row * SIZE + (x - 1) % SIZE
  east = row * SIZE + (x + 1) % SIZE
  [(west - SIZE) % CELLS, (west + SIZE) % CELLS, west,
   (east - SIZE) % CELLS, (east + SIZE) % CELLS, east,
   (i - SIZE) % CELLS, (i + SIZE) % CELLS, i]
end

def life(board, generation)
  rects = [[0, 0, PIXELS, PIXELS, "#111111"]]
  (SCALE - 1).step(PIXELS - 1, SCALE) { |x| rects << [x, 0, 1, PIXELS, "#222222"] }
  (SCALE - 1).step(PIXELS - 1, SCALE) { |y| rects << [0, y, PIXELS, 1, "#222222"] }

  # Like life.stor, count each live cell in its own square and reuse survivors.
  following = {}
  board.values.flatten(1).tally.each do |i, count|
    if (neighbors = board[i])
      if count == 3 || count == 4
        following[i] = neighbors
        color = "#ffffff"
      else
        color = "#ffff00"
      end
    elsif count == 3
      following[i] = square(i)
      color = "#5599ff"
    else
      next
    end
    y, x = i.divmod(SIZE)
    rects << [x * SCALE, y * SCALE, SCALE - 1, SCALE - 1, color]
  end
  labels = [["population", board.size.to_s], ["generation", generation.to_s], ["pause", "pause"],
            ["width", SIZE.to_s], ["height", SIZE.to_s], ["scale", "#{SCALE} px"], ["fps", "∞"]]
  packet = ["YIELDED", "", { width: PIXELS, height: PIXELS, delay: 0, rects:, labels: }]
  [following, JSON.generate(packet)]
end

$stdout.sync = true
puts RUBY_DESCRIPTION
$stdin.each_line do |line|
  name, batch, cells = JSON.parse(line)
  board = cells&.to_h { |i| [i, square(i)] }
  start = Process.clock_gettime(Process::CLOCK_MONOTONIC, :nanosecond)
  results = case name
            when "factorial" then Array.new(batch) { factorial(20) }
            when "fibonacci" then Array.new(batch) { fibonacci(25) }
            when "prng" then Array.new(batch) { prng }
            when "life"
              Array.new(batch) do |i|
                board, packet = life(board, i + 3)
                packet
              end
            end
  elapsed = Process.clock_gettime(Process::CLOCK_MONOTONIC, :nanosecond) - start
  # Preserve U64s exactly when sending results to Node for comparison.
  results = results.flatten.map(&:to_s) unless name == "life"
  puts JSON.generate([elapsed, results])
end
