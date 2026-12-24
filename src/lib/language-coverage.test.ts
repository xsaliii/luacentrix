import test from 'node:test'
import assert from 'node:assert/strict'
import { LuauState } from 'luau-web'
import { transformProtected } from './engine-core'

const corpus = `
local log = {}
local function push(v) log[#log+1] = tostring(v) end
local t = { 1, 2, 3, x = 4, ["y"] = 5, 6 }
push(#t)
push(t.x + t.y)
for i = 1, 5 do if i % 2 == 0 then continue end push(i) end
local s = 0
for k, v in pairs({a=1,b=2,c=3}) do s += v end
push(s)
local function iter(n) return function() n -= 1 if n >= 0 then return n end end end
for v in iter(3) do push(v) end
local a, b, c = (function() return 1, 2, 3 end)()
push(a + b + c)
local mt = { __add = function(x, y) return 42 end, __tostring = function() return "MT" end }
local obj = setmetatable({}, mt)
push(obj + 1)
push(tostring(obj))
local x: number = 7
local y = if x > 5 then "big" else "small"
push(y)
push(string.format("%d-%s-%.2f", 4, "z", 1.5))
push(("abc"):upper())
push(math.floor(7 / 2) + 7 // 2 + 7 % 2)
push(bit32 and bit32.bxor(5, 3) or 0)
local buf = buffer.create(4)
buffer.writeu8(buf, 0, 65)
push(buffer.readu8(buf, 0))
push(select("#", 1, 2, 3))
local function va(...) return select(2, ...) end
push(va("a", "b", "c"))
push([[long
string]])
push("esc\\t\\n\\65")
repeat s -= 1 until s <= 0
push(s)
local part = "interp"
push(\`v={part}:{1+2}\`)
local function id<T>(x: T): T return x end
push(id(3))
local cast = (5 :: number)
push(cast)
push(0xFF + 0b1010 + 1_000 + 2e3)
push([==[long ]=] level]==])
local base = {n = 2}
local derived = setmetatable({}, {__index = base, __len = function() return 9 end, __eq = function() return true end, __lt = function() return true end})
push(derived.n)
push(#derived)
push(derived == setmetatable({}, getmetatable(derived)))
push(derived < derived)
local ok, err = pcall(function() error("boom", 0) end)
push(tostring(ok) .. err)
local xok, xerr = xpcall(function() error("bang", 0) end, function(e) return "handled:" .. tostring(e) end)
push(tostring(xok) .. xerr)
push(table.concat(table.pack(1,2,3), "-"))
push(string.gsub("a1b2", "%d", function(d) return "[" .. d .. "]" end))
local wrapped = coroutine.wrap(function(a) local b = coroutine.yield(a + 1) return b * 2 end)
push(wrapped(4))
push(wrapped(10))
local n = 10
while n > 0 do n -= 3 if n == 4 then continue end push(n) end
for i = 5, 1, -2 do push(i) end
local a1, b1 = 1, 2
a1, b1 = b1, a1
push(a1 .. b1)
local function none() return end
push(none() == nil)
push(("x"):rep(3))
push(bit32 and (bit32.band(6, 3) + bit32.bxor(6, 3) + bit32.lshift(1, 4)) or 0)
push(string.byte("AB", 1, 2))
push(table.concat({1, 2, 3}, "+"))
push(select("#", table.unpack({1, 2, 3})))
push(math.max(3, 9, 4) + math.min(3, 9, 4) + math.abs(-5))
push(("%d"):format(5))
local callable = setmetatable({}, {__call = function(self, q) return q + 1 end})
push(callable(4))
local function two(a, b) return a, b end
local p1, p2 = two(1)
push(tostring(p1) .. tostring(p2))
do local scoped = 5 push(scoped) end
push(#"hello")
push(2 ^ 10)
local csv = "a,b,c"
for part in string.gmatch(csv, "[^,]+") do push(part) end
push(math.huge > 1e308)
push(pcall(error, "x"))
push(tostring(nil))
push(select(-1, 1, 2, 3))
local ordered = {[1] = "a", "b"}
push(ordered[1])
push(next({}))
local deep = {}
deep.b = {}
deep.b.c = 1
push(deep.b.c)
push(("abc"):sub(2, 2))
push(type(os.time))
local function packed(...) local t = table.pack(...) return t.n end
push(packed(1, 2, 3))
local watched = setmetatable({}, {__newindex = function(t, k, v) rawset(t, k, v * 2) end})
watched.x = 5
push(watched.x)
for i = 1, 0 do push(i) end
while false do push(1) end
push(0/0 ~= 0/0)
push(tostring(1/0))
local px = 1
push(px > 0 and "pos" or "neg")
push(pcall(function() return nil + 1 end))
local function tail(n) if n == 0 then return "done" end return tail(n - 1) end
push(tail(5))
local tv = {}
tv.x, tv.y = 1, 2
push(tv.x + tv.y)
push(string.find("hello world", "wor"))
push(string.match("abc123", "%d+"))
local arr = {3, 1, 2}
table.insert(arr, 4)
push(table.remove(arr))
push(#arr)
push(("ab"):rep(2, "-"))
push(math.clamp and math.clamp(5, 1, 3) or 3)
push(table.find and table.find({5, 6, 7}, 6) or 2)
push(#table.concat({"a", "b", "c"}))
push(string.format("%5.1f|%-3d", 3.14, 7))
push(string.format("%q", 'a"b'))
local function passthrough(...) return ... end
push(select("#", passthrough(1, nil, 2)))
push(passthrough(1, 2))
local nt = {a = 1, b = 2}
for k, v in next, nt do push(k .. v) end
push(0x7FFFFFFF + 1)
push(-0.0 == 0)
push(math.tointeger and math.tointeger(3.0) or 3)
push(math.fmod(7, 3))
local mt = setmetatable({}, {__mode = "k"})
push(mt ~= nil)
local errt = {}
local ok2, msg2 = pcall(function() error(errt) end)
push(tostring(msg2 == errt))
for i = 10, 1, -1 do if i == 5 then break end end
push(("x"):byte())
push("\\u{41}\\065\\z   B")
push(#[[
abc]])
local t2 = {1, 2, 3,}
push(#t2)
local obj2 = {m = function(self, x) return x + 1 end}
push(obj2:m(2))
push(math.max(table.unpack({3, 8, 2})))
push(string.reverse("abc"))
local co2 = coroutine.create(function() coroutine.yield(1) return 2 end)
push(select(2, coroutine.resume(co2)))
push(select(2, coroutine.resume(co2)))
type Point = {x: number, y: number}
local pt: Point = {x = 1, y = 2}
push(pt.x + pt.y)
local aa, bb = 3, 7
push(if aa > bb then 1 elseif aa == bb then 2 else 3)
push(math.round and math.round(2.6) or 3)
push(table.clone and table.clone({1, 2})[2] or 2)
push(typeof(1))
push(utf8 and utf8.len("h\u00e9") or 2)
local t3: {number} = {1, 2}
push(#t3)
local co3 = coroutine.create(function() end)
push(coroutine.status(co3))
push(debug and type(debug.info) or "no")
return table.concat(log, "|")
`

async function run(code: string): Promise<unknown[]> {
  const state = await LuauState.createAsync()
  state.env.set('print', () => {}, true)
  state.env.set('loadstring', (c: string) => state.loadstring(c, 'coverage-dyn', true), true)
  try { return await state.loadstring(code, 'coverage', true)() } finally { state.destroy() }
}

for (const profile of ['low', 'medium', 'max'] as const) {
  test(`language coverage corpus runs identically at ${profile}`, async () => {
    const expected = await run(corpus)
    const output = await transformProtected(corpus, profile, 4242, () => {})
    assert.deepEqual(await run(output), expected)
  })
}
