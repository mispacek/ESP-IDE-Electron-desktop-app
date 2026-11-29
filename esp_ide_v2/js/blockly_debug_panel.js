/*
 * Dashboard-style debugger window. blockly_debug.js owns the run state;
 * this module renders it and forwards user commands to the controller.
 * Create the DOM on first use to keep normal editor startup lightweight.
 */
(function (global) {
  'use strict';
  let panel, body, title, titleText, stateIcon, status, values, resume, step, collapse, close, current, modeRow, modeInput, modeLabel, modeStatus;
  const labels = new Map();
  function t(key) { return global.__espideI18n?.t('debug.' + key) || key; }
  function create() {
    if (panel) return;
    panel = document.createElement('section');
    panel.className = 'espide-debug-panel';
    panel.setAttribute('aria-label', t('title'));
    const header = document.createElement('header');
    title = document.createElement('span');
    title.className = 'espide-debug-title';
    title.tabIndex = 0;
    titleText = document.createElement('span');
    stateIcon = document.createElement('span');
    stateIcon.className = 'espide-debug-state';
    stateIcon.setAttribute('aria-hidden', 'true');
    title.appendChild(titleText); title.appendChild(stateIcon);
    header.appendChild(title);
    collapse = document.createElement('button');
    collapse.type = 'button';
    collapse.textContent = '−';
    collapse.onclick = () => {
      body.hidden = !body.hidden;
      collapse.textContent = body.hidden ? '+' : '−';
      collapse.setAttribute('aria-expanded', String(!body.hidden));
    };
    header.appendChild(collapse);
    close = document.createElement('button');
    close.type = 'button'; close.textContent = '×';
    close.onclick = () => update(null);
    header.appendChild(close);
    panel.appendChild(header);
    body = document.createElement('div');
    body.className = 'espide-debug-body';
    status = document.createElement('div');
    status.setAttribute('role', 'status');
    // Keep actions above the block description so a long name cannot move the
    // button the user repeatedly clicks while stepping.
    const actions = document.createElement('div');
    actions.className = 'espide-debug-actions';
    resume = document.createElement('button'); step = document.createElement('button');
    for (const [button, action] of [[resume, 'c'], [step, 's']]) {
      button.type = 'button';
      const icon = document.createElement('span');
      icon.className = 'espide-debug-button-icon' + (action === 's' ? ' espide-debug-step-icon' : '');
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = action === 'c' ? '▶' : '⏭\uFE0E';
      const label = document.createElement('span');
      labels.set(button, label);
      button.appendChild(icon); button.appendChild(label);
      button.onclick = () => global.ESPIDE_BLOCKLY_DEBUG.command(action);
      actions.appendChild(button);
    }
    body.appendChild(actions);
    modeRow = document.createElement('div');
    modeRow.className = 'espide-debug-mode';
    // The checkbox shows the requested mode. Display a pending status beside
    // it until the device acknowledges the change.
    const label = document.createElement('label');
    modeInput = document.createElement('input'); modeInput.type = 'checkbox';
    modeLabel = document.createElement('span');
    label.append(modeInput, modeLabel); modeRow.appendChild(label);
    modeStatus = document.createElement('span');
    modeStatus.setAttribute('role', 'status'); modeRow.appendChild(modeStatus);
    modeInput.onchange = () => global.ESPIDE_BLOCKLY_DEBUG.setBreakpointMode(modeInput.checked);
    body.appendChild(modeRow);
    status.className = 'espide-debug-status';
    body.appendChild(status);
    values = document.createElement('table');
    const scroll = document.createElement('div');
    scroll.className = 'espide-debug-values';
    scroll.appendChild(values); body.appendChild(scroll);
    panel.appendChild(body);
    document.body.appendChild(panel);
    let drag;
    function position(left, top) {
      // Keep the panel within the viewport when dragging or resizing the window.
      panel.style.left = Math.max(4, Math.min(innerWidth - panel.offsetWidth - 4, left)) + 'px';
      panel.style.top = Math.max(4, Math.min(innerHeight - panel.offsetHeight - 4, top)) + 'px';
      panel.style.right = 'auto';
    }
    header.addEventListener('pointerdown', event => {
      // The entire header is draggable, except its normal action buttons.
      if (event.button !== 0 || event.target.closest('button')) return;
      const rect = panel.getBoundingClientRect();
      drag = {x: event.clientX - rect.left, y: event.clientY - rect.top};
      header.setPointerCapture(event.pointerId);
    });
    header.addEventListener('pointermove', event => { if (drag) position(event.clientX - drag.x, event.clientY - drag.y); });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) header.addEventListener(event, () => { drag = null; });
    title.addEventListener('keydown', event => {
      const delta = {ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10]}[event.key];
      if (!delta) return;
      event.preventDefault();
      const rect = panel.getBoundingClientRect(); position(rect.left + delta[0], rect.top + delta[1]);
    });
    global.addEventListener('resize', () => {
      if (!panel.hidden) { const rect = panel.getBoundingClientRect(); position(rect.left, rect.top); }
    });
  }
  function update(state) {
    current = state;
    if (!state) { if (panel) panel.hidden = true; return; }
    create(); panel.hidden = false;
    panel.setAttribute('aria-label', t('title'));
    titleText.textContent = t('title'); title.title = t('move');
    const phase = state.stopped ? 'stopped' : state.paused ? 'paused' : 'running';
    panel.dataset.state = phase;
    stateIcon.textContent = phase === 'stopped' ? '■' : phase === 'paused' ? '⏸\uFE0E' : '▶';
    stateIcon.title = t(phase);
    collapse.title = t('collapse');
    collapse.setAttribute('aria-expanded', String(!body.hidden));
    close.hidden = !state.stopped;
    close.title = t('close'); close.setAttribute('aria-label', t('close'));
    for (const [button, key] of [[resume, 'continue'], [step, 'step']]) {
      labels.get(button).textContent = t(key);
      button.setAttribute('aria-label', t(key));
    }
    // Wait for a complete snapshot and acknowledgements before enabling commands,
    // preventing multiple step requests for the same pause.
    resume.disabled = step.disabled = !!state.stopped || !state.ready || !!state.sending || !!state.modePending;
    modeRow.hidden = !state.hasBreakpoints;
    modeLabel.textContent = t('stopAtBreakpoints');
    modeInput.checked = state.breakpointMode !== false;
    modeInput.disabled = !!state.stopped || !!state.sending || !!state.modeSending;
    modeStatus.textContent = state.modePending ? t('modePending') : '';
    status.textContent = state.error || (state.stopped ? t('stopped') : state.paused ? t('paused') + ' ' + state.block : state.monitoring ? t('traceAt') + ' ' + state.block : t('running'));
    status.title = status.textContent;
    values.textContent = '';
    const caption = document.createElement('caption');
    caption.textContent = t(state.paused ? 'variables' : state.monitoring && !state.stopped ? 'traceValues' : 'lastValues'); values.appendChild(caption);
    for (const item of state.variables || []) {
      // Values originate in user programs. Insert text rather than HTML so
      // their contents cannot alter the panel structure.
      const row = values.insertRow();
      row.insertCell().textContent = item.name;
      const cell = row.insertCell();
      cell.textContent = item.value === null ? t('unset') : item.value;
      if (item.changed) {
        cell.className = 'espide-debug-value-changed';
        cell.title = t('previousValue') + ' ' + (item.previous === null ? t('unset') : item.previous);
        cell.setAttribute('aria-label', cell.textContent + ', ' + cell.title);
      }
    }
  }
  global.ESPIDE_BLOCKLY_DEBUG_PANEL = {
    update, refresh: () => { if (current) update(current); },
    finish: () => {
      // Retain the last values and change highlights after Stop for inspection.
      if (current && panel && !panel.hidden) update({...current, stopped: true, paused: false, ready: false, sending: false, modePending:false, modeSending:false, error: null});
    }
  };
})(window);
