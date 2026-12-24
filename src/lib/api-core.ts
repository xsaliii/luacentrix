export const DENIED_SOURCE = "You don't have access to view source code."

export function parsePlaceIds(value: string): number[] {
  if (typeof value !== 'string' || value.length > 500) return []
  const result: number[] = []
  for (const part of value.split(',')) {
    const text = part.trim()
    if (!text) continue
    if (!/^\d{1,10}$/.test(text)) return []
    const id = Number(text)
    if (!Number.isSafeInteger(id) || id <= 0) return []
    if (!result.includes(id)) result.push(id)
  }
  return result
}

export function hashToken(input: string): string {
  let hash = 2166136261
  for (let index = 0; index < input.length; index++) {
    hash ^= input.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

export function escapeLuaString(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let result = ''
  for (const byte of bytes) {
    if (byte === 92) result += '\\\\'
    else if (byte === 34) result += '\\"'
    else if (byte === 10) result += '\\n'
    else if (byte === 13) result += '\\r'
    else if (byte >= 32 && byte < 127) result += String.fromCharCode(byte)
    else result += `\\${byte.toString().padStart(3, '0')}`
  }
  return result
}

export async function sha1hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input)
  const digest = await crypto.subtle.digest('SHA-1', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function sha256hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function signData(data: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data))
  return Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, '0')).join('')
}

export function buildLoader(options: {
  base: string
  scriptIds: string[]
  placeIds: string
  keyName?: string
}): string {
  const base = escapeLuaString(options.base.replace(/\/$/, ''))
  const ids = options.scriptIds.slice(0, 50).map(id => escapeLuaString(id))
  const places = parsePlaceIds(options.placeIds)
  const keyName = escapeLuaString(options.keyName ?? 'LuaCentrixKey')
  const placeBlock = places.length
    ? `local PLACE_IDS={${places.join(',')}}\nlocal allowed=false\nfor _,id in ipairs(PLACE_IDS) do if game.PlaceId==id then allowed=true break end end\nif not allowed then game:GetService("Players").LocalPlayer:Kick("Game not supported") return end\n`
    : ''
  const list = ids.map(id => `"${id}"`).join(',')
  return `local BASE="${base}"\nlocal IDS={${list}}\n${placeBlock}local KEY=getgenv and getgenv()["${keyName}"] or ""\nif tostring(KEY)=="" then error("LuaCentrix: set getgenv().${keyName} to your key",0) end\nlocal hwid="unknown"\npcall(function() local s=game:GetService("RbxAnalyticsService") if s and s.GetClientId then hwid=tostring(s:GetClientId()) end end)\nlocal url=BASE.."/api/key/verify?key="..KEY.."&scriptid="..IDS[1].."&hwid="..hwid.."&placeid="..tostring(game.PlaceId)\nlocal response=game:HttpGet(url)\nlocal status,expiry,token=tostring(response):match("^([^|]+)|([^|]+)|(.+)$")\nif status~="ACTIVE" then error("LuaCentrix: "..tostring(status),0) end\nif not token or #token<16 then error("LuaCentrix: invalid session",0) end\npcall(function() local cfg=game:HttpGet(BASE.."/api/key/config?key="..KEY.."&scriptid="..IDS[1].."&hwid="..hwid.."&placeid="..tostring(game.PlaceId)); local ok,decoded=pcall(function() return game:GetService("HttpService"):JSONDecode(tostring(cfg)) end); if ok and type(decoded)=="table" and decoded.status=="ACTIVE" then getgenv().LuaCentrixFeatures=decoded.features or {}; getgenv().LuaCentrixConfig=decoded.config or {}; getgenv().LuaCentrixConfigVersion=decoded.configVersion or 1 end end)\ntask.spawn(function() while true do task.wait(90); local hb=game:HttpGet(BASE.."/api/key/heartbeat?key="..KEY.."&scriptid="..IDS[1].."&hwid="..hwid.."&placeid="..tostring(game.PlaceId)); local hs,he,ht=tostring(hb):match("^([^|]+)|([^|]+)|(.+)$"); if hs=="ACTIVE" and ht then token=ht else game:GetService("Players").LocalPlayer:Kick("LuaCentrix: access denied") return end end end)\nfor _,id in ipairs(IDS) do\nlocal payload=game:HttpGet(BASE.."/p/"..id.."?token="..token.."&hwid="..hwid.."&placeid="..tostring(game.PlaceId))\nif payload=="You don't have access to view source code." then error("LuaCentrix: access denied",0) end\nlocal run=loadstring(payload) if run then run() end\nend\n`
}
