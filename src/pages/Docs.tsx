import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { IconArrowLeft, IconArrowRight, IconBook, IconBracketsContain, IconCheck, IconChevronDown, IconCode, IconCopy, IconDownload, IconInfoCircle, IconKey, IconLock, IconServer, IconShieldCheck, IconTerminal2, IconTool } from '@tabler/icons-react'
import { Badge, Card, IconButton, LinkButton, SegmentedControl, Select, useNotify } from '../components/ui'
import { CTASection } from '../components/Premium'
import { ENVIRONMENT, SITE, WORKSPACE_LABEL, FAQ } from '../lib/siteContent'
import PublicShell from '../components/PublicShell'

const BASE = 'https://lua.getcentrix.online'

type DocsLocale = 'en' | 'th'
const DOC_LOCALES: { id: DocsLocale; label: string }[] = [{ id: 'en', label: 'English' }, { id: 'th', label: 'ไทย' }]
const DocsLocaleContext = createContext<DocsLocale>('en')
const GROUP_TH: Record<string, string> = { 'Getting Started': 'เริ่มต้นใช้งาน', 'Guides & Reference': 'คู่มือและอ้างอิง' }
function useDocsLocale() { return useContext(DocsLocaleContext) }

function DocsFlag({ code }: { code: DocsLocale }) {
  if (code === 'th') return <svg className="docs-lang-flag" width="18" height="12" viewBox="0 0 18 12" aria-hidden="true" focusable="false"><rect width="18" height="2" rx="1" fill="#A51931" /><rect y="2" width="18" height="2" fill="#F4F5F8" /><rect y="4" width="18" height="4" fill="#2D2A4A" /><rect y="8" width="18" height="2" fill="#F4F5F8" /><rect y="10" width="18" height="2" rx="1" fill="#A51931" /></svg>
  return <svg className="docs-lang-flag" width="18" height="12" viewBox="0 0 18 12" aria-hidden="true" focusable="false"><clipPath id="docsFlagEnClip"><rect width="18" height="12" rx="2" /></clipPath><g clipPath="url(#docsFlagEnClip)"><rect width="18" height="12" fill="#012169" /><path d="M0 0L18 12M18 0L0 12" stroke="#FFFFFF" strokeWidth="2.6" /><path d="M0 0L18 12M18 0L0 12" stroke="#C8102E" strokeWidth="1" /><rect x="7" width="4" height="12" fill="#FFFFFF" /><rect y="4" width="18" height="4" fill="#FFFFFF" /><rect x="7.8" width="2.4" height="12" fill="#C8102E" /><rect y="4.8" width="18" height="2.4" fill="#C8102E" /></g></svg>
}

function DocsLanguageSwitch({ locale, onChange }: { locale: DocsLocale; onChange: (locale: DocsLocale) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const th = locale === 'th'
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false) }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onPointerDown); document.removeEventListener('keydown', onKey) }
  }, [open])
  return <div className="docs-lang-switch" ref={ref}>
    <button type="button" className="docs-lang-button" aria-haspopup="listbox" aria-expanded={open} aria-label={th ? 'เปลี่ยนภาษา' : 'Language'} onClick={() => setOpen(value => !value)}>
      <DocsFlag code={locale} /><span>{th ? 'ไทย' : 'English'}</span><IconChevronDown size={14} aria-hidden="true" />
    </button>
    {open && <div className="docs-lang-menu" role="listbox" aria-label={th ? 'เลือกภาษา' : 'Select language'}>
      {DOC_LOCALES.map(item => <button key={item.id} type="button" role="option" aria-selected={locale === item.id} className="docs-lang-option" onClick={() => { onChange(item.id); setOpen(false) }}><DocsFlag code={item.id} /><span>{item.label}</span>{locale === item.id && <IconCheck size={15} aria-hidden="true" />}</button>)}
    </div>}
  </div>
}

const jsExample = [
  '// Node.js 18+ or any modern browser. No dependencies.',
  'const BASE = "' + BASE + '";',
  '',
  'export async function checkKey(key, scriptId, hwid) {',
  '  const url = new URL(BASE + "/api/key/check");',
  '  url.searchParams.set("key", key);',
  '  url.searchParams.set("scriptid", scriptId);',
  '  url.searchParams.set("hwid", hwid);',
  '',
  '  let res;',
  '  try {',
  '    res = await fetch(url, { signal: AbortSignal.timeout(10000) });',
  '  } catch {',
  '    throw new Error("Network error: could not reach the license server.");',
  '  }',
  '  if (res.status === 429) throw new Error("Rate limited. Wait and retry.");',
  '  const data = await res.json();',
  '  if (data.status !== "ACTIVE") {',
  '    // Every failure (unknown, paused, expired, wrong device...) is DENIED.',
  '    throw new Error("Access denied.");',
  '  }',
  '  return data; // { status, auth_expire, note, tier, signature, token }',
  '}',
  '',
  'const result = await checkKey(',
  '  process.env.LC_KEY,      // never hardcode real keys in shipped code',
  '  "<scriptId>",',
  '  "<stable-device-id>",    // persisted per machine, see HWID guidance below',
  ');',
  'if (result.auth_expire === 0) console.log("Lifetime key");',
  'else console.log("Key valid until", new Date(result.auth_expire).toISOString());',
].join('\n')

const pythonExample = [
  '# Python 3.8+, standard library only.',
  'import json',
  'import os',
  'import urllib.error',
  'import urllib.parse',
  'import urllib.request',
  '',
  'BASE = "' + BASE + '"',
  '',
  '',
  'def check_key(key: str, script_id: str, hwid: str) -> dict:',
  '    params = urllib.parse.urlencode({',
  '        "key": key,',
  '        "scriptid": script_id,',
  '        "hwid": hwid,',
  '    })',
  '    url = BASE + "/api/key/check?" + params',
  '    try:',
  '        with urllib.request.urlopen(url, timeout=10) as response:',
  '            data = json.load(response)',
  '    except urllib.error.HTTPError as exc:',
  '        if exc.code == 429:',
  '            raise RuntimeError("Rate limited. Wait and retry.") from exc',
  '        raise RuntimeError(f"License server HTTP {exc.code}") from exc',
  '    except urllib.error.URLError as exc:',
  '        raise RuntimeError("Network error: could not reach license server") from exc',
  '    if data.get("status") != "ACTIVE":',
  '        raise RuntimeError("Access denied.")',
  '    return data',
  '',
  '',
  'result = check_key(',
  '    os.environ["LC_KEY"],  # never hardcode real keys in shipped code',
  '    "<scriptId>",',
  '    "<stable-device-id>",  # persisted per machine, see HWID guidance below',
  ')',
  'print("Key valid until", result["auth_expire"])  # 0 means lifetime key',
].join('\n')

const cppExample = [
  '// C++17 with libcurl. Build: g++ -std=c++17 check.cpp -lcurl -o check',
  '// For full JSON parsing, drop in nlohmann/json (single header);',
  '// this example extracts the two fields a gate needs with no extra deps.',
  '#include <curl/curl.h>',
  '#include <cstdlib>',
  '#include <iostream>',
  '#include <string>',
  '',
  'static size_t onWrite(char* ptr, size_t size, size_t n, void* ud) {',
  '  static_cast<std::string*>(ud)->append(ptr, size * n);',
  '  return size * n;',
  '}',
  '',
  'static std::string escaped(CURL* curl, const std::string& value) {',
  '  char* out = curl_easy_escape(curl, value.c_str(), (int)value.size());',
  '  std::string result = out ? out : value;',
  '  if (out) curl_free(out);',
  '  return result;',
  '}',
  '',
  'int main(int argc, char** argv) {',
  '  if (argc < 4) {',
  '    std::cerr << "usage: check <key> <scriptId> <deviceId>\\n";',
  '    return 2;',
  '  }',
  '  CURL* curl = curl_easy_init();',
  '  if (!curl) return 1;',
  '  std::string url = std::string("' + BASE + '/api/key/check?key=") +',
  '      escaped(curl, argv[1]) + "&scriptid=" + escaped(curl, argv[2]) +',
  '      "&hwid=" + escaped(curl, argv[3]);',
  '  std::string body;',
  '  curl_easy_setopt(curl, CURLOPT_URL, url.c_str());',
  '  curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, onWrite);',
  '  curl_easy_setopt(curl, CURLOPT_WRITEDATA, &body);',
  '  curl_easy_setopt(curl, CURLOPT_TIMEOUT, 10L);',
  '  if (curl_easy_perform(curl) != CURLE_OK) {',
  '    std::cerr << "Network error.\\n";',
  '    curl_easy_cleanup(curl);',
  '    return 1;',
  '  }',
  '  long httpCode = 0;',
  '  curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &httpCode);',
  '  curl_easy_cleanup(curl);',
  '  if (httpCode == 429) { std::cerr << "Rate limited.\\n"; return 1; }',
  '  if (body.find("\\"ACTIVE\\"") == std::string::npos) {',
  '    std::cerr << "Access denied.\\n";',
  '    return 1;',
  '  }',
  '  const auto pos = body.find("\\"auth_expire\\":");',
  '  long long expiry = pos == std::string::npos ? 0 : std::strtoll(body.c_str() + pos + 14, nullptr, 10);',
  '  std::cout << (expiry == 0 ? "Lifetime key" : "Key valid until " + std::to_string(expiry)) << "\\n";',
  '  return 0;',
  '}',
].join('\n')

const rustExample = [
  '// Cargo.toml dependencies:',
  '//   tokio = { version = "1", features = ["full"] }',
  '//   reqwest = { version = "0.12", features = ["json"] }',
  '//   serde = { version = "1", features = ["derive"] }',
  'use serde::Deserialize;',
  '',
  'const BASE: &str = "' + BASE + '";',
  '',
  '#[derive(Debug, Deserialize)]',
  'struct KeyCheck {',
  '    status: String,',
  '    auth_expire: i64, // Unix milliseconds; 0 = lifetime key',
  '    tier: Option<String>,',
  '    token: Option<String>, // 10-minute session token',
  '}',
  '',
  'async fn check_key(client: &reqwest::Client, key: &str, script_id: &str, hwid: &str)',
  '    -> Result<KeyCheck, Box<dyn std::error::Error>>',
  '{',
  '    let data: KeyCheck = client',
  '        .get(format!("{BASE}/api/key/check"))',
  '        .query(&[("key", key), ("scriptid", script_id), ("hwid", hwid)])',
  '        .timeout(std::time::Duration::from_secs(10))',
  '        .send()',
  '        .await?',
  '        .error_for_status()? // 429 and 5xx surface here',
  '        .json()',
  '        .await?;',
  '    if data.status != "ACTIVE" {',
  '        // Every failure (unknown, paused, expired, wrong device...) is DENIED.',
  '        return Err("Access denied.".into());',
  '    }',
  '    Ok(data)',
  '}',
  '',
  '#[tokio::main]',
  'async fn main() -> Result<(), Box<dyn std::error::Error>> {',
  '    let key = std::env::var("LC_KEY")?; // never hardcode real keys',
  '    let client = reqwest::Client::new();',
  '    let result = check_key(&client, &key, "<scriptId>", "<stable-device-id>").await?;',
  '    println!("tier={:?} valid-until={}", result.tier, result.auth_expire);',
  '    Ok(())',
  '}',
].join('\n')

const premiumJs = [
  'const data = await checkKey(key, scriptId, hwid);',
  'const isPremium = data.status === "ACTIVE" && data.tier === "premium";',
  'if (!isPremium) denyAccess(); // a valid free key is NOT premium',
].join('\n')

const premiumPy = [
  'data = check_key(key, script_id, hwid)',
  'is_premium = data["status"] == "ACTIVE" and data.get("tier") == "premium"',
  'if not is_premium:',
  '    deny_access()  # a valid free key is NOT premium',
].join('\n')

const premiumCpp = [
  '// With the full check above, also look for the tier field:',
  'bool isPremium = body.find("\\"ACTIVE\\"") != std::string::npos',
  '                && body.find("\\"\\"premium\\"\\"") != std::string::npos;',
  '// Prefer a real JSON parser (nlohmann/json) over substring searches',
  '// once your gate logic grows beyond status+tier.',
].join('\n')

const premiumRust = [
  'let data = check_key(&client, key, script_id, hwid).await?;',
  'let is_premium = data.status == "ACTIVE" && data.tier.as_deref() == Some("premium");',
  'if !is_premium { return Err("Premium access required.".into()); }',
].join('\n')

const checkpointsJs = [
  '// Reward progress for the session that issued this key.',
  'const res = await fetch(BASE + "/api/key/checkpoints?key=" + encodeURIComponent(key));',
  'const progress = await res.json();',
  '// { completed: 2, total: 3, steps: [{ index, provider, label, status }] }',
  'if (progress.completed < progress.total) {',
  '  // still gated: send the user back through the remaining checkpoints',
  '}',
].join('\n')

const checkpointsPy = [
  '# Reward progress for the session that issued this key.',
  'import json, urllib.parse, urllib.request',
  'query = urllib.parse.urlencode({"key": key})',
  'with urllib.request.urlopen(BASE + "/api/key/checkpoints?" + query, timeout=10) as r:',
  '    progress = json.load(r)  # {"completed": 2, "total": 3, "steps": [...]}',
  'assert progress["completed"] >= progress["total"]  # still gated otherwise',
].join('\n')

const checkpointsCpp = [
  '// GET /api/key/checkpoints?key=<key> returns JSON like:',
  '// {"completed":2,"total":3,"steps":[{"index":0,"provider":"Linkvertise",...}]}',
  '// With libcurl + a substring scan (fine for a progress gate):',
  'const bool done = body.find("\\"completed\\":3") != std::string::npos;',
  '// Parse real JSON (nlohmann/json) when you need per-step status.',
].join('\n')

const checkpointsRust = [
  '// GET /api/key/checkpoints?key=<key>',
  '#[derive(Debug, Deserialize)]',
  'struct Progress { completed: u32, total: u32, steps: Vec<Step> }',
  'let progress: Progress = client.get(format!("{BASE}/api/key/checkpoints"))',
  '    .query(&[("key", key)]).send().await?.json().await?;',
  'if progress.completed < progress.total { /* still gated */ }',
].join('\n')

type DocsLang = 'js' | 'python' | 'cpp' | 'rust'
const LANG_OPTIONS = [
  { value: 'js', label: 'JavaScript' },
  { value: 'python', label: 'Python' },
  { value: 'cpp', label: 'C++' },
  { value: 'rust', label: 'Rust' },
]
const LANG_NAMES: Record<DocsLang, string> = { js: 'JavaScript', python: 'Python', cpp: 'C++', rust: 'Rust' }
const FULL_EXAMPLES: Record<DocsLang, string> = { js: jsExample, python: pythonExample, cpp: cppExample, rust: rustExample }
const PREMIUM_EXAMPLES: Record<DocsLang, string> = { js: premiumJs, python: premiumPy, cpp: premiumCpp, rust: premiumRust }
const CHECKPOINT_EXAMPLES: Record<DocsLang, string> = { js: checkpointsJs, python: checkpointsPy, cpp: checkpointsCpp, rust: checkpointsRust }

const customKeyUiLua = [
  'local Players = game:GetService("Players")',
  'local player = Players.LocalPlayer',
  'local playerGui = player:WaitForChild("PlayerGui")',
  'local guiHost = playerGui',
  'pcall(function()',
  '  local coreGui = game:GetService("CoreGui")',
  '  if coreGui then',
  '    guiHost = coreGui',
  '  end',
  'end)',
  '',
  'local gui = Instance.new("ScreenGui")',
  'gui.Name = "LuaCentrixKeyUI"',
  'gui.ResetOnSpawn = false',
  'gui.DisplayOrder = 999',
  'gui.Parent = guiHost',
  '',
  'local frame = Instance.new("Frame")',
  'frame.AnchorPoint = Vector2.new(0.5, 0.5)',
  'frame.Position = UDim2.fromScale(0.5, 0.5)',
  'frame.Size = UDim2.fromOffset(360, 176)',
  'frame.BackgroundColor3 = Color3.fromRGB(17, 17, 19)',
  'frame.BorderSizePixel = 0',
  'frame.Active = true',
  'frame.Parent = gui',
  '',
  'local title = Instance.new("TextLabel")',
  'title.Position = UDim2.fromOffset(16, 12)',
  'title.Size = UDim2.fromOffset(328, 28)',
  'title.BackgroundTransparency = 1',
  'title.Font = Enum.Font.GothamBold',
  'title.TextSize = 18',
  'title.TextColor3 = Color3.fromRGB(244, 246, 247)',
  'title.Text = "Enter your key"',
  'title.Parent = frame',
  '',
  'local box = Instance.new("TextBox")',
  'box.Position = UDim2.fromOffset(16, 48)',
  'box.Size = UDim2.fromOffset(328, 40)',
  'box.BackgroundColor3 = Color3.fromRGB(30, 30, 34)',
  'box.BorderSizePixel = 0',
  'box.Font = Enum.Font.Gotham',
  'box.TextSize = 15',
  'box.TextColor3 = Color3.fromRGB(244, 246, 247)',
  'box.PlaceholderColor3 = Color3.fromRGB(150, 150, 158)',
  'box.PlaceholderText = "lc_key_..."',
  'box.ClearTextOnFocus = false',
  'box.Text = ""',
  'box.Parent = frame',
  '',
  'local submit = Instance.new("TextButton")',
  'submit.Position = UDim2.fromOffset(16, 100)',
  'submit.Size = UDim2.fromOffset(160, 38)',
  'submit.BackgroundColor3 = Color3.fromRGB(51, 218, 255)',
  'submit.BorderSizePixel = 0',
  'submit.Font = Enum.Font.GothamBold',
  'submit.TextSize = 15',
  'submit.TextColor3 = Color3.fromRGB(5, 20, 26)',
  'submit.Text = "Submit"',
  'submit.Parent = frame',
  '',
  'local cancel = Instance.new("TextButton")',
  'cancel.Position = UDim2.fromOffset(184, 100)',
  'cancel.Size = UDim2.fromOffset(160, 38)',
  'cancel.BackgroundColor3 = Color3.fromRGB(42, 42, 48)',
  'cancel.BorderSizePixel = 0',
  'cancel.Font = Enum.Font.GothamBold',
  'cancel.TextSize = 15',
  'cancel.TextColor3 = Color3.fromRGB(244, 246, 247)',
  'cancel.Text = "Cancel"',
  'cancel.Parent = frame',
  '',
  'local status = Instance.new("TextLabel")',
  'status.Position = UDim2.fromOffset(16, 144)',
  'status.Size = UDim2.fromOffset(328, 20)',
  'status.BackgroundTransparency = 1',
  'status.Font = Enum.Font.Gotham',
  'status.TextSize = 13',
  'status.TextColor3 = Color3.fromRGB(255, 120, 120)',
  'status.Text = ""',
  'status.Parent = frame',
  '',
  'local enteredKey = nil',
  'local cancelled = false',
  '',
  'local function submitKey()',
  '  local value = box.Text',
  '  if value == nil or value == "" then',
  '    status.Text = "Paste your key first."',
  '    return',
  '  end',
  '  enteredKey = value',
  'end',
  '',
  'submit.MouseButton1Click:Connect(submitKey)',
  'box.FocusLost:Connect(function(enterPressed)',
  '  if enterPressed then',
  '    submitKey()',
  '  end',
  'end)',
  'cancel.MouseButton1Click:Connect(function()',
  '  cancelled = true',
  'end)',
  '',
  'while enteredKey == nil and not cancelled do',
  '  task.wait()',
  'end',
  '',
  'if enteredKey then',
  '  getgenv().LuaCentrixKey = enteredKey',
  '  getgenv().LuaCentrixKeyReady = true',
  'else',
  '  getgenv().LuaCentrixKeyCancelled = true',
  'end',
  '',
  'gui:Destroy()',
].join('\n')


const KEYWORDS: Record<string, Set<string>> = {
  js: new Set('const let var function return async await new class import export from if else for while try catch throw typeof instanceof in of switch case break continue default do void delete yield static get set extends super this null undefined true false'.split(' ')),
  python: new Set('def return class import from as if elif else for while try except finally with lambda pass break continue and or not in is None True False raise yield async await global nonlocal assert del'.split(' ')),
  cpp: new Set('int void char bool double float long short unsigned const static_cast reinterpret_cast template typename class struct public private protected virtual override final namespace using new delete return if else for while do switch case break continue try catch throw this nullptr true false auto sizeof'.split(' ')),
  rust: new Set('fn let mut pub struct enum impl trait for in if else match return loop while break continue const static use mod crate self Self async await move ref type where unsafe true false'.split(' ')),
  lua: new Set('local function end if then else elseif for while do return break repeat until in and or not nil true false'.split(' ')),
  bash: new Set('if then else fi for while do done echo export local return'.split(' ')),
}

function highlightCode(text: string, lang: string): ReactNode[] {
  const keywords = KEYWORDS[lang] ?? KEYWORDS.js!
  const out: ReactNode[] = []
  let plain = ''
  const flush = () => { if (plain) { out.push(plain); plain = '' } }
  const push = (cls: string, value: string) => { flush(); out.push(<span key={out.length} className={cls}>{value}</span>) }
  let i = 0
  while (i < text.length) {
    const ch = text[i]!
    const nx = text[i + 1] ?? ''
    const lineComment = lang === 'lua' ? ch === '-' && nx === '-' : lang === 'python' || lang === 'bash' ? ch === '#' : ch === '/' && nx === '/'
    if (lineComment) {
      let j = text.indexOf('\n', i)
      if (j < 0) j = text.length
      push('tok-com', text.slice(i, j))
      i = j
      continue
    }
    if (ch === '/' && nx === '*' && lang !== 'lua') {
      const end = text.indexOf('*/', i + 2)
      const j = end < 0 ? text.length : end + 2
      push('tok-com', text.slice(i, j))
      i = j
      continue
    }
    if (lang === 'cpp' && ch === '#') {
      let j = text.indexOf('\n', i)
      if (j < 0) j = text.length
      push('tok-kw', text.slice(i, j))
      i = j
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      if (lang === 'rust' && ch === "'") {
        const match = /^'(\\.|[^'])'/.exec(text.slice(i))
        if (!match) { plain += ch; i += 1; continue }
        push('tok-str', match[0])
        i += match[0].length
        continue
      }
      let j = i + 1
      while (j < text.length) {
        if (text[j] === '\\') j += 2
        else if (text[j] === ch) { j += 1; break }
        else j += 1
      }
      push('tok-str', text.slice(i, j))
      i = j
      continue
    }
    if (/[0-9]/.test(ch)) {
      let j = i + 1
      while (j < text.length && /[0-9a-fA-FxXoObBeE._]/.test(text[j]!)) j += 1
      push('tok-num', text.slice(i, j))
      i = j
      continue
    }
    if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1
      while (j < text.length && /[A-Za-z0-9_]/.test(text[j]!)) j += 1
      const word = text.slice(i, j)
      const isCall = /^\s*\(/.test(text.slice(j))
      if (keywords.has(word)) push('tok-kw', word)
      else if (isCall) push('tok-fn', word)
      else plain += word
      i = j
      continue
    }
    plain += ch
    i += 1
  }
  flush()
  return out
}

function Code({ text, label, lang = 'bash' }: { text: string; label?: string; lang?: string }) {
  const notify = useNotify()
  const copy = async () => { try { await navigator.clipboard.writeText(text); notify('Copied.') } catch { notify('Clipboard unavailable.', true) } }
  return <div className="docs-code-wrap"><div className="docs-code-label"><span>{label ?? 'Example'}</span><IconButton label="Copy code" onClick={() => void copy()}><IconCopy size={15} aria-hidden="true" /></IconButton></div><pre className="docs-code" tabIndex={0}><code>{highlightCode(text, lang)}</code></pre></div>
}

function Table({ head, rows, label = 'Data table' }: { head: string[]; rows: string[][]; label?: string }) {
  return <div className="docs-table-wrap" tabIndex={0} role="region" aria-label={label}><table className="docs-table"><thead><tr>{head.map(h => <th key={h} scope="col">{h}</th>)}</tr></thead><tbody>{rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody></table></div>
}

function Param({ name, type, required, children }: { name: string; type: string; required?: boolean; children: ReactNode }) {
  return <div className="docs-param"><div className="docs-param-head"><code>{name}</code><span className="docs-param-type">{type}</span>{required && <Badge tone="warning">required</Badge>}</div><p>{children}</p></div>
}

function OverviewPage() {
  const th = useDocsLocale() === 'th'
  return <>
<p>{th ? 'LuaCentrix คือพื้นที่ทำงานสำหรับปกป้องและสร้างรายได้จากสคริปต์ Luau มีสองส่วนหลัก:' : 'LuaCentrix is a workspace for protecting and monetizing Luau scripts. It has two halves:'}</p>
          <ul className="docs-list">
            <li>{th ? <><strong>เครื่องมือ obfuscate</strong> — การปกป้องทำในเบราว์เซอร์ของคุณ ซอร์สไม่ถูกอัปโหลดไปประมวลผล มีในแผน Starter (50 บิลด์), Intermediate (100) และ Advance (300) แผน Free ไม่มี</> : <><strong>Obfuscation engine</strong> — protection runs in your browser. Source is never uploaded for processing. Included on Starter (50 builds), Intermediate (100), and Advance (300); not included on Free.</>}</li>
            <li>{th ? <><strong>เซิร์ฟเวอร์ลิขสิทธิ์</strong> — การเช็คคีย์ การผูกอุปกรณ์ (HWID) และการยืนยัน checkpoint ทำบนเซิร์ฟเวอร์ของเรา คีย์จึงใช้ได้เฉพาะตามที่ตั้งค่าไว้</> : <><strong>License servers</strong> — key checks, device (HWID) binding, and checkpoint verification run on our servers, so a key can only be used the way you configured it.</>}</li>
            <li>{th ? <><strong>แดชบอร์ดเวิร์กสเปซ</strong> — โปรเจกต์ สคริปต์ และคีย์ของคุณอยู่ในบัญชีแดชบอร์ด</> : <><strong>{WORKSPACE_LABEL} workspace</strong> — your projects, scripts, and keys live in your dashboard account.</>}</li>
          </ul>
          <p>{th ? 'ระบบคีย์เป็น HTTP API ไม่ได้จำกัดแค่ Roblox: โปรแกรมใด ๆ ที่ยิง HTTPS ได้ก็ validate คีย์ LuaCentrix และใช้เป็นประตูตรวจสอบของตัวเองได้ ตัว Roblox loader เป็นเพียงลูกค้าตัวหนึ่งของ API นี้ ไม่ใช่ตัว API เอง' : 'The key system is an HTTP API. It is not limited to Roblox: any program that can make an HTTPS request can validate a LuaCentrix key and use it as its own license gate. The Roblox loader is one client of this API, not the API itself.'}</p>
          <div className="docs-callout"><IconCheck size={18} aria-hidden="true" /><div><strong>{th ? 'ลองรัน Obfuscator' : 'Run the obfuscator'}</strong><p>{th ? 'เปิด /app/obfuscator อัปโหลดไฟล์ .lua หรือ .luau ไม่เกิน 1 MB เลือกโปรไฟล์แล้วรันเครื่องมือ ไฟล์จะไม่离开เบราว์เซอร์นี้ การรันที่จบสมบูรณ์แต่ละครั้งจะนับเข้าโควตาของแผน' : 'Open /app/obfuscator, upload a .lua or .luau file up to 1 MB, pick a profile, and run the engine. The file never leaves this browser. Each finished run counts against your plan allowance.'}</p></div></div>
          <div className="docs-callout"><IconInfoCircle size={18} aria-hidden="true" /><div><strong>{th ? 'อะไรบ้างที่อาจพลาดได้' : 'What can fail'}</strong><p>{th ? 'ผลลัพธ์ที่สร้างต้องถูกทดสอบใน executor ของคุณ คีย์ที่แชร์ข้ามเครื่องจะใช้ไม่ได้หลังถูกผูกอุปกรณ์ครั้งแรก ถ้าเซิร์ฟเวอร์สถานะติดต่อไม่ได้ สถานะองค์ประกอบจะรายงานเป็น unknown ไม่ใช่ล่ม' : 'Generated output must be tested in your executor. A key shared across devices fails after the first hardware binding. If the status service is unreachable, its component states are reported as unknown — not as an outage.'}</p></div></div>
          <div className="docs-callout"><IconCheck size={18} aria-hidden="true" /><div><strong>Base URL</strong><p>{th ? <>เอนด์พอยต์สาธารณะและ API ทั้งหมดอยู่ใต้ <code>{BASE}</code></> : <>All public and API endpoints are relative to <code>{BASE}</code>.</>}</p></div></div>
          <h3>{th ? 'ลำดับการทำงานของคำขอ' : 'How a request flows'}</h3>
          <ol className="docs-steps">
            <li>{th ? <>ผู้ใช้ตั้งค่า <code>getgenv().LuaCentrixKey</code> แล้วรันลิงก์ loader — ถ้ามีคีย์ตั้งไว้แล้ว loader จะข้ามหน้าต่างกรอกคีย์ไป verify เลย</> : <>Your user sets <code>getgenv().LuaCentrixKey</code> and runs the loader link. With a preset key the loader skips the key window entirely and verifies immediately.</>}</li>
            <li>{th ? 'ถ้ายังไม่มีคีย์ตั้งไว้ loader จะเปิดหน้าต่างกรอกคีย์ก่อน — custom UI ของคุณถ้ามีอัปโหลดไว้ ไม่อย่างนั้นเป็นหน้าต่างเริ่มต้น — แล้วรอให้ผู้ใช้กรอกคีย์เสร็จ' : 'With no preset key, the loader opens a key window first — your custom key UI if one is uploaded, otherwise the default — and waits for the user to finish entering their key.'}</li>
            <li>{th ? 'loader อ่าน HWID ของอุปกรณ์และยิงเช็คคีย์พร้อมคีย์ script ID, HWID และ place ID' : 'The loader reads the device HWID and calls the key check with the key, script ID, HWID, and place ID.'}</li>
            <li>{th ? 'ถ้าเช็คผ่าน เซิร์ฟเวอร์จะคืน session token อายุ 10 นาที loader ใช้ token นั้นแลกสคริปต์ที่ปกป้องของคุณแล้วรัน' : 'If the check passes, the server returns a 10-minute session token. The loader exchanges it for your protected script and runs it.'}</li>
            <li>{th ? 'ระหว่างเซสชันกำลังทำงาน loader จะเช็คซ้ำทุก 90 วินาทีเพื่อ refresh token เซสชันยาวจึงทำงานต่อได้' : 'While the session runs, the loader re-checks every 90 seconds to refresh the token, so long sessions keep working.'}</li>
          </ol>
          <p>{th ? 'ทุกอย่างหลังจากเช็คครั้งแรกจะผูกอยู่กับคีย์ สคริปต์ อุปกรณ์ และ place เดิม — token ที่ก๊อปไปเครื่องหรือเกมอื่นใช้ไม่ได้ และเอนด์พอยต์ payload จะปฏิเสธ' : 'Everything after the first check stays bound to the same key, script, device, and place — a token copied to another machine or game does not work, and the payload endpoint rejects it.'}</p>

  </>
}

function QuickstartPage() {
  const th = useDocsLocale() === 'th'
  return <>
<ol className="docs-steps">
            <li>{th ? <>เปิด <Link to="/login">/login</Link>{ENVIRONMENT.workspaceMode === 'local-preview' ? <> แล้วเลือก <strong>ใช้ {WORKSPACE_LABEL.toLowerCase()}</strong> หรือเข้าสู่ระบบด้วยคีย์เวิร์กสเปซ แดชบอร์ดทำงานในเบราว์เซอร์นี้</> : <> แล้วเข้าสู่ระบบด้วยคีย์เวิร์กสเปซของคุณ</>}</> : <>Open <Link to="/login">/login</Link>{ENVIRONMENT.workspaceMode === 'local-preview' ? <> and choose <strong>Use {WORKSPACE_LABEL.toLowerCase()}</strong>, or sign in with a workspace access key. The dashboard runs in this browser.</> : <> and sign in with your workspace access key.</>}</>}</li>
            <li>{th ? <>ไปที่ <Link to="/app/scripts">Scripts</Link> แล้วสร้างโปรเจกต์ โปรเจกต์จะแยกคีย์ สคริปต์ checkpoint และ place ID ออกจากกัน</> : <>Go to <Link to="/app/scripts">Scripts</Link> and create a project. Projects isolate keys, scripts, checkpoints, and place IDs.</>}</li>
            <li>{th ? <>อัปโหลดไฟล์ <code>.lua</code> หรือ <code>.luau</code> (ไม่เกิน 2.5 MB) ทุกครั้งที่อัปโหลดจะบันทึกเป็นเวอร์ชันใหม่ให้ย้อนกลับได้</> : <>Upload a <code>.lua</code> or <code>.luau</code> file (up to 2.5 MB). Each upload creates a saved version for rollback.</>}</li>
            <li>{th ? <>ไปที่ <Link to="/app/keys">Keys</Link> แล้วสร้างคีย์ตั้งแต่หนึ่งคีย์ขึ้นไป ตั้งระยะเวลาเป็นชั่วโมงและโน้ตได้ตามต้องการ</> : <>Go to <Link to="/app/keys">Keys</Link> and generate one or more keys with an optional duration in hours and a note.</>}</li>
            <li>{th ? <>ก๊อปลิงก์ loader ของสคริปต์จากการตั้งค่าโปรเจกต์/สคริปต์ แล้วส่งให้ผู้ใช้ ผู้ใช้ต้องตั้งค่า <code>getgenv().LuaCentrixKey</code> ก่อนรัน — หรือให้ custom key UI ของโปรเจกต์เก็บให้แทน</> : <>Copy the loader URL for your script from project/script settings and give it to users. Users set <code>getgenv().LuaCentrixKey</code> before running it.</>}</li>
            <li>{th ? <>ถ้าต้องการ ให้ obfuscate สคริปต์ที่ <Link to="/app/obfuscator">/app/obfuscator</Link> แล้วแทนที่ซอร์สที่อัปโหลดด้วยผลลัพธ์ที่ปกป้องแล้ว Obfuscator มีในแผน Starter ขึ้นไป (50/100/300 บิลด์) แผน Free ไม่มี</> : <>Optionally obfuscate the script at <Link to="/app/obfuscator">/app/obfuscator</Link> and replace the uploaded source with the protected output. The obfuscator is included on Starter and higher (50/100/300 builds); the Free plan does not include it.</>}</li>
          </ol>
          <h3>{th ? 'ทดสอบแบบครบวงจรครั้งแรก' : 'Your first end-to-end test'}</h3>
          <ul className="docs-list">
            <li>{th ? <>สร้างโปรเจกต์ แล้วอัปโหลดไฟล์ <code>.lua</code> ของคุณ จด script ID ไว้ การเช็คสามารถระบุขอบเขตด้วย ID นี้ได้</> : <>Create the project, then upload your <code>.lua</code> file. Note the script ID — checks can be scoped to it.</>}</li>
            <li>{th ? 'สร้างคีย์หนึ่งคีย์ด้วยระยะเวลาสั้น ๆ (24 ชั่วโมงเป็นการทดสอบแรกที่ปลอดภัย) พร้อมโน้ตชื่อผู้ทดสอบ' : 'Generate one key with a short duration (24 hours is a safe first test) and a note naming the tester.'}</li>
            <li>{th ? <>ก๊อปลิงก์ loader จากการตั้งค่าสคริปต์แล้วรันใน executor ของคุณหลังตั้งค่า <code>getgenv().LuaCentrixKey</code> เป็นคีย์นั้น</> : <>Copy the loader link from the script settings and run it in your executor after setting <code>getgenv().LuaCentrixKey</code> to that key.</>}</li>
            <li>{th ? <>ในหน้า Keys ตัวนับ <strong>Times used</strong> ของคีย์ควรเพิ่มขึ้น การเช็คสำเร็จครั้งแรกนั้นจะผูกคีย์กับอุปกรณ์เครื่องนั้นด้วย</> : <>On the Keys page, the key’s <strong>Times used</strong> counter should increase. That first successful check also binds the key to that device.</>}</li>
            <li>{th ? 'ลองรันอีกครั้งจากอุปกรณ์หรือ place อื่น (ถ้าคุณจำกัด place ไว้) ต้องถูกปฏิเสธ นั่นคือการผูกอุปกรณ์ทำงาน ไม่ใช่บั๊ก' : 'Run it once more from a different device or place should you have restricted places — it should be denied. That is the binding working, not a bug.'}</li>
          </ul>
          <div className="docs-callout"><IconShieldCheck size={18} aria-hidden="true" /><div><strong>{th ? 'ก่อนแจกลิงก์ออกไป' : 'Before you hand the link out'}</strong><p>{th ? 'รัน loader ด้วยตัวเองสักครั้งด้วยคีย์ชั่วคราว ปัญหาสัปดาห์แรกส่วนใหญ่มาจากลืมตั้งค่าคีย์, script ID ผิด หรือ place ไม่อยู่ในรายการ Place IDs ของโปรเจกต์' : 'Run the loader yourself once with a throwaway key. Most first-week support issues are a missing key value, the wrong script ID, or a place that is not in the project’s Place IDs list.'}</p></div></div>
</>
}

function ScriptsPage() {
  const th = useDocsLocale() === 'th'
  return <>
<p>{th ? 'โปรเจกต์คือเจ้าของสคริปต์ คีย์ checkpoint และการตั้งค่า place ID ทั้งหมด ทุกครั้งที่อัปโหลดไฟล์ทับจะบันทึกเป็นเวอร์ชันใหม่ให้ย้อนกลับได้' : 'Projects own scripts, keys, checkpoints, and place IDs. Every replacement upload is saved as a version so you can roll back.'}</p>
          <Table label={th ? 'การตั้งค่า Loader' : 'Loader settings'} head={th ? ['การตั้งค่า', 'คำอธิบาย'] : ['Setting', 'Description']} rows={th ? [
            ['Place IDs', 'รายการ place ID ของ Roblox ที่อนุญาตให้ loader ทำงาน แยกด้วยจุลภาค'],
            ['HWID cooldown', 'ชั่วโมงที่ต้องรอก่อนเจ้าของจะรีเซ็ต HWID ที่ผูกแล้วได้อีกครั้ง ค่าเริ่มต้น 24'],
            ['Reward hours', 'ระยะเวลาของคีย์ที่ออกโดยขั้น reward ของระบบสร้างรายได้'],
            ['Checkpoints', 'ขั้นรางวัลสำหรับ Linkvertise/LootLabs'],
          ] : [
            ['Place IDs', 'Comma-separated list of Roblox place IDs allowed to run the loader.'],
            ['HWID cooldown', 'Hours before an owner can reset a bound HWID again. Default 24.'],
            ['Reward hours', 'Duration of keys issued by monetization reward steps.'],
            ['Checkpoints', 'Reward steps for Linkvertise/LootLabs.'],
          ]} />
          <h3>{th ? 'การทำงานเป็นทีม' : 'Working as a team'}</h3>
          <p>{th ? 'เจ้าของโปรเจกต์เชิญผู้ใช้ LuaCentrix คนอื่นเข้าโปรเจกต์ได้จาก Settings → Team โดยมีสองบทบาท Admin เปลี่ยนการตั้งค่า จัดการคีย์ และรีเซ็ต HWID ได้ Developer อัปโหลดและปกป้องสคริปต์ สร้างคีย์ทดสอบได้ เฉพาะเจ้าของโปรเจกต์เท่านั้นที่ลบโปรเจกต์ เชิญสมาชิก หรือแตะการตั้งค่าการชำระเงินได้ และการใช้โควตาแผน (จำนวน obfuscation, ขีดจำกัดสคริปต์) จะนับกับเจ้าของโปรเจกต์เสมอไม่ว่าใครเป็นคนกด' : 'The project owner can invite other LuaCentrix users to a project from Settings → Team, with one of two roles. Admins can change settings, manage keys, and reset HWIDs. Developers can upload and protect scripts and generate keys for testing. Only the project owner can delete the project, invite members, or touch payment settings — and plan usage (obfuscations, script limits) always counts against the project owner, whoever pressed the button.'}</p>
          <p>{th ? 'เวอร์ชันของสคริปต์อยู่ใน dialog ประวัติเวอร์ชัน การกู้คืนเวอร์ชันจะบันทึกซอร์สปัจจุบันเป็นเวอร์ชันใหม่ก่อน การย้อนกลับจึงย้อนซ้ำได้' : 'Script versions are listed in the version-history dialog. Restoring a version saves the current source as a new version first, so rollback is reversible.'}</p>
          <h3>{th ? 'การตั้งค่าโปรเจกต์ที่มีผลตอนรันจริง' : 'Project settings that matter at runtime'}</h3>
          <ul className="docs-list">
            <li>{th ? <><strong>Place IDs</strong> — place ID ของ Roblox สูงสุด 20 ค่าแยกด้วยจุลภาค loader จะหยุดผู้เล่นที่อยู่นอกสถานที่ และ key API บังคับรายการเดียวกันทุกการเช็ค เว้นว่างไว้คืออนุญาตทุก place</> : <><strong>Place IDs</strong> — up to 20 comma-separated Roblox place IDs. The loader stops players outside the list, and the key API enforces the same list on every check. Leave it empty to allow every place.</>}</li>
            <li>{th ? <><strong>HWID cooldown</strong> — ชั่วโมงที่ต้องรอก่อนรีเซ็ต HWID ที่ผูกแล้วได้อีกครั้ง (ค่าเริ่มต้น 24, ช่วง 0–87,600) มีผลรายโปรเจกต์กับทุกคีย์ในโปรเจกต์นั้น</> : <><strong>HWID cooldown</strong> — hours before a bound HWID can be reset again (default 24, range 0–87,600). It applies per project to every key in it.</>}</li>
            <li>{th ? <><strong>Reward hours</strong> — คีย์จาก checkpoint มีอายุเท่าไหร่ (ค่าเริ่มต้น 24, ช่วง 0.01–87,600 ชั่วโมง) ไม่กระทบกับคีย์ที่คุณสร้างเอง</> : <><strong>Reward hours</strong> — how long checkpoint-earned keys stay valid (default 24, range 0.01–87,600 hours). It never changes keys you generated manually.</>}</li>
            <li>{th ? <><strong>Checkpoints</strong> — 1 ถึง 4 ขั้น แต่ละขั้นมีชื่อ provider และลิงก์โฆษณาแยกตาม provider ดูขั้นตอนเต็มที่ <Link to="/docs/monetization">Monetization</Link></> : <><strong>Checkpoints</strong> — 1 to 4 steps, each with its own label, providers, and per-provider ad link. See <Link to="/docs/monetization">Monetization</Link> for the full flow.</>}</li>
            <li>{th ? <><strong>สวิตช์ระบบคีย์</strong> — เปิดเป็นค่าเริ่มต้น การปิดจะหยุดการ verify ของ LuaCentrix ถ้าไม่มีระบบคีย์ภายนอก payload จะโหลดโดยไม่มี token</> : <><strong>Key system toggle</strong> — on by default. Turning it off stops LuaCentrix verification; with no external key system the payload then loads without a token.</>}</li>
            <li>{th ? <><strong>Custom key UI</strong> — ไฟล์ Lua ทางเลือก (ไม่เกิน 2.5 MB) ที่รันก่อนขั้นเช็คคีย์เพื่อเก็บคีย์ ดูที่ <Link to="/docs/keys">ระบบคีย์</Link></> : <><strong>Custom key UI</strong> — an optional Lua file (up to 2.5 MB) that runs before the key check to collect the key. See <Link to="/docs/keys">Key system</Link>.</>}</li>
          </ul>
          <p>{th ? 'การตั้งค่าถูกอ่านทุกครั้งที่เช็คคีย์ การเปลี่ยน Place IDs หรือ cooldown จึงมีผลตั้งแต่การรัน loader ครั้งถัดไปโดยไม่ต้อง deploy ใหม่' : 'Settings are read on every check, so changing Place IDs or the cooldown takes effect on the next loader run — no redeploy needed.'}</p>
</>
}

function PlansPage() {
  const th = useDocsLocale() === 'th'
  return <>
<Table label={th ? 'ข้อจำกัดของแผน' : 'Plan limits'} head={th ? ['แผน', 'โปรเจกต์', 'สคริปต์ / โปรเจกต์', 'Obfuscations'] : ['Plan', 'Projects', 'Scripts / project', 'Obfuscations']} rows={[
            ['Free', '1', '2', th ? 'ไม่มีให้' : 'Not included'],
            ['Starter', '2', '10', '50'],
            ['Intermediate', '3', '20', '100'],
            ['Advance', '5', '30', '300'],
          ]} />
          <p>{th ? 'การลดแผนไม่ลบข้อมูลเดิม แต่จะสร้างทรัพยากรใหม่เกินขีดจำกัดของแผนที่ต่ำกว่าไม่ได้ เจ้าของเปลี่ยนแผนของสมาชิกคนใดก็ได้จากแดชบอร์ด การ obfuscate ที่จบสมบูรณ์แต่ละครั้งนับ 1 ต่อโควตาแผน การยกเลิกการรันไม่นับ เมื่อโควตาหมดเครื่องมือจะหยุดจนกว่าเจ้าของจะรีเซ็ตการใช้งานหรือคุณอัปเกรด นอกเหนือจากนี้ — โปรเจกต์ สคริปต์ คีย์พร้อม HWID binding และการสร้างรายได้ด้วย checkpoint — ใช้ได้ทุกแผน' : "Downgrading preserves existing data but prevents creating new resources beyond the lower limit. The owner can change any member's plan from the dashboard. Every finished obfuscation counts 1 against your plan allowance; cancelling a run does not count. When the allowance runs out, the engine stops until the owner resets your usage or you upgrade. Everything else — projects, scripts, keys with HWID binding, and checkpoint monetization — is available on every plan."}</p>
          <ul className="docs-list">
            <li>{th ? 'ไฟล์ซอร์ส: สูงสุด 1 MB' : 'Source files: 1 MB maximum.'}</li>
            <li>{th ? 'ผลลัพธ์ obfuscated: เพดานความปลอดภัย 8 MB' : 'Generated obfuscated output: 8 MB safety cap.'}</li>
            <li>{th ? 'นำเข้าคีย์: ครั้งละ 1–1,000 คีย์ ไฟล์ JSON ไม่เกิน 2 MB โปรเจกต์ละไม่เกิน 10,000 คีย์' : 'Key import: 1–1000 keys per import, 2 MB JSON maximum, 10,000 keys per project.'}</li>
            <li>{th ? 'Session token: 10 นาที' : 'Session tokens: 10 minutes.'}</li>
          </ul>
          <h3>{th ? 'การเปลี่ยนแผน' : 'Changing plans'}</h3>
          <p>{th ? 'อัปเกรดมีผลทันที ส่วนการลดแผน — รวมถึงแผนมีค่าเงินที่ถึงวันหมดอายุ — จะเก็บโปรเจกต์ สคริปต์ และคีย์ทั้งหมดไว้เหมือนเดิม แต่การสร้างอะไรใหม่ที่เกินขีดจำกัดของแผนที่ต่ำกว่าจะถูกบล็อกจนกว่าจะกลับมาอยู่ในขีดจำกัด คีย์ที่ยังใช้ได้จะยังใช้ได้ การจำกัดอยู่ที่การสร้างเท่านั้น' : 'Upgrades apply immediately. Downgrades — including a paid plan reaching its expiry date — preserve all existing projects, scripts, and keys, but creating anything new beyond the lower plan’s limits is blocked until you are back within them. A key that was valid stays valid; only creation is gated.'}</p>
          <ul className="docs-list">
            <li>{th ? <><strong>แผนที่เจ้าของกำหนด</strong> เจ้าของเวิร์กสเปซเปลี่ยนแผนของสมาชิกคนใดก็ได้จากแดชบอร์ด การเปลี่ยนจะมีผลกับโปรเจกต์และโควตาของสมาชิกคนนั้น</> : <><strong>Owner-assigned plans.</strong> A workspace owner can change any member’s plan from the dashboard; the change applies to that member’s own projects and quotas.</>}</li>
            <li>{th ? <><strong>คำขอซื้อแผน</strong> คำขอแผนมีค่าจะถูกตรวจสอบและอนุมัติจากเวิร์กสเปซ การอนุมัติจะตั้งแผนและวันหมดอายุไปพร้อมกัน</> : <><strong>Purchase requests.</strong> Paid-plan requests are reviewed and approved from the workspace. Approving sets the plan and its expiry together.</>}</li>
            <li>{th ? <><strong>ตกกลับเมื่อหมดอายุ</strong> เมื่อแผนมีค่าหมดอายุ บัญชีจะกลับเป็น Free อัตโนมัติ บัญชีเจ้าของเว็บไซต์ได้รับการยกเว้นจากการลดแผนเมื่อหมดอายุ</> : <><strong>Expiry fallback.</strong> When a paid plan expires, the account falls back to Free automatically. The site owner’s account is exempt from expiry downgrade.</>}</li>
            <li>{th ? <><strong>การใช้งานนับตามเจ้าของโปรเจกต์</strong> จำนวนครั้ง obfuscate ที่สมาชิกในทีมทำจะนับเข้าโควตาของเจ้าของโปรเจกต์ ไม่ใช่ของสมาชิก</> : <><strong>Usage follows the project owner.</strong> Obfuscation builds performed by team members count against the project owner’s allowance, not the member’s.</>}</li>
          </ul>
</>
}

function AuthPage() {
  const th = useDocsLocale() === 'th'
  return <>
<p>{th ? 'คีย์มีสองแบบ และทำหน้าที่คนละอย่างกัน:' : 'There are two different keys, and they do different jobs:'}</p>
          <Table label={th ? 'คีย์สองแบบ' : 'The two key types'} head={th ? ['คีย์', 'ใครใช้', 'ปลดล็อกอะไร'] : ['Key', 'Who uses it', 'What it unlocks']} rows={th ? [
            ['คีย์เวิร์กสเปซของคุณ', 'คุณ ผู้สร้าง', 'เข้าสู่ระบบแดชบอร์ด: โปรเจกต์ สคริปต์ และคีย์ แสดงในบัญชีของคุณและ rotate ได้ที่นั่น เก็บเป็นความลับ'],
            ['คีย์ลิขสิทธิ์', 'ผู้ใช้ปลายทางของคุณ', 'สคริปต์หนึ่งตัว (หรือทุกสคริปต์ที่เปิดใช้ในโปรเจกต์) คุณสร้างใต้หน้า Keys แล้วมอบให้ผู้ซื้อหรือสมาชิก'],
          ] : [
            ['Your workspace key', 'You, the creator', 'Signing in to your dashboard: projects, scripts, and keys. It’s shown in your account and can be rotated there. Keep it secret.'],
            ['License keys', 'Your end users', 'One script (or every enabled script in a project). You create these under Keys and hand them to buyers or members.'],
          ]} />
          <p>{th ? 'คีย์ลิขสิทธิ์หนึ่งคีย์ใช้ได้กับทุกสคริปต์ที่เปิดใช้ในโปรเจกต์เดียวกัน จึงปกป้องทั้งฮับสคริปต์ด้วยคีย์เดียว ตอนลงทะเบียนหรือเข้าสู่ระบบ เบราว์เซอร์ของคุณอาจต้องแก้ปริศนาเล็ก ๆ สั้น ๆ ก่อน — ทำอัตโนมัติ คุณไม่ต้องทำอะไร' : 'A license key works for every enabled script in its project, so one key can protect a whole script hub. When you register or sign in, your browser may briefly solve a tiny puzzle first — that’s automatic, you don’t need to do anything.'}</p>
          <h3>{th ? 'เข้าสู่ระบบด้วย Discord' : 'Sign in with Discord'}</h3>
          <p>{th ? <>ในหน้าเข้าสู่ระบบ เลือก “Sign in with Discord” Discord จะขอให้คุณอนุญาต LuaCentrix ด้วยขอบเขต <code>identify</code> เท่านั้น เราจะรู้ Discord ID ชื่อที่แสดง และรูปโปรไฟล์ของคุณ ไม่ใช่รหัสผ่านหรือข้อมูลเซิร์ฟเวอร์อื่น บัญชีของคุณจะถูกสร้างตอนเข้าสู่ระบบครั้งแรก และจับคู่ด้วย Discord ID ในครั้งต่อ ๆ ไป บัญชี Discord เดิมจึงเข้าเวิร์กสเปซเดิมเสมอ</> : <>On the sign-in page, choose “Sign in with Discord”. Discord asks you to authorize LuaCentrix with the <code>identify</code> scope only — we learn your Discord ID, display name, and avatar, never your password or any other server data. Your account is created on first sign-in and matched by Discord ID on every later one, so the same Discord account always lands on the same workspace.</>}</p>
          <p>{th ? 'หลังจาก Discord อนุมัติแล้ว เซิร์ฟเวอร์จะมอบโค้ดเข้าสู่ระบบแบบใช้ครั้งเดียวอายุสองนาทีให้แอป แล้วส่งคุณกลับไปหน้าที่มาก่อน ถือว่าภาพหน้าจอของ URL นั้นเป็นรหัสผ่านเลย — และถ้า Discord sign-in ดูผิดปกติ ให้เข้าสู่ระบบใหม่จากหน้า login เพื่อรับโค้ดใหม่' : 'After Discord approves you, the server hands the app a one-time sign-in code that expires after two minutes and can be used exactly once, then sends you back to the page you came from. Treat a screenshot of that landing URL like a password — and if a Discord sign-in ever looks wrong, sign in again from the login page to get a fresh code.'}</p>
          <h3>{th ? 'เข้าสู่ระบบด้วย QR code' : 'Sign in with a QR code'}</h3>
          <p>{th ? 'ในหน้าเข้าสู่ระบบ เลือก “Sign in with QR code” เพื่อแสดงโค้ด บนมือถือที่เข้าสู่ระบบไว้ ให้ไปที่ Account → Security → “Scan QR code” แล้วสแกนโค้ดด้วยสแกนเนอร์ในแอป — การถอดรหัสเกิดบนมือถือเท่านั้น วิดีโอจากกล้องไม่เคยออกจากเครื่อง และตรวจรายละเอียดอุปกรณ์บนหน้าจอยืนยันแล้วกดอนุมัติ โค้ดมีเพียง session reference อายุสั้น — ไม่ใช่ API key ของคุณ — และหมดอายุในสามนาที อนุมัติเฉพาะการเข้าสู่ระบบที่คุณเริ่มเองบนอุปกรณ์นั้นเท่านั้น สแกนเนอร์ปฏิเสธโค้ดที่ไม่ใช่ลิงก์เข้าสู่ระบบของ LuaCentrix และไม่เปิดลิงก์จาก QR ที่สแกนเข้ามาเลย ถ้าสแกนโค้ดแบบมีสไตล์ไม่ติด ให้ใช้ปุ่ม “Show simple code” ด้านล่าง หรือวางลิงก์เข้าสู่ระบบลงในสแกนเนอร์แทนหากเปิดกล้องไม่ได้' : 'On the sign-in page, choose “Sign in with QR code” to show a styled code. On a phone where you are already signed in, go to Account → Security → “Scan QR code” and scan it with the in-app scanner — decoding happens only on your phone, camera video never leaves the device, and nothing opens automatically. Check the device details on the confirmation screen, then approve or deny. The code carries only a short-lived session reference — never your API key — and expires after three minutes. Only approve sign-ins you started yourself on that device. The scanner rejects anything that is not a LuaCentrix sign-in link. If a camera struggles with the styled code, use the “Show simple code” toggle underneath it, or paste the sign-in link into the scanner when the camera cannot open.'}</p>
          <h3>{th ? 'เข้าสู่ระบบด้วย API key' : 'API key sign-in'}</h3>
          <p>{th ? <>คีย์เวิร์กสเปซของคุณจากหน้าบัญชีใช้เข้าสู่ระบบโดยตรง และยังเป็น credential ที่ creator-side API calls ใช้ (ในรูปแบบ <code>Authorization: Bearer</code>) มันเทียบเท่ารหัสผ่านของคุณ: ห้ามใส่ไว้ในไคลเอนต์ที่แจก ภาพหน้าจอ หรือ repo สาธารณะเด็ดขาด ถ้าหลุด ให้ rotate จากหน้าบัญชี คีย์เก่าจะหยุดทำงานและคุณเข้าสู่ระบบใหม่ด้วยคีย์ใหม่</> : <>Your workspace key from the Account page signs you in directly and is also the credential creator-side API calls use (as an <code>Authorization: Bearer</code> header). It is effectively your password: never ship it in a client, a screenshot, or a public repo. If it ever leaks, rotate it from the Account page — the old key stops working and you sign in again with the new one.</>}</p>
          <h3>{th ? 'ข้อมูลเซสชันอยู่ที่ไหน' : 'Where session data lives'}</h3>
          <p>{th ? <>เวิร์กสเปซ โปรเจกต์ และคีย์ของคุณถูกเก็บไว้ในบัญชี LuaCentrix และซิงก์ไปยังทุกอุปกรณ์ที่คุณเข้าสู่ระบบ เบราว์เซอร์นี้เก็บเพียงเซสชันการเข้าสู่ระบบและค่าการแสดงผลของคุณ</> : <>Your workspace, projects, and keys are stored on your LuaCentrix account and synced to every device you sign in on. This browser keeps only your sign-in session and display preferences.</>}</p>
</>
}

function KeysPage() {
  const [lang, setLang] = useState<DocsLang>('js')
  const th = useDocsLocale() === 'th'
  return <>
<Table label={th ? 'ฟิลด์ของคีย์' : 'Key fields'} head={th ? ['ฟิลด์', 'ความหมาย'] : ['Field', 'Meaning']} rows={th ? [
            ['Key', 'สตริงลับที่ผู้ใช้กรอก (ใน Roblox คือ getgenv().LuaCentrixKey)'],
            ['Status', 'Active, paused หรือ banned — ใช้ได้เฉพาะคีย์ที่ active'],
            ['Expiry', 'เวลาที่คีย์หยุดทำงาน หรือ “ไม่หมดอายุ” สำหรับคีย์ตลอดชีพ'],
            ['Device (HWID)', 'อุปกรณ์ที่คีย์ถูกล็อกไว้ตอนใช้ครั้งแรก ว่างอยู่จนกว่าจะถูกใช้'],
            ['Times used', 'จำนวนครั้งที่คีย์ปลดล็อกสำเร็จ'],
            ['Tier', 'ระดับคีย์: free หรือ premium ดูหัวข้อ Premium keys ด้านล่าง'],
            ['Note', 'ป้ายส่วนตัวของคุณเองสำหรับจำว่าคีย์นี้ให้ใคร ผู้ใช้ไม่เห็นข้อความนี้'],
          ] : [
            ['Key', 'The secret string your users enter (in Roblox: getgenv().LuaCentrixKey).'],
            ['Status', 'Active, paused, or banned. Only active keys work.'],
            ['Expiry', 'When the key stops working — or “never” for lifetime keys.'],
            ['Device (HWID)', 'The device the key locked to on first use. Empty until then.'],
            ['Times used', 'How many times the key has successfully unlocked.'],
            ['Tier', 'free or premium. See Premium keys below.'],
            ['Note', 'Your private label for remembering who the key belongs to. Users never see it.'],
          ]} />
          <h3>{th ? 'รูปแบบของคีย์และคำนำหน้า' : 'Key format and prefix'}</h3>
          <p>{th ? <>ทุกคีย์มีรูปแบบเป็น <code>&lt;prefix&gt;_&lt;ตัวเลขฐานสิบหกสุ่ม 48 ตัว&gt;</code> เช่น <code>lc_key_9f3a...</code> เมื่อใช้คำนำหน้าเริ่มต้น คุณสามารถตั้งคำนำหน้าของโปรเจกต์เองได้ที่ Scripts → Settings → Access (2–20 ตัวอักษร: ตัวอักษร ตัวเลข _ หรือ -) จะมีผลกับคีย์ที่สร้างใหม่เท่านั้น คีย์เดิมยังคงหน้าตาเดิมและใช้ได้เหมือนเดิม เพราะเซิร์ฟเวอร์ค้นหาจากค่าทั้งก้อน ไม่ได้แยกส่วนคำนำหน้า</> : <>Every key looks like <code>&lt;prefix&gt;_&lt;48 random hex characters&gt;</code> — for example <code>lc_key_9f3a...</code> with the default prefix. You can set your own prefix per project in Scripts → Settings → Access (2–20 characters: letters, numbers, <code>_</code> or <code>-</code>). Only keys generated afterwards use it; existing keys keep working because checks look up the full value.</>}</p>
          <h3>{th ? 'การผูกอุปกรณ์ (HWID)' : 'Device binding (HWID)'}</h3>
          <p>{th ? 'ครั้งแรกที่คีย์ถูกใช้สำเร็จ คีย์จะถูกล็อกกับอุปกรณ์นั้น หลังจากนั้นจะใช้ได้เฉพาะอุปกรณ์เดิม — ถ้ามีคนแชร์คีย์ให้คนอื่น เครื่องของเขาใช้ไม่ได้ คุณรีเซ็ตการผูกได้จากหน้า Keys เมื่อผู้ซื้อเปลี่ยนอุปกรณ์ โดยมี cooldown (ค่าเริ่มต้น 24 ชั่วโมง) กันการรีเซ็ตวนไปเรื่อย ๆ' : 'The first time a key is used successfully, it locks to that device. After that it only works on the same device — if someone shares the key, it simply won’t work on their machine. You can reset the binding from Keys when a buyer switches devices; a cooldown (24 hours by default) stops people resetting endlessly.'}</p>
          <h3>{th ? 'วันหมดอายุ' : 'Expiry'}</h3>
          <p>{th ? 'กำหนดระยะเวลาเป็นชั่วโมงตอนสร้างคีย์ หรือเลือก “ไม่มีวันหมดอายุ” สำหรับคีย์ตลอดชีพ คีย์ที่หมดอายุจะหยุดทำงานทันทีทุกที่ รวมถึงกลางเซสชันในรอบ refresh token ถัดไป' : 'Set a duration in hours when you generate keys, or choose “No expiration” for lifetime keys. Expired keys stop working everywhere right away, including mid-session on the next token refresh.'}</p>
          <h3>{th ? 'หน้าต่างกรอกคีย์เริ่มต้น (Default key UI)' : 'Default key UI'}</h3>
          <p>{th ? <>ทุกโปรเจกต์มีหน้าต่างกรอกคีย์เริ่มต้นที่ใช้ CentrixUI ให้อยู่แล้ว — ไม่ต้องอัปโหลดอะไรเลย ตั้งค่าได้ที่ Scripts → Settings → Access: ชื่อหน้าต่าง คำอธิบาย ตัวอย่างในช่องกรอกคีย์ ข้อความปุ่ม Get Key และ Redeem และโลโก้โปรเจกต์ (PNG, JPEG, WebP, GIF หรือ SVG ไม่เกิน 1 MB) โลโก้ถูกเสิร์ฟจากฝั่งเซิร์ฟเวอร์และโหลดใน executor ด้วย <code>getcustomasset</code> ผู้ใช้กด Redeem แล้วหน้าต่างเช็คคีย์กับเซิร์ฟเวอร์ทันที: คีย์ผิด หมดอายุ หรือผูกกับเครื่องอื่นจะเห็นสาเหตุและลองใหม่ในหน้าต่างเดิมได้โดยไม่ต้องรัน loader ซ้ำ คีย์ที่กรอกสำเร็จจะถูกจำไว้และเติมให้ครั้งถัดไป (กด Forget saved key เพื่อล้าง) แต่ loader ยัง verify ทุกครั้งเหมือนเดิม</> : <>Every project ships with a built-in CentrixUI redeem window — nothing to upload. Configure it in Scripts → Settings → Access: window title, description, redeem textbox placeholder, Get Key and Redeem button texts, and an optional project logo (PNG, JPEG, WebP, GIF or SVG up to 1 MB; SVG previews on the website only) served from this server and loaded in the executor with <code>getcustomasset</code>. Pressing Redeem checks the key with the server immediately: a wrong, expired, or device-bound key shows the reason and can be retried in the same window without re-running the loader. A successful key is remembered and prefilled next time (Forget saved key clears it), but the loader still verifies on every run.</>}</p>
          <p>{th ? <>ลำดับการทำงานของ loader คือ: ถ้ามีคีย์ตั้งไว้ก่อนใน config (<code>getgenv().LuaCentrixKey</code> เช่นคีย์ premium ที่ใส่ไว้) จะไม่มีหน้าต่างปรากฏเลยและข้ามไป verify ทันที — คีย์ฟรีและพรีเมียมกรอกผ่านหน้าต่างนี้ได้เหมือนกัน ถ้าไม่มีคีย์ตั้งไว้ จะรัน custom key UI ของคุณก่อนถ้ามีอัปโหลดไว้ ไม่อย่างนั้นใช้หน้าต่างเริ่มต้นนี้แทน ปิดหน้าต่างเริ่มต้นได้จากสวิตช์ในหน้า Access (กลับไปใช้วิธีตั้งคีย์ใน config อย่างเดียว)</> : <>The loader decides in this order: if a key is already preset in config (<code>getgenv().LuaCentrixKey</code>, for example a premium key you ship in config), no window appears at all and verification runs immediately — free and premium keys redeem through the window the same way. With no preset key, your uploaded custom key UI runs first if one exists; otherwise this default window is used. Turn it off with the toggle in Access to go back to preset-only.</>}</p>
          <p>{th ? <>อยากปรับหน้าต่างเอง? กด Download default key UI template ในหน้า Access จะได้ไฟล์ <code>CentrixUI_KeyUI.luau</code> แก้แต่งได้เลยแล้วอัปโหลดกลับเป็น custom key UI ไฟล์เดียวกันนี้รันเดี่ยว ๆ ใน executor เพื่อทดสอบได้ โดยยังเคารพสัญญา flag เดียวกับ custom UI ทั่วไป ปุ่ม Get Key จะโผล่เฉพาะโปรเจกต์ที่มี checkpoint ตั้งไว้ และคัดลอกลิงก์ <code>/getkey/:projectId</code> ให้ผู้ใช้เปิดในเบราว์เซอร์เพื่อรับคีย์</> : <>Want to restyle the window? Download default key UI template in Access to get <code>CentrixUI_KeyUI.luau</code>, edit it, and upload it back as your custom key UI. The same file runs standalone in your executor for testing and honours the same flag contract as any custom UI. The Get Key button only appears when the project has checkpoints configured, and copies the <code>/getkey/:projectId</code> link for the user to open in a browser.</>}</p>
          <h3>{th ? 'UI กรอกคีย์แบบกำหนดเอง' : 'Custom key UI'}</h3>
          <p>{th ? <>แต่ละโปรเจกต์มี UI กรอกคีย์เป็นของตัวเองได้ อัปโหลดไฟล์ Lua ที่ Scripts → Settings → Access แล้ว loader จะดาวน์โหลดและรันไฟล์นั้นก่อนขั้นเช็คคีย์ ผู้ใช้จึงกรอกคีย์ในอินเทอร์เฟซของคุณเองแทนการตั้ง <code>getgenv().LuaCentrixKey</code> ด้วยมือ ไฟล์ต้องจบด้วยการเก็บคีย์ที่กรอกและส่งสัญญาณว่าพร้อม:</> : <>Each project can have its own key-entry UI. Upload a Lua file in Scripts → Settings → Access and the loader downloads and runs it before the key check, so your users type their key into your own interface instead of setting <code>getgenv().LuaCentrixKey</code> by hand. The file must finish by storing the entered key and signalling readiness:</>}</p>
          <Code label={th ? 'Lua — สัญญาขั้นต่ำของ UI กรอกคีย์' : 'Lua — minimum custom key UI contract'} text={'local enteredKey = showMyKeyUI()\nif enteredKey then\n  getgenv().LuaCentrixKey = enteredKey\n  getgenv().LuaCentrixKeyReady = true\nelse\n  getgenv().LuaCentrixKeyCancelled = true\nend'} lang="lua" />
          <p>{th ? <>loader จะล้าง flag เหล่านั้นก่อนรันไฟล์ของคุณ รอสูงสุด 10 นาทีให้ <code>LuaCentrixKeyReady</code> ขึ้น และหยุดด้วยข้อความชัดเจนถ้า UI error ถูกยกเลิก หรือหมดเวลา ห้ามใส่ secret ไว้ในไฟล์ UI เด็ดขาด — client ของผู้ใช้ทุกคนดาวน์โหลดและอ่านไฟล์นี้ได้</> : <>The loader clears those flags before running your file, waits up to 10 minutes for <code>LuaCentrixKeyReady</code>, and stops with a clear message if your UI errors, is cancelled, or times out. Never put a secret in the UI file — every user’s client downloads and can read it.</>}</p>
          <p>{th ? <>ตัวอย่าง Roblox Luau แบบครบชุดด้านล่างนี้รันได้เลย: มันสร้าง <code>ScreenGui</code> ใน CoreGui (ถ้าเข้าไม่ได้จะใช้ PlayerGui) มีช่องกรอกคีย์ ปุ่ม Submit และ Cancel แล้วตั้ง flag ให้ loader ตอนจบ ไฟล์ของคุณต้องจบแบบนี้เสมอ — เก็บคีย์ที่กรอก ตั้ง <code>LuaCentrixKeyReady</code> (หรือ <code>LuaCentrixKeyCancelled</code> ถ้าผู้ใช้กดยกเลิก) แล้วลบ GUI ทิ้ง:</> : <>The complete Roblox Luau example below runs as-is: it creates a <code>ScreenGui</code> in CoreGui (falling back to PlayerGui), with a key box, Submit and Cancel buttons, and sets the loader flags at the end. Your file must always finish this way — store the entered key, set <code>LuaCentrixKeyReady</code> (or <code>LuaCentrixKeyCancelled</code> if the user cancels), then destroy the GUI:</>}</p>
          <Code label={th ? 'Lua — ตัวอย่าง Roblox custom key UI แบบเต็ม' : 'Lua — full Roblox custom key UI example'} text={customKeyUiLua} lang="lua" />
          <h4>{th ? 'อัปโหลด ทดสอบ และเผยแพร่ไฟล์' : 'Upload, test, and publish the file'}</h4>
          <ol className="docs-steps">
            <li>{th ? <>อัปโหลดไฟล์ <code>.lua</code> หรือ <code>.luau</code> (ไม่เกิน 2.5 MB) ที่ Scripts → Project settings → Access แล้วกด Save ในโหมด local preview ไฟล์จะถูกเก็บไว้เฉพาะในเบราว์เซอร์นี้ก่อน — ต้องบันทึกผ่านเซิร์ฟเวอร์จริง (เชื่อมต่อ API แล้ว Save อีกครั้ง) ไฟล์ถึงจะถูกเสิร์ฟให้ loader ที่ <code>/keyui/:projectId</code></> : <>Upload a <code>.lua</code> or <code>.luau</code> file (up to 2.5 MB) in Scripts → Project settings → Access and press Save. In local preview the file is kept in this browser only — it must be saved through the real server (connect the API and save again) before the loader can fetch it from <code>/keyui/:projectId</code>.</>}</li>
            <li>{th ? <>รันลิงก์ loader ใน executor ของคุณ หน้าต่างกรอกคีย์ของคุณต้องปรากฏก่อนขั้นเช็คคีย์ ถ้าไม่ปรากฏ ให้ตรวจว่าไฟล์ถูกบันทึกบนเซิร์ฟเวอร์แล้วและโปรเจกต์นั้นมี custom UI อยู่</> : <>Run your loader link in your executor. Your key window must appear before the key check. If it does not, confirm the file was saved on the server and that the project has a custom UI.</>}</li>
            <li>{th ? <>พิมพ์คีย์แล้วกด Submit (หรือ Enter ในช่องกรอกคีย์) — ถ้าคีย์ใช้ได้ payload จะทำงานต่อทันที กด Cancel เพื่อยกเลิก loader จะหยุดด้วยข้อความ <code>key entry cancelled</code></> : <>Type the key and press Submit (or Enter in the key box) — a valid key lets the payload continue. Press Cancel and the loader stops with <code>key entry cancelled</code>.</>}</li>
            <li>{th ? <>ถ้าหน้าต่างไม่ขึ้นหรือ loader แจ้งว่า custom key UI ผิดพลาด ให้เปิดไฟล์ใน executor ของคุณโดยตรงเพื่อดู error จากโค้ดของคุณเอง แล้วแก้และอัปโหลดเวอร์ชันใหม่</> : <>If the window never appears or the loader reports a custom key UI failure, run the file directly in your executor to see your own error, fix it, and upload the new version.</>}</li>
          </ol>
          <Table label={th ? 'พฤติกรรมของสวิตช์ระบบคีย์' : 'Key system toggle behaviour'} head={th ? ['ระบบคีย์ LuaCentrix', 'สิ่งที่ loader ทำ'] : ['LuaCentrix key system', 'What the loader does']} rows={th ? [
            ['เปิด', 'รัน custom UI ก่อนถ้ามีบันทึกไว้ จากนั้น verify คีย์ที่เก็บได้กับ LuaCentrix (หรือระบบภายนอกของคุณ) และ refresh token ด้วย heartbeat'],
            ['เปิด + มีระบบภายนอก', 'เหมือนตอนเปิด — ระบบภายนอกของคุณถูกถามตอน verify และคีย์ที่ถูกต้องจะถูก mirror ไว้'],
            ['ปิด + มีระบบภายนอก', 'ยัง verify ผ่านเอนด์พอยต์ภายนอกของคุณและออก session token ให้ payload ยังถูกป้องกันอยู่'],
            ['ปิด + ไม่มีระบบภายนอก', 'ข้าม verify และ heartbeat payload ถูกเสิร์ฟโดยไม่มี token — ใครก็ตามที่มีลิงก์สคริปต์ดึงไฟล์ไปได้ตรง ๆ'],
          ] : [
            ['On', 'Runs your custom UI first if one is saved, then verifies the collected key with LuaCentrix (or your external system) and refreshes the token by heartbeat.'],
            ['On, with external key system', 'Same as on — your external endpoint is asked during verification and valid keys are mirrored.'],
            ['Off, with external key system', 'Still verifies through your external endpoint and mints a session token. Payloads stay protected.'],
            ['Off, no external key system', 'Skips verification and heartbeat. The payload is served without a token — anyone with the script link can fetch it directly.'],
          ]} />
          <div className="docs-callout"><IconInfoCircle size={18} aria-hidden="true" /><div><strong>{th ? 'โหมดเปิดคือสาธารณะโดยดีไซน์' : 'Open mode is public by design'}</strong><p>{th ? 'การปิดสวิตช์โดยไม่มีระบบภายนอกไม่ใช่แค่ข้ามหน้าถามคีย์ — มันเอาประตูฝั่งเซิร์ฟเวอร์ออกทั้งหมด ใช้เฉพาะสคริปต์ฟรีหรือแบบเปิดเท่านั้น' : 'Turning the toggle off with no external system does not just skip a prompt — it removes the server-side gate entirely. Only use it for free or open scripts.'}</p></div></div>
          <h3>{th ? 'การจัดการคีย์ประจำวัน' : 'Managing keys day to day'}</h3>
          <ul className="docs-list">
            <li>{th ? <><strong>สร้าง</strong> — ครั้งละ 1 ถึง 1,000 คีย์ แต่ละคีย์กำหนดระยะเวลา โน้ต และ tier ของตัวเองได้ ยังไม่มีอะไรถูกผูกจนกว่าคีย์จะผ่านการเช็คครั้งแรก</> : <><strong>Generate</strong> — 1 to 1,000 keys per run, each with its own duration, note, and tier. Nothing is bound until a key passes its first check.</>}</li>
            <li>{th ? <><strong>นำเข้า</strong> — นำคีย์เดิมเข้าเป็นไฟล์ JSON (ครั้งละ 1–1,000 คีย์ ขนาดไม่เกิน 2 MB รูปแบบเป็น array ของ object ที่มีฟิลด์ <code>"value"</code> อย่างน้อย) โปรเจกต์หนึ่งเก็บได้สูงสุด 10,000 คีย์ คีย์ซ้ำกับที่มีอยู่จะถูกปฏิเสธทั้งชุด</> : <><strong>Import</strong> — bring existing keys in from a JSON file: an array of key objects, each with at least a <code>"value"</code> field (1–1,000 per import, 2 MB maximum). A project holds at most 10,000 keys, and duplicates are rejected before anything is imported.</>}</li>
            <li>{th ? <><strong>หยุด/กลับมาใช้</strong> — หยุดใช้จะบล็อกการเช็คทันทีโดยไม่ลบคีย์ การกลับมาใช้จะคืนการผูก HWID และวันหมดอายุเดิม</> : <><strong>Pause / resume</strong> — pausing blocks checks immediately without deleting the key; resuming restores it with its original HWID binding and expiry.</>}</li>
            <li>{th ? <><strong>ต่ออายุ</strong> — ยืดวันหมดอายุโดยไม่แตะการผูกอุปกรณ์หรือตัวนับการใช้งาน</> : <><strong>Extend</strong> — push a key’s expiry out without touching its binding or usage counters.</>}</li>
            <li>{th ? <><strong>แบน/ปลดแบน</strong> — การแบนคือการหยุดคีย์ที่หลุดอย่างเด็ดขาด คีย์จะยังอยู่ในรายการจนกว่าคุณลบ</> : <><strong>Ban / unban</strong> — banning is the hard stop for a leaked key. It stays in the list for your records until you delete it.</>}</li>
            <li>{th ? <><strong>รีเซ็ต HWID</strong> — ยกเลิกการผูกอุปกรณ์เพื่อให้การเช็คสำเร็จครั้งถัดไปล็อกกับเครื่องใหม่ cooldown รายโปรเจกต์ (ค่าเริ่มต้น 24 ชั่วโมง) จำกัดความถี่ของการทำเรื่องนี้ กันหนึ่งคีย์ที่ขายไปถูกส่งต่อข้ามเครื่อง</> : <><strong>Reset HWID</strong> — unbinds the key so the next successful check locks it to a new device. The per-project cooldown (default 24 hours) limits how often this can be done, which stops one sold key from being passed around device to device.</>}</li>
            <li>{th ? <><strong>ลบ</strong> — ลบถาวร คีย์ที่ลบจะเช็คไม่ผ่านทุกที่ทันที</> : <><strong>Delete</strong> — permanent. Deleted keys fail checks everywhere, immediately.</>}</li>
          </ul>
          <h3>{th ? 'วงจรชีวิตและตัวนับการใช้งาน' : 'Lifecycle and counters'}</h3>
          <ul className="docs-list">
            <li>{th ? <><strong>ยังไม่เคยใช้</strong> — สร้างแล้วแต่ยังไม่ผ่านการเช็คเลย ยังไม่มีเครื่องไหนถูกผูก ใช้ได้บนเครื่องแรกที่เช็คสำเร็จ</> : <><strong>Unused</strong> — generated but never passed a check. Nothing is bound yet, so it works on whichever device checks in first.</>}</li>
            <li>{th ? <><strong>ใช้งานอยู่</strong> — ผ่านการเช็คแล้ว โดยคีย์ reward จะมาพร้อม HWID ที่ผูกไว้ตั้งแต่ตอนออก ส่วนคีย์ที่สร้างเองจะถูกล็อกกับเครื่องที่เช็คสำเร็จครั้งแรก</> : <><strong>Active</strong> — passing checks. Reward keys arrive already bound to the HWID entered on the get-key page; self-generated keys lock to the device of their first successful check.</>}</li>
            <li>{th ? <><strong>หมดอายุ</strong> — คำนวณจากเวลาหมดอายุ แม้สถานะยังเป็น active อยู่ การเช็คจะถูกปฏิเสธทันทีที่เลยเวลา และแดชบอร์ดจะแสดงว่า expired</> : <><strong>Expired</strong> — computed from its expiry time. Even if the status still says active, checks are denied the moment it passes, and the dashboard counts it as expired.</>}</li>
            <li>{th ? <><strong>Times used</strong> เพิ่มเฉพาะการเช็คที่สำเร็จเท่านั้น (ตอนผูกครั้งแรกและทุกครั้งที่ใช้จากเครื่องเดิมที่ตรงกัน) ความพยายามที่ถูกปฏิเสธจะไม่ถูกนับ</> : <><strong>Times used</strong> increments only on successful checks — the binding check and later checks from the bound device. Denied attempts are not counted.</>}</li>
          </ul>
          <h3>{th ? 'คีย์พรีเมียม' : 'Premium keys'}</h3>
          <p>{th ? <>คีย์มีระดับ <code>free</code> หรือ <code>premium</code> คีย์พรีเมียมสร้างได้เฉพาะเวิร์กสเปซแผน Starter ขึ้นไป การสร้างคีย์พรีเมียมในแผน Free จะถูกปฏิเสธ ตอนสร้างคีย์ในแดชบอร์ดให้เลือกระดับในช่อง Key type ตารางคีย์จะแสดงระดับของแต่ละคีย์</> : <>Keys have a tier: <code>free</code> or <code>premium</code>. Premium keys can only be generated by workspaces on the Starter plan or higher — a Free workspace generating a premium key is rejected. When you generate keys in the dashboard, pick the tier in the Key type dropdown; the Keys table shows each key’s tier.</>}</p>
          <p>{th ? 'ฮับสคริปต์ที่ขายสิทธิ์พรีเมียมควร verify ด้วยเอนด์พอยต์ check แบบ JSON ไม่ใช่แบบข้อความธรรมดา เพราะ response แบบ JSON เท่านั้นที่มี tier:' : 'Script hubs that sell premium access should verify with the JSON check endpoint, not the plain-text one, because only the JSON response includes the tier:'}</p>
          <SegmentedControl className="docs-lang-tabs" label={th ? 'ภาษาของตัวอย่างเช็คพรีเมียม' : 'Premium check example language'} value={lang} onChange={value => setLang(value as DocsLang)} options={LANG_OPTIONS} />
          <Code label={`${LANG_NAMES[lang]} — ${th ? 'ตัวอย่างเช็คคีย์พรีเมียม' : 'verify a premium key'}`} text={PREMIUM_EXAMPLES[lang]} lang={lang} />
          <p>{th ? <>ถือว่าทุกอย่างที่ไม่ใช่ <code>ACTIVE</code> ที่มี <code>tier: "premium"</code> ว่าไม่ใช่พรีเมียม รวมถึงคีย์ฟรีที่ยังใช้งานได้ เช็คใหม่ทุกครั้งที่เริ่มแอปและทุกครั้งที่ session token หมดอายุ ห้ามจำสถานะพรีเมียมไว้ในเครื่องตัวเอง เอนด์พอยต์ข้อความธรรมดา (<code>/api/key/verify</code>) คืนแค่สถานะ วันหมดอายุ และ token จึงแยก tier ไม่ได้</> : <>Treat anything other than <code>ACTIVE</code> with <code>tier: "premium"</code> as not premium — including a valid free key. Re-check on every launch and whenever the session token expires; do not cache premium status locally. The plain-text endpoint (<code>/api/key/verify</code>) returns only status, expiry and token, so it cannot distinguish tiers.</>}</p>
          <h3>{th ? 'Checkpoint และหน้า get key' : 'Checkpoints and get key pages'}</h3>
          <p>{th ? <>Checkpoint คือขั้นโฆษณาที่ผู้ใช้ต้องทำให้ครบเพื่อรับคีย์ ตั้งค่าได้ที่ Scripts → Settings → Monetization เพิ่มได้ 1 ถึง 4 ขั้น (แนะนำ 3 ขั้น) สำหรับแต่ละขั้น:</> : <>Checkpoints are the ad steps your users complete to earn a key. In Scripts → Settings → Monetization you can add 1 to 4 of them (3 recommended). For each step:</>}</p>
          <ol className="docs-steps">
            <li>{th ? 'ตั้งชื่อให้ผู้ใช้จำได้ เช่น “ขั้นที่ 1 — เยี่ยมชมเพจของเรา”' : 'Give it a label your users will recognise, like “Step 1 — Visit our Lion Studios page”.'}</li>
            <li>{th ? 'เลือก provider — Linkvertise, LootLabs หรือลิงก์ Custom ผู้ใช้เลือกว่าจะทำตัวไหน' : 'Pick the provider(s) — Linkvertise, LootLabs, or a Custom link. Users choose which one to complete.'}</li>
            <li>{th ? 'วางลิงก์โฆษณาของ provider นั้น LootLabs สร้าง locker ให้อัตโนมัติได้ด้วย' : 'Paste that provider’s ad link. LootLabs can also create its locker for you automatically.'}</li>
          </ol>
          <p>{th ? <>มีแค่นี้ที่ต้องตั้งค่า ที่อยู่สำหรับยืนยันการทำขั้น postback URL และ callback URL ถูกสร้างให้ในหน้าตั้งค่า checkpoint — ก็อป postback/callback ไปวางในแผงของผู้ให้บริการครั้งเดียว หลังจากนั้นทุกอย่างอัตโนมัติ: ขั้นหนึ่งจะนับว่าเสร็จก็ต่อเมื่อ provider ยืนยัน และคีย์จะถูกออกเมื่อครบทุกขั้น ระยะเวลาคีย์และระดับ/จำนวนงานของ LootLabs ตั้งครั้งเดียวต่อโปรเจกต์ คีย์ 24 ชั่วโมงเป็นค่าเริ่มต้นที่ดี ลองขั้นตอน get-key ได้ที่ <Link to="/getkey">/getkey</Link></> : <>That’s all you configure. The completion address, postback URL, and callback URL are generated for you in checkpoint settings — copy the postback/callback into your provider’s panel once, and after that everything is automatic: a step only counts as done when the provider confirms it, and the key is issued when every step is finished. Key length and LootLabs tier/task count are set once per project; 24-hour keys are a good default. You can try the get-key flow first at <Link to="/getkey">/getkey</Link>.</>}</p>
  </>
}

function ExternalPage() {
  const [lang, setLang] = useState<DocsLang>('js')
  const th = useDocsLocale() === 'th'
  return <>
<p>{th ? 'LuaCentrix เปิดเอนด์พอยต์เช็คคีย์สาธารณะสำหรับคำถามเดียวกันสามรูปแบบ — คำตอบข้อความธรรมดา คำตอบ JSON แบบละเอียด และการ refresh token ทุกตัวรับ HTTPS client ใด ๆ ได้: executor ใน Roblox เกมเซิร์ฟเวอร์ ตัวเปิดแอปบนเดสก์ท็อป หรือสคริปต์เซิร์ฟเวอร์ ไม่มีการจำกัดเฉพาะ Roblox และไม่มี IP whitelist สำหรับเอนด์พอยต์เหล่านี้' : 'LuaCentrix exposes public key-check endpoints for three shapes of the same question — a plain-text answer, a rich JSON answer, and a token refresh. All of them accept any HTTPS client: a Roblox executor, a game server, a desktop launcher, or a backend script. There is no Roblox-only requirement and no IP whitelist for these endpoints.'}</p>
          <Table label={th ? 'เอนด์พอยต์เช็คคีย์' : 'Key check endpoints'} head={th ? ['เอนด์พอยต์', 'คำตอบ', 'ใช้เมื่อ'] : ['Endpoint', 'Response', 'Use when']} rows={th ? [
            ['GET /api/key/verify', 'text/plain — ACTIVE|<expiry>|<token>', 'ต้องการแค่คำตอบว่าได้/ไม่ได้ และ session token สำหรับส่ง payload'],
            ['GET /api/key/check', 'application/json — status, expiry, note, tier, signature, token', 'ต้องการข้อมูลเพิ่ม หรือกำลังสร้าง integration ที่ไม่ใช่ Lua'],
            ['GET /api/key/heartbeat', 'text/plain — ACTIVE|<expiry>|<token>', 'รีเฟรช session token ที่ยังอยู่โดยไม่ต้องผ่าน gate เต็มรูปแบบ Roblox loader เรียกทุก 90 วินาที'],
            ['GET /api/key/checkpoints', 'application/json — completed, total, steps', 'ต้องการดูความคืบหน้า checkpoint ของคีย์ Roblox loader เปิดเผยเป็น getgenv().LuaCentrixRewardSteps'],
          ] : [
            ['GET /api/key/verify', 'text/plain — ACTIVE|&lt;expiry&gt;|&lt;token&gt;', 'You only need a yes/no answer and a session token for payload delivery.'],
            ['GET /api/key/check', 'application/json — status, expiry, note, tier, signature, token', 'You want richer metadata or are building a non-Lua integration.'],
            ['GET /api/key/heartbeat', 'text/plain — ACTIVE|<expiry>|<token>', 'Refresh a live session token without re-running a full gate. The Roblox loader calls this every 90 seconds.'],
            ['GET /api/key/checkpoints', 'application/json — completed, total, steps', 'You need reward checkpoint progress for a key. The Roblox loader exposes it as getgenv().LuaCentrixRewardSteps.'],
          ]} />
          <h3>{th ? 'พารามิเตอร์ใน query' : 'Query parameters'}</h3>
          <Param name="key" type="string" required>{th ? 'คีย์ของผู้ใช้ที่ต้องการตรวจสอบ' : 'The user key to validate.'}</Param>
          <Param name="scriptid" type="string">{th ? "Script ID ที่จะตรวจเทียบกับโปรเจกต์ของคีย์ ถ้าไม่ใส่ คีย์ที่ active ใด ๆ จะผ่าน ถ้าใส่ สคริปต์ต้องมีอยู่ เปิดใช้งาน และอยู่โปรเจกต์เดียวกับคีย์" : "Script ID to validate against the key's project. If omitted, any active key passes; if supplied, the script must exist, be enabled, and belong to the key's project."}</Param>
          <Param name="hwid" type="string">{th ? 'ตัวระบุเครื่องที่เสถียร Roblox loaders ใช้ client ID จาก RbxAnalyticsService ส่วนไคลเอนต์ภายนอกส่ง UUID, device ID หรือสตริงเสถียรใด ๆ ไม่เกิน 60 ตัวอักษร มันจะถูกผูกตอนใช้ครั้งแรกและบังคับใช้หลังจากนั้น' : 'A stable machine identifier. Roblox loaders use the RbxAnalyticsService client ID; external clients can send a UUID, device ID, or any stable string up to 60 characters. It is bound on first use and enforced afterward.'}</Param>
          <Param name="placeid" type="string">{th ? 'place ID ของ Roblox ที่ผู้ใช้อยู่ตอนนี้ ถ้าโปรเจกต์มีรายการ Place IDs ที่อนุญาต การเช็คจะผ่านเฉพาะใน place ที่อยู่ในรายการเท่านั้น ถ้าไม่มีรายการ ค่านี้จะถูกข้าม ลูกค้าที่ไม่ใช่ Roblox ข้ามค่านี้ได้เมื่อโปรเจกต์ไม่มีรายการ' : 'The Roblox place ID the user is currently in. If the project has a Place IDs allow-list, the check only passes inside listed places; with no allow-list the value is ignored. Non-Roblox clients can omit it for projects without an allow-list.'}</Param>
          <Code label={th ? 'curl — เช็คแบบข้อความธรรมดา' : 'curl — plain check'} text={'curl "' + BASE + '/api/key/verify?key=YOUR_KEY&scriptid=YOUR_SCRIPT_ID&hwid=DEVICE_ID"'} />
          <Code label={th ? 'curl — เช็คแบบ JSON' : 'curl — JSON check'} text={'curl "' + BASE + '/api/key/check?key=YOUR_KEY&scriptid=YOUR_SCRIPT_ID&hwid=DEVICE_ID"'} />
          <h3>{th ? 'อินทิเกรชันเต็มรูปแบบตามภาษา' : 'Full integrations by language'}</h3>
          <p>{th ? <>แต่ละตัวอย่างด้านล่างคือ gate ที่สมบูรณ์และรันได้จริง: สร้าง URL เช็คพร้อม escape ให้ถูกต้อง ตั้ง timeout 10 วินาที แยก HTTP 429 ออกจากการปฏิเสธ และอนุญาตเฉพาะเมื่อเจอ <code>ACTIVE</code> เลือกภาษาของคุณ — โค้ดชุดเดียวกันนี้ใช้กับการเช็คพรีเมียมและความคืบหน้า checkpoint ด้านล่างได้</> : <>Each example below is a complete, runnable gate: build the check URL with proper escaping, apply a 10-second timeout, treat HTTP 429 separately from a denial, and only grant access on <code>ACTIVE</code>. Pick your language — the same snippet pattern applies to the premium check and checkpoint progress below.</>}</p>
          <Table label={th ? 'ตัวเลือกอินทิเกรชันตามภาษา' : 'Integration options by language'} head={th ? ['ภาษา', 'สิ่งที่ต้องมี', 'หมายเหตุ'] : ['Language', 'Dependencies', 'Notes']} rows={th ? [
            ['JavaScript / TypeScript', 'ไม่มี — ใช้ global fetch (Node 18+ / เบราว์เซอร์)', 'ใช้ AbortSignal.timeout กำหนดเส้นตาย 10 วินาที และ parse JSON เอา tier/token'],
            ['Python', 'ไลบรารีมาตรฐาน (urllib) หรือ requests', 'urllib ใช้ได้โดยไม่ต้องติดตั้งอะไรเพิ่ม urlencode ทุกพารามิเตอร์'],
            ['C++', 'libcurl (จำเป็น); nlohmann/json (ทางเลือก)', 'ตัวอย่างไม่ต้องใช้ JSON library ก็ได้ status+tier เพิ่ม nlohmann/json เมื่อ gate โตขึ้น'],
            ['Rust', 'tokio + reqwest (json) + serde', 'struct มี typing ครบ error_for_status โชว์ 429/5xx เป็น error'],
          ] : [
            ['JavaScript / TypeScript', 'None — global fetch (Node 18+ / browsers)', 'AbortSignal.timeout for the 10s deadline; parse JSON for tier/token.'],
            ['Python', 'Standard library (urllib) or requests', 'urllib works with zero installs; urlencode every parameter.'],
            ['C++', 'libcurl (required); nlohmann/json (optional)', 'The example needs no JSON library for status+tier; add nlohmann/json as the gate grows.'],
            ['Rust', 'tokio + reqwest (json) + serde', 'Typed response struct; error_for_status surfaces 429/5xx as errors.'],
          ]} />
          <SegmentedControl className="docs-lang-tabs" label={th ? 'ภาษาของตัวอย่างอินทิเกรชัน' : 'Integration example language'} value={lang} onChange={value => setLang(value as DocsLang)} options={LANG_OPTIONS} />
          <Code label={`${LANG_NAMES[lang]} — ${th ? 'ตัวอย่างเช็คคีย์แบบเต็ม' : 'full key check integration'}`} text={FULL_EXAMPLES[lang]} lang={lang} />
          <h3>{th ? 'การลองใหม่ timeout และการแคช' : 'Retries, timeouts, and caching'}</h3>
          <ul className="docs-list">
            <li>{th ? <><strong>ตั้ง timeout 10 วินาที</strong> การเช็คที่ค้างต้องจบแบบ fail closed พร้อมข้อความ “เชื่อมต่อเซิร์ฟเวอร์ลิขสิทธิ์ไม่ได้” ชัดเจน ห้ามทำให้แอปค้าง</> : <><strong>Timeout 10 seconds.</strong> A hanging check should fail closed with a clear “could not reach the license server” message, never hang the app.</>}</li>
            <li>{th ? <><strong>ลองใหม่เฉพาะ error เครือข่ายและ 5xx</strong> สถานะปฏิเสธ (<code>EXPIRED</code>, <code>HWID_MISMATCH</code> …) คือคำตอบสุดท้าย ลองใหม่เปลี่ยนอะไรไม่ได้ รออย่างน้อย 1 วินาทีระหว่างครั้งและจำกัด 2–3 ครั้ง</> : <><strong>Retry only network errors and 5xx.</strong> A denial status (<code>EXPIRED</code>, <code>HWID_MISMATCH</code>, …) is a final answer — retrying cannot change it. Wait ≥1s between retries and cap attempts at 2–3.</>}</li>
            <li>{th ? <><strong>เจอ 429 ให้ถอย</strong> คุณเช็คบ่อยเกินไป รอไม่กี่วินาทีแล้วลองช้าลง เช็คครั้งเดียวตอนเปิดแอปก็เพียงพอ</> : <><strong>429 means back off.</strong> You’re checking too often. Wait a few seconds and retry more slowly — checking once at launch is plenty.</>}</li>
            <li>{th ? <><strong>ห้ามแคช ACTIVE เป็นถาวร</strong> เช็คใหม่ทุกครั้งที่เปิดแอปและทุกครั้งที่ session token อายุ 10 นาทีหมด การแคชวันหมดอายุไว้แสดงผลนั้นได้ แต่เชื่อสิทธิ์ที่แคชไว้ไม่ได้</> : <><strong>Never cache an ACTIVE as permanent.</strong> Re-check on every launch and whenever the 10-minute session token expires. Caching the expiry for display is fine; trusting a cached grant is not.</>}</li>
            <li>{th ? <><strong>Fail closed</strong> exception ใด ๆ body ที่ไม่ใช่ JSON หรือไม่มีฟิลด์ status ให้ถือว่าเป็นการปฏิเสธ เก็บ log สถานะดิบไว้ให้ทีมซัพพอร์ต</> : <><strong>Fail closed.</strong> Any exception, non-JSON body, or missing status field is a denial. Log the raw status for support.</>}</li>
          </ul>
          <h3>{th ? 'การเลือก HWID ที่เสถียร' : 'Choosing a stable HWID'}</h3>
          <p>{th ? 'HWID จะผูกคีย์กับอุปกรณ์เครื่องเดียวตั้งแต่ใช้สำเร็จครั้งแรก มันจึงต้องเสถียรต่อเครื่องและไม่ซ้ำต่อผู้ใช้ เลือกตัวระบุที่เสถียรที่สุดที่แพลตฟอร์มของคุณมี:' : 'The HWID binds the key to one device on first successful use, so it must be stable per machine and unique per user. Pick the most stable identifier your platform offers:'}</p>
          <Table label={th ? 'แหล่งที่มาของ HWID ตามแพลตฟอร์ม' : 'HWID sources by platform'} head={th ? ['แพลตฟอร์ม', 'แหล่ง ID ที่เสถียร', 'หมายเหตุ'] : ['Platform', 'Stable ID source', 'Notes']} rows={th ? [
            ['Roblox', 'RbxAnalyticsService:GetClientId()', 'loader ที่สร้างให้ใช้ให้อัตโนมัติ'],
            ['Windows desktop', 'MachineGuid (registry) หรือ UUID ที่บันทึกไว้ในไฟล์ config', 'บันทึก UUID ของคุณเองตอนรันครั้งแรก อย่าสร้างใหม่ทุกครั้งที่เปิดแอป'],
            ['macOS / Linux desktop', 'ไฟล์ UUID ที่บันทึกไว้ (เช่น ~/.config/<app>/device-id)', 'กฎเดียวกัน: สร้างครั้งเดียว เก็บไว้ ใช้ตลอดไป'],
            ['Server / backend', 'secret ID ประจำ deployment ที่คุณออกเอง', 'หนึ่งคีย์ = หนึ่ง deployment ห้ามส่ง ID ร่วมของทั้งฝูงเด็ดขาด'],
            ['Mobile', 'vendor/device ID จาก platform SDK ของคุณ', 'ต้องรอดจากการติดตั้งแอปใหม่ ถ้าต้องการให้คีย์ยังใช้ได้'],
          ] : [
            ['Roblox', 'RbxAnalyticsService:GetClientId()', 'Used by the generated loader automatically.'],
            ['Windows desktop', 'MachineGuid (registry) or a persisted UUID in a config file', 'Persist your own UUID on first run; do not regenerate it per launch.'],
            ['macOS / Linux desktop', 'Persisted UUID file (e.g. ~/.config/<app>/device-id)', 'Same rule: generate once, store, reuse forever.'],
            ['Server / backend', 'A per-deployment secret ID you issue yourself', 'One key = one deployment. Never send a shared fleet ID.'],
            ['Mobile', 'Vendor/device ID from your platform SDK', 'Must survive app reinstalls if you want keys to keep working.'],
          ]} />
          <p>{th ? <>ห้ามส่ง <code>hwid=unknown</code> หรือตัดพารามิเตอร์นี้ทิ้งถ้าคุณต้องการบังคับการผูก: ค่าที่ขาดจะผูกหรือปลดคีย์ที่ผูกแล้วไม่ได้ ส่ง HWID ว่างเฉพาะตอนต้องการเช็คแบบไม่ผูกโดยตั้งใจเท่านั้น</> : <>Never send <code>hwid=unknown</code> or omit the parameter when you intend to enforce binding: omitted values cannot bind or unlock a bound key. Send an empty HWID only for intentionally unbound checks.</>}</p>
          <h3>{th ? 'Session token อธิบายง่าย ๆ' : 'Session tokens, in plain terms'}</h3>
          <ol className="docs-steps">
            <li>{th ? 'เมื่อเช็คผ่าน คุณจะได้ session token อายุสั้น (10 นาที) คิดว่าเป็นสายรัดข้อมือ: มันพิสูจน์ว่าอุปกรณ์นี้เพิ่งผ่านการเช็ค' : 'When a check succeeds, you also get a short-lived session token (10 minutes). Think of it as a wristband: it proves this device just passed a check.'}</li>
            <li>{th ? 'Roblox loaders ใช้มันเพื่อดึงสคริปต์ที่ปกป้องของคุณ ถ้าแอปของคุณต้องการแค่คำตอบใช่/ไม่ใช่ ข้าม token ทิ้งได้เลย' : 'Roblox loaders use it to fetch your protected script. If your own app only needs a yes/no answer, you can ignore the token entirely.'}</li>
            <li>{th ? 'loader ที่สร้างให้จะ refresh token อัตโนมัติขณะทำงาน เซสชันยาวจึงทำงานต่อได้ ส่วนแอปของคุณเองให้เช็คคีย์ใหม่เมื่อต้องการ' : 'The generated loader refreshes the token automatically while it runs, so long sessions keep working. In your own app, just run the key check again when needed.'}</li>
            <li>{th ? 'Token ใช้ได้เฉพาะกับสคริปต์และอุปกรณ์ที่ออกให้เท่านั้น และหยุดทำงานหลัง 10 นาที' : 'Tokens only work for the script and device they were issued to, and stop working after 10 minutes.'}</li>
          </ol>
          <h3>{th ? 'ความคืบหน้า checkpoint' : 'Checkpoint progress'}</h3>
          <p>{th ? <>สำหรับคีย์ที่ออกผ่าน checkpoint ของระบบสร้างรายได้ <code>GET /api/key/checkpoints?key=…</code> จะคืน <code>{'{ completed, total, steps }'}</code> ของ reward session ที่ออกคีย์นั้น (เป็นศูนย์ทั้งหมดถ้าคีย์ไม่ได้มาจาก reward session) ใช้แสดงความคืบหน้าหรือ gate ซ้ำจนกว่าทุกขั้นจะเสร็จ:</> : <>For keys issued through monetization checkpoints, <code>GET /api/key/checkpoints?key=…</code> returns <code>{'{ completed, total, steps }'}</code> for the reward session that issued the key (all zeros if the key did not come from a reward session). Use it to show progress or re-gate until every step is complete:</>}</p>
          <Code label={th ? 'curl — ความคืบหน้า checkpoint' : 'curl — checkpoint progress'} text={'curl "' + BASE + '/api/key/checkpoints?key=YOUR_KEY"'} />
          <Code label={`${LANG_NAMES[lang]} — ${th ? 'ความคืบหน้า checkpoint' : 'checkpoint progress'}`} text={CHECKPOINT_EXAMPLES[lang]} lang={lang} />
          <h3>{th ? 'รายละเอียดคำตอบ' : 'Response details'}</h3>
          <p>{th ? <>เช็คสำเร็จแบบข้อความธรรมดา: <code>ACTIVE|&lt;authExpire&gt;|&lt;token&gt;</code> ค่า <code>authExpire</code> เป็นเวลา Unix milliseconds หรือ <code>0</code> หมายถึงไม่มีวันหมดอายุ token เป็น session อายุ 10 นาทีสำหรับเอนด์พอยต์ payload ที่ปกป้อง ลูกค้าภายนอกที่แค่ gate ซอฟต์แวร์ตัวเองข้าม token ทิ้งได้เลย</> : <>Plain check success: <code>ACTIVE|&lt;authExpire&gt;|&lt;token&gt;</code>. <code>authExpire</code> is Unix milliseconds or <code>0</code> for no expiry. The token is a 10-minute session used by the protected-payload endpoint; external clients that only gate their own software can ignore it.</>}</p>
          <Code label={th ? 'ตัวอย่างคำตอบเช็คแบบ JSON สำเร็จ' : 'JSON check success'} lang="js" text={'{\n  "status": "ACTIVE",\n  "auth_expire": 1730000000000,\n  "note": "buyer name",\n  "hwid": "device-id",\n  "tier": "premium",\n  "token": "…"\n}'} />
          <Table label={th ? 'ฟิลด์ในคำตอบเช็คแบบ JSON' : 'JSON check response fields'} head={th ? ['ฟิลด์', 'ความหมาย'] : ['Field', 'Meaning']} rows={th ? [
            ['status', 'ACTIVE เมื่อคีย์รันได้ อย่างอื่น (DENIED) คือการปฏิเสธ — body ปฏิเสธแบบ JSON คือ { "status": "DENIED", "signature": "" }'],
            ['auth_expire', 'เวลา Unix milliseconds ที่คีย์หมดอายุ หรือ 0 สำหรับคีย์ตลอดชีพ'],
            ['note', 'โน้ตส่วนตัวที่คุณตั้งตอนสร้างคีย์'],
            ['tier', 'free หรือ premium — มีเฉพาะในเอนด์พอยต์ JSON แบบนี้เท่านั้น gate พรีเมียมจึงต้องใช้เอนด์พอยต์นี้'],
            ['signature', 'ลายเซ็นเซิร์ฟเวอร์เหนือ session payload (คีย์ สคริปต์ วันหมดอายุ อุปกรณ์ place และช่วงเวลา) มีไว้ช่วยซัพพอร์ต debug การปฏิเสธ token'],
            ['token', 'session token อายุ 10 นาทีสำหรับส่ง payload ผูกอยู่กับคีย์ สคริปต์ อุปกรณ์ place และ IP นี้'],
          ] : [
            ['status', 'ACTIVE when the key may run. Anything else (DENIED) is a refusal — the JSON denial body is just { "status": "DENIED", "signature": "" }.'],
            ['auth_expire', 'Unix milliseconds when the key expires, or 0 for a lifetime key.'],
            ['note', 'The private note you set when generating the key.'],
            ['tier', 'free or premium — only present like this on the JSON endpoint, which is why premium gates must use it.'],
            ['signature', 'Server signature over the session payload (key, script, expiry, device, place, and time bucket). Useful for debugging token rejections with support.'],
            ['token', 'The 10-minute session token for payload delivery. It is bound to this key, script, device, place, and IP.'],
          ]} />
          <h3>{th ? 'POST แทน GET' : 'POST instead of GET'}</h3>
          <p>{th ? <><code>check</code>, <code>verify</code> และ <code>heartbeat</code> รับ POST ด้วยชื่อฟิลด์เดียวกันใน JSON body ได้เช่นกัน สะดวกเมื่อไม่อยากให้คีย์โผล่ใน proxy หรือ server log เป็น query string ถ้าส่งฟิลด์เดียวกันมาสองที่ ค่าใน body จะชนะ คำตอบเหมือนกันทั้งสองวิธี</> : <><code>check</code>, <code>verify</code>, and <code>heartbeat</code> also accept POST with the same field names in a JSON body — handy when you do not want keys sitting in proxy or server logs as query strings. When a field is sent in both places, the body value wins. Responses are identical either way.</>}</p>
          <p>{th ? <>เชื่อเฉพาะคำตอบที่มาจาก {BASE} ผ่าน HTTPS โดยตรงเท่านั้น ห้ามเชื่อ status, token หรือ signature ที่ผู้ใช้ส่งมาเอง — ถามเซิร์ฟเวอร์ของเราด้วยตัวเองเสมอ</> : <>Only trust answers that come straight from {BASE} over HTTPS. Never trust a status, token, or signature that a user sends you themselves — always ask our server yourself.</>}</p>
          <h3>{th ? 'การจัดการความผิดพลาด' : 'Handling failures'}</h3>
          <p>{th ? 'สถานะที่ไม่ใช่ ACTIVE หมายถึงการเข้าถึงถูกปฏิเสธ แสดงสถานะนั้นให้ผู้ใช้เห็น:' : 'Any non-ACTIVE status means access is denied. Reflect the status to the user:'}</p>
          <Table label={th ? 'ค่าความหมายของสถานะคีย์' : 'Key status values'} head={th ? ['สถานะ', 'ความหมาย'] : ['Status', 'Meaning']} rows={th ? [
            ['KEY_NOT_FOUND', 'ไม่มีคีย์ที่มีค่านี้อยู่'],
            ['PAUSED / BANNED', 'คีย์มีอยู่แต่ไม่ได้ active'],
            ['EXPIRED', 'เวลาหมดอายุของคีย์ผ่านไปแล้ว'],
            ['SCRIPT_NOT_FOUND', 'Script ID ผิด ปิดใช้งานอยู่ หรืออยู่โปรเจกต์อื่น'],
            ['HWID_MISMATCH', 'คีย์ผูกอยู่กับ device ID อื่น'],
            ['RATE_LIMITED', 'คุณเช็คบ่อยเกินไป รอไม่กี่วินาทีแล้วเช็คให้ช้าลง — ครั้งเดียวตอนเปิดแอปก็เพียงพอ'],
          ] : [
            ['KEY_NOT_FOUND', 'No key with that value exists.'],
            ['PAUSED / BANNED', 'The key exists but is not active.'],
            ['EXPIRED', 'The expiry time has passed.'],
            ['SCRIPT_NOT_FOUND', 'Script ID is wrong, disabled, or in another project.'],
            ['HWID_MISMATCH', 'The key is bound to a different device ID.'],
            ['RATE_LIMITED', 'You’re checking too often. Wait a few seconds and check more slowly — once at launch is enough.'],
          ]} />
          <Code label={th ? 'ตัวอย่างตอบกลับเมื่อล้มเหลว — แบบข้อความธรรมดา' : 'Failure — plain'} text={'HWID_MISMATCH|0|'} />
          <div className="docs-callout"><IconShieldCheck size={18} aria-hidden="true" /><div><strong>{th ? 'ใช้ executor ภายนอกเป็นระบบคีย์' : 'External executor as a keysystem'}</strong><p>{th ? <>เรียก <code>/api/key/check</code> ตอนเริ่มแอป ก่อนโค้ดที่ปกป้องชิ้นใดจะทำงาน ถือว่า <code>ACTIVE</code> คือสัญญาอนุญาต เก็บวันหมดอายุที่ได้รับไว้แสดงผล และเช็คใหม่ทุกครั้งที่เปิดแอป เพราะ HWID binding ถูกบังคับฝั่งเซิร์ฟเวอร์ การแชร์หนึ่งคีย์ข้ามเครื่องจะใช้ไม่ได้อัตโนมัติหลังเช็คสำเร็จครั้งแรก</> : <>Call <code>/api/key/check</code> at startup, before any protected code runs. Treat <code>ACTIVE</code> as a license grant, store the returned expiry locally for display, and re-check on launch. Because HWID binding is enforced server-side, sharing one key across devices fails automatically after the first successful check.</>}</p></div></div>
          <h3>{th ? 'ส่งสคริปต์ที่ปกป้องให้แอปของคุณเอง' : 'Delivering protected scripts to your own app'}</h3>
          <p>{th ? <>ถ้าคุณโฮสต์สคริปต์ที่ปกป้องไว้กับเราและแอปของคุณไม่ใช่ Roblox ให้ส่ง token จากการเช็คคีย์ไปยัง <code>GET /p/:scriptId?token=…</code> เพื่อดาวน์โหลดสคริปต์ มันใช้ได้เฉพาะตอน token ยังสด (10 นาที) และเฉพาะสคริปต์กับอุปกรณ์ที่ออกให้เท่านั้น</> : <>If you host a protected script with us and your app isn’t Roblox, pass the token from the key check to <code>GET /p/:scriptId?token=…</code> to download the script. It only works while the token is fresh (10 minutes) and only for the script and device it was issued to.</>}</p>
          <h3>{th ? 'Custom key UI กับคีย์ภายนอก' : 'Custom key UI with external keys'}</h3>
          <p>{th ? <>ถ้าคุณอัปโหลด custom key UI มันจะรันก่อน loader จะ verify อะไรเลย เก็บคีย์ภายนอกของคุณที่นั่น ตั้งค่า <code>getgenv().LuaCentrixKey</code> แล้วตั้ง <code>getgenv().LuaCentrixKeyReady = true</code> — loader จะส่งคีย์นั้นต่อไปยังขั้น verify ซึ่งจะถามเอนด์พอยต์ของคุณและออก session token ให้ การปิดสวิตช์ระบบคีย์ LuaCentrix ไม่เปลี่ยนเรื่องนี้ตราบใดที่ระบบภายนอกของคุณยังเปิดอยู่ payload ยังต้องใช้ token จากการเช็คภายนอกที่สำเร็จ เฉพาะตอนปิดสวิตช์ <strong>และ</strong>ไม่มีระบบภายนอกเปิดอยู่เท่านั้น loader จึงจะข้ามการ verify ทั้งหมด (สถานะกลายเป็น <code>"open"</code>)</> : <>If you upload a custom key UI, it runs before the loader verifies anything. Collect your external key there, store it in <code>getgenv().LuaCentrixKey</code>, and set <code>getgenv().LuaCentrixKeyReady = true</code> — the loader then sends that key to the verify step, which asks your endpoint and mints the session token. Turning the LuaCentrix key system toggle off does not change this as long as your external system stays enabled; payloads still require a token from a successful external check. Only when the toggle is off <strong>and</strong> no external system is enabled does the loader skip verification entirely (its status becomes <code>"open"</code>).</>}</p>
  </>
}

function LoaderPage() {
  const th = useDocsLocale() === 'th'
  return <>
<p>{th ? 'Loader คือสคริปต์ Luau ตัวเล็กที่ผู้ใช้ของคุณรัน คุณไม่ต้องเขียนเอง — ก๊อปลิงก์ loader ของสคริปต์ (หรือทั้งโปรเจกต์) จากการตั้งค่า แล้วส่งลิงก์นั้นให้ผู้ใช้ เบื้องหลังมันทำสิ่งเหล่านี้เอง:' : 'The loader is the small Luau snippet your users run. You don’t write it — copy the loader link for a script (or for a whole project) from its settings and give that link to your users. Behind the scenes it does four things on its own:'}</p>
          <ol className="docs-steps">
            <li>{th ? 'ถ้าโปรเจกต์มี custom key UI จะดาวน์โหลดและรันก่อน แล้วรอสูงสุด 10 นาทีให้ผู้ใช้กรอกคีย์เสร็จ' : 'If the project has a custom key UI, downloads and runs it first, then waits up to 10 minutes for the user to finish entering their key.'}</li>
            <li>{th ? <>ขอคีย์ที่ผู้ใช้ตั้งไว้ใน <code>getgenv().LuaCentrixKey</code> แล้วเช็ค — ข้ามขั้นนี้ทั้งหมดเมื่อระบบคีย์ของโปรเจกต์ปิดและไม่มีระบบภายนอกเปิดอยู่</> : <>Asks for the key your user set in <code>getgenv().LuaCentrixKey</code> and checks it — skipped entirely when the project key system is off and no external system is enabled.</>}</li>
            <li>{th ? 'อ่าน device ID (HWID) เพื่อให้คีย์ผูกกับเครื่องนั้น' : 'Reads the device ID (HWID) so the key binds to that machine.'}</li>
            <li>{th ? 'ดาวน์โหลดสคริปต์ที่ปกป้องของคุณเฉพาะหลังเช็คผ่านแล้ว (หรือดาวน์โหลดตรง ๆ ในโหมดเปิด)' : 'Downloads your protected script only after the check passes (or directly, in open mode).'}</li>
            <li>{th ? 'รันมัน ถ้ามีอะไรผิดพลาด ผู้ใช้จะเห็นเหตุผลแทนสคริปต์' : 'Runs it. If anything fails, the user sees the reason instead of the script.'}</li>
          </ol>
          <p>{th ? <>ขณะเซสชันทำงานในโหมด token loader จะเช็คซ้ำทุก 90 วินาที (<code>/api/key/heartbeat</code>) และสลับ token ใหม่เข้ามา เซสชันหลายชั่วโมงจึงไม่ตายตอน token แรกหมดอายุ ถ้าการเช็คซ้ำอยู่ ๆ ล้มเหลว — คีย์ถูกหยุด แบน หรือหมดอายุกลางเซสชัน — loader จะเตะผู้เล่นออกจากเกมทันทีที่ heartbeat ถัดไป (สูงสุด 90 วินาที) และปฏิเสธการโหลดครั้งต่อไปทั้งหมด</> : <>While a session runs in token mode, the loader re-checks every 90 seconds (<code>/api/key/heartbeat</code>) and swaps in the fresh token, so a multi-hour session does not die when the first token expires. If a re-check suddenly fails — the key was paused, banned, or expired mid-session — the loader kicks the player at the next heartbeat (within 90 seconds) and denies every later load.</>}</p>
          <h3>{th ? 'LuaCentrix Core ในสคริปต์ของคุณ' : 'LuaCentrix Core in your scripts'}</h3>
          <p>{th ? <>ก่อนสคริปต์ของคุณจะรัน loader จะตั้งไลบรารีแกนกลางเล็ก ๆ ไว้ที่ <code>getgenv().LuaCentrix</code> (ชื่อแฝง <code>LC</code>) ใช้มันจากโค้ดฮับของคุณ:</> : <>Before your scripts run, the loader sets up a small core library at <code>getgenv().LuaCentrix</code> (alias <code>LC</code>). Use it from your hub code:</>}</p>
          <Code label="Lua — LuaCentrix Core" text={'local lib = getgenv().LuaCentrix\nlocal Players = lib.service.Players\nlocal VirtualUser = cloneref(lib.service.VirtualUser)\n\nlib.run(function()\n  -- whole features, protected: errors are reported to the creator\nend)\n\nlocal ok, result = lib.call(function()\n  return riskyRemote:InvokeServer()\nend)\n\nlib.reportBug("Teleport failed", "stuck at sea island", { step = "boat" })'} lang="lua" />
          <ul className="docs-list">
            <li>{th ? <><code>lib.service.X</code> — บริการ Roblox ใด ๆ ตามชื่อ clone ด้วย <code>cloneref</code> ถ้า executor ของคุณรองรับ (เช่น <code>lib.service.VirtualUser</code>)</> : <><code>lib.service.X</code> — any Roblox service by name, cloned with <code>cloneref</code> when your executor supports it (for example <code>lib.service.VirtualUser</code>).</>}</li>
            <li>{th ? <><code>lib.call(fn, ...)</code> — รันฟังก์ชันแบบมีการป้องกัน (เหมือน <code>pcall</code> แต่ crash จะส่งถึง creator) <code>lib.run(fn)</code> คือแบบเดียวกันแต่ทำงานใน thread แยก <code>lib.wrap(fn)</code> ป้องกัน callback</> : <><code>lib.call(fn, ...)</code> — runs a function protected (like <code>pcall</code>, but crashes are sent to the creator). <code>lib.run(fn)</code> is the same, spawned. <code>lib.wrap(fn)</code> protects callbacks.</>}</li>
            <li>{th ? <><code>lib.reportBug(title, message, extra?)</code> — ส่งรายงานบั๊กด้วยตัวเอง</> : <><code>lib.reportBug(title, message, extra?)</code> — send a manual bug report.</>}</li>
            <li>{th ? <><code>LC.keyStatus()</code> / <code>LC.expiry()</code> — สถานะการเช็คล่าสุดและวันหมดอายุ ในโหมดเปิด (ปิดระบบคีย์ ไม่มีระบบภายนอก) สถานะจะเป็น <code>"open"</code> และวันหมดอายุเป็น 0</> : <><code>LC.keyStatus()</code> / <code>LC.expiry()</code> — the last check status and expiry. In open mode (key system off, no external system) the status is <code>"open"</code> and expiry is 0.</>}</li>
            <li>{th ? <>รายงานอัตโนมัติรวมชื่อผู้ใช้ Place ID สคริปต์และบรรทัดโค้ด ชื่อ executor และ traceback ผู้สร้างเห็นได้ภายใต้ <strong>Owner → Bug reports</strong></> : <>Automatic reports include the username, Place ID, script and code line, executor name, and traceback. Creators see them under <strong>Owner → Bug reports</strong>.</>}</li>
          </ul>
          <h3>{th ? 'จำกัดเกมที่อนุญาต (Place IDs)' : 'Restricting to certain games (Place IDs)'}</h3>
          <p>{th ? 'ในการตั้งค่าโปรเจกต์ คุณสามารถระบุ place ID ของ Roblox ที่สคริปต์ของคุณอนุญาตให้ทำงานได้ ถ้าตั้งไว้ loader จะหยุดผู้เล่นใน place อื่นอย่างสุภาพ เว้นรายการว่างไว้คืออนุญาตทุก place' : 'In project settings you can list the Roblox place IDs where your scripts are allowed to run. If you set them, the loader politely stops players in any other place. Leave the list empty to allow every place.'}</p>
          <h3>{th ? 'ข้อความที่ผู้ใช้เห็นเมื่อมีอะไรผิดพลาด' : 'What users see when something is wrong'}</h3>
          <Table label={th ? 'ข้อความของ loader ที่ผู้ใช้อาจเห็น' : 'Loader messages users may see'} head={th ? ['ข้อความ', 'หมายความว่าอะไร'] : ['Message', 'What it means']} rows={th ? [
            ['LuaCentrix: set getgenv().LuaCentrixKey to your key', 'loader รันก่อนมีการตั้งค่าใด ๆ ผู้ใช้ต้องตั้ง getgenv().LuaCentrixKey ก่อน'],
            ['LuaCentrix: <status>', 'การเช็คคีย์ถูกปฏิเสธและแสดงสถานะจากเซิร์ฟเวอร์ตรง ๆ — เช่น HWID_MISMATCH เมื่อคีย์ผูกกับอุปกรณ์อื่น หรือ EXPIRED หลังหมดเวลา'],
            ['LuaCentrix: access denied', 'เช็คผ่านแล้วแต่ payload ที่ปกป้องถูกปฏิเสธ — มักเป็น session token เก่าหรือไม่ตรง รัน loader ใหม่จะได้ token ใหม่'],
            ['Game not supported (kick)', 'place ปัจจุบันไม่อยู่ในรายการ Place IDs ที่อนุญาตของโปรเจกต์'],
            ['LuaCentrix: key UI timed out', 'key UI ไม่ได้ส่งสัญญาณว่าพร้อมภายใน 10 นาที จึงไม่มีอะไรโหลด'],
            ['LuaCentrix: key entry cancelled', 'ผู้ใช้ยกเลิกออกจาก custom key UI'],
            ['LuaCentrix: custom key UI failed: ...', 'ตัว custom key UI เอง error — ตรวจไฟล์ UI ที่บันทึกไว้ใน Project settings → Access'],
          ] : [
            ['LuaCentrix: set getgenv().LuaCentrixKey to your key', 'The loader ran before any key was set. The user needs to set getgenv().LuaCentrixKey first.'],
            ['LuaCentrix: <status>', 'The key check was refused and the server status is shown as-is — for example HWID_MISMATCH when the key is bound to another device, or EXPIRED after its time ran out.'],
            ['LuaCentrix: access denied', 'The check passed but the protected payload was rejected — usually a stale or mismatched session token. Running the loader again gets a fresh one.'],
            ['Game not supported (kick)', 'The current place is not in the project’s Place IDs allow-list.'],
            ['LuaCentrix: key UI timed out', 'The key UI did not signal readiness within 10 minutes, so nothing loaded.'],
            ['LuaCentrix: key entry cancelled', 'The user cancelled out of the custom key UI.'],
            ['LuaCentrix: custom key UI failed: ...', 'The custom key UI itself errored — check the UI file saved in Project settings → Access.'],
          ]} />
{null}
</>
}

function ObfuscatorPage() {
  const th = useDocsLocale() === 'th'
  return <>
<p>{th ? <>เครื่องมือทำงานในเบราว์เซอร์ของคุณ: มัน parse และ validate ซอร์สด้วย Luau ใช้ transform ตรวจ generated Luau ซ้ำแล้วคืนผลลัพธ์ที่ดาวน์โหลดได้ ยกเลิกการรันได้ทุกเมื่อ ไฟล์ต้นฉบับของคุณไม่ถูกแก้ไข การรันที่จบสมบูรณ์นับเข้าโควตาแผนของคุณ (Starter 50, Intermediate 100, Advance 300; Free ไม่มี obfuscator) ใช้ <Link to="/app/obfuscator">workspace obfuscator</Link> หรือ <Link to="/compare">เปรียบเทียบโปรไฟล์การปกป้อง</Link></> : <>The engine runs in your browser: it parses and validates your source with Luau, applies transforms, validates the generated Luau again, then returns downloadable output. You can cancel a run at any time; your original file is never modified. Finished runs count against your plan allowance (Starter 50, Intermediate 100, Advance 300; Free does not include the obfuscator). Use the <Link to="/app/obfuscator">workspace obfuscator</Link> or <Link to="/compare">compare protection profiles</Link>.</>}</p>
          <Table label={th ? 'โปรไฟล์การปกป้อง' : 'Protection profiles'} head={th ? ['ระดับ', 'มันทำอะไร', 'เหมาะกับ'] : ['Level', 'What it does', 'Good for']} rows={th ? [
            ['Low', 'เปลี่ยนชื่อตัวแปรและเข้ารหัสข้อความให้อ่านยาก ในไฟล์ขนาดกะทัดรัด', 'งานปล่อยด่วนที่เน้นขนาดไฟล์'],
            ['Medium', 'ทุกอย่างใน Low บวกกับตัวเลขที่สลับค่า ตัวเช็คหลอกเพิ่ม และการสลับเลย์เอาต์', 'สคริปต์ส่วนใหญ่ — สมดุลระหว่างการปกป้องและความเร็ว'],
            ['Max', 'ทุกอย่างใน Medium สลับรูปแบบใหม่ทุกบิลด์', 'สคริปต์ที่มีค่าที่สุดของคุณ ทดสอบผลลัพธ์ทุกครั้งก่อนปล่อย'],
          ] : [
            ['Low', 'Renames variables and encodes text so the code is hard to read, in a compact file.', 'Quick releases where file size matters most.'],
            ['Medium', 'Everything in Low, plus scrambled numbers, extra decoy checks, and a shuffled layout.', 'Most scripts — a good balance of protection and speed.'],
            ['Max', 'Everything in Medium, reshuffled differently on every build.', 'Your most valuable scripts. Always test the output first.'],
          ]} />
          <h3>{th ? 'สิ่งที่คาดหวังได้' : 'What to expect'}</h3>
          <ul className="docs-list">
            <li>{th ? <>โค้ดของคุณถูกออกแบบให้ทำงานเหมือนเดิม — ชื่อตัวแปรเปลี่ยน แต่ชื่อของ Roblox (เช่น <code>game</code> หรือ <code>HttpGet</code>) ไม่ถูกเปลี่ยนชื่อ และควรตรวจเส้นทางสำคัญด้วย Behavior check หรือ executor ปลายทาง</> : <>Obfuscation is designed to preserve behavior while variable names change. Roblox names (like <code>game</code> or <code>HttpGet</code>) are never renamed. Use Behavior check and your target executor to verify the paths you rely on.</>}</li>
            <li>{th ? 'ทุกบิลด์หน้าตาแตกต่างกันเล็กน้อย แม้จากไฟล์เดียวกัน เป็นเรื่องปกติ' : 'Every build looks a little different, even from the same file. That’s normal.'}</li>
            <li>{th ? 'ไฟล์ที่จบมักใหญ่กว่าซอร์สของคุณหลายเท่า Medium และ Max ช้ากว่า Low เล็กน้อย' : 'The finished file is usually a few times larger than your source. Medium and Max run a little slower than Low.'}</li>
            <li>{th ? 'ผลลัพธ์ถูกตรวจก่อนให้ดาวน์โหลด ถ้าสร้างบิลด์อย่างปลอดภัยไม่ได้ คุณจะได้ error และไฟล์ต้นฉบับไม่ถูกแตะต้อง' : 'Output is checked before you can download it. If a build can’t be made safely, you’ll get an error and your original file is untouched.'}</li>
          </ul>
          <div className="docs-callout"><IconShieldCheck size={18} aria-hidden="true" /><div><strong>{th ? 'ข้อจำกัดที่พูดตรง ๆ' : 'Honest limitation'}</strong><p>{th ? 'Obfuscation เพิ่มต้นทุนการทำ reverse-engineering มันไม่ใช่การเข้ารหัสลับเทียบกับ runtime ที่คุณควบคุมไม่ได้ และไม่มีบริการใดรับประกันว่าซอร์สจะกู้คืนไม่ได้ เก็บต้นฉบับของคุณไว้เสมอและทดสอบผลลัพธ์ใน executor ปลายทางก่อนปล่อย' : 'Obfuscation raises reverse-engineering cost. It is not cryptographic security against a runtime you do not control, and no service can guarantee that source is unrecoverable. Always keep your original and test output in the target executor before shipping.'}</p></div></div>
          <h3>{th ? 'ตรวจพฤติกรรมก่อนเผยแพร่' : 'Check behavior before publishing'}</h3>
          <p>{th ? <>หลังสร้างบิลด์ ให้ใช้ <strong>Behavior check</strong> ใน Obfuscator: ทั้งซอร์สและผลลัพธ์จะถูกรันอย่างละสองครั้งใน Luau sandbox ใหม่บนเบราว์เซอร์ของคุณ แล้วเทียบค่าที่ return, ข้อความ print/warn และข้อมูลที่ test harness ส่งกลับ ระบุตำแหน่งแรกที่ต่างได้ และดาวน์โหลดรายงาน JSON ที่ลงนามแล้วไม่ได้ งานนี้ครอบคลุมเฉพาะ pure Luau — ไม่จำลอง Roblox API, executor หรือประสิทธิภาพ และเป็นหลักฐานสำหรับกรณีทดสอบที่คุณให้มา ไม่ใช่การรับประกันทุกเส้นทางของโค้ด</> : <>After a build, use <strong>Behavior check</strong> in the Obfuscator: the original and protected code each run twice in fresh Luau sandboxes in your browser. It compares return values, print/warn output, and data returned by your test harness, can point to the first difference, and can download an unsigned JSON report. This covers pure Luau only — it does not simulate Roblox APIs, executors, or performance, and it is evidence for the cases you supply, not a guarantee for every code path.</>}</p>
          <h3>{th ? 'ข้อจำกัด' : 'Limits'}</h3>
          <p>{th ? <>อินพุตไม่เกิน 1 MB ผลลัพธ์ obfuscated ไม่เกินเพดาน 8 MB interpolated strings รองรับแล้วและถูกแปลงให้อยู่ในรูปแบบที่เครื่องมือ validate ได้ก่อนเริ่มป้องกัน</> : <>Input up to 1 MB; generated output capped at 8 MB. Interpolated strings are supported and normalized into the validated form before protection starts.</>}</p>
          <h3>{th ? 'การเผยแพร่ผลลัพธ์' : 'Publishing the output'}</h3>
          <p>{th ? <>หลังการรันเสร็จ คุณดาวน์โหลดผลลัพธ์เป็นไฟล์ <code>.lua</code> หรือเผยแพร่ลงสคริปต์เป็นเวอร์ชันใหม่จากเวิร์กสเปซได้เลย การเผยแพร่คือสิ่งที่ทำให้บิลด์ที่ปกป้องแล้วเป็นตัวที่ loader เสิร์ฟ — แค่ดาวน์โหลดอย่างเดียวไม่เปลี่ยนอะไรบนเซิร์ฟเวอร์ การรันที่จบสมบูรณ์นับครั้งเดียวต่อโควตาแผน การเผยแพร่ภายหลังไม่เสียโควตาเพิ่ม และการยกเลิกการรันไม่นับเลย เก็บซอร์สต้นฉบับของคุณไว้ที่ปลอดภัย: การเผยแพร่จะแทนที่ซอร์สปัจจุบันของสคริปต์ และเวอร์ชันก่อนหน้าจะอยู่ในประวัติเวอร์ชันให้ย้อนกลับได้</> : <>After a run finishes you can download the result as a <code>.lua</code> file or publish it straight onto a script as a new version from the workspace. Publishing is what makes the protected build the one your loader serves — downloading alone changes nothing on the server. Each finished run counts once against your plan allowance; publishing afterwards does not cost extra, and cancelling a run does not count at all. Keep your original source somewhere safe: publishing replaces the script’s current source, and the previous version stays available in version history if you need to roll back.</>}</p>
</>
}

function ApiPage() {
  const th = useDocsLocale() === 'th'
  return <>
<p>{th ? <>คนส่วนใหญ่ไม่เรียกสิ่งเหล่านี้โดยตรง — แดชบอร์ดและ loader จัดการให้คุณ มันอยู่ตรงนี้เผื่อคุณกำลังสร้าง integration ของตัวเอง ทุกอย่างอยู่ใต้ <code>{BASE}</code> และตอบผ่าน HTTPS</> : <>Most people never call these directly — the dashboard and loader handle them for you. They’re here in case you’re building your own integration. Everything is relative to <code>{BASE}</code> and answers over HTTPS.</>}</p>
          <Table label={th ? 'เอนด์พอยต์ที่ใช้ประจำ' : 'Everyday endpoints'} head={th ? ['ที่อยู่', 'ทำอะไร'] : ['Address', 'What it does']} rows={th ? [
            ['GET /api/key/check?key=…&scriptid=…&hwid=…&placeid=…', 'เช็คสิทธิ์ลิขสิทธิ์แบบเต็มพร้อมวันหมดอายุ โน้ต tier และ session token ตัวที่อินทิเกรชันส่วนใหญ่ใช้'],
            ['GET /api/key/verify?key=…&scriptid=…&hwid=…&placeid=…', 'เช็คแบบ yes/no ง่าย ๆ สำหรับ loader: ACTIVE หรือเหตุผลที่ล้มเหลว'],
            ['GET /api/key/heartbeat?key=…&scriptid=…&hwid=…&placeid=…', 'รีเฟรช session token ที่ยังอยู่ พารามิเตอร์และคำตอบข้อความธรรมดา ACTIVE|<expiry>|<token> เหมือน verify'],
            ['POST /api/key/check, /api/key/verify, /api/key/heartbeat', 'การเช็คสามตัวเดียวกันแต่ส่งพารามิเตอร์ใน JSON body แทน query string ค่าใน body ชนะเมื่อส่งมาทั้งสองที่'],
            ['GET /api/key/checkpoints?key=…', 'คีย์รางวัลทำขั้น monetization เสร็จไปเท่าไหร่'],
            ['GET /api/health', 'เซิร์ฟเวอร์ลิขสิทธิ์ยังอยู่ไหม ใช้ทำจุดสถานะในแอปของคุณได้'],
          ] : [
            ['GET /api/key/check?key=…&scriptid=…&hwid=…&placeid=…', 'Full license check with expiry, note, tier, and a session token. The one most integrations use.'],
            ['GET /api/key/verify?key=…&scriptid=…&hwid=…&placeid=…', 'Simple yes/no check for loaders: ACTIVE or a reason it failed.'],
            ['GET /api/key/heartbeat?key=…&scriptid=…&hwid=…&placeid=…', 'Refreshes a live session token. Same parameters and plain-text ACTIVE|<expiry>|<token> answer as verify.'],
            ['POST /api/key/check, /api/key/verify, /api/key/heartbeat', 'The same three checks with parameters in a JSON body instead of the query string. Body values win when both are sent.'],
            ['GET /api/key/checkpoints?key=…', 'How many monetization steps a reward key has finished.'],
            ['GET /api/health', 'Is the license server up? Handy for a status dot in your own app.'],
          ]} />
          <Table label={th ? 'ที่อยู่ loader และ payload' : 'Loader and payload addresses'} head={th ? ['ที่อยู่', 'ทำอะไร'] : ['Address', 'What it does']} rows={th ? [
            ['GET /l/:scriptId', 'loader ของ Roblox สำหรับสคริปต์หนึ่งตัว นี่คือลิงก์ที่ส่งให้ผู้ใช้'],
            ['GET /p/:scriptId?token=…&hwid=…&placeid=…', 'ดาวน์โหลด payload ที่ปกป้อง ต้องใช้ session token สดจากการเช็คสำเร็จโดยอุปกรณ์และ place เดียวกัน'],
            ['GET /keyui/:projectId', 'ซอร์ส custom key UI ของโปรเจกต์ ถ้ามีบันทึกไว้ loader จะดึงและรันก่อนขั้นเช็คคีย์'],
            ['GET /keyui-template', 'เทมเพลตหน้าต่างกรอกคีย์เริ่มต้น (CentrixUI_KeyUI.luau) — ดาวน์โหลดได้จากหน้า Access เพื่อนำไปแก้เป็น custom UI'],
            ['GET /keyui-icon/:projectId?v=…', 'ไอคอน PNG ของหน้าต่างกรอกคีย์ที่ตั้งไว้ในโปรเจกต์ (ถ้ามี)'],
            ['GET /getkey/:projectId', 'สร้างหรือใช้ reward session เดิมของ IP นี้แล้วพาไปหน้า checkpoints ของโปรเจกต์ (เฉพาะโปรเจกต์ที่มี checkpoint ตั้งไว้)'],
          ] : [
            ['GET /l/:scriptId', 'The generated Roblox loader for one script. This is the link you hand to users.'],
            ['GET /p/:scriptId?token=…&hwid=…&placeid=…', 'The protected payload download. Requires a fresh session token from a successful check by the same device and place.'],
            ['GET /keyui/:projectId', 'The project’s custom key UI source, if one is saved. The loader fetches and runs it before the key check.'],
            ['GET /keyui-template', 'The default CentrixUI key window template (CentrixUI_KeyUI.luau) — downloadable from Access to restyle as your custom UI.'],
            ['GET /keyui-icon/:projectId?v=…', 'The project’s configured key-window PNG icon, if one is attached.'],
            ['GET /getkey/:projectId', 'Creates or reuses this IP’s pending reward session and redirects to the project checkpoint page (projects with checkpoints only).'],
          ]} />
          <h3>{th ? 'การยืนยันตัวตน' : 'Authentication'}</h3>
          <p>{th ? <>เอนด์พอยต์คีย์ด้านบนไม่ต้องใช้ header บัญชี — คีย์ลิขสิทธิ์ในคำขอคือตัวสิทธิ์ ใครถือคีย์ที่ใช้ได้ก็เช็คได้ ส่วนเอนด์พอยต์ฝั่งผู้สร้าง (เริ่ม reward session, ตั้งค่าโปรเจกต์, webhook) ใช้คีย์เวิร์กสเปซของคุณใน header <code>Authorization: Bearer</code> แทน คีย์เวิร์กสเปซนั้นคือข้อมูลบัญชี: ควรอยู่เฉพาะในโค้ดฝั่งเซิร์ฟเวอร์ของคุณเท่านั้น ห้ามใส่ในไคลเอนต์ที่แจกออกไป</> : <>The key endpoints above need no account header — the license key in the request is the credential, and anyone holding a valid key can check it. Creator-side endpoints (starting reward sessions, project settings, webhooks) instead take your workspace API key as an <code>Authorization: Bearer</code> header. That workspace key is an account credential: it belongs in your server-side code only, never in a shipped client.</>}</p>
          <h3>{th ? 'ข้อผิดพลาดและขีดจำกัดอัตรา' : 'Errors and rate limits'}</h3>
          <p>{th ? <>การปฏิเสธไม่ใช่ HTTP error: เอนด์พอยต์เช็คตอบ 200 พร้อม body ปฏิเสธ (<code>DENIED|0|</code> ในข้อความธรรมดา หรือ <code>{'{ "status": "DENIED", "signature": "" }'}</code> แบบ JSON) เพื่อให้ loader parse คำตอบทุกแบบได้เหมือนกัน ข้อยกเว้นคือ rate limiting — HTTP 429 พร้อม body ปฏิเสธเมื่อเช็คถี่เกินจาก IP เดียวหรือคีย์เดียว ให้ถอยและลองช้า ๆ การเช็คครั้งเดียวตอนเปิดแอป (บวก heartbeat ทุก 90 วินาทีของ loader) อยู่ในขีดจำกัดสบาย ๆ</> : <>Refusals are not HTTP errors: check endpoints answer 200 with a denial body (<code>DENIED|0|</code> in plain text, or <code>{'{ "status": "DENIED", "signature": "" }'}</code> as JSON) so loaders can parse every answer the same way. The exception is rate limiting — HTTP 429 with a denial body when checks come too fast from one IP or against one key. Back off and retry slowly; checking once at launch (plus the loader’s 90-second heartbeat) is well within limits.</>}</p>
          <h3>{th ? 'CLI สำหรับผู้สร้าง' : 'Creator CLI'}</h3>
          <p>{th ? <>ถ้าคุณรันอินสแตนซ์ของตัวเอง ใช้ CLI ในรีโปได้ด้วย <code>npm run cli --</code> คำสั่งจะเก็บคีย์ใน <code>~/.luacentrix/config.json</code> หรืออ่านจาก environment</> : <>If you run your own instance, the repository ships a CLI: <code>npm run cli --</code>. It saves your key in <code>~/.luacentrix/config.json</code> or reads it from the environment.</>}</p>
          <pre className="docs-code"><code>{`npm run cli -- login <api-key>
npm run cli -- usage
npm run cli -- lookup <licenseKey>
npm run cli -- key-check <key> <scriptId> --hwid=<hwid>
npm run cli -- test-key <projectId> --amount=1 --hours=24`}</code></pre>
          <p>{th ? <>ตั้ง <code>LUACENTRIX_API_KEY</code> และ <code>LUACENTRIX_API_BASE</code> แทนการบันทึกคอนฟิกได้ และทุกคำสั่งรับ <code>--api-key</code> กับ <code>--base</code> เพื่อ override</> : <>Set <code>LUACENTRIX_API_KEY</code> and <code>LUACENTRIX_API_BASE</code> instead of saving a config, and every command accepts <code>--api-key</code> and <code>--base</code> overrides.</>}</p>
          <p>{th ? 'สองเรื่องที่ต้องจำทุกที่: เช็คคีย์ผ่าน HTTPS เสมอ และให้เช็คตอนเริ่มแอป (และทุกครั้งที่เซสชันจบ) แทนที่จะจำความสำเร็จในอดีตไว้ตลอด' : 'Two things worth remembering everywhere: check keys over HTTPS only, and run the check at launch (and whenever a session ends) rather than remembering a past success forever.'}</p>
  </>
}

function MonetizationPage() {
  const th = useDocsLocale() === 'th'
  return <>
<p>{th ? 'Monetization เปลี่ยน checkpoint ให้เป็นคีย์: ผู้ใช้ทำขั้นโฆษณาครบก็รับคีย์ที่มีอายุจำกัด ตั้งค่ารายโปรเจกต์ที่ Scripts → Settings → Monetization token ของ provider ที่คุณวางไว้ที่นั่นจะถูกเข้ารหัสและไม่แสดงอีก ลิงก์ Custom ไม่ต้องใช้ token เลย' : 'Monetization turns checkpoints into keys: users finish the ad steps and get a timed key. Set it up per project in Scripts → Settings → Monetization. Provider tokens you paste there are encrypted and never shown again; Custom links need no token at all.'}</p>
          <ol className="docs-steps">
            <li>{th ? 'เพิ่ม checkpoint 1 ถึง 4 ขั้น แต่ละขั้นมีชื่อ provider ของตัวเอง และลิงก์โฆษณาแยกตาม provider' : 'Add 1 to 4 checkpoints. Each one gets its own label and providers — and its own ad link per provider.'}</li>
            <li>{th ? 'ถ้าใช้ LootLabs หรือ Linkvertise ให้เพิ่ม token ของ provider นั้นให้โปรเจกต์ ระดับและจำนวนงานของ LootLabs ตั้งครั้งเดียวต่อโปรเจกต์' : 'If you use LootLabs or Linkvertise, add that provider’s token to the project. LootLabs tier and task count are set once per project.'}</li>
            <li>{th ? 'ก๊อป postback/callback URL ที่สร้างให้จากการตั้งค่า checkpoint ไปวางในแผงของ provider (ทำครั้งเดียว)' : 'Copy the generated postback/callback URLs from checkpoint settings into your provider’s panel (once).'}</li>
            <li>{th ? 'ส่งผู้ใช้ไปหน้า get-key ของโปรเจกต์คุณ เมื่อทุกขั้นได้รับการยืนยันครบ ผู้ใช้จะรับคีย์อัตโนมัติ' : 'Send users to the get-key page for your project. When every step is confirmed complete, they receive their key automatically.'}</li>
          </ol>
          <Table label={th ? 'Provider ของ Monetization' : 'Monetization providers'} head={th ? ['Provider', 'เกิดอะไรขึ้น'] : ['Provider', 'What happens']} rows={th ? [
            ['LootLabs', 'เราสร้าง ad locker ให้ผู้ใช้แต่ละคนอัตโนมัติได้ หรือคุณวางลิงก์ locker ของตัวเอง ขั้นจะเสร็จเมื่อ LootLabs แจ้งเราว่าเสร็จแล้ว'],
            ['Linkvertise', 'ผู้ใช้ถูกส่งไปยังลิงก์ Linkvertise ของคุณแล้วกลับมาหาเราทาง callback ขั้นจะเสร็จเฉพาะเมื่อ Linkvertise ยืนยัน'],
            ['Custom', 'ลิงก์ของคุณเอง (วิดีโอ คำเชิญ Discord อะไรก็ได้) ผู้ใช้ยืนยันบนหน้า get-key แล้วขั้นจะเสร็จ'],
            ['External key system', 'นำคีย์ของคุณมาเอง: ชี้โปรเจกต์ไปยังเอนด์พอยต์เช็คคีย์ของคุณ แล้วคีย์ที่คุณขายไว้แล้วจะรันใน LuaCentrix loader ได้ ระบบของคุณยังคุมวันหมดอายุและการเพิกถอนเอง'],
          ] : [
            ['LootLabs', 'We can create the ad locker for each user automatically, or you can paste your own locker link. The step completes when LootLabs tells us it’s done.'],
            ['Linkvertise', 'The user is sent to your Linkvertise link and comes back to us afterwards. The step completes only when Linkvertise confirms it.'],
            ['Custom', 'Your own link (a video, a Discord invite, anything). The user confirms on the get-key page and the step completes.'],
            ['External key system', 'Bring your own keys: point the project at your own key-check endpoint and keys you already sold run in the LuaCentrix loader. Your system stays in charge of expiry and revocation.'],
          ]} />
          <p>{th ? 'คีย์ที่ได้จากทางนี้มีอายุตามชั่วโมงที่คุณตั้งไว้ในโปรเจกต์ (แนะนำ 24 ชั่วโมง) และทำงานเหมือนคีย์ที่คุณสร้างเองทุกประการ — ใช้ได้ทั้งใน Roblox loader และในแอปภายนอก' : 'Keys earned this way last for the hours you set on the project (24 is recommended) and work exactly like keys you generate yourself — in the Roblox loader and in external apps alike.'}</p>
          <h3>{th ? 'Reward session ทำงานอย่างไร' : 'How a reward session runs'}</h3>
          <ol className="docs-steps">
            <li>{th ? 'การเริ่ม session จากเวิร์กสเปซจะ snapshot การตั้งค่า checkpoint ของโปรเจกต์ไว้ การแก้ค่ากลางเซสชันจึงไม่กระทบเซสชันที่กำลังดำเนินอยู่' : 'Starting a session from the workspace snapshots the project’s checkpoint configuration, so editing settings mid-session does not change a session already in progress.'}</li>
            <li>{th ? 'ผู้ใช้เปิดหน้า get-key ของเซสชันนั้น กรอก HWID ที่ executor ของเขาจะส่ง แล้วทำทีละขั้นตามลำดับ' : 'The user opens the get-key page for that session, enters the HWID their executor will send, and works through the steps in order.'}</li>
            <li>{th ? 'แต่ละขั้นเสร็จเฉพาะเมื่อ provider ยืนยัน: postback จาก LootLabs, การตรวจ hash ของ callback จาก Linkvertise หรือการกดยืนยันชัด ๆ สำหรับลิงก์ Custom การทำขั้นจากหน้า get-key ยังต้องผ่านปริศนายืนยันตัวตนและมาจาก IP เดียวกับตอนเริ่มเซสชัน' : 'Each step completes only on provider confirmation: LootLabs postback, Linkvertise callback hash check, or an explicit confirm for Custom links. Completing a step from the get-key page additionally requires the human-verification puzzle and the same IP the session was started from.'}</li>
            <li>{th ? 'เมื่อขั้นสุดท้ายเสร็จ เซิร์ฟเวอร์จะออกคีย์ที่มีระยะเวลาจำกัดซึ่งผูกกับ HWID ที่กรอกไว้ในหน้า get-key ตั้งแต่ตอนออกแล้ว — มันจะทำงานตอนเช็คครั้งแรกจากอุปกรณ์นั้น และการแค่แชร์สตริงคีย์อย่างเดียวไม่พอให้คนอื่นใช้ต่อ' : 'When the last step completes, the server issues the timed key already bound to the HWID entered on the get-key page — it activates on first check from that device, and sharing the key string alone is not enough to use it elsewhere.'}</li>
          </ol>
          <p>{th ? 'ถ้า provider ไม่เคยยืนยันเลย เซสชันจะค้างไม่เสร็จและไม่มีคีย์เกิดขึ้น ผู้ใช้เริ่มใหม่จากลิงก์ get-key ใหม่ได้ เซสชันที่ถูกทิ้งจะหมดอายุเองและไม่ย้อนหลังออกคีย์ให้' : 'If a provider never confirms, the session simply stays unfinished and no key exists. Users can restart from a fresh get-key link; abandoned sessions expire on their own and never issue keys retroactively.'}</p>
          <h3>{th ? 'การเชื่อมระบบคีย์ของคุณเอง' : 'Connecting your own key system'}</h3>
          <p>{th ? <>ใน Scripts → Settings → Monetization ให้วาง URL เช็คคีย์ของคุณ (HTTPS สาธารณะเท่านั้น) และ shared secret ที่ไม่บังคับ ทุกครั้งที่ loader verify และ heartbeat ระบบจะถามเซิร์ฟเวอร์ของคุณด้วย: LuaCentrix POST JSON พร้อมคีย์ HWID script ID place ID และ IP ลงลายเซ็น HMAC-SHA256 ใน header x-luacentrix-signature เมื่อตั้ง secret ไว้ ตอบกลับด้วย JSON เช่น valid เป็น true/false พร้อม expires_at (epoch milliseconds) และ hwid หรือข้อความธรรมดาที่ขึ้นต้น ACTIVE หรือ DENIED คีย์ภายนอกที่ถูกต้องจะถูก mirror เข้าโปรเจกต์ เพื่อให้การส่ง payload การผูก HWID และ session token ทำงานเหมือนเดิม และคีย์ที่ระบบของคุณปฏิเสธจะถูกเพิกถอนที่นี่ด้วย ถ้าเอนด์พอยต์ของคุณติดต่อไม่ได้ คีย์ที่ mirror ไว้และยังไม่หมดอายุจะยังใช้ได้จนถึงวันหมดอายุที่เก็บไว้</> : <>In Scripts → Settings → Monetization, paste your key-check URL (public HTTPS only) and an optional shared secret. Every loader verify and heartbeat then also asks your server: LuaCentrix POSTs JSON with the key, HWID, script ID, place ID and IP, signed with HMAC-SHA256 in the x-luacentrix-signature header when a secret is set. Reply with JSON such as valid true/false plus expires_at (epoch milliseconds) and hwid, or plain text starting with ACTIVE or DENIED. Valid external keys are mirrored into the project so payload delivery, HWID binding and session tokens work unchanged, and a key your system rejects is revoked here too. If your endpoint is unreachable, previously mirrored unexpired keys keep working until their stored expiry.</>}</p>
  </>
}

function FaqPage() {
  const th = useDocsLocale() === 'th'
  return <>
<Table label={th ? 'การแก้ปัญหา' : 'Troubleshooting'} head={th ? ['อาการ', 'สาเหตุ / วิธีแก้'] : ['Symptom', 'Cause / fix']} rows={th ? [
            ['HWID_MISMATCH', 'คีย์ถูกผูกกับ device ID อื่น รีเซ็ต HWID จากหน้า Keys ถ้า cooldown อนุญาต'],
            ['SCRIPT_NOT_FOUND', 'Script ID ผิด ปิดใช้งานอยู่ หรืออยู่โปรเจกต์อื่น'],
            ['EXPIRED', 'เวลาหมดอายุของคีย์ผ่านไปแล้ว ต่ออายุคีย์จากแดชบอร์ด'],
            ['RATE_LIMITED', 'คำขอถี่เกินไป รอให้ช่วงเวลาตัด'],
            ['LuaCentrix: set getgenv().LuaCentrixKey to your key', 'กำหนด getgenv().LuaCentrixKey ก่อนรัน loader'],
            ['access denied', 'session token หมดอายุ ถูกแก้ไข หรือไม่ตรงกับคีย์/โปรเจกต์ รัน loader ใหม่เพื่อรับ token ใหม่'],
            ['Game not supported', 'place นี้ไม่อยู่ใน Place IDs ที่ตั้งไว้ของโปรเจกต์'],
            ['obfuscator rejects the source', 'ตรวจไวยากรณ์และอ่านข้อความ error interpolated strings รองรับแล้ว'],
            ['external client cannot validate a key', 'เรียก /api/key/check ผ่าน HTTPS และตรวจ status === "ACTIVE" ถามเซิร์ฟเวอร์ของเราเองเสมอ — ห้ามเชื่อคำตอบที่ผู้ใช้ส่งมาเอง'],
            ['Discord sign-in link expired', 'โค้ดเข้าสู่ระบบ Discord ใช้ครั้งเดียวและหมดอายุในสองนาที เริ่มใหม่จากหน้า login แทนการรีเฟรชลิงก์เก่า'],
            ['key valid in the dashboard, denied in the executor', 'loader ยังส่ง placeid และใช้เอนด์พอยต์ verify แบบข้อความธรรมดา ตรวจรายการ Place IDs ที่อนุญาตของโปรเจกต์ และว่า script ID ในลิงก์ loader อยู่โปรเจกต์เดียวกับคีย์'],
            ['every check suddenly returns 429', 'มีบางอย่างเช็คถี่เกินไป — มักเป็น retry loop ที่ไม่มี delay ถอยออก (หน่วงเป็นวินาที ไม่ใช่หน่วยมิลลิวินาที) และเช็คครั้งเดียวตอนเปิดแอป'],
            ['custom key UI timed out / cancelled', 'UI ไม่ได้ส่งสัญญาณว่าพร้อมภายใน 10 นาที หรือผู้ใช้ยกเลิก ตรวจไฟล์ UI ที่บันทึกไว้ใน Project settings → Access'],
            ['script loads without asking for a key', 'นั่นคือโหมดเปิด: สวิตช์ระบบคีย์ของโปรเจกต์ปิดอยู่และไม่มีระบบคีย์ภายนอกเปิดใช้ payload จึงเสิร์ฟโดยไม่มี token เปิดสวิตช์กลับคืนถ้าต้องการการเช็ค'],
          ] : [
            ['HWID_MISMATCH', 'The key is bound to a different device ID. Reset the HWID from Keys if allowed by the cooldown.'],
            ['SCRIPT_NOT_FOUND', 'Script ID is wrong, disabled, or belongs to another project.'],
            ['EXPIRED', 'Key expiry has passed. Extend the key from the dashboard.'],
            ['RATE_LIMITED', 'Too many requests. Wait for the window to reset.'],
            ['LuaCentrix: set getgenv().LuaCentrixKey to your key', 'Define getgenv().LuaCentrixKey before running the loader.'],
            ['access denied', 'The session token expired, was modified, or does not match the key/project. Run the loader again to get a fresh token.'],
            ['Game not supported', 'The place is not in the configured Place IDs for the project.'],
            ['obfuscator rejects the source', 'Check the syntax and read the error message; interpolated strings are supported.'],
            ['external client cannot validate a key', 'Call /api/key/check over HTTPS and check status === "ACTIVE". Always ask our server yourself — never trust an answer a user sends you.'],
            ['Discord sign-in link expired', 'Discord sign-in codes are one-time and expire after two minutes. Start again from the login page instead of refreshing the old link.'],
            ['key valid in the dashboard, denied in the executor', 'The loader also sends placeid and uses the plain verify endpoint. Check the project’s Place IDs allow-list, and that the script ID in the loader link belongs to the same project as the key.'],
            ['every check suddenly returns 429', 'Something is checking too often — usually a retry loop with no delay. Back off (seconds between attempts, not milliseconds) and check once at launch.'],
            ['custom key UI timed out / cancelled', 'The UI did not signal readiness within 10 minutes, or the user cancelled it. Check the UI file saved in Project settings → Access.'],
            ['script loads without asking for a key', 'That is open mode: the project key system toggle is off and no external key system is enabled, so payloads are served without a token. Turn the toggle back on if you want checks.'],
          ]} />
          <h3>{th ? 'คำถามที่พบบ่อย' : 'Common questions'}</h3>
          {FAQ.map(item => <div className="docs-faq" key={item.q}><strong>{th ? item.qTh ?? item.q : item.q}</strong><p>{th ? item.aTh ?? item.a : item.a}</p></div>)}
          <p>{th ? <>สำหรับเหตุขัดข้องของเซิร์ฟเวอร์ ดูที่ <Link to="/status">หน้าสถานะ</Link> สิ่งที่เปลี่ยนระหว่างเวอร์ชันอยู่ที่ <Link to="/changelog">บันทึกการเปลี่ยนแปลง</Link></> : <>For service incidents, see the <Link to="/status">status page</Link>. For what changed between releases, see the <Link to="/changelog">changelog</Link>.</>}</p>
  </>
}

function BotsPage() {
  const th = useDocsLocale() === 'th'
  return <>
    <p>{th ? <>LuaCentrix ยังไม่มีบอทอย่างเป็นทางการ คุณสร้างบอทของคุณเองได้บน API เดียวกับที่แดชบอร์ดใช้ หน้านี้อธิบายสิ่งที่บอททำได้ วิธีเก็บคีย์อย่างปลอดภัย และคำสั่งที่ควรมีสำหรับเจ้าของ script hub</> : <>LuaCentrix does not ship an official bot yet. You can build your own on the same API the dashboard uses. This page covers what a bot can do, how to keep its key safe, and the commands a script hub owner should have.</>}</p>
    <div className="docs-callout"><IconInfoCircle size={18} aria-hidden="true" /><div><strong>{th ? 'คีย์ของบอทคือรหัสผ่าน' : 'The bot key is a password'}</strong><p>{th ? 'เก็บไว้ใน environment variable ของเซิร์ฟเวอร์ที่รันบอทเท่านั้น อย่าใส่ในโค้ดที่แจก อย่าส่งใน Discord และอย่าให้ผู้ใช้เห็น คีย์ที่มี owner scope คือกุญแจของผู้ดูแลทั้งระบบ' : 'Keep it in the server environment of the machine running the bot. Never put it in shipped code, never send it in Discord, and never show it to users. An owner-scoped key is full administrator access.'}</p></div></div>
    <h3>{th ? 'บอททำอะไรได้' : 'What a bot can do'}</h3>
    <ul className="docs-list">
      <li>{th ? 'ตรวจคีย์ว่า redeem แล้วหรือยัง ถูกผูกกับอุปกรณ์ใด และเหลืออายุเท่าไหร่' : 'Check whether a key was redeemed, which device it is bound to, and how long it lasts.'}</li>
      <li>{th ? 'รีเซ็ต HWID หรือเตะเซสชันให้ผู้ใช้ (คำสั่งสำหรับแอดมิน)' : 'Reset a HWID or kick sessions for a user (admin commands).'}</li>
      <li>{th ? 'สร้างคีย์ทดสอบ อ่านโควตาการใช้งาน และ bug reports' : 'Create test keys, read usage, and read bug reports.'}</li>
      <li>{th ? 'เปิดและตอบ support tickets แทนเจ้าของร้าน' : 'Open and answer support tickets for the store owner.'}</li>
      <li>{th ? 'รับ webhook เมื่อคีย์ถูกใช้หรือคำสั่งซื้อเปลี่ยนสถานะ' : 'Receive webhooks when a key is used or an order changes state.'}</li>
    </ul>
    <h3>{th ? 'สร้างคีย์สำหรับบอท' : 'Create a bot key'}</h3>
    <ol className="docs-list">
      <li>{th ? 'ไปที่ Account → API keys สำหรับบอทเวิร์กสเปซ หรือ Owner → API keys & access ถ้าต้องใช้คำสั่งผู้ดูแล' : 'Go to Account → API keys for a workspace bot, or Owner → API keys & access if it needs administrator commands.'}</li>
      <li>{th ? 'เลือก service account ตั้งวันหมดอายุสั้น ๆ และเลือก scope ที่แคบที่สุด' : 'Pick a service account, a short expiry, and the narrowest scope that works.'}</li>
      <li>{th ? 'คัดลอกคีย์ทันที มันแสดงครั้งเดียว แล้วเก็บใน environment variable' : 'Copy the key once; it is shown only once. Store it in an environment variable.'}</li>
      <li>{th ? 'หมุนหรือเพิกถอนคีย์ได้ทุกเมื่อจากแดชบอร์ด' : 'Rotate or revoke it any time from the dashboard.'}</li>
    </ol>
    <h3>{th ? 'การยืนยันตัวตน' : 'Authentication'}</h3>
    <pre className="docs-code"><code>{`POST https://getcentrix.online/api/key/lookup
Authorization: Bearer <BOT_KEY>
Content-Type: application/json

{ "key": "lc_key_..." }`}</code></pre>
    <p>{th ? <>คีย์ API ใช้แทนตัวตนของบอท ส่วน cookie ของเว็บมีไว้สำหรับมนุษย์ ถ้าคุณส่งคำขอที่เปลี่ยนข้อมูลด้วย cookie ต้องมี header <code>x-lc-request: 1</code> ด้วย แต่บอทควรใช้ Bearer key เท่านั้น</> : <>API keys identify a bot; web cookies are for humans. If you ever send a mutating request with a cookie it needs <code>x-lc-request: 1</code>, but a bot should use a Bearer key only.</>}</p>
    <h3>{th ? 'เช็คว่าผู้ใช้ redeem คีย์หรือยัง' : 'Check whether a user redeemed a key'}</h3>
    <p>{th ? <>เรียก <code>POST /api/key/lookup</code> พร้อมคีย์ลิขสิทธิ์ คีย์ของบอทต้องเป็นเจ้าของโปรเจกต์หรือเป็นสมาชิกของโปรเจกต์นั้น ไม่เช่นนั้นจะได้ 404 และไม่เปิดเผยว่าคีย์มีอยู่จริงหรือไม่</> : <>Call <code>POST /api/key/lookup</code> with the license key. The bot key must own the project or be a project member; otherwise the API answers 404 and does not reveal whether the key exists.</>}</p>
    <Table label={th ? 'ฟิลด์ที่ตอบกลับ' : 'Response fields'} head={th ? ['ฟิลด์', 'ความหมาย'] : ['Field', 'Meaning']} rows={th ? [
      ['masked', 'คีย์ที่ปิดบางส่วนแล้ว ใช้แสดงผลเท่านั้น'],
      ['projectName', 'โปรเจกต์ที่คีย์สังกัด'],
      ['status', 'active, paused หรือ banned'],
      ['hwidBound / hwidMasked', 'ผูกอุปกรณ์แล้วหรือยัง และอุปกรณ์ที่ปิดบางส่วน'],
      ['firstUsedAt / lastUsedAt', 'ครั้งแรกและครั้งล่าสุดที่คีย์ถูกใช้ null คือยังไม่เคย'],
      ['lastStatus', 'ผลการเช็คล่าสุดจากเซิร์ฟเวอร์'],
      ['expiresAt / executions', 'วันหมดอายุ และจำนวนครั้งที่รัน'],
    ] : [
      ['masked', 'The partially hidden key. Display only.'],
      ['projectName', 'The project the key belongs to.'],
      ['status', 'active, paused, or banned.'],
      ['hwidBound / hwidMasked', 'Whether a device is bound, and the masked device.'],
      ['firstUsedAt / lastUsedAt', 'First and last use. null means never used.'],
      ['lastStatus', 'The last server-side check result.'],
      ['expiresAt / executions', 'Expiry and execution count.'],
    ]} />
    <p>{th ? <><strong>redeemed</strong> หมายถึงมี <code>firstUsedAt</code> หรือ <code>hwidBound</code> เป็น true ส่วน <code>executions</code> บอกว่าถูกใช้บ่อยแค่ไหน อย่าตัดสินจากข้อความที่ผู้ใช้ส่งมา ให้ถาม API เสมอ</> : <><strong>Redeemed</strong> means <code>firstUsedAt</code> is set or <code>hwidBound</code> is true. <code>executions</code> tells you how often it ran. Never trust a key a user pastes into chat as proof; ask the API.</>}</p>
    <h3>{th ? 'คำสั่ง Discord ที่ควรมี' : 'Discord commands to build'}</h3>
    <Table label={th ? 'คำสั่งของบอท' : 'Bot commands'} head={th ? ['คำสั่ง', 'ใครใช้ได้', 'ทำอะไร'] : ['Command', 'Who can run it', 'What it does']} rows={th ? [
      ['/key-status key:<value>', 'ยศที่อนุญาต', 'redeem แล้วหรือยัง, อุปกรณ์, สถานะ, แผน, วันหมดอายุ, ครั้งแรก/ล่าสุด'],
      ['/member-keys member:@user', 'ยศที่อนุญาต', 'คีย์ที่ปิดบางส่วนของสมาชิกคนนั้น แยกตามโปรเจกต์'],
      ['/hub-stats', 'ยศที่อนุญาต', 'จำนวนคีย์ แอคทีฟ ผูกอุปกรณ์ หมดอายุ แบน และ redeem วันนี้'],
      ['/reset-hwid key:<value>', 'แอดมิน + ยืนยัน', 'รีเซ็ต HWID ตาม cooldown ของโปรเจกต์'],
      ['/kick-session key:<value>', 'แอดมิน + ยืนยัน', 'เตะเซสชันที่กำลังรันอยู่'],
    ] : [
      ['/key-status key:<value>', 'Allowed role', 'Redeemed yes/no, device, status, plan, expiry, first/last use.'],
      ['/member-keys member:@user', 'Allowed role', 'Masked keys for that member, grouped by project.'],
      ['/hub-stats', 'Allowed role', 'Keys, active, bound, expired, banned, redeemed today.'],
      ['/reset-hwid key:<value>', 'Admin + confirm', 'Reset the HWID subject to the project cooldown.'],
      ['/kick-session key:<value>', 'Admin + confirm', 'Kick the live sessions.'],
    ]} />
    <h3>{th ? 'ลำดับการทำงานของคำสั่ง' : 'Command flow'}</h3>
    <ol className="docs-list">
      <li>{th ? 'รับ slash interaction และตอบ defer แบบ ephemeral' : 'Receive the slash interaction and defer an ephemeral reply.'}</li>
      <li>{th ? 'ตรวจ guild ที่อนุญาตและยศของผู้เรียก' : 'Check the guild allow-list and the caller role.'}</li>
      <li>{th ? 'ตรวจรูปแบบคีย์ (prefix และความยาว) ก่อนเรียก API' : 'Validate the key shape (prefix and length) before calling the API.'}</li>
      <li>{th ? 'เรียก API ด้วยคีย์ของบอท' : 'Call the API with the bot key.'}</li>
      <li>{th ? 'แสดง embed โดยปิดคีย์และ HWID' : 'Render the embed with the key and HWID masked.'}</li>
      <li>{th ? 'จัดการ 401 หมุนคีย์, 403 scope, 404 ไม่พบ, 429 ถอยตาม Retry-After, 5xx ลองใหม่ครั้งเดียว' : 'Handle 401 rotate, 403 scope, 404 unknown, 429 back off with Retry-After, 5xx retry once.'}</li>
      <li>{th ? 'บันทึกผู้ใช้ คำสั่ง และ hash ของคีย์ ห้ามบันทึกคีย์จริง' : 'Log the caller, command, and a key hash. Never log the key itself.'}</li>
    </ol>
    <h3>{th ? 'รับ webhook' : 'Receive webhooks'}</h3>
    <p>{th ? <>ตั้ง webhook ที่ Project settings → Webhooks เซิร์ฟเวอร์จะเซ็น body ด้วย secret ของคุณใน header <code>x-luacentrix-signature</code> ตรวจลายเซ็นก่อนเชื่อข้อมูลทุกครั้ง</> : <>Configure a webhook in Project settings → Webhooks. The server signs the body with your secret in the <code>x-luacentrix-signature</code> header. Verify it before trusting any payload.</>}</p>
    <pre className="docs-code"><code>{`const expected = hmacSha256(rawBody, process.env.LUACENTRIX_WEBHOOK_SECRET)
if (!timingSafeEqual(expected, req.headers['x-luacentrix-signature'])) return res.sendStatus(401)`}</code></pre>
    <h3>{th ? 'เช็คลิสต์ความปลอดภัย' : 'Security checklist'}</h3>
    <ul className="docs-list">
      <li>{th ? 'ให้สิทธิ์น้อยที่สุด และแยกคีย์ต่อบอทหนึ่งตัว' : 'Least privilege, one key per bot.'}</li>
      <li>{th ? 'อนุญาตเฉพาะ guild และยศที่ตั้งไว้' : 'Allow-list guilds and roles.'}</li>
      <li>{th ? 'ตอบแบบ ephemeral และปิดคีย์/HWID เสมอ' : 'Reply ephemerally and always mask keys and HWIDs.'}</li>
      <li>{th ? 'อย่าสร้างคำสั่งที่สร้างคีย์จริงให้ผู้ใช้ ใช้ test-generate สำหรับการทดสอบเท่านั้น' : 'Never build a command that mints real keys for users. Use test-generate for testing.'}</li>
      <li>{th ? 'หมุนคีย์เมื่อสงสัยว่าหลุด และเพิกถอนจากแดชบอร์ด' : 'Rotate on suspicion of a leak and revoke from the dashboard.'}</li>
      <li>{th ? 'อย่าเก็บคีย์ลิขสิทธิ์หรือ HWID แบบเต็มใน log' : 'Never store full license keys or HWIDs in logs.'}</li>
    </ul>
  </>
}

const DOC_PAGES: Record<string, () => ReactNode> = {
  overview: OverviewPage,
  quickstart: QuickstartPage,
  scripts: ScriptsPage,
  plans: PlansPage,
  auth: AuthPage,
  keys: KeysPage,
  external: ExternalPage,
  loader: LoaderPage,
  obfuscator: ObfuscatorPage,
  api: ApiPage,
  bots: BotsPage,
  monetization: MonetizationPage,
  faq: FaqPage,
}

const DOC_SECTIONS = [
  { id: 'overview', label: 'Overview', labelTh: 'ภาพรวม', title: 'Overview', titleTh: 'ภาพรวม', icon: IconBook, group: 'Getting Started', outcome: 'What LuaCentrix does, in one page.', outcomeTh: 'LuaCentrix คืออะไร ครบในหน้าเดียว' },
  { id: 'quickstart', label: 'Quickstart', labelTh: 'เริ่มใช้งานด่วน', title: 'Quickstart', titleTh: 'เริ่มใช้งานด่วน', icon: IconArrowRight, group: 'Getting Started', outcome: 'From sign-in to your first key in five minutes.', outcomeTh: 'ตั้งแต่เข้าสู่ระบบจนได้คีย์แรกในห้านาที' },
  { id: 'scripts', label: 'Scripts & projects', labelTh: 'สคริปต์และโปรเจกต์', title: 'Scripts & projects', titleTh: 'สคริปต์และโปรเจกต์', icon: IconDownload, group: 'Getting Started', outcome: 'Projects keep every script, key, and setting tidy.', outcomeTh: 'โปรเจกต์เก็บสคริปต์ คีย์ และการตั้งค่าทั้งหมดไว้ด้วยกัน' },
  { id: 'plans', label: 'Plans & limits', labelTh: 'แผนและข้อจำกัด', title: 'Plans & limits', titleTh: 'แผนและข้อจำกัด', icon: IconBook, group: 'Getting Started', outcome: 'What each plan includes, and when you will want more.', outcomeTh: 'แต่ละแผนได้อะไรบ้าง และเมื่อไหร่ควรอัปเกรด' },
  { id: 'auth', label: 'Signing in & keys', labelTh: 'การเข้าสู่ระบบและคีย์', title: 'Signing in & keys', titleTh: 'การเข้าสู่ระบบและคีย์', icon: IconKey, group: 'Guides & Reference', outcome: 'Your sign-in key vs the license keys you hand out.', outcomeTh: 'คีย์สำหรับเข้าแดชบอร์ดของคุณ กับคีย์สำหรับผู้ใช้ปลายทาง ต่างกันอย่างไร' },
  { id: 'keys', label: 'Key system', labelTh: 'ระบบคีย์', title: 'Key system', titleTh: 'ระบบคีย์', icon: IconLock, group: 'Guides & Reference', outcome: 'Create, pause, and understand the keys your users carry.', outcomeTh: 'สร้าง หยุดใช้ และเข้าใจคีย์ที่ผู้ใช้ของคุณถืออยู่' },
  { id: 'external', label: 'External key check', labelTh: 'เช็คคีย์จากแอปภายนอก', title: 'External key check (non-Roblox clients)', titleTh: 'เช็คคีย์จากแอปภายนอก (ลูกค้าไม่ใช่ Roblox)', icon: IconServer, group: 'Guides & Reference', outcome: 'Check a key from your own app — JavaScript, Python, C++, or Rust.', outcomeTh: 'เช็คคีย์จากแอปของคุณเอง — JavaScript, Python, C++ หรือ Rust' },
  { id: 'loader', label: 'Loader (Roblox)', labelTh: 'Loader (Roblox)', title: 'Loader (Roblox)', titleTh: 'Loader (Roblox)', icon: IconCode, group: 'Guides & Reference', outcome: 'The snippet your Roblox users run, and what happens behind the scenes.', outcomeTh: 'สคริปต์ตัวเล็กที่ผู้ใช้รัน และสิ่งที่มันทำเบื้องหลัง' },
  { id: 'obfuscator', label: 'Obfuscator', labelTh: 'Obfuscator', title: 'Obfuscator', titleTh: 'Obfuscator', icon: IconShieldCheck, group: 'Guides & Reference', outcome: 'Turn readable Luau into hard-to-read Luau, right in your browser.', outcomeTh: 'เปลี่ยน Luau อ่านออก เป็น Luau อ่านยาก ทั้งหมดในเบราว์เซอร์ของคุณ' },
  { id: 'api', label: 'Endpoints you’ll use', labelTh: 'เอนด์พอยต์ที่ได้ใช้', title: 'Endpoints you’ll use', titleTh: 'เอนด์พอยต์ที่ได้ใช้', icon: IconServer, group: 'Guides & Reference', outcome: 'The addresses most integrations actually call.', outcomeTh: 'ที่อยู่ที่งานส่วนใหญ่เรียกจริง' },
  { id: 'bots', label: 'Custom bots', labelTh: 'บอทของคุณเอง', title: 'Custom bots', titleTh: 'บอทของคุณเอง', icon: IconServer, group: 'Guides & Reference', outcome: 'Build your own Discord bot on the API, safely.', outcomeTh: 'สร้างบอท Discord ของคุณเองบน API อย่างปลอดภัย' },
  { id: 'monetization', label: 'Monetization', labelTh: 'การสร้างรายได้', title: 'Monetization', titleTh: 'การสร้างรายได้', icon: IconDownload, group: 'Guides & Reference', outcome: 'Let users earn keys by finishing ad steps.', outcomeTh: 'ให้ผู้ใช้รับคีย์โดยทำขั้น checkpoint ให้ครบ' },
  { id: 'faq', label: 'Troubleshooting', labelTh: 'แก้ปัญหา', title: 'Troubleshooting', titleTh: 'แก้ปัญหา', icon: IconInfoCircle, group: 'Guides & Reference', outcome: 'Fix the common problems in under a minute.', outcomeTh: 'แก้ปัญหาทั่วไปในไม่ถึงนาที' },
] as const

type DocsSlug = typeof DOC_SECTIONS[number]['id']

function ChapterHead({ slug }: { slug: string }) {
  const th = useDocsLocale() === 'th'
  const index = DOC_SECTIONS.findIndex(item => item.id === slug)
  const meta = DOC_SECTIONS[index]
  if (!meta) return null
  return <div className="section-header docs-chapter-head"><p className="section-kicker">{th ? `บทที่ ${String(index + 1).padStart(2, '0')} · ${GROUP_TH[meta.group] ?? meta.group}` : `Chapter ${String(index + 1).padStart(2, '0')} · ${meta.group}`}</p><h2 id={`${slug}-heading`}>{th ? meta.titleTh : meta.title}</h2><p>{th ? meta.outcomeTh : meta.outcome}</p></div>
}

function PrevNext({ slug }: { slug: string }) {
  const th = useDocsLocale() === 'th'
  const index = DOC_SECTIONS.findIndex(item => item.id === slug)
  const prev = DOC_SECTIONS[index - 1]
  const next = DOC_SECTIONS[index + 1]
  return <div className="docs-next">
    {prev ? <p className="docs-prev"><Link to={`/docs/${prev.id}`}><IconArrowLeft size={14} aria-hidden="true" />{th ? `ก่อนหน้า: ${prev.labelTh}` : `Previous: ${prev.label}`}</Link></p> : <span />}
    {next ? <p className="docs-next-link"><Link to={`/docs/${next.id}`}>{th ? `ต่อไป: ${next.labelTh}` : `Next: ${next.label}`}<IconArrowRight size={14} aria-hidden="true" /></Link></p> : <span />}
  </div>
}

function DocsChapter({ slug }: { slug: string }) {
  const Page = DOC_PAGES[slug as DocsSlug]
  if (!Page) return null
  return <><ChapterHead slug={slug} /><Page /><PrevNext slug={slug} /></>
}

function DocsShell({ children, activeSlug }: { children: ReactNode; activeSlug: string }) {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [locale, setLocale] = useState<DocsLocale>(() => typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('th') ? 'th' : 'en')
  const th = locale === 'th'
  useEffect(() => {
    const meta = DOC_SECTIONS.find(item => item.id === activeSlug)
    document.title = meta ? `${th ? meta.titleTh : meta.title} · ${th ? 'เอกสาร' : 'Docs'} · LuaCentrix` : `${th ? 'เอกสาร' : 'Docs'} · LuaCentrix`
  }, [activeSlug, locale])
  const visible = DOC_SECTIONS.filter(item => [item.label, item.labelTh, item.title, item.titleTh].some(text => text.toLowerCase().includes(query.toLowerCase())))
  const grouped = (['Getting Started', 'Guides & Reference'] as const).map(group => ({ group, items: visible.filter(item => item.group === group) })).filter(entry => entry.items.length)
  return <DocsLocaleContext.Provider value={locale}><PublicShell>
    <div className="docs-shell">
      <aside className="docs-side">
        <div className="docs-side-title">{th ? 'ในหน้านี้' : 'On this page'}</div>
        <input className="text-input docs-search" type="search" aria-label={th ? 'ค้นหาส่วนเอกสาร' : 'Search documentation sections'} placeholder={th ? 'ค้นหาส่วนเอกสาร' : 'Search sections'} value={query} onChange={event => setQuery(event.target.value)} />
        <DocsLanguageSwitch locale={locale} onChange={setLocale} />
        <div className="docs-mobile-switcher"><Select label={th ? 'เลือกส่วนเอกสาร' : 'Documentation section'} value={activeSlug || 'home'} onChange={value => navigate(value === 'home' ? '/docs' : `/docs/${value}`)} options={[{ value: 'home', label: th ? 'หน้าแรกของเอกสาร' : 'Documentation home' }, ...DOC_SECTIONS.map(item => ({ value: item.id, label: th ? item.labelTh : item.label }))]} /></div>
        <nav className="docs-nav" aria-label={th ? 'ส่วนเอกสาร' : 'Documentation sections'}>
          {grouped.map(({ group, items }) => <div className="docs-nav-group" key={group}><span>{th ? GROUP_TH[group] ?? group : group}</span>{items.map(item => { const Icon = item.icon; return <Link key={item.id} to={`/docs/${item.id}`} className={activeSlug === item.id ? 'active' : ''} aria-current={activeSlug === item.id ? 'page' : undefined}><Icon size={16} aria-hidden="true" /><span className="docs-nav-label">{th ? item.labelTh : item.label}</span></Link> })}</div>)}
          {!visible.length && <span className="docs-nav-empty" role="status">{th ? 'ไม่พบส่วนที่ตรงกัน' : 'No matching sections.'}</span>}
        </nav>
        <Card as="div" className="docs-side-card"><strong>{th ? 'ต้องการความช่วยเหลือ?' : 'Need help?'}</strong><p>{th ? 'เช็คสถานะเซิร์ฟเวอร์ก่อน แล้วอ่านคู่มือในหน้านี้' : 'Check the service state first, then the guides on this page.'}</p><Link className="text-link" to="/status">{th ? 'สถานะเซิร์ฟเวอร์' : 'Service status'}<IconArrowRight size={16} aria-hidden="true" /></Link><Link className="text-link" to="/changelog">{th ? 'บันทึกการเปลี่ยนแปลง' : 'Release notes'}<IconArrowRight size={16} aria-hidden="true" /></Link></Card>
      </aside>
      <article className="docs-main">{children}</article>
    </div>
  </PublicShell></DocsLocaleContext.Provider>
}

export function DocsHome() {
  const location = useLocation()
  const navigate = useNavigate()
  useEffect(() => {
    if (location.hash.startsWith('#')) {
      const slug = location.hash.slice(1)
      if (DOC_SECTIONS.some(item => item.id === slug)) navigate(`/docs/${slug}`, { replace: true })
    }
  }, [location.hash, navigate])
  return <DocsShell activeSlug=""><DocsHomeContent /></DocsShell>
}

function DocsHomeContent() {
  const th = useDocsLocale() === 'th'
  const journey: readonly (readonly [string, string, typeof IconArrowRight, string, string])[] = th ? [
    ['quickstart', '01', IconArrowRight, 'เริ่มต้นใช้งานด่วน', 'เข้าสู่ระบบและสร้างโปรเจกต์แรกของคุณ'],
    ['scripts', '02', IconCode, 'สคริปต์และโปรเจกต์', 'อัปโหลดโค้ดและตั้งกฎของคุณ'],
    ['keys', '03', IconKey, 'สร้างคีย์', 'สร้างคีย์ให้ผู้ใช้แลกใช้'],
    ['obfuscator', '04', IconShieldCheck, 'ปกป้องสคริปต์', 'Obfuscate บนแผนมีค่า'],
    ['monetization', '05', IconDownload, 'สร้างรายได้', 'ให้ผู้ใช้รับคีย์จากการทำขั้นโฆษณา'],
  ] : [
    ['quickstart', '01', IconArrowRight, 'Quickstart', 'Sign in and create your first project'],
    ['scripts', '02', IconCode, 'Scripts & projects', 'Upload code and set your rules'],
    ['keys', '03', IconKey, 'Generate keys', 'Create keys your users can redeem'],
    ['obfuscator', '04', IconShieldCheck, 'Protect it', 'Obfuscate on paid plans'],
    ['monetization', '05', IconDownload, 'Monetize', 'Let users earn keys from ad steps'],
  ]
  return <>
    <header className="lab-hero premium-hero docs-hero-premium">
      <p className="section-kicker">{th ? 'เอกสาร' : 'Documentation'} · v{SITE.version}</p>
      <h1>{th ? 'ทุกสิ่งที่ต้องรู้เพื่อส่งสคริปต์ที่ได้รับการปกป้อง' : 'Everything you need to ship protected scripts.'}</h1>
      <p className="lab-subhead">{th ? <>โปรเจกต์ คีย์ลิขสิทธิ์ checkpoint และ obfuscator — อธิบายตามลำดับที่ใช้งานจริง พร้อมตัวอย่างโค้ด JavaScript, Python, C++ และ Rust ที่ก๊อปไปใช้ได้เลย ทุก URL ใช้ <code>{BASE}</code></> : <>Projects, license keys, checkpoints, and the obfuscator — explained in the order you’ll actually use them, with copy-paste examples for JavaScript, Python, C++, and Rust. All URLs use <code>{BASE}</code>.</>}</p>
      <div className="lab-hero-actions">
        <Link className="button button-primary" to="/docs/quickstart"><span className="button-content">{th ? 'เริ่มทำ Quickstart' : 'Start the quickstart'}<IconArrowRight size={16} aria-hidden="true" /></span></Link>
        <LinkButton to="/app" variant="secondary">{th ? 'เปิดแดชบอร์ด' : 'Open workspace'}</LinkButton>
      </div>
      <ol className="workflow-list docs-journey" aria-label={th ? 'เส้นทางของคุณผ่านเอกสาร' : 'Your path through the documentation'}>
        {journey.map(([id, n, Icon, title, detail]) => <li key={id}><Link className="workflow-step docs-journey-step" to={`/docs/${id}`}><span className="workflow-node"><Icon size={20} aria-hidden="true" /></span><span className="workflow-n">{n}</span><div><strong>{title}</strong><p>{detail}</p></div></Link></li>)}
      </ol>
    </header>
    <div className="docs-home-grid">
      {DOC_SECTIONS.map((item, index) => {
        const Icon = item.icon
        return <Link key={item.id} className="card feature-link docs-home-card" to={`/docs/${item.id}`}>
          <span className="feature-icon"><Icon size={21} aria-hidden="true" /></span>
          <div><p className="section-kicker">{th ? `บทที่ ${String(index + 1).padStart(2, '0')}` : `Chapter ${String(index + 1).padStart(2, '0')}`}</p><h3>{th ? item.labelTh : item.label}</h3><p>{th ? item.outcomeTh : item.outcome}</p></div>
          <IconArrowRight size={19} aria-hidden="true" />
        </Link>
      })}
    </div>
    <CTASection title={th ? 'พร้อมส่งสคริปต์ที่ได้รับการปกป้องชิ้นแรกแล้ว?' : 'Ready to ship your first protected script?'} detail={th ? 'สร้างโปรเจกต์ สร้างคีย์ และรัน loader — เริ่มทำ Quickstart ใช้เวลาประมาณห้านาที' : 'Create a project, generate a key, and run the loader — the quickstart takes about five minutes.'} primary={<LinkButton to="/app" variant="primary">{th ? 'เปิดแดชบอร์ด' : 'Open workspace'}<IconArrowRight size={16} aria-hidden="true" /></LinkButton>} secondary={<LinkButton to="/changelog" variant="secondary">{th ? 'อ่านบันทึกการเปลี่ยนแปลง' : 'Read the changelog'}</LinkButton>} />
    <div className="docs-footer"><Link to="/" className="text-link"><IconArrowLeft size={16} aria-hidden="true" />{th ? 'กลับหน้าแรก' : 'Back to home'}</Link><Link to="/status" className="text-link">{th ? 'สถานะเซิร์ฟเวอร์' : 'Service status'}<IconArrowRight size={16} aria-hidden="true" /></Link></div>
  </>
}

export function DocsPage() {
  const { page } = useParams()
  const slug = page ?? 'overview'
  if (!DOC_SECTIONS.some(item => item.id === slug)) return <Navigate to="/docs" replace />
  return <DocsShell activeSlug={slug}><DocsChapter slug={slug} /></DocsShell>
}
