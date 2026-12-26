import { useEffect, useRef, useState } from 'react'
import { IconArrowRight, IconBolt, IconCheck, IconDownload, IconFileCode, IconInfoCircle, IconKey, IconPlayerStop, IconX } from '@tabler/icons-react'
import { obfuscateSourceWithManifest, type ProtectionProfile } from '../lib/engine'
import type { BuildManifest } from '../lib/build-integrity'
import { Badge, Button, Card, CardHeader, ErrorText, FileUpload, IconButton, LinkButton, PageHeader, Spinner, downloadFile, errorMessage, readLuaFile, useNotify } from '../components/ui'
import { ParityCheck } from '../components/ParityCheck'
import { PLANS, effectivePlan, isOwnerUser, useStore } from '../lib/store'

type CompletedBuild = { output: string; profile: ProtectionProfile; filename: string; manifest: BuildManifest }

export default function Obfuscator() {
  const [file, setFile] = useState<File | null>(null)
  const [source, setSource] = useState('')
  const [build, setBuild] = useState<CompletedBuild | null>(null)
  const [reading, setReading] = useState(false)
  const [running, setRunning] = useState(false)
  const [message, setMessage] = useState('Choose a source file to get started.')
  const [error, setError] = useState('')
  const [profile, setProfile] = useState<ProtectionProfile>('max')
  const controller = useRef<AbortController | null>(null)
  const fileOperation = useRef(0)
  const notify = useNotify()
  const busy = reading || running
  useEffect(() => () => { fileOperation.current += 1; controller.current?.abort(); controller.current = null }, [])
  const reset = () => { setFile(null); setSource(''); setBuild(null); setError(''); setMessage('Choose a source file to get started.') }
  const upload = async (next: File) => {
    const operation = ++fileOperation.current
    setReading(true); setError(''); setBuild(null); setFile(null); setSource('')
    try {
      const text = await readLuaFile(next)
      if (operation !== fileOperation.current) return
      setFile(next); setSource(text); setMessage('Source loaded. Ready to obfuscate.')
    } catch (cause) {
      if (operation === fileOperation.current) { setError(errorMessage(cause)); setMessage('Choose a valid Lua source file.') }
    } finally { if (operation === fileOperation.current) setReading(false) }
  }
  const run = async () => {
    if (!source || busy) return
    const trimmed = source.trimStart()
    const alreadyObfuscated = source.length > 50000 && trimmed.startsWith('return setmetatable({') && (source.includes('_hf') || trimmed.startsWith('return setmetatable({_=function(c)'))
    if (alreadyObfuscated) {
      setError('This file looks already obfuscated. Obfuscate the plain source instead — re-obfuscating obfuscated output produces broken code.')
      setMessage('Choose the plain (unobfuscated) Lua source file.')
      return
    }
    const abort = new AbortController()
    controller.current = abort
    const runProfile = profile
    const runFilename = `${(file?.name ?? 'script').replace(/\.(lua|luau)$/i, '')}.obfuscated.lua`
    setRunning(true); setError(''); setBuild(null); setMessage('Starting the obfuscation engine…')
    try {
      const result = await obfuscateSourceWithManifest(source, runProfile, { buildTimestamp: new Date().toISOString() }, abort.signal, progress => {
        if (controller.current === abort && !abort.signal.aborted) setMessage(progress)
      })
      if (controller.current !== abort || abort.signal.aborted) return
      recordObfuscation()
      setBuild({ output: result.output, profile: runProfile, filename: runFilename, manifest: result.manifest })
      setMessage('Finished. Syntax checks passed. Run a behavior check or test the output in your target runtime.')
    } catch (cause) {
      if (controller.current !== abort) return
      if (abort.signal.aborted || (cause instanceof Error && cause.name === 'AbortError')) setMessage('Cancelled. Your original file is unchanged.')
      else { setError(errorMessage(cause)); setMessage('The engine could not process this source. Your original file is unchanged.') }
    } finally { if (controller.current === abort) { setRunning(false); controller.current = null } }
  }
  const chooseProfile = (next: ProtectionProfile) => {
    if (next === profile) return
    setProfile(next)
    setError('')
    if (build) {
      setBuild(null)
      setMessage('Protection changed. Run the obfuscator again to create a new build.')
    }
  }
  const download = () => {
    if (!build) return
    try { downloadFile(build.output, build.filename); notify('Obfuscated output downloaded. Test it before use.') } catch (cause) { setError(errorMessage(cause)) }
  }
  const currentUser = useStore(state => state.users.find(u => u.id === state.currentUserId) ?? null)
  const recordObfuscation = useStore(state => state.recordObfuscation)
  const ownerBypass = isOwnerUser(currentUser)
  const obfuscationLimit = currentUser ? PLANS[effectivePlan(currentUser)].obfuscations : 0
  const obfuscationsUsed = currentUser?.obfuscationsUsed ?? 0
  const obfuscationExhausted = !ownerBypass && obfuscationsUsed >= obfuscationLimit
  if (currentUser && !ownerBypass && obfuscationLimit === 0) return <>
    <PageHeader eyebrow="OBFUSCATE A SCRIPT" title="Luau obfuscator" description="Full multi-layer virtual machine protection. The engine runs in this browser."><Badge tone="neutral">Starter or higher</Badge></PageHeader>
    <Card className="obfuscator-card">
      <div className="obfuscator-body is-locked">
        <strong>The obfuscator is not included in the Free plan.</strong>
        <p>Starter includes 50 obfuscations, Intermediate 100, and Advance 300. Upgrade your plan to run the engine.</p>
        <LinkButton to="/"><IconKey size={17} aria-hidden="true" />View plans<IconArrowRight size={17} aria-hidden="true" /></LinkButton>
      </div>
    </Card>
  </>
  return <>
    <PageHeader eyebrow="OBFUSCATE A SCRIPT" title="Luau obfuscator" description="Full multi-layer virtual machine protection. The engine runs in this browser."><Badge tone="neutral">v1.1 · Full protection</Badge></PageHeader>
    <div className="obfuscator-warning"><IconInfoCircle size={20} aria-hidden="true" /><div><strong>Protection is not a guarantee.</strong><p>Output is compiled into a layered virtual machine and syntax-checked by the engine. Client-side obfuscation cannot make code impossible to recover. Always test output in your target runtime before shipping.</p></div></div>
    <div className="obfuscator-layout">
      <div className="obfuscator-main">
        <Card className="obfuscator-card">
          <CardHeader><div className="title-with-icon"><span className="step-number">1</span><h2>Your source</h2></div><span className="small muted">Lua / Luau · up to 1 MB</span></CardHeader>
          <div className="obfuscator-body">
            <FileUpload onFile={upload} busy={busy} label={reading ? 'Reading your source…' : file ? 'Choose a different source file' : 'Choose your Lua source file'} />
            {file && <div className="selected-file obfuscator-file"><span className="file-icon"><IconFileCode size={24} aria-hidden="true" /></span><div><strong>{file.name}</strong><span>{(file.size / 1024).toFixed(1)} KB<span className="inline-dot">·</span>{source.split('\n').length.toLocaleString()} lines</span></div><IconButton label="Remove source file" disabled={busy} onClick={reset}><IconX size={18} aria-hidden="true" /></IconButton></div>}
          </div>
        </Card>
        <Card className="obfuscator-card">
          <CardHeader><div className="title-with-icon"><span className="step-number">2</span><h2>Protection</h2></div><Badge tone="indigo">{profile === 'max' ? 'Full protection' : profile === 'medium' ? 'Balanced VM' : 'Fast encoding'}</Badge></CardHeader>
          <div className="obfuscator-body">
            <div className="obfuscator-profiles">
              {(['low', 'medium', 'max'] as ProtectionProfile[]).map(p => <Button key={p} variant={profile === p ? 'primary' : 'secondary'} disabled={busy} onClick={() => chooseProfile(p)}>{p === 'low' ? 'Low' : p === 'medium' ? 'Medium' : 'Max'}</Button>)}
            </div>
            <div className="obfuscator-usage" role="status" aria-live="polite">
              <span>{ownerBypass ? `${obfuscationsUsed} obfuscations run (owner account — no limit)` : `${obfuscationsUsed} of ${obfuscationLimit} obfuscations used on the ${currentUser?.plan ?? ''} plan`}</span>
              {!ownerBypass && <span className="obfuscator-usage-bar" aria-hidden="true"><span style={{ width: `${obfuscationLimit ? Math.min(100, (obfuscationsUsed / obfuscationLimit) * 100) : 0}%` }} /></span>}
              {obfuscationExhausted && <span className="obfuscator-usage-note">Limit reached. Ask the owner to reset your usage or upgrade your plan.</span>}
            </div>
            <div className="obfuscator-run">
              <div className={`engine-status ${build ? 'finished' : ''}`} role="status" aria-live="polite">{running ? <Spinner size={19} /> : build ? <IconCheck size={19} aria-hidden="true" /> : <span className="status-dot muted-dot" />}<span>{message}</span></div>
              {running ? <Button onClick={() => controller.current?.abort()}><IconPlayerStop size={17} aria-hidden="true" />Cancel</Button> : <Button variant="primary" disabled={!source || busy || obfuscationExhausted} onClick={() => void run()}><IconBolt size={18} aria-hidden="true" />Obfuscate<IconArrowRight size={17} aria-hidden="true" /></Button>}
            </div>
            <ErrorText message={error} />
          </div>
        </Card>
        <ParityCheck source={source} build={build} />
      </div>
      <aside className="obfuscator-aside">
        <Card className={`output-card ${build ? 'has-output' : ''}`}>
          <div className="output-icon">{build ? <IconCheck size={30} stroke={1.75} aria-hidden="true" /> : <IconFileCode size={30} stroke={1.75} aria-hidden="true" />}</div>
          <h2>{build ? 'Ready to download.' : 'Your output lands here.'}</h2>
          <p>{build ? 'Generated output is ready. Its Luau syntax was checked; use Behavior check or your target runtime to confirm behavior.' : 'Upload a file and run the engine. Your original source is never modified.'}</p>
          {build && <div className="output-validated"><Badge tone="success">Luau syntax checked</Badge></div>}
          {build && <dl className="output-details">
            <div><dt>File</dt><dd title={build.filename}>{build.filename}</dd></div>
            <div><dt>Output</dt><dd>{(new Blob([build.output]).size / 1024).toFixed(1)} KB</dd></div>
            <div><dt>Protection</dt><dd>{build.profile === 'max' ? 'Full VM protection (Max)' : build.profile === 'medium' ? 'Balanced VM (Medium)' : 'Fast encoding (Low)'}</dd></div>
          </dl>}
          <Button variant={build ? 'primary' : 'secondary'} className="full-width" disabled={!build || busy} onClick={download}><IconDownload size={18} aria-hidden="true" />Download .lua</Button>
        </Card>
        <div className="obfuscator-note"><IconInfoCircle size={18} aria-hidden="true" /><div><strong>Processed on this device.</strong><p>Source never leaves your browser. Obfuscation is not encryption; treat output as harder-to-read, not impossible.</p></div></div>
      </aside>
    </div>
  </>
}
