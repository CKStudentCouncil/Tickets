<template>
  <div
    v-if="auth.loading"
    class="state-screen"
  >
    <p>載入中...</p>
  </div>

  <div
    v-else-if="!auth.isSuperAdmin"
    class="state-screen"
  >
    <h2>權限不足</h2>

    <button
      type="button"
      class="btn"
      @click="$router.push('/')"
    >
      回到首頁
    </button>
  </div>

  <div
    v-else
    class="admin-page"
  >

    <!-- =========================
         Header
         ========================= -->

    <div class="page-heading">

      <p class="eyebrow">
        後台管理
      </p>

      <div class="heading-row">

        <div class="heading-copy">

          <h1>
            社團與藝人
          </h1>

          <p class="page-description">
            管理前台「社團與藝人介紹」頁面所顯示的演出單位與藝人資料
          </p>

        </div>

        <button
          type="button"
          class="btn"
          @click="startCreate"
        >
          新增介紹
        </button>

      </div>

    </div>


    <!-- =========================
         Tabs
         ========================= -->

    <div class="category-tabs">

      <button
        type="button"
        class="category-tab"
        :class="{
          active: activeTab === 'club'
        }"
        @click="activeTab = 'club'"
      >
        <span>
          社團
        </span>

        <small>
          {{ clubItems.length }}
        </small>
      </button>

      <button
        type="button"
        class="category-tab"
        :class="{
          active: activeTab === 'artist'
        }"
        @click="activeTab = 'artist'"
      >
        <span>
          藝人
        </span>

        <small>
          {{ artistItems.length }}
        </small>
      </button>

    </div>


    <!-- =========================
         List
         ========================= -->

    <section class="panel">

      <div class="notify-header">

        <div class="panel-heading-copy">

          <h2>
            {{
              activeTab === 'club'
                ? '社團介紹'
                : '藝人介紹'
            }}
          </h2>

          <p class="panel-copy">
            {{
              activeTab === 'club'
                ? '管理本次舞會參與演出的校內外社團'
                : '管理本次舞會邀請的藝人'
            }}
          </p>

          <p
            v-if="currentItems.length > 1"
            class="sort-hint"
          >
            拖曳左側把手可調整前台顯示順序
          </p>

        </div>

        <button
          type="button"
          class="btn-outline"
          @click="startCreate"
        >
          ＋ 新增
        </button>

      </div>


      <p
        v-if="loading"
        class="empty"
      >
        資料載入中...
      </p>


      <div
        v-else-if="currentItems.length === 0"
        class="empty-state"
      >

        <p>
          尚未建立任何
          {{ activeTab === 'club' ? '社團' : '藝人' }}
          介紹
        </p>

        <button
          type="button"
          class="btn-outline"
          @click="startCreate"
        >
          新增第一筆
        </button>

      </div>


      <div
        v-else
        ref="lineupList"
        class="lineup-list"
        :class="{
          sorting: !!sort
        }"
      >

        <article
          v-for="(item, index) in currentItems"
          :key="item.id"
          :data-id="item.id"
          class="lineup-card"
          :class="{
            dragging: sort?.id === item.id
          }"
          :style="getSortStyle(index)"
        >

          <button
            type="button"
            class="drag-handle"
            :disabled="currentItems.length < 2"
            :aria-label="`第 ${index + 1} 位：${item.title || item.name}，按上下鍵調整順序`"
            title="拖曳調整順序"
            @pointerdown="startSort($event, index)"
            @keydown.up.prevent="moveByKey(index, -1)"
            @keydown.down.prevent="moveByKey(index, 1)"
          >
            <span class="order-number">
              {{ String(index + 1).padStart(2, '0') }}
            </span>

            <GripVertical
              :size="16"
              :stroke-width="1.75"
              aria-hidden="true"
            />
          </button>

          <div class="list-thumbnail">
            <img
              v-if="item.imageUrl"
              :src="item.imageUrl"
              :alt="item.title || item.name"
              :style="cropStyle(item.imageCrop)"
              loading="lazy"
              draggable="false"
            >

            <span
              v-else
              class="thumbnail-empty"
            >
              無圖片
            </span>
          </div>

          <div class="lineup-card-main">

            <div class="lineup-card-top">

              <span
                class="status"
                :class="getStatus(item).class"
              >
                {{ getStatus(item).text }}
              </span>

              <span class="publish-date">
                {{ formatDate(item.publishAt) }}
              </span>

            </div>

            <h3>
              {{ item.title || item.name }}
            </h3>

            <p class="lineup-name">
              {{ item.name }}
            </p>

            <p
              v-if="item.content"
              class="lineup-excerpt"
            >
              {{ getExcerpt(item.content) }}
            </p>

          </div>

          <div class="lineup-card-actions">

            <button
              type="button"
              class="btn-outline"
              @click="editItem(item)"
            >
              編輯
            </button>

            <button
              type="button"
              class="btn-danger"
              @click="removeItem(item)"
            >
              刪除
            </button>

          </div>

        </article>

      </div>

    </section>


    <!-- =========================
         Editor
         ========================= -->

    <section
      v-if="editing"
      ref="editorSection"
      class="panel editor-panel"
    >

      <div class="notify-header">

        <div class="panel-heading-copy">

          <p class="editor-eyebrow">
            {{ isCreating ? 'NEW ENTRY' : 'EDIT ENTRY' }}
          </p>

          <h2>
            {{
              isCreating
                ? `新增${activeTab === 'club' ? '社團' : '藝人'}介紹`
                : '編輯介紹'
            }}
          </h2>

          <p class="panel-copy">
            此內容將依照設定的公開時間自動顯示於前台
          </p>

        </div>

        <button
          type="button"
          class="btn"
          :disabled="saving || uploading"
          @click="saveItem"
        >
          {{
            uploading
              ? '圖片上傳中...'
              : saving
                ? '儲存中...'
                : '儲存'
          }}
        </button>

      </div>


      <div class="editor-form">

        <!-- Type -->

        <div class="field">

          <span>
            一、類型
          </span>

          <div class="type-selector">

            <button
              type="button"
              class="type-option"
              :class="{
                active: form.type === 'club'
              }"
              @click="changeType('club')"
            >
              社團
            </button>

            <button
              type="button"
              class="type-option"
              :class="{
                active: form.type === 'artist'
              }"
              @click="changeType('artist')"
            >
              藝人
            </button>

          </div>

        </div>


        <!-- Name -->

        <label class="field">

          <span>
            二、{{ form.type === 'club' ? '社團名稱' : '藝人名稱' }}
          </span>

          <input
            v-model="form.name"
            type="text"
            :placeholder="
              form.type === 'club'
                ? '例如：建中民吉'
                : '例如：XXX'
            "
          >

        </label>


        <!-- Title -->

        <label class="field">

          <span>
            三、標題
          </span>

          <input
            v-model="form.title"
            type="text"
            :placeholder="
              form.type === 'club'
                ? '例如：建中民吉'
                : '例如：XXX — CK PARTY NIGHT'
            "
          >

        </label>


        <!-- Image -->

        <div class="field">

          <span>
            四、介紹圖片
          </span>

          <input
            ref="fileInput"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            hidden
            @change="handleFileChange"
          >

          <div
            v-if="form.imageUrl"
            class="crop-editor"
            :class="{
              dragging: isDragging
            }"
            @dragover.prevent="isDragging = true"
            @dragleave.prevent="isDragging = false"
            @drop.prevent="handleDrop"
          >

            <div class="crop-frames">

              <figure class="crop-view desktop">

                <div
                  ref="cropFrame"
                  class="crop-frame"
                  :class="{
                    panning: !!pan
                  }"
                  tabindex="0"
                  aria-label="調整圖片位置：拖曳或按方向鍵移動，Shift 加快"
                  @pointerdown="startPan"
                  @pointermove="movePan"
                  @pointerup="endPan"
                  @pointercancel="endPan"
                  @lostpointercapture="endPan"
                  @keydown="nudgeCrop"
                  @wheel="zoomByWheel"
                >
                  <img
                    ref="cropImage"
                    :src="form.imageUrl"
                    :style="cropStyle(form.imageCrop)"
                    alt=""
                    draggable="false"
                  >

                  <span class="crop-hint">
                    拖曳調整位置
                  </span>
                </div>

                <figcaption>
                  電腦版 4:3
                </figcaption>

              </figure>

              <figure class="crop-view mobile">

                <div class="crop-frame">
                  <img
                    :src="form.imageUrl"
                    :style="cropStyle(form.imageCrop)"
                    alt=""
                    draggable="false"
                  >
                </div>

                <figcaption>
                  手機版 16:10
                </figcaption>

              </figure>

            </div>


            <div class="crop-toolbar">

              <label class="crop-zoom">

                <span>
                  縮放
                </span>

                <input
                  type="range"
                  :min="MIN_ZOOM"
                  :max="MAX_ZOOM"
                  step="0.01"
                  :value="form.imageCrop.zoom"
                  @input="setZoom($event.target.value)"
                >

                <output>
                  {{ form.imageCrop.zoom.toFixed(2) }}×
                </output>

              </label>

              <div class="crop-actions">

                <button
                  type="button"
                  class="btn-outline"
                  @click="resetCrop"
                >
                  重設位置
                </button>

                <button
                  type="button"
                  class="btn-outline"
                  :disabled="saving || uploading"
                  @click="openFilePicker"
                >
                  更換圖片
                </button>

              </div>

            </div>

          </div>

          <div
            v-else
            class="image-upload"
            :class="{
              dragging: isDragging
            }"
            @dragover.prevent="isDragging = true"
            @dragleave.prevent="isDragging = false"
            @drop.prevent="handleDrop"
            @click="openFilePicker"
          >

            <div class="upload-placeholder">

              <div class="upload-icon">
                +
              </div>

              <strong>
                選擇圖片
              </strong>

              <span>
                JPG、PNG 或 WEBP
              </span>

              <small>
                也可以直接將圖片拖曳至此
              </small>

            </div>

          </div>


          <div
            v-if="selectedFile"
            class="selected-file"
          >

            <div>

              <strong>
                {{ selectedFile.name }}
              </strong>

              <span>
                {{ formatFileSize(selectedFile.size) }}
              </span>

            </div>

            <button
              type="button"
              @click.stop="clearSelectedFile"
            >
              移除
            </button>

          </div>


          <div
            v-if="uploading"
            class="upload-progress"
          >

            <div class="progress-header">

              <span>
                圖片上傳中
              </span>

              <span>
                {{ uploadProgress }}%
              </span>

            </div>

            <div class="progress-track">

              <div
                class="progress-bar"
                :style="{
                  width: `${uploadProgress}%`
                }"
              />

            </div>

          </div>


          <small class="field-hint">
            建議使用橫式圖片，最大 7 MB。上傳後可拖曳圖片、調整縮放，讓主角落在框內最佳位置
          </small>

        </div>


        <!-- Content -->

        <label class="field">

          <span>
            五、介紹內容（選填）
          </span>

          <textarea
            v-model="form.content"
            rows="14"
            :placeholder="
              form.type === 'club'
                ? '請輸入社團介紹...'
                : '請輸入藝人介紹...'
            "
          />

          <small class="field-hint">
            每一個換行都會在前台呈現為新的段落
          </small>

        </label>


        <!-- Publish -->

        <div class="field">

          <span>
            六、自動公開時間
          </span>

          <div class="time-inputs">

            <input
              type="date"
              :value="getPart(form.publishAt, 'date')"
              @input="
                setPart(
                  'date',
                  $event.target.value
                )
              "
            >

            <input
              type="time"
              :value="getPart(form.publishAt, 'time')"
              @input="
                setPart(
                  'time',
                  $event.target.value
                )
              "
            >

          </div>

          <div class="time-presets">

            <button
              type="button"
              class="time-chip"
              @click="setPublishNow"
            >
              立即公開
            </button>

            <button
              type="button"
              class="time-chip"
              @click="setPublishAfter(1)"
            >
              +1 天
            </button>

            <button
              type="button"
              class="time-chip"
              @click="setPublishAfter(7)"
            >
              +7 天
            </button>

            <button
              type="button"
              class="time-chip"
              @click="setPublishAfter(30)"
            >
              +30 天
            </button>

          </div>

          <p
            v-if="publishSummary"
            class="time-summary"
            :class="publishSummary.level"
          >
            {{ publishSummary.text }}
          </p>

        </div>

      </div>


      <!-- Preview -->

      <div class="preview-section">

        <div class="preview-header">

          <div>

            <p class="editor-eyebrow">
              PREVIEW
            </p>

            <h3>
              前台預覽
            </h3>

          </div>

        </div>


        <div class="lineup-preview">

          <div
            v-if="form.imageUrl"
            class="preview-image"
          >
            <img
              :src="form.imageUrl"
              :alt="form.title || form.name"
              :style="cropStyle(form.imageCrop)"
            >
          </div>

          <div class="preview-meta">

            <span>
              {{
                form.type === 'club'
                  ? 'CLUB'
                  : 'ARTIST'
              }}
            </span>

            <span v-if="form.publishAt">
              {{ formatDate(form.publishAt) }}
            </span>

          </div>

          <h3>
            {{ form.title || '介紹標題' }}
          </h3>

          <p
            v-if="
              form.title &&
              form.name &&
              form.title !== form.name
            "
            class="preview-name"
          >
            {{ form.name }}
          </p>

          <div class="preview-content">

            <p
              v-for="(paragraph, index) in previewParagraphs"
              :key="index"
            >
              {{ paragraph }}
            </p>

            <p
              v-if="previewParagraphs.length === 0"
              class="preview-placeholder"
            >
              介紹內容會顯示於此（未填寫則前台不顯示）
            </p>

          </div>

        </div>

      </div>


      <!-- Actions -->

      <div class="editor-actions">

        <button
          type="button"
          class="btn-outline"
          :disabled="saving || uploading"
          @click="cancelEdit"
        >
          取消
        </button>

        <button
          type="button"
          class="btn"
          :disabled="saving || uploading"
          @click="saveItem"
        >
          {{
            uploading
              ? '圖片上傳中...'
              : saving
                ? '儲存中...'
                : '儲存介紹'
          }}
        </button>

      </div>

    </section>

  </div>
</template>



<script setup>
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  serverTimestamp,
  writeBatch
} from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { GripVertical } from 'lucide-vue-next'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { db, functions } from 'src/boot/firebase'
import { useAuthStore } from 'src/stores/auth'
import { useToastStore } from 'src/stores/toast'
import {
  formatLongDate,
  getDateTimePart as getPart,
  parseDate,
  setDateTimePart,
  startOfDayInputValue,
  toDateTimeInput,
  toDateTimeInputValue
} from 'src/utils/datetime'
import { excerpt as getExcerpt, splitParagraphs } from 'src/utils/text'
import { MAX_ZOOM, MIN_ZOOM, cropStyle, dragCrop, normalizeCrop } from 'src/utils/imageCrop'
import { compareLineupOrder, moveItem, orderUpdates } from 'src/utils/lineupOrder'
import {
  LINEUP,
  fetchAllContent,
  migrateLegacyContent,
  toPublishTimestamp
} from 'src/services/contentService'

const auth = useAuthStore()
const toast = useToastStore()

const loading = ref(true)

const saving = ref(false)
const uploading = ref(false)

const uploadProgress = ref(0)

const activeTab = ref('club')

const items = ref([])

const editing = ref(false)
const isCreating = ref(false)
const editingId = ref(null)


const fileInput = ref(null)
const editorSection = ref(null)
const lineupList = ref(null)
const cropFrame = ref(null)
const cropImage = ref(null)

const selectedFile = ref(null)

const isDragging = ref(false)

// list reordering and photo panning in progress
const sort = ref(null)
const pan = ref(null)

let sortFrame = 0

const oldImageUrl = ref('')
const oldImageStoragePath = ref('')
const oldImageCrop = ref(normalizeCrop())

const localPreviewUrl = ref('')

const form = ref(
  createEmptyForm('club')
)


const clubItems = computed(() =>
  items.value
    .filter(
      item =>
        item.type === 'club'
    )
    .sort(compareLineupOrder)
)

const artistItems = computed(() =>
  items.value
    .filter(
      item =>
        item.type === 'artist'
    )
    .sort(compareLineupOrder)
)

const currentItems = computed(() =>
  activeTab.value === 'club'
    ? clubItems.value
    : artistItems.value
)

const previewParagraphs = computed(() => splitParagraphs(form.value.content))

const publishSummary = computed(() => {
  if (!form.value.publishAt) {
    return {
      text: '尚未設定公開時間。',
      level: 'error'
    }
  }

  const date = parseDate(form.value.publishAt)

  if (!date) {
    return {
      text: '公開時間格式錯誤。',
      level: 'error'
    }
  }

  if (
    date <= new Date()
  ) {
    return {
      text:
        `將立即公開：${formatDateTime(
          form.value.publishAt
        )}`,
      level: 'ok'
    }
  }

  return {
    text:
      `將於 ${formatDateTime(
        form.value.publishAt
      )} 自動公開。`,
    level: ''
  }
})

onMounted(() => {
  if (auth.isSuperAdmin) loadItems()
})

onBeforeUnmount(() => {
  revokeLocalPreview()
  stopSort()
})

function createEmptyForm(type = 'club') {
  return {
    type,
    name: '',
    title: '',
    content: '',
    imageUrl: '',
    imageCrop: normalizeCrop(),
    publishAt: ''
  }
}

async function scrollToEditor() {
  await nextTick()

  requestAnimationFrame(() => {
    editorSection.value?.scrollIntoView({
      behavior: 'smooth',
      block: 'start'
    })
  })
}

function startCreate() {
  isCreating.value = true
  editing.value = true
  editingId.value = null

  selectedFile.value = null

  oldImageUrl.value = ''
  oldImageStoragePath.value = ''
  oldImageCrop.value = normalizeCrop()

  revokeLocalPreview()

  form.value =
    createEmptyForm(
      activeTab.value
    )

  scrollToEditor()
}

function editItem(item) {
  isCreating.value = false
  editing.value = true
  editingId.value = item.id

  selectedFile.value = null

  oldImageUrl.value =
    item.imageUrl || ''

  oldImageStoragePath.value =
    item.imageStoragePath ||
    item.imageFileId ||
    ''

  oldImageCrop.value =
    normalizeCrop(
      item.imageCrop
    )

  revokeLocalPreview()

  form.value = {
    type:
      item.type ||
      activeTab.value,

    name:
      item.name ||
      '',

    title:
      item.title ||
      '',

    content:
      item.content ||
      '',

    imageUrl:
      item.imageUrl ||
      '',

    imageCrop:
      oldImageCrop.value,

    publishAt:
      normalizePublishAt(
        item.publishAt
      )
  }

  activeTab.value =
    form.value.type

  scrollToEditor()
}

function cancelEdit() {
  revokeLocalPreview()

  editing.value = false
  editingId.value = null
  isCreating.value = false

  selectedFile.value = null

  oldImageUrl.value = ''
  oldImageStoragePath.value = ''
  oldImageCrop.value = normalizeCrop()

  pan.value = null

  form.value =
    createEmptyForm(
      activeTab.value
    )

  uploadProgress.value = 0

  isDragging.value = false

  if (fileInput.value) {
    fileInput.value.value = ''
  }
}

function changeType(type) {
  form.value.type = type
  activeTab.value = type
}

function openFilePicker() {
  if (
    saving.value ||
    uploading.value
  ) {
    return
  }

  fileInput.value?.click()
}

function handleFileChange(event) {
  const file =
    event.target.files?.[0]

  if (!file) {
    return
  }

  selectFile(file)
}

function handleDrop(event) {
  isDragging.value = false

  const file =
    event.dataTransfer?.files?.[0]

  if (!file) {
    return
  }

  selectFile(file)
}

function selectFile(file) {
  const allowedTypes = [
    'image/jpeg',
    'image/png',
    'image/webp'
  ]

  if (
    !allowedTypes.includes(
      file.type
    )
  ) {
    toast.show(
      '只允許 JPG、PNG 或 WEBP 圖片。'
    )

    return
  }

  // callable payload limit is 10 MB and base64 adds ~33%
  const maxSize =
    7 * 1024 * 1024

  if (
    file.size > maxSize
  ) {
    toast.show(
      '圖片大小不能超過 7 MB。'
    )

    return
  }

  revokeLocalPreview()

  selectedFile.value = file

  localPreviewUrl.value =
    URL.createObjectURL(file)

  form.value.imageUrl =
    localPreviewUrl.value

  // a new photo starts centred
  form.value.imageCrop =
    normalizeCrop()
}

function clearSelectedFile() {
  revokeLocalPreview()

  selectedFile.value = null

  form.value.imageUrl =
    oldImageUrl.value || ''

  form.value.imageCrop =
    oldImageCrop.value

  if (fileInput.value) {
    fileInput.value.value = ''
  }
}

function startPan(event) {
  const image = cropImage.value

  if (
    event.button !== 0 ||
    !image?.naturalWidth
  ) {
    return
  }

  event.preventDefault()

  cropFrame.value.focus({ preventScroll: true })
  cropFrame.value.setPointerCapture(event.pointerId)

  const rect =
    cropFrame.value.getBoundingClientRect()

  pan.value = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    crop: form.value.imageCrop,
    sizes: {
      frameW: rect.width,
      frameH: rect.height,
      imageW: image.naturalWidth,
      imageH: image.naturalHeight
    }
  }
}

function movePan(event) {
  if (
    pan.value?.pointerId !==
    event.pointerId
  ) {
    return
  }

  // measured from where the drag began, so rounding never accumulates
  form.value.imageCrop =
    dragCrop(
      pan.value.crop,
      {
        dx: event.clientX - pan.value.startX,
        dy: event.clientY - pan.value.startY
      },
      pan.value.sizes
    )
}

function endPan() {
  pan.value = null
}

// arrow keys move the photo the way a drag would
function nudgeCrop(event) {
  const step =
    event.shiftKey ? 10 : 2

  const moves = {
    ArrowLeft: [step, 0],
    ArrowRight: [-step, 0],
    ArrowUp: [0, step],
    ArrowDown: [0, -step]
  }

  const move = moves[event.key]

  if (!move) {
    return
  }

  event.preventDefault()

  const crop = form.value.imageCrop

  form.value.imageCrop =
    normalizeCrop({
      ...crop,
      x: crop.x + move[0],
      y: crop.y + move[1]
    })
}

// trackpad pinch arrives as a ctrl + wheel event; plain scrolling is left alone
function zoomByWheel(event) {
  if (!event.ctrlKey) {
    return
  }

  event.preventDefault()

  setZoom(
    form.value.imageCrop.zoom -
    event.deltaY * 0.01
  )
}

function setZoom(zoom) {
  form.value.imageCrop =
    normalizeCrop({
      ...form.value.imageCrop,
      zoom: Number(zoom)
    })
}

function resetCrop() {
  form.value.imageCrop =
    normalizeCrop()
}

function revokeLocalPreview() {
  if (
    localPreviewUrl.value
  ) {
    URL.revokeObjectURL(
      localPreviewUrl.value
    )

    localPreviewUrl.value = ''
  }
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader =
      new FileReader()

    reader.onload = () => {
      const result =
        String(
          reader.result || ''
        )

      const base64 =
        result.split(',')[1] || ''

      resolve(base64)
    }

    reader.onerror = () => {
      reject(
        reader.error ||
        new Error(
          '讀取檔案失敗'
        )
      )
    }

    reader.readAsDataURL(file)
  })
}

async function uploadImage(itemId) {
  if (!selectedFile.value) {
    return {
      url:
        form.value.imageUrl || '',

      storagePath:
        oldImageStoragePath.value || ''
    }
  }

  const file =
    selectedFile.value

  uploading.value = true
  uploadProgress.value = 10

  try {
    const fileData =
      await fileToBase64(file)

    uploadProgress.value = 55

    const uploadLineupImage =
      httpsCallable(
        functions,
        'uploadLineupImage'
      )

    const response =
      await uploadLineupImage({
        itemId,
        filename:
          file.name,
        contentType:
          file.type,
        fileData
      })

    uploadProgress.value = 100

    return {
      url:
        response.data?.url || '',

      storagePath:
        response.data?.storagePath ||
        response.data?.fileId ||
        ''
    }
  } catch (error) {
    console.error(
      'Storage upload failed:',
      error
    )

    const message =
      error?.details ||
      error?.message ||
      '圖片上傳失敗，請稍後再試。'

    throw new Error(
      `圖片上傳失敗：${message}`
    )
  } finally {
    uploading.value = false
  }
}

async function saveItem() {
  if (
    !form.value.name.trim()
  ) {
    toast.show(
      '請輸入名稱。'
    )

    return
  }

  if (
    !form.value.title.trim()
  ) {
    toast.show(
      '請輸入標題。'
    )

    return
  }

  if (
    !form.value.publishAt
  ) {
    toast.show(
      '請設定公開時間。'
    )

    return
  }

  if (!parseDate(form.value.publishAt)) {
    toast.show(
      '公開時間格式錯誤。'
    )

    return
  }

  saving.value = true

  // New items get their id up front, and the document is written only after
  // the image upload succeeded: a failed upload leaves nothing behind and a
  // retry cannot create a duplicate (PARTY-21).
  const itemRef = editingId.value
    ? doc(db, LINEUP, editingId.value)
    : doc(collection(db, LINEUP))
  let uploadedPath = ''

  try {
    let imageUrl = oldImageUrl.value || ''
    let imageStoragePath = oldImageStoragePath.value || ''

    if (selectedFile.value) {
      const uploaded = await uploadImage(itemRef.id)
      imageUrl = uploaded.url
      imageStoragePath = uploadedPath = uploaded.storagePath
    }

    const payload = {
      type: form.value.type,
      name: form.value.name.trim(),
      title: form.value.title.trim(),
      content: form.value.content.trim(),
      // Timestamp: the rules hide items before this moment (PARTY-16)
      publishAt: toPublishTimestamp(form.value.publishAt),
      imageUrl: imageUrl && !imageUrl.startsWith('blob:') ? imageUrl : '',
      imageStoragePath: imageStoragePath || '',
      // where the photo sits in its frame (src/utils/imageCrop.js)
      imageCrop: normalizeCrop(form.value.imageCrop),
      updatedAt: serverTimestamp(),
      // uid only: the lineup is public, names/emails must not leak (PARTY-26)
      updatedByUid: auth.user.uid
    }

    // New items, and items moved to the other type, go to the end of their
    // list. The rest of that list is numbered in the same batch, so items
    // saved before ordering existed stay ahead of the new one.
    const previousType = items.value.find((item) => item.id === editingId.value)?.type
    const joinsList = !editingId.value || previousType !== form.value.type
    const siblings = joinsList
      ? items.value
          .filter((item) => item.type === form.value.type && item.id !== itemRef.id)
          .sort(compareLineupOrder)
      : []

    if (joinsList) payload.order = siblings.length

    const batch = writeBatch(db)

    if (editingId.value) {
      batch.update(itemRef, { ...payload, updatedBy: deleteField(), createdBy: deleteField() })
    } else {
      batch.set(itemRef, { ...payload, createdAt: serverTimestamp(), createdByUid: auth.user.uid })
    }

    for (const [item, order] of orderUpdates(siblings)) {
      batch.update(doc(db, LINEUP, item.id), { order })
    }

    await batch.commit()

    uploadedPath = '' // saved: the document now owns the new image

    if (
      selectedFile.value &&
      oldImageStoragePath.value &&
      oldImageStoragePath.value !==
        imageStoragePath
    ) {
      await deleteImageByStoragePath(
        oldImageStoragePath.value
      )
    }

    toast.show(
      isCreating.value
        ? '介紹已建立。'
        : '介紹已更新。'
    )

    await loadItems()

    cancelEdit()
  } catch (error) {
    // the document write failed after a successful upload: drop the image
    if (uploadedPath) await deleteImageByStoragePath(uploadedPath)

    console.error(
      'Failed to save lineup item:',
      error
    )

    toast.show(
      error?.message ||
      '儲存失敗，請稍後再試。'
    )
  } finally {
    saving.value = false
    uploading.value = false
  }
}

async function removeItem(item) {
  const confirmed =
    window.confirm(
      `確定要刪除「${
        item.title ||
        item.name
      }」嗎？\n\n此操作會同時刪除 Storage 上的圖片，且無法復原。`
    )

  if (!confirmed) {
    return
  }

  try {
    await deleteDoc(
      doc(
        db,
        LINEUP,
        item.id
      )
    )

    await deleteImageByStoragePath(
      item.imageStoragePath ||
      item.imageFileId ||
      ''
    )

    items.value =
      items.value.filter(
        current =>
          current.id !== item.id
      )

    if (
      editingId.value === item.id
    ) {
      cancelEdit()
    }

    toast.show(
      '介紹已刪除。'
    )
  } catch (error) {
    console.error(
      'Failed to delete lineup item:',
      error
    )

    toast.show(
      '刪除失敗，請稍後再試。'
    )
  }
}


async function loadItems() {
  loading.value = true

  try {
    const loaded = await fetchAllContent(LINEUP)

    // one-off upgrade of items saved before publishAt became a Timestamp
    const migrated = await migrateLegacyContent(LINEUP, loaded)
    if (migrated) {
      toast.show(`已更新 ${migrated} 筆舊格式的資料`)
      return loadItems()
    }

    items.value = loaded
  } catch (error) {
    console.error(
      'Failed to load lineup:',
      error
    )

    toast.show(
      '無法載入社團與藝人資料。'
    )
  } finally {
    loading.value = false
  }
}

async function deleteImageByStoragePath(
  storagePath
) {
  if (!storagePath) {
    return
  }

  try {
    const deleteLineupImage =
      httpsCallable(
        functions,
        'deleteLineupImage'
      )

    await deleteLineupImage({
      storagePath
    })
  } catch (error) {
    console.warn(
      'Failed to delete image:',
      error
    )
  }
}

// While a card is dragged the list keeps its DOM order: the dragged card
// follows the pointer and the cards it passes slide aside by its height. The
// new order is committed on release.
function startSort(event, index) {
  if (
    event.button !== 0 ||
    sort.value ||
    currentItems.value.length < 2
  ) {
    return
  }

  event.preventDefault()

  const rects = [
    ...lineupList.value.children
  ].map(card => card.getBoundingClientRect())

  const first = rects[0]
  const last = rects[rects.length - 1]
  const dragged = rects[index]

  // page coordinates, so the list may scroll during the drag
  sort.value = {
    id: currentItems.value[index].id,
    from: index,
    to: index,
    dy: 0,
    shift: dragged.height,
    minDy: first.top - dragged.top,
    maxDy: last.bottom - dragged.bottom,
    mids: rects.map(rect => rect.top + window.scrollY + rect.height / 2),
    startY: event.clientY + window.scrollY,
    pointerY: event.clientY
  }

  window.addEventListener('pointermove', onSortMove)
  window.addEventListener('pointerup', endSort)
  window.addEventListener('pointercancel', stopSort)

  sortFrame = requestAnimationFrame(autoScroll)
}

function onSortMove(event) {
  if (!sort.value) {
    return
  }

  sort.value.pointerY = event.clientY

  updateSort()
}

function updateSort() {
  const state = sort.value

  state.dy = Math.min(
    state.maxDy,
    Math.max(
      state.minDy,
      state.pointerY + window.scrollY - state.startY
    )
  )

  const center = state.mids[state.from] + state.dy

  let to = state.from

  state.mids.forEach((mid, index) => {
    if (index < state.from && center < mid) to = Math.min(to, index)
    if (index > state.from && center > mid) to = Math.max(to, index)
  })

  state.to = to
}

// scrolls the page while the pointer is held near the top or bottom edge
function autoScroll() {
  const state = sort.value

  if (!state) {
    return
  }

  const edge = 80
  const bottomEdge = window.innerHeight - edge

  const speed =
    state.pointerY < edge
      ? (state.pointerY - edge) / 4
      : state.pointerY > bottomEdge
        ? (state.pointerY - bottomEdge) / 4
        : 0

  if (speed) {
    window.scrollBy(0, speed)
    updateSort()
  }

  sortFrame = requestAnimationFrame(autoScroll)
}

function endSort() {
  const state = sort.value

  stopSort()

  if (state && state.to !== state.from) {
    saveOrder(
      moveItem(currentItems.value, state.from, state.to)
    )
  }
}

function stopSort() {
  window.removeEventListener('pointermove', onSortMove)
  window.removeEventListener('pointerup', endSort)
  window.removeEventListener('pointercancel', stopSort)

  cancelAnimationFrame(sortFrame)

  sort.value = null
}

function getSortStyle(index) {
  const state = sort.value

  if (!state) {
    return null
  }

  if (index === state.from) {
    return { transform: `translateY(${state.dy}px)` }
  }

  if (index > state.from && index <= state.to) {
    return { transform: `translateY(${-state.shift}px)` }
  }

  if (index < state.from && index >= state.to) {
    return { transform: `translateY(${state.shift}px)` }
  }

  return null
}

async function moveByKey(index, delta) {
  const to = index + delta

  if (
    sort.value ||
    to < 0 ||
    to >= currentItems.value.length
  ) {
    return
  }

  const { id } = currentItems.value[index]

  const pending = saveOrder(
    moveItem(currentItems.value, index, to)
  )

  // moving the card in the DOM drops focus; give it back to its handle
  await nextTick()

  lineupList.value
    ?.querySelector(`[data-id="${CSS.escape(id)}"] .drag-handle`)
    ?.focus()

  await pending
}

// Writes the new positions of one type's list. The list re-sorts right away
// and goes back if the write fails.
async function saveOrder(list) {
  const updates = orderUpdates(list)

  if (updates.length === 0) {
    return
  }

  const previous = updates.map(([item]) => [item, item.order])

  updates.forEach(([item, order]) => {
    item.order = order
  })

  try {
    const batch = writeBatch(db)

    for (const [item, order] of updates) {
      batch.update(doc(db, LINEUP, item.id), { order })
    }

    await batch.commit()

    toast.show('順序已更新。')
  } catch (error) {
    previous.forEach(([item, order]) => {
      item.order = order
    })

    console.error(
      'Failed to save lineup order:',
      error
    )

    toast.show(
      '順序儲存失敗，請稍後再試。'
    )
  }
}

function getStatus(item) {
  const date = parseDate(item.publishAt)

  if (!item.publishAt) return { text: '未設定', class: 'draft' }
  if (!date) return { text: '時間錯誤', class: 'draft' }
  if (date > new Date()) return { text: '待公開', class: 'upcoming' }

  return { text: '已公開', class: 'published' }
}

function normalizePublishAt(value) {
  return toDateTimeInput(value)
}

function setPart(part, value) {
  form.value.publishAt = setDateTimePart(form.value.publishAt, part, value)
}

function setPublishNow() {
  form.value.publishAt = toDateTimeInputValue(new Date())
}

// publish at Taiwan midnight `days` from today
function setPublishAfter(days) {
  form.value.publishAt = startOfDayInputValue(days)
}

function formatDate(value) {
  if (!value) return '未設定'
  return formatLongDate(value) || '時間錯誤'
}

function formatDateTime(value) {
  const date = parseDate(value)
  if (!date) return ''

  return new Intl.DateTimeFormat('zh-TW', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date)
}

function formatFileSize(size) {
  if (
    size < 1024
  ) {
    return `${size} B`
  }

  if (
    size <
    1024 * 1024
  ) {
    return `${(
      size / 1024
    ).toFixed(1)} KB`
  }

  return `${(
    size /
    1024 /
    1024
  ).toFixed(1)} MB`
}
</script>


<style scoped>

@import 'src/css/app.scss';
@import 'src/css/admin-buttons.scss';
@import 'src/css/adminpage.scss';
@import 'src/css/performermanagementpage.scss';
</style>