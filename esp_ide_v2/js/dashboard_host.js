/* The block mutation owns configuration; the panel edits a detached draft. */
(function (root) {
  'use strict';
  function install(context) {
    let block = null;
    const model = root.ESPIDE_DASHBOARD_MODEL;
    const text = (key, vars) => context.translate('dashboard.' + key, vars);
    function current() {
      if (block && (!block.workspace || block.isDisposed())) block = context.getWorkspace().getBlockById(block.id);
      if (!block || !block.workspace || block.isDisposed()) throw Error(text('missingBlock'));
      return block;
    }
    function snapshot() {
      const b = current(), workspace = b.workspace;
      const variables = workspace.getAllVariables().map(v => ({id: v.getId(), name: v.name}));
      const names = new Blockly.Names(Blockly.Python.RESERVED_WORDS_);
      names.setVariableMap(workspace.getVariableMap());
      names.populateVariables(workspace);
      names.populateProcedures(workspace);
      const config = b.getDashboardConfig();
      const dashboards = workspace.getAllBlocks(false).filter(b => b.type === 'espide_dashboard' && b.isEnabled());
      const count = dashboards.filter(b => b.getDashboardConfig().points.length).length;
      let plan = null;
      try { plan = model.plan(config, id => workspace.getVariableById(id)
        ? names.getName(id, Blockly.VARIABLE_CATEGORY_NAME) : null, count > 1 ? b.id : ''); } catch (_) {}
      return {config, plan, variables, wireIdentity:count>1?b.id:'', dashboardId:b.id, dashboards:dashboards.map(b=>({id:b.id,title:b.getDashboardConfig().title})), connected: context.isConnected(), language: document.documentElement.lang};
    }
    function save(input) {
      const b = current(), workspace = b.workspace;
      const draft = JSON.parse(JSON.stringify(input));
      model.validate(draft, true); // Connections are supplied outside the editor.
      const group = Blockly.Events.getGroup();
      Blockly.Events.setGroup(group || true);
      try {
        b.setDashboardConfig(model.validate(draft, true));
      } finally { Blockly.Events.setGroup(group || false); }
      return snapshot();
    }
    async function open(selected, connect = context.isConnected()) {
      const workspace = context.getWorkspace();
      const blocks = workspace.getAllBlocks(false).filter(b => b.type === 'espide_dashboard' && b.isEnabled());
      if (!selected && !blocks.length) {
        context.notify('Dashboard', text('addBlock'));
        return;
      }
      await root.ESPIDE_DASHBOARD_TRANSPORT.closeDialog();
      block = selected || blocks[0];
      root.ESPIDE_DASHBOARD_TRANSPORT.openDialog(context.bridge,
        context.url('js/dashboard_panel.html' + (connect ? '?connect=1' : '')), context.closeLabel(), text);
    }
    async function selectDashboard(id, connect) {
      const next = context.getWorkspace().getBlockById(id);
      if (!next || next.type !== 'espide_dashboard' || !next.isEnabled()) throw Error(text('missingBlock'));
      await open(next, connect);
    }
    async function runProject() {
      const b = current();
      if (!context.isConnected()) throw Error(text('noBoard'));
      const state = snapshot();
      if (!state.config.points.length) throw Error(text('empty'));
      if (!state.plan) throw Error(text('connectVariables'));
      await root.ESPIDE_DASHBOARD_TRANSPORT.closeDialog();
      if (await context.runCode()) await open(b, true);
    }
    async function stopProject() {
      if (!context.isConnected()) throw Error(text('noBoard'));
      await context.bridge.stop();
      await context.stopCode();
    }
    function buildRunAssets(workspace) {
      const blocks=workspace.getAllBlocks(false).filter(b=>b.type==='espide_dashboard' && b.isEnabled() && b.getDashboardConfig().points.length);
      const dashboards=[];
      for(const b of blocks){
        const config=b.getDashboardConfig();
        if(config.storeOnDevice!==true)continue;
        // Identity includes every running dashboard, including those not exported.
        const plan=model.plan(config,null,blocks.length>1?b.id:'');
        dashboards.push(model.exportFile(config,{protocol:3,schema:plan.schema}));
      }
      if(!dashboards.length)return [];
      const content=JSON.stringify({format:'espide-dashboards',version:1,dashboards});
      if(new TextEncoder().encode(content).length>1048576)throw Error(text('fileTooLarge'));
      return [{path:'dashboard.json',content}];
    }
    root.ESPIDE_DASHBOARD = {open, snapshot, save, runProject, stopProject, selectDashboard, text,
      buildRunAssets,
      setFloating: value => root.ESPIDE_DASHBOARD_TRANSPORT.setFloating(value),
      windowState: () => root.ESPIDE_DASHBOARD_TRANSPORT.windowState(),
      updateWindow: state => root.ESPIDE_DASHBOARD_TRANSPORT.updateWindow(state)};
    return root.ESPIDE_DASHBOARD;
  }
  root.ESPIDE_DASHBOARD_HOST = {install};
})(window);
