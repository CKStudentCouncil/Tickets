<template>
  <div
    v-if="auth.loading"
    class="state-screen"
  >
    <p>載入中...</p>
  </div>

  <div
    v-else-if="!canAccessAdmin"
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

    <div class="page-heading">
      <p class="eyebrow">後台管理</p>
      <h1>{{ canManageOrders ? '後台管理' : '通知管理' }}</h1>
      <nav class="heading-actions" aria-label="後台功能">
        <router-link :to="{ name: 'admin-scan' }" class="btn heading-link">掃描票券 QR Code</router-link>
        <router-link :to="{ name: 'admin-scan-desk' }" class="btn-outline heading-link">電腦接收手機掃描</router-link>
        <button type="button" class="btn-outline heading-link" @click="openNotifyModal">寄送通知</button>
        <router-link v-if="canPurge" :to="{ name: 'super-admin-analytics' }" class="btn-outline heading-link">銷售報表</router-link>
        <router-link v-if="canCancel" :to="{ name: 'admin-cancel' }" class="btn-outline heading-link">違規、取消與退款</router-link>
      </nav>
      <p v-if="pendingJob" class="notify-status" role="status">{{ notificationProgress }}</p>
      <p v-if="notificationError" class="notify-status error" role="alert">{{ notificationError }}</p>
    </div>

    <template v-if="canManageOrders">
      <section class="overview" aria-labelledby="overview-title">
        <h2 id="overview-title" class="sr-only">所選篩選條件的總覽</h2>
        <div class="stats-row">
          <div class="stat"><div>訂單數</div><div class="num">{{ statText(summary?.orderCount) }}</div></div>
          <div class="stat"><div>應收金額</div><div class="num">{{ moneyText(summary?.bookedAmount) }}</div></div>
          <div class="stat"><div>已收款</div><div class="num">{{ moneyText(summary?.paidAmount) }}</div></div>
          <div class="stat"><div>已領票</div><div class="num">{{ statText(summary?.deliveredOrderCount) }}</div></div>
        </div>
        <button type="button" class="btn export-btn" :disabled="exporting" @click="exportToExcel">
          {{ exporting ? '匯出中…' : '匯出 Excel' }}
        </button>
      </section>
      <p v-if="summaryError" class="summary-error" role="alert">
        {{ summaryError }} <button type="button" class="btn-sm" @click="refreshSummary">重試</button>
      </p>

      <div class="tabs status-tabs" role="group" aria-label="付款與領票狀態">
        <button
          v-for="tab in statusTabs"
          :key="tab.id"
          type="button"
          :class="{ active: activeTab === tab.id, warn: tab.warn && statusCounts?.[tab.id] > 0 }"
          :aria-pressed="activeTab === tab.id"
          @click="setActiveTab(tab.id)"
        >
          {{ tab.label }}<span class="tab-count num" :title="tabCountTitle(tab.id)">{{ tabCountText(tab.id) }}</span>
        </button>
      </div>

      <!-- stays in reach while scrolling, unless the 篩選 panel is open.
           The search and the panel apply on 搜尋 or Enter (useAdminOrders) -->
      <form class="order-toolbar" :class="{ unpinned: filtersOpen }" role="search" @submit.prevent="applySearch">
        <div class="toolbar-row">
          <div class="search-box">
            <Search class="search-icon" :size="17" :stroke-width="1.75" aria-hidden="true" />
            <input
              ref="searchEl"
              v-model="searchInput"
              type="search"
              placeholder="搜尋姓名、電話、Email、訂單編號、票號…"
              aria-label="搜尋訂單"
              aria-keyshortcuts="/"
              enterkeyhint="search"
              @keydown.esc="clearSearch"
            >
            <kbd v-if="!searchInput" class="search-key" aria-hidden="true">/</kbd>
            <button v-else type="button" class="search-clear" aria-label="清除搜尋" @click="clearSearch">
              <X :size="16" :stroke-width="1.75" aria-hidden="true" />
            </button>
          </div>
          <button type="submit" class="search-submit" :class="searchPending ? 'btn' : 'btn-outline'">
            搜尋<span v-if="searchPending" class="sr-only">（有還沒套用的變更）</span>
          </button>
          <button
            type="button"
            class="btn-outline filter-toggle"
            :class="{ active: filtersOpen }"
            :aria-expanded="filtersOpen"
            aria-controls="order-filters"
            @click="filtersOpen = !filtersOpen"
          >
            <SlidersHorizontal :size="16" :stroke-width="1.75" aria-hidden="true" />
            篩選<span v-if="activeFilterCount" class="filter-count num">{{ activeFilterCount }}</span>
          </button>
        </div>
        <div v-show="filtersOpen" id="order-filters">
          <AdminOrderFilters
            :criteria="draft"
            :schools="schools"
            :ticket-types="notifyTicketTypes"
            :ticket-types-error="ticketTypesError"
            @change="setDraft"
          />
          <AdminOrderScript
            v-if="canScript"
            v-model="scriptDraft"
            v-model:enabled="scriptEnabled"
            v-model:language="scriptLanguage"
            :applied="scripting"
            :state="script.state"
            @run="applySearch"
            @stop="script.stop"
            @reset="resetScript"
          />
          <div class="filter-apply">
            <button type="submit" class="search-submit" :class="searchPending ? 'btn' : 'btn-outline'">搜尋</button>
            <span>{{ searchPending ? '有還沒套用的變更，按「搜尋」套用。' : '改了條件後按「搜尋」套用。' }}</span>
          </div>
        </div>
        <div v-if="chips.length || isSearching" class="chip-row">
          <button
            v-for="chip in chips"
            :key="chip.key"
            type="button"
            class="chip"
            :aria-label="`移除篩選：${chip.label}`"
            @click="removeFilter(chip.key)"
          >
            {{ chip.label }}<X :size="13" :stroke-width="2" aria-hidden="true" />
          </button>
          <button type="button" class="chip-clear" @click="clearFilters">清除搜尋與篩選</button>
        </div>
      </form>
    </template>

    <q-dialog v-model="showNotifyModal" :persistent="sendingNotify" aria-labelledby="notify-title">
      <div class="modal notify-modal">
        <h2 id="notify-title">編輯{{ notifyTypeLabel }}</h2>

        <div class="type-select">
          <span class="field-label">通知類型</span>
          <div class="type-options">
            <button
              type="button"
              class="type-option"
              :class="{ active: notifyForm.type === 'payment' }"
              :aria-pressed="notifyForm.type === 'payment'"
              @click="notifyForm.type = 'payment'"
            >
              繳費
            </button>
            <button
              type="button"
              class="type-option"
              :class="{ active: notifyForm.type === 'pickup' }"
              :aria-pressed="notifyForm.type === 'pickup'"
              @click="notifyForm.type = 'pickup'"
            >
              領票
            </button>
            <button
              type="button"
              class="type-option"
              :class="{ active: notifyForm.type === 'both' }"
              :aria-pressed="notifyForm.type === 'both'"
              @click="notifyForm.type = 'both'"
            >
              繳費暨領票
            </button>
            <button
              type="button"
              class="type-option"
              :class="{ active: notifyForm.type === 'custom' }"
              :aria-pressed="notifyForm.type === 'custom'"
              @click="notifyForm.type = 'custom'"
            >
              自訂訊息
            </button>
          </div>
        </div>

        <fieldset class="recipient-filters">
          <legend class="field-label">收件人篩選</legend>

          <div v-if="notifyFilters.complimentary !== 'only'" class="filter-group">
            <span class="field-label">學校（都不勾即全部學校）</span>
            <div class="check-grid">
              <label v-for="school in notifySchools" :key="school" class="check-option">
                <input v-model="notifyFilters.schools" type="checkbox" :value="school">
                <span>{{ school }}</span>
              </label>
            </div>
          </div>

          <div class="filter-group">
            <span class="field-label">票種（都不勾即全部票種，勾選後買過其中一種就會收到）</span>
            <p v-if="ticketTypesError" class="filter-note" role="alert">{{ ticketTypesError }}</p>
            <div v-else class="check-grid">
              <label v-for="ticketType in notifyTicketTypes" :key="ticketType.id" class="check-option">
                <input v-model="notifyFilters.ticketTypeIds" type="checkbox" :value="ticketType.id">
                <span>{{ ticketType.name }}</span>
              </label>
            </div>
          </div>

          <div class="filter-row">
            <label v-if="choosesStatus(notifyForm.type)" class="field">
              <span>繳費狀態</span>
              <select v-model="notifyFilters.paid">
                <option v-for="option in PAID_OPTIONS" :key="option.value" :value="option.value">{{ option.label }}</option>
              </select>
            </label>
            <label v-if="choosesStatus(notifyForm.type)" class="field">
              <span>領票狀態</span>
              <select v-model="notifyFilters.delivered">
                <option v-for="option in DELIVERED_OPTIONS" :key="option.value" :value="option.value">{{ option.label }}</option>
              </select>
            </label>
            <label v-if="choosesComplimentary(notifyForm.type)" class="field">
              <span>公關票</span>
              <select v-model="notifyFilters.complimentary">
                <option v-for="option in COMPLIMENTARY_OPTIONS" :key="option.value" :value="option.value">{{ option.label }}</option>
              </select>
            </label>
          </div>

          <div class="filter-row">
            <label class="field">
              <span>訂購日期起（選填）</span>
              <input v-model="notifyFilters.createdFrom" type="date">
            </label>
            <label class="field">
              <span>訂購日期迄（選填，含當天）</span>
              <input v-model="notifyFilters.createdTo" type="date">
            </label>
          </div>
          <p v-if="!choosesStatus(notifyForm.type)" class="filter-note">{{ notifyTypeLabel }}只會寄給{{ NOTIFY_AUDIENCE[notifyForm.type] }}的訂購者。</p>
          <p v-if="notifyFilterError" class="filter-note" role="alert">{{ notifyFilterError }}</p>
        </fieldset>

        <label v-if="notifyForm.type === 'custom'" class="field">
          <span>主旨</span>
          <input
            v-model="notifyForm.subject"
            type="text"
            placeholder="例如：關於建中舞會的重要通知"
          >
        </label>

        <label v-if="notifyForm.type === 'payment'" class="field">
          <span>繳費時間</span>
          <input
            v-model="notifyForm.paymentTime"
            type="text"
            placeholder="例如：8/15（五）12:00–13:00"
          >
        </label>

        <label v-if="notifyForm.type === 'pickup'" class="field">
          <span>領票時間</span>
          <input
            v-model="notifyForm.pickupTime"
            type="text"
            placeholder="例如：8/20（三）12:00–13:00"
          >
        </label>

        <!-- 繳費暨領票: one time, as one place -->
        <label v-if="notifyForm.type === 'both'" class="field">
          <span>時間（繳費與領票共用）</span>
          <input
            v-model="bothTime"
            type="text"
            placeholder="例如：8/20（三）12:00–13:00"
          >
        </label>

        <label v-if="notifyForm.type !== 'custom'" class="field">
          <span>{{ notifyForm.type === 'both' ? '地點（繳費與領票共用）' : '地點' }}</span>
          <input
            v-model="notifyForm.location"
            type="text"
            placeholder="例如：建中夢紅樓一樓"
          >
        </label>

        <label class="field">
          <span>{{ notifyForm.type === 'custom' ? '訊息內容' : '補充說明（選填）' }}</span>
          <textarea
            v-model="notifyForm.message"
            rows="4"
            :placeholder="notifyForm.type === 'custom' ? '請輸入要寄送給訂購者的訊息內容' : '例如：請出示 QR Code 給工作人員，以完成繳費或領票。'"
          />
        </label>

        <div class="notify-preview">
          <p class="preview-label">預覽內容</p>
          <template v-if="notifyForm.type === 'custom'">
            <p>主旨：<strong>{{ notifyForm.subject || '（尚未填寫）' }}</strong></p>
            <p>內容：{{ notifyForm.message || '（尚未填寫）' }}</p>
          </template>
          <template v-else>
            <p v-if="notifyForm.type === 'payment'">繳費時間：<strong>{{ notifyForm.paymentTime || '（尚未填寫）' }}</strong></p>
            <p v-if="notifyForm.type === 'pickup'">領票時間：<strong>{{ notifyForm.pickupTime || '（尚未填寫）' }}</strong></p>
            <p v-if="notifyForm.type === 'both'">時間：<strong>{{ bothTime || '（尚未填寫）' }}</strong></p>
            <p>地點：<strong>{{ notifyForm.location || '（尚未填寫）' }}</strong></p>
            <p v-if="notifyForm.message">補充說明：{{ notifyForm.message }}</p>
          </template>
          <p class="preview-count">將發送給符合條件的訂購者：{{ notifyRecipientLabel }}（確認前會顯示完整人數）</p>
        </div>

        <div class="notify-actions">
          <p v-if="pendingJob" class="preview-count" role="status">{{ notificationProgress }}</p>
          <p v-if="notificationError" role="alert">{{ notificationError }}</p>
          <button
            v-if="pendingJob"
            type="button"
            class="btn"
            :disabled="sendingNotify"
            @click="pollNotificationStatus"
          >
            {{ sendingNotify ? '處理中…' : '檢查寄送進度' }}
          </button>
          <button v-if="needsNotificationEnqueue(pendingJob)" type="button" class="btn" :disabled="sendingNotify" @click="runNotificationJob(pendingJob)">繼續加入寄送佇列</button>
          <button v-if="canClearNotification(pendingJob)" type="button" class="btn-outline" @click="setPendingJob(null)">清除本機紀錄</button>
          <button
            v-if="!pendingJob"
            type="button"
            class="btn"
            :disabled="!canSendNotify || sendingNotify"
            @click="confirmSendNotify"
          >
            {{ sendingNotify ? '發送中...' : '確認發送' }}
          </button>
          <button
            type="button"
            class="btn-outline"
            :disabled="sendingNotify"
            @click="closeNotifyModal"
          >
            取消
          </button>
        </div>
      </div>
    </q-dialog>

    <BuyerMessageDialog v-model="messageOpen" :order="messageOrder" />

    <section v-if="canManageOrders" class="orders-section" aria-labelledby="orders-heading">
      <div class="list-head">
        <h2 id="orders-heading">{{ heading }}</h2>
        <p class="list-meta" role="status">{{ listStatus }}</p>
        <button
          v-if="localMode"
          type="button"
          class="btn-sm reload"
          :disabled="loading"
          @click="fetchOrders({ reload: true })"
        >
          重新讀取
        </button>
        <div class="pager">
          <button type="button" class="btn-sm" :disabled="loading || pageNumber === 1" aria-label="上一頁" @click="previousPage">
            <ChevronLeft :size="16" :stroke-width="1.75" aria-hidden="true" />
          </button>
          <span class="num">{{ pageLabel }}</span>
          <button type="button" class="btn-sm" :disabled="loading || !hasNext" aria-label="下一頁" @click="nextPage">
            <ChevronRight :size="16" :stroke-width="1.75" aria-hidden="true" />
          </button>
        </div>
      </div>
      <p v-if="loadError" class="load-error" role="alert">
        {{ loadError }} <button type="button" class="btn-sm" @click="fetchOrders({ reload: true })">重試</button>
      </p>
      <p v-if="exactOrderId" class="exact-hit">
        <span>這是訂單編號，目前的篩選裡沒有這筆。</span>
        <button type="button" class="btn-sm" :disabled="lookingUpOrder" @click="lookupExactOrder">
          {{ lookingUpOrder ? '查找中…' : `直接開啟 ${exactOrderId}` }}
        </button>
        <span v-if="lookupError" role="alert">{{ lookupError }}</span>
      </p>

      <div v-if="selectableOrders.length" class="list-bar">
        <label class="select-all">
          <input
            type="checkbox"
            :checked="allSelected"
            :indeterminate.prop="selectedOrders.length > 0 && !allSelected"
            @change="toggleSelectAll"
          >
          <span>全選本頁可取消的 <span class="num">{{ selectableOrders.length }}</span> 筆</span>
        </label>
      </div>

      <div class="order-list">
        <AdminOrderRow
          v-for="order in currentOrders"
          :key="order.id"
          :order="order"
          :query="searchQuery"
          :note="scripting ? script.noteOf(order) : ''"
          :select-column="selectableOrders.length > 0"
          :selectable="canCancel && !cancelBlockOf(order)"
          :selected="selectedIds.has(order.id)"
          :cancellable="canCancel && !cancelBlockOf(order)"
          :deletable="isDeletable(order)"
          :payment-pending="pendingPaymentIds.has(order.id)"
          :resending="resendingIds.has(order.id)"
          @toggle-select="toggleSelected(order.id)"
          @set-paid="(paid) => updatePaymentStatus(order.id, paid)"
          @open="viewOrderDetail(order.id)"
          @resend="resendEmail(order)"
          @message="openMessage(order)"
          @cancel="openCancel([order])"
          @delete="confirmDelete(order)"
        />
      </div>
      <p v-if="!loading && !loadError && !fromCache && currentOrders.length === 0" class="empty">
        沒有符合條件的訂單
        <button v-if="chips.length || isSearching" type="button" class="btn-sm" @click="clearFilters">清除搜尋與篩選</button>
      </p>

      <div v-if="currentOrders.length && (pageNumber > 1 || hasNext)" class="list-bar bottom">
        <div class="pager">
          <button type="button" class="btn-sm" :disabled="loading || pageNumber === 1" aria-label="上一頁" @click="turnPage(-1)">
            <ChevronLeft :size="16" :stroke-width="1.75" aria-hidden="true" />
          </button>
          <span class="num">{{ pageLabel }}</span>
          <button type="button" class="btn-sm" :disabled="loading || !hasNext" aria-label="下一頁" @click="turnPage(1)">
            <ChevronRight :size="16" :stroke-width="1.75" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div v-if="selectedOrders.length" class="selection-bar" role="region" aria-label="已選取的訂單">
        <span>已選 <strong class="num">{{ selectedOrders.length }}</strong> 筆・NT$ <span class="num">{{ selectedTotal.toLocaleString() }}</span></span>
        <button type="button" class="btn-outline danger" @click="openCancel(selectedOrders)">取消所選訂單</button>
        <button type="button" class="btn-outline" @click="clearSelection">清除選取</button>
      </div>
    </section>

    <details v-if="canManageOrders || canPurge" class="tools" :open="toolsOpen" @toggle="toolsOpen = $event.target.open">
      <summary><ChevronDown class="summary-icon" :size="16" :stroke-width="2" aria-hidden="true" />其他工具與統計</summary>

      <div v-if="canManageOrders" class="panel">
        <h2>本頁票券數量（<span class="num">{{ currentStats.ticketCount }}</span> 張）</h2>
        <ul v-if="Object.keys(currentStats.productCounts).length" class="product-stats">
          <li v-for="(total, name) in currentStats.productCounts" :key="name">
            <span>{{ name }}</span>
            <span class="num">總數量：{{ total }}</span>
          </li>
        </ul>
        <p v-else class="empty">尚無統計資料</p>
      </div>

      <div v-if="canManageOrders && deliveredOnly && Object.keys(deliveryStats).length > 0" class="panel">
        <h2>本頁領票人員統計</h2>
        <div class="personnel-grid">
          <div v-for="(stats, personnel) in deliveryStats" :key="personnel" class="personnel-card">
            <p class="personnel-name">{{ personnel }}</p>
            <p class="personnel-stat">訂單數：<span class="num">{{ stats.count }}</span></p>
            <p class="personnel-stat total">金額：<span class="num">NT$ {{ stats.totalAmount }}</span></p>
          </div>
        </div>
      </div>

      <section
        v-if="canPurge"
        class="panel danger-zone"
        aria-labelledby="test-orders-title"
      >
        <div class="notify-header">
          <div>
            <p class="danger-eyebrow">Danger zone</p>
            <h2 id="test-orders-title">刪除所有測試票訂單</h2>
            <p class="panel-copy">
              開賣前試完購票、繳費與領票流程後使用；刪除只含測試票的訂單，已付款、已領票與已取消的都會刪除，票會退回庫存與購買額度；同時含一般票的訂單不會刪除
            </p>
          </div>
          <button
            type="button"
            class="btn-outline danger"
            :disabled="testOrdersStep !== ''"
            @click="confirmDeleteTestOrders"
          >
            {{ TEST_ORDERS_STEP_LABELS[testOrdersStep] }}
          </button>
        </div>
      </section>

      <section
        v-if="canPurge"
        class="panel danger-zone"
        aria-labelledby="purge-title"
      >
        <div class="notify-header">
          <div>
            <p class="danger-eyebrow">Danger zone</p>
            <h2 id="purge-title">清除所有訂單</h2>
            <p class="panel-copy">
              活動結束、準備新一年度時使用；系統會先下載 Excel 完整備份（訂單、問卷、舞會滿意度調查、報帳與學弟賣票），再把訂單封存到 Firestore 的 salesArchives（銷售報表的歷年比較），兩者都成功後才刪除訂單、退回庫存與購買額度，並寫入系統紀錄；問卷、報帳與學弟賣票資料只備份，不會刪除
            </p>
          </div>
          <button type="button" class="btn-outline danger" @click="openPurge">清除所有訂單…</button>
        </div>
        <p v-if="unfinishedPurge" class="purge-unfinished" role="status">
          有一次清除尚未完成：已刪除 <span class="num">{{ unfinishedPurge.deletedCount || 0 }} / {{ unfinishedPurge.total }}</span> 筆
          <button type="button" class="btn-sm" @click="openResume">查看並繼續</button>
        </p>
      </section>
    </details>

    <CancelOrderDialog v-if="canCancel" v-model="cancelOpen" :orders="cancelTargets" @cancelled="onCancelled" />

    <q-dialog
      v-if="canPurge"
      v-model="purgeOpen"
      :persistent="purgeBusy"
      aria-labelledby="purge-dialog-title"
      @hide="closePurge"
    >
      <div class="modal notify-modal purge-modal">
        <p class="danger-eyebrow">Danger zone</p>
        <h2 id="purge-dialog-title">{{ purgeResuming ? '繼續清除訂單' : '清除所有訂單' }}</h2>

        <template v-if="purgePhase === 'confirm'">
          <p v-if="purgeResuming" class="purge-warning">
            這次清除已封存 <strong class="num">{{ purgeRun?.archivedCount || 0 }}</strong> 筆、刪除 <strong class="num">{{ purgeRun?.deletedCount || 0 }} / {{ purgeRun?.total }}</strong> 筆；繼續後會刪除其餘已備份的訂單
          </p>
          <p v-else class="purge-warning">
            將刪除目前全部
            <strong class="num">{{ orderCount ?? '…' }}</strong>
            筆訂單與購買者資料，刪除後無法在後台復原
          </p>
          <p v-if="!purgeResuming && orderCountError" class="purge-error" role="alert">{{ orderCountError }}</p>
          <ol class="purge-steps">
            <li>下載 Excel 完整備份：訂單的所有欄位，以及問卷、舞會滿意度調查、報帳（含發票連結）與學弟賣票資料</li>
            <li>封存到 Firestore 的 salesArchives，保留年度摘要與原始訂單</li>
            <li>以上都成功後才刪除訂單，並退回庫存與每人購買額度</li>
            <li>把這次清除寫入 systemLogs</li>
          </ol>
          <p class="panel-copy">只會刪除備份中的訂單；開始後才送出的新訂單會保留；問卷、報帳與學弟賣票資料只備份，不會刪除</p>
          <label class="field purge-confirm">
            <span>請輸入 <code>{{ PURGE_CONFIRM_PHRASE }}</code> 確認</span>
            <input
              v-model="purgeTyped"
              type="text"
              autocomplete="off"
              autocapitalize="characters"
              autocorrect="off"
              spellcheck="false"
              @keydown.enter="startPurge"
            >
          </label>
          <p v-if="purgeError" class="purge-error" role="alert">{{ purgeError }}</p>
          <div class="notify-actions">
            <button
              type="button"
              class="btn danger-btn"
              :disabled="!purgePhraseMatches"
              @click="startPurge"
            >
              {{ purgeResuming ? '繼續清除' : '備份並清除' }}
            </button>
            <button type="button" class="btn-outline" @click="closePurge">取消</button>
          </div>
        </template>

        <template v-else>
          <ol class="purge-progress">
            <li
              v-for="stage in purgeStages"
              :key="stage.key"
              class="purge-stage"
              :class="stage.status"
            >
              <span class="stage-icon" aria-hidden="true">
                <CircleCheck v-if="stage.status === 'done'" :size="18" :stroke-width="1.75" />
                <CircleX v-else-if="stage.status === 'failed'" :size="18" :stroke-width="1.75" />
                <LoaderCircle v-else-if="stage.status === 'running'" class="spin" :size="18" :stroke-width="1.75" />
                <Circle v-else :size="18" :stroke-width="1.75" />
              </span>
              <div class="stage-body">
                <p class="stage-label">
                  {{ stage.label }}
                  <span class="sr-only">（{{ STAGE_STATUS[stage.status] }}）</span>
                </p>
                <p v-if="stage.detail" class="stage-detail num">{{ stage.detail }}</p>
                <div
                  v-if="stage.progress !== null"
                  class="stage-track"
                  role="progressbar"
                  aria-valuemin="0"
                  aria-valuemax="100"
                  :aria-valuenow="Math.round(stage.progress * 100)"
                  :aria-label="stage.label"
                >
                  <div class="stage-fill" :style="{ width: `${stage.progress * 100}%` }" />
                </div>
              </div>
            </li>
          </ol>

          <div v-if="purgePhase === 'done'" class="purge-result" role="status">
            <p>
              已清除 <strong class="num">{{ purgeRun?.deletedCount || 0 }}</strong> 筆訂單，封存於
              <span class="mono">salesArchives/{{ (purgeRun?.years || []).join('、') }}</span>
            </p>
            <p v-if="purgeRun?.missingCount">另有 <span class="num">{{ purgeRun.missingCount }}</span> 筆在清除前已被刪除，未列入封存</p>
            <p v-if="purgeRemaining">目前還有 <span class="num">{{ purgeRemaining }}</span> 筆在備份之後才送出的訂單，沒有被清除</p>
            <router-link :to="{ name: 'super-admin-analytics' }" class="purge-link">前往銷售報表查看歷年比較</router-link>
            <router-link :to="{ name: 'super-admin-history' }" class="purge-link">前往歷年資料，日後隨時下載這一年的資料</router-link>
          </div>
          <p v-if="purgeError" class="purge-error" role="alert">{{ purgeError }}</p>

          <div class="notify-actions">
            <button
              v-if="purgePhase === 'failed' || purgeWaiting"
              type="button"
              class="btn danger-btn"
              :disabled="purgeBusy"
              @click="retryPurge"
            >
              {{ purgeRun ? '繼續清除' : '重新開始' }}
            </button>
            <button type="button" class="btn-outline" :disabled="purgeBusy" @click="closePurge">
              {{ purgePhase === 'done' ? '完成' : '關閉' }}
            </button>
          </div>
        </template>
      </div>
    </q-dialog>
  </div>
</template>

<script setup>
import { askConfirm } from 'src/stores/confirm'
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  ChevronDown, ChevronLeft, ChevronRight, Circle, CircleCheck, CircleX, LoaderCircle, Search, SlidersHorizontal, X
} from 'lucide-vue-next'
import { useAuthStore } from 'src/stores/auth'
import { useToastStore } from 'src/stores/toast'
import { useAdminOrders } from 'src/composables/useAdminOrders'
import { useNotificationJob } from 'src/composables/useNotificationJob'
import { useOrderPurge } from 'src/composables/useOrderPurge'
import { fetchCancelledOrder, fetchOrder } from 'src/services/orderService'
import { deleteTestOrders, previewTestOrders, resendOrderEmail } from 'src/services/orderAdminService'
import { needsNotificationEnqueue, canClearNotification } from 'src/utils/notificationProgress'
import {
  COMPLIMENTARY_OPTIONS, DELIVERED_OPTIONS, NOTIFY_AUDIENCE, PAID_OPTIONS,
  choosesComplimentary, choosesStatus, createRecipientFilters, describeRecipients,
  recipientFilterError, recipientFilterPayload
} from 'src/utils/notificationFilters'
import { cancelBlockOf } from 'src/utils/cancellations'
import { filterChips } from 'src/utils/adminOrderFilters'
import CancelOrderDialog from 'src/components/CancelOrderDialog.vue'
import AdminOrderRow from 'src/components/admin/AdminOrderRow.vue'
import BuyerMessageDialog from 'src/components/admin/BuyerMessageDialog.vue'
import AdminOrderFilters from 'src/components/admin/AdminOrderFilters.vue'
import AdminOrderScript from 'src/components/admin/AdminOrderScript.vue'
import { fetchTicketTypes } from 'src/services/ticketTypeService'
import { STREET_SCHOOL } from 'src/data/schools'

const router = useRouter()
const auth = useAuthStore()
const toast = useToastStore()

// Managers only get the notification tools; admins also manage orders;
// super admins may also purge every order (purgeOrders checks this too)
const canAccessAdmin = computed(() => auth.isManager)
const canManageOrders = computed(() => auth.isAdmin)
const canPurge = computed(() => auth.isSuperAdmin)
// 取消訂單與退款: super admins and developers (functions/lib/orderCancel.js)
const canCancel = computed(() => auth.isSuperAdmin)
// 程式搜尋: super admins and developers. It reads nothing they can't read
// already (orders: admins, history: managers, firestore.rules)
const canScript = computed(() => auth.isSuperAdmin)

const STAGE_STATUS = { pending: '等待中', running: '進行中', done: '完成', failed: '失敗' }

const {
  PURGE_CONFIRM_PHRASE,
  open: purgeOpen,
  phase: purgePhase,
  typed: purgeTyped,
  phraseMatches: purgePhraseMatches,
  busy: purgeBusy,
  orderCount,
  countError: orderCountError,
  unfinished: unfinishedPurge,
  resuming: purgeResuming,
  stages: purgeStages,
  run: purgeRun,
  waiting: purgeWaiting,
  error: purgeError,
  remaining: purgeRemaining,
  checkUnfinished,
  openPurge,
  openResume,
  close: closePurge,
  start: startPurge,
  retry: retryPurge
} = useOrderPurge({ showToast: toast.show, showError: toast.error, staffName: () => auth.displayName })

const DEFAULT_NOTIFY_MESSAGE = '請出示 QR Code 給工作人員，以完成繳費或領票。'

function createNotifyForm(school = 'all') {
  return {
    type: 'payment',
    filters: createRecipientFilters(school),
    subject: '',
    paymentTime: '',
    pickupTime: '',
    location: '',
    message: DEFAULT_NOTIFY_MESSAGE
  }
}

const showNotifyModal = ref(false)
const {
  sending: sendingNotify,
  pendingJob,
  notificationError,
  notificationProgress,
  pollNotificationStatus,
  setPendingJob,
  prepareNotification,
  runNotificationJob
} = useNotificationJob()
const resendingIds = ref(new Set())
const notifyForm = ref(createNotifyForm())
// 路宣 buyers got paper tickets and left no email, so no notice reaches them
const notifySchools = computed(() => schools.filter((school) => school !== STREET_SCHOOL))

const {
  schools,
  criteria, draft, searchInput, searchText, searchQuery, searchPending, isSearching, localMode, activeFilterCount,
  statusTabs, activeTab, heading, statusCounts, deliveredOnly,
  setActiveTab, setDraft, applySearch, removeFilter, clearFilters, clearSearch,
  scriptDraft, scriptEnabled, scriptLanguage, scripting, script, resetScript,
  currentOrders, currentStats, loading, loadError, fromCache, poolProgress, matchCount,
  summary, summaryError, refreshSummary,
  pageNumber, pageCount, hasNext, nextPage, previousPage, fetchOrders,
  pendingPaymentIds, exporting, patchOrder, updatePaymentStatus, deleteOrder, dropOrder,
  exportToExcel, calculateDeliveryStats
} = useAdminOrders({
  showToast: toast.show,
  showError: toast.error,
  canScript: () => canScript.value,
  ticketTypes: () => notifyTicketTypes.value
})

/* ---------- search, filters and paging ---------- */

const searchEl = ref(null)
// open when the page is opened with finer filters (a shared link)
const filtersOpen = ref(activeFilterCount.value > 0)
const ticketTypeNames = computed(() => Object.fromEntries(notifyTicketTypes.value.map((type) => [type.id, type.name])))
const chips = computed(() => [
  ...filterChips(criteria, ticketTypeNames.value),
  ...(scripting.value ? [{ key: 'script', label: '程式搜尋' }] : [])
])

// With 程式搜尋, a tab the code has not run on has no count yet (null)
function tabCountText(id) {
  if (!statusCounts.value) return '…'
  return statusCounts.value[id] ?? '–'
}

const tabCountTitle = (id) => (statusCounts.value && statusCounts.value[id] === null ? '切到這個分頁，程式搜尋才會跑這些訂單' : undefined)

const statText = (value) => (typeof value === 'number' ? value.toLocaleString() : '…')
const moneyText = (value) => (typeof value === 'number' ? `NT$ ${value.toLocaleString()}` : '…')

const pageLabel = computed(() => (pageCount.value ? `${pageNumber.value} / ${pageCount.value}` : `第 ${pageNumber.value} 頁`))

const listStatus = computed(() => {
  if (loading.value) {
    return localMode.value ? `正在讀取訂單來搜尋與篩選…已讀 ${poolProgress.value} 筆` : `載入第 ${pageNumber.value} 頁中…`
  }
  if (fromCache.value) return '目前顯示快取資料，連線恢復後會更新'
  if (scripting.value && script.state.running) {
    return `程式搜尋中…已跑 ${script.state.done.toLocaleString()} / ${script.state.total.toLocaleString()} 筆，目前找到 ${(matchCount.value ?? 0).toLocaleString()} 筆`
  }
  if (scripting.value && (script.state.error || script.state.stopped)) {
    return `程式搜尋已停止，目前找到 ${(matchCount.value ?? 0).toLocaleString()} 筆`
  }
  if (matchCount.value !== null) return `找到 ${matchCount.value.toLocaleString()} 筆`
  return `每頁最多 50 筆，即時更新`
})

// the bottom pager goes on from the top of the list
function turnPage(step) {
  if (step > 0) nextPage()
  else previousPage()
  document.getElementById('orders-heading')?.scrollIntoView({ block: 'start' })
}

// `/` jumps to the search, as on many sites
function onKeydown(event) {
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return
  const target = event.target
  if (target?.closest?.('input, textarea, select, [contenteditable="true"]')) return
  if (!searchEl.value) return
  event.preventDefault()
  searchEl.value.focus()
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

// 其他工具: opened while a purge is left unfinished, so it is not missed
const toolsOpen = ref(false)

const deliveryStats = computed(() => calculateDeliveryStats(currentOrders.value))

const notifyFilters = computed(() => notifyForm.value.filters)
const notifyTicketTypes = ref([])
const ticketTypesError = ref('')
let ticketTypesLoaded = false

// 公關票 orders carry their own ticket type, chosen by the 公關票 filter
async function loadNotifyTicketTypes() {
  if (ticketTypesLoaded) return
  ticketTypesError.value = ''
  try {
    notifyTicketTypes.value = await fetchTicketTypes()
    ticketTypesLoaded = true
  } catch (error) {
    console.error('Load ticket types error:', error)
    ticketTypesError.value = '票種載入失敗，暫時無法依票種篩選。'
  }
}

const notifyRecipientLabel = computed(() => describeRecipients(
  notifyFilters.value, notifyForm.value.type,
  Object.fromEntries(notifyTicketTypes.value.map((type) => [type.id, type.name]))
))
const notifyFilterError = computed(() => recipientFilterError(notifyFilters.value))

// Only admins may list every order (firestore.rules); managers get the
// notification tools only
onMounted(() => {
  if (canManageOrders.value) {
    fetchOrders()
    loadNotifyTicketTypes()
  }
  if (canPurge.value) checkUnfinished()
})

watch(unfinishedPurge, (run) => { if (run) toolsOpen.value = true })

// a whole order number typed in the search, not among the results: it may be
// under other filters, or cancelled (the order page shows that too)
const ORDER_ID = /^[A-Z]{1,4}\d{8}[A-Z0-9]{4,6}$/
const exactOrderId = computed(() => {
  const id = searchText.value.toUpperCase()
  if (!ORDER_ID.test(id) || scripting.value || loading.value || matchCount.value === null) return ''
  return currentOrders.value.some((order) => order.id === id) ? '' : id
})
const lookingUpOrder = ref(false)
const lookupError = ref('')

async function lookupExactOrder() {
  const id = exactOrderId.value
  if (!id || lookingUpOrder.value) return
  lookingUpOrder.value = true
  lookupError.value = ''
  try {
    // a cancelled order opens too, showing that it was cancelled
    const order = (await fetchOrder(id)) || (await fetchCancelledOrder(id))
    if (order) viewOrderDetail(order.id)
    else lookupError.value = '找不到這個訂單編號。'
  } catch {
    lookupError.value = '訂單查找失敗，請重試。'
  } finally {
    lookingUpOrder.value = false
  }
}

function viewOrderDetail(orderId) {
  router.push({ name: 'admin-order-detail', params: { id: orderId } })
}

// Paid orders are cancelled instead (firestore.rules), so their refund is on
// record; deleting is for unpaid mistakes and duplicates, 公關票 and 路宣
const isDeletable = (order) => order.paid !== true || order.complimentary === true || order.streetSale === true

async function confirmDelete(order) {
  const hint = order.complimentary || order.streetSale ? '' : '\n刪除只用於重複或誤建的訂單，不會留下紀錄；購票人放棄或逾期請改用「取消訂單」'
  if (!(await askConfirm({ message: `確定要刪除此訂單嗎？\nID: ${order.id}${hint}`, confirmLabel: '刪除訂單', destructive: true }))) return
  deleteOrder(order.id).catch(() => toast.error('刪除失敗'))
}

/* ---------- 刪除所有測試票訂單 (functions/lib/testOrders.js) ---------- */

// super admins only, as for purging (deleteTestOrders checks this too)
const TEST_ORDERS_STEP_LABELS = { '': '刪除所有測試票訂單…', counting: '統計中...', deleting: '刪除中...' }
const testOrdersStep = ref('')

function testOrdersConfirmText(preview) {
  const lines = [
    '確定要刪除所有測試票訂單嗎？',
    `票種：${preview.ticketTypes.map((type) => type.name).join('、')}`,
    `訂單 ${preview.orderCount} 筆、共 ${preview.ticketCount} 張（已付款 ${preview.paidCount} 筆、已領票 ${preview.deliveredCount} 筆）`
  ]
  if (preview.cancelledCount) lines.push(`已取消的測試票訂單 ${preview.cancelledCount} 筆也會刪除`)
  if (preview.mixedCount) lines.push(`另有 ${preview.mixedCount} 筆同時含一般票的訂單不會刪除`)
  lines.push('票會退回庫存與購買額度；刪除後無法復原')
  return lines.join('\n')
}

async function confirmDeleteTestOrders() {
  if (testOrdersStep.value) return
  testOrdersStep.value = 'counting'
  try {
    const preview = await previewTestOrders()
    if (preview.ticketTypes.length === 0) {
      toast.error('目前沒有設為測試票的票種')
      return
    }
    if (preview.orderCount === 0 && preview.cancelledCount === 0) {
      toast.show(preview.mixedCount
        ? `沒有只含測試票的訂單；${preview.mixedCount} 筆同時含一般票的訂單請逐筆處理`
        : '目前沒有測試票訂單')
      return
    }
    if (!(await askConfirm({ message: testOrdersConfirmText(preview), confirmLabel: '刪除測試票訂單', destructive: true }))) return

    testOrdersStep.value = 'deleting'
    const result = await deleteTestOrders()
    // a page of search results does not drop them by itself
    dropOrder(result.deletedOrderIds)
    const cancelled = result.cancelledDeletedCount ? `與已取消的 ${result.cancelledDeletedCount} 筆` : ''
    toast.show(`已刪除 ${result.deletedCount} 筆測試票訂單${cancelled}`)
  } catch (error) {
    console.error('Delete test orders error:', error)
    toast.error('刪除測試票訂單失敗，請稍後再試')
  } finally {
    testOrdersStep.value = ''
  }
}

/* ---------- 取消訂單 (functions/lib/orderCancel.js) ---------- */

const cancelOpen = ref(false)
// fixed when the dialog opens: the live page drops orders as they are cancelled
const cancelTargets = ref([])
// orders on this page picked to cancel together
const selectedIds = ref(new Set())

const selectableOrders = computed(() => (canCancel.value ? currentOrders.value.filter((order) => !cancelBlockOf(order)) : []))
const selectedOrders = computed(() => selectableOrders.value.filter((order) => selectedIds.value.has(order.id)))
const selectedTotal = computed(() => selectedOrders.value.reduce((total, order) => total + (Number(order.finalTotal) || 0), 0))
const allSelected = computed(() => selectableOrders.value.length > 0 && selectedOrders.value.length === selectableOrders.value.length)

// another page, a filter, or an order collected or gone meanwhile
watch(selectableOrders, (orders) => {
  const ids = new Set(orders.map((order) => order.id))
  if ([...selectedIds.value].some((id) => !ids.has(id))) {
    selectedIds.value = new Set([...selectedIds.value].filter((id) => ids.has(id)))
  }
})

function toggleSelected(orderId) {
  const next = new Set(selectedIds.value)
  if (next.has(orderId)) next.delete(orderId)
  else next.add(orderId)
  selectedIds.value = next
}

function toggleSelectAll() {
  selectedIds.value = allSelected.value ? new Set() : new Set(selectableOrders.value.map((order) => order.id))
}

function clearSelection() {
  selectedIds.value = new Set()
}

function openCancel(orders) {
  cancelTargets.value = [...orders]
  cancelOpen.value = true
}

function onCancelled({ orderIds, refundAmount }) {
  dropOrder(orderIds)
  selectedIds.value = new Set([...selectedIds.value].filter((id) => !orderIds.includes(id)))
  const what = orderIds.length > 1 ? `已取消 ${orderIds.length} 筆訂單` : '已取消訂單'
  toast.show(refundAmount ? `${what}，待退款 NT$ ${refundAmount.toLocaleString()}` : what)
}

const notifyTypeLabel = computed(() => {
  if (notifyForm.value.type === 'payment') return '繳費通知'
  if (notifyForm.value.type === 'pickup') return '領票通知'
  if (notifyForm.value.type === 'custom') return '自訂通知'
  return '繳費暨領票通知'
})

// 繳費暨領票 has one time for both, as it has one place. Typing it fills both
// fields, so it carries over when the type changes; a time typed for 繳費 or
// 領票 alone shows here when switching to 繳費暨領票.
const bothTime = computed({
  get: () => notifyForm.value.paymentTime || notifyForm.value.pickupTime,
  set: (value) => {
    notifyForm.value.paymentTime = value
    notifyForm.value.pickupTime = value
  }
})

const canSendNotify = computed(() => {
  const f = notifyForm.value
  if (notifyFilterError.value) return false
  if (f.type === 'custom') return !!f.message.trim()
  if (!f.location.trim()) return false
  if (f.type === 'payment') return !!f.paymentTime.trim()
  if (f.type === 'pickup') return !!f.pickupTime.trim()
  return !!bothTime.value.trim()
})

function openNotifyModal() {
  notifyForm.value.filters = createRecipientFilters(criteria.school)
  showNotifyModal.value = true
  loadNotifyTicketTypes()
}

function closeNotifyModal() {
  if (sendingNotify.value) return
  showNotifyModal.value = false
}

async function confirmSendNotify() {
  if (!canSendNotify.value) {
    if (notifyFilterError.value) toast.show(notifyFilterError.value)
    else toast.error(notifyForm.value.type === 'custom' ? '請填寫訊息內容' : '請填寫必要的時間與地點')
    return
  }

  // The server saves the recipient list as a job; nothing is sent yet
  let job
  try {
    job = await prepareNotification({
      type: notifyForm.value.type,
      filters: recipientFilterPayload(notifyFilters.value, notifyForm.value.type),
      // the subject input only exists for custom notices (PARTY-22)
      subject: notifyForm.value.type === 'custom' ? notifyForm.value.subject.trim() : '',
      // 繳費暨領票 sends its one time as both (functions/lib/notifications.js)
      paymentTime: (notifyForm.value.type === 'both' ? bothTime.value : notifyForm.value.paymentTime).trim(),
      pickupTime: (notifyForm.value.type === 'both' ? bothTime.value : notifyForm.value.pickupTime).trim(),
      location: notifyForm.value.location.trim(),
      message: notifyForm.value.message.trim()
    })
  } catch (error) {
    console.error('Prepare notification error:', error)
    toast.error(error?.message ? `發送失敗：${error.message}` : '發送失敗，請稍後再試')
    return
  }

  if (!job.total) {
    toast.error(`目前沒有符合條件的訂購者（${notifyRecipientLabel.value}）`)
    return
  }

  if (
    !(await askConfirm({ message: `確定要寄送${notifyTypeLabel.value}給 ${job.total} 位訂購者嗎？\n條件：${notifyRecipientLabel.value}\n此動作無法復原。`, confirmLabel: '寄出通知', destructive: true }))
  ) {
    return
  }

  await runNotificationJob(job)
}

const resendRequestIds = new Map()

async function resendEmail(order) {
  if (resendingIds.value.has(order.id)) return
  const question = order.emailStatus === 'uncertain'
    ? `上一封確認信可能已被郵件服務接受。確定已查核寄送紀錄，仍要補寄給 ${order.customerEmail} 嗎？`
    : `確定要重新寄送確認信給 ${order.customerEmail} 嗎？`
  if (!(await askConfirm({ message: question, confirmLabel: '重寄確認信' }))) return

  resendingIds.value = new Set([...resendingIds.value, order.id])
  try {
    if (!resendRequestIds.has(order.id)) resendRequestIds.set(order.id, crypto.randomUUID())
    await resendOrderEmail(order.id, resendRequestIds.get(order.id))
    resendRequestIds.delete(order.id)
    patchOrder(order.id, { emailStatus: 'queued', emailError: '' })
    toast.show('確認信已加入寄送佇列')
  } catch (error) {
    toast.error(error?.message || '確認信佇列狀態尚未確認，請重試。')
  } finally {
    resendingIds.value = new Set([...resendingIds.value].filter((id) => id !== order.id))
  }
}

/* ---------- 寄信給購票人 (BuyerMessageDialog) ---------- */

const messageOpen = ref(false)
const messageOrder = ref(null)

function openMessage(order) {
  messageOrder.value = order
  messageOpen.value = true
}
</script>

<style scoped>
@import 'src/css/admin-buttons.scss';
@import 'src/css/adminpage.scss';

/* ---------- heading ---------- */

.page-heading {
  margin-bottom: 36px;
}

.notify-status {
  margin: 14px 0 0;
  color: var(--lunar);
  font-size: 13px;
}

.notify-status.error {
  color: var(--danger);
}

/* ---------- overview ---------- */

.overview {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 18px 28px;
  padding: 20px 22px;
  border: 1px solid var(--line-soft);
  background: rgba(13, 16, 21, 0.6);
}

.overview .stats-row {
  margin-top: 0;
  gap: 18px 44px;
}

.overview .stat .num {
  font-size: 22px;
}

.summary-error {
  margin: 10px 0 0;
  color: var(--danger);
  font-size: 13px;
}

/* ---------- status tabs ---------- */

.status-tabs {
  margin-top: 28px;
}

.status-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 40px;
}

.tab-count {
  min-width: 18px;
  padding: 1px 6px;
  border: 1px solid var(--line);
  color: rgba(242, 240, 233, 0.55);
  font-size: 11px;
  text-align: center;
}

.status-tabs button.active .tab-count {
  border-color: rgba(228, 164, 104, 0.5);
  color: var(--ember);
}

.status-tabs button.warn {
  color: #e39a9a;
}

.status-tabs button.warn .tab-count {
  border-color: rgba(228, 104, 104, 0.7);
  background: rgba(228, 104, 104, 0.16);
  color: #f0b0b0;
}

/* ---------- search and filters: stay in reach while scrolling ---------- */

.order-toolbar {
  position: sticky;
  top: calc(60px + env(safe-area-inset-top, 0px));
  z-index: 20;
  margin-top: 18px;
  padding: 12px 0;
  border-bottom: 1px solid var(--line-soft);
  background: rgba(5, 6, 8, 0.94);
  -webkit-backdrop-filter: blur(10px);
  backdrop-filter: blur(10px);
}

/* static, not relative: relative would keep the sticky `top` as an offset
   and draw the open panel 60 px over the list below */
.order-toolbar.unpinned {
  position: static;
}

.toolbar-row {
  display: flex;
  gap: 10px;
}

.search-box {
  position: relative;
  flex: 1;
  min-width: 0;
}

.search-box input {
  box-sizing: border-box;
  width: 100%;
  min-height: 46px;
  padding: 0 44px 0 42px;
  border: 1px solid var(--line);
  border-radius: 0;
  background: var(--surface);
  color: var(--off-white);
  font: inherit;
  font-size: 14px;
  -webkit-appearance: none;
  appearance: none;
}

.search-box input::-webkit-search-cancel-button {
  display: none;
}

.search-box input:focus {
  outline: none;
  border-color: var(--ember);
}

.search-icon {
  position: absolute;
  top: 50%;
  left: 14px;
  color: var(--lunar);
  transform: translateY(-50%);
  pointer-events: none;
}

.search-key {
  position: absolute;
  top: 50%;
  right: 12px;
  padding: 0 6px;
  border: 1px solid var(--line);
  color: var(--lunar);
  font-family: 'SFMono-Regular', Menlo, Consolas, monospace;
  font-size: 11px;
  transform: translateY(-50%);
}

.search-clear {
  position: absolute;
  top: 50%;
  right: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--lunar);
  transform: translateY(-50%);
  cursor: pointer;
}

.search-clear:hover {
  color: var(--ember);
}

.search-submit {
  min-height: 46px;
  padding: 0 20px;
  white-space: nowrap;
}

.filter-apply {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 14px;
  margin-top: 18px;
  color: rgba(242, 240, 233, 0.55);
  font-size: 12.5px;
}

.filter-apply .search-submit {
  min-height: 40px;
}

.filter-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 46px;
  padding: 0 16px;
  white-space: nowrap;
}

.filter-toggle.active {
  border-color: var(--ember);
  color: var(--ember);
}

.filter-count {
  min-width: 18px;
  padding: 1px 5px;
  background: var(--ember);
  color: #16110a;
  font-size: 11px;
  text-align: center;
}

.chip-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 10px;
  border: 1px solid rgba(228, 164, 104, 0.45);
  background: rgba(228, 164, 104, 0.1);
  color: var(--off-white);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.chip:hover {
  border-color: var(--ember);
}

.chip-clear {
  min-height: 32px;
  padding: 0 6px;
  border: 0;
  background: transparent;
  color: var(--lunar);
  font: inherit;
  font-size: 12.5px;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

/* ---------- the list ---------- */

.orders-section {
  margin-top: 24px;
}

.list-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 14px;
  scroll-margin-top: 140px;
}

.orders-section .list-head h2 {
  margin: 0;
  padding: 0;
  border: 0;
  font-size: 18px;
}

.list-meta {
  margin: 0;
  color: var(--lunar);
  font-size: 12.5px;
}

.list-head {
  padding-bottom: 10px;
  border-bottom: 1px solid var(--line);
}

.list-head .reload {
  margin-left: auto;
}

.list-head .pager {
  margin-left: auto;
}

.list-head .reload + .pager {
  margin-left: 0;
}

.load-error,
.exact-hit {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin: 12px 0 0;
  font-size: 13px;
}

.load-error {
  color: var(--danger);
}

.exact-hit {
  padding: 10px 12px;
  border: 1px solid var(--line);
  color: rgba(242, 240, 233, 0.7);
}

.list-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 16px;
  padding: 4px 0;
  border-bottom: 1px solid var(--line-soft);
}

.list-bar.bottom {
  justify-content: flex-end;
  padding: 12px 0 0;
  border-bottom: 0;
}

/* a 44 px tall target around the box and its label */
.select-all {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  padding-left: 17px;
  color: var(--lunar);
  font-size: 12.5px;
  cursor: pointer;
}

.select-all input {
  width: 18px;
  height: 18px;
  margin: 0;
  accent-color: var(--ember);
}

.pager {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
  color: var(--lunar);
  font-size: 12.5px;
}

.pager .btn-sm {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  padding: 0;
}

.orders-section .empty {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
}

/* ---------- other tools ---------- */

.tools {
  margin-top: 64px;
  border-top: 1px solid var(--line);
}

.tools > summary {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  list-style: none;
  padding: 18px 0;
  color: var(--lunar);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.tools > summary::-webkit-details-marker {
  display: none;
}

.tools > summary:hover {
  color: var(--ember);
}

/* points down while open, right while closed */
.tools .summary-icon {
  transition: transform .2s ease;
}

.tools:not([open]) .summary-icon {
  transform: rotate(-90deg);
}

.tools > .panel:first-of-type {
  margin-top: 0;
}

@media (max-width: 640px) {
  .overview {
    padding: 16px;
  }

  .overview .stats-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    width: 100%;
    gap: 14px;
  }

  .export-btn {
    width: 100%;
    min-height: 44px;
  }

  .status-tabs {
    gap: 4px 18px;
  }

  .search-key {
    display: none;
  }

  .filter-toggle,
  .toolbar-row .search-submit {
    padding: 0 12px;
  }

  .select-all {
    padding-left: 8px;
  }
}

.selection-bar {
  position: sticky;
  bottom: 16px;
  z-index: 5;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px 14px;
  margin-top: 20px;
  padding: 12px 16px;
  border: 1px solid rgba(228, 164, 104, .45);
  background: rgba(13, 16, 21, .96);
  box-shadow: 0 12px 40px rgba(0, 0, 0, .45);
  font-size: 13px;
}

.selection-bar > span {
  margin-right: auto;
}

/* the summary above, both buttons side by side below */
@media (max-width: 640px) {
  .selection-bar > span {
    flex-basis: 100%;
    margin-right: 0;
  }

  .selection-bar .btn-outline {
    flex: 1;
    padding-left: 8px;
    padding-right: 8px;
  }
}

.heading-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 20px;
}

.heading-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  min-width: 168px;
  min-height: 44px;
  padding: 0 20px;
  text-align: center;
  text-decoration: none;
}

@media (max-width: 640px) {
  .heading-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
  }

  .heading-link {
    min-width: 0;
    padding: 0 10px;
  }
}
</style>
