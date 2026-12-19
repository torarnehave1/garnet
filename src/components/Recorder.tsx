import { useCallback, useEffect, useRef, useState } from 'react'
import type { User } from '../lib/types'

// The screen recorder of vegvisr-ui-kit (src/components/ScreenRecorder.jsx, 1.5.0), brought into
// Garnet as its own component (Tor Arne, 2026-11-19: "a record function … add this to the garnet
// app, nothing else, no other menu elements"). Same behaviour: a microphone switch and a Rec
// button; after Stop, a dialog to download the recording or save it to one of the person's photo
// albums. Two things differ from the kit, because of where Garnet stands:
//   - the kit is styled with Tailwind classes, which Garnet does not have, so this uses Garnet's CSS;
//   - the kit reads the login from localStorage `user`; Garnet keeps its own (`vegvisr_user`), so
//     the signed-in person is passed in.
const ALBUMS_API = 'https://albums.vegvisr.org'
const PHOTOS_API = 'https://photos-api.vegvisr.org'
const PHOTOS_APP = 'https://photos.vegvisr.org'
const LAST_ALBUM_KEY = 'vegvisr.recorder.album'
const NEW_ALBUM = '__new__'

interface Album {
  name: string
  createdBy?: string | null
}

// The owner rule photos-worker /upload enforces: a Superadmin writes anywhere; others write to
// their own albums and to albums from before ownership was kept (createdBy empty).
function canWrite(a: Album, user: User) {
  return String(user.role || '').toLowerCase() === 'superadmin' || !a.createdBy || a.createdBy === user.email
}

function clock(ms: number) {
  const s = Math.floor(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
const megabytes = (b: Blob | null) => (b ? (b.size / 1048576).toFixed(1) : '0')
const stamp = () => new Date().toISOString().slice(0, 19).replace(/:/g, '-')

export function Recorder({ user }: { user: User }) {
  const [recording, setRecording] = useState(false)
  const [mic, setMic] = useState(false)
  const [cam, setCam] = useState(false)
  const [pipOpen, setPipOpen] = useState(false)
  const [camPos, setCamPos] = useState<{ x: number; y: number }>({ x: 0.08, y: 0.84 })
  const [elapsed, setElapsed] = useState(0)
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState('')
  const [albums, setAlbums] = useState<string[]>([])
  const [albumsBusy, setAlbumsBusy] = useState(false)
  const [albumsErr, setAlbumsErr] = useState('')
  const [album, setAlbum] = useState('')
  const [newAlbum, setNewAlbum] = useState('')
  const [uploading, setUploading] = useState(false)
  const [done, setDone] = useState(false)
  const [status, setStatus] = useState('')
  const [failed, setFailed] = useState(false)
  const [startErr, setStartErr] = useState('')
  const [size, setSize] = useState('0') // megabytes, as shown
  const [sound, setSound] = useState(false) // the recording holds the microphone

  const recorder = useRef<MediaRecorder | null>(null)
  const chunks = useRef<Blob[]>([])
  const blob = useRef<Blob | null>(null)
  const screenStream = useRef<MediaStream | null>(null)
  const micStream = useRef<MediaStream | null>(null)
  const audioCtx = useRef<AudioContext | null>(null)
  const camStream = useRef<MediaStream | null>(null)
  const camBubbleVideo = useRef<HTMLVideoElement | null>(null)
  const pipWindow = useRef<Window | null>(null)
  const camPosRef = useRef<{ x: number; y: number }>({ x: 0.08, y: 0.84 })
  const drawTimer = useRef<number>(0)
  const timer = useRef<number>(0)
  const started = useRef(0)
  const hasSound = useRef(false)

  const closePip = useCallback(() => {
    try {
      pipWindow.current?.close()
    } catch { /* already closed */ }
    pipWindow.current = null
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {})
    }
    setPipOpen(false)
  }, [])

  const stopCamera = useCallback(() => {
    closePip()
    camStream.current?.getTracks().forEach((t) => t.stop())
    camStream.current = null
    setCam(false)
  }, [closePip])

  const togglePip = useCallback(async () => {
    if (pipOpen) {
      closePip()
      return
    }
    if (!camStream.current) return
    const docPip = (window as unknown as { documentPictureInPicture?: { requestWindow: (opts: { width: number; height: number }) => Promise<Window> } }).documentPictureInPicture
    if (docPip?.requestWindow) {
      try {
        const w = await docPip.requestWindow({ width: 190, height: 190 })
        pipWindow.current = w
        const style = w.document.createElement('style')
        style.textContent =
          'html,body{margin:0;padding:8px;width:100%;height:100%;box-sizing:border-box;background:#0b1220;display:grid;place-items:center;overflow:hidden}' +
          'video{width:100%;height:100%;max-width:174px;max-height:174px;aspect-ratio:1/1;border-radius:50%;object-fit:cover;transform:scaleX(-1);border:3px solid rgba(255,255,255,.92);box-shadow:0 6px 20px rgba(0,0,0,.4);background:#000}'
        w.document.head.appendChild(style)
        const v = w.document.createElement('video')
        v.srcObject = camStream.current
        v.autoplay = true
        v.muted = true
        v.playsInline = true
        w.document.body.appendChild(v)
        v.play().catch(() => {})
        w.addEventListener('pagehide', () => {
          pipWindow.current = null
          setPipOpen(false)
        })
        setPipOpen(true)
        return
      } catch {
        /* fall through to standard Picture-in-Picture */
      }
    }
    const videoEl = camBubbleVideo.current
    if (videoEl && typeof videoEl.requestPictureInPicture === 'function') {
      try {
        await videoEl.requestPictureInPicture()
        setPipOpen(true)
        videoEl.addEventListener('leavepictureinpicture', () => setPipOpen(false), { once: true })
      } catch {
        setStartErr('Could not open floating camera window.')
      }
    } else {
      setStartErr('Floating camera (Picture-in-Picture) is not supported in this browser.')
    }
  }, [pipOpen, closePip])

  const toggleCam = useCallback(async () => {
    setStartErr('')
    if (cam) {
      stopCamera()
      return
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setStartErr('This browser cannot access the camera.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 480 }, height: { ideal: 480 }, facingMode: 'user' },
        audio: false,
      })
      camStream.current = stream
      stream.getVideoTracks()[0]?.addEventListener('ended', stopCamera)
      setCam(true)
    } catch {
      setStartErr('Camera access was blocked or no camera was found.')
    }
  }, [cam, stopCamera])

  useEffect(() => {
    if (cam && camBubbleVideo.current && camStream.current) {
      camBubbleVideo.current.srcObject = camStream.current
      camBubbleVideo.current.play().catch(() => {})
    }
  }, [cam])

  const onBubblePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => {
      const x = Math.max(0.05, Math.min(0.95, ev.clientX / Math.max(1, window.innerWidth)))
      const y = Math.max(0.08, Math.min(0.92, ev.clientY / Math.max(1, window.innerHeight)))
      camPosRef.current = { x, y }
      setCamPos({ x, y })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const stop = useCallback(() => {
    window.clearInterval(drawTimer.current)
    drawTimer.current = 0
    const r = recorder.current
    if (r && r.state !== 'inactive') {
      r.stop()
      r.stream.getTracks().forEach((t) => t.stop())
    }
    screenStream.current?.getTracks().forEach((t) => t.stop())
    screenStream.current = null
    micStream.current?.getTracks().forEach((t) => t.stop())
    micStream.current = null
    if (audioCtx.current) {
      audioCtx.current.close().catch(() => {})
      audioCtx.current = null
    }
    window.clearInterval(timer.current)
    setRecording(false)
  }, [])

  const start = useCallback(async () => {
    setStartErr('')
    if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === 'undefined') {
      setStartErr('This browser cannot record the screen.')
      return
    }
    let screen: MediaStream
    try {
      // The browser asks what to share: the tab, a window or the whole screen.
      // Request audio so tab/system audio (e.g. AI voice replies) can be captured alongside the mic.
      screen = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 30 },
        audio: true,
        selfBrowserSurface: 'include',
      } as DisplayMediaStreamOptions)
    } catch {
      return // the person closed the browser's own question: nothing to record
    }
    screenStream.current = screen
    const all = new MediaStream()

    // When the camera bubble is enabled, composite the screen + circular mirrored camera onto an
    // offscreen canvas so the presenter bubble is baked into the video even when sharing another
    // window or full screen.
    if (cam && camStream.current && camStream.current.getVideoTracks().some((t) => t.readyState === 'live')) {
      const screenVideo = document.createElement('video')
      screenVideo.srcObject = screen
      screenVideo.muted = true
      screenVideo.playsInline = true
      await screenVideo.play().catch(() => {})
      if (screenVideo.videoWidth === 0) {
        await new Promise<void>((resolve) => {
          const onMeta = () => { screenVideo.removeEventListener('loadedmetadata', onMeta); resolve() }
          screenVideo.addEventListener('loadedmetadata', onMeta)
          window.setTimeout(resolve, 1000)
        })
      }
      const camVideo = document.createElement('video')
      camVideo.srcObject = camStream.current
      camVideo.muted = true
      camVideo.playsInline = true
      await camVideo.play().catch(() => {})

      const W = screenVideo.videoWidth || 1920
      const H = screenVideo.videoHeight || 1080
      const canvas = document.createElement('canvas')
      canvas.width = W
      canvas.height = H
      const ctx = canvas.getContext('2d')

      const draw = () => {
        if (!ctx) return
        if (screenVideo.readyState >= 2) {
          ctx.drawImage(screenVideo, 0, 0, W, H)
        }
        if (camVideo.readyState >= 2 && camVideo.videoWidth > 0 && camVideo.videoHeight > 0) {
          const radius = Math.round(Math.min(W, H) * 0.11)
          const pad = radius + 16
          const cx = Math.max(pad, Math.min(W - pad, Math.round(camPosRef.current.x * W)))
          const cy = Math.max(pad, Math.min(H - pad, Math.round(camPosRef.current.y * H)))

          // Soft drop shadow behind circle
          ctx.save()
          ctx.beginPath()
          ctx.arc(cx, cy, radius, 0, Math.PI * 2)
          ctx.shadowColor = 'rgba(0, 0, 0, 0.35)'
          ctx.shadowBlur = 18
          ctx.shadowOffsetY = 4
          ctx.fillStyle = '#000'
          ctx.fill()
          ctx.restore()

          // Clipped, center-cropped, horizontally mirrored camera image
          ctx.save()
          ctx.beginPath()
          ctx.arc(cx, cy, radius, 0, Math.PI * 2)
          ctx.closePath()
          ctx.clip()
          const vw = camVideo.videoWidth
          const vh = camVideo.videoHeight
          const side = Math.min(vw, vh)
          const sx = (vw - side) / 2
          const sy = (vh - side) / 2
          ctx.translate(cx, cy)
          ctx.scale(-1, 1)
          ctx.drawImage(camVideo, sx, sy, side, side, -radius, -radius, radius * 2, radius * 2)
          ctx.restore()

          // Clean white ring around the bubble
          ctx.save()
          ctx.beginPath()
          ctx.arc(cx, cy, radius, 0, Math.PI * 2)
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)'
          ctx.lineWidth = Math.max(2, Math.round(radius * 0.04))
          ctx.stroke()
          ctx.restore()
        }
      }
      draw()
      drawTimer.current = window.setInterval(draw, 33)
      const composed = canvas.captureStream(30)
      composed.getVideoTracks().forEach((t) => all.addTrack(t))
    } else {
      screen.getVideoTracks().forEach((t) => all.addTrack(t))
    }
    const displayAudioTracks = screen.getAudioTracks()
    let micAudioTracks: MediaStreamTrack[] = []
    if (mic) {
      try {
        const voice = await navigator.mediaDevices.getUserMedia({ audio: true })
        micStream.current = voice
        micAudioTracks = voice.getAudioTracks()
      } catch {
        /* no microphone, or not allowed: continue without mic */
      }
    }

    hasSound.current = displayAudioTracks.length > 0 || micAudioTracks.length > 0
    if (displayAudioTracks.length > 0 && micAudioTracks.length > 0) {
      try {
        const ctx = new AudioContext()
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => {})
        }
        const dest = ctx.createMediaStreamDestination()
        const displaySrc = ctx.createMediaStreamSource(new MediaStream(displayAudioTracks))
        const micSrc = ctx.createMediaStreamSource(new MediaStream(micAudioTracks))
        displaySrc.connect(dest)
        micSrc.connect(dest)
        audioCtx.current = ctx
        dest.stream.getAudioTracks().forEach((t) => all.addTrack(t))
      } catch {
        // Fallback: attach available tracks directly if AudioContext fails.
        displayAudioTracks.forEach((t) => all.addTrack(t))
        micAudioTracks.forEach((t) => all.addTrack(t))
      }
    } else if (displayAudioTracks.length > 0) {
      displayAudioTracks.forEach((t) => all.addTrack(t))
    } else if (micAudioTracks.length > 0) {
      micAudioTracks.forEach((t) => all.addTrack(t))
    }
    const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm'
    const r = new MediaRecorder(all, { mimeType })
    chunks.current = []
    r.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.current.push(e.data)
    }
    r.onstop = () => {
      blob.current = new Blob(chunks.current, { type: chunks.current[0]?.type || 'video/webm' })
      setElapsed(Date.now() - started.current)
      setSize(megabytes(blob.current))
      setSound(hasSound.current)
      setPreview(URL.createObjectURL(blob.current))
      setStatus('')
      setFailed(false)
      setDone(false)
      setOpen(true)
    }
    // "Stop sharing" in the browser's own bar ends the recording the same way as the Stop button.
    screen.getVideoTracks()[0]?.addEventListener('ended', stop)
    r.start(100)
    recorder.current = r
    started.current = Date.now()
    setElapsed(0)
    setRecording(true)
    timer.current = window.setInterval(() => setElapsed(Date.now() - started.current), 200)
  }, [mic, cam, stop])

  // Leaving Garnet (sign out) while recording: let go of the screen, camera and microphone.
  useEffect(
    () => () => {
      window.clearInterval(drawTimer.current)
      window.clearInterval(timer.current)
      const r = recorder.current
      if (r && r.state !== 'inactive') {
        r.onstop = null
        r.stop()
        r.stream.getTracks().forEach((t) => t.stop())
      }
      screenStream.current?.getTracks().forEach((t) => t.stop())
      micStream.current?.getTracks().forEach((t) => t.stop())
      if (audioCtx.current) {
        audioCtx.current.close().catch(() => {})
        audioCtx.current = null
      }
      camStream.current?.getTracks().forEach((t) => t.stop())
      try { pipWindow.current?.close() } catch { /* ignore */ }
    },
    [],
  )

  // The albums the person may write to, read each time the dialog opens, so an album made in the
  // Photos app since the last recording is there.
  useEffect(() => {
    if (!open) return
    let gone = false
    setAlbumsBusy(true)
    setAlbumsErr('')
    fetch(`${ALBUMS_API}/photo-albums?includeMeta=1`, { headers: { 'X-API-Token': user.token || '' } })
      .then(async (res) => {
        const body = await res.json().catch(() => null)
        if (!res.ok) throw new Error((body && body.error) || `HTTP ${res.status}`)
        return body as { albums?: (string | Album)[] }
      })
      .then((body) => {
        if (gone) return
        const names = (body?.albums || [])
          .map((a) => (typeof a === 'string' ? { name: a, createdBy: null } : a))
          .filter((a) => a && a.name && canWrite(a, user))
          .map((a) => a.name)
          .sort((x, y) => x.localeCompare(y))
        setAlbums(names)
        let last = ''
        try {
          last = localStorage.getItem(LAST_ALBUM_KEY) || ''
        } catch {
          /* storage blocked */
        }
        setAlbum(names.includes(last) ? last : names[0] || NEW_ALBUM)
      })
      .catch((e: unknown) => {
        if (gone) return
        setAlbums([])
        setAlbum(NEW_ALBUM)
        setAlbumsErr(`Could not load albums: ${e instanceof Error ? e.message : String(e)}`)
      })
      .finally(() => {
        if (!gone) setAlbumsBusy(false)
      })
    return () => {
      gone = true
    }
  }, [open, user])

  const target = (album === NEW_ALBUM ? newAlbum : album).trim()

  function download() {
    if (!blob.current) return
    const a = document.createElement('a')
    a.href = preview || URL.createObjectURL(blob.current)
    a.download = `recording-${stamp()}.webm`
    a.click()
  }

  async function upload() {
    if (!blob.current || !target || uploading) return
    setUploading(true)
    setFailed(false)
    setStatus(`Uploading ${megabytes(blob.current)} MB to "${target}"…`)
    try {
      const s = stamp()
      const form = new FormData()
      form.append('file', blob.current, `screen-recording-${s}.webm`)
      form.append('filename', `screen-recording-${s}`)
      form.append('album', target)
      form.append('displayName', `Screen recording ${s.replace('T', ' ')}`)
      form.append('tagsCsv', 'screen-recording')
      const res = await fetch(`${PHOTOS_API}/upload`, { method: 'POST', headers: { 'X-API-Token': user.token || '' }, body: form })
      const body = await res.json().catch(() => null)
      if (!res.ok) throw new Error((body && body.error) || `HTTP ${res.status}`)
      try {
        localStorage.setItem(LAST_ALBUM_KEY, target)
      } catch {
        /* storage blocked */
      }
      setStatus(`Saved to album "${body?.album || target}".`)
      setDone(true)
    } catch (e) {
      setFailed(true)
      setStatus(`Upload failed: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setUploading(false)
    }
  }

  function close() {
    if (uploading) return
    if (preview) URL.revokeObjectURL(preview)
    blob.current = null
    chunks.current = []
    setPreview('')
    setOpen(false)
    setStatus('')
    setDone(false)
    setNewAlbum('')
  }

  return (
    <>
      <span className="recorder">
        <button
          className={'ghost recmic' + (mic ? ' on' : '')}
          type="button"
          aria-pressed={mic}
          disabled={recording}
          aria-label="Record with microphone"
          title={mic ? 'Microphone on: your voice is recorded too' : 'Microphone off: the recording has no sound'}
          onClick={() => setMic(!mic)}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <rect x="5.5" y="1.5" width="5" height="8.5" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
            <path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            {!mic && <path d="M2.5 2.5l11 11" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />}
          </svg>
        </button>
        <button
          className={'ghost recmic' + (cam ? ' on' : '')}
          type="button"
          aria-pressed={cam}
          disabled={recording}
          aria-label="Record with camera bubble"
          title={cam ? 'Camera on: drag the circle to move it' : 'Camera off: click to add a presenter camera circle'}
          onClick={toggleCam}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <rect x="1.5" y="4" width="9" height="8" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
            <path d="M10.5 6.8l4-2.1v6.6l-4-2.1" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
            {!cam && <path d="M2.2 2.2l11.6 11.6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />}
          </svg>
        </button>
        <button
          className={'ghost recbtn' + (recording ? ' on' : '')}
          type="button"
          title={recording ? 'Stop recording' : 'Record the screen'}
          onClick={recording ? stop : start}
        >
          <span className="recdot" aria-hidden="true" />
          {recording ? `Stop ${clock(elapsed)}` : 'Rec'}
        </button>
        {startErr && (
          <span className="recerr" role="alert">
            {startErr}
          </span>
        )}
      </span>

      {cam && !open && (
        <div
          className="recCamBubble"
          style={{ left: `${camPos.x * 100}%`, top: `${camPos.y * 100}%` }}
          title="Drag to move camera circle"
          onPointerDown={onBubblePointerDown}
        >
          <video ref={camBubbleVideo} autoPlay muted playsInline />
          <button
            type="button"
            className={'recCamPip' + (pipOpen ? ' on' : '')}
            title={pipOpen ? 'Close floating camera window' : 'Float camera over all tabs and apps (Picture-in-Picture)'}
            aria-label={pipOpen ? 'Close floating camera window' : 'Float camera over all tabs and apps'}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              togglePip()
            }}
          >
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
              <rect x="1.5" y="2.5" width="13" height="11" rx="1.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
              <rect x="7.5" y="7" width="5" height="4.2" rx="0.8" fill="currentColor" />
            </svg>
          </button>
        </div>
      )}

      {open && (
        <div className="veil" role="dialog" aria-modal="true" aria-labelledby="recTitle" onKeyDown={(e) => e.key === 'Escape' && close()}>
          <div className="dlgbox recbox">
            <h2 id="recTitle">Recording complete</h2>
            <p>
              {clock(elapsed)} · {size} MB
            </p>
            {/* Without mic or shared system/tab audio there is no sound to play. */}
            <video className="recvideo" src={preview} controls muted={!sound} />
            <label className="reclabel" htmlFor="recAlbum">
              Save to album
            </label>
            <select id="recAlbum" className="dlgInput" value={album} disabled={albumsBusy || uploading || done} onChange={(e) => setAlbum(e.target.value)}>
              {albumsBusy && <option value="">Loading albums…</option>}
              {!albumsBusy &&
                albums.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              {!albumsBusy && <option value={NEW_ALBUM}>+ New album…</option>}
            </select>
            {album === NEW_ALBUM && !albumsBusy && (
              <input
                type="text"
                className="dlgInput"
                aria-label="New album name"
                placeholder="New album name"
                autoComplete="off"
                value={newAlbum}
                disabled={uploading || done}
                onChange={(e) => setNewAlbum(e.target.value)}
              />
            )}
            {albumsErr && (
              <p className="dlgerr" role="alert">
                {albumsErr}
              </p>
            )}
            {status && (
              <p className={failed ? 'dlgerr' : 'recstatus'} role={failed ? 'alert' : 'status'}>
                {status}{' '}
                {done && (
                  <a href={PHOTOS_APP} target="_blank" rel="noreferrer">
                    Open Photos
                  </a>
                )}
              </p>
            )}
            <div className="dlgrow">
              <button className="ghost" type="button" disabled={uploading} onClick={close}>
                {done ? 'Close' : 'Discard'}
              </button>{' '}
              <button className="ghost" type="button" onClick={download}>
                Download
              </button>{' '}
              <button type="button" disabled={uploading || done || !target} onClick={upload}>
                {uploading ? 'Uploading…' : done ? 'Saved' : 'Upload'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
