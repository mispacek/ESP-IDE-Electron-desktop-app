/* Dashboard lane over existing USB/BLE/WebREPL drivers. No port or radio ownership. */
(function (global) {
  'use strict';

  function failure(code, message) {
    return Object.assign(new Error(message), { code });
  }

  function create(context) {
    let owner = null;
    const api = {
      isActive: () => !!owner,
      activeLink: () => context.getLink(),
      async stop() {
        const current = owner;
        if (!current) return;
        if (!current.stopping) {
          current.stopping = Promise.resolve().then(() => current.callbacks.onStop())
            .finally(() => release(current));
        }
        return current.stopping;
      },
      acquire(callbacks) {
        const dev = context.getDriver(), link = context.getLink();
        if (!context.isConnected() || !dev) {
          throw failure('NOT_CONNECTED', 'Nejdřív připojte desku v ESP IDE.');
        }
        if (!['usb', 'ble', 'ws', 'simulator'].includes(link) ||
            typeof dev.sendData !== 'function' || typeof dev.fmTakeAll !== 'function' ||
            typeof dev.fmEnable !== 'function') {
          throw failure('UNSUPPORTED', 'Toto spojení zatím dashboard nepodporuje.');
        }
        if (link === 'simulator' && (!dev.dashboardSupported || !dev.programRunning ||
            typeof dev.sendDashboardData !== 'function')) {
          throw failure('UNSUPPORTED', global.__espideI18n?.t('dashboard.simulatorUnavailable') ||
            'Start the simulator program first. Dashboard requires shared memory.');
        }
        if (owner || context.isBusy() || dev.mute_terminal || dev.inRawMode ||
            dev._ft_sending || dev._ft_active) {
          throw failure('BUSY', 'Zařízení právě používá jiná operace ESP IDE.');
        }
        const current = {
          dev, link, callbacks, connection: dev.port || dev.socket || dev.tx,
          generation: dev._session, writer: dev.writer,
          mute: dev.mute_terminal, fm: dev.fm_buf_enabled, methods: {},
          send: link === 'simulator' ? dev.sendDashboardData : dev.sendData
        };
        owner = current;
        // The lane is exclusive: background uploads/REPL input must not become
        // bytes of a dashboard command. The owner uses the captured send method.
        for (const name of ['sendData', 'sendCommand', 'sendFile']) {
          if (typeof dev[name] !== 'function') continue;
          const original = dev[name];
          const guarded = async () => {
            throw failure('DASHBOARD_BUSY', 'Nejdřív zastavte nebo zavřete dashboard.');
          };
          current.methods[name] = { original, guarded, own: Object.hasOwn(dev, name) };
          dev[name] = guarded;
        }
        if (typeof dev.disconnect === 'function') {
          const original = dev.disconnect;
          const guarded = async function (...args) {
            try { await api.stop(); }
            finally { return original.apply(dev, args); }
          };
          current.methods.disconnect = { original, guarded, own: Object.hasOwn(dev, 'disconnect') };
          dev.disconnect = guarded;
        }
        dev.mute_terminal = true;
        dev.fmEnable(true);
        dev.fmTakeAll();
        current.timer = setInterval(() => {
          if (owner !== current) return;
          if (!sameConnection(current)) {
            lost(current, failure('SESSION_ENDED', 'Spojení ESP IDE bylo ukončeno nebo změněno.'));
            return;
          }
          try {
            const data = dev.fmTakeAll();
            if (data) callbacks.onData(data);
          } catch (error) { lost(current, error); }
        }, 10);
        return {
          link,
          async send(text) {
            if (owner !== current || !sameConnection(current)) {
              throw failure('SESSION_ENDED', 'Spojení dashboardu již není aktivní.');
            }
            await current.send.call(dev, text);
          },
          release: () => release(current)
        };
      }
    };

    function sameResource(current) {
      const dev = current.dev;
      return dev._session === current.generation &&
        (dev.port || dev.socket || dev.tx) === current.connection && dev.writer === current.writer;
    }

    function sameConnection(current) {
      return context.isConnected() && context.getDriver() === current.dev &&
        context.getLink() === current.link && sameResource(current) &&
        (current.link !== 'simulator' || current.dev.programRunning && current.dev.dashboardSupported);
    }

    function release(current) {
      if (owner !== current) return;
      clearInterval(current.timer);
      for (const [name, method] of Object.entries(current.methods)) {
        if (current.dev[name] !== method.guarded) continue;
        if (method.own) current.dev[name] = method.original;
        else delete current.dev[name];
      }
      if (current.link === 'simulator' || sameResource(current)) {
        current.dev.mute_terminal = current.mute;
        current.dev.fmEnable(current.fm);
      }
      owner = null;
    }

    function lost(current, error) {
      release(current);
      current.callbacks.onLost(error);
    }
    return api;
  }

  let dialog = null;
  let closeDialog = null, windowControls = null;
  let floating = false, floatingRect = null;
  function openDialog(bridge, url, closeLabel, translate = key => key) {
    if (dialog) { dialog.focus(); return; }
    const previousFocus = document.activeElement;
    dialog = document.createElement('dialog');
    dialog.setAttribute('aria-label', 'Dashboard');
    dialog.style.cssText = 'box-sizing:border-box;padding:0;border:1px solid var(--ui-border);border-radius:6px;width:min(1500px,calc(100vw - 16px));height:calc(100dvh - 16px);max-width:none;max-height:none;background:var(--ui-bg-elevated);color:var(--ui-text);font-family:var(--ui-font-family);box-shadow:0 12px 32px var(--ui-shadow);overflow:hidden;';
    const layout = document.createElement('div');
    layout.style.cssText = 'height:100%;display:flex;flex-direction:column;';
    const header = document.createElement('div');
    header.style.cssText = 'display:flex;align-items:center;gap:6px;min-height:34px;padding:3px 6px;background:var(--ui-bg-elevated);border-bottom:1px solid var(--ui-border-soft);touch-action:none;user-select:none;';
    const grip = document.createElement('span');
    grip.textContent = 'Dashboard'; grip.tabIndex = 0;
    grip.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:600;touch-action:none;user-select:none;';
    const toggle = document.createElement('button');
    toggle.style.cssText = 'font:12px var(--ui-font-family);height:28px;padding:3px 8px;cursor:pointer;color:var(--button-text);background:var(--button-bg);border:1px solid var(--button-border);border-radius:4px;';
    const close = document.createElement('button');
    close.textContent = '×';
    close.setAttribute('aria-label',closeLabel);
    close.title = closeLabel;
    close.style.cssText = 'flex-shrink:0;font:22px var(--ui-font-family);width:28px;height:28px;padding:0;cursor:pointer;color:var(--button-text);background:var(--button-bg);border:1px solid var(--button-border);border-radius:4px;';
    const frame = document.createElement('iframe');
    frame.title = 'Dashboard';
    frame.src = url;
    frame.style.cssText = 'width:100%;flex:1;min-height:0;border:0;';
    const resize = document.createElement('button');
    resize.textContent = '◢';
    resize.style.cssText = 'position:absolute;right:0;bottom:0;width:18px;height:18px;min-height:0;padding:0;border:0;background:var(--ui-bg-elevated);color:var(--ui-text-muted);cursor:nwse-resize;touch-action:none;';
    const current = dialog;
    let editing = false, title = 'Dashboard';
    function fit(rect) {
      const maxW = Math.max(160, innerWidth - 16), top = Math.min(48, Math.max(8, innerHeight - 180));
      const maxH = Math.max(120, innerHeight - top - 8);
      const width = Math.max(Math.min(160, maxW), Math.min(rect.width, maxW));
      const height = Math.max(Math.min(220, maxH), Math.min(rect.height, maxH));
      const left = Math.max(8, Math.min(rect.left, innerWidth - width - 8));
      const y = Math.max(top, Math.min(rect.top, innerHeight - height - 8));
      Object.assign(current.style, {width:width+'px', height:height+'px', left:left+'px', top:y+'px'});
      floatingRect = {left, top:y, width, height};
    }
    function labels() {
      toggle.textContent = translate(floating ? 'fullWindow' : 'floatingWindow');
      toggle.disabled = editing;
      toggle.setAttribute('aria-pressed', String(floating));
      grip.textContent = title;
      grip.title = floating ? translate('moveWindow') : title;
      header.style.cursor = floating ? 'move' : 'default';
      resize.title = translate('resizeWindow'); resize.setAttribute('aria-label', resize.title);
      resize.hidden = !floating;
    }
    function setFloating(value) {
      value = !!value;
      if (editing && value) return;
      if (current.open) current.close();
      floating = value;
      if (floating) {
        Object.assign(current.style, {position:'fixed', margin:'0', inset:'auto', zIndex:'10050'});
        fit(floatingRect || {left:innerWidth-500, top:72, width:480, height:380});
        current.show();
      } else {
        Object.assign(current.style, {position:'fixed', margin:'auto', inset:'0', zIndex:'', left:'0', top:'0', width:'min(1500px,calc(100vw - 16px))', height:'calc(100dvh - 16px)'});
        current.showModal();
      }
      labels();
      frame.contentWindow?.dispatchEvent(new CustomEvent('dashboard-window-mode', {detail:{floating}}));
    }
    function pointer(handle, resizing) {
      let start;
      handle.addEventListener('pointerdown', event => {
        // Drag from the full header, including padding and gaps, while keeping
        // its action buttons independent. The resize button remains a handle.
        if (!floating || event.button !== 0 || (!resizing && event.target.closest('button'))) return;
        start = {x:event.clientX, y:event.clientY, rect:current.getBoundingClientRect()};
        handle.setPointerCapture(event.pointerId); event.preventDefault();
      });
      handle.addEventListener('pointermove', event => {
        if (!start) return;
        const dx=event.clientX-start.x, dy=event.clientY-start.y, r=start.rect;
        fit(resizing ? {left:r.left,top:r.top,width:r.width+dx,height:r.height+dy} : {left:r.left+dx,top:r.top+dy,width:r.width,height:r.height});
      });
      const release = () => { start = null; };
      handle.addEventListener('pointerup', release); handle.addEventListener('pointercancel', release); handle.addEventListener('lostpointercapture', release);
      handle.addEventListener('keydown', event => {
        if (!floating || (!resizing && event.target.closest('button')) || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const r=current.getBoundingClientRect(), step=event.shiftKey?16:4;
        const dx=event.key==='ArrowLeft'?-step:event.key==='ArrowRight'?step:0;
        const dy=event.key==='ArrowUp'?-step:event.key==='ArrowDown'?step:0;
        fit(resizing ? {left:r.left,top:r.top,width:r.width+dx,height:r.height+dy} : {left:r.left+dx,top:r.top+dy,width:r.width,height:r.height});
      });
    }
    pointer(header, false); pointer(resize, true);
    const onResize = () => { if (floating) fit(current.getBoundingClientRect()); };
    global.addEventListener('resize', onResize);
    windowControls = {setFloating, update(state) {
      editing = !!state.editing; title = state.title || 'Dashboard';
      if (editing && floating) setFloating(false);
      labels();
    }};
    toggle.onclick = () => setFloating(!floating);
    async function finish() {
      if (close.disabled) return;
      close.disabled = true;
      try { await bridge.stop(); }
      finally {
        current.close(); current.remove(); dialog = null;
        closeDialog = windowControls = null;
        global.removeEventListener('resize', onResize);
        previousFocus?.focus();
      }
    }
    closeDialog = finish;
    close.addEventListener('click', finish);
    current.addEventListener('cancel', event => { event.preventDefault(); finish(); });
    header.append(grip, toggle, close);
    layout.append(header, frame, resize);
    current.append(layout);
    document.body.append(current);
    setFloating(floating);
    close.focus();
  }

  const exports = { create, openDialog, setFloating: value => windowControls?.setFloating(value),
    windowState: () => ({floating}), updateWindow: state => windowControls?.update(state), closeDialog: () => closeDialog ? closeDialog() : Promise.resolve() };
  if (typeof module !== 'undefined' && module.exports) module.exports = exports;
  else global.ESPIDE_DASHBOARD_TRANSPORT = exports;
})(typeof window === 'undefined' ? globalThis : window);
