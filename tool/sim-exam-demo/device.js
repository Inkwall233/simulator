// 模拟的摄像机 Web 页面（与考题系统无关，代表“被模拟的设备页面”）
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const api = {
    get: p => fetch('api/' + p).then(r => r.json()),
    put: (p, body) => fetch('api/' + p, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }).then(async r => { const d = await r.json(); if (!r.ok) throw Object.assign(new Error(d.error), d); return d; }),
  };
  const main = $('#main');
  let toastTimer = 0;
  function toast(msg, error = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (error ? ' error' : '');
    t.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.style.display = 'none'; }, 1800);
  }
  const filterOf = img => `brightness(${img.brightness * 2}%) contrast(${img.contrast * 2}%) saturate(${img.saturation * 2}%)`;
  const videoHtml = (name, img) => `<div class="video" style="filter:${filterOf(img)};${img.mirror ? 'transform:scaleX(-1)' : ''}">
      <span>${name}</span><span>${new Date().toLocaleTimeString()}</span></div>`;

  // ---------- 仿 el-slider 组件 ----------
  function createSlider(host, { value, min = 0, max = 100, step = 1, onInput }) {
    host.innerHTML = `<div class="el-slider__runway"><div class="el-slider__bar"></div>
      <div class="el-slider__button-wrapper" role="slider" tabindex="0" aria-valuemin="${min}" aria-valuemax="${max}"
        aria-valuenow="${value}" aria-orientation="horizontal"><div class="el-slider__button"></div><div class="el-slider__tooltip"></div></div></div>`;
    const runway = host.firstElementChild;
    const bar = $('.el-slider__bar', host), btn = $('.el-slider__button-wrapper', host), tip = $('.el-slider__tooltip', host);
    let v = value;
    const render = () => {
      const pct = (v - min) / (max - min) * 100;
      bar.style.width = pct + '%';
      btn.style.left = pct + '%';
      btn.setAttribute('aria-valuenow', v);
      tip.textContent = v;
    };
    const set = nv => {
      nv = Math.min(max, Math.max(min, Math.round(nv / step) * step));
      if (nv === v) return;
      v = nv; render(); onInput(v);
    };
    const fromX = x => { const r = runway.getBoundingClientRect(); return min + (x - r.left) / r.width * (max - min); };
    btn.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation();
      btn.setPointerCapture(e.pointerId);
      btn.classList.add('dragging');
      btn.focus();
      const move = ev => set(fromX(ev.clientX));
      const up = () => {
        btn.classList.remove('dragging');
        btn.removeEventListener('pointermove', move);
        btn.removeEventListener('pointerup', up);
        btn.removeEventListener('pointercancel', up);
      };
      btn.addEventListener('pointermove', move);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
    });
    runway.addEventListener('pointerdown', e => { if (!btn.contains(e.target)) set(fromX(e.clientX)); });
    btn.addEventListener('keydown', e => {
      const d = { ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step, PageUp: 10, PageDown: -10 }[e.key];
      if (d) { e.preventDefault(); set(v + d); }
    });
    btn.addEventListener('mouseenter', () => btn.classList.add('hover'));
    btn.addEventListener('mouseleave', () => btn.classList.remove('hover'));
    render();
  }

  // ---------- 页面 ----------
  async function renderPreview() {
    const [cams, layout, img] = await Promise.all([api.get('cameras'), api.get('layout'), api.get('image')]);
    let sel = 0;
    main.innerHTML = `<div class="preview">
      <aside class="cam-list"><div class="panel-title">通道列表</div>
        <ul>${cams.map(c => `<li class="cam" draggable="true" data-id="${c.id}"><i class="dot"></i>${c.name}</li>`).join('')}</ul>
        <p class="tip">双击通道：在选中窗口播放<br>拖动通道：拖到任意窗口播放</p></aside>
      <section class="grid"></section></div>`;
    const grid = $('.grid', main);
    const nameOf = id => cams.find(c => c.id === id)?.name;
    const paint = () => {
      grid.innerHTML = layout.map((id, i) => `<div class="cell${i === sel ? ' is-selected' : ''}" data-index="${i + 1}">
        <span class="cell-no">窗口${i + 1}</span> ${id ? videoHtml(nameOf(id), img) : '<span class="empty">无视频</span>'}</div>`).join('');
      $$('.cam', main).forEach(li => li.classList.toggle('is-playing', layout.includes(+li.dataset.id)));
    };
    const play = async (i, id) => { layout[i] = id; paint(); await api.put('layout', layout); };
    paint();
    grid.addEventListener('click', e => { const c = e.target.closest('.cell'); if (c) { sel = +c.dataset.index - 1; paint(); } });
    const wrap = $('.preview', main);
    wrap.addEventListener('dblclick', e => { const li = e.target.closest('.cam'); if (li) play(sel, +li.dataset.id); });
    wrap.addEventListener('dragstart', e => { const li = e.target.closest('.cam'); if (li) e.dataTransfer.setData('text/plain', li.dataset.id); });
    grid.addEventListener('dragover', e => { const c = e.target.closest('.cell'); if (c) { e.preventDefault(); c.classList.add('drag-over'); } });
    grid.addEventListener('dragleave', e => e.target.closest('.cell')?.classList.remove('drag-over'));
    grid.addEventListener('drop', e => {
      const c = e.target.closest('.cell');
      if (!c) return;
      e.preventDefault();
      sel = +c.dataset.index - 1;
      play(sel, +e.dataTransfer.getData('text/plain'));
    });
  }

  async function renderImage() {
    const img = await api.get('image');
    const saved = { ...img };
    main.innerHTML = `<div class="page"><h2>图像设置</h2><div class="image-layout">
      <div class="thumb"></div>
      <form class="form" onsubmit="return false">
        ${[['brightness', '亮度'], ['contrast', '对比度'], ['saturation', '饱和度']].map(([k, t]) =>
          `<div class="form-row"><label>${t}</label><div class="el-slider" data-key="${k}"></div><span class="val" data-val="${k}"></span></div>`).join('')}
        <div class="form-row"><label>镜像</label><label><input type="checkbox" name="mirror"${img.mirror ? ' checked' : ''}> 水平镜像</label></div>
        <div class="actions"><button type="button" class="btn primary" data-act="save">保存</button>
          <button type="button" class="btn" data-act="reset">恢复默认</button></div>
      </form></div></div>`;
    const paint = () => {
      $('.thumb', main).innerHTML = videoHtml('图像预览', img);
      for (const k of ['brightness', 'contrast', 'saturation']) $(`[data-val=${k}]`, main).textContent = img[k];
    };
    const mount = () => $$('.el-slider', main).forEach(h => createSlider(h, {
      value: img[h.dataset.key], onInput: v => { img[h.dataset.key] = v; paint(); },
    }));
    mount(); paint();
    $('[name=mirror]', main).addEventListener('change', e => { img.mirror = e.target.checked; paint(); });
    $('[data-act=save]', main).addEventListener('click', async () => {
      Object.assign(saved, await api.put('image', img));
      toast('保存成功');
    });
    $('[data-act=reset]', main).addEventListener('click', () => {
      Object.assign(img, { brightness: 50, contrast: 50, saturation: 60, mirror: false });
      $('[name=mirror]', main).checked = false;
      mount(); paint();
      toast('已恢复默认值（未保存）');
    });
  }

  async function renderNetwork() {
    const net = await api.get('network');
    const field = (k, t) => `<div class="form-row"><label for="f-${k}">${t}</label>
      <input type="text" id="f-${k}" name="${k}" value="${net[k]}"><span class="err" data-err="${k}"></span></div>`;
    main.innerHTML = `<div class="page"><h2>网络设置</h2><form class="form" onsubmit="return false">
      <div class="form-row"><label>DHCP</label><label><input type="checkbox" name="dhcp"${net.dhcp ? ' checked' : ''}> 自动获取</label></div>
      ${field('ip', 'IP 地址')}${field('mask', '子网掩码')}${field('gateway', '默认网关')}
      <div class="actions"><button type="button" class="btn primary" data-act="save">保存</button></div></form></div>`;
    const sync = () => $$('input[type=text]', main).forEach(i => { i.disabled = $('[name=dhcp]', main).checked; });
    sync();
    $('[name=dhcp]', main).addEventListener('change', sync);
    $('[data-act=save]', main).addEventListener('click', async () => {
      $$('[data-err]', main).forEach(s => { s.textContent = ''; });
      const body = { dhcp: $('[name=dhcp]', main).checked };
      for (const k of ['ip', 'mask', 'gateway']) body[k] = $(`[name=${k}]`, main).value.trim();
      try { await api.put('network', body); toast('保存成功'); }
      catch (err) { if (err.field) $(`[data-err=${err.field}]`, main).textContent = '格式不正确'; toast('保存失败：' + err.message, true); }
    });
  }

  async function renderInfo() {
    const info = await api.get('info');
    main.innerHTML = `<div class="page"><h2>设备信息</h2><table class="info">
      <tr><th>设备型号</th><td>${info.model}</td></tr><tr><th>序列号</th><td>${info.serial}</td></tr>
      <tr><th>固件版本</th><td>${info.firmware}</td></tr><tr><th>运行时长</th><td>${Math.floor(info.uptime / 3600)} 小时</td></tr>
      </table><p><button type="button" class="btn danger" data-action="reboot">重启设备</button></p></div>`;
  }

  const renderPlayback = () => {
    main.innerHTML = '<div class="page"><h2>回放</h2><p style="color:#999">未插入存储卡，无录像。</p></div>';
  };

  function confirmReboot() {
    const m = $('#modal');
    m.innerHTML = `<div class="modal" role="dialog"><h3>提示</h3><p>确定要重启设备吗？重启期间视频将中断。</p>
      <div class="actions"><button class="btn" data-m="cancel">取消</button><button class="btn primary" data-m="ok">确定</button></div></div>`;
    m.hidden = false;
    m.onclick = e => {
      const k = e.target.dataset.m;
      if (!k) return;
      m.hidden = true;
      if (k === 'ok') {
        const r = document.createElement('div');
        r.className = 'rebooting';
        r.textContent = '设备重启中，请稍候…';
        document.body.append(r);
        setTimeout(() => { r.remove(); location.hash = '#/preview'; toast('设备已重启'); }, 2000);
      }
    };
  }
  document.addEventListener('click', e => { if (e.target.closest('[data-action=reboot]')) confirmReboot(); });

  // ---------- 路由 ----------
  const routes = { '/preview': renderPreview, '/playback': renderPlayback, '/image': renderImage, '/network': renderNetwork, '/info': renderInfo };
  function route() {
    const path = routes[location.hash.slice(1)] ? location.hash.slice(1) : '/preview';
    $$('[data-route]').forEach(a => a.classList.toggle('active', a.dataset.route === path));
    $$('.nav-item').forEach(li => li.classList.toggle('active', !!li.querySelector(`[data-route="${path}"]`)));
    main.innerHTML = '<div class="loading">加载中…</div>';
    routes[path]().catch(err => { main.innerHTML = `<div class="page">加载失败：${err.message}</div>`; });
  }
  addEventListener('hashchange', route);
  route();
})();
