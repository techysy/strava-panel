/* ============================================================================
 * SportSticker Studio Extension Page Bridge
 * 运行在 chrome-extension://.../studio/index.html
 * 1. 注入 window.STICKER_GEO_RESOLVER（走 background.js 逆地理编码三源代理）
 * 2. 读取 chrome.storage.session 中由 Strava 页面传入的活动 Streams 与元数据
 * 3. 在独立工作台提供 Strava 活动配图快速试贴栏（通过后台转 Blob 防 Canvas taint）
 * ==========================================================================*/
(() => {
  if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) return;

  function sendMsg(msg) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(msg, (resp) => {
          const err = chrome.runtime.lastError;
          if (err) {
            reject(new Error(err.message || '扩展通信失败'));
            return;
          }
          resolve(resp);
        });
      } catch (e) {
        reject(e);
      }
    });
  }

  async function dataUrlToBlobUrl(dataUrl) {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  }

  async function loadRemotePhotoToPreview(url) {
    const resp = await sendMsg({ type: 'SP_FETCH_IMAGE', url });
    if (!resp || !resp.ok || !resp.dataUrl) {
      throw new Error(resp?.error || '图片拉取失败');
    }
    const blobUrl = await dataUrlToBlobUrl(resp.dataUrl);
    if (typeof StickerUI !== 'undefined' && typeof StickerUI.setPreviewPhotoUrl === 'function') {
      StickerUI.setPreviewPhotoUrl(blobUrl);
    }
    return blobUrl;
  }

  window.STICKER_GEO_RESOLVER = async (lat, lon, lang) => {
    const resp = await sendMsg({ type: 'SP_REVERSE_GEOCODE', lat, lon, lang });
    if (resp && resp.ok && resp.geo) return resp.geo;
    return null;
  };

  function renderStudioPhotoStrip(photos, initialSelectedUrl) {
    if (!Array.isArray(photos) || !photos.length) return;
    const stage = document.getElementById('stkStage');
    const previewCard = document.getElementById('stkPreviewCard');
    if (!stage || !previewCard) return;

    let strip = document.getElementById('stkExtPhotoStrip');
    if (!strip) {
      strip = document.createElement('div');
      strip.id = 'stkExtPhotoStrip';
      strip.style.cssText = [
        'display:flex',
        'align-items:center',
        'gap:8px',
        'overflow-x:auto',
        'padding:6px 2px 10px',
        'margin-bottom:4px',
        'scrollbar-width:thin',
      ].join(';');

      const lbl = document.createElement('span');
      lbl.className = 'tt';
      lbl.style.cssText = 'flex:none;font-size:12px;font-weight:600;white-space:nowrap;';
      lbl.textContent = `活动配图 (${photos.length})`;
      strip.appendChild(lbl);

      photos.forEach((p, idx) => {
        const url = typeof p === 'string' ? p : (p?.url || p?.thumbUrl);
        const thumb = typeof p === 'string' ? p : (p?.thumbUrl || p?.url);
        if (!url) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.extPhotoUrl = url;
        btn.title = `选择第 ${idx + 1} 张活动照片试贴`;
        btn.style.cssText = [
          'flex:none',
          'width:44px',
          'height:44px',
          'padding:0',
          'border-radius:8px',
          'overflow:hidden',
          'border:2px solid ' + (initialSelectedUrl === url ? '#fc4c02' : 'rgba(128,128,128,0.28)'),
          'background:#111',
          'cursor:pointer',
          'transition:border-color .15s, transform .15s',
        ].join(';');

        const img = document.createElement('img');
        img.src = thumb;
        img.alt = '';
        img.loading = 'lazy';
        img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;';
        btn.appendChild(img);
        strip.appendChild(btn);
      });

      strip.addEventListener('click', async (e) => {
        const btn = e.target && typeof e.target.closest === 'function'
          ? e.target.closest('button[data-ext-photo-url]')
          : null;
        if (!btn) return;
        const targetUrl = btn.dataset.extPhotoUrl;
        if (!targetUrl) return;
        strip.querySelectorAll('button[data-ext-photo-url]').forEach((b) => {
          b.style.borderColor = b === btn ? '#fc4c02' : 'rgba(128,128,128,0.28)';
        });
        try {
          btn.style.opacity = '0.6';
          await loadRemotePhotoToPreview(targetUrl);
        } catch (err) {
          if (typeof toast === 'function') toast(String(err?.message || err), false);
        } finally {
          btn.style.opacity = '1';
        }
      });

      stage.insertAdjacentElement('beforebegin', strip);
    }
  }

  async function hydrateFromSession() {
    const params = new URLSearchParams(location.search || '');
    const sessionKey = params.get('session');
    if (!sessionKey || !chrome.storage?.session) return;

    try {
      const store = await chrome.storage.session.get(sessionKey);
      const record = store && store[sessionKey];
      const payload = record && record.payload;
      if (!payload || !payload.activity) return;
      if (typeof StickerUI === 'undefined' || typeof StickerUI.importActivityPayload !== 'function') return;

      const initCfg = payload.initialConfig || {};
      const ok = StickerUI.importActivityPayload(payload, {
        ...initCfg,
        skipEnrich: true,
      });
      if (!ok) return;

      if (Array.isArray(payload.photos) && payload.photos.length) {
        renderStudioPhotoStrip(payload.photos, payload.selectedPhotoUrl || '');
      }
      if (payload.selectedPhotoUrl) {
        loadRemotePhotoToPreview(payload.selectedPhotoUrl).catch(() => {});
      }
      if (typeof toast === 'function') {
        const name = payload.activity.name || 'Strava';
        toast(`已从 Strava 导入：${name}`, true);
      }
    } catch (e) {
      if (typeof toast === 'function') toast('导入 Strava 数据失败：' + (e?.message || e), false);
    }
  }

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', () => setTimeout(hydrateFromSession, 0));
  } else {
    setTimeout(hydrateFromSession, 0);
  }
})();
