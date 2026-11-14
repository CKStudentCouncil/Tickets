<template>
  <div class="serial-scanner" :class="{ compact }">
    <div ref="frame" class="viewfinder">
      <video ref="video" muted playsinline autoplay aria-label="相機畫面" />
      <div v-if="phase === 'scanning' && active && spot" class="spot" :style="spot" aria-hidden="true" />
      <p v-if="phase === 'scanning' && active" class="live-hint" role="status" aria-live="polite">{{ liveHint }}</p>

      <div v-if="phase === 'scanning' && engine === 'loading'" class="engine-loading" role="status">
        <p><span class="spinner" aria-hidden="true" />辨識引擎載入中…</p>
      </div>
      <div v-else-if="phase === 'scanning' && engine === 'failed'" class="overlay" role="alert">
        <p>辨識引擎載入失敗，請檢查網路；也可以直接輸入號碼</p>
        <button type="button" class="tool-button" @click="loadEngine">重新載入</button>
      </div>
      <div v-if="phase === 'starting'" class="overlay"><p>正在開啟相機…</p></div>
      <div v-else-if="phase === 'stopped'" class="overlay" role="alert">
        <p>{{ cameraError || '相機已暫停' }}</p>
        <button type="button" class="tool-button" @click="startCamera()">開啟相機</button>
      </div>
      <div v-else-if="phase === 'scanning' && !active" class="paused" aria-hidden="true" />
    </div>

    <div class="tools">
      <select v-if="cameras.length > 1" :value="currentCamera" aria-label="鏡頭" @change="switchCamera($event.target.value)">
        <option v-for="(camera, index) in cameras" :key="camera.deviceId" :value="camera.deviceId">
          {{ camera.label || `鏡頭 ${index + 1}` }}
        </option>
      </select>
      <button v-if="torchSupported" type="button" class="tool-button" :aria-pressed="torchOn" @click="toggleTorch">
        <Flashlight :size="16" aria-hidden="true" />{{ torchOn ? '關閉補光' : '補光' }}
      </button>
      <label class="tool-button photo">
        <Camera :size="16" aria-hidden="true" />拍照辨識
        <input type="file" accept="image/*" capture="environment" @change="readPhoto">
      </label>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Camera, Flashlight } from 'lucide-vue-next'
import { acquireCamera, closeCamera, releaseCamera } from 'src/utils/camera'
import { cameraErrorMessage, listCameras } from 'src/utils/qrScanner'
import { REPEAT_MS, SURE_CONFIDENCE, createReadTracker } from 'src/utils/ticketEntries'

// Reads the red number off a paper ticket with the camera
// (src/utils/ticketSerialOcr.js), for 入場驗票 and for recording the tickets
// handed over at pickup. Emits `read` once a number is sure (frames that
// agree on it; createReadTracker in src/utils/ticketEntries.js):
// { serial, confidence, alternatives, wayKnown }. A photo is one frame,
// taken when Tesseract is sure of it. The camera is the one the check-in
// pages share (src/utils/camera.js), so it opens at once next to the
// station's.
const props = defineProps({
  // reading frames; off, the camera stays open (a result being looked at)
  active: { type: Boolean, default: true },
  deviceId: { type: String, default: '' },
  // a shorter viewfinder, inside another panel
  compact: { type: Boolean, default: false },
  hint: { type: String, default: '把票上的紅色號碼對準相機；反光時稍微傾斜票面' },
  // (serial) => what is known of a number, '' when nothing: such a number
  // takes one frame more (createEntryIndex's known). None: every number is
  // taken alike
  known: { type: Function, default: null }
})
// read(read) | camera(deviceId): the one picked | photo-failed: a photo
// with no number read off it
const emit = defineEmits(['read', 'camera', 'photo-failed'])

// the pause between frames, so a phone stays responsive: next to none while
// a label is in view (the next frame is what makes its number sure), longer
// while there is nothing to read
const SEEN_GAP_MS = 12
const IDLE_GAP_MS = 80

const video = ref(null)
const frame = ref(null)
// starting | scanning | stopped
const phase = ref('starting')
// loading | ready | failed
const engine = ref('loading')
const cameraError = ref('')
const cameras = ref([])
const currentCamera = ref('')
const torchSupported = ref(false)
const torchOn = ref(false)
// what the last frame read: shown while a second frame is awaited
const seen = ref('')
// where the number is in the picture, in fractions of it
const box = ref(null)

// the ticket just dealt with, not read again until `until` (skip()): the
// hint counts down, so staff know why holding it up does nothing
const skipped = ref(null)
const now = ref(Date.now())
let skipTimer = 0

function countDown() {
  clearTimeout(skipTimer)
  now.value = Date.now()
  if (!skipped.value || now.value >= skipped.value.until) {
    skipped.value = null
    return
  }
  skipTimer = setTimeout(countDown, 200)
}

const liveHint = computed(() => {
  if (seen.value) return `讀到 ${seen.value}，請拿穩`
  if (skipped.value) {
    const left = Math.max(1, Math.ceil((skipped.value.until - now.value) / 1000))
    return `剛處理過的 No. ${skipped.value.serial} 在 ${REPEAT_MS / 1000} 秒內不會重複讀取\n還剩 ${left} 秒`
  }
  return props.hint
})

const tracker = createReadTracker({ known: (serial) => (props.known ? props.known(serial) : true) })
let stream = null
let sequence = 0
let unmounted = false

// ---------- the reader, shared by every scanner on the page ----------

const getReader = () => sharedReader()

function loadEngine() {
  engine.value = 'loading'
  getReader().ready().then(
    () => { engine.value = 'ready' },
    (error) => {
      console.error('Ticket number reader failed to load', error)
      engine.value = 'failed'
      // the next try starts a new one
      dropShared()
    }
  )
}

// ---------- the camera ----------

const live = () => stream?.getVideoTracks().some((track) => track.readyState === 'live')

async function startCamera(deviceId = currentCamera.value || props.deviceId) {
  const run = ++sequence
  cameraError.value = ''
  if (live()) {
    phase.value = 'scanning'
    loop(run)
    return
  }
  dropStream()
  phase.value = 'starting'
  try {
    const camera = await acquireCamera(deviceId)
    if (run !== sequence || unmounted) {
      releaseCamera()
      return
    }
    stream = camera.stream
    currentCamera.value = camera.deviceId
    listCameras().then((list) => { cameras.value = list }).catch(() => {})
    const [track] = stream.getVideoTracks()
    torchSupported.value = !!track?.getCapabilities?.().torch
    torchOn.value = !!track?.getSettings?.().torch
    video.value.srcObject = stream
    await video.value.play().catch(() => {})
    phase.value = 'scanning'
    loop(run)
  } catch (error) {
    if (run !== sequence) return
    // the saved camera is gone (another phone, unplugged): the default one
    if (deviceId) {
      currentCamera.value = ''
      emit('camera', '')
      startCamera('')
      return
    }
    console.error('Camera failed to start', error)
    cameraError.value = cameraErrorMessage(error).replace('或改用手動輸入訂單編號', '或直接輸入票號')
    phase.value = 'stopped'
  }
}

function dropStream() {
  if (!stream) return
  stream = null
  if (video.value) video.value.srcObject = null
  releaseCamera()
}

function switchCamera(deviceId) {
  if (!deviceId || deviceId === currentCamera.value) return
  sequence++
  dropStream()
  // phones open one camera at a time
  closeCamera()
  currentCamera.value = deviceId
  emit('camera', deviceId)
  startCamera(deviceId)
}

async function toggleTorch() {
  const [track] = stream?.getVideoTracks() || []
  if (!track) return
  try {
    await track.applyConstraints({ advanced: [{ torch: !torchOn.value }] })
    torchOn.value = !torchOn.value
  } catch {
    torchSupported.value = false
  }
}

// ---------- reading ----------

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function loop(run) {
  while (run === sequence && !unmounted) {
    const started = performance.now()
    if (props.active && engine.value === 'ready' && video.value?.videoWidth && !document.hidden) {
      let read = null
      try {
        read = await getReader().read(video.value)
      } catch (error) {
        console.error('Ticket number OCR failed', error)
      }
      if (run !== sequence || unmounted) return
      if (props.active) take(read)
    }
    await wait(Math.max(SEEN_GAP_MS, (box.value ? SEEN_GAP_MS : IDLE_GAP_MS) - (performance.now() - started)))
  }
}

function take(read) {
  box.value = read?.box || null
  // the ticket just dealt with: the countdown stays, not 讀到 …，請拿穩
  seen.value = read && !tracker.skips(read) ? read.serial || '' : ''
  const sure = read && tracker.add(read)
  if (!sure) return
  seen.value = ''
  navigator.vibrate?.(40)
  emit('read', sure)
}

async function readPhoto(event) {
  const file = event.target.files?.[0]
  event.target.value = ''
  if (!file) return
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(file))
    await getReader().ready()
    const read = await getReader().read(bitmap)
    bitmap.close?.()
    // one frame, with no other to agree: only a read Tesseract is sure of
    if (read && read.confidence >= SURE_CONFIDENCE) emit('read', read)
    else emit('photo-failed')
  } catch (error) {
    console.error('Reading the photo failed', error)
    emit('photo-failed')
  }
}

// the number's place over the video, which covers its frame (object-fit)
const spot = computed(() => {
  const found = box.value
  const element = frame.value
  const source = video.value
  if (!found || !element || !source?.videoWidth) return null
  const width = element.clientWidth
  const height = element.clientHeight
  const scale = Math.max(width / source.videoWidth, height / source.videoHeight)
  const shownW = source.videoWidth * scale
  const shownH = source.videoHeight * scale
  const left = (width - shownW) / 2 + found.x * shownW
  const top = (height - shownH) / 2 + found.y * shownH
  return { left: `${left - 6}px`, top: `${top - 6}px`, width: `${found.width * shownW + 12}px`, height: `${found.height * shownH + 12}px` }
})

watch(() => props.active, (active) => {
  if (active) return
  tracker.reset()
  seen.value = ''
  box.value = null
})

onMounted(() => {
  loadEngine()
  startCamera()
  holders++
  clearTimeout(dropTimer)
})

onBeforeUnmount(() => {
  unmounted = true
  sequence++
  clearTimeout(skipTimer)
  dropStream()
  holders--
  if (!holders) dropTimer = setTimeout(dropShared, 60000)
})

defineExpose({
  // the ticket just dealt with is not read again while it is handed back
  skip: (serial) => {
    tracker.skip(serial)
    skipped.value = serial ? { serial, until: Date.now() + REPEAT_MS } : null
    countDown()
  },
  restart: () => startCamera()
})
</script>

<script>
import { createTicketSerialReader as createReader } from 'src/utils/ticketSerialOcr'

// One Tesseract worker for every scanner on the page (the serial box opens
// one per order); let go a minute after the last one closes
let shared = null
let holders = 0
let dropTimer = 0

function sharedReader() {
  shared ||= createReader()
  return shared
}

function dropShared() {
  const old = shared
  shared = null
  old?.terminate()
}
</script>

<style scoped>
.serial-scanner {
  --ember: #e4a468;
  --ok: #77bf8b;
  --off-white: #f2f0e9;
  --lunar: #9aa3ac;
  --line: rgba(242, 240, 233, .14);

  display: flex;
  flex-direction: column;
  gap: 8px;
}

.viewfinder {
  position: relative;
  aspect-ratio: 4 / 3;
  overflow: hidden;
  background: #000;
}

.compact .viewfinder {
  aspect-ratio: 16 / 9;
  max-height: 240px;
}

.viewfinder video {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.spot {
  position: absolute;
  border: 3px solid var(--ok);
  box-shadow: 0 0 0 2px rgba(0, 0, 0, .45);
  pointer-events: none;
  transition: left .12s, top .12s, width .12s, height .12s;
}

.live-hint {
  position: absolute;
  /* the countdown under the notice */
  white-space: pre-line;
  right: 0;
  bottom: 0;
  left: 0;
  margin: 0;
  padding: 8px 12px;
  background: linear-gradient(transparent, rgba(0, 0, 0, .72));
  color: var(--off-white);
  font-size: 14px;
  font-weight: 700;
  text-align: center;
}

.overlay,
.engine-loading,
.paused {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 20px;
  text-align: center;
}

.overlay {
  background: rgba(5, 6, 8, .86);
  color: var(--lunar);
  font-size: 14px;
  line-height: 1.6;
}

.engine-loading {
  background: rgba(60, 62, 68, .55);
  color: var(--off-white);
  font-size: 14px;
  font-weight: 600;
  pointer-events: none;
}

.paused {
  background: rgba(5, 6, 8, .55);
}

.overlay p,
.engine-loading p {
  margin: 0;
  display: inline-flex;
  align-items: center;
  gap: 10px;
}

.spinner {
  width: 14px;
  height: 14px;
  border: 2px solid rgba(242, 240, 233, .3);
  border-top-color: var(--off-white);
  border-radius: 50%;
  animation: spin .8s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.tools {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.tools select {
  flex: 1 1 140px;
  min-width: 0;
  min-height: 38px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 0;
  background: #11151b;
  color: var(--off-white);
  font-size: 13px;
}

.tool-button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 38px;
  padding: 0 12px;
  border: 1px solid var(--line);
  background: transparent;
  color: var(--off-white);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.tool-button:hover,
.tool-button[aria-pressed='true'] {
  border-color: var(--ember);
  color: var(--ember);
}

.photo input {
  display: none;
}

@media (prefers-reduced-motion: reduce) {
  .spot { transition: none; }
  .spinner { animation: none; }
}
</style>
