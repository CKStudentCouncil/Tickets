<template>
  <div class="login-page">
    <section class="login-card">
      <p class="eyebrow">CK Tickets · Sign in</p>
      <h1>登入</h1>
      <p class="lead">購票、查看訂單與入場 QR Code 都需要先登入 Google 帳號</p>

      <div v-if="inAppBrowser" class="notice" role="alert">
        <p class="notice-title">{{ inAppBrowser }} 內建瀏覽器無法使用 Google 登入</p>
        <p>請改用 Safari 或 Chrome 開啟本頁：點右上角「⋯」選擇「在瀏覽器中開啟」，或複製連結後貼到瀏覽器。建中及友校同學也可以直接用下方的「學校信箱驗證碼」登入。</p>
        <div class="notice-actions">
          <a v-if="externalUrl" :href="externalUrl" class="notice-btn">用瀏覽器開啟</a>
          <button type="button" class="notice-btn" @click="copyLink">複製連結</button>
        </div>
      </div>

      <p v-if="wantsSchoolAccount" class="school-hint">
        如若要購買早鳥票或一售票，請使用建中帳號（@{{ SCHOOL_ACCOUNT_DOMAIN }}）登入。
      </p>
      <p v-else-if="wantsFriendAccount" class="school-hint">
        此票種限建中及友校學生購買，請使用建中帳號，或選「使用友校帳號登入」後選擇你的學校。
      </p>
      <p v-else-if="wantsEduAccount" class="school-hint">
        學生優先購買期間須使用學校帳號（Email 結尾為 edu.tw）登入。建中同學請用建中帳號，友校同學請選「使用友校帳號登入」，其他學校同學請選「使用其他 Google 帳號登入」並選擇學校帳號。
        無法使用學校帳號的話，也可以用一般帳號登入，在票券頁填寫學生切結後購買。
      </p>

      <div class="sign-in-options">
        <template v-for="option in SIGN_IN_OPTIONS" :key="option.mode">
          <button
            type="button"
            class="google-btn"
            :class="{ recommended: isRecommended(option.mode) }"
            :disabled="!!loadingMode"
            :aria-expanded="option.mode === 'friend' ? friendPickerOpen : undefined"
            :aria-controls="option.mode === 'friend' ? 'friend-school-list' : undefined"
            @click="option.mode === 'friend' ? (friendPickerOpen = !friendPickerOpen) : signIn(option.mode)"
          >
            <span v-if="loadingMode === option.mode && option.mode !== 'friend'" class="google-spinner" />
            <svg v-else class="google-icon" viewBox="0 0 48 48" aria-hidden="true">
              <path
                d="M45.12 24.5c0-1.56-.14-3.06-.4-4.5H24v8.51h11.84c-.51 2.75-2.06 5.08-4.39 6.64v5.52h7.11c4.16-3.83 6.56-9.47 6.56-16.17z"
                fill="#4285F4"
              />
              <path
                d="M24 46c5.94 0 10.92-1.97 14.56-5.33l-7.11-5.52c-1.97 1.32-4.49 2.1-7.45 2.1-5.73 0-10.58-3.87-12.31-9.07H4.34v5.7C7.96 41.07 15.4 46 24 46z"
                fill="#34A853"
              />
              <path
                d="M11.69 28.18C11.25 26.86 11 25.45 11 24s.25-2.86.69-4.18v-5.7H4.34C2.85 17.09 2 20.45 2 24c0 3.55.85 6.91 2.34 9.88l7.35-5.7z"
                fill="#FBBC05"
              />
              <path
                d="M24 10.75c3.23 0 6.13 1.11 8.41 3.29l6.31-6.31C34.91 4.18 29.93 2 24 2 15.4 2 7.96 6.93 4.34 14.12l7.35 5.7c1.73-5.2 6.58-9.07 12.31-9.07z"
                fill="#EA4335"
              />
            </svg>

            <span class="btn-text">
              <strong>{{ option.title }}</strong>
              <small>{{ option.hint }}</small>
            </span>

            <svg
              v-if="option.mode === 'friend'"
              class="expand-icon"
              :class="{ open: friendPickerOpen }"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" />
            </svg>
          </button>

          <div
            v-if="option.mode === 'friend' && friendPickerOpen"
            id="friend-school-list"
            class="friend-schools"
            role="group"
            aria-label="選擇你的學校"
          >
            <button
              v-for="school in FRIEND_SCHOOLS"
              :key="school"
              type="button"
              class="friend-school-btn"
              :disabled="!!loadingMode"
              @click="CODE_LOGIN_SCHOOLS.includes(school) ? openCodeLogin(school) : signIn('friend', school)"
            >
              <span v-if="loadingSchool === school" class="google-spinner small" />
              <span class="btn-text">
                <strong>{{ school }}</strong>
                <small>@{{ FRIEND_SCHOOL_DOMAINS[school] }}</small>
                <small v-if="CODE_LOGIN_SCHOOLS.includes(school)" class="code-badge">用學校信箱驗證碼登入</small>
              </span>
            </button>
          </div>
        </template>
      </div>

      <div ref="codeLoginBox" class="code-login">
        <button
          type="button"
          class="code-toggle"
          :aria-expanded="codePanelOpen"
          aria-controls="code-login-panel"
          @click="codePanelOpen = !codePanelOpen"
        >
          學校帳號無法用 Google 登入？改用學校信箱收驗證碼
        </button>

        <form
          v-if="codePanelOpen"
          id="code-login-panel"
          class="code-panel"
          novalidate
          @submit.prevent="codeSentTo ? verifyCode() : sendCode()"
        >
          <p class="code-help">
            <template v-if="codeSchool">{{ codeSchool }}不允許用學校帳號登入外部網站，請輸入學號，我們會寄一組 8 碼驗證碼到你的學校信箱。</template>
            <template v-else>Google 顯示「存取遭到封鎖」或「admin_policy_enforced」時，輸入你的建中或友校學校信箱，我們會寄一組 8 碼驗證碼過去。</template>
            登入後和用 Google 登入學校帳號一樣，可以購買限學校帳號的票種。
          </p>

          <template v-if="codeSchool">
            <label class="code-label" for="code-email">{{ codeSchool }}學校信箱</label>
            <div class="code-email-split">
              <input
                id="code-email"
                ref="codeEmailInput"
                v-model.trim="codeLocal"
                class="code-input"
                type="text"
                autocomplete="username"
                autocapitalize="off"
                spellcheck="false"
                placeholder="學號"
                :disabled="!!codeSentTo || !!codeBusy"
              >
              <span class="code-domain">@{{ FRIEND_SCHOOL_DOMAINS[codeSchool] }}</span>
            </div>
            <button
              v-if="!codeSentTo"
              type="button"
              class="code-link"
              :disabled="!!codeBusy"
              @click="useOtherEmail"
            >
              改填完整 Email
            </button>
          </template>
          <template v-else>
            <label class="code-label" for="code-email">學校信箱</label>
            <input
              id="code-email"
              ref="codeEmailInput"
              v-model.trim="codeEmail"
              class="code-input"
              type="email"
              inputmode="email"
              autocomplete="email"
              autocapitalize="off"
              spellcheck="false"
              :placeholder="`學號@${codeDomain || '學校網域'}`"
              :disabled="!!codeSentTo || !!codeBusy"
            >
          </template>
          <button
            v-if="codeSentTo"
            type="button"
            class="code-link"
            :disabled="!!codeBusy"
            @click="changeEmail"
          >
            信箱打錯了？修改信箱
          </button>
          <small v-if="codeAddressTyped && !codeEmailOk" class="code-error">{{ codeEmailHint }}</small>

          <TurnstileWidget
            v-if="TURNSTILE_SITE_KEY && !codeSentTo"
            ref="turnstile"
            v-model="turnstileToken"
            action="login_code"
          />

          <template v-if="codeSentTo">
            <label class="code-label" for="code-digits">驗證碼</label>
            <input
              id="code-digits"
              ref="codeDigitsInput"
              v-model="codeDigits"
              @input="codeError = ''"
              class="code-input code-digits"
              type="text"
              autocomplete="one-time-code"
              autocapitalize="characters"
              autocorrect="off"
              spellcheck="false"
              maxlength="12"
              placeholder="8 碼英數驗證碼"
              :disabled="!!codeBusy || codeExpired"
            >
            <p class="code-status" :class="{ soon: !codeExpired && expiresIn <= 60, expired: codeExpired }" aria-live="polite">
              <template v-if="codeExpired">{{ codeEndMessage || '驗證碼已過期，請重新寄送' }}</template>
              <template v-else>驗證碼剩 <strong>{{ clock(expiresIn) }}</strong> 有效</template>
            </p>
            <small v-if="codeError" class="code-error" role="alert">{{ codeError }}</small>
            <small v-if="!codeExpired" class="code-sent">
              已寄到 {{ codeSentTo }}。沒收到的話請看垃圾郵件，{{ resendIn > 0 ? `${resendIn} 秒後可以重新寄送` : '或重新寄送' }}。
            </small>
          </template>

          <div class="code-actions">
            <button
              v-if="codeExpired"
              type="button"
              class="code-submit"
              :disabled="!!codeBusy || resendIn > 0"
              @click="resetCode"
            >
              {{ resendIn > 0 ? `${resendIn} 秒後可重新寄送` : '重新寄送驗證碼' }}
            </button>
            <button v-else type="submit" class="code-submit" :disabled="!!codeBusy || !!loadingMode || !canSubmitCode">
              <span v-if="codeBusy" class="google-spinner small" />
              {{ codeSentTo ? '登入' : '寄送驗證碼' }}
            </button>
            <button
              v-if="codeSentTo && !codeExpired"
              type="button"
              class="code-secondary"
              :disabled="!!codeBusy || resendIn > 0"
              @click="resetCode"
            >
              {{ resendIn > 0 ? `重新寄送（${resendIn}）` : '重新寄送' }}
            </button>
          </div>
        </form>
      </div>

      <label class="consent">
        <input v-model="agree" type="checkbox">
        <span>
          我已閱讀並同意
          <router-link to="/terms" target="_blank">使用者條款</router-link>
        </span>
      </label>

      <ul class="login-notes">
        <li>
          早鳥票、一售票限建中在學學生購買，必須以
          <span class="mono">@{{ SCHOOL_ACCOUNT_DOMAIN }}</span> 帳號登入。
        </li>
        <li>{{ FRIEND_SCHOOLS.join('、') }}同學可選「使用友校帳號登入」，以學校帳號登入；標示「限建中及友校在學學生購買」的票種須以建中或友校學校帳號購買。</li>
        <li>部分票種開賣初期為學生優先購買，期間須以學校帳號（Email 結尾為 edu.tw）登入。</li>
        <li>學校不允許用學校帳號登入外部網站的同學（例如{{ CODE_LOGIN_SCHOOLS.join('、') }}），可以用寄到學校信箱的驗證碼登入（限建中及友校）。</li>
        <li>沒有學校帳號，或學校帳號無法完成驗證（例如學校不允許用學校帳號登入外部網站）的學生，可以用一般帳號登入，在票券頁填寫學生切結後購買。</li>
        <li>訂單確認信會寄到你登入的 Google 帳號信箱，之後用同一個帳號登入即可查看訂單。</li>
        <li>建班及友校幹部請使用已開通權限的帳號登入（Google，或建中及友校信箱的驗證碼），登入後即可進入後台。</li>
      </ul>
    </section>
  </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { GoogleAuthProvider, signInWithPopup } from 'firebase/auth'
import { auth } from 'src/boot/firebase'
import TurnstileWidget from 'src/components/TurnstileWidget.vue'
import { TURNSTILE_SITE_KEY } from 'src/config/app'
import {
  FRIEND_SCHOOLS,
  CODE_LOGIN_SCHOOLS,
  FRIEND_SCHOOL_DOMAINS,
  LOGIN_CODE_DOMAINS,
  SCHOOL_ACCOUNT_DOMAIN,
  accountSchoolOf,
  isEduAccount,
  isLoginCodeDomain,
  isLoginCodeEmail,
  isSchoolAccount
} from 'src/data/schools'
import { cleanLoginCode } from 'src/data/loginCode'
import { sendLoginCode, signInWithLoginCode } from 'src/services/loginCodeService'
import { updateStaffProfile } from 'src/services/staffAccountService'
import { useAuthStore } from 'src/stores/auth'
import { useToastStore } from 'src/stores/toast'
import { safeRedirect } from 'src/utils/redirect'

// `friend` opens the list of 友校; each signs in with that school's domain
const SIGN_IN_OPTIONS = [
  { mode: 'school', title: '使用建中帳號登入', hint: `@${SCHOOL_ACCOUNT_DOMAIN}・可購買本校學生票` },
  { mode: 'friend', title: '使用友校帳號登入', hint: FRIEND_SCHOOLS.join('、') },
  { mode: 'any', title: '使用其他 Google 帳號登入', hint: '家長、老師、其他學校與校外人士，或無法使用學校帳號者' }
]

// Google refuses to sign in inside app webviews (disallowed_useragent)
const IN_APP_BROWSERS = [
  ['LINE', /\bLine\//i],
  ['Instagram', /Instagram/i],
  ['Facebook', /FBAN|FBAV|FB_IAB/i],
  ['Threads', /Barcelona/i],
  ['WeChat', /MicroMessenger/i]
]

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const toast = useToastStore()

const agree = ref(false)
const loadingMode = ref('')
// the 友校 being signed in to, while loadingMode is `friend`
const loadingSchool = ref('')

// set by the product page of a 本校學生 ticket, `friend` by a 僅限建中及友校
// ticket, or `edu` by a 學生 ticket
const wantsSchoolAccount = route.query.account === 'school'
const wantsFriendAccount = route.query.account === 'friend'
const wantsEduAccount = route.query.account === 'edu'

const friendPickerOpen = ref(wantsFriendAccount)

function isRecommended(mode) {
  if (mode === 'school') return wantsSchoolAccount || wantsFriendAccount
  return mode === 'friend' && wantsFriendAccount
}

const userAgent = navigator.userAgent
const inAppBrowser = IN_APP_BROWSERS.find(([, pattern]) => pattern.test(userAgent))?.[0] || ''

// LINE opens links with openExternalBrowser=1 in the phone's browser, and
// Android can hand the page to Chrome; elsewhere the buyer copies the link
function getExternalUrl() {
  if (!inAppBrowser) return ''

  const url = new URL(window.location.href)

  if (inAppBrowser === 'LINE') {
    url.searchParams.set('openExternalBrowser', '1')
    return url.toString()
  }

  if (/Android/i.test(userAgent)) {
    return `intent://${url.host}${url.pathname}${url.search}#Intent;scheme=https;package=com.android.chrome;end`
  }

  return ''
}

const externalUrl = getExternalUrl()

async function copyLink() {
  try {
    await navigator.clipboard.writeText(window.location.href)
    toast.show('已複製連結，請貼到 Safari 或 Chrome 開啟')
  } catch {
    toast.show('無法自動複製，請手動複製網址列的連結')
  }
}

async function afterLogin(user, mode, school) {
  // loads the profile of the account just signed in; an invited staff
  // member's account is activated there (stores/auth.js)
  await authStore.refresh()

  const isStaff = authStore.isManager

  if (isStaff) {
    try {
      await updateStaffProfile(user)
    } catch (error) {
      console.error('Staff profile update error:', error)
    }
  }

  if (authStore.inviteError?.code === 'permission-denied') {
    toast.show('幹部帳號授權資料無法驗證，請聯繫舞會總副召')
  } else if (mode === 'school' && !isSchoolAccount(user.email)) {
    toast.show(`${user.email} 不是 @${SCHOOL_ACCOUNT_DOMAIN} 帳號，無法購買本校學生票`)
  } else if (mode === 'friend' && accountSchoolOf(user.email) !== school) {
    toast.show(`${user.email} 不是${school}帳號（@${FRIEND_SCHOOL_DOMAINS[school]}）`)
  } else if (wantsFriendAccount && !accountSchoolOf(user.email)) {
    toast.show(`${user.email} 不是建中或友校帳號，無法購買限建中及友校學生的票種`)
  } else if (wantsEduAccount && !isEduAccount(user.email)) {
    toast.show(`${user.email} 不是學校帳號（edu.tw），學生優先購買期間須在票券頁填寫學生切結才能購買`)
  } else {
    toast.show(isStaff ? '登入成功，歡迎回來' : '登入成功')
  }

  await router.replace(safeRedirect(route.query.redirect, isStaff ? '/admin' : '/'))
}

// `school` is the 友校 chosen for the `friend` mode
async function signIn(mode, school = '') {
  if (loadingMode.value) return

  if (!agree.value) {
    toast.show('請先閱讀並同意使用者條款')
    return
  }

  const provider = new GoogleAuthProvider()
  const hd =
    mode === 'school' ? SCHOOL_ACCOUNT_DOMAIN : mode === 'friend' ? FRIEND_SCHOOL_DOMAINS[school] : ''

  // hd only narrows Google's account list; createOrder checks the domain again
  provider.setCustomParameters(hd ? { prompt: 'select_account', hd } : { prompt: 'select_account' })

  loadingMode.value = mode
  loadingSchool.value = school

  try {
    const { user } = await signInWithPopup(auth, provider)
    await afterLogin(user, mode, school)
  } catch (error) {
    console.error('Google Auth error:', error)

    if (error.code === 'auth/popup-closed-by-user' && mode === 'friend') {
      // a school that blocks Google sign-in shows its error in the popup,
      // which the student then closes: that looks the same as cancelling,
      // so the code sign-in is pointed to, not opened
      pointCodeLoginAt(FRIEND_SCHOOL_DOMAINS[school])
      toast.show('Google 登入已取消；如果 Google 顯示「存取遭到封鎖」，可以改用下方的學校信箱驗證碼登入', 6000)
    } else if (error.code === 'auth/popup-closed-by-user') {
      toast.show('Google 登入已取消')
    } else if (error.code === 'auth/popup-blocked') {
      toast.show('彈出視窗被阻擋，請允許彈出視窗後重試')
    } else if (error.code === 'auth/account-exists-with-different-credential') {
      toast.show('此帳號已使用學校信箱驗證碼登入過，請改用驗證碼登入')
      openCodeLogin()
    } else if (error.code !== 'auth/cancelled-popup-request') {
      toast.show('Google 登入失敗，請重試')
    }
  } finally {
    loadingMode.value = ''
    loadingSchool.value = ''
  }
}

// ---------- 學校信箱驗證碼登入 (src/services/loginCodeService.js) ----------

const RESEND_SECONDS = 30

const codePanelOpen = ref(false)
const codeEmail = ref('')
// the 友校 of CODE_LOGIN_SCHOOLS picked on the list: the student types only
// the part before the school's domain
const codeSchool = ref('')
const codeLocal = ref('')
const codeLoginBox = ref(null)
const codeEmailInput = ref(null)
const codeDigits = ref('')
// the address the code was mailed to, '' before sending
const codeSentTo = ref('')
// the request the code belongs to (sendLoginCode): sent back with the code,
// which nobody else can then try or replace
const codeRequestId = ref('')
const codeBusy = ref('')
// the inline message of the last failed sign-in with the code
const codeError = ref('')
// why the code ended before its time (too many wrong tries), '' if it expired
const codeEndMessage = ref('')
// when the code was sent and stops working (ms, by this browser's clock),
// and a clock ticking each second while one is out
const codeSentAt = ref(0)
const codeExpiresAt = ref(0)
const nowMs = ref(Date.now())
const turnstile = ref(null)
const turnstileToken = ref('')
const codeDigitsInput = ref(null)
let clockTimer = null

const expiresIn = computed(() => Math.max(0, Math.ceil((codeExpiresAt.value - nowMs.value) / 1000)))
const codeExpired = computed(() => !!codeSentTo.value && expiresIn.value <= 0)
const resendIn = computed(() =>
  Math.max(0, Math.ceil((codeSentAt.value + RESEND_SECONDS * 1000 - nowMs.value) / 1000))
)
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

const codeAddress = computed(() =>
  (codeSchool.value
    ? `${codeLocal.value.replace(/@.*$/, '')}@${FRIEND_SCHOOL_DOMAINS[codeSchool.value]}`
    : codeEmail.value
  ).trim().toLowerCase()
)
const codeAddressTyped = computed(() => (codeSchool.value ? codeLocal.value : codeEmail.value).trim() !== '')
const codeEmailOk = computed(() => codeAddressTyped.value && isLoginCodeEmail(codeAddress.value))
// why the address typed cannot get a code: its domain, or the part before it
const codeEmailHint = computed(() =>
  isLoginCodeDomain(codeAddress.value)
    ? '信箱格式不正確；@ 前面只能有英文字母、數字和 . _ -'
    : `只限 ${LOGIN_CODE_DOMAINS.map((domain) => `@${domain}`).join('、')} 的學校信箱`
)
const canSubmitCode = computed(() =>
  codeSentTo.value
    ? !!cleanLoginCode(codeDigits.value)
    : codeEmailOk.value && (!TURNSTILE_SITE_KEY || !!turnstileToken.value)
)

// the school picked for a Google sign-in, shown in the email placeholder
const codeDomain = ref('')

// The school of a Google sign-in that may have been blocked: its domain goes
// in the email placeholder, and a 友校 picked before no longer fills in its
// own domain
function pointCodeLoginAt(domain) {
  codeDomain.value = domain
  if (!codeSentTo.value && FRIEND_SCHOOL_DOMAINS[codeSchool.value] !== domain) codeSchool.value = ''
}

// `school`: a 友校 of CODE_LOGIN_SCHOOLS, whose students sign in only here
// and type just their 學號; without one the whole address is typed
async function openCodeLogin(school = '') {
  codePanelOpen.value = true
  if (!codeSentTo.value) codeSchool.value = school
  await nextTick()
  codeLoginBox.value?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  if (!codeSentTo.value) codeEmailInput.value?.focus({ preventScroll: true })
}

function useOtherEmail() {
  if (codeLocal.value && !codeEmail.value) codeEmail.value = codeAddress.value
  codeSchool.value = ''
}

function startClock() {
  clearInterval(clockTimer)
  nowMs.value = Date.now()
  clockTimer = setInterval(() => {
    nowMs.value = Date.now()
    if (codeExpired.value && resendIn.value <= 0) clearInterval(clockTimer)
  }, 1000)
}

onBeforeUnmount(() => clearInterval(clockTimer))

function codeErrorMessage(error, fallback) {
  // the functions' messages are written for the student
  return error?.code?.startsWith('functions/') && error.message && error.code !== 'functions/internal'
    ? error.message
    : fallback
}

async function sendCode() {
  if (codeBusy.value || !canSubmitCode.value) return
  if (!agree.value) {
    toast.show('請先閱讀並同意使用者條款')
    return
  }

  codeBusy.value = 'send'
  const email = codeAddress.value
  try {
    const { expiresInMinutes, requestId } = await sendLoginCode(email, turnstileToken.value)
    codeRequestId.value = requestId || ''
    codeSentAt.value = Date.now()
    codeExpiresAt.value = codeSentAt.value + (expiresInMinutes || 10) * 60_000
    codeSentTo.value = email
    codeDigits.value = ''
    codeError.value = ''
    codeEndMessage.value = ''
    startClock()
    toast.show('驗證碼已寄出，請到學校信箱查看')
    await nextTick()
    codeDigitsInput.value?.focus()
  } catch (error) {
    console.error('Login code send error:', error)
    toast.show(codeErrorMessage(error, '驗證碼寄送失敗，請稍後再試'))
  } finally {
    codeBusy.value = ''
    // Turnstile tokens are single-use
    turnstile.value?.reset()
  }
}

async function verifyCode() {
  if (codeBusy.value || !canSubmitCode.value) return
  if (!agree.value) {
    toast.show('請先閱讀並同意使用者條款')
    return
  }

  codeBusy.value = 'verify'
  codeError.value = ''
  try {
    const user = await signInWithLoginCode(
      codeSentTo.value,
      cleanLoginCode(codeDigits.value),
      codeRequestId.value
    )
    clearInterval(clockTimer)
    await afterLogin(user, 'code', '')
  } catch (error) {
    console.error('Login code verify error:', error)
    const message = codeErrorMessage(error, '登入失敗，請重試')
    // a code that can no longer be tried ends at once, as if it expired
    if (error?.details?.codeEnded) {
      codeExpiresAt.value = 0
      codeEndMessage.value = message
      codeDigits.value = ''
    } else codeError.value = message
    nowMs.value = Date.now()
    toast.show(message)
  } finally {
    codeBusy.value = ''
  }
}

// back to sending: the address stays, a new Turnstile check is needed
function resetCode() {
  codeSentTo.value = ''
  codeRequestId.value = ''
  codeDigits.value = ''
  codeError.value = ''
}

// A mistyped address: back to sending with the address ready to fix, at
// once (the wait between codes is per address, so another one may be sent
// right away; the code sent before simply goes unused)
async function changeEmail() {
  resetCode()
  await nextTick()
  codeEmailInput.value?.focus()
  codeEmailInput.value?.select()
}
</script>

<style scoped>
@import 'src/css/loginpage.scss';
</style>
