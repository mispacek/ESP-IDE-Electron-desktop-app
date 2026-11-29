/* Project configuration, variable bindings and wire identity. No device I/O. */
(function (root) {
  'use strict';
  const PERIODS = [50, 100, 250, 500, 1000];
  const WIDGETS = ['value', 'state', 'number', 'text', 'slider', 'toggle', 'button', 'chart', 'gauge', 'percentage'];
  function defaults() { return {version: 2, title: 'Dashboard', period: 100, storeOnDevice: false, points: [], widgets: []}; }
  // Keep signal IDs (and therefore external Blockly connections) on migration.
  function upgrade(input) {
    const config = JSON.parse(JSON.stringify(input));
    if (config.version === 1) {
      config.widgets = config.points.map(({kind,direction,variableId,variableName,connected,binding,...p}) => ({...p, signalId:p.id}));
      config.points = config.points.map(({id,label,kind,direction,variableId,variableName,connected,binding}) =>
        ({id,label,kind,direction,variableId,variableName,connected,binding}));
      config.version = 2;
    }
    return config;
  }
  function validate(input, allowUnbound = false) {
    if (!input || ![1,2].includes(input.version) || !PERIODS.includes(input.period) ||
        !Array.isArray(input.points) || input.points.length > 32) throw Error('configuration');
    const config = upgrade(input), ids = new Set(), widgetIds = new Set();
    if(config.storeOnDevice!==undefined && typeof config.storeOnDevice!=='boolean')throw Error('device storage');
    config.storeOnDevice=config.storeOnDevice ?? false;
    if (!Array.isArray(config.widgets) || config.widgets.length > 64) throw Error('widgets');
    config.title = String(config.title || 'Dashboard').slice(0, 64);
    for (const p of config.points) {
      if (!/^[a-zA-Z0-9_]{1,64}$/.test(p.id) || ids.has(p.id)) throw Error('point id');
      ids.add(p.id);
      if (!['i','f','b','s'].includes(p.kind) || !['in','out','inout'].includes(p.direction)) throw Error('point');
      if (!allowUnbound && !(p.connected || p.variableId)) throw Error('input');
      if (!allowUnbound && p.direction !== 'out' && !p.variableId) throw Error('writable variable');
      p.label = String(p.label || p.variableName || '').slice(0,64);
    }
    for (const widget of config.widgets) {
      const signal = config.points.find(p => p.id === widget.signalId);
      if (!signal || !WIDGETS.includes(widget.widget) || !/^[a-zA-Z0-9_]{1,64}$/.test(widget.id) || widgetIds.has(widget.id)) throw Error('widget');
      widgetIds.add(widget.id);
      // Type and access belong exclusively to the shared signal.
      delete widget.kind; delete widget.direction; delete widget.variableId; delete widget.variableName;
      const p = {...widget, kind:signal.kind, direction:signal.direction};
      p.label = String(p.label || '').slice(0,64);
      p.width = p.width === 2 ? 2 : 1;
      p.unit = String(p.unit || '').slice(0,16);
      p.onText = String(p.onText || '').slice(0,32);
      p.offText = String(p.offText || '').slice(0,32);
      if (p.layout) {
        const {x,y,w,h} = p.layout;
        if (![x,y,w,h].every(Number.isInteger) || x < 0 || y < 0 || y > 999 ||
            w < 1 || w > 12 || h < 2 || h > 12 || x + w > 12) throw Error('layout');
        p.layout = {x,y,w,h};
      }
      p.decimals = Number.isInteger(p.decimals) ? Math.max(0, Math.min(8, p.decimals)) : 2;
      if(p.widget==='chart'){
        p.historyPoints=p.historyPoints ?? 250;
        if(!Number.isInteger(p.historyPoints) || p.historyPoints<2 || p.historyPoints>10000)throw Error('history points');
      }
      const numeric = p.kind === 'i' || p.kind === 'f';
      const editable = !['value', 'state', 'chart', 'gauge', 'percentage'].includes(p.widget);
      if (editable && p.direction === 'out' ||
          ['number', 'slider', 'chart', 'gauge', 'percentage'].includes(p.widget) && !numeric ||
          ['toggle', 'state'].includes(p.widget) && p.kind !== 'b' ||
          p.widget === 'text' && p.kind !== 's') throw Error('widget');
      if (['number', 'slider'].includes(p.widget)) {
        if (![p.min, p.max, p.step].every(Number.isFinite) || p.min >= p.max || p.step <= 0 ||
            p.kind === 'i' && ![p.min, p.max, p.step].every(Number.isInteger)) throw Error('range');
      }
      if (p.widget === 'button') {
        const v = p.value;
        if (p.kind === 'i' && (!Number.isInteger(v) || v < -2147483648 || v > 2147483647) ||
            p.kind === 'f' && (typeof v !== 'number' || !Number.isFinite(v)) ||
            p.kind === 'b' && typeof v !== 'boolean' ||
            p.kind === 's' && (typeof v !== 'string' || Array.from(v).length > 64)) throw Error('button');
      }
      if (['gauge','percentage'].includes(p.widget) &&
          (![p.min,p.max].every(Number.isFinite) || p.min >= p.max)) throw Error('range');
      for (const key of ['label','width','unit','onText','offText','layout','decimals','historyPoints']) if (p[key] !== undefined) widget[key] = p[key];
    }
    return config;
  }
  function plan(config, resolve, dashboardId = '') {
    config = validate(config);
    const points = config.points.map((p,index) => {
      if (p.variableId && resolve && !resolve(p.variableId)) throw Error('variable');
      return {name:'s' + index, kind:p.kind, direction:p.direction};
    });
    // Widgets never enter the wire schema: many widgets share one signal slot.
    const identityParts = [config.period, config.points.map(p =>
      [p.id,p.kind,p.direction,p.variableId || '',p.binding || ''])];
    if(dashboardId)identityParts.push(dashboardId);
    const identity = JSON.stringify(identityParts);
    let schema = 2166136261;
    for (let i = 0; i < identity.length; i++) schema = Math.imul(schema ^ identity.charCodeAt(i), 16777619) >>> 0;
    return {schema, period: config.period, points};
  }
  // Portable files contain presentation and signals, never executable Blockly XML.
  const widgetFields=['id','signalId','label','widget','min','max','step','decimals','value','unit','onText','offText','layout','width','historyPoints'];
  const pick=(object,keys)=>Object.fromEntries(keys.filter(key=>Object.hasOwn(object,key)).map(key=>[key,object[key]]));
  function portable(input) {
    const checked=validate(input,true);
    return {version:2,title:checked.title,period:checked.period,
      points:checked.points.map(p=>pick(p,['id','label','kind','direction'])),
      widgets:checked.widgets.map(w=>pick(w,widgetFields))};
  }
  function exportFile(input, wire=null) {
    const dashboard=portable(input);
    if(wire && (!Number.isInteger(wire.protocol) || wire.protocol<1 || wire.protocol>255 ||
      !Number.isInteger(wire.schema) || wire.schema<0 || wire.schema>0xffffffff))throw Error('wire identity');
    return {format:'espide-dashboard',version:1,dashboard,
      wire:wire ? {protocol:wire.protocol,schema:wire.schema}:null};
  }
  function importFile(input, previous=defaults()) {
    if(!input || input.format!=='espide-dashboard' || input.version!==1)throw Error('file version');
    // Whitelisting discards bindings/variable IDs even if a file was modified manually.
    const config=portable(input.dashboard);
    // Device storage is a local project choice, never enabled by an imported file.
    config.storeOnDevice=previous.storeOnDevice===true;
    config.points.forEach(p=>{
      const existing=previous.points.find(old=>old.id===p.id);
      if(existing)Object.assign(p,pick(existing,['variableId','variableName','connected','binding']));
    });
    return validate(config,true);
  }
  const api = {PERIODS, WIDGETS, defaults, upgrade, validate, plan, exportFile, importFile};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ESPIDE_DASHBOARD_MODEL = api;
})(typeof window === 'undefined' ? globalThis : window);
