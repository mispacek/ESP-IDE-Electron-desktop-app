/*
 * Editor point markers, context menus and undo history.
 * Store markers in standard block.data, which Blockly persists in project XML.
 * This avoids modifying block definitions or maintaining a separate point list.
 */
(function (global) {
  'use strict';
  const MARKER = '\n<espide-breakpoint/>';
  const TRACE_MARKER = '\n<espide-tracepoint/>';
  const attached = new WeakSet();
  let registered = false;
  const text = key => global.__espideI18n?.t('debug.' + key) || key;
  const has = block => typeof block.data === 'string' && block.data.endsWith(MARKER);
  const isTracepoint = block => typeof block.data === 'string' && block.data.endsWith(TRACE_MARKER);
  function stripMarker(block) {
    // Remove only our trailing marker and preserve add-on data. Selecting one
    // point type also replaces the previous type on the same block.
    const data = block.data || '';
    return has(block) ? data.slice(0, -MARKER.length) : isTracepoint(block) ? data.slice(0, -TRACE_MARKER.length) : data;
  }
  function mark(block) {
    // Reuse Blockly's warning icon with a localized point description.
    block.setWarningText?.(has(block) ? text('breakpoint') : isTracepoint(block) ? text('tracepoint') : null, 'espideBreakpoint');
  }
  function refresh(workspace) { workspace?.getAllBlocks(false).forEach(mark); }
  function attach(workspace) {
    const B = global.Blockly;
    if (!registered) {
      // A custom event gives clicks, Undo and Redo the same behavior. Register
      // it once even though the editor may create multiple workspaces.
      class BreakpointChange extends B.Events.BlockChange {
        constructor(block, oldValue, newValue) {
          super(block, 'espideBreakpoint', null, oldValue, newValue);
          this.type = 'espide_breakpoint';
        }
        run(forward) {
          const block = B.Workspace.getById(this.workspaceId)?.getBlockById(this.blockId);
          if (!block) return;
          const oldValue = block.data;
          block.data = forward ? this.newValue : this.oldValue;
          mark(block);
          B.Events.fire(new BreakpointChange(block, oldValue, block.data));
        }
      }
      B.registry.register(B.registry.Type.EVENT, 'espide_breakpoint', BreakpointChange);
      for (const point of [
        {id:'espideBreakpoint', marker:MARKER, test:has, add:'addBreakpoint', remove:'removeBreakpoint'},
        {id:'espideTracepoint', marker:TRACE_MARKER, test:isTracepoint, add:'addTracepoint', remove:'removeTracepoint'}
      ]) B.ContextMenuRegistry.registry.register({
        id: point.id, scopeType: B.ContextMenuRegistry.ScopeType.BLOCK, weight: point.marker === MARKER ? 20 : 21,
        displayText: scope => text(point.test(scope.block) ? point.remove : point.add),
        preconditionFn: scope => {
          const block = scope.block;
          if (block.isInFlyout || block.isShadow() || block.outputConnection || !block.isEnabled()) return 'hidden';
          // Running code already has fixed point locations. Allow edits after
          // Stop so editor markers do not misrepresent the uploaded program.
          return global.ESPIDE_BLOCKLY_DEBUG?.isRunning() ? 'disabled' : 'enabled';
        },
        callback: scope => {
          if (global.ESPIDE_BLOCKLY_DEBUG?.isRunning()) return;
          const block = scope.block, oldValue = block.data;
          block.data = stripMarker(block) + (point.test(block) ? '' : point.marker);
          mark(block);
          B.Events.fire(new BreakpointChange(block, oldValue, block.data));
        }
      });
      registered = true;
    }
    if (attached.has(workspace)) return;
    attached.add(workspace);
    refresh(workspace);
    workspace.addChangeListener(event => {
      // Restore markers after project loading, pasting or duplicating blocks.
      if (event.type === B.Events.BLOCK_CREATE) {
        for (const id of event.ids || []) { const block = workspace.getBlockById(id); if (block) mark(block); }
      }
    });
  }
  global.ESPIDE_BREAKPOINTS = {attach, has, isTracepoint, refresh};
})(window);
