import { useCallback, useEffect, useRef, useState } from 'react'
import { IconBulb, IconBulbOff, IconCamera, IconCameraRotate, IconX } from '@tabler/icons-react'
import type { IScannerControls } from '@zxing/browser'
import { parseQrSignInPayload } from '../lib/qrPayload'
import { QrApprovalPanel } from './QrApproval'
import { Button, Modal, ModalCancel } from './ui'

type ScannerPhase = 'idle' | 'starting' | 'scanning' | 'denied' | 'unsupported' | 'error' | 'confirm'

export function QrScanner({ apiKey, accountLabel, onClose }: { apiKey: string; accountLabel: string; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const controlsRef = useRef<IScannerControls | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const runRef = useRef(0)
  const lastInvalidRef = useRef<{ text: string; at: number }>({ text: '', at: 0 })
  const [phase, setPhase] = useState<ScannerPhase>('idle')
  const [sessionId, setSessionId] = useState('')
  const [facing, setFacing] = useState<'environment' | 'user'>('environment')
  const [torch, setTorch] = useState(false)
  const [torchSupported, setTorchSupported] = useState(false)
  const [notice, setNotice] = useState('')
  const [errorMessage, setErrorMessage] = useState('')
  const [pasteOpen, setPasteOpen] = useState(false)
  const [pasteValue, setPasteValue] = useState('')
  const [pasteError, setPasteError] = useState('')
  const [restartToken, setRestartToken] = useState(0)

  const stopScanner = useCallback(() => {
    runRef.current += 1
    try { controlsRef.current?.stop() } catch {}
    controlsRef.current = null
    try { streamRef.current?.getTracks().forEach(track => track.stop()) } catch {}
    streamRef.current = null
    const video = videoRef.current
    if (video) {
      try { video.pause() } catch {}
      video.srcObject = null
    }
  }, [])

  useEffect(() => () => stopScanner(), [stopScanner])

  useEffect(() => {
    void import('@zxing/browser').catch(() => undefined)
  }, [])

  useEffect(() => {
    if (phase !== 'scanning' && phase !== 'starting') return
    const video = videoRef.current
    if (!video) return
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setPhase('unsupported')
      return
    }
    let cancelled = false
    const runId = runRef.current + 1
    runRef.current = runId
    setPhase('starting')
    setErrorMessage('')
    let wakeLock: { release: () => Promise<void> } | null = null
    const wake = async () => {
      try {
        const nav = navigator as Navigator & { wakeLock?: { request: (type: string) => Promise<{ release: () => Promise<void> }> } }
        wakeLock = await nav.wakeLock?.request('screen') ?? null
      } catch {}
    }
    void wake()
    const start = async () => {
      try {
        const { BrowserQRCodeReader } = await import('@zxing/browser')
        if (cancelled || runRef.current !== runId) return
        const reader = new BrowserQRCodeReader(undefined, { delayBetweenScanAttempts: 250, delayBetweenScanSuccess: 250 })
        const handleResult = (result: { getText: () => string } | undefined) => {
          if (cancelled || runRef.current !== runId || !result) return
          const text = result.getText()
          const parsed = parseQrSignInPayload(text)
          if (!parsed) {
            const now = Date.now()
            if (lastInvalidRef.current.text !== text || now - lastInvalidRef.current.at > 2500) {
              lastInvalidRef.current = { text, at: now }
              setNotice('That code is not a LuaCentrix sign-in code. Keep scanning.')
              try { navigator.vibrate?.(40) } catch {}
            }
            return
          }
          try { navigator.vibrate?.([30, 40, 30]) } catch {}
          stopScanner()
          setSessionId(parsed)
          setNotice('')
          setPhase('confirm')
        }
        const controls = streamRef.current
          ? await reader.decodeFromStream(streamRef.current, video, handleResult)
          : await reader.decodeFromConstraints(
            { video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false },
            video,
            handleResult,
          )
        if (cancelled || runRef.current !== runId) {
          try { controls.stop() } catch {}
          return
        }
        controlsRef.current = controls
        setPhase('scanning')
        setNotice('')
        const stream = video.srcObject as MediaStream | null
        const track = stream?.getVideoTracks()[0]
        const capabilities = track?.getCapabilities() as (MediaTrackCapabilities & { torch?: boolean }) | undefined
        setTorchSupported(Boolean(capabilities?.torch))
      } catch (cause) {
        if (cancelled || runRef.current !== runId) return
        const name = cause instanceof DOMException ? cause.name : ''
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setErrorMessage(name)
          setPhase('denied')
        } else if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'NotReadableError') {
          setErrorMessage(name)
          setPhase('unsupported')
        } else {
          setErrorMessage(cause instanceof Error ? cause.message : 'The camera could not be started.')
          setPhase('error')
        }
      }
    }
    void start()
    const onVisibility = () => {
      if (document.hidden) {
        stopScanner()
      } else if (!cancelled) {
        setRestartToken(value => value + 1)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibility)
      try { controlsRef.current?.stop() } catch {}
      controlsRef.current = null
      if (runRef.current === runId) runRef.current += 1
      try { void wakeLock?.release() } catch {}
    }
  }, [facing, restartToken, sessionId, phase === 'confirm', stopScanner])

  useEffect(() => {
    if (phase === 'confirm' || phase === 'denied' || phase === 'unsupported' || phase === 'error') stopScanner()
  }, [phase, stopScanner])

  const toggleTorch = async () => {
    const stream = videoRef.current?.srcObject as MediaStream | null
    const track = stream?.getVideoTracks()[0]
    if (!track) return
    const next = !torch
    try {
      await track.applyConstraints({ advanced: [{ torch: next } as MediaTrackConstraintSet] })
      setTorch(next)
    } catch {
      setTorchSupported(false)
    }
  }

  const usePasteValue = () => {
    const parsed = parseQrSignInPayload(pasteValue)
    if (!parsed) {
      setPasteError('That does not look like a LuaCentrix sign-in link. Copy the full link from the sign-in screen and try again.')
      return
    }
    stopScanner()
    setPasteError('')
    setNotice('')
    setSessionId(parsed)
    setPhase('confirm')
  }

  const backToScanning = () => {
    setSessionId('')
    setNotice('')
    setPasteValue('')
    setPasteError('')
    setPhase('idle')
  }

  const beginCamera = async () => {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setPhase('unsupported')
      return
    }
    setErrorMessage('')
    setNotice('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false })
      try { streamRef.current?.getTracks().forEach(track => track.stop()) } catch {}
      streamRef.current = stream
      setPhase('starting')
      setRestartToken(value => value + 1)
    } catch (cause) {
      const name = cause instanceof DOMException ? cause.name : ''
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setErrorMessage(name)
        setPhase('denied')
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'NotReadableError') {
        setErrorMessage(name)
        setPhase('unsupported')
      } else {
        setErrorMessage(cause instanceof Error ? cause.message : 'The camera could not be started.')
        setPhase('error')
      }
    }
  }

  const retry = () => {
    void beginCamera()
  }

  return <Modal title="Scan QR code" description="Point your phone camera at the sign-in code on your other device. Decoding happens only on this phone." onClose={onClose} className="qr-scanner-modal">
    <div className="qr-scanner">
      {phase === 'confirm' && sessionId ? <>
        <h3 className="qr-scanner-confirm-title">Approve this sign-in?</h3>
        <QrApprovalPanel sessionId={sessionId} apiKey={apiKey} accountLabel={accountLabel} onBack={backToScanning} />
      </> : <>
        <div className={`qr-scan-stage ${phase === 'scanning' ? 'is-live' : ''}`} aria-hidden={!(phase === 'starting' || phase === 'scanning')}>
          <video ref={videoRef} className="qr-scan-video" muted playsInline autoPlay />
          <span className="qr-scan-corner qr-scan-corner-tl" />
          <span className="qr-scan-corner qr-scan-corner-tr" />
          <span className="qr-scan-corner qr-scan-corner-bl" />
          <span className="qr-scan-corner qr-scan-corner-br" />
          {phase === 'scanning' && <span className="qr-scan-beam" />}
          {phase === 'idle' && <span className="qr-scan-starting">Camera is off</span>}
          {phase === 'starting' && <span className="qr-scan-starting" role="status">Starting camera…</span>}
          {phase === 'denied' && <span className="qr-scan-starting">Camera access was denied</span>}
          {phase === 'unsupported' && <span className="qr-scan-starting">No usable camera found</span>}
          {phase === 'error' && <span className="qr-scan-starting">Camera could not start</span>}
        </div>
        {phase === 'idle' && <div className="qr-actions">
          <Button type="button" variant="primary" onClick={() => void beginCamera()}><IconCamera size={16} aria-hidden="true" />Start camera</Button>
        </div>}
        {phase === 'starting' && <p className="qr-status" role="status">Starting camera…</p>}
        {phase === 'scanning' && <p className="qr-status" role="status">Align the sign-in code inside the frame.</p>}
        {notice && <p className="qr-status" role="alert">{notice}</p>}
        {phase === 'denied' && <div className="qr-scanner-help">
          <p role="alert">Camera permission was denied. Tap the lock or camera icon in the address bar, set Camera for this site to Allow, then tap Try camera again — or paste the sign-in link instead.{errorMessage ? ` (${errorMessage})` : ''}</p>
        </div>}
        {phase === 'unsupported' && <div className="qr-scanner-help">
          <p role="alert">This browser cannot open a camera here. Use a phone browser on HTTPS, or paste the sign-in link instead.</p>
        </div>}
        {phase === 'error' && <div className="qr-scanner-help">
          <p role="alert">{errorMessage || 'The camera could not be started.'}</p>
        </div>}
        {(phase === 'scanning' || phase === 'starting') && <div className="qr-scan-controls">
          <button type="button" className="qr-scan-control" onClick={() => { setTorch(false); setFacing(value => value === 'environment' ? 'user' : 'environment') }} aria-label="Switch camera">
            <IconCameraRotate size={19} aria-hidden="true" /><span>Switch</span>
          </button>
          <button type="button" className="qr-scan-control" onClick={() => void toggleTorch()} disabled={!torchSupported} aria-pressed={torch} aria-label={torch ? 'Turn torch off' : 'Turn torch on'}>
            {torch ? <IconBulb size={19} aria-hidden="true" /> : <IconBulbOff size={19} aria-hidden="true" />}<span>Torch</span>
          </button>
        </div>}
        {(phase === 'denied' || phase === 'unsupported' || phase === 'error') && <div className="qr-actions">
          <Button type="button" variant="secondary" onClick={retry}><IconCamera size={16} aria-hidden="true" />Try camera again</Button>
        </div>}
        {!pasteOpen ? <button type="button" className="qr-linklike" onClick={() => setPasteOpen(true)}>Camera not working? Paste the sign-in link</button> : <div className="qr-paste">
          <label className="field-label" htmlFor="qr-paste-input">Sign-in link</label>
          <input id="qr-paste-input" className="text-input" type="url" value={pasteValue} onChange={event => { setPasteValue(event.target.value); setPasteError('') }} placeholder="https://…/qr-login?session=…" autoComplete="off" spellCheck={false} />
          {pasteError && <p className="qr-status" role="alert">{pasteError}</p>}
          <div className="qr-actions">
            <Button type="button" variant="primary" onClick={usePasteValue} disabled={!pasteValue.trim()}>Use this link</Button>
            <button type="button" className="qr-linklike" onClick={() => { setPasteOpen(false); setPasteValue(''); setPasteError('') }}>Back to camera</button>
          </div>
        </div>}
      </>}
      <div className="modal-actions">
        <ModalCancel><IconX size={16} aria-hidden="true" />Close scanner</ModalCancel>
      </div>
    </div>
  </Modal>
}
