import { useEffect, useRef, useState } from 'react'
import { IconAlertTriangle, IconArrowRight, IconCheck, IconDownload, IconInfoCircle, IconPlayerStop, IconShieldCheck, IconX } from '@tabler/icons-react'
import type { BuildManifest } from '../lib/build-integrity'
import type { ProtectionProfile } from '../lib/engine'
import {
  buildParityReport,
  PARITY_HARNESS_CHAR_LIMIT,
  PARITY_SANDBOX_VERSION,
  PARITY_SNAPSHOT_CHAR_LIMIT,
  PARITY_SNAPSHOT_NODE_LIMIT,
  PARITY_TIMEOUT_MS,
  runParityCheck,
  type ParityOutcome,
  type ParityProgress,
} from '../lib/runtime-parity'
import { ParityAttemptWorker, ParityTimeoutError, ParityWorkerError } from '../lib/runtime-parity-client'
import { Badge, Button, Card, CardHeader, Spinner, TextArea, downloadFile, errorMessage, useNotify } from './ui'

export type ParityBuild = { output: string; profile: ProtectionProfile; filename: string; manifest: BuildManifest }
type ParityDisplayResult = ParityOutcome | { status: 'timeout' | 'failed' | 'cancelled'; message: string }
type StoredResult = { buildId: string; value: ParityDisplayResult }

const RUN_LABEL = 'Run behavior check'
const HARNESS_PLACEHOLDER = 'local api = ...\nreturn { answer = api.add(20, 22), label = string.upper("ok") }'

function resultTitle(result: ParityDisplayResult): string {
  if (result.status === 'passed') return result.limited ? 'Harness matched' : 'Behavior matched'
  if (result.status === 'mismatch') return 'Behavior differs'
  if (result.status === 'inconclusive') return 'No parity conclusion'
  if (result.status === 'timeout') return 'Behavior check timed out'
  if (result.status === 'cancelled') return 'Behavior check cancelled'
  return 'Behavior check could not run'
}

function resultTone(result: ParityDisplayResult): 'success' | 'warning' | 'danger' | 'neutral' {
  if (result.status === 'passed') return 'success'
  if (result.status === 'mismatch' || result.status === 'failed') return 'danger'
  if (result.status === 'inconclusive' || result.status === 'timeout') return 'warning'
  return 'neutral'
}

function isParityOutcome(result: ParityDisplayResult): result is ParityOutcome {
  return result.status === 'passed' || result.status === 'mismatch' || result.status === 'inconclusive'
}

function ResultIcon({ status }: { status: ParityDisplayResult['status'] }) {
  if (status === 'passed') return <IconCheck size={19} aria-hidden="true" />
  if (status === 'mismatch' || status === 'failed') return <IconX size={19} aria-hidden="true" />
  if (status === 'timeout') return <IconAlertTriangle size={19} aria-hidden="true" />
  if (status === 'cancelled') return <IconPlayerStop size={19} aria-hidden="true" />
  return <IconInfoCircle size={19} aria-hidden="true" />
}

export function ParityCheck({ source, build }: { source: string; build: ParityBuild | null }) {
  const [harness, setHarness] = useState('')
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState<ParityProgress | null>(null)
  const [result, setResult] = useState<StoredResult | null>(null)
  const [reportBusy, setReportBusy] = useState(false)
  const [reportError, setReportError] = useState('')
  const generation = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const workerRef = useRef<ParityAttemptWorker | null>(null)
  const notify = useNotify()
  const buildId = build?.manifest.buildId ?? ''
  const visibleResult = result && result.buildId === buildId ? result.value : null

  useEffect(() => {
    generation.current += 1
    abortRef.current?.abort()
    abortRef.current = null
    setRunning(false)
    setProgress(null)
    setResult(null)
    setReportError('')
  }, [buildId])

  useEffect(() => () => {
    generation.current += 1
    abortRef.current?.abort()
    workerRef.current?.dispose()
    workerRef.current = null
  }, [])

  const start = async () => {
    if (!build || running || abortRef.current) return
    const activeBuild = build
    const activeHarness = harness
    const runGeneration = ++generation.current
    const controller = new AbortController()
    abortRef.current = controller
    const worker = workerRef.current ?? new ParityAttemptWorker()
    workerRef.current = worker
    setRunning(true)
    setProgress({ index: 0, total: 4, side: 'original', attempt: 1, label: 'Preparing the Luau sandbox…' })
    setResult(null)
    setReportError('')
    try {
      const outcome = await runParityCheck(
        { source, output: activeBuild.output, harness: activeHarness },
        (request, options) => worker.run(request, { signal: options.signal ?? controller.signal }),
        {
          signal: controller.signal,
          onProgress: item => {
            if (generation.current === runGeneration) setProgress(item)
          },
        },
      )
      if (generation.current !== runGeneration) return
      setResult({ buildId: activeBuild.manifest.buildId, value: outcome })
    } catch (cause) {
      if (generation.current !== runGeneration) return
      if (cause instanceof DOMException && cause.name === 'AbortError') {
        setResult({ buildId: activeBuild.manifest.buildId, value: { status: 'cancelled', message: 'The check was cancelled. The build and its original source are unchanged.' } })
      } else if (cause instanceof ParityTimeoutError) {
        setResult({ buildId: activeBuild.manifest.buildId, value: { status: 'timeout', message: `${cause.message} Check for an infinite loop or simplify the harness.` } })
      } else if (cause instanceof ParityWorkerError) {
        setResult({ buildId: activeBuild.manifest.buildId, value: { status: 'failed', message: cause.message } })
      } else {
        setResult({ buildId: activeBuild.manifest.buildId, value: { status: 'failed', message: errorMessage(cause) } })
      }
    } finally {
      if (generation.current === runGeneration) {
        setRunning(false)
        setProgress(null)
        abortRef.current = null
      }
    }
  }

  const cancel = () => {
    abortRef.current?.abort()
  }

  const changeHarness = (value: string) => {
    setHarness(value)
    if (result) setResult(null)
    if (reportError) setReportError('')
  }

  const downloadReport = async () => {
    if (!build || !visibleResult || !isParityOutcome(visibleResult) || reportBusy) return
    setReportBusy(true)
    setReportError('')
    try {
      const report = await buildParityReport({ profile: build.profile, manifest: build.manifest, harness, outcome: visibleResult })
      const base = build.filename.replace(/\.(lua|luau)$/i, '')
      downloadFile(JSON.stringify(report, null, 2), `${base}.parity.json`, 'application/json')
      notify('Parity report downloaded. It is local evidence, not a certificate.')
    } catch (cause) {
      setReportError(errorMessage(cause))
    } finally {
      setReportBusy(false)
    }
  }

  return <Card className="obfuscator-card parity-card" aria-labelledby="parity-heading">
    <CardHeader>
      <div className="title-with-icon"><span className="step-number">3</span><h2 id="parity-heading">Behavior check</h2></div>
      <Badge tone={visibleResult ? resultTone(visibleResult) : 'neutral'}>{visibleResult ? resultTitle(visibleResult) : running ? 'Running' : 'Optional sandbox'}</Badge>
    </CardHeader>
    <div className="obfuscator-body parity-body">
      <p className="parity-intro">Compare the original and protected output in fresh Luau sandboxes before you ship. Both sides run twice, so unstable results are never reported as a match.</p>
      <div className="parity-scope"><IconInfoCircle size={17} aria-hidden="true" /><p>Pure Luau only. Roblox APIs, executors, and performance are not simulated. This is local evidence, not a correctness guarantee.</p></div>
      <TextArea
        label="Test harness (optional)"
        value={harness}
        onChange={event => changeHarness(event.target.value)}
        disabled={running}
        rows={5}
        maxLength={PARITY_HARNESS_CHAR_LIMIT}
        spellCheck={false}
        placeholder={HARNESS_PLACEHOLDER}
        className="parity-harness"
        hint="Receives the source's return values as `...`. Have your source return its API table, then exercise it here. Return plain data."
      />
      <details className="parity-details">
        <summary>What the sandbox records</summary>
        <div>
          <p>Source return values, harness return values, and every print or warn call. Tables are compared by structure, including shared references and cycles. The harness receives the source's returned values as varargs; protected locals and globals are not shared with it.</p>
          <p>Return plain data from the harness. Without one, functions, userdata, threads, or a truncated snapshot make the result inconclusive. With one, its returned plain data is the comparability gate while source values and logs are still compared.</p>
          <p>Each run is fresh and gets the same Luau random seed. A run has up to {PARITY_TIMEOUT_MS / 1000} seconds. Snapshots cap at {PARITY_SNAPSHOT_NODE_LIMIT.toLocaleString()} nodes and {PARITY_SNAPSHOT_CHAR_LIMIT.toLocaleString()} characters. Harness source is limited to 64 KiB.</p>
          <p>No source, harness, output, or result leaves this tab. Only a report you choose to download is written to disk.</p>
        </div>
      </details>
      <div className="parity-actions">
        {running ? <Button onClick={cancel}><IconPlayerStop size={17} aria-hidden="true" />Cancel check</Button> : <Button variant="primary" disabled={!build} onClick={() => void start()}><IconShieldCheck size={18} aria-hidden="true" />{visibleResult ? 'Run check again' : RUN_LABEL}<IconArrowRight size={17} aria-hidden="true" /></Button>}
        {!build && <span className="field-hint">Create a build above to unlock the sandbox.</span>}
      </div>
      {running && <div className="parity-progress" role="status" aria-live="polite"><Spinner size={16} /><span>{progress?.label ?? 'Preparing the Luau sandbox…'}</span><span>{progress ? `${progress.index + 1} / ${progress.total}` : ''}</span></div>}
      {visibleResult && <div className={`parity-result parity-${visibleResult.status}`} role="status" aria-live="polite">
        <span className="parity-result-icon"><ResultIcon status={visibleResult.status} /></span>
        <div className="parity-result-copy">
          <strong>{resultTitle(visibleResult)}</strong>
          <p>{visibleResult.message}</p>
          {'difference' in visibleResult && visibleResult.difference && <dl className="parity-difference">
            <div><dt>First difference</dt><dd><code>{visibleResult.difference.path}</code></dd></div>
            <div><dt>Original</dt><dd><code>{visibleResult.difference.original}</code></dd></div>
            <div><dt>Protected</dt><dd><code>{visibleResult.difference.protected}</code></dd></div>
          </dl>}
          {isParityOutcome(visibleResult) && <div className="parity-report-row">
            <Button size="sm" loading={reportBusy} onClick={() => void downloadReport()}><IconDownload size={16} aria-hidden="true" />Download report</Button>
            <span className="field-hint">Unsigned JSON with hashes, verdict, and first difference. Contains sampled values, but not the source or harness.</span>
          </div>}
          {reportError && <p className="form-error" role="alert">{reportError}</p>}
        </div>
      </div>}
      <p className="parity-footnote">Sandbox engine: {PARITY_SANDBOX_VERSION}. A pass only covers the supplied harness and observed values.</p>
    </div>
  </Card>
}
