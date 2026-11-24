<template>
  <div class="static-page">
    <article class="content-card">
      <p class="eyebrow">CK Tickets · About</p>
      <h1>關於建中舞會購票系統</h1>
      <p>此系統由建中班聯會維運，提供建中舞會門票的線上購票服務</p>
      <p>若有任何問題（個資保護、購票確認等）或改進建議，歡迎寄信至班聯會信箱或資訊股信箱</p>
      <p>如有友校有意願使用此系統，歡迎與開發者聯繫</p>

      <section class="contact-section">
        <h2>需要協助嗎？</h2>
        <ul>
          <li>開發者孫逢邦：<a class="mono" href="mailto:chris20090731@gmail.com">chris20090731@gmail.com</a></li>
          <li>建國中學班聯會：<a class="mono" href="mailto:ckhssc@gl.ck.tp.edu.tw">ckhssc@gl.ck.tp.edu.tw</a></li>
          <li>建中班聯資訊股：<a class="mono" href="mailto:ckscitdivision@gmail.com">ckscitdivision@gmail.com</a></li>
        </ul>
      </section>

      <section class="team-section">
        <h2>開發團隊</h2>
        <div class="team-member">
          <p class="member-name">孫逢邦 Chris Sun</p>
          <ul>
            <li>建中班聯會 79-2 班代大會副議長</li>
            <li>建中班聯會 80-1 班聯會主席</li>
            <li>建中班聯會 80-2 班代大會議長</li>
          </ul>
        </div>
        <div class="team-member">
          <p class="member-name">陳柏東 Dong Chen</p>
          <ul>
            <li>建中班聯會 80-2 資訊股執行</li>
            <li>建中班聯會 81-1 資訊股股長</li>
          </ul>
        </div>
        <div class="team-member">
          <p class="member-name">唐盛鈞 Jim Tang</p>
          <ul>
            <li>建中班聯會 80-1 資訊股股長</li>
            <li>建中班聯會 80-2 資訊股執行</li>
            <li>建中班聯會 81-1 資訊股執行</li>
          </ul>
        </div>
      </section>

      <section class="acknowledgements team-section">
        <h2>特別感謝</h2>
        <div class="team-member">
          <p class="member-name">鄧又嘉</p>
          <ul>
            <li>建中班聯會 79-2 選舉委員會主任委員</li>
            <li>建中班聯會 80-1 評議委員會副主任委員</li>
            <li>建中班聯會 80-2 評議委員會副主任委員</li>
            <li>建中班聯會 81-1 評議委員會副主任委員</li>
          </ul>
        </div>
      </section>

      <!-- 未來幫忙維護的學弟把自己名字放在這裡 -->
      <section class="team-section maintainers">
        <h2>歷屆維護者名單</h2>
        <ul>
          <li><span class="cohort">CKSC 80</span>孫逢邦 Chris Sun</li>
          <li><span class="cohort">CKSC 80</span>唐盛鈞 Jim Tang</li>
          <li><span class="cohort">CKSC 81</span>陳柏東 Dong Chen</li>
        </ul>
      </section>

      <div class="actions">
        <button type="button" class="primary-button" @click="openSurvey">分享使用心得</button>
        <a href="https://www.instagram.com/cksc.81st/" target="_blank" rel="noopener" class="ghost-button">
          <svg class="ig-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <rect x="2.5" y="2.5" width="19" height="19" rx="5" stroke="currentColor" stroke-width="1.6"/>
            <circle cx="12" cy="12" r="4.4" stroke="currentColor" stroke-width="1.6"/>
            <circle cx="17.4" cy="6.6" r="1.1" fill="currentColor"/>
          </svg>
          追蹤班聯會 IG
        </a>
        <a href="https://www.instagram.com/ck_party_night/" target="_blank" rel="noopener" class="ghost-button">
          <svg class="ig-icon" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
            <rect x="2.5" y="2.5" width="19" height="19" rx="5" stroke="currentColor" stroke-width="1.6"/>
            <circle cx="12" cy="12" r="4.4" stroke="currentColor" stroke-width="1.6"/>
            <circle cx="17.4" cy="6.6" r="1.1" fill="currentColor"/>
          </svg>
          追蹤舞會 IG
        </a>
      </div>
    </article>
  </div>
</template>

<script setup>
import { useRouter } from 'vue-router'

const router = useRouter()

function openSurvey() {
  window.open(router.resolve({ name: 'survey' }).href, '_blank')
}
</script>

<style scoped>
@import 'src/css/aboutpage.scss';
</style>