/* Shared by content scripts, popup and background — single source of truth for keys and message names. */
(function () {
  'use strict';

  const HOURLY_EDIT_LIMIT = 150;
  const ONE_HOUR_MS = 60 * 60 * 1000;
  const CLOCK_BUFFER_MS = 3000;
  const MIN_API_INTERVAL_MS = 550;

  function isHourlyLimitResponse(status, errorText) {
    if (status === 429) return true;
    if (status === 403) {
      const msg = String(errorText || '').toLowerCase();
      return msg.includes('hourly limit') || msg.includes('limit exceeded') || msg.includes('throttl');
    }
    return false;
  }

  function collectRecentEditTimestamps(versions, now = Date.now()) {
    const recent = [];
    for (const item of Array.isArray(versions) ? versions : []) {
      const dateStr = item?.updated_at || item?.created_at;
      if (!dateStr) continue;
      const t = new Date(dateStr).getTime();
      if (!Number.isNaN(t) && (now - t) < ONE_HOUR_MS) {
        recent.push(t);
      }
    }
    recent.sort((a, b) => a - b);
    return recent;
  }

  function buildSlotSchedule(timestamps, queueLength = 0, now = Date.now(), alreadyReleaseTimes = false) {
    const slots = (Array.isArray(timestamps) ? timestamps : []).map(
      t => (alreadyReleaseTimes ? t : t + ONE_HOUR_MS + CLOCK_BUFFER_MS)
    );
    const targetLen = Math.max(queueLength, slots.length);
    while (slots.length < targetLen) {
      const baseIdx = Math.max(0, slots.length - HOURLY_EDIT_LIMIT);
      slots.push((slots[baseIdx] || now) + ONE_HOUR_MS);
    }
    return slots;
  }

  globalThis.E621_CONSTANTS = Object.freeze({
    VERSION: '1.6.0',
    SCHEMA_VERSION: 2,
    MIN_API_INTERVAL_MS,
    HOURLY_EDIT_LIMIT,
    ONE_HOUR_MS,
    CLOCK_BUFFER_MS,

    RATE_LIMIT: Object.freeze({
      isHourlyLimitResponse,
      collectRecentEditTimestamps,
      buildSlotSchedule
    }),

    STORAGE_KEYS: Object.freeze({
      AI_HEURISTICS_ENABLED: 'e621_ai_heuristics_enabled',
      SCHEMA_VERSION: 'e621_schema_version',
      TAG_PROTECTION_ENABLED: 'e621_tag_protection_enabled',
      PROTECTED_TAGS: 'e621_protected_blacklist_tags',
      SHOW_UPLOADER: 'e621_extra_show_uploader',
      ACTIVE_POPUP_TAB: 'e621_active_popup_tab',

      /* Hover Zoom keys */
      HZ_ENABLED: 'e621_hz_enabled',
      HZ_LOAD_SAMPLE: 'e621_hz_load_sample',
      HZ_TAGS: 'e621_hz_tags',
      HZ_TIME: 'e621_hz_time',
      HZ_AUDIO: 'e621_hz_audio',
      HZ_DELAY: 'e621_hz_delay',
      HZ_STICKY: 'e621_hz_sticky',

      /* Queued / Timeouted Tag Scripts keys */
      QUEUE_TAG_SCRIPTS_ENABLED: 'e621_queue_tag_scripts_enabled',
      TAG_SCRIPT_QUEUE: 'e621_tag_script_queue',
      QUEUE_TIMEOUT_UNTIL: 'e621_queue_timeout_until',
      QUEUE_SLOT_TIMESTAMPS: 'e621_queue_slot_timestamps',

      /* Preview & Tooltip suppression & Performance */
      CTRL_PREVIEW_ENABLED: 'e621_ctrl_preview_enabled',
      CTRL_PREVIEW_STICKY: 'e621_ctrl_preview_sticky',
      CTRL_STICKY_ACTIVE: 'e621_ctrl_sticky_active',
      HIDE_THUMB_TOOLTIPS: 'e621_hide_thumb_tooltips',
      TRACKING_FPS: 'e621_tracking_fps',
      VERBOSE_TOASTS: 'e621_verbose_toasts'
    }),

    ACTIONS: Object.freeze({
      CHECK_AI_HEURISTICS: 'checkAiHeuristics',
      SHOW_POST_TREE: 'showPostTree',
      FETCH_IMAGE: 'fetchImageAsDataUrl',
      PROCESS_TAG_QUEUE: 'processTagQueue',
      CLEAR_TAG_QUEUE: 'clearTagQueue',
      ENQUEUE_TAG_SCRIPT: 'enqueueTagScript',
      DEQUEUE_TAG_SCRIPT: 'dequeueTagScript',
      SAVE_IMAGE: 'saveImage',
      GET_IMAGE: 'getImage',
      DELETE_IMAGE: 'deleteImage',
      CLEAR_IMAGES: 'clearImages',
      SET_CSRF_TOKEN: 'setCsrfToken',
      TAG_SCRIPT_POST_STATUS: 'tagScriptPostStatus'
    })
  });

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = globalThis.E621_CONSTANTS;
  }
})();