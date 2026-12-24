local acc = 0
local xs = 0.0
for i = 1, 14800000 do
  local a = i * 3 + 7
  local b = a - (i % 13)
  local c = b * 2 - a
  acc = acc + c
  xs = xs + a * 0.5 - b * 0.25
end
local total = 0
for i = 1, 1000 do
  total = total + ((acc * i) % 1000003) - (i * i)
end
print("acc", acc)
print("xs", string.format("%.4f", xs))
print("total", total)
